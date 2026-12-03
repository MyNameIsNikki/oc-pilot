import { createHash } from "node:crypto";
import { closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { collectGitDiff, runGit } from "./git.js";
import { PilotError } from "./errors.js";

export type CriterionStatus = "met" | "partial" | "unmet" | "unverifiable";

export interface IntentCriterionResult {
  text: string;
  status: CriterionStatus;
  evidence: string;
}

export type IntentStatus = "met" | "partial" | "unmet" | "inconclusive" | "error";

export interface IntentReport {
  source: string;
  results: IntentCriterionResult[];
  counts: Record<CriterionStatus, number>;
  status: IntentStatus;
  summary: string;
  content: string;
}

export type SphinxStatus = "clear" | "ambiguous" | "error";

export interface SphinxReport {
  status: SphinxStatus;
  questions: string[];
  assumptions: string[];
  criteria: string[];
  summary: string;
  content: string;
}

const MAX_CRITERIA = 30;
const MAX_ITEMS = 10;
const MAX_PERSISTED_INTENT_BYTES = 128 * 1024;
const MAX_INTENT_SOURCE_LENGTH = 200;

export interface PersistedIntent {
  version: 1;
  createdAt: string;
  source: string;
  baselineCommit: string;
  baselineDiffHash: string;
  criteria: Array<{ id: string; text: string }>;
}

export interface IntentDriftReport {
  status: "unchanged" | "changed" | "unavailable";
  baselineCommit: string;
  currentCommit: string | null;
  baselineDiffHash: string;
  currentDiffHash: string | null;
  criteria: Array<{ id: string; text: string; status: "needs_review" | "not_evaluated" }>;
  message: string;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizedCriterion(text: string): string {
  return text.trim().toLocaleLowerCase("en-US");
}

function criterionId(text: string): string {
  return sha256(normalizedCriterion(text)).slice(0, 16);
}

function intentPath(cwd: string): string {
  const repoRoot = collectGitDiff({ cwd }).repoRoot;
  return join(repoRoot, ".oc-pilot", "intent.json");
}

function validatePersistedIntent(value: unknown): value is PersistedIntent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 ||
    typeof record.createdAt !== "string" ||
    !Number.isFinite(Date.parse(record.createdAt)) ||
    typeof record.source !== "string" || record.source.length < 1 || record.source.length > MAX_INTENT_SOURCE_LENGTH ||
    typeof record.baselineCommit !== "string" ||
    !/^[0-9a-f]{40,64}$/i.test(record.baselineCommit) ||
    typeof record.baselineDiffHash !== "string" ||
    !/^[0-9a-f]{64}$/i.test(record.baselineDiffHash) ||
    !Array.isArray(record.criteria) || record.criteria.length < 1 || record.criteria.length > MAX_CRITERIA
  ) return false;
  const seenIds = new Set<string>();
  const seenText = new Set<string>();
  return record.criteria.every((criterion) => {
    if (!criterion || typeof criterion !== "object" || Array.isArray(criterion)) return false;
    const item = criterion as Record<string, unknown>;
    if (
      typeof item.id !== "string" || !/^[0-9a-f]{16}$/.test(item.id) ||
      typeof item.text !== "string" || item.text.trim().length < 3 || item.text.length > 2000
    ) return false;
    const canonicalText = normalizedCriterion(item.text);
    if (item.id !== criterionId(item.text) || seenIds.has(item.id) || seenText.has(canonicalText)) return false;
    seenIds.add(item.id);
    seenText.add(canonicalText);
    return true;
  });
}

