import { getCliLocale } from "../core/i18n.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, commonHelp, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean } from "../core/parse.js";
import { renderPreflight } from "../core/preflight.js";
import { preflightSarif } from "../core/preflight-sarif.js";
import { SCHEMA_VERSION } from "../core/schema.js";
import { PREFLIGHT_HELP, PREFLIGHT_OPTION_SPEC, preflightHelp, runOfflinePreflight } from "./preflight-common.js";

const OPTIONS: OptionSpec = withCommon({ ...PREFLIGHT_OPTION_SPEC });

const HELP = `Использование:
  oc-pilot preflight [пути] [опции]

Офлайн-проверка изменения перед коммитом: секреты, SAST, авторизация
маршрутов, здоровье зависимостей, ослабление тестов, дельта Slop Index
и срабатывание honeypot.
Модель не вызывается, сеть не используется. Один вердикт и один код
возврата для CI.

Опции:
${PREFLIGHT_HELP}      --format sarif        офлайн-находки в SARIF 2.1.0 для GitHub Code Scanning
${COMMON_HELP}

Примеры:
  oc-pilot preflight
  oc-pilot preflight --base main --max-delta 0
  oc-pilot preflight --staged --json
  oc-pilot preflight --staged --update-baseline
  oc-pilot preflight --no-slop --fail-on-issue medium`;

function helpText(): string {
  if (getCliLocale() !== "en") return HELP;
  return `Usage:
  oc-pilot preflight [paths] [options]

Offline check of a change before commit: secrets, SAST, route authorization,
dependency health, test weakening, Slop Index delta and honeypot triggers.
No model calls and no network. One verdict and one exit code for CI.

Options:
${preflightHelp()}      --format sarif        offline findings in SARIF 2.1.0 for GitHub Code Scanning
${commonHelp()}

Examples:
  oc-pilot preflight
  oc-pilot preflight --base main --max-delta 0
  oc-pilot preflight --staged --json
  oc-pilot preflight --staged --update-baseline
  oc-pilot preflight --no-slop --fail-on-issue medium`;
}

export async function runPreflight(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(helpText());
    return 0;
  }

  const ctx = resolveContext(values);
  const { input, report, invariants } = await runOfflinePreflight(ctx, values, positionals);

  const payload = { schemaVersion: SCHEMA_VERSION, ...report, ...(invariants ? { invariants } : {}) };
  const text = ctx.flags.format === "sarif"
    ? preflightSarif(input, report)
    : ctx.flags.json
      ? `${JSON.stringify(payload, null, 2)}\n`
      : `${renderPreflight(report)}${invariants ? `\n${invariants.content}` : ""}`;
  const wrote = writeOutput(text, ctx.flags.output);
  if (wrote) log.success(getCliLocale() === "en" ? `Report saved: ${wrote}` : `Отчёт сохранён: ${wrote}`);

  if (report.status === "fail") return 1;
  if (invariants?.exitCode === 3) return 3;
  return 0;
}
