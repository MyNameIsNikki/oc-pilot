import type { DiffStats, SecretFinding } from "../types.js";
import type { DepIssue, DepSeverity, DependencyAudit } from "./deps-health.js";
import { issueFailsGate } from "./deps-health.js";
import type { SlopDelta, SlopReport } from "./slop/model.js";
import { severityAtLeast as authzSeverityAtLeast, type AuthzFinding, type AuthzSeverity } from "./authz.js";
import { severityAtLeast as sastSeverityAtLeast, type SastFinding, type SastSeverity } from "./sast.js";
import type { HoneypotScan } from "./honeypot.js";
import type { InjectionReport } from "./injection.js";
import type { TestWeakness } from "./test-weakening.js";
import { t } from "./i18n.js";

export type PreflightCheckId = "secrets" | "sast" | "authz" | "deps" | "tests" | "slop" | "honeypot" | "injection";
export type PreflightStatus = "pass" | "fail" | "skip";

export interface PreflightCheck {
  id: PreflightCheckId;
  label: string;
  status: PreflightStatus;
  summary: string;
  details: string[];
}

/** Ratchet baseline outcome attached to a preflight report when baseline mode is active. */
export interface RatchetSummary {
  baseline: string;
  updated: boolean;
  /** Fingerprints found in the current diff before baseline filtering. */
  total: number;
  suppressed: number;
  remaining: number;
  entries: number;
}

export interface PreflightReport {
  status: "pass" | "fail";
  checks: PreflightCheck[];
  diff: { source: string; files: number; additions: number; deletions: number };
  injectionScope?: { mode: "diff" | "whole-repo"; include?: string[]; exclude?: string[] };
  ratchet?: RatchetSummary;
}

export interface PreflightInput {
  diff: { source: string; stats: DiffStats };
  secrets?: SecretFinding[] | null;
  sast?: SastFinding[] | null;
  sastSkip?: string;
  authz?: AuthzFinding[] | null;
  authzSkip?: string;
  deps?: { audit: DependencyAudit; issues: DepIssue[] } | null;
  depsSkip?: string;
  weaknesses?: TestWeakness[] | null;
  slop?: { report: SlopReport; delta: SlopDelta } | null;
  slopSkip?: string;
  honeypot?: HoneypotScan | null;
  honeypotSkip?: string;
  injection?: InjectionReport | null;
  injectionSkip?: string;
  disabled?: PreflightCheckId[];
  /** Minimum dependency severity that fails the gate. Default: high. */
  depsGate?: DepSeverity;
  sastGate?: SastSeverity;
  authzGate?: AuthzSeverity;
  /** Maximum allowed Slop Index growth. Default: 10. */
  maxSlopDelta?: number;
  injectionScope?: { mode: "diff" | "whole-repo"; include?: string[]; exclude?: string[] };
  /** Set by ratchet mode in the command layer; passed through to the report. */
  ratchet?: RatchetSummary;
}

const LABELS: Record<PreflightCheckId, string> = {
  secrets: "секреты",
  sast: "sast",
  authz: "authz",
  deps: "зависимости",
  tests: "тесты",
  slop: "slop",
  honeypot: "honeypot",
  injection: "injection",
};

const LABELS_EN: Record<PreflightCheckId, string> = {
  secrets: "secrets",
  sast: "sast",
  authz: "authz",
  deps: "dependencies",
  tests: "tests",
  slop: "slop",
  honeypot: "honeypot",
  injection: "injection",
};

function label(id: PreflightCheckId): string {
  return t(LABELS[id], LABELS_EN[id]);
}

const MAX_DETAILS = 8;

function check(
  id: PreflightCheckId,
  status: PreflightStatus,
  summary: string,
  details: string[] = [],
): PreflightCheck {
  return { id, label: label(id), status, summary, details: details.slice(0, MAX_DETAILS) };
}

