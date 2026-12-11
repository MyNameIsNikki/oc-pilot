import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { splitDiffBlocks } from "./diff.js";
import { PilotError } from "./errors.js";
import { isCodeFile, isGeneratedPath, isTestFile } from "./slop/source.js";

export interface BoundaryRule {
  from: string;
  deny: string[];
  reason?: string;
}

export interface BoundaryConfig {
  rules: BoundaryRule[];
}

export interface BoundaryViolation {
  file: string;
  line: number;
  imported: string;
  resolved: string;
  rule: BoundaryRule;
}

export interface BoundaryReport {
  rules: number;
  violations: BoundaryViolation[];
  scannedFiles: number;
  status: "pass" | "fail";
}

export const DEFAULT_BOUNDARY_CONFIG = join(".oc-pilot", "architecture.json");
export const STARTER_BOUNDARY_CONFIG = `${JSON.stringify(
  {
    rules: [
      {
        from: "src/ui/**",
        deny: ["src/db/**"],
        reason: "UI не должен импортировать слой БД напрямую",
      },
      {
        from: "src/routes/**",
        deny: ["src/db/**"],
        reason: "Маршруты должны ходить в БД через сервисы",
      },
    ],
  },
  null,
  2,
)}\n`;

/** Converts a small glob subset (**, *, ?) to a regular expression. */
export function globToRegExp(pattern: string): RegExp {
  const source = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let out = "^";
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (char === "*") {
      if (source[index + 1] === "*") {
        index += 1;
        if (source[index + 1] === "/") {
          index += 1;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      out += "[^/]";
      continue;
    }
    out += /[.+^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
  }
  return new RegExp(`${out}$`);
}

/** Matches a repo path or a package specifier against a rule pattern. */
export function matchesBoundary(pattern: string, value: string): boolean {
  const normalized = value.replace(/\\/g, "/");
  if (!pattern.includes("/") && !pattern.includes("*") && !pattern.includes("?")) {
    return normalized === pattern || normalized.startsWith(`${pattern}/`);
  }
  return globToRegExp(pattern).test(normalized);
}

/** Validates the architecture config and returns a typed rule list. */
export function parseBoundaryConfig(text: string, path: string): BoundaryConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new PilotError(`Не удалось разобрать ${path}`, {
      hint: "Файл архитектуры должен быть корректным JSON.",
      exitCode: 2,
    });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PilotError(`Некорректная конфигурация архитектуры: ${path}`, {
      hint: 'Ожидается объект с массивом rules: {"rules":[{"from":"src/ui/**","deny":["src/db/**"]}]}.',
      exitCode: 2,
    });
  }
  const record = parsed as Record<string, unknown>;
  const rules = record.rules;
  if (Object.keys(record).some((key) => key !== "rules") || !Array.isArray(rules) || rules.length === 0 || rules.length > 1_000) {
    throw new PilotError(`В ${path} нет правил архитектуры`, {
      hint: 'Ожидается объект только с rules: массив из 1–1000 правил {"rules":[{"from":"src/ui/**","deny":["src/db/**"]}]}.',
      exitCode: 2,
    });
  }
  return {
    rules: rules.map((rule, index) => {
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) {
        throw new PilotError(`Правило ${String(index + 1)} в ${path} должно быть объектом`, { exitCode: 2 });
      }
      const value = rule as { from?: unknown; deny?: unknown; reason?: unknown };
      if (Object.keys(value).some((key) => !["from", "deny", "reason"].includes(key))) {
        throw new PilotError(`В правиле ${String(index + 1)} в ${path} есть неизвестные поля`, { exitCode: 2 });
      }
      if (typeof value?.from !== "string" || !value.from.trim()) {
        throw new PilotError(`Правило ${String(index + 1)} в ${path} без from`, { exitCode: 2 });
      }
      if (value.from.length > 500 || !Array.isArray(value.deny) || value.deny.length === 0 || value.deny.length > 1_000 || value.deny.some((item) => typeof item !== "string" || !item.trim() || item.length > 500)) {
        throw new PilotError(`Правило ${String(index + 1)} в ${path} без списка deny`, { exitCode: 2 });
      }
      try {
        globToRegExp(value.from);
        for (const pattern of value.deny as string[]) globToRegExp(pattern);
      } catch {
        throw new PilotError(`Некорректный glob в правиле ${String(index + 1)} в ${path}`, {
          hint: "Проверьте шаблоны glob from и deny.",
          exitCode: 2,
        });
      }
      if (value.reason !== undefined && (typeof value.reason !== "string" || value.reason.length > 2_000)) {
        throw new PilotError(`Некорректное пояснение в правиле ${String(index + 1)} в ${path}`, { exitCode: 2 });
      }
      return {
        from: value.from,
        deny: value.deny as string[],
        ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
      };
    }),
  };
}

