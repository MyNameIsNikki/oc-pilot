import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PilotError } from "../errors.js";
import type { FlightEvent, FlightEventKind, FlightVerifyResult } from "./types.js";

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

export function readFlightEvents(dir: string): FlightEvent[] {
  const file = eventsPath(dir);
  if (!existsSync(file)) return [];
  const text = readFileSync(file, "utf8");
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
  for (const [index, event] of events.entries()) {
    if (typeof event !== "object" || event === null || Array.isArray(event)) {
      errors.push(`Событие ${index + 1}: неверная структура.`);
      previous = "invalid";
      continue;
    }
    if (event.seq !== index + 1) {
      errors.push(`Событие ${index + 1}: ожидался seq ${index + 1}, получен ${event.seq}.`);
    }
    if (event.prev !== previous) {
      errors.push(`Событие ${index + 1}: разорвана цепочка prev.`);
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
    }
    previous = typeof event.hash === "string" ? event.hash : "invalid";
  }
  if (events.length === 0) errors.push("Журнал пуст.");
  return { valid: errors.length === 0, events: events.length, errors };
}
