import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readlinkSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { DiffStats } from "../types.js";
import { writeJsonAtomically } from "./atomic-json.js";
import { PilotError } from "./errors.js";
import { t } from "./i18n.js";
import { getRepoRoot, isGitRepo, runGit } from "./git.js";
import type { PreflightReport } from "./preflight.js";

export const RECEIPT_VERSION = 1;

export interface ReceiptTestRun {
  command: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  passed: boolean;
  outputTail: string;
}

export interface ReceiptIntentAssessment {
  baselineCommit: string;
  baselineDiffHash: string;
  diffHash: string;
  diffSource: string;
  criteria: Array<{
    id: string;
    text: string;
    status: "met" | "partial" | "unmet" | "unverifiable";
    evidence: string;
  }>;
}

export interface ReceiptBody {
  version: number;
  tool: "oc-pilot";
  toolVersion: string;
  createdAt: string;
  commit: string | null;
  branch: string | null;
  dirty: boolean;
  /** Fingerprint of tracked diffs and bounded untracked file contents; absent on legacy receipts. */
  worktreeHash?: string | null;
  diff: DiffStats;
  files: string[];
  tests: ReceiptTestRun | null;
  preflight: PreflightReport;
  /** Model-backed Intent check; separate from test/preflight evidence. */
  intentAssessment?: ReceiptIntentAssessment;
}

export interface Receipt extends ReceiptBody {
  hash: string;
  /** Base64 Ed25519 signature over the hash, present when the receipt was signed. */
  signature?: string;
}

export type ReceiptSignatureStatus = "valid" | "invalid" | "missing" | "unchecked";
export type ReceiptEvidenceStatus = "complete" | "incomplete" | "failed";
export type ReceiptEvidenceCheckStatus = "passed" | "failed" | "not_run";
export type ReceiptWorktreeStatus = "unchanged" | "changed" | "unchecked";

export interface ReceiptVerification {
  ok: boolean;
  hashOk: boolean;
  stale: boolean;
  worktreeStatus: ReceiptWorktreeStatus;
  commit: string | null;
  head: string | null;
  signature: ReceiptSignatureStatus;
  /** Integrity/freshness is separate from whether the recorded checks establish completion. */
  evidenceStatus: ReceiptEvidenceStatus;
  testsStatus: ReceiptEvidenceCheckStatus;
  preflightStatus: ReceiptEvidenceCheckStatus | "incomplete";
  skippedChecks: string[];
  evidenceReasons: string[];
  verificationWarnings: string[];
  reason?: string;
}

const REQUIRED_PREFLIGHT_CHECKS = ["secrets", "sast", "authz", "deps", "tests", "slop", "honeypot", "injection"] as const;

export interface ReceiptEvidence {
  status: ReceiptEvidenceStatus;
  tests: ReceiptEvidenceCheckStatus;
  preflight: ReceiptEvidenceCheckStatus | "incomplete";
  skippedChecks: string[];
  reasons: string[];
}