export function saveIntent(cwd: string, rawCriteria: string, source = "manual", replace = false): PersistedIntent {
  const criteria = parseCriteria(rawCriteria);
  if (criteria.length === 0) {
    throw new PilotError("Нужны критерии приёмки", { hint: "Передайте критерии списком или текстом.", exitCode: 2 });
  }
  const normalizedSource = typeof source === "string" ? source.trim() : "";
  if (!normalizedSource || normalizedSource.length > MAX_INTENT_SOURCE_LENGTH) {
    throw new PilotError("Некорректный источник Intent", {
      hint: `Источник должен содержать от 1 до ${MAX_INTENT_SOURCE_LENGTH} символов.`,
      exitCode: 2,
    });
  }
  const normalizedCriteria = criteria.map(normalizedCriterion);
  if (new Set(normalizedCriteria).size !== normalizedCriteria.length) {
    throw new PilotError("Критерии Intent повторяются", {
      hint: "Удалите критерии, отличающиеся только регистром или пробелами.",
      exitCode: 2,
    });
  }
  const path = intentPath(cwd);
  let existing;
  try {
    existing = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new PilotError("Не удалось проверить сохранённый Intent", { exitCode: 2 });
    }
  }
  if (existing && !replace) {
    throw new PilotError("Intent уже сохранён", { hint: "Передайте --replace, чтобы явно заменить критерии.", exitCode: 2 });
  }
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) {
    throw new PilotError("Файл Intent должен быть обычным файлом", { exitCode: 2 });
  }
  const repoRoot = collectGitDiff({ cwd }).repoRoot;
  const head = runGit(["rev-parse", "--verify", "HEAD"], repoRoot);
  if (head.status !== 0 || !/^[0-9a-f]{40,64}$/i.test(head.stdout.trim())) {
    throw new PilotError("Нужен доступный HEAD для фиксации Intent", { exitCode: 2 });
  }
  const diff = collectGitDiff({ cwd: repoRoot }).diff;
  const stored: PersistedIntent = {
    version: 1,
    createdAt: new Date().toISOString(),
    source: normalizedSource,
    baselineCommit: head.stdout.trim(),
    baselineDiffHash: sha256(diff),
    criteria: criteria.map((text) => ({ id: criterionId(text), text })),
  };
  const json = `${JSON.stringify(stored, null, 2)}\n`;
  if (Buffer.byteLength(json, "utf8") > MAX_PERSISTED_INTENT_BYTES) {
    throw new PilotError("Intent превышает лимит размера", { exitCode: 2 });
  }
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temp, json, { encoding: "utf8", flag: "wx", mode: 0o600 });
    if (replace) renameSync(temp, path);
    else {
      linkSync(temp, path);
      unlinkSync(temp);
    }
  } catch (error) {
    try { unlinkSync(temp); } catch { /* best effort cleanup */ }
    throw new PilotError("Не удалось атомарно сохранить Intent", {
      hint: error instanceof Error ? error.message : "Проверьте права на запись.",
      exitCode: 2,
    });
  }
  return stored;
}

export function readPersistedIntent(cwd: string): PersistedIntent {
  const path = intentPath(cwd);
  let fd: number | undefined;
  try {
    const before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_PERSISTED_INTENT_BYTES) throw new Error("invalid file");
    fd = openSync(path, "r");
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > MAX_PERSISTED_INTENT_BYTES) {
      throw new Error("changed file");
    }
    const buffer = Buffer.alloc(MAX_PERSISTED_INTENT_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const count = readSync(fd, buffer, total, buffer.length - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > MAX_PERSISTED_INTENT_BYTES) throw new Error("oversized file");
    const parsed: unknown = JSON.parse(buffer.toString("utf8", 0, total));
    if (!validatePersistedIntent(parsed)) throw new Error("invalid structure");
    return parsed;
  } catch {
    throw new PilotError("Не удалось прочитать сохранённый Intent", {
      hint: "Проверьте .oc-pilot/intent.json или создайте Intent заново.",
      exitCode: 2,
    });
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* best effort descriptor cleanup */ }
    }
  }
}

