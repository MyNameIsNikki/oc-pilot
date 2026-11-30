import { inspectHygiene } from "../core/hygiene.js";

const remedies = {
  secret: ["Удалите секрет из изменения и отзовите его, если он был раскрыт.", "security scan --strict"],
  test: ["Восстановите исходную проверку теста, затем проверьте diff.", "test guard --fail-on-weakening"],
  injection: ["Проверьте отмеченную строку и удалите посторонние инструкции.", "security injection"],
} as const;

export function runHygiene(cwd = process.cwd()): number {
  const report = inspectHygiene(cwd);
  const lines = [report.status === "scored" ? `AI Hygiene Score: ${report.score}/100` : "AI Hygiene Score: нет оценки"];
  if (report.scope) {
    lines.push(report.scope === "tracked"
      ? "Область: рабочее дерево относительно HEAD; без новых неотслеживаемых файлов."
      : "Область: только staged-изменения (до первого коммита).");
  }
  let next = "check preflight";
  if (report.status === "scored") {
    lines.push(`Файлов в diff: ${report.files}. Сигналов: ${report.issues.length}.`);
    for (const { file, line, severity, rule } of report.issues.slice(0, 3)) {
      const safePath = file.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
      lines.push(`  ${severity === "critical" ? "Критично" : "Внимание"}: ${safePath}:${line} — ${rule}`);
    }
    const top = report.issues[0];
    if (top) {
      const [instruction, command] = remedies[top.kind];
      lines.push(instruction);
      next = command;
    } else {
      lines.push("Быстрые проверки не выявили проблем; это не полный аудит.");
    }
  } else if (report.status === "unavailable") {
    lines.push("Git-репозиторий не найден или Git недоступен.");
    next = "demo";
  } else if (report.status === "incomplete") {
    lines.push("Быстрая проверка не завершена: ошибка Git или превышен лимит времени/размера.");
  } else {
    lines.push("В выбранной области нет изменений для оценки.");
  }
  if (report.scope === "staged" && next !== "security injection") next += " --staged";
  process.stdout.write(`${lines.join("\n")}\nСледующий шаг: npx oc-pilot ${next}\n`);
  return 0;
}
