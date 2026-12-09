import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { PilotError } from "../errors.js";
import type { FlightEvent, FlightEventKind, FlightVerifyResult } from "./types.js";

const FLIGHT_EVENT_KINDS: ReadonlySet<string> = new Set([
  "session.start",
  "command.start",
  "command.end",
  "file.checkpoint",
  "gate.result",
  "approval",
  "note",
  "session.end",
]);

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

export function flightEventHash(event: Omit<FlightEvent, "hash">): string {
  return `sha256:${createHash("sha256").update(canonicalJson(event)).digest("hex")}`;
}

function eventsPath(dir: string): string {
  return join(dir, "events.jsonl");
}

const MAX_FLIGHT_EVENTS_BYTES = 64 * 1024 * 1024;

export function readFlightEvents(dir: string): FlightEvent[] {
  const file = eventsPath(dir);
  if (!existsSync(file)) return [];
  let fd: number | undefined;
  let text: string;
  try {
    const before = lstatSync(file);
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_FLIGHT_EVENTS_BYTES) throw new Error("invalid journal file");
    fd = openSync(file, "r");
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > MAX_FLIGHT_EVENTS_BYTES) {
      throw new Error("journal file changed while opening");
    }
    const bytes = Buffer.allocUnsafe(Math.min(opened.size + 1, MAX_FLIGHT_EVENTS_BYTES + 1));
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_FLIGHT_EVENTS_BYTES) throw new Error("journal exceeds size limit");
    text = bytes.subarray(0, length).toString("utf8");
  } catch {
    throw new PilotError("Не удалось безопасно прочитать журнал полёта.", {
      hint: `Файл ${file} повреждён, подменён ссылкой или превышает лимит 64 МиБ. Сохраните его отдельно для восстановления.`,
      exitCode: 2,
    });
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* Do not mask the load result. */ }
    }
  }
  const events: FlightEvent[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let event: FlightEvent;
    try {
      event = JSON.parse(line) as FlightEvent;
    } catch {
      throw new PilotError(`Повреждён журнал полёта: строка ${index + 1}.`, {
        hint: "Журнал нельзя прочитать; проверьте events.jsonl вручную.",
      });
    }
    events.push(event);
  }
  return events;
}

export function appendFlightEvent(
  dir: string,
  kind: FlightEventKind,
  payload: Record<string, unknown>,
): FlightEvent {
  const events = readFlightEvents(dir);
  if (events.length > 0) {
    const verification = verifyFlightEvents(events);
    if (!verification.valid) {
      throw new PilotError(`Журнал полёта повреждён; событие «${kind}» не добавлено.`, {
        hint: `Сначала разберите повреждение. Ошибки проверки: ${verification.errors.slice(0, 3).join(" ")}`,
        exitCode: 2,
      });
    }
  }
  const last = events.at(-1);
  const base = {
    seq: (last?.seq ?? 0) + 1,
    ts: new Date().toISOString(),
    kind,
    prev: last?.hash ?? "genesis",
    payload,
  };
  const event: FlightEvent = { ...base, hash: flightEventHash(base) };
  appendFileSync(eventsPath(dir), `${JSON.stringify(event)}\n`, "utf8");
  return event;
}

export function verifyFlightEvents(events: FlightEvent[]): FlightVerifyResult {
  const errors: string[] = [];
  let previous = "genesis";
  let sessionStarted = false;
  let sessionEnded = false;
  for (const [index, event] of events.entries()) {
    if (typeof event !== "object" || event === null || Array.isArray(event)) {
      errors.push(`Событие ${index + 1}: неверная структура.`);
      previous = "invalid";
      continue;
    }
    const eventRecord = event as unknown as Record<string, unknown>;
    const shapeValid = Number.isSafeInteger(eventRecord.seq) &&
      (eventRecord.seq as number) > 0 &&
      isCanonicalTimestamp(eventRecord.ts) &&
      typeof eventRecord.kind === "string" && FLIGHT_EVENT_KINDS.has(eventRecord.kind) &&
      typeof eventRecord.prev === "string" && /^(?:genesis|sha256:[0-9a-f]{64})$/.test(eventRecord.prev) &&
      typeof eventRecord.hash === "string" && /^sha256:[0-9a-f]{64}$/.test(eventRecord.hash) &&
      typeof eventRecord.payload === "object" && eventRecord.payload !== null && !Array.isArray(eventRecord.payload);
    if (!shapeValid) {
      errors.push(`Событие ${index + 1}: неверная структура.`);
      previous = "invalid";
      continue;
    }
    let hashMatches = false;
    try {
      const { hash, ...rest } = event;
      hashMatches = flightEventHash(rest) === hash;
    } catch {
      // Malformed runtime values should report tampering, not escape verification.
    }
    if (!hashMatches) {
      errors.push(`Событие ${index + 1}: хеш не совпадает.`);
      previous = "invalid";
      continue;
    }
    if (!sessionStarted && event.kind !== "session.start") {
      errors.push(`Событие ${index + 1}: журнал должен начинаться с session.start.`);
    } else if (sessionStarted && event.kind === "session.start") {
      errors.push(`Событие ${index + 1}: повторное session.start.`);
    }
    if (sessionEnded) {
      errors.push(`Событие ${index + 1}: событие после session.end.`);
    }
    if (event.kind === "session.end") sessionEnded = true;
    if (event.kind === "session.start") sessionStarted = true;
    if (event.seq !== index + 1) {
      errors.push(`Событие ${index + 1}: ожидался seq ${index + 1}, получен ${event.seq}.`);
    }
    if (event.prev !== previous) {
      errors.push(`Событие ${index + 1}: разорвана цепочка prev.`);
      previous = "invalid";
      continue;
    }
    previous = event.hash;
  }
  if (events.length === 0) errors.push("Журнал пуст.");
  return { valid: errors.length === 0, events: events.length, errors };
}
