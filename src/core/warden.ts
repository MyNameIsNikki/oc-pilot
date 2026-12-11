import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { collectAddedLines } from "./alien-dna.js";
import { collectChangedFiles, splitDiffBlocks } from "./diff.js";
import { PilotError } from "./errors.js";

export type WardenRuleKind =
  | "forbid-paths"
  | "forbid-content"
  | "forbid-deps"
  | "forbid-extensions"
  | "require-tests"
  | "max-files";

export interface WardenRule {
  kind: WardenRuleKind;
  name?: string;
  patterns?: string[];
  message?: string;
  max?: number;
}

export interface WardenPolicy {
  version: 1;
  rules: WardenRule[];
}

export interface WardenViolation {
  rule: string;
  kind: WardenRuleKind;
  file?: string;
  line?: number;
  evidence: string;
  message: string;
}

export interface WardenCheckReport {
  files: number;
  addedLines: number;
  violations: WardenViolation[];
  status: "pass" | "violation";
  summary: string;
  content: string;
}

export const WARDEN_POLICY = ".oc-pilot/policy.json";
const POLICY_VERSION = 1;

const RULE_KINDS = new Set<WardenRuleKind>([
  "forbid-paths",
  "forbid-content",
  "forbid-deps",
  "forbid-extensions",
  "require-tests",
  "max-files",
]);

export function wardenPolicyPath(cwd: string): string {
  return join(cwd, WARDEN_POLICY);
}

/** Converts a glob with * and ** into a regular expression. */
export function globToRegExp(glob: string): RegExp {
  const source = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${source}$`);
}

export const SAMPLE_POLICY: WardenPolicy = {
  version: 1,
  rules: [
    {
      kind: "forbid-paths",
      name: "lockfiles",
      patterns: ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"],
      message: "lockfiles изменяются только релизным ботом",
    },
    {
      kind: "forbid-paths",
      name: "secrets",
      patterns: [".env", ".env.*", "**/*.pem", "**/*.key"],
      message: "секреты не коммитятся",
    },
    {
      kind: "forbid-content",
      name: "no-eval",
      patterns: ["\\beval\\s*\\(", "new\\s+Function\\s*\\("],
      message: "eval и new Function запрещены",
    },
    {
      kind: "require-tests",
      name: "tests-required",
      message: "изменение исходников требует изменения тестов",
    },
    {
      kind: "max-files",
      name: "review-size",
      max: 40,
      message: "diff слишком большой для ревью",
    },
  ],
};

export function parseWardenPolicy(text: string): WardenPolicy | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  if (record.version !== POLICY_VERSION || !Array.isArray(record.rules)) return undefined;

  if (record.rules.length > 1_000) return undefined;
  const rules: WardenRule[] = [];
  for (const item of record.rules) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
    const rule = item as Record<string, unknown>;
    if (Object.keys(rule).some((key) => !["kind", "name", "message", "patterns", "max"].includes(key))) return undefined;
    const kind = rule.kind;
    if (typeof kind !== "string" || !RULE_KINDS.has(kind as WardenRuleKind)) return undefined;
    const entry: WardenRule = { kind: kind as WardenRuleKind };
    if (rule.name !== undefined) {
      if (typeof rule.name !== "string" || !rule.name.trim() || rule.name.length > 200) return undefined;
      entry.name = rule.name.trim();
    }
    if (rule.message !== undefined) {
      if (typeof rule.message !== "string" || !rule.message.trim() || rule.message.length > 2_000) return undefined;
      entry.message = rule.message.trim();
    }
    if (["forbid-paths", "forbid-content", "forbid-deps", "forbid-extensions"].includes(kind)) {
      if (!Array.isArray(rule.patterns) || rule.patterns.length === 0 || rule.patterns.length > 1_000 ||
        rule.patterns.some((pattern) => typeof pattern !== "string" || !pattern.trim() || pattern.length > 2_000)) {
        return undefined;
      }
      const patterns = rule.patterns as string[];
      if (kind === "forbid-content" && patterns.some((pattern) => {
        try { new RegExp(pattern); return false; } catch { return true; }
      })) return undefined;
      entry.patterns = patterns;
    } else if (rule.patterns !== undefined) {
      return undefined;
    }
    if (kind === "max-files") {
      if (typeof rule.max !== "number" || !Number.isSafeInteger(rule.max) || rule.max < 0) return undefined;
      entry.max = rule.max;
    } else if (rule.max !== undefined) {
      return undefined;
    }
    rules.push(entry);
  }
  return { version: POLICY_VERSION, rules };
}

export function readWardenPolicy(cwd: string): WardenPolicy | undefined {
  const path = wardenPolicyPath(cwd);
  if (!existsSync(path)) return undefined;
  const policy = parseWardenPolicy(readFileSync(path, "utf8"));
  if (!policy) {
    throw new PilotError(`Некорректная политика: ${path}`, {
      hint: "Файл должен содержать только корректные правила Warden. Исправьте его; проверка не продолжена.",
      exitCode: 2,
    });
  }
  return policy;
}

export function initWardenPolicy(cwd: string, force: boolean): { written: string; existed: boolean } {
  const path = wardenPolicyPath(cwd);
  mkdirSync(dirname(path), { recursive: true });
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && !force) {
    throw new PilotError("Политика уже существует", {
      hint: "Используйте --force, чтобы перезаписать.",
      exitCode: 2,
    });
  }
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    if (existing?.isSymbolicLink()) throw new Error("Policy destination must not be a symbolic link");
    writeFileSync(temporary, `${JSON.stringify(SAMPLE_POLICY, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* best effort cleanup */ }
    throw new PilotError(`Не удалось атомарно сохранить политику: ${path}`, {
      hint: error instanceof Error ? error.message : "Проверьте путь и права на запись.",
      exitCode: 2,
    });
  }
  return { written: WARDEN_POLICY, existed: false };
}

