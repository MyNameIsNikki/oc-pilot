import { closeSync, constants, fstatSync, lstatSync, opendirSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { PilotError } from "./errors.js";

export interface MetricsResult {
  files: number;
  lines: number;
  error_count: number;
  warn_count: number;
  info_count: number;
  debug_count: number;
  other_count: number;
  exceptions: Array<{ type: string; count: number }>;
  durations_ms: { count: number; p50: number | null; p95: number | null; max: number | null };
}

const LEVELS = new Map<string, "error_count" | "warn_count" | "info_count" | "debug_count">([
  ["error", "error_count"], ["err", "error_count"], ["fatal", "error_count"], ["critical", "error_count"],
  ["warn", "warn_count"], ["warning", "warn_count"], ["info", "info_count"], ["information", "info_count"],
  ["log", "info_count"], ["debug", "debug_count"], ["trace", "debug_count"],
]);
const STANDARD_TYPES = [
  "Error", "TypeError", "ReferenceError", "SyntaxError", "RangeError", "URIError", "EvalError",
  "AggregateError", "AbortError", "TimeoutError", "AssertionError",
];
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_LINES = 100_000;
const MAX_ENTRIES = 1024;
const MAX_DEPTH = 8;
const MAX_LINE_LENGTH = 64 * 1024;

function limitError(): never {
  throw new PilotError("Превышен лимит сбора метрик.", {
    hint: "Передайте меньший файл или каталог с меньшим числом логов.", exitCode: 2,
  });
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function exceptionType(entry: Record<string, unknown>): string | undefined {
  for (const source of [entry.exception, entry.error, entry.err]) {
    const nested = record(source);
    const value = nested?.type ?? nested?.name;
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof source === "string" || nested) return "other";
  }
  return typeof entry.exception_type === "string" ? entry.exception_type : undefined;
}

function durationMs(value: unknown): number | undefined {
  const n = typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())
    ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
}

function readLog(path: string, remaining: number): Buffer {
  const before = lstatSync(path);
  if (!before.isFile() || before.nlink !== 1) throw new Error("Unsupported log source");
  // Nonblocking/no-follow protect the open on platforms supporting these flags.
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = fstatSync(fd);
    const after = lstatSync(path);
    if (!info.isFile() || info.nlink !== 1 || !after.isFile() || info.dev !== before.dev || info.ino !== before.ino ||
        info.dev !== after.dev || info.ino !== after.ino) throw new Error("Log source changed");
    if (info.size > remaining) limitError();
    const buffer = Buffer.allocUnsafe(info.size);
    let offset = 0;
    while (offset < buffer.length) {
      const size = readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (size === 0) break;
      offset += size;
    }
    return buffer.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

export function collectMetrics(logsPath: string, allowedTypes: readonly string[] = []): MetricsResult {
  if (allowedTypes.length > 32 || allowedTypes.some((type) => !/^[A-Za-z][A-Za-z0-9_.]{0,79}$/.test(type))) {
    throw new PilotError("Некорректный список типов исключений.", { exitCode: 2 });
  }
  const known = new Set([...STANDARD_TYPES, ...allowedTypes]);
  const result: MetricsResult = {
    files: 0, lines: 0, error_count: 0, warn_count: 0, info_count: 0, debug_count: 0, other_count: 0,
    exceptions: [], durations_ms: { count: 0, p50: null, p95: null, max: null },
  };
  const exceptions = new Map<string, number>();
  const durations: number[] = [];
  let entries = 0;
  let remaining = MAX_BYTES;

  function visit(path: string, depth: number): void {
    if (depth > MAX_DEPTH || ++entries > MAX_ENTRIES) limitError();
    const info = lstatSync(path);
    if (info.isDirectory()) {
      const dir = opendirSync(path);
      try {
        for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
          if (entry.isDirectory() || (entry.isFile() && /\.(?:log|jsonl|ndjson|txt)$/i.test(entry.name))) {
            visit(join(path, entry.name), depth + 1);
          } else if (++entries > MAX_ENTRIES) limitError();
        }
      } finally {
        dir.closeSync();
      }
      return;
    }
    const buffer = readLog(path, remaining);
    remaining -= buffer.length;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    result.files += 1;
    for (const raw of text.split("\n")) {
      if (raw.length > MAX_LINE_LENGTH) limitError();
      const line = raw.trim();
      if (!line) continue;
      if (++result.lines > MAX_LINES) limitError();
      let entry: Record<string, unknown> | undefined;
      if (line.startsWith("{")) {
        try { entry = record(JSON.parse(line)); } catch { /* Malformed lines count as other. */ }
      }
      const prefix = entry ? null : /^(?:\[([a-z]+)\]|([a-z]+))(?=\s|:|$)[:\s]*/i.exec(line);
      const level = entry ? entry.level ?? entry.severity : prefix?.[1] ?? prefix?.[2];
      const bucket = (typeof level === "string" ? LEVELS.get(level.toLowerCase()) : undefined) ?? "other_count";
      result[bucket] += 1;
      const body = prefix ? line.slice(prefix[0].length) : "";
      const type = entry ? exceptionType(entry) : bucket === "error_count"
        ? /^([A-Za-z][A-Za-z0-9_.]{0,79}):/.exec(body)?.[1] : undefined;
      if (type !== undefined) {
        const label = known.has(type) ? type : "other";
        exceptions.set(label, (exceptions.get(label) ?? 0) + 1);
      }
      const duration = durationMs(entry
        ? entry.duration_ms ?? entry.durationMs ?? entry.elapsed_ms ?? entry.elapsedMs
        : bucket !== "other_count" ? /^duration_ms=(\d+(?:\.\d+)?)(?:\s|$)/.exec(body)?.[1] : undefined);
      if (duration !== undefined) durations.push(duration);
    }
  }

  try {
    visit(logsPath, 0);
  } catch (error) {
    if (error instanceof PilotError) throw error;
    throw new PilotError("Не удалось прочитать источник метрик.", {
      hint: "Передайте обычный файл UTF-8 или каталог логов без ссылок на другие файлы.", exitCode: 2,
    });
  }
  durations.sort((a, b) => a - b);
  result.durations_ms = {
    count: durations.length, p50: durations[Math.ceil(durations.length * 0.5) - 1] ?? null,
    p95: durations[Math.ceil(durations.length * 0.95) - 1] ?? null, max: durations.at(-1) ?? null,
  };
  result.exceptions = [...exceptions].map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
  return result;
}

export function renderMetrics(result: MetricsResult): string {
  const lines = [
    `[METRICS] файлов ${result.files}, строк ${result.lines}`,
    `error ${result.error_count}, warn ${result.warn_count}, info ${result.info_count}, debug ${result.debug_count}, other ${result.other_count}`,
  ];
  for (const { type, count } of result.exceptions) lines.push(`  ${type} — ${count}`);
  const { count, p50, p95, max } = result.durations_ms;
  if (count > 0) lines.push(`Длительность: ${count} замеров, p50 ${p50}, p95 ${p95}, max ${max} мс`);
  return lines.join("\n");
}