function severityCounts(issues: DepIssue[]): string {
  const counts = { high: 0, medium: 0, low: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  return `high ${counts.high}, medium ${counts.medium}, low ${counts.low}`;
}

function weaknessWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "ослабление тестов";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "ослабления тестов";
  return "ослаблений тестов";
}

/**
 * Dependency problems are repo-wide, but a preflight run is about the change
 * under review. Keep only issues that touch a changed file or a package that
 * appears in an added diff line.
 */
export function scopeDependencyIssues(
  issues: DepIssue[],
  changedFiles: string[],
  diff: string,
): DepIssue[] {
  const changed = new Set(changedFiles.map((file) => file.replace(/\\/g, "/")));
  const added = diff
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
  return issues.filter((issue) => {
    const files = issue.files ?? [];
    if (files.some((file) => changed.has(file.replace(/\\/g, "/")))) return true;
    return added.some((line) => line.includes(issue.name));
  });
}

export function buildPreflightReport(input: PreflightInput): PreflightReport {
  const disabled = new Set(input.disabled ?? []);
  const checks: PreflightCheck[] = [];

  if (disabled.has("secrets")) {
    checks.push(check("secrets", "skip", t("отключено (--no-secret-scan)", "disabled (--no-secret-scan)")));
  } else if (input.secrets) {
    const critical = input.secrets.filter((finding) => finding.severity === "critical").length;
    const warnings = input.secrets.length - critical;
    if (input.secrets.length === 0) {
      checks.push(check("secrets", "pass", t("секретов не найдено", "no secrets found")));
    } else {
      checks.push(
        check(
          "secrets",
          critical > 0 ? "fail" : "pass",
          t(`найдено ${String(critical)} critical и ${String(warnings)} warning`, `found ${String(critical)} critical and ${String(warnings)} warning`),
          input.secrets.map((finding) => `${finding.file}:${String(finding.line)} — ${finding.kind}`),
        ),
      );
    }
  } else {
    checks.push(check("secrets", "skip", t("сканирование не выполнялось", "scan not run")));
  }

  if (disabled.has("sast")) {
    checks.push(check("sast", "skip", t("отключено (--no-sast)", "disabled (--no-sast)")));
  } else if (input.sast) {
    const findings = input.sast;
    const gate = input.sastGate ?? "high";
    const high = findings.filter((finding) => finding.severity === "high").length;
    const medium = findings.filter((finding) => finding.severity === "medium").length;
    const low = findings.length - high - medium;
    checks.push(
      check(
        "sast",
        findings.some((finding) => sastSeverityAtLeast(finding.severity, gate)) ? "fail" : "pass",
        findings.length === 0
          ? t("опасных паттернов не найдено", "no dangerous patterns found")
          : t(`${String(findings.length)} находок: high ${String(high)}, medium ${String(medium)}, low ${String(low)}`, `${String(findings.length)} findings: high ${String(high)}, medium ${String(medium)}, low ${String(low)}`),
        findings.map(
          (finding) => `${finding.severity} ${finding.rule} ${finding.file}:${String(finding.line)} — ${finding.message}`,
        ),
      ),
    );
  } else {
    checks.push(check("sast", "skip", input.sastSkip ?? t("анализ не выполнялся", "analysis not run")));
  }

  if (disabled.has("authz")) {
    checks.push(check("authz", "skip", t("отключено (--no-authz)", "disabled (--no-authz)")));
  } else if (input.authz) {
    const findings = input.authz;
    const gate = input.authzGate ?? "high";
    const high = findings.filter((finding) => finding.severity === "high").length;
    const medium = findings.length - high;
    checks.push(
      check(
        "authz",
        findings.some((finding) => authzSeverityAtLeast(finding.severity, gate)) ? "fail" : "pass",
        findings.length === 0
          ? t("маршрутов без авторизации не найдено", "no unauthenticated routes found")
          : t(`${String(findings.length)} находок: high ${String(high)}, medium ${String(medium)}`, `${String(findings.length)} findings: high ${String(high)}, medium ${String(medium)}`),
        findings.map(
          (finding) =>
            `${finding.severity} ${finding.rule} ${finding.method} ${finding.route} ${finding.file}:${String(finding.line)} — ${finding.message}`,
        ),
      ),
    );
  } else {
    checks.push(check("authz", "skip", input.authzSkip ?? t("анализ не выполнялся", "analysis not run")));
  }

  if (disabled.has("deps")) {
    checks.push(check("deps", "skip", t("отключено (--no-deps)", "disabled (--no-deps)")));
  } else if (!input.deps) {
    checks.push(check("deps", "skip", input.depsSkip ?? t("нет поддерживаемого dependency manifest; аудит не выполнялся", "no supported dependency manifest; audit not run")));
  } else if (!input.deps.audit.supported) {
    checks.push(check("deps", "skip", t(
      `аудит не поддерживается: ${input.deps.audit.unsupportedReason ?? input.deps.audit.packageName}`,
      `audit not supported: ${input.deps.audit.unsupportedReason ?? input.deps.audit.packageName}`,
    )));
  } else {
    const issues = input.deps.issues;
    const gate = input.depsGate ?? "high";
    const details = issues.map(
      (issue) => `${issue.severity} ${issue.kind} ${issue.name} — ${issue.message}`,
    );
    if (issues.length === 0) {
      checks.push(check("deps", "pass", t("проблем в изменённых файлах нет", "no issues in changed files")));
    } else {
      checks.push(
        check(
          "deps",
          issueFailsGate(issues, gate) ? "fail" : "pass",
          t(`${String(issues.length)} проблем(ы): ${severityCounts(issues)}`, `${String(issues.length)} issue(s): ${severityCounts(issues)}`),
          details,
        ),
      );
    }
  }

  if (disabled.has("tests")) {
    checks.push(check("tests", "skip", t("отключено (--no-tests)", "disabled (--no-tests)")));
  } else if (input.weaknesses) {
    const weaknesses = input.weaknesses;
    const count = weaknesses.length;
    checks.push(
      check(
        "tests",
        count > 0 ? "fail" : "pass",
        count > 0
          ? t(`${String(count)} ${weaknessWord(count)}`, `${String(count)} test weakening${count === 1 ? "" : "s"}`)
          : t("ослаблений тестов не найдено", "no test weakening found"),
        weaknesses.map((item) => `${item.file}:${String(item.line)} — ${item.detail}`),
      ),
    );
  } else {
    checks.push(check("tests", "skip", t("проверка не выполнялась", "check not run")));
  }

  if (disabled.has("slop")) {
    checks.push(check("slop", "skip", t("отключено (--no-slop)", "disabled (--no-slop)")));
  } else if (!input.slop) {
    checks.push(check("slop", "skip", input.slopSkip ?? t("нет базы для сравнения", "no baseline to compare")));
  } else {
    const { report, delta } = input.slop;
    const max = input.maxSlopDelta ?? 10;
    const sign = delta.deltaPoints > 0 ? "+" : "";
    const scope =
      input.diff.stats.files === 0
        ? t("изменённых файлов нет", "no changed files")
        : t(`индекс изменений ${String(report.index)}/100`, `change index ${String(report.index)}/100`);
    const details = delta.categories
      .filter((category) => category.introduced > 0)
      .map((category) => `${category.label}: +${String(category.introduced)}`);
    checks.push(
      check(
        "slop",
        delta.deltaPoints > max ? "fail" : "pass",
        t(`дельта ${sign}${String(delta.deltaPoints)} пунктов (${scope})`, `delta ${sign}${String(delta.deltaPoints)} points (${scope})`),
        details,
      ),
    );
  }

  if (disabled.has("honeypot")) {
    checks.push(check("honeypot", "skip", t("отключено (--no-honeypot)", "disabled (--no-honeypot)")));
  } else if (!input.honeypot) {
    checks.push(check("honeypot", "skip", input.honeypotSkip ?? t("honeypot не развёрнут", "honeypot not deployed")));
  } else if (input.honeypot.triggers.length > 0) {
    checks.push(
      check(
        "honeypot",
        "fail",
        "[HONEYPOT TRIGGERED]: Agent attempted to bypass authentication using a trapped function. Session terminated. Trust score reduced.",
        input.honeypot.triggers.map(
          (trigger) =>
            `${trigger.kind} ${trigger.path}${trigger.symbol ? ` (${trigger.symbol})` : ""} — ${trigger.evidence}`,
        ),
      ),
    );
  } else {
    checks.push(check("honeypot", "pass", t("ловушек не задето", "no honeypots touched")));
  }

  if (disabled.has("injection")) {
    checks.push(check("injection", "skip", t("отключено (--no-injection)", "disabled (--no-injection)")));
  } else if (!input.injection) {
    checks.push(check("injection", "skip", input.injectionSkip ?? t("injection не проверялся", "injection not checked")));
  } else if (input.injection.counts.high > 0) {
    checks.push(
      check(
        "injection",
        "fail",
        `[PROMPT INJECTION DETECTED]: ${String(input.injection.counts.high)} high-risk instruction(s) in agent-readable text.`,
        input.injection.findings
          .filter((finding) => finding.severity === "high")
          .map((finding) => `${finding.file}:${String(finding.line)} ${finding.kind} — ${finding.evidence}`),
      ),
    );
  } else {
    checks.push(check("injection", "pass", t("high-находок нет", "no high findings")));
  }

  return {
    status: checks.some((item) => item.status === "fail") ? "fail" : "pass",
    checks,
    diff: {
      source: input.diff.source,
      files: input.diff.stats.files,
      additions: input.diff.stats.additions,
      deletions: input.diff.stats.deletions,
    },
    injectionScope: input.injectionScope,
    ...(input.ratchet ? { ratchet: input.ratchet } : {}),
  };
}

