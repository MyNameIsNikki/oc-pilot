import { PilotError } from "../core/errors.js";
import { fixInjection, parseInjectionSeverity, renderInjection, scanInjection, severityAtLeast } from "../core/injection.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString, type ArgsValues } from "../core/parse.js";

const OPTIONS: OptionSpec = withCommon({
  fix: { type: "boolean" },
  "fail-on": { type: "string" },
  include: { type: "string", multiple: true },
  exclude: { type: "string", multiple: true },
  "max-files": { type: "string" },
});

const HELP = `Использование:
  oc-pilot injection [опции]

Сканирует текст, который читает ИИ-агент: README, docs, комментарии,
HTML, JSON, YAML и исходники. Ищет скрытые инструкции, попытки
перехвата роли, exfiltration через markdown-картинки, невидимые
Unicode-символы, CSS-спрятанный текст и base64-полезную нагрузку.
Модель и сеть не используются.

Опции:
      --fail-on <high|medium|low>  порог exit 1 (по умолчанию high)
      --fix                        удалить выбранные невидимые Unicode-символы (требует --include)
      --include <glob>             сканировать только совпавшие пути; можно повторять или перечислять через запятую
      --exclude <glob>             исключить пути; можно повторять или перечислять через запятую
      --max-files <n>              лимит файлов (по умолчанию 3000)
${COMMON_HELP}

Примеры:
  oc-pilot injection
  oc-pilot injection --fail-on medium
  oc-pilot injection --fix --include "docs/**"`;

function parseMaxFiles(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) {
    throw new PilotError(`Некорректный лимит файлов: ${raw}`, { hint: "Используйте положительное число.", exitCode: 2 });
  }
  return Math.floor(value);
}

function parsePathPatterns(values: ArgsValues, key: "include" | "exclude"): string[] | undefined {
  const raw = values[key];
  if (raw === undefined) return undefined;
  const valuesList = Array.isArray(raw) ? raw : [raw];
  const patterns = valuesList.flatMap((value) => {
    if (typeof value !== "string") throw new PilotError(`Опция --${key} ожидает значение`, { exitCode: 2 });
    return value.split(",").map((pattern) => pattern.trim()).filter(Boolean);
  });
  if (patterns.length === 0) {
    throw new PilotError(`Не заданы шаблоны для --${key}`, { hint: "Укажите один или несколько путей/glob.", exitCode: 2 });
  }
  return [...new Set(patterns)];
}

export async function runInjection(argv: string[]): Promise<number> {
  const { values } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const options = {
    include: parsePathPatterns(values, "include"),
    exclude: parsePathPatterns(values, "exclude"),
    maxFiles: parseMaxFiles(asString(values, "max-files")),
  };
  const threshold = parseInjectionSeverity(asString(values, "fail-on"));
  let fixResult: ReturnType<typeof fixInjection> | undefined;

  if (asBoolean(values, "fix")) {
    const fixed = fixInjection(ctx.cwd, options);
    if (fixed.files === 0) {
      log.warn("Включению --fix не соответствует ни один текстовый файл — нечего очищать.");
    }
    log.success(`Очищено файлов: ${String(fixed.files)}, удалено символов: ${String(fixed.removed)}.`);
    if (fixed.skipped > 0) log.info(`Пропущено файлов: ${String(fixed.skipped)} (слишком большие или неподдерживаемые).`);
    for (const file of fixed.changedFiles) log.info(`Изменён файл: ${file}`);
    fixResult = fixed;
  }

  const report = scanInjection(ctx.cwd, options);
  const payload = fixResult ? { ...report, fix: fixResult } : report;
  if (ctx.flags.json) {
    const wrote = writeOutput(JSON.stringify(payload, null, 2), ctx.flags.output);
    if (wrote) log.success(`Отчёт сохранён: ${wrote}`);
  } else {
    const wrote = writeOutput(renderInjection(report), ctx.flags.output);
    if (wrote) log.success(`Отчёт сохранён: ${wrote}`);
  }

  const failed = report.findings.some((finding) => severityAtLeast(finding.severity, threshold));
  if (failed) log.error(report.summary);
  return failed ? 1 : 0;
}
