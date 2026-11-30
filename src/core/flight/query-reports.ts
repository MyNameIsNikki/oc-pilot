import type { FlightGrepResult, FlightStats } from "./types.js";

export function renderFlightGrep(result: FlightGrepResult): string {
  if (result.total === 0) {
    return `[FLIGHT GREP] по запросу «${result.query}» ничего не найдено.`;
  }
  const lines = [`[FLIGHT GREP] ${result.total} совпадений по запросу «${result.query}».`];
  for (const match of result.matches) {
    const flat = match.text.replace(/\s+/g, " ").trim();
    const short = flat.length > 120 ? `${flat.slice(0, 117)}...` : flat;
    lines.push(`  ${match.id} #${match.seq} ${match.kind}: ${short}`);
  }
  if (result.total > result.matches.length) {
    lines.push(`  показано ${result.matches.length}; увеличьте --limit, чтобы увидеть больше.`);
  }
  return lines.join("\n");
}

export function renderFlightStats(stats: FlightStats): string {
  if (stats.total === 0) return "[FLIGHT STATS] полётов нет.";
  const lines = [
    `[FLIGHT STATS] всего ${stats.total}: завершено ${stats.ended}, активно ${stats.active}.`,
    `События: ${stats.events}, команды: ${stats.commands}, заметки: ${stats.notes}, чекпоинты: ${stats.checkpoints}, ошибки команд: ${stats.failedCommands}.`,
    `Длительность: ${stats.durationMs} мс, средняя: ${stats.averageDurationMs} мс.`,
  ];
  if (stats.last) {
    lines.push(
      `Последний: ${stats.last.id} (${stats.last.name})${stats.last.ended ? "" : ", активен"}.`,
    );
  }
  if (stats.topCommands.length > 0) {
    lines.push("Частые команды:");
    for (const command of stats.topCommands) {
      lines.push(`  ${command.command} — ${command.runs}, ошибок ${command.failures}`);
    }
  }
  return lines.join("\n");
}
