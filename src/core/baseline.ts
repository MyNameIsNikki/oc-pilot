import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AnalysisFinding, FindingSeverity } from "../types.js";
import { parseFindingBullet } from "./findings.js";
import { PilotError } from "./errors.js";

const BASELINE_VERSION = 1;
const MAX_BASELINE_BYTES = 16 * 1024 * 1024;
const MAX_BASELINE_ENTRIES = 100_000;

export interface BaselineEntry {
  fingerprint: string;
  severity: FindingSeverity;
  file: string;
  line?: number;
  text: string;
}

export interface BaselineFile {
  version: number;
  createdAt: string;
  entries: BaselineEntry[];
}

export interface LoadedBaseline {
  path: string;
  fingerprints: Set<string>;
  count: number;
}

function baselinePath(cwd: string): string {
  return join(cwd, ".oc-pilot", "baseline.json");
}

/**
 * Fingerprints are stable across line shifts: severity + file + normalized
 * text. The line number is stored for humans but never part of the hash.
 */
export function findingFingerprint(finding: AnalysisFinding): string {
  const location = /^(.*?)(?::\d+)?(?::\d+)?$/.exec(finding.location ?? "");
  const file = location?.[1]?.trim() ?? "";
  const normalizedText = finding.text.replace(/\s+/g, " ").trim();
  return createHash("sha256")
    .update(`${finding.severity}|${file}|${normalizedText}`)
    .digest("hex")
    .slice(0, 32);
}

export function loadBaseline(cwd: string): LoadedBaseline {
  const path = baselinePath(cwd);
  const parsed = readBaselineFile(path);
  const fingerprints = new Set(parsed.entries.map((entry) => entry.fingerprint));
  return { path, fingerprints, count: fingerprints.size };
}

function readBaselineFile(path: string): BaselineFile {
  let fd: number | undefined;
  try {
    const before = lstatSync(path);
    if (!before.isFile()) throw new Error("not a regular file");
    fd = openSync(path, "r");
    const info = fstatSync(fd);
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino) throw new Error("file changed while opening");
    if (info.size > MAX_BASELINE_BYTES) throw new Error("file exceeds 16 MiB");
    const bytes = Buffer.allocUnsafe(MAX_BASELINE_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(fd, bytes, length, bytes.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length > MAX_BASELINE_BYTES) throw new Error("file exceeds 16 MiB");
    const value: unknown = JSON.parse(bytes.subarray(0, length).toString("utf8"));
    if (!isRecord(value) || value.version !== BASELINE_VERSION || !isCanonicalTimestamp(value.createdAt) ||
      !Array.isArray(value.entries) || value.entries.length > MAX_BASELINE_ENTRIES) {
      throw new Error("unsupported or malformed baseline envelope");
    }
    const entries: BaselineEntry[] = [];
    const fingerprints = new Set<string>();
    for (const item of value.entries) {
      if (!isRecord(item) || typeof item.fingerprint !== "string" || !/^[a-f0-9]{32}$/i.test(item.fingerprint) ||
        !isFindingSeverity(item.severity) || typeof item.file !== "string" || item.file.length > 4000 ||
        typeof item.text !== "string" || item.text.length < 1 || item.text.length > 8000 ||
        !(item.line === undefined || Number.isSafeInteger(item.line) && (item.line as number) >= 0) ||
        fingerprints.has(item.fingerprint.toLowerCase())) {
        throw new Error("malformed or duplicate baseline entry");
      }
      fingerprints.add(item.fingerprint.toLowerCase());
      entries.push({
        fingerprint: item.fingerprint,
        severity: item.severity,
        file: item.file,
        ...(item.line === undefined ? {} : { line: item.line as number }),
        text: item.text,
      });
    }
    return { version: BASELINE_VERSION, createdAt: value.createdAt, entries };
  } catch (error) {
    const cause = error instanceof Error ? error.message.slice(0, 160) : "invalid data";
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: BASELINE_VERSION, createdAt: new Date(0).toISOString(), entries: [] };
    }
    throw new PilotError(`Не удалось прочитать baseline: ${path}`, {
      hint: `Файл не изменён. Сохраните копию и исправьте или восстановите корректный baseline v1. Причина: ${cause}`,
      exitCode: 2,
    });
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* preserve the primary read result */ }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFindingSeverity(value: unknown): value is FindingSeverity {
  return value === "critical" || value === "warning" || value === "style";
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

/** Adds findings to an existing baseline file without dropping its entries. */
export function appendToBaseline(cwd: string, findings: AnalysisFinding[]): { path: string; count: number } {
  const path = baselinePath(cwd);
  const parsed = readBaselineFile(path);
  const existingFindings: AnalysisFinding[] = [];
  for (const entry of parsed.entries) {
    existingFindings.push({
      severity: entry.severity,
      location: entry.line !== undefined ? `${entry.file}:${entry.line}` : entry.file,
      text: entry.text,
    });
  }
  return writeBaseline(cwd, [...existingFindings, ...findings]);
}

export function writeBaseline(cwd: string, findings: AnalysisFinding[]): { path: string; count: number } {
  const seen = new Set<string>();
  const entries: BaselineEntry[] = [];
  for (const finding of findings) {
    const fingerprint = findingFingerprint(finding);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    const match = /^(.*?)(?::\d+)?$/.exec(finding.location ?? "");
    const lineMatch = /:(\d+)(?::\d+)?$/.exec(finding.location ?? "");
    entries.push({
      fingerprint,
      severity: finding.severity,
      file: match?.[1]?.trim() ?? "",
      line: lineMatch ? Number(lineMatch[1]) : undefined,
      text: finding.text,
    });
  }
  entries.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));

  const path = baselinePath(cwd);
  const payload: BaselineFile = {
    version: BASELINE_VERSION,
    createdAt: new Date().toISOString(),
    entries,
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return { path, count: entries.length };
}

export function filterFindings(
  findings: AnalysisFinding[],
  known: Set<string>,
): { kept: AnalysisFinding[]; knownCount: number } {
  const kept: AnalysisFinding[] = [];
  let knownCount = 0;
  for (const finding of findings) {
    if (known.has(findingFingerprint(finding))) {
      knownCount += 1;
      continue;
    }
    kept.push(finding);
  }
  return { kept, knownCount };
}

/**
 * Removes known findings from the `#### Замечания / Findings` section of an
 * analysis while preserving every other line (solutions, summaries) verbatim.
 */
export function filterAnalysisText(text: string, known: Set<string>): string {
  if (known.size === 0) return text;
  const normalized = text.replace(/\r\n?/g, "\n");
  const heading = /^####\s+(?:Замечания\s*\/\s*Действия|Findings\s*\/\s*Actions)\s*$/im.exec(normalized);
  if (!heading) return text;

  const start = heading.index + heading[0].length;
  const rest = normalized.slice(start);
  const nextHeading = /^####\s+/m.exec(rest);
  const sectionEnd = nextHeading ? nextHeading.index : rest.length;
  const section = rest.slice(0, sectionEnd);

  const keptLines: string[] = [];
  for (const line of section.split("\n")) {
    const finding = parseFindingBullet(line);
    if (finding && known.has(findingFingerprint(finding))) continue;
    keptLines.push(line);
  }

  return `${normalized.slice(0, start)}${keptLines.join("\n")}${rest.slice(sectionEnd)}`;
}