/** Loads an explicit config or the conventional .oc-pilot/architecture.json. */
export function loadBoundaryConfig(cwd: string, explicit?: string): BoundaryConfig | undefined {
  const path = explicit ?? DEFAULT_BOUNDARY_CONFIG;
  const absolute = join(cwd, path);
  if (!existsSync(absolute)) {
    if (explicit) {
      throw new PilotError(`Файл архитектуры не найден: ${path}`, { exitCode: 2 });
    }
    return undefined;
  }
  return parseBoundaryConfig(readFileSync(absolute, "utf8"), path);
}

export interface ImportUse {
  file: string;
  line: number;
  specifier: string;
}

const IMPORT_PATTERNS = [
  /^\s*import\s+(?:type\s+)?(?:[^"']+?\s+from\s+)?["']([^"']+)["']/,
  /^\s*export\s+(?:type\s+)?[^"']*?\s+from\s+["']([^"']+)["']/,
  /\brequire\(\s*["']([^"']+)["']\s*\)/,
  /\bimport\(\s*["']([^"']+)["']\s*\)/,
];

/** Resolves a relative or alias import to a repo-relative path. */
export function resolveImport(file: string, specifier: string): string {
  if (specifier.startsWith("@/")) return `src/${specifier.slice(2)}`;
  if (specifier.startsWith(".")) {
    const resolved = normalize(join(dirname(file), specifier)).replace(/\\/g, "/");
    return resolved.replace(/^\.\//, "");
  }
  return specifier;
}

/** Extracts added imports from a unified diff, skipping tests and generated code. */
export function addedImports(diff: string): ImportUse[] {
  const imports: ImportUse[] = [];
  for (const block of splitDiffBlocks(diff)) {
    if (block.path === "(diff)" || block.path === "(unknown)") continue;
    if (!isCodeFile(block.path) || isTestFile(block.path) || isGeneratedPath(block.path)) continue;
    let newLine = 0;
    let inHunk = false;
    for (const line of block.text.split("\n")) {
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunk) {
        newLine = Number(hunk[1]);
        inHunk = true;
        continue;
      }
      // File headers appear only before the first hunk of the block; inside a
      // hunk a line starting with "+++" is genuine added content.
      if (!inHunk && (line.startsWith("+++") || line.startsWith("---"))) continue;
      if (line.startsWith("+")) {
        const text = line.slice(1);
        if (!/\bimport\s+type\b/.test(text) && !/\bexport\s+type\b/.test(text)) {
          for (const pattern of IMPORT_PATTERNS) {
            const match = pattern.exec(text);
            if (match?.[1]) {
              imports.push({ file: block.path, line: newLine, specifier: match[1] });
              break;
            }
          }
        }
        newLine += 1;
      } else if (line.startsWith(" ") || line === "") {
        newLine += 1;
      }
    }
  }
  return imports;
}

/** Reports imports that cross a denied architectural boundary. */
export function analyzeBoundaries(diff: string, config: BoundaryConfig): BoundaryReport {
  const imports = addedImports(diff);
  const violations: BoundaryViolation[] = [];
  const seen = new Set<string>();
  for (const use of imports) {
    const resolved = resolveImport(use.file, use.specifier);
    for (const rule of config.rules) {
      if (!matchesBoundary(rule.from, use.file)) continue;
      if (!rule.deny.some((pattern) => matchesBoundary(pattern, resolved) || matchesBoundary(pattern, use.specifier))) {
        continue;
      }
      const key = `${use.file}:${String(use.line)}:${rule.from}:${use.specifier}`;
      if (seen.has(key)) continue;
      seen.add(key);
      violations.push({ file: use.file, line: use.line, imported: use.specifier, resolved, rule });
    }
  }
  violations.sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line);
  return {
    rules: config.rules.length,
    violations,
    scannedFiles: new Set(imports.map((use) => use.file)).size,
    status: violations.length > 0 ? "fail" : "pass",
  };
}

/** Russian summary capped at ten violations. */
export function describeBoundaryViolations(violations: BoundaryViolation[]): string {
  if (violations.length === 0) return "Нарушений границ не найдено.";
  const lines = violations.slice(0, 10).map((violation) => {
    const reason = violation.rule.reason ? ` — ${violation.rule.reason}` : "";
    return `- ${violation.file}:${String(violation.line)}: ${violation.imported} запрещён правилом ${violation.rule.from}${reason}`;
  });
  if (violations.length > 10) lines.push(`…и ещё ${String(violations.length - 10)}`);
  return lines.join("\n");
}
