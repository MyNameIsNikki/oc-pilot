import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { collectAddedLines } from "./alien-dna.js";
import { PilotError } from "./errors.js";
import { scanSource, type SastSeverity } from "./sast.js";
import { readRepository } from "./slop/collect.js";
import { isCodeFile, isGeneratedPath, isTestFile } from "./slop/source.js";

export type AntibodySeverity = SastSeverity;

export interface AntibodySignature {
  id: string;
  rule: string;
  severity: AntibodySeverity;
  message: string;
  snippet: string;
  normalized: string;
  file?: string;
  createdAt: string;
}

export interface AntibodyStore {
  version: 1;
  signatures: AntibodySignature[];
}

export interface AntibodyLearnResult {
  scanned: number;
  findings: number;
  added: number;
  total: number;
  store: string;
}

export interface AntibodyMatch {
  signatureId: string;
  rule: string;
  severity: AntibodySeverity;
  path: string;
  line: number;
  evidence: string;
}

export interface AntibodyScanReport {
  signatures: number;
  addedLines: number;
  matches: AntibodyMatch[];
  summary: string;
  content: string;
}

export interface AntibodyListReport {
  signatures: AntibodySignature[];
  content: string;
}

export interface AntibodyForgetResult {
  removed: boolean;
  remaining: number;
}

export interface AntibodyClearResult {
  removed: number;
}

export const ANTIBODY_STORE = ".oc-pilot/antibodies.json";
const STORE_VERSION = 1;
const MAX_STORE_BYTES = 16 * 1024 * 1024;
const MAX_SIGNATURES = 10_000;

const KEYWORDS = new Set([
  "const",
  "let",
  "var",
  "function",
  "return",
  "await",
  "async",
  "true",
  "false",
  "null",
  "undefined",
  "this",
  "new",
  "if",
  "else",
  "for",
  "while",
  "import",
  "from",
  "require",
  "export",
  "default",
]);

export function antibodyStorePath(cwd: string): string {
  return join(cwd, ".oc-pilot", "antibodies.json");
}