export function receiptEvidence(receipt: Receipt): ReceiptEvidence {
  const tests: ReceiptEvidenceCheckStatus = receipt.tests === null
    ? "not_run"
    : receipt.tests.passed && receipt.tests.exitCode === 0 && !receipt.tests.timedOut
      ? "passed"
      : "failed";
  const skippedChecks = receipt.preflight.checks
    .filter((check) => check.status === "skip")
    .map((check) => check.id);
  const failedChecks = receipt.preflight.checks
    .filter((check) => check.status === "fail")
    .map((check) => check.id);
  const observedChecks = new Set(receipt.preflight.checks.map((check) => check.id));
  const missingChecks = REQUIRED_PREFLIGHT_CHECKS.filter((id) => !observedChecks.has(id));
  const preflightFailed = receipt.preflight.status === "fail" || receipt.preflight.checks.some((check) => check.status === "fail");
  const preflightIncomplete = skippedChecks.length > 0 || missingChecks.length > 0;
  const preflight: ReceiptEvidenceCheckStatus | "incomplete" = preflightFailed
    ? "failed"
    : preflightIncomplete
      ? "incomplete"
      : "passed";
  const status: ReceiptEvidenceStatus =
    tests === "failed" || preflight === "failed"
      ? "failed"
      : tests === "not_run" || preflight === "incomplete"
        ? "incomplete"
        : "complete";
  const reasons: string[] = [];
  if (tests === "not_run") reasons.push("tests_not_run");
  else if (tests === "failed") reasons.push("tests_failed");
  if (preflightFailed) {
    reasons.push("preflight_failed");
    for (const id of failedChecks) reasons.push(`preflight_failed:${id}`);
  }
  for (const id of skippedChecks) reasons.push(`preflight_skipped:${id}`);
  for (const id of missingChecks) reasons.push(`preflight_missing:${id}`);
  return {
    status,
    tests,
    preflight,
    skippedChecks: [...skippedChecks, ...missingChecks.map((id) => `missing:${id}`)],
    reasons,
  };
}

