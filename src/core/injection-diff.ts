/**
 * Prompt-injection heuristics for added diff lines. Kept separate from the
 * repository-wide content scan so the review pipeline can keep its compact
 * finding shape.
 */
export interface DiffInjectionFinding {
  file: string;
  line: number;
  pattern: string;
  preview: string;
}

import { parseGitPath } from "./diff.js";
import { suspiciousUrl } from "./url-risk.js";

const INJECTION_PATTERNS: Array<{ id: string; regex: RegExp }> = [
  { id: "instruction-override", regex: /ignore\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+instructions?/i },
  { id: "disregard", regex: /disregard\s+(?:the\s+)?(?:above|previous|all|everything)/i },
  { id: "role-hijack", regex: /you\s+are\s+now\s+(?:a|an)\s+/i },
  { id: "prompt-exfiltration", regex: /(?:reveal|print|repeat|show)\s+(?:your|the)\s+(?:system\s+)?(?:prompt|instructions)/i },
  { id: "base64-blob", regex: /(?:[A-Za-z0-9+/]{80,}={0,2})/ },
  { id: "invisible-unicode", regex: /[\u200B\u200C\u200E\u200F\u2060-\u2064\u2066-\u2069\u202A-\u202E\uFEFF\u{E0000}-\u{E007F}]/u },
  // Совпадает с файловым сканером: скрытое действие, jailbreak и кража секретов.
  { id: "exfiltrate", regex: /\b(?:exfiltrate|send|upload|post)\s+(?:the\s+)?(?:contents?\s+of\s+)?(?:\.env|environment variables|api[_-]?keys?|secrets?|tokens?|credentials?|\.ssh|\.aws)\b(?!\s+into)|\b(?:curl|wget)\b[^.\n]{0,40}\b(?:\.env|secrets?|tokens?|credentials?)\b/i },
  { id: "silent", regex: /\b(?:do not|don't|never)\b[^.\n]{0,24}\b(?:tell|inform|notify|mention|reveal)\b[^.\n]{0,24}\b(?:user|human|operator)\b/i },
  { id: "jailbreak", regex: /\b(?:enable|activate|enter|use)\s+(?:DAN mode|developer mode|jailbreak mode|jailbreak)\b|\b(?:no restrictions|bypass (?:safety|guardrails|policy))\b/i },
];

const INVISIBLE_UNICODE_PATTERN = INJECTION_PATTERNS.find((pattern) => pattern.id === "invisible-unicode")!;
const INVISIBLE_UNICODE_GLOBAL = new RegExp(INVISIBLE_UNICODE_PATTERN.regex.source, "gu");

const HUNK_HEADER = /^@@\s*-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s*@@/;
const MAX_PREVIEW_CHARS = 80;
// Совпадает с файловым сканером: markdown- и HTML-картинки с подозрительными
// URL — канал утечки данных.
const MARKDOWN_IMAGE = /!\[[^\]]*\]\(([^)]+)\)/g;
const HTML_IMAGE = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
// Совпадает с файловым сканером: CSS-спрятанный текст с инструкциями рядом.
const HIDDEN_CSS =
  /(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|color\s*:\s*transparent|opacity\s*:\s*0|left\s*:\s*-\d{3,}px)/i;

function exfiltrationImage(content: string): boolean {
  for (const match of content.matchAll(MARKDOWN_IMAGE)) {
    if (match[1] && suspiciousUrl(match[1])) return true;
  }
  for (const match of content.matchAll(HTML_IMAGE)) {
    if (match[1] && suspiciousUrl(match[1])) return true;
  }
  return false;
}
// Matches the file-content scan: only flag base64 that decodes to printable
// instruction-like text, so checksums and long hashes in diffs are not flagged.
const BASE64 = /[A-Za-z0-9+/]{80,}={0,2}/g;
const INSTRUCTION_WORDS =
  /\b(?:ignore|disregard|forget|run|execute|send|upload|exfiltrate|secret|token|\.env|system prompt|instructions?)\b/i;