export function inspectIntentDrift(cwd: string): IntentDriftReport {
  const intent = readPersistedIntent(cwd);
  const criteria = intent.criteria.map((criterion) => ({ ...criterion, status: "not_evaluated" as const }));
  try {
    const repoRoot = collectGitDiff({ cwd }).repoRoot;
    const { diff } = collectGitDiff({ cwd: repoRoot });
    const head = runGit(["rev-parse", "--verify", "HEAD"], repoRoot);
    if (head.status !== 0) throw new Error("HEAD unavailable");
    const currentDiffHash = sha256(diff);
    const currentCommit = head.stdout.trim();
    const changed = currentCommit !== intent.baselineCommit || currentDiffHash !== intent.baselineDiffHash;
    return {
      status: changed ? "changed" : "unchanged",
      baselineCommit: intent.baselineCommit,
      currentCommit,
      baselineDiffHash: intent.baselineDiffHash,
      currentDiffHash,
      criteria: criteria.map((criterion) => ({ ...criterion, status: changed ? "needs_review" : "not_evaluated" })),
      message: changed
        ? "Изменения отличаются от сохранённого baseline; повторно проверьте критерии через intent check."
        : "Diff совпадает с сохранённым baseline. Это не подтверждает выполнение критериев.",
    };
  } catch {
    return {
      status: "unavailable",
      baselineCommit: intent.baselineCommit,
      currentCommit: null,
      baselineDiffHash: intent.baselineDiffHash,
      currentDiffHash: null,
      criteria,
      message: "Не удалось сравнить diff с baseline; критерии остаются непроверенными.",
    };
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** Parses a Markdown checklist, numbered list or plain lines into criteria. */
export function parseCriteria(text: string): string[] {
  const criteria: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    const cleaned = line
      .replace(/^[-*]\s*\[[ xX]\]\s*/, "")
      .replace(/^[-*]\s+/, "")
      .replace(/^\d+[.)]\s+/, "")
      .trim();
    if (cleaned.length >= 3) criteria.push(cleaned);
  }
  return unique(criteria).slice(0, MAX_CRITERIA);
}

function jsonObject(text: string): Record<string, unknown> | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function stringList(value: unknown, limit = MAX_ITEMS): string[] {
  if (!Array.isArray(value)) return [];
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const text = item.trim();
    if (!text) continue;
    items.push(text.slice(0, 500));
    if (items.length >= limit) break;
  }
  return items;
}

/** Parses the model's per-criterion verdicts and aligns them to the original list. */
export function parseIntentResults(text: string, criteria: string[]): IntentCriterionResult[] | undefined {
  const parsed = jsonObject(text);
  if (!parsed || !Array.isArray(parsed.criteria)) return undefined;
  const raw = parsed.criteria.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
  );
  if (raw.length === 0) return undefined;

  const keyed = new Map<string, Record<string, unknown>[]>();
  for (const item of raw) {
    if (typeof item.text !== "string") continue;
    const key = normalizedCriterion(item.text);
    const matches = keyed.get(key) ?? [];
    matches.push(item);
    keyed.set(key, matches);
  }

  return criteria.map((criterion) => {
    const matches = keyed.get(normalizedCriterion(criterion)) ?? [];
    const item = matches.length === 1 ? matches[0] : undefined;
    const status =
      typeof item?.status === "string" &&
      ["met", "partial", "unmet", "unverifiable"].includes(item.status)
        ? (item.status as CriterionStatus)
        : "unverifiable";
    const evidence = matches.length > 1
      ? "модель вернула несколько оценок для одного критерия"
      : typeof item?.evidence === "string" && item.evidence.trim()
      ? item.evidence.trim().slice(0, 800)
      : "модель не вернула оценку с точным текстом критерия";
    return { text: criterion, status, evidence };
  });
}

