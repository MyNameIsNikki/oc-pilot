import { flightCheckpoints } from "./worktrees.js";
import type {
  FlightAuditResult,
  FlightCheckpoint,
  FlightDeleteResult,
  FlightEvent,
  FlightExecResult,
  FlightListEntry,
  FlightPruneResult,
  FlightSession,
  FlightShow,
  FlightStatus,
  FlightVerifyResult,
} from "./types.js";

export function renderFlightStatus(status: FlightStatus): string {
  if (!status.active || !status.session) {
    if (status.last) {
      return [
        "Полёт не запущен. Начните: oc-pilot flight start --name \"...\".",
        `Последний: ${status.last.id} (${status.last.name}), завершён: событий ${status.last.events}, чекпоинтов ${status.last.checkpoints}, заметок ${status.last.notes}`,
      ].join("\n");
    }
    return "Полёт не запущен. Начните: oc-pilot flight start --name \"...\".";
  }
  const { meta } = status.session;
  return [
    `Полёт ${meta.id} (${meta.name})`,
    `Начат: ${meta.startedAt}`,
    `Коммит: ${meta.baseCommit ?? "нет HEAD"}`,
    `Событий: ${status.session.events.length}; чекпоинтов: ${status.checkpoints ?? 0}; команд: ${status.commands ?? 0}; заметок: ${status.notes ?? 0}`,
    `Последнее событие: ${status.lastEvent?.kind ?? "нет"}`,
  ].join("\n");
}

export function renderFlightList(flights: FlightListEntry[]): string {
  if (flights.length === 0) return "Полётов пока нет.";
  return flights
    .map(
      (flight) =>
        `${flight.id}  ${flight.ended ? "завершён" : "активен"}  ${flight.name}  событий ${flight.events}, чекпоинтов ${flight.checkpoints}, заметок ${flight.notes}`,
    )
    .join("\n");
}

export function renderFlightPrune(result: FlightPruneResult): string {
  const shown = result.removed.slice(0, 5).join(", ");
  const suffix = result.removed.length > 5 ? ` и ещё ${result.removed.length - 5}` : "";
  const list = result.removed.length > 0 ? `: ${shown}${suffix}` : "";
  return `[FLIGHT PRUNE] ${result.dryRun ? "будет удалено" : "удалено"} ${result.removed.length}${list}; осталось ${result.kept}${result.active ? `, активный ${result.active}` : ""}.`;
}

export function renderFlightDelete(result: FlightDeleteResult): string {
  const verb = result.dryRun ? "будет удалён" : "удалён";
  return `[FLIGHT DELETE] ${verb} ${result.id} (${result.name}): событий ${result.events}, чекпоинтов ${result.checkpoints}.`;
}

export function renderFlightAudit(result: FlightAuditResult): string {
  if (result.total === 0) return "[FLIGHT AUDIT] полётов нет.";
  const lines = [
    `[FLIGHT AUDIT] всего ${result.total}: целых ${result.valid}, повреждённых ${result.tampered}.`,
  ];
  for (const flight of result.flights) {
    const status = flight.valid ? "ok" : "TAMPERED";
    lines.push(`  ${status} ${flight.id} ${flight.name} (${flight.events} событий)`);
    for (const error of flight.errors) lines.push(`    ${error}`);
  }
  return lines.join("\n");
}

export function renderFlightVerify(result: FlightVerifyResult): string {
  if (result.valid) return `[FLIGHT VALID] ${result.events} событий, цепочка цела.`;
  return [`[FLIGHT TAMPERED] ${result.errors.length} ошибок.`, ...result.errors.map((error) => `  ${error}`)].join("\n");
}

export function renderFlightStart(session: FlightSession): string {
  return `Полёт ${session.meta.id} начат (${session.meta.name}).`;
}

export function renderFlightCheckpoint(checkpoint: FlightCheckpoint): string {
  return `Чекпоинт ${checkpoint.label}: ${checkpoint.commit.slice(0, 12)} (tree ${checkpoint.tree.slice(0, 12)}).`;
}

export function renderFlightExec(result: FlightExecResult): string {
  const status = result.timedOut ? "таймаут" : `код ${result.exitCode ?? "?"}`;
  return `Команда ${result.command.join(" ")}: ${status}, ${result.durationMs} мс.`;
}

export function renderFlightEnd(summary: Record<string, unknown>): string {
  return `Полёт завершён: чекпоинтов ${String(summary.checkpoints ?? 0)}, команд ${String(summary.commands ?? 0)}, ${String(summary.durationMs ?? 0)} мс.`;
}