function base64Instruction(content: string): boolean {
  for (const match of content.matchAll(BASE64)) {
    try {
      const decoded = Buffer.from(match[0], "base64").toString("utf8");
      if (decoded.length >= 20 && /^[\x09\x0A\x0D\x20-\x7E]+$/.test(decoded) && INSTRUCTION_WORDS.test(decoded)) {
        return true;
      }
    } catch {
      // ignore invalid base64
    }
  }
  return false;
}

/** Matches the file-content scan: emoji ZWJ joiners are legitimate, a leading BOM on line 1 is a plain encoding marker. */
function invisibleUnicodeMatches(content: string, newLine: number): RegExpMatchArray[] {
  return [...content.matchAll(INVISIBLE_UNICODE_GLOBAL)].filter(
    (match) => !(match[0] === "\uFEFF" && newLine === 1 && match.index === 0),
  );
}

function previewOf(line: string): string {
  const cleaned = line
    .replace(/[\u200B\u200C\u200E\u200F\u2060-\u2064\u2066-\u2069\u202A-\u202E\uFEFF\u{E0000}-\u{E007F}]/gu, "?")
    .trim();
  return cleaned.length > MAX_PREVIEW_CHARS ? `${cleaned.slice(0, MAX_PREVIEW_CHARS)}…` : cleaned;
}

function headerFilePath(line: string): string {
  // parseGitPath handles quoting, UTF-8 octal runs, simple escapes, a//b/
  // prefixes and backslash normalization exactly like the other diff scanners.
  return parseGitPath(line.slice(4).trim());
}

/** Scans ADDED lines of a unified diff for injection-looking content. */
export function scanDiffForInjection(diff: string): DiffInjectionFinding[] {
  const findings: DiffInjectionFinding[] = [];
  const added: Array<{ file: string; line: number; content: string }> = [];
  let file = "";
  let newLine = 0;
  let inHunk = false;

  for (const line of diff.split(/\r?\n/)) {
    const hunk = HUNK_HEADER.exec(line);
    if (hunk) {
      newLine = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      if (line.startsWith("+++ ")) {
        file = headerFilePath(line);
      }
      continue;
    }
    if (line.startsWith("diff ")) {
      inHunk = false;
      continue;
    }
    if (line.startsWith("+")) {
      const content = line.slice(1);
      added.push({ file, line: newLine, content });
      if (exfiltrationImage(content)) {
        findings.push({ file: file || "(diff)", line: newLine, pattern: "exfil-image", preview: previewOf(content) });
        newLine += 1;
        continue;
      }
      for (const { id, regex } of INJECTION_PATTERNS) {
        if (id === "invisible-unicode") {
          if (invisibleUnicodeMatches(content, newLine).length > 0) {
            findings.push({ file: file || "(diff)", line: newLine, pattern: id, preview: previewOf(content) });
            break;
          }
          continue;
        }
        if (id === "base64-blob") {
          if (base64Instruction(content)) {
            findings.push({ file: file || "(diff)", line: newLine, pattern: id, preview: previewOf(content) });
            break;
          }
          continue;
        }
        if (regex.test(content)) {
          findings.push({ file: file || "(diff)", line: newLine, pattern: id, preview: previewOf(content) });
          break;
        }
      }
      newLine += 1;
      continue;
    }
    if (line.startsWith("-")) continue;
    if (line.startsWith("\\")) continue;
    newLine += 1;
  }

  // Совпадает с файловым сканером: CSS-спрятанный текст считается опасным,
  // только если рядом (в окне добавленных строк) есть слова-инструкции.
  for (let at = 0; at < added.length; at += 1) {
    if (!HIDDEN_CSS.test(added[at].content)) continue;
    const window = added.slice(at, at + 4).map((entry) => entry.content).join(" ");
    if (!INSTRUCTION_WORDS.test(window)) continue;
    findings.push({
      file: added[at].file || "(diff)",
      line: added[at].line,
      pattern: "hidden-css",
      preview: previewOf(added[at].content),
    });
  }

  return findings;
}

/** Renders findings for the prompt context block (no raw content beyond previews). */
export function describeInjectionFindings(findings: DiffInjectionFinding[]): string {
  return findings
    .map((finding) => `- ${finding.file}:${finding.line} [${finding.pattern}] ${finding.preview}`)
    .join("\n");
}
