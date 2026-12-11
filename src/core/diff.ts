import type { DiffStats } from "../types.js";

export interface DiffBlock {
  path: string;
  text: string;
}

export interface TruncatedDiff {
  text: string;
  truncated: boolean;
  truncatedFiles: string[];
  omittedFiles: string[];
}

function unquoteGitPath(value: string): string {
  const body = value.slice(1, -1);
  return body.replace(/((?:\\[0-7]{3})+)|\\([\\"ntr])/g, (_match, octalRun: string | undefined, simple: string | undefined) => {
    if (octalRun !== undefined) {
      // Consecutive octal escapes encode UTF-8 bytes; decode the run as bytes,
      // not per character, or multi-byte names like café come out as mojibake.
      const bytes = Uint8Array.from(
        octalRun.split("\\").filter((part) => part.length === 3),
        (part) => Number.parseInt(part, 8),
      );
      return Buffer.from(bytes).toString("utf8");
    }
    switch (simple) {
      case "n":
        return "\n";
      case "t":
        return "\t";
      case "r":
        return "\r";
      default:
        return simple!;
    }
  });
}

export function parseGitPath(raw: string): string {
  let value = raw.trim();
  const tab = value.indexOf("\t");
  if (tab >= 0) value = value.slice(0, tab);
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = unquoteGitPath(value);
  }
  if (value.startsWith("a/") || value.startsWith("b/")) value = value.slice(2);
  return value.replace(/\\/g, "/");
}

function pathFromHeader(block: string): string {
  const plus = /^\+\+\+ (.+)$/m.exec(block);
  if (plus && plus[1]!.trim() !== "/dev/null") {
    return parseGitPath(plus[1]!);
  }
  const minus = /^--- (.+)$/m.exec(block);
  if (minus && minus[1]!.trim() !== "/dev/null") {
    return parseGitPath(minus[1]!);
  }
  const header = /^diff --git (.+) (.+)$/m.exec(block);
  if (header) {
    const candidate = header[2]!.trim();
    return parseGitPath(candidate);
  }
  return "(unknown)";
}

export function splitDiffBlocks(diff: string): DiffBlock[] {
  if (!diff.trim()) return [];
  const starts: number[] = [];
  const pattern = /^diff --git /gm;
  for (let match = pattern.exec(diff); match; match = pattern.exec(diff)) {
    starts.push(match.index);
  }

  if (starts.length === 0) return [{ path: "(diff)", text: diff }];

  return starts.map((start, index) => {
    const end = index + 1 < starts.length ? starts[index + 1]! : diff.length;
    const text = diff.slice(start, end);
    return { path: pathFromHeader(text), text };
  });
}

export function collectChangedFiles(diff: string): string[] {
  return splitDiffBlocks(diff)
    .map((block) => block.path)
    .filter((path) => path !== "(unknown)" && path !== "(diff)");
}

export function collectDiffStats(diff: string): DiffStats {
  let additions = 0;
  let deletions = 0;
  let inHunk = false;

  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
      continue;
    }
    if (line.startsWith("@@ ")) {
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    // Inside a hunk every '+'/'-' line is content, even if the content itself
    // begins with "++" or "--" (which makes the diff line "+++"/"---").
    if (line.startsWith("+")) additions += 1;
    else if (line.startsWith("-")) deletions += 1;
  }

  return { files: splitDiffBlocks(diff).length, additions, deletions };
}

function cutAtNewline(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const candidate = text.slice(0, limit);
  const newline = candidate.lastIndexOf("\n");
  return newline > limit / 2 ? candidate.slice(0, newline + 1) : candidate;
}

export function truncateDiff(diff: string, maxChars: number): TruncatedDiff {
  if (diff.length <= maxChars) {
    return { text: diff, truncated: false, truncatedFiles: [], omittedFiles: [] };
  }

  const blocks = splitDiffBlocks(diff);
  if (blocks.length === 0) {
    return {
      text: `${cutAtNewline(diff, maxChars)}\n[... diff обрезан: ${diff.length} → ${maxChars} символов ...]\n`,
      truncated: true,
      truncatedFiles: [],
      omittedFiles: [],
    };
  }

  const reserve = 400;
  const perFile = Math.max(600, Math.floor((maxChars - reserve) / blocks.length));
  const parts: string[] = [];
  const truncatedFiles: string[] = [];
  const omittedFiles: string[] = [];
  let used = 0;

  for (const block of blocks) {
    let piece = block.text;
    if (piece.length > perFile) {
      piece = `${cutAtNewline(piece, perFile)}[... файл обрезан: ${block.path} ...]\n`;
      truncatedFiles.push(block.path);
    }

    if (used + piece.length > maxChars) {
      omittedFiles.push(block.path);
      continue;
    }

    parts.push(piece);
    used += piece.length;
  }

  if (omittedFiles.length > 0) {
    parts.push(`[... пропущены файлы из-за лимита: ${omittedFiles.join(", ")} ...]\n`);
  }
  parts.push(`[... diff обрезан до ${maxChars} символов ...]\n`);

  let text = parts.join("");
  if (text.length > maxChars) {
    text = `${cutAtNewline(text, maxChars)}\n[... diff обрезан ...]\n`;
  }

  return { text, truncated: true, truncatedFiles, omittedFiles };
}

export interface TruncateTextOptions {
  mode?: "head" | "tail" | "both";
}

export function truncateText(
  text: string,
  maxChars: number,
  options: TruncateTextOptions = {},
): { text: string; truncated: boolean; originalLength: number } {
  if (text.length <= maxChars) return { text, truncated: false, originalLength: text.length };

  const mode = options.mode ?? "head";
  const marker = `[... обрезано: ${text.length} → ${maxChars} символов ...]`;

  if (mode === "tail") {
    return {
      text: `${marker}\n${text.slice(Math.max(0, text.length - maxChars + marker.length + 1))}`,
      truncated: true,
      originalLength: text.length,
    };
  }

  if (mode === "both") {
    const budget = Math.max(0, maxChars - marker.length - 2);
    const head = Math.ceil(budget * 0.6);
    const tail = Math.floor(budget * 0.4);
    return {
      text: `${text.slice(0, head)}\n${marker}\n${text.slice(Math.max(head, text.length - tail))}`,
      truncated: true,
      originalLength: text.length,
    };
  }

  return {
    text: `${cutAtNewline(text, Math.max(0, maxChars - marker.length - 1))}\n${marker}`,
    truncated: true,
    originalLength: text.length,
  };
}