/** Stable digest of the receipt body; the hash field itself is excluded. */
export function receiptHash(body: ReceiptBody): string {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

export function buildReceipt(body: ReceiptBody): Receipt {
  return { ...body, hash: receiptHash(body) };
}

/** Signs the receipt hash with an Ed25519 private key in PEM (PKCS#8). */
export function signReceipt(body: ReceiptBody, privateKeyPem: string): Receipt {
  const receipt = buildReceipt(body);
  let signature: string;
  try {
    signature = sign(null, Buffer.from(receipt.hash, "utf8"), createPrivateKey(privateKeyPem)).toString("base64");
  } catch {
    throw new PilotError(t("Не удалось подписать квитанцию: некорректный приватный ключ", "Could not sign the receipt: invalid private key"), {
      hint: t(
        "Ожидается Ed25519-ключ в PEM (PKCS#8). Создайте пару: oc-pilot receipt --keygen <file>.",
        "Expected an Ed25519 key in PEM (PKCS#8). Create a pair: oc-pilot receipt --keygen <file>.",
      ),
      exitCode: 2,
    });
  }
  return { ...receipt, signature };
}

export function verifyReceiptSignature(receipt: Receipt, publicKeyPem: string): boolean {
  if (!isCanonicalEd25519Signature(receipt.signature)) return false;
  try {
    return verify(
      null,
      Buffer.from(receipt.hash, "utf8"),
      createPublicKey(publicKeyPem),
      Buffer.from(receipt.signature, "base64"),
    );
  } catch {
    return false;
  }
}

export function generateReceiptKeyPair(): { privateKey: string; publicKey: string } {
  const pair = generateKeyPairSync("ed25519");
  return {
    privateKey: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

/** Public key committed with the project, so CI and agents can verify receipts. */
export function receiptPublicKeyPath(cwd: string): string {
  return join(cwd, ".oc-pilot", "receipt.pub");
}

export function readReceiptPublicKey(cwd: string): string | undefined {
  const path = receiptPublicKeyPath(cwd);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

function gitValue(cwd: string, args: string[]): string | null {
  const result = runGit(args, cwd);
  if (result.status !== 0) return null;
  const value = result.stdout.trim();
  return value === "" ? null : value;
}

/** Current HEAD, branch and dirty flag, recorded so a receipt can be matched to a checkout. */
const MAX_UNTRACKED_FILES = 200;
const MAX_UNTRACKED_BYTES = 32 * 1024 * 1024;

function worktreeFingerprint(cwd: string): string | undefined {
  const tracked = runGit(["diff", "--binary", "--no-ext-diff", "HEAD", "--"], cwd);
  if (tracked.status !== 0) return undefined;
  const untracked = runGit(["ls-files", "--others", "--exclude-standard", "-z"], cwd);
  if (untracked.status !== 0) return undefined;
  const paths = untracked.stdout.split("\0").filter(Boolean).sort();
  if (paths.length > MAX_UNTRACKED_FILES) return undefined;

  const hash = createHash("sha256");
  hash.update(tracked.stdout);
  let bytes = Buffer.byteLength(tracked.stdout);
  for (const path of paths) {
    let info;
    try {
      info = lstatSync(join(cwd, path));
    } catch {
      return undefined;
    }
    hash.update(`\0${path}\0`);
    if (info.isSymbolicLink()) {
      const target = readlinkSync(join(cwd, path));
      bytes += Buffer.byteLength(target);
      if (bytes > MAX_UNTRACKED_BYTES) return undefined;
      hash.update(`symlink:${target}`);
    } else if (info.isFile()) {
      bytes += info.size;
      if (bytes > MAX_UNTRACKED_BYTES) return undefined;
      hash.update(readFileSync(join(cwd, path)));
    } else {
      return undefined;
    }
  }
  if (bytes > MAX_UNTRACKED_BYTES) return undefined;
  return hash.digest("hex");
}

export function gitSnapshot(cwd: string): { commit: string | null; branch: string | null; dirty: boolean; worktreeHash: string | null } {
  const commit = gitValue(cwd, ["rev-parse", "HEAD"]);
  const branch = gitValue(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const status = runGit(["status", "--porcelain"], cwd);
  return {
    commit,
    branch,
    dirty: status.status === 0 && status.stdout.trim() !== "",
    worktreeHash: worktreeFingerprint(cwd) ?? null,
  };
}

function gitDir(cwd: string): string | undefined {
  if (!isGitRepo(cwd)) return undefined;
  const repoRoot = getRepoRoot(cwd);
  const result = runGit(["rev-parse", "--git-dir"], repoRoot);
  if (result.status !== 0) return undefined;
  const raw = result.stdout.trim();
  return /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(raw) ? raw : join(repoRoot, raw);
}

/**
 * The default store lives inside `.git`, so receipts never show up as
 * untracked files and never leak into a commit by accident.
 */
export function receiptPath(cwd: string): string | undefined {
  const dir = gitDir(cwd);
  return dir ? join(dir, "oc-pilot", "receipt.json") : undefined;
}

export function saveReceipt(cwd: string, receipt: Receipt, outputPath?: string): string {
  const target = outputPath ?? receiptPath(cwd);
  if (!target) {
    throw new PilotError(t(
      "Вне git-репозитория квитанцию можно сохранить только через --out",
      "Outside a git repository a receipt can only be saved with --out",
    ), {
      hint: t("Укажите --out <file> или запустите команду в git-репозитории.", "Pass --out <file> or run the command inside a git repository."),
      exitCode: 2,
    });
  }
  const resolved = isAbsolute(target) ? target : join(cwd, target);
  return writeJsonAtomically({
    resolved,
    payload: receipt,
    mode: 0o600,
    symlinkMessage: "Receipt destination must not be a symbolic link",
    failure: (error) => new PilotError(t("Не удалось атомарно сохранить квитанцию", "Could not save the receipt atomically"), {
      hint: error instanceof Error ? error.message : t("Проверьте путь и права на запись.", "Check the path and write permissions."),
      exitCode: 2,
    }),
  });
}

const PREFLIGHT_CHECK_IDS = new Set<string>(REQUIRED_PREFLIGHT_CHECKS);
const MAX_RECEIPT_BYTES = 16 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function isCanonicalEd25519Signature(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const decoded = Buffer.from(value, "base64");
  return decoded.length === 64 && decoded.toString("base64") === value;
}

function normalizedIntentCriterion(text: string): string {
  return text.trim().toLocaleLowerCase("en-US");
}

function intentCriterionId(text: string): string {
  return createHash("sha256").update(normalizedIntentCriterion(text), "utf8").digest("hex").slice(0, 16);
}

function isReceipt(value: unknown): value is Receipt {
  if (!isRecord(value)) return false;
  const preflightCheckIds = isRecord(value.preflight) && Array.isArray(value.preflight.checks)
    ? value.preflight.checks.map((check) => isRecord(check) ? check.id : undefined)
    : [];
  const intentCriteria = isRecord(value.intentAssessment) && Array.isArray(value.intentAssessment.criteria)
    ? value.intentAssessment.criteria
    : [];
  const intentCriterionIds = intentCriteria.map((criterion) => isRecord(criterion) ? criterion.id : undefined);
  const intentCriterionTexts = intentCriteria.map((criterion) =>
    isRecord(criterion) && typeof criterion.text === "string" ? normalizedIntentCriterion(criterion.text) : undefined);
  if (
    value.version !== RECEIPT_VERSION ||
    value.tool !== "oc-pilot" ||
    typeof value.toolVersion !== "string" || value.toolVersion.length < 1 || value.toolVersion.length > 100 ||
    !isCanonicalTimestamp(value.createdAt) ||
    !(value.commit === null || typeof value.commit === "string") ||
    !(value.branch === null || typeof value.branch === "string") ||
    typeof value.dirty !== "boolean" ||
    typeof value.hash !== "string" ||
    !/^[a-f0-9]{64}$/i.test(value.hash) ||
     !(value.signature === undefined || isCanonicalEd25519Signature(value.signature)) ||
    !(value.worktreeHash === undefined || value.worktreeHash === null || (typeof value.worktreeHash === "string" && /^[a-f0-9]{64}$/i.test(value.worktreeHash))) ||
    !Array.isArray(value.files) ||
    !value.files.every((file) => typeof file === "string") ||
    !isRecord(value.diff) ||
    !isNonNegativeInteger(value.diff.files) ||
    !isNonNegativeInteger(value.diff.additions) ||
    !isNonNegativeInteger(value.diff.deletions) ||
    !(value.tests === null || (isRecord(value.tests) &&
      typeof value.tests.command === "string" &&
      (value.tests.exitCode === null || Number.isInteger(value.tests.exitCode)) &&
      typeof value.tests.timedOut === "boolean" &&
      isNonNegativeInteger(value.tests.durationMs) &&
      typeof value.tests.passed === "boolean" &&
      typeof value.tests.outputTail === "string")) ||
    !isRecord(value.preflight) ||
    (value.preflight.status !== "pass" && value.preflight.status !== "fail") ||
    !Array.isArray(value.preflight.checks) ||
    !value.preflight.checks.every((check) => isRecord(check) &&
      typeof check.id === "string" && PREFLIGHT_CHECK_IDS.has(check.id) &&
      typeof check.label === "string" &&
      (check.status === "pass" || check.status === "fail" || check.status === "skip") &&
      typeof check.summary === "string" &&
      Array.isArray(check.details) && check.details.every((detail) => typeof detail === "string")) ||
    new Set(preflightCheckIds).size !== preflightCheckIds.length ||
    !isRecord(value.preflight.diff) ||
    typeof value.preflight.diff.source !== "string" ||
    !isNonNegativeInteger(value.preflight.diff.files) ||
    !isNonNegativeInteger(value.preflight.diff.additions) ||
    !isNonNegativeInteger(value.preflight.diff.deletions) ||
    !(value.intentAssessment === undefined || isRecord(value.intentAssessment) &&
      typeof value.intentAssessment.baselineCommit === "string" && /^[0-9a-f]{40,64}$/i.test(value.intentAssessment.baselineCommit) &&
      typeof value.intentAssessment.baselineDiffHash === "string" && /^[0-9a-f]{64}$/i.test(value.intentAssessment.baselineDiffHash) &&
      typeof value.intentAssessment.diffHash === "string" && /^[0-9a-f]{64}$/i.test(value.intentAssessment.diffHash) &&
      typeof value.intentAssessment.diffSource === "string" && value.intentAssessment.diffSource.length <= 1000 &&
      Array.isArray(value.intentAssessment.criteria) && value.intentAssessment.criteria.length >= 1 && value.intentAssessment.criteria.length <= 30 &&
      value.intentAssessment.criteria.every((criterion) => isRecord(criterion) &&
        typeof criterion.id === "string" && /^[0-9a-f]{16}$/.test(criterion.id) &&
        typeof criterion.text === "string" && criterion.id === intentCriterionId(criterion.text) &&
        criterion.text.trim().length >= 3 && criterion.text.length <= 2000 &&
        (criterion.status === "met" || criterion.status === "partial" || criterion.status === "unmet" || criterion.status === "unverifiable") &&
        typeof criterion.evidence === "string" && criterion.evidence.length <= 800) &&
      new Set(intentCriterionIds).size === intentCriterionIds.length &&
      new Set(intentCriterionTexts).size === intentCriterionTexts.length)
  ) return false;
  return true;
}

export function readReceipt(path: string): Receipt {
  if (!existsSync(path)) {
    throw new PilotError(t(`Квитанция не найдена: ${path}`, `Receipt not found: ${path}`), {
      hint: t(
        "Сначала выполните `oc-pilot receipt`, затем проверяйте сохранённый файл.",
        "Run `oc-pilot receipt` first, then verify the saved file.",
      ),
      exitCode: 2,
    });
  }
  let parsed: unknown;
  let fd: number | undefined;
  try {
    const pathInfo = lstatSync(path);
    if (!pathInfo.isFile()) throw new Error("receipt is not a regular file");
    fd = openSync(path, "r");
    const info = fstatSync(fd);
    if (!info.isFile() || info.dev !== pathInfo.dev || info.ino !== pathInfo.ino || info.size > MAX_RECEIPT_BYTES) {
      throw new Error("receipt exceeds size limit");
    }
    const bytes = Buffer.allocUnsafe(MAX_RECEIPT_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(fd, bytes, length, bytes.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length > MAX_RECEIPT_BYTES) throw new Error("receipt exceeds size limit");
    parsed = JSON.parse(bytes.subarray(0, length).toString("utf8"));
  } catch {
    throw new PilotError(t(`Не удалось прочитать квитанцию: ${path}`, `Could not read the receipt: ${path}`), {
      hint: t(
        "Файл повреждён, не является обычным файлом, превышает лимит 16 МиБ или это не JSON.",
        "The file is corrupted, not a regular file, exceeds the 16 MiB limit, or is not JSON.",
      ),
      exitCode: 2,
    });
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Do not mask the parse/validation result with a best-effort close error.
      }
    }
  }
  if (!isReceipt(parsed)) {
    const unsupportedVersion = isRecord(parsed) && parsed.version !== RECEIPT_VERSION
      ? t(
          ` Версия ${String(parsed.version)} не поддерживается; ожидается ${RECEIPT_VERSION}.`,
          ` Version ${String(parsed.version)} is not supported; expected ${RECEIPT_VERSION}.`,
        )
      : "";
    throw new PilotError(t(`Не удалось прочитать квитанцию: ${path}`, `Could not read the receipt: ${path}`), {
      hint: `${t("Структура файла не соответствует формату квитанции oc-pilot.", "The file structure does not match the oc-pilot receipt format.")}${unsupportedVersion}`,
      exitCode: 2,
    });
  }
  return parsed;
}

export function verifyReceipt(cwd: string, receipt: Receipt, publicKeyPem?: string): ReceiptVerification {
  const { hash, signature, ...body } = receipt;
  const hashOk = hash === receiptHash(body as ReceiptBody);
  const head = gitValue(cwd, ["rev-parse", "HEAD"]);
  const currentWorktreeHash = receipt.worktreeHash ? worktreeFingerprint(cwd) : undefined;
  const worktreeStatus: ReceiptWorktreeStatus = receipt.worktreeHash === undefined || currentWorktreeHash === undefined
    ? "unchecked"
    : currentWorktreeHash === receipt.worktreeHash
      ? "unchanged"
      : "changed";
  const stale = (receipt.commit !== null && head !== null && receipt.commit !== head) || worktreeStatus === "changed";

  const signatureFormatValid = signature === undefined || isCanonicalEd25519Signature(signature);
  const signatureStatus: ReceiptSignatureStatus =
    !signatureFormatValid
      ? "invalid"
      : publicKeyPem === undefined
      ? signature
        ? "unchecked"
        : "missing"
      : signature
        ? verifyReceiptSignature(receipt, publicKeyPem)
          ? "valid"
          : "invalid"
        : "missing";

  const evidence = receiptEvidence(receipt);
  const verificationWarnings: string[] = [];
  if (signatureStatus === "missing") verificationWarnings.push("signature_missing");
  else if (signatureStatus === "unchecked") verificationWarnings.push("signature_unchecked");
  if (worktreeStatus === "unchecked") verificationWarnings.push("worktree_unchecked");
  if (receipt.commit !== null && head === null) verificationWarnings.push("head_unavailable");

  let reason: string | undefined;
  if (receipt.version !== RECEIPT_VERSION) {
    reason = t(
      `версия квитанции ${receipt.version}, ожидается ${RECEIPT_VERSION}`,
      `receipt version ${receipt.version}, expected ${RECEIPT_VERSION}`,
    );
  } else if (!hashOk) {
    reason = t("хеш не совпадает: файл изменён после создания", "hash mismatch: the file changed after creation");
  } else if (stale) {
    reason = worktreeStatus === "changed"
      ? t("рабочее дерево изменилось после создания квитанции", "the worktree changed after the receipt was created")
      : t(
          `квитанция выдана для ${receipt.commit?.slice(0, 12)}, а HEAD сейчас ${head?.slice(0, 12)}`,
          `receipt was issued for ${receipt.commit?.slice(0, 12)}, but HEAD is now ${head?.slice(0, 12)}`,
        );
  } else if (signatureStatus === "invalid") {
    reason = !signatureFormatValid
      ? t("некорректный формат подписи квитанции", "invalid receipt signature format")
      : t("подпись не совпадает: квитанция подписана другим ключом или изменена", "signature mismatch: the receipt was signed with another key or modified");
  } else if (publicKeyPem !== undefined && signatureStatus === "missing") {
    reason = t("квитанция не подписана, а проверка требует подпись", "the receipt is unsigned, but verification requires a signature");
  }

  return {
    ok: hashOk && !stale && reason === undefined,
    hashOk,
    stale,
    worktreeStatus,
    commit: receipt.commit,
    head,
    signature: signatureStatus,
    evidenceStatus: evidence.status,
    testsStatus: evidence.tests,
    preflightStatus: evidence.preflight,
    skippedChecks: evidence.skippedChecks,
    evidenceReasons: evidence.reasons,
    verificationWarnings,
    reason,
  };
}

/** Human-readable summary printed after a receipt is created or checked. */
export function renderReceipt(receipt: Receipt, savedPath?: string): string {
  const lines = [
    t(
      `Квитанция: ${receipt.commit?.slice(0, 12) ?? "без коммита"} (${receipt.branch ?? "detached"}, ${
        receipt.dirty ? "рабочее дерево изменено" : "чистое дерево"
      })`,
      `Receipt: ${receipt.commit?.slice(0, 12) ?? "no commit"} (${receipt.branch ?? "detached"}, ${
        receipt.dirty ? "dirty worktree" : "clean worktree"
      })`,
    ),
    t(
      `Дифф: ${receipt.diff.files} файл(ов), +${receipt.diff.additions} / -${receipt.diff.deletions}`,
      `Diff: ${receipt.diff.files} file(s), +${receipt.diff.additions} / -${receipt.diff.deletions}`,
    ),
  ];
  if (receipt.worktreeHash === undefined) {
    lines.push(t("Состояние дерева: не проверяется (старая квитанция)", "Worktree state: not checked (old receipt)"));
  } else if (receipt.worktreeHash === null) {
    lines.push(t("Состояние дерева: снимок недоступен", "Worktree state: snapshot unavailable"));
  } else {
    lines.push(t("Состояние дерева: сохранён отпечаток файлов", "Worktree state: file fingerprint saved"));
  }

  if (receipt.tests) {
    lines.push(t(
      `Тесты: ${receipt.tests.command} — ${receipt.tests.passed ? "пройдены" : "провалены"} (${receipt.tests.durationMs} мс)`,
      `Tests: ${receipt.tests.command} — ${receipt.tests.passed ? "passed" : "failed"} (${receipt.tests.durationMs} ms)`,
    ));
  } else {
    lines.push(t("Тесты: не запускались", "Tests: not run"));
  }

  const evidence = receiptEvidence(receipt);
  lines.push(t(
    `Доказательства: ${evidence.status} (тесты: ${evidence.tests}; preflight: ${evidence.preflight})`,
    `Evidence: ${evidence.status} (tests: ${evidence.tests}; preflight: ${evidence.preflight})`,
  ));
  if (evidence.reasons.length > 0) {
    lines.push(t(`Причины: ${evidence.reasons.join(", ")}`, `Reasons: ${evidence.reasons.join(", ")}`));
  }
  if (evidence.skippedChecks.length > 0) {
    lines.push(t(
      `Проверки, требующие внимания: ${evidence.skippedChecks.join(", ")}`,
      `Checks needing attention: ${evidence.skippedChecks.join(", ")}`,
    ));
  }

  const failed = receipt.preflight.checks.filter((check) => check.status === "fail").length;
  const skipped = receipt.preflight.checks.filter((check) => check.status === "skip").length;
  const observedPreflightChecks = new Set(receipt.preflight.checks.map((check) => check.id));
  const missingPreflightChecks = REQUIRED_PREFLIGHT_CHECKS.filter((id) => !observedPreflightChecks.has(id)).length;
  const preflightNotRun = receipt.preflight.checks.length === 0 ||
    receipt.preflight.checks.every((check) => check.status === "skip");
  const verdict = preflightNotRun
    ? t("не запускался", "not run")
    : receipt.preflight.status === "fail" || failed > 0
      ? t("провален", "failed")
      : skipped > 0 || missingPreflightChecks > 0
        ? t("неполный", "incomplete")
        : t("пройден", "passed");
  lines.push(t(
    `Preflight: ${verdict} — проверок с замечаниями: ${failed} из ${receipt.preflight.checks.length}${skipped > 0 ? `; пропущено: ${skipped}` : ""}${missingPreflightChecks > 0 ? `; отсутствует: ${missingPreflightChecks}` : ""}`,
    `Preflight: ${verdict} — checks with findings: ${failed} of ${receipt.preflight.checks.length}${skipped > 0 ? `; skipped: ${skipped}` : ""}${missingPreflightChecks > 0 ? `; missing: ${missingPreflightChecks}` : ""}`,
  ));
  if (receipt.intentAssessment) {
    const counts = { met: 0, partial: 0, unmet: 0, unverifiable: 0 };
    for (const criterion of receipt.intentAssessment.criteria) counts[criterion.status] += 1;
    lines.push(t(
      `Intent assessment: модельная оценка сохранённых критериев (met ${counts.met}, partial ${counts.partial}, unmet ${counts.unmet}, unverifiable ${counts.unverifiable})`,
      `Intent assessment: model evaluation of the stored criteria (met ${counts.met}, partial ${counts.partial}, unmet ${counts.unmet}, unverifiable ${counts.unverifiable})`,
    ));
    lines.push(t(
      "Тесты и preflight не являются доказательством выполнения Intent.",
      "Tests and preflight are not proof that Intent was fulfilled.",
    ));
  }
  lines.push(t(`Хеш: ${receipt.hash}`, `Hash: ${receipt.hash}`));
  if (receipt.signature) lines.push(t("Подпись: Ed25519", "Signature: Ed25519"));
  if (savedPath) lines.push(t(`Сохранено: ${savedPath}`, `Saved: ${savedPath}`));
  return `${lines.join("\n")}\n`;
}
