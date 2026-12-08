import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { PilotError } from "../errors.js";
import { getRepoRoot, runGit } from "../git.js";
import { appendFlightEvent, readFlightEvents, verifyFlightEvents } from "./events.js";
import type { FlightDeleteResult, FlightEvent, FlightListEntry, FlightMeta, FlightPruneOptions, FlightPruneResult, FlightSession, FlightShow } from "./types.js";

function isAbsoluteLike(value: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(value);
}

export function flightsRoot(cwd: string): string {
  const repoRoot = getRepoRoot(cwd);
  const result = runGit(["rev-parse", "--git-dir"], repoRoot);
  if (result.status !== 0) {
    throw new PilotError("Не удалось найти git-каталог для полёта.", {
      hint: "Запустите команду внутри git-репозитория.",
    });
  }
  const value = result.stdout.trim();
  const gitDir = isAbsoluteLike(value) || isAbsolute(value) ? value : resolve(repoRoot, value);
  return join(gitDir, "oc-pilot", "flights");
}

export function newFlightId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  return `${stamp}-${randomBytes(3).toString("hex")}`;
}

function sessionDir(root: string, id: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(id) || id === "." || id === "..") {
    throw new PilotError(`Некорректный идентификатор полёта: ${id}`, {
      hint: "Используйте идентификатор из oc-pilot flight list.",
      exitCode: 2,
    });
  }
  return join(root, id);
}

function metaPath(dir: string): string {
  return join(dir, "meta.json");
}

function currentPath(root: string): string {
  return join(root, "current");
}

function readMeta(dir: string): FlightMeta {
  const text = readFileSync(metaPath(dir), "utf8");
  return JSON.parse(text) as FlightMeta;
}

