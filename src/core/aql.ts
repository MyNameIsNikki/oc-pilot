import { PilotError } from "./errors.js";
import { readRepository } from "./slop/collect.js";
import { extname } from "node:path";
import { isCodeFile, isGeneratedPath } from "./slop/source.js";

export type AqlNodeType = "File" | "Function" | "Class" | "Import" | "CallExpression";

export interface AqlNode {
  id: string;
  type: AqlNodeType;
  name: string;
  file: string;
  line: number;
  specifier?: string;
}

export interface AqlReport {
  query: string;
  type: string;
  count: number;
  rows: Array<Record<string, unknown>>;
  content: string;
  supportedExtensions: string[];
  unsupportedFiles: string[];
}

export interface AqlOptions {
  limit?: number;
}

const KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "function",
  "return",
  "typeof",
  "instanceof",
  "new",
  "await",
  "yield",
  "super",
  "import",
  "require",
]);

const FUNCTION = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/;
const ARROW = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/;
const CLASS = /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/;
const IMPORT = /^\s*import\s+(?:type\s+)?(?:[^"']+?\s+from\s+)?["']([^"']+)["']/;
const CALL = /\b([A-Za-z_$][\w$]*)\s*\(/g;

export const AQL_SUPPORTED_EXTENSIONS = [
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".py", ".go", ".rs",
].sort();
const SUPPORTED_EXTENSIONS = new Set(AQL_SUPPORTED_EXTENSIONS);
const PYTHON_FUNCTION = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/;
const PYTHON_CLASS = /^\s*class\s+([A-Za-z_]\w*)\b/;
const PYTHON_IMPORT = /^\s*(?:from\s+([\w.]+)\s+import\b|import\s+([\w.]+))/;
const GO_FUNCTION = /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/;
const GO_TYPE = /^\s*type\s+([A-Za-z_]\w*)\s+struct\b/;
const GO_IMPORT = /^\s*import\s+(?:[\w.]\s+)?"([^"]+)"/;
const RUST_FUNCTION = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]+"\s+)?fn\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/;
const RUST_TYPE = /^\s*(?:(?:pub(?:\([^)]*\))?|\s)*\s*)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)\b/;
const RUST_IMPORT = /^\s*(?:pub\s+)?use\s+([^;]+);?/;

function languageMatchers(path: string): { function: RegExp | null; class: RegExp | null; import: RegExp | null } {
  switch (extname(path).toLowerCase()) {
    case ".py": return { function: PYTHON_FUNCTION, class: PYTHON_CLASS, import: PYTHON_IMPORT };
    case ".go": return { function: GO_FUNCTION, class: GO_TYPE, import: GO_IMPORT };
    case ".rs": return { function: RUST_FUNCTION, class: RUST_TYPE, import: RUST_IMPORT };
    default: return { function: FUNCTION, class: CLASS, import: IMPORT };
  }
}

function firstCapture(match: RegExpExecArray | null): string | undefined {
  return match?.[1] ?? match?.[2];
}

/** Builds a lightweight code graph from repository files. */
export function collectAqlGraph(cwd: string): { nodes: AqlNode[]; unsupportedFiles: string[] } {
  const nodes: AqlNode[] = [];
  const unsupportedFiles: string[] = [];
  for (const file of readRepository(cwd).files) {
    if (!isCodeFile(file.path) || isGeneratedPath(file.path)) continue;
    if (!SUPPORTED_EXTENSIONS.has(extname(file.path).toLowerCase())) {
      unsupportedFiles.push(file.path);
      continue;
    }
    const matchers = languageMatchers(file.path);
    const rows = file.text.split("\n");
    nodes.push({ id: `File:${file.path}`, type: "File", name: file.path, file: file.path, line: 1 });
    for (let index = 0; index < rows.length; index += 1) {
      const line = rows[index]!;
      const lineNo = index + 1;
      const functionMatch = matchers.function?.exec(line) ?? null;
      const arrowMatch = ARROW.exec(line);
      const classMatch = matchers.class?.exec(line) ?? null;
      const importMatch = matchers.import?.exec(line) ?? null;
      const functionName = firstCapture(functionMatch);
      const className = firstCapture(classMatch);
      const importName = firstCapture(importMatch);
      if (functionName) {
        nodes.push({ id: `Function:${file.path}:${String(lineNo)}:${functionName}`, type: "Function", name: functionName, file: file.path, line: lineNo });
      }
      if (arrowMatch?.[1]) {
        nodes.push({ id: `Function:${file.path}:${String(lineNo)}:${arrowMatch[1]}`, type: "Function", name: arrowMatch[1], file: file.path, line: lineNo });
      }
      if (className) {
        nodes.push({ id: `Class:${file.path}:${String(lineNo)}:${className}`, type: "Class", name: className, file: file.path, line: lineNo });
      }
      if (importName) {
        nodes.push({
          id: `Import:${file.path}:${String(lineNo)}:${importName}`,
          type: "Import",
          name: importName,
          file: file.path,
          line: lineNo,
          specifier: importName,
        });
      }
      for (const match of line.matchAll(CALL)) {
        const name = match[1];
        if (!name || KEYWORDS.has(name)) continue;
        nodes.push({
          id: `CallExpression:${file.path}:${String(lineNo)}:${name}:${String(match.index ?? 0)}`,
          type: "CallExpression",
          name,
          file: file.path,
          line: lineNo,
        });
      }
    }
  }
  return { nodes, unsupportedFiles };
}

