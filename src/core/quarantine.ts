import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PilotError } from "./errors.js";

export interface QuarantineEntry {
  test: string;
  owner: string;
  reason: string;
  addedAt: string;
  expiresAt: string;
  issue?: string;
}

export interface QuarantineStore {
  version: 1;
  entries: QuarantineEntry[];
}

export type QuarantineStatus = "clean" | "expired" | "empty";

export interface QuarantineList {
  entries: QuarantineEntry[];
  active: QuarantineEntry[];
  expired: QuarantineEntry[];
  content: string;
}

export interface QuarantineCheck {
  status: QuarantineStatus;
  expired: QuarantineEntry[];
  summary: string;
  content: string;
}

export const QUARANTINE_STORE = ".oc-pilot/quarantine.json";
const STORE_VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_STORE_BYTES = 16 * 1024 * 1024;

export interface AddQuarantineOptions {
  test: string;
  owner: string;
  reason: string;
  days: number;
  issue?: string;
  now?: Date;
}

export function quarantinePath(cwd: string): string {
  return join(cwd, QUARANTINE_STORE);
}

function emptyStore(): QuarantineStore {
  return { version: STORE_VERSION, entries: [] };
}

export function readQuarantine(cwd: string): QuarantineStore {
  const path = quarantinePath(cwd);
  let fd: number | undefined;
  try {
    let pathInfo;
    try {
      pathInfo = lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyStore();
      throw error;
    }
    if (!pathInfo.isFile()) throw new Error("quarantine store is not a regular file");
    fd = openSync(path, "r");
    const info = fstatSync(fd);
    if (!info.isFile() || info.dev !== pathInfo.dev || info.ino !== pathInfo.ino || info.size > MAX_STORE_BYTES) {
      throw new Error("quarantine store exceeds size limit");
    }
    const bytes = Buffer.allocUnsafe(MAX_STORE_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(fd, bytes, length, bytes.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length > MAX_STORE_BYTES) throw new Error("quarantine store exceeds size limit");
    const parsed = JSON.parse(bytes.subarray(0, length).toString("utf8")) as Partial<QuarantineStore>;
    if (parsed.version !== STORE_VERSION || !Array.isArray(parsed.entries) || parsed.entries.length > 10_000) {
      throw new Error("invalid quarantine envelope");
    }
    const seenTests = new Set<string>();
    const entries: QuarantineEntry[] = [];
    for (const item of parsed.entries) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("invalid quarantine entry");
      const record = item as Partial<QuarantineEntry>;
      if (
        typeof record.test !== "string" || record.test.trim().length === 0 || record.test.length > 2000 ||
        typeof record.owner !== "string" || record.owner.trim().length === 0 || record.owner.length > 200 ||
        typeof record.reason !== "string" || record.reason.trim().length === 0 || record.reason.length > 4000 ||
        typeof record.addedAt !== "string" || !isCanonicalTimestamp(record.addedAt) ||
        typeof record.expiresAt !== "string" || !isCanonicalTimestamp(record.expiresAt) ||
        !(record.issue === undefined || typeof record.issue === "string" && record.issue.length <= 2048) ||
        seenTests.has(record.test)
      ) throw new Error("invalid quarantine entry");
      seenTests.add(record.test);
      entries.push({
        test: record.test,
        owner: record.owner,
        reason: record.reason,
        addedAt: record.addedAt,
        expiresAt: record.expiresAt,
        ...(record.issue === undefined ? {} : { issue: record.issue }),
      });
    }
    return { version: STORE_VERSION, entries };
  } catch {
    throw new PilotError(`Не удалось прочитать карантин: ${path}`, {
      hint: "Файл повреждён, не является обычным файлом, превышает 16 МиБ или не соответствует формату v1; сохраните копию, исправьте JSON и повторите. Запись отменена, чтобы не затереть данные.",
      exitCode: 2,
    });
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Do not mask read/validation failure with a best-effort close error.
      }
    }
  }
}

function isCanonicalTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function writeQuarantine(cwd: string, store: QuarantineStore): void {
  const path = quarantinePath(cwd);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

export function addQuarantine(cwd: string, options: AddQuarantineOptions): QuarantineEntry {
  const test = options.test.trim();
  const owner = options.owner.trim();
  const reason = options.reason.trim();
  if (!test || !owner || !reason) {
    throw new PilotError("Нужны --test, --owner и --reason", { exitCode: 2 });
  }
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 365) {
    throw new PilotError("--days должен быть целым от 1 до 365", { exitCode: 2 });
  }

  const store = readQuarantine(cwd);
  if (store.entries.some((entry) => entry.test === test)) {
    throw new PilotError(`Тест уже на карантине: ${test}`, {
      hint: "Сначала снимите его: oc-pilot quarantine remove --test <name>.",
      exitCode: 2,
    });
  }

  const now = options.now ?? new Date();
  const entry: QuarantineEntry = {
    test,
    owner,
    reason,
    addedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + options.days * DAY_MS).toISOString(),
    issue: options.issue?.trim() || undefined,
  };
  writeQuarantine(cwd, { version: STORE_VERSION, entries: [...store.entries, entry] });
  return entry;
}

function daysLeft(entry: QuarantineEntry, now: Date): number {
  return Math.ceil((new Date(entry.expiresAt).getTime() - now.getTime()) / DAY_MS);
}

export function listQuarantine(cwd: string, now: Date = new Date()): QuarantineList {
  const entries = [...readQuarantine(cwd).entries].sort(
    (left, right) => new Date(left.expiresAt).getTime() - new Date(right.expiresAt).getTime(),
  );
  const active = entries.filter((entry) => new Date(entry.expiresAt).getTime() > now.getTime());
  const expired = entries.filter((entry) => new Date(entry.expiresAt).getTime() <= now.getTime());
  const lines = [`Quarantine: ${String(entries.length)} тестов, active ${String(active.length)}, expired ${String(expired.length)}.`];
  if (entries.length === 0) lines.push("Карантин пуст.");
  for (const entry of entries) {
    const left = daysLeft(entry, now);
    const mark = left <= 0 ? "[EXPIRED]" : "[ACTIVE]";
    lines.push(
      `  ${mark} ${entry.test} — owner ${entry.owner}, ${left > 0 ? `${String(left)}d left` : `${String(-left)}d overdue`}, ${entry.reason}`,
    );
    if (entry.issue) lines.push(`    ${entry.issue}`);
  }
  return { entries, active, expired, content: `${lines.join("\n")}\n` };
}

export function checkQuarantine(cwd: string, now: Date = new Date()): QuarantineCheck {
  const list = listQuarantine(cwd, now);
  if (list.expired.length > 0) {
    const summary = `[QUARANTINE EXPIRED]: ${String(list.expired.length)} тестов просрочены: ${list.expired
      .slice(0, 5)
      .map((entry) => entry.test)
      .join(", ")}.`;
    return {
      status: "expired",
      expired: list.expired,
      summary,
      content: `${list.content}\n${summary}\n`,
    };
  }
  if (list.entries.length === 0) {
    const summary = "[QUARANTINE EMPTY]: карантин пуст.";
    return { status: "empty", expired: [], summary, content: `${summary}\n` };
  }
  const next = list.active[0];
  const summary = `[QUARANTINE ACTIVE]: ${String(list.active.length)} тестов на карантине; ближайший истекает ${next?.expiresAt ?? "unknown"}.`;
  return { status: "clean", expired: [], summary, content: `${list.content}\n${summary}\n` };
}

export function removeQuarantine(cwd: string, test: string): { removed: boolean; remaining: number } {
  const store = readQuarantine(cwd);
  const next = store.entries.filter((entry) => entry.test !== test);
  if (next.length === store.entries.length) return { removed: false, remaining: next.length };
  writeQuarantine(cwd, { version: STORE_VERSION, entries: next });
  return { removed: true, remaining: next.length };
}

export function clearQuarantine(cwd: string): { removed: number } {
  const store = readQuarantine(cwd);
  rmSync(quarantinePath(cwd), { force: true });
  return { removed: store.entries.length };
}
