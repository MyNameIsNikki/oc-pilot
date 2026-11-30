import { PilotError } from "../errors.js";
import { flightShowFromBundle, loadFlightBundle } from "./bundles.js";
import { activeFlight, listFlights, showFlight } from "./sessions.js";
import type {
  FlightAuditEntry,
  FlightAuditResult,
  FlightCommandStat,
  FlightEvent,
  FlightEventKind,
  FlightGrepMatch,
  FlightGrepResult,
  FlightShow,
  FlightStats,
  FlightStatus,
} from "./types.js";

export function flightStats(cwd: string): FlightStats {
  const flights = listFlights(cwd);
  const commands = new Map<string, FlightCommandStat>();
  let events = 0;
  let commandCount = 0;
  let notes = 0;
  let checkpoints = 0;
  let failedCommands = 0;
  let durationMs = 0;
  for (const entry of flights) {
    const show = showFlight(cwd, entry.id);
    events += show.events.length;
    checkpoints += entry.checkpoints;
    const startedAt = Date.parse(show.meta.startedAt);
    const endedAt = Date.parse(show.events.at(-1)?.ts ?? show.meta.startedAt);
    durationMs += Math.max(0, endedAt - startedAt);
    for (const event of show.events) {
      if (event.kind === "command.start") commandCount += 1;
      if (event.kind === "note") notes += 1;
      if (event.kind !== "command.end") continue;
      const payload = event.payload as Record<string, unknown>;
      const command = Array.isArray(payload.command)
        ? payload.command.filter((part): part is string => typeof part === "string")
        : [];
      if (command.length === 0) continue;
      const key = JSON.stringify(command);
      const current = commands.get(key) ?? { command: command.join(" "), runs: 0, failures: 0 };
      current.runs += 1;
      if (
        payload.timedOut === true ||
        (typeof payload.exitCode === "number" && payload.exitCode !== 0)
      ) {
        current.failures += 1;
        failedCommands += 1;
      }
      commands.set(key, current);
    }
  }
  const topCommands = [...commands.values()]
    .sort((left, right) => right.runs - left.runs || left.command.localeCompare(right.command))
    .slice(0, 5);
  return {
    total: flights.length,
    active: flights.filter((flight) => !flight.ended).length,
    ended: flights.filter((flight) => flight.ended).length,
    events,
    commands: commandCount,
    notes,
    checkpoints,
    failedCommands,
    durationMs,
    averageDurationMs: flights.length === 0 ? 0 : Math.round(durationMs / flights.length),
    last: flights[0]
      ? {
          id: flights[0].id,
          name: flights[0].name,
          startedAt: flights[0].startedAt,
          ended: flights[0].ended,
        }
      : undefined,
    topCommands,
  };
}

export function flightStatus(cwd: string): FlightStatus {
  const session = activeFlight(cwd);
  if (!session) {
    const last = listFlights(cwd)[0];
    return last ? { active: false, last } : { active: false };
  }
  const checkpoints = session.events.filter((event) => event.kind === "file.checkpoint").length;
  const commands = session.events.filter((event) => event.kind === "command.start").length;
  const notes = session.events.filter((event) => event.kind === "note").length;
  return {
    active: true,
    session,
    checkpoints,
    commands,
    notes,
    lastEvent: session.events.at(-1),
  };
}

export function auditFlights(cwd: string): FlightAuditResult {
  const flights: FlightAuditEntry[] = [];
  for (const entry of listFlights(cwd)) {
    const show = showFlight(cwd, entry.id);
    flights.push({
      id: show.meta.id,
      name: show.meta.name,
      valid: show.verification.valid,
      events: show.verification.events,
      errors: show.verification.errors,
    });
  }
  const tampered = flights.filter((flight) => !flight.valid).length;
  return {
    total: flights.length,
    valid: flights.length - tampered,
    tampered,
    flights,
  };
}

