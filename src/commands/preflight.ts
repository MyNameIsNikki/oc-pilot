import type { DepSeverity } from "../core/deps-health.js";
import { describeDiffSource, loadDiff } from "../core/diff-source.js";
import { PilotError } from "../core/errors.js";
import { checkInvariants } from "../core/invariants.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString, type ArgsValues } from "../core/parse.js";
import { buildPreflightReport, renderPreflight, type PreflightCheckId } from "../core/preflight.js";
import { collectPreflightInput } from "../core/preflight-run.js";
import { preflightSarif } from "../core/preflight-sarif.js";
import { parsePolicyPreset, policyPresetHelp } from "../core/policy-preset.js";

const OPTIONS: OptionSpec = withCommon({
  preset: { type: "string" },
  diff: { type: "string" },
  stdin: { type: "boolean" },
  staged: { type: "boolean" },
  unstaged: { type: "boolean" },
  base: { type: "string" },
  "include-untracked": { type: "boolean" },
  since: { type: "string" },
  "max-delta": { type: "string" },
  "fail-on-issue": { type: "string" },
  "no-secret-scan": { type: "boolean" },
  "no-sast": { type: "boolean" },
  "no-authz": { type: "boolean" },
  "no-deps": { type: "boolean" },
  "no-tests": { type: "boolean" },
  "include-tests": { type: "boolean" },
  "no-slop": { type: "boolean" },
  "no-honeypot": { type: "boolean" },
  "no-injection": { type: "boolean" },
  "injection-include": { type: "string", multiple: true },
  "injection-exclude": { type: "string", multiple: true },
  "injection-whole-repo": { type: "boolean" },
  invariants: { type: "boolean" },
  "fail-on-invariants": { type: "boolean" },
});

const HELP = `Использование:
  oc-pilot preflight [пути] [опции]

Офлайн-проверка изменения перед коммитом: секреты, SAST, авторизация
маршрутов, здоровье зависимостей, ослабление тестов, дельта Slop Index
и срабатывание honeypot.
Модель не вызывается, сеть не используется. Один вердикт и один код
возврата для CI.

Опции:
      --preset <name>       пресет политики (флаги ниже переопределяют его):
${policyPresetHelp()}
      --base <ref>          сравнить с ref (git diff ref...HEAD)
      --staged              проверить staged-изменения
      --unstaged            проверить unstaged-изменения
      --include-untracked   включить неотслеживаемые файлы
      --diff <file>         готовый unified diff вместо git-состояния
      --since <ref>         база для дельты slop (по умолчанию HEAD)
      --max-delta <n>       допустимый рост Slop Index (по умолчанию 10)
      --fail-on-issue <lvl> порог SAST, authz и зависимостей: high, medium или low (по умолчанию high)
      --no-secret-scan      не проверять секреты
      --no-sast             не запускать SAST
      --no-authz            не проверять авторизацию маршрутов
      --no-deps             не проверять зависимости
      --no-tests            не искать ослабление тестов
      --include-tests       сканировать тестовые файлы в SAST/authz (по умолчанию пропускаются)
      --no-slop             не считать дельту Slop Index
      --no-honeypot         не проверять приманки honeypot
      --no-injection        не проверять prompt-injection в тексте для агента
      --injection-include <glob> дополнительно включить пути/glob; можно повторять или перечислять через запятую
      --injection-exclude <glob> исключить путь/glob из injection; можно повторять или перечислять через запятую
      --injection-whole-repo  сканировать всю рабочую копию (по умолчанию только diff)
      --invariants          дополнительно проверить .oc-pilot/invariants.md моделью
      --fail-on-invariants  считать любое нарушение инвариантов блокирующим
      --format sarif        офлайн-находки в SARIF 2.1.0 для GitHub Code Scanning
${COMMON_HELP}

Примеры:
  oc-pilot preflight
  oc-pilot preflight --base main --max-delta 0
  oc-pilot preflight --staged --json
  oc-pilot preflight --no-slop --fail-on-issue medium`;