/** Builds a lightweight code graph from repository files. */
export function collectAqlNodes(cwd: string): AqlNode[] {
  return collectAqlGraph(cwd).nodes;
}

/** Splits a chain by top-level dots, respecting quotes and parentheses. */
export function splitAql(query: string): string[] {
  const stages: string[] = [];
  let current = "";
  let depth = 0;
  let quote: string | undefined;
  for (let index = 0; index < query.length; index += 1) {
    const char = query[index]!;
    if (quote) {
      current += char;
      if (char === "\\") {
        current += query[index + 1] ?? "";
        index += 1;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "." && depth === 0) {
      stages.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) stages.push(current.trim());
  return stages.filter((stage) => stage.length > 0);
}

function parseCall(stage: string): { name: string; args: string[] } {
  const match = /^([A-Za-z]+)\s*\((.*)\)$/s.exec(stage);
  if (!match?.[1]) {
    throw new PilotError(`Неверный шаг AQL: ${stage}`, {
      hint: 'Пример: find(CallExpression).where(name, "stripe").select(file, line)',
      exitCode: 2,
    });
  }
  const args: string[] = [];
  let current = "";
  let quote: string | undefined;
  for (const char of match[2] ?? "") {
    if (quote) {
      if (char === quote) quote = undefined;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === ",") {
      args.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) args.push(current.trim());
  return { name: match[1], args };
}

function valueOf(raw: string): string | number | boolean {
  const value = raw.trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}

/** Executes a chainable AQL query against the code graph. */
export function runAql(cwd: string, query: string, options: AqlOptions = {}): AqlReport {
  const stages = splitAql(query);
  if (stages.length === 0 || !stages[0]!.startsWith("find")) {
    throw new PilotError("AQL должен начинаться с find(Type)", {
      hint: 'Например: find(CallExpression).where(name, "stripe").select(file, line)',
      exitCode: 2,
    });
  }
  const graph = collectAqlGraph(cwd);
  const all = graph.nodes;
  const limit = Math.max(1, Math.min(1000, options.limit ?? 200));
  let current: Array<Record<string, unknown>> = all as unknown as Array<Record<string, unknown>>;
  let type = "";
  let selected = false;
  let countOnly = false;

  for (const stage of stages) {
    const { name, args } = parseCall(stage);
    if (name === "find") {
      type = args[0] ?? "";
      current = current.filter((node) => String(node.type) === type);
    } else if (name === "where") {
      const field = args[0] ?? "";
      const value = valueOf(args[1] ?? "");
      current = current.filter((node) => String(node[field] ?? "") === String(value));
    } else if (name === "sort") {
      const field = args[0] ?? "";
      current = [...current].sort((left, right) => String(left[field] ?? "").localeCompare(String(right[field] ?? "")));
    } else if (name === "limit") {
      const value = Number(args[0] ?? limit);
      current = current.slice(0, Number.isFinite(value) ? Math.max(0, value) : limit);
    } else if (name === "select") {
      const fields = args.length > 0 ? args : ["file", "line", "type", "name"];
      current = current.map((node) => Object.fromEntries(fields.map((field) => [field, node[field]])));
      selected = true;
    } else if (name === "count") {
      countOnly = true;
    } else {
      throw new PilotError(`Неизвестный шаг AQL: ${name}`, {
        hint: "Доступно: find, where, sort, limit, select, count.",
        exitCode: 2,
      });
    }
  }

  if (!selected && !countOnly) current = current.slice(0, limit);
  const rows = countOnly ? [] : current;
  const count = countOnly ? current.length : rows.length;
  const content = (countOnly
    ? `${String(count)} node(s) for ${type || "any type"}\n`
    : [
        `${String(count)} node(s) for ${type || "any type"}`,
        ...rows.map((row) => Object.values(row).map((value) => String(value ?? "")).join("  ")),
      ].join("\n") + "\n") + (graph.unsupportedFiles.length > 0
    ? `Warning: skipped ${String(graph.unsupportedFiles.length)} file(s) with unsupported language extensions; use --json to list them.\n`
    : "");
  return {
    query, type, count, rows, content,
    supportedExtensions: AQL_SUPPORTED_EXTENSIONS,
    unsupportedFiles: graph.unsupportedFiles,
  };
}