function grepEventText(event: FlightEvent): string {
  if (event.kind === "note") return String(event.payload.text ?? "");
  if (event.kind === "file.checkpoint") return String(event.payload.label ?? "");
  if (event.kind === "session.start") return String(event.payload.name ?? "");
  if (event.kind === "command.start" || event.kind === "command.end") {
    const parts: string[] = [];
    if (Array.isArray(event.payload.command)) {
      parts.push(
        event.payload.command
          .filter((part): part is string => typeof part === "string")
          .join(" "),
      );
    }
    if (event.kind === "command.end") {
      if (typeof event.payload.stdoutTail === "string") parts.push(event.payload.stdoutTail);
      if (typeof event.payload.stderrTail === "string") parts.push(event.payload.stderrTail);
    }
    return parts.join("\n");
  }
  return "";
}

function grepShows(
  shows: FlightShow[],
  query: string,
  limit: number,
  kind?: string,
): FlightGrepResult {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    throw new PilotError("Пустой поисковый запрос.", {
      hint: "Передайте текст: oc-pilot flight grep \"...\".",
      exitCode: 2,
    });
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new PilotError(`Некорректный --limit: ${String(limit)}`, {
      hint: "Укажите положительное целое число.",
      exitCode: 2,
    });
  }
  const kindFilter = kind?.trim();
  if (kindFilter && !FLIGHT_EVENT_KINDS.includes(kindFilter as FlightEventKind)) {
    throw new PilotError(`Неизвестный тип события: ${kindFilter}`, {
      hint: `Доступно: ${FLIGHT_EVENT_KINDS.join(", ")}.`,
      exitCode: 2,
    });
  }
  const matches: FlightGrepMatch[] = [];
  let total = 0;
  for (const show of shows) {
    for (const event of show.events) {
      if (kindFilter && event.kind !== kindFilter) continue;
      const text = grepEventText(event);
      if (!text.toLowerCase().includes(needle)) continue;
      total += 1;
      if (matches.length >= limit) continue;
      matches.push({
        id: show.meta.id,
        name: show.meta.name,
        seq: event.seq,
        kind: event.kind,
        ts: event.ts,
        text,
      });
    }
  }
  return { query, matches, total };
}

export function grepFlights(
  cwd: string,
  query: string,
  id?: string,
  limit = 50,
  kind?: string,
): FlightGrepResult {
  const shows = id
    ? [showFlight(cwd, id)]
    : listFlights(cwd).map((flight) => showFlight(cwd, flight.id));
  return grepShows(shows, query, limit, kind);
}

export function grepFlightBundle(
  file: string,
  query: string,
  limit = 50,
  kind?: string,
): FlightGrepResult {
  return grepShows([flightShowFromBundle(loadFlightBundle(file))], query, limit, kind);
}

export const FLIGHT_EVENT_KINDS: FlightEventKind[] = [
  "session.start",
  "command.start",
  "command.end",
  "file.checkpoint",
  "gate.result",
  "approval",
  "note",
  "session.end",
];

export function filterFlightEvents(
  events: FlightEvent[],
  kind?: string,
  last?: number,
): FlightEvent[] {
  let filtered = events;
  if (kind !== undefined) {
    const trimmed = kind.trim();
    if (!FLIGHT_EVENT_KINDS.includes(trimmed as FlightEventKind)) {
      throw new PilotError(`Неизвестный тип события: ${trimmed}`, {
        hint: `Доступно: ${FLIGHT_EVENT_KINDS.join(", ")}.`,
        exitCode: 2,
      });
    }
    filtered = filtered.filter((event) => event.kind === trimmed);
  }
  if (last !== undefined) {
    if (!Number.isInteger(last) || last < 1) {
      throw new PilotError(`Некорректный --last: ${String(last)}`, {
        hint: "Укажите положительное целое число.",
        exitCode: 2,
      });
    }
    filtered = filtered.slice(-last);
  }
  return filtered;
}