function parseGate(raw: string | undefined): DepSeverity {
  if (raw === undefined || raw.trim() === "") return "high";
  const value = raw.trim().toLowerCase();
  if (value === "high" || value === "medium" || value === "low") return value;
  throw new PilotError(`Некорректный порог --fail-on-issue: ${raw}`, {
    hint: "Допустимые значения: high, medium, low.",
    exitCode: 2,
  });
}

function optionalNumber(values: ArgsValues, key: string): number | undefined {
  const raw = asString(values, key);
  if (raw === undefined || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new PilotError(`Некорректное значение --${key}: ${raw}`, {
      hint: "Ожидается число.",
      exitCode: 2,
    });
  }
  return parsed;
}

function parsePathList(values: ArgsValues, option: "injection-include" | "injection-exclude"): string[] | undefined {
  const raw = values[option];
  if (raw === undefined) return undefined;
  const valuesList = Array.isArray(raw) ? raw : [raw];
  const paths = valuesList.flatMap((value) => {
    if (typeof value !== "string") throw new PilotError(`Опция --${option} ожидает значение`, { exitCode: 2 });
    return value.split(",").map((path) => path.trim()).filter(Boolean);
  });
  if (paths.length === 0) {
    throw new PilotError(`Некорректное значение --${option}`, { hint: "Укажите путь или glob.", exitCode: 2 });
  }
  return [...new Set(paths)];
}

export async function runPreflight(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const presetRaw = asString(values, "preset");
  const preset = presetRaw === undefined ? undefined : parsePolicyPreset(presetRaw);
  const disabled = new Set<PreflightCheckId>(preset?.disabled ?? []);
  if (asBoolean(values, "no-secret-scan")) disabled.add("secrets");
  if (asBoolean(values, "no-sast")) disabled.add("sast");
  if (asBoolean(values, "no-authz")) disabled.add("authz");
  if (asBoolean(values, "no-deps")) disabled.add("deps");
  if (asBoolean(values, "no-tests")) disabled.add("tests");
  if (asBoolean(values, "no-slop")) disabled.add("slop");
  if (asBoolean(values, "no-honeypot")) disabled.add("honeypot");
  if (asBoolean(values, "no-injection")) disabled.add("injection");

  const data = await loadDiff(values, ctx, positionals, { optionalGit: true });

  const gate = parseGate(asString(values, "fail-on-issue") ?? preset?.gate);
  const input = collectPreflightInput(ctx.cwd, data, {
    disabled: [...disabled],
    depsGate: gate,
    sastGate: gate,
    authzGate: gate === "high" ? "high" : "medium",
    maxSlopDelta: optionalNumber(values, "max-delta") ?? preset?.maxSlopDelta,
    since: asString(values, "since"),
    includeTests: asBoolean(values, "include-tests") || (preset?.includeTests ?? false),
    injectionWholeRepo: asBoolean(values, "injection-whole-repo") || ctx.config.preflightInjectionWholeRepo,
    injectionInclude: [
      ...(ctx.config.preflightInjectionInclude ?? []),
      ...(parsePathList(values, "injection-include") ?? []),
    ],
    injectionExclude: [
      ...(ctx.config.preflightInjectionExclude ?? []),
      ...(parsePathList(values, "injection-exclude") ?? []),
    ],
  });
  const report = buildPreflightReport(input);

  const invariants = asBoolean(values, "invariants")
    ? await checkInvariants(
        ctx.cwd,
        ctx,
        {
          diff: data.diff,
          payloadDiff: data.payloadDiff,
          changedFiles: data.changedFiles,
          findings: data.findings,
          source: describeDiffSource(data.source),
        },
        { strict: asBoolean(values, "fail-on-invariants") },
      )
    : undefined;

  const payload = invariants ? { ...report, invariants } : report;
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
