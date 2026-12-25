import { existsSync, lstatSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { PilotError } from "./errors.js";
import { t } from "./i18n.js";
import { runGit } from "./git.js";
import {
  readReceipt,
  readReceiptPublicKey,
  receiptEvidence,
  receiptHash,
  verifyReceiptSignature,
  type Receipt,
  type ReceiptBody,
  type ReceiptSignatureStatus,
} from "./receipt.js";

const MAX_PROOF_BYTES = 16 * 1024 * 1024;
const SUPPORTED_PROOF_VERSION = 2;
const DECISIONS = new Set(["pass", "fail", "incomplete"]);
const EVIDENCE_STATUSES = new Set(["complete", "incomplete", "failed"]);

export interface ProofVerification {
  ok: boolean;
  path: string;
  receiptPath: string | null;
  artifactVersion: number | null;
  decision: string | null;
  hashOk: boolean;
  bound: boolean;
  decisionConsistent: boolean;
  signature: ReceiptSignatureStatus;
  commit: { artifact: string | null; head: string | null; matches: boolean | null };
  warnings: string[];
  reasons: string[];
}

interface ProofLike {
  version: number;
  tool: string;
  decision: "pass" | "fail" | "incomplete";
  evidenceStatus: "complete" | "incomplete" | "failed";
  evidenceReasons: string[];
  commit: string | null;
  branch: string | null;
  dirty: boolean;
  diff: { files: number; additions: number; deletions: number };
  preflight: unknown;
  tests: unknown;
  receipt: { path: string; hash: string; signature: string | null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProofLike(value: unknown): value is ProofLike {
  if (!isRecord(value) || value.tool !== "oc-pilot") return false;
  if (typeof value.version !== "number") return false;
  if (typeof value.decision !== "string" || !DECISIONS.has(value.decision)) return false;
  if (typeof value.evidenceStatus !== "string" || !EVIDENCE_STATUSES.has(value.evidenceStatus)) return false;
  if (!Array.isArray(value.evidenceReasons) || value.evidenceReasons.some((reason) => typeof reason !== "string")) return false;
  if (value.commit !== null && typeof value.commit !== "string") return false;
  if (value.branch !== null && typeof value.branch !== "string") return false;
  if (typeof value.dirty !== "boolean") return false;
  if (!isRecord(value.diff)) return false;
  for (const key of ["files", "additions", "deletions"] as const) {
    if (typeof value.diff[key] !== "number") return false;
  }
  if (!isRecord(value.preflight)) return false;
  if (value.tests !== null && !isRecord(value.tests)) return false;
  if (!isRecord(value.receipt)) return false;
  if (typeof value.receipt.path !== "string" || typeof value.receipt.hash !== "string") return false;
  if (value.receipt.signature !== null && typeof value.receipt.signature !== "string") return false;
  return true;
}

function isCanonicalSignature(value: string): boolean {
  if (value.length !== 88 || !/^[A-Za-z0-9+/]{86}==$/.test(value)) return false;
  try {
    return Buffer.from(value, "base64").length === 64 && Buffer.from(value, "base64").toString("base64") === value;
  } catch {
    return false;
  }
}

function currentHead(cwd: string): string | null {
  const result = runGit(["rev-parse", "HEAD"], cwd);
  if (result.status !== 0) return null;
  const value = result.stdout.trim();
  return value === "" ? null : value;
}

function readProofFile(path: string): unknown {
  const info = lstatSync(path);
  if (!info.isFile() || info.size > MAX_PROOF_BYTES) throw new Error("proof is not a regular file or is too large");
  return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sameStringArray(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Expected artifact decision derived from receipt evidence; mirrors `prove`. */
function expectedDecision(receipt: Receipt): { decision: ProofLike["decision"]; evidenceStatus: ProofLike["evidenceStatus"]; evidenceReasons: string[] } {
  const evidence = receiptEvidence(receipt);
  const failed = receipt.tests?.passed === false || receipt.preflight.status === "fail";
  return {
    decision: failed ? "fail" : evidence.status === "complete" ? "pass" : "incomplete",
    evidenceStatus: evidence.status,
    evidenceReasons: evidence.reasons,
  };
}

function findReceipt(proofPath: string, proof: ProofLike, explicit: string | undefined, cwd: string): string | null {
  if (explicit !== undefined) return resolve(cwd, explicit);
  const dir = dirname(proofPath);
  const candidates: string[] = [];
  const stored = proof.receipt.path;
  if (stored) {
    candidates.push(join(dir, basename(stored)));
    if (isAbsolute(stored)) candidates.push(stored);
  }
  candidates.push(join(dir, "receipt.json"));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Offline verification of a proof artifact and its receipt: receipt integrity,
 * artifact-to-receipt binding, decision consistency, optional Ed25519 signature
 * and optional HEAD match. Never calls a model or the network.
 */
export function verifyProofArtifact(options: {
  cwd: string;
  proofPath?: string;
  receiptPath?: string;
  publicKeyPem?: string;
  checkCommit?: boolean;
}): ProofVerification {
  const cwd = options.cwd;
  const head = currentHead(cwd);
  const path = options.proofPath !== undefined
    ? resolve(cwd, options.proofPath)
    : existsSync(resolve(cwd, ".git", "oc-pilot", "receipt.json"))
      ? resolve(cwd, ".git", "oc-pilot", "proof.json")
      : resolve(cwd, ".oc-pilot", "proof.json");
  const result: ProofVerification = {
    ok: false,
    path,
    receiptPath: null,
    artifactVersion: null,
    decision: null,
    hashOk: false,
    bound: false,
    decisionConsistent: false,
    signature: "missing",
    commit: { artifact: null, head, matches: null },
    warnings: [],
    reasons: [],
  };

  if (!existsSync(path)) {
    result.reasons.push(t(`доказательство не найдено: ${path}`, `proof artifact not found: ${path}`));
    return result;
  }
  let parsed: unknown;
  try {
    parsed = readProofFile(path);
  } catch {
    result.reasons.push(t(`не удалось прочитать доказательство: ${path}`, `could not read proof artifact: ${path}`));
    return result;
  }
  if (!isProofLike(parsed)) {
    const version = isRecord(parsed) && typeof parsed.version === "number" ? parsed.version : null;
    result.artifactVersion = version;
    result.reasons.push(t("структура файла не соответствует формату доказательства oc-pilot", "file structure does not match the oc-pilot proof format"));
    return result;
  }
  const proof = parsed;
  result.artifactVersion = proof.version;
  result.decision = proof.decision;
  result.commit.artifact = proof.commit;
  result.commit.matches = proof.commit !== null && head !== null ? proof.commit === head : null;

  if (proof.version !== SUPPORTED_PROOF_VERSION) {
    result.reasons.push(t(
      `версия артефакта ${String(proof.version)} не поддерживается; ожидается ${SUPPORTED_PROOF_VERSION}`,
      `artifact version ${String(proof.version)} is not supported; expected ${SUPPORTED_PROOF_VERSION}`,
    ));
    return result;
  }
  if (options.checkCommit && result.commit.matches === false) {
    result.reasons.push(t(
      `коммит доказательства ${proof.commit?.slice(0, 12)} не совпадает с HEAD ${head?.slice(0, 12)}`,
      `proof commit ${proof.commit?.slice(0, 12)} does not match HEAD ${head?.slice(0, 12)}`,
    ));
  }

  const receiptFile = findReceipt(path, proof, options.receiptPath, cwd);
  result.receiptPath = receiptFile;
  if (receiptFile === null || !existsSync(receiptFile)) {
    result.reasons.push(t("квитанция не найдена рядом с доказательством; укажите --receipt <file>", "receipt not found next to the proof; pass --receipt <file>"));
    return result;
  }
  let receipt: Receipt;
  try {
    receipt = readReceipt(receiptFile);
  } catch (error) {
    result.reasons.push(t(
      `квитанция не прочитана: ${error instanceof PilotError ? error.message : String(error)}`,
      `receipt not read: ${error instanceof PilotError ? error.message : String(error)}`,
    ));
    return result;
  }

  const { hash, signature, ...body } = receipt;
  result.hashOk = hash === receiptHash(body as ReceiptBody);
  if (!result.hashOk) {
    result.reasons.push(t("хеш квитанции не совпадает: файл изменён после создания", "receipt hash mismatch: the file changed after creation"));
  }

  result.bound =
    proof.receipt.hash === receipt.hash &&
    (proof.receipt.signature ?? null) === (receipt.signature ?? null) &&
    proof.commit === receipt.commit &&
    proof.branch === receipt.branch &&
    proof.dirty === receipt.dirty &&
    proof.diff.files === receipt.diff.files &&
    proof.diff.additions === receipt.diff.additions &&
    proof.diff.deletions === receipt.diff.deletions &&
    sameJson(proof.preflight, receipt.preflight) &&
    sameJson(proof.tests, receipt.tests);
  if (!result.bound) {
    result.reasons.push(t(
      "квитанция не соответствует доказательству: различаются хеш, подпись, коммит, diff, preflight или тесты",
      "receipt does not match the proof: hash, signature, commit, diff, preflight or tests differ",
    ));
  }

  const expected = expectedDecision(receipt);
  result.decisionConsistent =
    proof.decision === expected.decision &&
    proof.evidenceStatus === expected.evidenceStatus &&
    sameStringArray(proof.evidenceReasons, expected.evidenceReasons);
  if (!result.decisionConsistent) {
    result.reasons.push(t(
      `вердикт доказательства «${proof.decision}» не соответствует данным квитанции «${expected.decision}»`,
      `proof decision "${proof.decision}" does not match receipt evidence "${expected.decision}"`,
    ));
  }

  const publicKey = options.publicKeyPem ?? readReceiptPublicKey(cwd);
  if (signature !== undefined && !isCanonicalSignature(signature)) {
    result.signature = "invalid";
  } else if (publicKey === undefined) {
    result.signature = signature ? "unchecked" : "missing";
  } else if (!signature) {
    result.signature = "missing";
  } else {
    result.signature = verifyReceiptSignature(receipt, publicKey) ? "valid" : "invalid";
  }
  if (result.signature === "invalid") result.reasons.push(t("подпись квитанции недействительна", "receipt signature is invalid"));
  if (publicKey !== undefined && result.signature === "missing") {
    result.reasons.push(t("квитанция не подписана, а проверка требует подпись", "receipt is not signed but verification requires a signature"));
  }
  if (result.signature === "unchecked") result.warnings.push("signature_unchecked");
  if (result.signature === "missing" && publicKey === undefined) result.warnings.push("signature_missing");
  if (result.commit.matches === null) result.warnings.push("head_unavailable");
  if (result.commit.matches === false && !options.checkCommit) result.warnings.push("commit_mismatch");

  result.ok = result.reasons.length === 0;
  return result;
}

function signatureLabel(status: ReceiptSignatureStatus): string {
  return status === "valid"
    ? t("действительна", "valid")
    : status === "invalid"
      ? t("недействительна", "invalid")
      : status === "unchecked"
        ? t("не проверялась (нет публичного ключа)", "not checked (no public key)")
        : t("отсутствует", "missing");
}

export function renderProofVerification(result: ProofVerification): string {
  const artifactVersion = result.artifactVersion !== null
    ? t(` (версия ${String(result.artifactVersion)})`, ` (version ${String(result.artifactVersion)})`)
    : "";
  const lines = [
    t(
      `Проверка доказательства: ${result.ok ? "действительна" : "недействительна"}.`,
      `Proof verification: ${result.ok ? "valid" : "invalid"}.`,
    ),
    t(`  артефакт: ${result.path}${artifactVersion}`, `  artifact: ${result.path}${artifactVersion}`),
    t(`  вердикт: ${result.decision ?? "неизвестен"}`, `  decision: ${result.decision ?? "unknown"}`),
    t(`  квитанция: ${result.receiptPath ?? "не найдена"}`, `  receipt: ${result.receiptPath ?? "not found"}`),
    t(`  хеш квитанции: ${result.hashOk ? "в порядке" : "не совпадает"}`, `  receipt hash: ${result.hashOk ? "ok" : "mismatch"}`),
    t(`  привязка к квитанции: ${result.bound ? "в порядке" : "нарушена"}`, `  binding to receipt: ${result.bound ? "ok" : "broken"}`),
    t(`  вердикт согласован с квитанцией: ${result.decisionConsistent ? "да" : "нет"}`, `  decision matches receipt: ${result.decisionConsistent ? "yes" : "no"}`),
    t(`  подпись: ${signatureLabel(result.signature)}`, `  signature: ${signatureLabel(result.signature)}`),
  ];
  const artifactCommit = result.commit.artifact?.slice(0, 12) ?? t("нет", "none");
  const headText = result.commit.head?.slice(0, 12) ?? t("нет", "none");
  const matchText = result.commit.matches === null
    ? ""
    : result.commit.matches
      ? t(" (совпадает)", " (matches)")
      : t(" (не совпадает)", " (mismatch)");
  lines.push(t(`  коммит: ${artifactCommit}; HEAD: ${headText}${matchText}`, `  commit: ${artifactCommit}; HEAD: ${headText}${matchText}`));
  if (result.warnings.length > 0) lines.push(t(`  предупреждения: ${result.warnings.join(", ")}`, `  warnings: ${result.warnings.join(", ")}`));
  if (result.reasons.length > 0) lines.push(t(`  причины: ${result.reasons.join("; ")}`, `  reasons: ${result.reasons.join("; ")}`));
  return `${lines.join("\n")}\n`;
}