function writeMeta(dir: string, meta: FlightMeta): void {
  writeFileSync(metaPath(dir), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
}

export function startFlight(cwd: string, name: string): FlightSession {
  const root = flightsRoot(cwd);
  mkdirSync(root, { recursive: true });
  const current = currentPath(root);
  if (existsSync(current)) {
    const existingId = readFileSync(current, "utf8").trim();
    if (existingId && existsSync(sessionDir(root, existingId))) {
      throw new PilotError(`Уже идёт полёт ${existingId}.`, {
        hint: "Завершите его: oc-pilot flight end.",
      });
    }
    rmSync(current, { force: true });
  }
  const repoRoot = getRepoRoot(cwd);
  const id = newFlightId();
  const dir = sessionDir(root, id);
  mkdirSync(dir, { recursive: true });
  const head = runGit(["rev-parse", "--verify", "HEAD"], repoRoot);
  const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"], repoRoot);
  const meta: FlightMeta = {
    id,
    name,
    startedAt: new Date().toISOString(),
    cwd: repoRoot,
    baseCommit: head.status === 0 ? head.stdout.trim() : null,
    branch: branch.status === 0 ? branch.stdout.trim() : null,
  };
  writeMeta(dir, meta);
  appendFlightEvent(dir, "session.start", {
    name,
    cwd: meta.cwd,
    baseCommit: meta.baseCommit,
    branch: meta.branch,
  });
  writeFileSync(current, `${id}\n`, "utf8");
  return { dir, meta, events: readFlightEvents(dir) };
}

export function activeFlight(cwd: string): FlightSession | undefined {
  const root = flightsRoot(cwd);
  const current = currentPath(root);
  if (!existsSync(current)) return undefined;
  const id = readFileSync(current, "utf8").trim();
  if (!id) return undefined;
  const dir = sessionDir(root, id);
  if (!existsSync(metaPath(dir))) return undefined;
  const meta = readMeta(dir);
  return { dir, meta, events: readFlightEvents(dir) };
}

export function requireActiveFlight(cwd: string): FlightSession {
  const session = activeFlight(cwd);
  if (!session) {
    throw new PilotError("Полёт не запущен.", {
      hint: "Начните: oc-pilot flight start --name \"...\".",
      exitCode: 2,
    });
  }
  return session;
}

export interface FlightNoteResult {
  id: string;
  seq: number;
  note: string;
}

function requireValidFlightChain(session: FlightSession, action: string): void {
  const verification = verifyFlightEvents(session.events);
  if (verification.valid) return;
  throw new PilotError(`Журнал полёта ${session.meta.id} повреждён; действие «${action}» отменено.`, {
    hint: `Исправьте или сохраните повреждённый журнал отдельно, затем повторите ${action}. Ошибки проверки: ${verification.errors.slice(0, 3).join(" ")}`,
    exitCode: 2,
  });
}

export function addFlightNote(cwd: string, text: string): FlightNoteResult {
  const note = text.trim();
  if (note.length === 0) {
    throw new PilotError("Пустая заметка.", {
      hint: "Передайте текст: oc-pilot flight note \"...\".",
      exitCode: 2,
    });
  }
  const session = requireActiveFlight(cwd);
  requireValidFlightChain(session, "добавление заметки");
  const event = appendFlightEvent(session.dir, "note", { text: note });
  return { id: session.meta.id, seq: event.seq, note };
}

export function endFlight(cwd: string): { meta: FlightMeta; events: FlightEvent[]; summary: Record<string, unknown> } {
  const session = requireActiveFlight(cwd);
  requireValidFlightChain(session, "завершение полёта");
  const checkpoints = session.events.filter((event) => event.kind === "file.checkpoint").length;
  const commands = session.events.filter((event) => event.kind === "command.start").length;
  const summary = {
    checkpoints,
    commands,
    durationMs: Date.now() - Date.parse(session.meta.startedAt),
  };
  appendFlightEvent(session.dir, "session.end", summary);
  rmSync(currentPath(flightsRoot(cwd)), { force: true });
  const events = readFlightEvents(session.dir);
  return { meta: session.meta, events, summary };
}

export function listFlights(cwd: string): FlightListEntry[] {
  const root = flightsRoot(cwd);
  if (!existsSync(root)) return [];
  const entries: FlightListEntry[] = [];
  for (const name of readdirSync(root)) {
    const dir = sessionDir(root, name);
    if (!existsSync(metaPath(dir))) continue;
    const meta = readMeta(dir);
    const events = readFlightEvents(dir);
    entries.push({
      ...meta,
      events: events.length,
      checkpoints: events.filter((event) => event.kind === "file.checkpoint").length,
      notes: events.filter((event) => event.kind === "note").length,
      ended: events.some((event) => event.kind === "session.end"),
    });
  }
  return entries.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function resolveFlightId(cwd: string, id?: string): string {
  if (id && id.trim().length > 0) return id.trim();
  const active = activeFlight(cwd);
  if (active) return active.meta.id;
  const latest = listFlights(cwd)[0];
  if (latest) return latest.id;
  throw new PilotError("Полёт не запущен.", {
    hint: "Запустите oc-pilot flight start или укажите --id.",
    exitCode: 2,
  });
}

export function showFlight(cwd: string, id?: string): FlightShow {
  const root = flightsRoot(cwd);
  const resolved = resolveFlightId(cwd, id);
  const dir = sessionDir(root, resolved);
  if (!existsSync(metaPath(dir))) {
    throw new PilotError(`Полёт ${resolved} не найден.`, {
      hint: "Посмотрите список: oc-pilot flight list.",
      exitCode: 2,
    });
  }
  const meta = readMeta(dir);
  const events = readFlightEvents(dir);
  return { meta, events, verification: verifyFlightEvents(events) };
}

export function pruneFlights(cwd: string, options: FlightPruneOptions = {}): FlightPruneResult {
  const keep = options.keep ?? 20;
  if (!Number.isInteger(keep) || keep < 0) {
    throw new PilotError(`Некорректный --keep: ${String(options.keep)}`, {
      hint: "Укажите неотрицательное целое число полётов, которые нужно оставить.",
    });
  }
  const days = options.olderThanDays;
  if (days !== undefined && (!Number.isFinite(days) || days < 0)) {
    throw new PilotError(`Некорректный --older-than: ${String(days)}`, {
      hint: "Укажите неотрицательное число дней.",
    });
  }
  const active = activeFlight(cwd)?.meta.id ?? null;
  const cutoff = days === undefined ? undefined : Date.now() - days * 86_400_000;
  const flights = listFlights(cwd);
  const ended = flights.filter((flight) => flight.ended && flight.id !== active);
  const remove = new Set<string>();
  ended.forEach((flight, index) => {
    if (index < keep) return;
    if (cutoff !== undefined && Date.parse(flight.startedAt) >= cutoff) return;
    remove.add(flight.id);
  });
  const removed: string[] = [];
  const root = flightsRoot(cwd);
  for (const id of remove) {
    removed.push(id);
    if (options.dryRun !== true) rmSync(sessionDir(root, id), { recursive: true, force: true });
  }
  return {
    removed,
    kept: flights.length - removed.length,
    active,
    dryRun: options.dryRun === true,
  };
}

export function deleteFlight(cwd: string, id: string, dryRun = false): FlightDeleteResult {
  const target = id.trim();
  if (!target) {
    throw new PilotError("Не указан идентификатор полёта.", {
      hint: "Используйте: oc-pilot flight delete <id>.",
      exitCode: 2,
    });
  }
  const show = showFlight(cwd, target);
  const active = activeFlight(cwd);
  if (active && active.meta.id === show.meta.id) {
    throw new PilotError("Нельзя удалить активный полёт.", {
      hint: "Сначала завершите его: oc-pilot flight end.",
    });
  }
  const entry = listFlights(cwd).find((flight) => flight.id === show.meta.id);
  const result: FlightDeleteResult = {
    id: show.meta.id,
    name: show.meta.name,
    events: show.events.length,
    checkpoints: entry?.checkpoints ?? 0,
    removed: false,
    dryRun,
  };
  if (dryRun) return result;
  rmSync(sessionDir(flightsRoot(cwd), show.meta.id), { recursive: true, force: true });
  return { ...result, removed: true };
}
