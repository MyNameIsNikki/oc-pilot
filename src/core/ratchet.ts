import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import type { SecretFinding } from "../types.js";
import type { DepIssue } from "./deps-health.js";
import { PilotError } from "./errors.js";
import { t } from "./i18n.js";
import { authzFingerprint, sastFingerprint } from "./findings-baseline.js";
import type { HoneypotTrigger } from "./honeypot.js";
import type { InjectionFinding, InjectionReport } from "./injection.js";
import type { PreflightInput } from "./preflight.js";
import type { TestWeakness } from "./test-weakening.js";

export const RATCHET_VERSION = 1;
export const DEFAULT_RATCHET_PATH = ".oc-pilot/ratchet.json";

export const RATCHET_KINDS = ["secrets", "sast", "authz", "deps", "tests", "injection", "honeypot"] as const;
export type RatchetKind = (typeof RATCHET_KINDS)[number];
export type RatchetFindings = Record<RatchetKind, string[]>;

export interface RatchetBaseline {
  version: number;
  createdAt: string;
  findings: RatchetFindings;
}

function digest(parts: string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function emptyFindings(): RatchetFindings {
  return { secrets: [], sast: [], authz: [], deps: [], tests: [], injection: [], honeypot: [] };
}

/** Fingerprints deliberately omit line numbers and severity ordering noise: a finding keeps its identity when code moves. */
export function secretFingerprint(finding: SecretFinding): string {
  return digest(["secrets", finding.kind, finding.file, finding.preview.trim()]);
}

export function depFingerprint(issue: DepIssue): string {
  return digest(["deps", issue.kind, issue.severity, issue.name, issue.message]);
}

export function testWeaknessFingerprint(item: TestWeakness): string {
  return digest(["tests", item.file, item.kind, item.detail]);
}

export function injectionFingerprint(finding: InjectionFinding): string {
  return digest(["injection", finding.rule, finding.kind, finding.severity, finding.file, finding.evidence.trim()]);
}

export function honeypotFingerprint(trigger: HoneypotTrigger): string {
  return digest(["honeypot", trigger.path, trigger.kind, trigger.symbol ?? ""]);
}

/** Collects every active finding fingerprint from a preflight input, grouped by check id. */
export function collectRatchetFingerprints(input: PreflightInput): RatchetFindings {
  const findings = emptyFindings();
  if (input.secrets) findings.secrets = uniqueSorted(input.secrets.map(secretFingerprint));
  if (input.sast) findings.sast = uniqueSorted(input.sast.map(sastFingerprint));
  if (input.authz) findings.authz = uniqueSorted(input.authz.map(authzFingerprint));
  if (input.deps) findings.deps = uniqueSorted(input.deps.issues.map(depFingerprint));
  if (input.weaknesses) findings.tests = uniqueSorted(input.weaknesses.map(testWeaknessFingerprint));
  if (input.injection) findings.injection = uniqueSorted(input.injection.findings.map(injectionFingerprint));
  if (input.honeypot) findings.honeypot = uniqueSorted(input.honeypot.triggers.map(honeypotFingerprint));
  return findings;
}

export function countRatchetEntries(findings: RatchetFindings): number {
  let total = 0;
  for (const kind of RATCHET_KINDS) total += findings[kind].length;
  return total;
}

function asStringRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Loads a ratchet baseline. A missing or malformed explicit baseline is a usage error (exit 2). */
export function loadRatchetBaseline(cwd: string, file: string): RatchetBaseline {
  const path = resolve(cwd, file);
  if (!existsSync(path)) {
    throw new PilotError(t(`Ratchet baseline не найден: ${file}`, `Ratchet baseline not found: ${file}`), {
      hint: t(
        "Создайте baseline командой с --update-baseline (по умолчанию .oc-pilot/ratchet.json).",
        "Create a baseline with a command that takes --update-baseline (default .oc-pilot/ratchet.json).",
      ),
      exitCode: 2,
    });
  }
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new PilotError(t(`Не удалось прочитать ratchet baseline: ${file}`, `Could not read the ratchet baseline: ${file}`), {
      hint: t(
        "Файл baseline должен содержать JSON, созданный через --update-baseline.",
        "The baseline file must contain JSON created by --update-baseline.",
      ),
      exitCode: 2,
    });
  }
  const record = asStringRecord(data);
  if (record.version !== RATCHET_VERSION) {
    throw new PilotError(t(
      `Неподдерживаемая версия ratchet baseline: ${String(record.version)}`,
      `Unsupported ratchet baseline version: ${String(record.version)}`,
    ), {
      hint: t(
        `Ожидается версия ${RATCHET_VERSION}. Пересоздайте baseline через --update-baseline.`,
        `Expected version ${RATCHET_VERSION}. Recreate the baseline with --update-baseline.`,
      ),
      exitCode: 2,
    });
  }
  const rawFindings = asStringRecord(record.findings);
  const findings = emptyFindings();
  for (const kind of RATCHET_KINDS) {
    const list = rawFindings[kind];
    findings[kind] = Array.isArray(list)
      ? uniqueSorted(list.filter((entry): entry is string => typeof entry === "string" && /^[0-9a-f]{32}$/.test(entry)))
      : [];
  }
  return {
    version: RATCHET_VERSION,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    findings,
  };
}