const DEP_LINE = /"(@?[A-Za-z0-9._/-]+)"\s*:\s*"[~^<>=0-9]/;

function isTestPath(path: string): boolean {
  return /(^|\/)(test|tests|__tests__|spec|specs)\//.test(path) || /\.(test|spec)\.[^/]+$|_test\.go$|(^|\/)test_[^/]*\.py$/.test(path);
}

/** Checks the diff against the policy. Pure and deterministic. */
export function checkWardenPolicy(diff: string, policy: WardenPolicy): WardenCheckReport {
  const files = collectChangedFiles(diff).filter((path) => path !== "(unknown)" && path !== "(diff)");
  const addedLines = collectAddedLines(diff);
  const violations: WardenViolation[] = [];
  const sourceFiles = files.filter((path) => /\.(?:ts|tsx|js|jsx|mjs|cjs|go|py|rs|java|kt|rb|php|cs|c|h|cc|cpp|hpp|swift|scala|dart|ex)$/i.test(path) && !isTestPath(path));
  const testFiles = files.filter((path) => isTestPath(path));

  for (const rule of policy.rules) {
    const label = rule.name ?? rule.kind;
    switch (rule.kind) {
      case "forbid-paths": {
        const matchers = (rule.patterns ?? []).map(globToRegExp);
        for (const file of files) {
          if (matchers.some((matcher) => matcher.test(file))) {
            violations.push({
              rule: label,
              kind: rule.kind,
              file,
              evidence: file,
              message: rule.message ?? "запрещённый путь",
            });
          }
        }
        break;
      }
      case "forbid-content": {
        for (const line of addedLines) {
          for (const pattern of rule.patterns ?? []) {
            let matcher: RegExp;
            try {
              matcher = new RegExp(pattern);
            } catch {
              continue;
            }
            if (matcher.test(line.text)) {
              violations.push({
                rule: label,
                kind: rule.kind,
                file: line.path,
                line: line.line,
                evidence: line.text.trim().slice(0, 200),
                message: rule.message ?? "запрещённое содержимое",
              });
              break;
            }
          }
        }
        break;
      }
      case "forbid-deps": {
        for (const line of addedLines) {
          const dependency = DEP_LINE.exec(line.text)?.[1];
          if (dependency && (rule.patterns ?? []).some((pattern) => pattern === dependency)) {
            violations.push({
              rule: label,
              kind: rule.kind,
              file: line.path,
              line: line.line,
              evidence: `${dependency} ${line.text.trim().slice(0, 120)}`.trim(),
              message: rule.message ?? `запрещённая зависимость ${dependency}`,
            });
          }
        }
        break;
      }
      case "forbid-extensions": {
        for (const file of files) {
          const extension = /\.([^./]+)$/.exec(file)?.[1];
          if (extension && (rule.patterns ?? []).some((pattern) => pattern.toLowerCase() === extension.toLowerCase())) {
            violations.push({
              rule: label,
              kind: rule.kind,
              file,
              evidence: file,
              message: rule.message ?? `запрещённое расширение .${extension}`,
            });
          }
        }
        break;
      }
      case "require-tests": {
        if (sourceFiles.length > 0 && testFiles.length === 0) {
          violations.push({
            rule: label,
            kind: rule.kind,
            evidence: sourceFiles.slice(0, 3).join(", "),
            message: rule.message ?? "изменение исходников требует изменения тестов",
          });
        }
        break;
      }
      case "max-files": {
        const max = rule.max ?? 0;
        if (files.length > max) {
          violations.push({
            rule: label,
            kind: rule.kind,
            evidence: `${String(files.length)} файлов`,
            message: rule.message ?? `больше ${String(max)} файлов`,
          });
        }
        break;
      }
    }
  }

  const status: "pass" | "violation" = violations.length > 0 ? "violation" : "pass";
  const summary =
    status === "violation"
      ? `[POLICY VIOLATION]: ${String(violations.length)} нарушений политики.`
      : "[POLICY PASS]: diff соответствует политике.";
  const lines = [
    `Warden: ${status}`,
    `Files: ${String(files.length)}, added lines: ${String(addedLines.length)}`,
    `Rules: ${String(policy.rules.length)}, violations: ${String(violations.length)}`,
  ];
  if (violations.length > 0) {
    lines.push("Violations:");
    for (const violation of violations.slice(0, 50)) {
      const at = violation.file ? ` (${violation.file}${violation.line ? `:${String(violation.line)}` : ""})` : "";
      lines.push(`  [${violation.rule}]${at} ${violation.message}: ${violation.evidence}`);
    }
  }
  lines.push("", summary);
  return {
    files: files.length,
    addedLines: addedLines.length,
    violations,
    status,
    summary,
    content: `${lines.join("\n")}\n`,
  };
}

export function renderWardenPolicy(policy: WardenPolicy): string {
  const lines = [`Policy: ${String(policy.rules.length)} rule(s).`];
  if (policy.rules.length === 0) lines.push("Правил нет — любой diff проходит.");
  for (const rule of policy.rules) {
    const label = rule.name ?? rule.kind;
    const detail =
      rule.kind === "max-files"
        ? `max ${String(rule.max ?? 0)}`
        : (rule.patterns ?? []).join(", ") || "—";
    lines.push(`  ${label} (${rule.kind}): ${detail}${rule.message ? ` — ${rule.message}` : ""}`);
  }
  return `${lines.join("\n")}\n`;
}

export { splitDiffBlocks };