/** Normalizes a source line so formatting and quotes do not hide a repeat. */
export function normalizeSnippet(text: string): string {
  return text
    .trim()
    .replace(/\/\/.*$/, "")
    .replace(/\s+/g, " ")
    .replace(/["'`][^"'`]*["'`]/g, '"str"')
    .replace(/;\s*$/, "")
    .slice(0, 200);
}

function tokensOf(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const token of text.split(/[^A-Za-z0-9_$]+/)) {
    if (token.length >= 3 && !KEYWORDS.has(token)) tokens.add(token);
  }
  return tokens;
}

function similarity(left: string, right: string): number {
  const a = tokensOf(left);
  const b = tokensOf(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / Math.max(a.size, b.size);
}

function signatureId(rule: string, normalized: string): string {
  return `ab_${createHash("sha256").update(`${rule}:${normalized}`).digest("hex").slice(0, 16)}`;
}

function emptyStore(): AntibodyStore {
  return { version: STORE_VERSION, signatures: [] };
}

export function readAntibodyStore(cwd: string): AntibodyStore {
  const path = antibodyStorePath(cwd);
  let fd: number | undefined;
  try {
    let pathInfo;
    try {
      pathInfo = lstatSync(path);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return emptyStore();
      throw error;
    }
    if (!pathInfo.isFile()) throw new Error("store is not a regular file");
    fd = openSync(path, "r");
    const info = fstatSync(fd);
    if (!info.isFile() || info.dev !== pathInfo.dev || info.ino !== pathInfo.ino || info.size > MAX_STORE_BYTES) {
      throw new Error("store exceeds size limit or changed while opening");
    }
    const bytes = Buffer.allocUnsafe(MAX_STORE_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_STORE_BYTES) throw new Error("store exceeds size limit");
    const parsed: unknown = JSON.parse(bytes.subarray(0, length).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid store envelope");
    const envelope = parsed as Record<string, unknown>;
    if (envelope.version !== STORE_VERSION || !Array.isArray(envelope.signatures) || envelope.signatures.length > MAX_SIGNATURES) {
      throw new Error("unsupported store version or signature list");
    }
    const ids = new Set<string>();
    const signatures: AntibodySignature[] = [];
    for (const item of envelope.signatures) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("invalid signature entry");
      const record = item as Record<string, unknown>;
      if (
        typeof record.id !== "string" || record.id.length < 1 || record.id.length > 200 ||
        typeof record.rule !== "string" || record.rule.length < 1 || record.rule.length > 200 ||
        (record.severity !== "high" && record.severity !== "medium" && record.severity !== "low") ||
        typeof record.message !== "string" || record.message.length < 1 || record.message.length > 4000 ||
        typeof record.snippet !== "string" || record.snippet.length < 1 || record.snippet.length > 4000 ||
        typeof record.normalized !== "string" || record.normalized.length < 1 || record.normalized.length > 200 ||
        !(record.file === undefined || typeof record.file === "string" && record.file.length >= 1 && record.file.length <= 2000) ||
        typeof record.createdAt !== "string" || !Number.isFinite(Date.parse(record.createdAt)) ||
        ids.has(record.id)
      ) throw new Error("invalid or duplicate antibody signature");
      ids.add(record.id);
      signatures.push(record as unknown as AntibodySignature);
    }
    return { version: STORE_VERSION, signatures };
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 160) : "invalid data";
    throw new PilotError(`Antibody store cannot be read safely: ${ANTIBODY_STORE}`, {
      hint: `The store was not changed. Preserve or repair it before retrying. Reason: ${reason}`,
      exitCode: 2,
    });
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* Do not mask the read result. */ }
    }
  }
}

function writeAntibodyStore(cwd: string, store: AntibodyStore): void {
  const path = antibodyStorePath(cwd);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (existing?.isSymbolicLink()) throw new Error("Antibody store destination must not be a symbolic link");
    writeFileSync(temporary, `${JSON.stringify(store, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* best effort cleanup */ }
    throw new PilotError("Antibody store cannot be saved atomically", {
      hint: error instanceof Error ? error.message : "Check the store path and write permissions.",
      exitCode: 2,
    });
  }
}

/** Learns every SAST finding in the repository as a reusable signature. */
export function learnAntibodies(cwd: string): AntibodyLearnResult {
  const repo = readRepository(cwd);
  const store = readAntibodyStore(cwd);
  const byId = new Map(store.signatures.map((signature) => [signature.id, signature]));
  const createdAt = new Date().toISOString();
  let findings = 0;
  let added = 0;

  for (const file of repo.files) {
    if (!isCodeFile(file.path) || isGeneratedPath(file.path) || isTestFile(file.path)) continue;
    const result = scanSource(file.path, file.text);
    for (const finding of result.findings) {
      findings += 1;
      const normalized = normalizeSnippet(finding.snippet);
      if (!normalized) continue;
      const id = signatureId(finding.rule, normalized);
      if (byId.has(id)) continue;
      byId.set(id, {
        id,
        rule: finding.rule,
        severity: finding.severity,
        message: finding.message,
        snippet: finding.snippet,
        normalized,
        file: finding.file,
        createdAt,
      });
      added += 1;
    }
  }

  const next: AntibodyStore = { version: STORE_VERSION, signatures: [...byId.values()] };
  writeAntibodyStore(cwd, next);
  return { scanned: repo.files.length, findings, added, total: next.signatures.length, store: ANTIBODY_STORE };
}

export function listAntibodies(cwd: string): AntibodyListReport {
  const store = readAntibodyStore(cwd);
  const signatures = [...store.signatures].sort((left, right) => left.rule.localeCompare(right.rule) || left.id.localeCompare(right.id));
  const lines = [`Antibody: подписей ${String(signatures.length)}.`];
  if (signatures.length === 0) {
    lines.push("Подписей нет. Сначала выполните oc-pilot antibody learn.");
  } else {
    for (const signature of signatures) {
      lines.push(
        `${signature.id} ${signature.severity.padEnd(6)} ${signature.rule.padEnd(20)} ${signature.snippet}`,
      );
    }
  }
  return { signatures, content: `${lines.join("\n")}\n` };
}

export function forgetAntibody(cwd: string, id: string): AntibodyForgetResult {
  const store = readAntibodyStore(cwd);
  const next = store.signatures.filter((signature) => signature.id !== id);
  if (next.length === store.signatures.length) return { removed: false, remaining: next.length };
  writeAntibodyStore(cwd, { version: STORE_VERSION, signatures: next });
  return { removed: true, remaining: next.length };
}

export function clearAntibodies(cwd: string): AntibodyClearResult {
  const store = readAntibodyStore(cwd);
  const path = antibodyStorePath(cwd);
  if (existsSync(path)) rmSync(path, { force: true });
  return { removed: store.signatures.length };
}

function isComment(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*") || trimmed.startsWith("/*");
}

function matchingSignature(
  path: string,
  line: string,
  signatures: AntibodySignature[],
): AntibodySignature | undefined {
  const normalized = normalizeSnippet(line);
  if (!normalized) return undefined;
  const exact = signatures.find((signature) => signature.normalized === normalized);
  if (exact) return exact;

  const detected = scanSource(path, line).findings;
  for (const finding of detected) {
    const known = signatures.find((signature) => signature.rule === finding.rule);
    if (known) return known;
  }

  let best: AntibodySignature | undefined;
  let bestScore = 0;
  for (const signature of signatures) {
    const score = similarity(normalized, signature.normalized);
    if (score > bestScore) {
      bestScore = score;
      best = signature;
    }
  }
  return bestScore >= 0.6 ? best : undefined;
}

/** Flags added diff lines that repeat a learned vulnerability pattern. */
export function scanAntibodies(cwd: string, diff: string): AntibodyScanReport {
  const store = readAntibodyStore(cwd);
  const added = collectAddedLines(diff).filter(
    (line) => isCodeFile(line.path) && !isGeneratedPath(line.path) && !isTestFile(line.path),
  );
  const matches: AntibodyMatch[] = [];
  const seen = new Set<string>();

  for (const line of added) {
    if (!line.text.trim() || isComment(line.text)) continue;
    const signature = matchingSignature(line.path, line.text, store.signatures);
    if (!signature) continue;
    const key = `${signature.id}:${line.path}:${String(line.line)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push({
      signatureId: signature.id,
      rule: signature.rule,
      severity: signature.severity,
      path: line.path,
      line: line.line,
      evidence: line.text.trim().slice(0, 200),
    });
  }

  const summary =
    matches.length > 0
      ? `[ANTIBODY MATCH]: в diff вернулся известный паттерн уязвимости (${String(matches.length)}).`
      : "[ANTIBODY CLEAN]: известных паттернов уязвимости в diff нет.";
  const lines = [
    `Antibody: подписей ${String(store.signatures.length)}, добавленных строк ${String(added.length)}, совпадений ${String(matches.length)}.`,
  ];
  for (const match of matches) {
    lines.push(
      `  ${match.severity.toUpperCase().padEnd(6)} ${match.rule.padEnd(20)} ${match.path}:${String(match.line)} — ${match.evidence}`,
    );
  }
  lines.push("", summary);
  return {
    signatures: store.signatures.length,
    addedLines: added.length,
    matches,
    summary,
    content: `${lines.join("\n")}\n`,
  };
}