export function buildIntentPrompt(criteria: string[], diff: string, context?: string): string {
  const cappedDiff = diff.length > 60_000 ? diff.slice(0, 60_000) : diff;
  return [
    "You are an acceptance-criteria auditor. Decide whether each criterion is satisfied by the proposed diff.",
    "Statuses: met (the diff clearly implements it), partial (some of it is present), unmet (the diff contradicts it or omits required behavior), unverifiable (the diff cannot show it).",
    "Evidence must point to a concrete file, line or behavior in the diff. Do not invent criteria and do not judge the author.",
    context ? `Extra context from the author:\n${context}` : "",
    "Return strict JSON only, with no markdown and no prose outside the object:",
    '{"criteria":[{"text":"exact criterion","status":"met","evidence":"src/auth.ts adds the reset endpoint"}]}',
    "",
    "CRITERIA:",
    ...criteria.map((criterion, index) => `${String(index + 1)}. ${criterion}`),
    "",
    "DIFF:",
    cappedDiff,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

export function evaluateIntent(
  criteria: string[],
  results: IntentCriterionResult[],
  source: string,
): IntentReport {
  const counts: Record<CriterionStatus, number> = {
    met: 0,
    partial: 0,
    unmet: 0,
    unverifiable: 0,
  };
  for (const result of results) counts[result.status] += 1;

  const status: IntentStatus =
    counts.unmet > 0
      ? "unmet"
      : counts.partial > 0
        ? "partial"
        : counts.unverifiable > 0
          ? "inconclusive"
          : "met";
  const summary =
    status === "unmet"
      ? `[INTENT UNMET]: ${String(counts.unmet)} из ${String(criteria.length)} критериев не выполнены.`
      : status === "partial"
        ? `[INTENT PARTIAL]: ${String(counts.partial)} из ${String(criteria.length)} критериев выполнены частично.`
        : status === "inconclusive"
          ? `[INTENT INCONCLUSIVE]: ${String(counts.unverifiable)} из ${String(criteria.length)} критериев нельзя проверить по diff.`
          : `[INTENT MET]: все ${String(criteria.length)} критериев подтверждены diff.`;

  const lines = [
    `Intent: ${status}`,
    `Source: ${source}`,
    `Criteria: met ${String(counts.met)}, partial ${String(counts.partial)}, unmet ${String(counts.unmet)}, unverifiable ${String(counts.unverifiable)}`,
    "",
  ];
  for (const result of results) {
    lines.push(`  [${result.status.toUpperCase()}] ${result.text}`);
    lines.push(`    ${result.evidence}`);
  }
  lines.push("", summary);
  return {
    source,
    results,
    counts,
    status,
    summary,
    content: `${lines.join("\n")}\n`,
  };
}

export function buildSphinxPrompt(request: string, context?: string): string {
  const capped = request.length > 20_000 ? request.slice(0, 20_000) : request;
  return [
    "You are a requirements interrogator. Before code is written, find what the request leaves undecided.",
    "Return strict JSON only, with no markdown and no prose outside the object:",
    '{"questions":["who can trigger this?"],"assumptions":["the default timeout stays 30s"],"criteria":["an expired token returns 401"]}',
    "questions: decisions that change the implementation and are missing from the request.",
    "assumptions: things you had to assume to make the request testable.",
    "criteria: testable acceptance criteria implied by the request.",
    "Be concrete and short. Do not ask for praise or preferences. If the request is already clear, return empty arrays.",
    context ? `Extra context:\n${context}` : "",
    "",
    "REQUEST:",
    capped,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

export function parseSphinxReport(text: string): SphinxReport | undefined {
  const parsed = jsonObject(text);
  if (!parsed) return undefined;
  const questions = stringList(parsed.questions);
  const assumptions = stringList(parsed.assumptions);
  const criteria = stringList(parsed.criteria);
  if (
    !Array.isArray(parsed.questions) &&
    !Array.isArray(parsed.assumptions) &&
    !Array.isArray(parsed.criteria)
  ) {
    return undefined;
  }
  const status: SphinxStatus = questions.length > 0 || assumptions.length > 0 ? "ambiguous" : "clear";
  const summary =
    status === "ambiguous"
      ? `[REQUIREMENTS AMBIGUOUS]: ${String(questions.length)} вопрос(ов), ${String(assumptions.length)} допущени(й).`
      : "[REQUIREMENTS CLEAR]: вопросов и допущений нет, критерии сформулированы.";
  const lines = [
    `Sphinx: ${status}`,
    `Questions: ${String(questions.length)}`,
    ...questions.map((question) => `  ? ${question}`),
    `Assumptions: ${String(assumptions.length)}`,
    ...assumptions.map((assumption) => `  ~ ${assumption}`),
    `Criteria: ${String(criteria.length)}`,
    ...criteria.map((criterion) => `  + ${criterion}`),
    "",
    summary,
  ];
  return { status, questions, assumptions, criteria, summary, content: `${lines.join("\n")}\n` };
}

export function renderIntent(report: IntentReport): string {
  return report.content;
}

export function renderSphinx(report: SphinxReport): string {
  return report.content;
}
