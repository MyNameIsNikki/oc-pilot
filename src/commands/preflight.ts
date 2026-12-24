import { loadDiff } from "../core/diff-source.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString } from "../core/parse.js";
import { buildPreflightReport, renderPreflight } from "../core/preflight.js";
import { collectPreflightInput } from "../core/preflight-run.js";
import { preflightSarif } from "../core/preflight-sarif.js";
import { parsePolicyPreset } from "../core/policy-preset.js";
import { SCHEMA_VERSION } from "../core/schema.js";
import {
  PREFLIGHT_HELP,
  PREFLIGHT_OPTION_SPEC,
  applyRatchetFromValues,
  collectPreflightOptions,
  maybeCheckInvariants,
} from "./preflight-common.js";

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

export async function runPreflight(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const presetRaw = asString(values, "preset");
  const preset = presetRaw === undefined ? undefined : parsePolicyPreset(presetRaw);
  const data = await loadDiff(values, ctx, positionals, { optionalGit: true });

  const gathered = collectPreflightInput(ctx.cwd, data, collectPreflightOptions(ctx, values, preset));
  const input = applyRatchetFromValues(ctx, values, gathered);
  const report = buildPreflightReport(input);
  const invariants = await maybeCheckInvariants(values, ctx, data);

  const payload = { schemaVersion: SCHEMA_VERSION, ...report, ...(invariants ? { invariants } : {}) };
  const text = ctx.flags.format === "sarif"
    ? preflightSarif(input, report)
    : ctx.flags.json
      ? `${JSON.stringify(payload, null, 2)}\n`
      : `${renderPreflight(report)}${invariants ? `\n${invariants.content}` : ""}`;
  const wrote = writeOutput(text, ctx.flags.output);
  if (wrote) log.success(`Отчёт сохранён: ${wrote}`);

  if (report.status === "fail") return 1;
  if (invariants?.exitCode === 3) return 3;
  return 0;
}