export function eventSummary(event: FlightEvent): string {
  if (event.kind === "file.checkpoint") {
    return `чекпоинт ${String(event.payload.label ?? "")} (${String(event.payload.commit ?? "").slice(0, 8)})`;
  }
  if (event.kind === "note") {
    return `Заметка: ${String(event.payload.text ?? "")}`;
  }
  if (event.kind === "command.start" || event.kind === "command.end") {
    const command = Array.isArray(event.payload.command) ? event.payload.command.join(" ") : "";
    return `${command}${event.kind === "command.end" ? ` → ${String(event.payload.exitCode ?? "?")}` : ""}`;
  }
  return String(event.payload.name ?? event.kind);
}

export function renderFlightSummary(show: FlightShow): string {
  const checkpoints = flightCheckpoints(show);
  const commands: Array<{ command: string; exitCode?: number; durationMs?: number }> = [];
  for (const event of show.events) {
    if (event.kind !== "command.end") continue;
    const payload = event.payload as Record<string, unknown>;
    const parts = Array.isArray(payload.command)
      ? payload.command.filter((part): part is string => typeof part === "string")
      : [];
    if (parts.length === 0) continue;
    commands.push({
      command: parts.join(" "),
      exitCode: typeof payload.exitCode === "number" ? payload.exitCode : undefined,
      durationMs: typeof payload.durationMs === "number" ? payload.durationMs : undefined,
    });
  }
  const startedAt = Date.parse(show.meta.startedAt);
  const lastTs = show.events.at(-1)?.ts;
  const durationMs = lastTs ? Math.max(0, Date.parse(lastTs) - startedAt) : 0;
  const failed = commands.filter(
    (command) => command.exitCode !== undefined && command.exitCode !== 0,
  );
  const lines = [
    `# Полёт: ${show.meta.name}`,
    "",
    `- ID: \`${show.meta.id}\``,
    `- Начат: ${show.meta.startedAt}`,
    `- База: \`${show.meta.baseCommit ?? "HEAD"}\``,
    `- Длительность: ${durationMs} мс`,
    `- События: ${show.events.length}`,
    `- Чекпоинты: ${checkpoints.length}`,
    `- Команды: ${commands.length} (ошибок: ${failed.length})`,
    `- Цепочка: ${show.verification.valid ? "целая" : "повреждена"}`,
    "",
    "## Чекпоинты",
    "",
  ];
  if (checkpoints.length === 0) {
    lines.push("_нет_");
  } else {
    lines.push("| Метка | Коммит |", "| --- | --- |");
    for (const checkpoint of checkpoints) {
      lines.push(`| ${checkpoint.label} | \`${checkpoint.commit.slice(0, 12)}\` |`);
    }
  }
  lines.push("", "## Команды", "");
  if (commands.length === 0) {
    lines.push("_нет_");
  } else {
    lines.push("| Команда | Код | Длительность |", "| --- | --- | --- |");
    for (const command of commands) {
      const code = command.exitCode === undefined ? "?" : String(command.exitCode);
      lines.push(
        `| \`${command.command.replaceAll("|", "\\|")}\` | ${code} | ${command.durationMs ?? 0} мс |`,
      );
    }
  }
  const notes = show.events
    .filter((event) => event.kind === "note")
    .map((event) => String((event.payload as Record<string, unknown>).text ?? ""))
    .filter((note) => note.length > 0);
  if (notes.length > 0) {
    lines.push("", "## Заметки", "", ...notes.map((note) => `- ${note}`));
  }
  if (!show.verification.valid) {
    lines.push("", "## Повреждения", "", ...show.verification.errors.map((error) => `- ${error}`));
  }
  return lines.join("\n");
}

export function renderFlightShow(show: FlightShow): string {
  const lines = [
    `Полёт ${show.meta.id} (${show.meta.name})`,
    `Начат: ${show.meta.startedAt}`,
    `Коммит: ${show.meta.baseCommit ?? "нет HEAD"}`,
    `Проверка: ${show.verification.valid ? "цепочка цела" : "цепочка повреждена"}`,
    `Событий: ${show.events.length}`,
    "",
    ...show.events.map((event) => `${String(event.seq).padStart(3, " ")}  ${event.kind}  ${eventSummary(event)}`),
  ];
  if (!show.verification.valid) lines.push("", ...show.verification.errors.map((error) => `! ${error}`));
  return lines.join("\n");
}