export function saveRatchetBaseline(cwd: string, file: string, findings: RatchetFindings): { path: string; baseline: RatchetBaseline } {
  const path = resolve(cwd, file);
  const baseline: RatchetBaseline = {
    version: RATCHET_VERSION,
    createdAt: new Date().toISOString(),
    findings: Object.fromEntries(RATCHET_KINDS.map((kind) => [kind, uniqueSorted(findings[kind])])) as unknown as RatchetFindings,
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(baseline, null, 2)}\n`, "utf8");
  return { path, baseline };
}

function filterInjectionReport(report: InjectionReport, keep: (finding: InjectionFinding) => boolean): InjectionReport {
  const findings = report.findings.filter(keep);
  if (findings.length === report.findings.length) return report;
  const counts: InjectionReport["counts"] = { high: 0, medium: 0, low: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  const summary = findings.length === 0
    ? t("Prompt-injection не найдено.", "No prompt injection found.")
    : t(
        `Найдено потенциальных prompt-injection: ${String(findings.length)} (high ${String(counts.high)}, medium ${String(counts.medium)}, low ${String(counts.low)}).`,
        `Potential prompt injection findings: ${String(findings.length)} (high ${String(counts.high)}, medium ${String(counts.medium)}, low ${String(counts.low)}).`,
      );
  return { ...report, findings, counts, summary };
}

interface RatchetApplication {
  input: PreflightInput;
  total: number;
  suppressed: number;
  remaining: number;
}

function applyBaseline(input: PreflightInput, baseline: RatchetBaseline): RatchetApplication {
  const sets = Object.fromEntries(
    RATCHET_KINDS.map((kind) => [kind, new Set(baseline.findings[kind])]),
  ) as unknown as Record<RatchetKind, Set<string>>;
  const known = (kind: RatchetKind, fingerprint: string): boolean => !sets[kind].has(fingerprint);

  const total = countRatchetEntries(collectRatchetFingerprints(input));
  const next: PreflightInput = { ...input };
  if (input.secrets) next.secrets = input.secrets.filter((finding) => known("secrets", secretFingerprint(finding)));
  if (input.sast) next.sast = input.sast.filter((finding) => known("sast", sastFingerprint(finding)));
  if (input.authz) next.authz = input.authz.filter((finding) => known("authz", authzFingerprint(finding)));
  if (input.deps) {
    next.deps = { ...input.deps, issues: input.deps.issues.filter((issue) => known("deps", depFingerprint(issue))) };
  }
  if (input.weaknesses) next.weaknesses = input.weaknesses.filter((item) => known("tests", testWeaknessFingerprint(item)));
  if (input.injection) next.injection = filterInjectionReport(input.injection, (finding) => known("injection", injectionFingerprint(finding)));
  if (input.honeypot) {
    next.honeypot = { ...input.honeypot, triggers: input.honeypot.triggers.filter((trigger) => known("honeypot", honeypotFingerprint(trigger))) };
  }
  const remaining = countRatchetEntries(collectRatchetFingerprints(next));
  return { input: next, total, suppressed: total - remaining, remaining };
}

function displayPath(cwd: string, path: string): string {
  const rel = relative(resolve(cwd), path);
  if (rel === "" || rel.startsWith("..")) return path.split(sep).join("/");
  return rel.split(sep).join("/");
}

export interface RatchetOptions {
  /** Explicit baseline file; when absent the default file is used only if it already exists. */
  baseline?: string;
  /** Rewrite the baseline from the current findings and suppress all of them. */
  update?: boolean;
}

/**
 * Applies ratchet mode to a collected preflight input. Returns the input unchanged
 * when ratchet is not requested and the default baseline file does not exist.
 */
export function applyRatchetToInput(cwd: string, input: PreflightInput, options: RatchetOptions): PreflightInput {
  const file = options.baseline ?? DEFAULT_RATCHET_PATH;
  const path = resolve(cwd, file);
  const shown = displayPath(cwd, path);

  if (options.update) {
    const fingerprints = collectRatchetFingerprints(input);
    const saved = saveRatchetBaseline(cwd, file, fingerprints);
    const applied = applyBaseline(input, saved.baseline);
    return {
      ...applied.input,
      ratchet: {
        baseline: shown,
        updated: true,
        total: applied.total,
        suppressed: applied.suppressed,
        remaining: applied.remaining,
        entries: countRatchetEntries(saved.baseline.findings),
      },
    };
  }

  if (options.baseline === undefined && !existsSync(path)) return input;
  const baseline = loadRatchetBaseline(cwd, file);
  const applied = applyBaseline(input, baseline);
  return {
    ...applied.input,
    ratchet: {
      baseline: shown,
      updated: false,
      total: applied.total,
      suppressed: applied.suppressed,
      remaining: applied.remaining,
      entries: countRatchetEntries(baseline.findings),
    },
  };
}