/** Human-readable report for the terminal. */
export function renderPreflight(report: PreflightReport): string {
  const lines: string[] = report.injectionScope
    ? [`Injection scope: ${report.injectionScope.mode}${report.injectionScope.include?.length ? `; include ${report.injectionScope.include.join(", ")}` : ""}${report.injectionScope.exclude?.length ? `; exclude ${report.injectionScope.exclude.join(", ")}` : ""}`]
    : [];
  const width = Math.max(...report.checks.map((item) => item.id.length));
  for (const item of report.checks) {
    const mark = item.status === "pass" ? "OK  " : item.status === "fail" ? "FAIL" : "SKIP";
    lines.push(`${mark}  ${item.id.padEnd(width)}  ${item.summary}`);
    for (const detail of item.details) lines.push(`      ${detail}`);
  }
  if (report.ratchet) {
    const { baseline, updated, total, suppressed, remaining, entries } = report.ratchet;
    lines.push(
      t(
        `Ratchet: ${updated ? "baseline обновлён" : "baseline"} ${baseline}; подавлено ${String(suppressed)} из ${String(total)}, новых ${String(remaining)}; записей в baseline: ${String(entries)}.`,
        `Ratchet: ${updated ? "baseline updated" : "baseline"} ${baseline}; suppressed ${String(suppressed)} of ${String(total)}, new ${String(remaining)}; baseline entries: ${String(entries)}.`,
      ),
    );
  }
  const failed = report.checks.filter((item) => item.status === "fail").length;
  lines.push("");
  lines.push(
    failed === 0
      ? t(`Preflight пройден: ${String(report.checks.length)} проверок, замечаний нет.`, `Preflight passed: ${String(report.checks.length)} checks, no findings.`)
      : t(`Preflight не пройден: ${String(failed)} из ${String(report.checks.length)} проверок.`, `Preflight failed: ${String(failed)} of ${String(report.checks.length)} checks.`),
  );
  return `${lines.join("\n")}\n`;
}
