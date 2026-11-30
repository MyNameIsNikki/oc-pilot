import { loadDiff } from "../core/diff-source.js";
import { PilotError } from "../core/errors.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString, parsePositiveInt } from "../core/parse.js";
import { generateTests } from "../core/test-gen.js";

const OPTIONS: OptionSpec = withCommon({
  apply: { type: "boolean" },
  "no-run": { type: "boolean" },
  "keep-failing": { type: "boolean" },
  force: { type: "boolean" },
  rounds: { type: "string" },
  coverage: { type: "boolean" },
  "coverage-file": { type: "string" },
  "from-slop": { type: "boolean" },
  "slop-files": { type: "string" },
  command: { type: "string" },
  diff: { type: "string" },
  staged: { type: "boolean" },
  unstaged: { type: "boolean" },
  base: { type: "string" },
  "include-untracked": { type: "boolean" },
  context: { type: "string" },
  "no-secret-scan": { type: "boolean" },
});

const HELP = `Использование:
  oc-pilot test-gen [пути] [опции]

Просит модель написать тесты на изменённый код, применяет патч, запускает
тесты и оставляет только зелёные. Красные тесты откатываются, если не указан
--keep-failing. Без --apply команда только показывает патч.

Опции:
      --apply           применить патч и запустить тесты
      --no-run          применить патч, но не запускать тесты
      --keep-failing    оставить падающие тесты в рабочем дереве
      --force           разрешить менять существующие тестовые файлы
      --rounds <n>      сколько раз пробовать починить падающий тест (по умолчанию 2)
      --coverage        писать тесты только на непокрытые изменённые строки
      --coverage-file <path>  отчёт покрытия (lcov, istanbul, cobertura, Go coverprofile)
      --from-slop       выбрать цели сканом slop (файлы без тестов), а не из diff
      --slop-files <n>  сколько файлов выбирать в --from-slop (по умолчанию 3)
      --command <cmd>   команда тестов (иначе testCommand или автоопределение)
      --diff <file>     готовый unified diff вместо git-состояния
      --staged          взять staged-изменения
      --unstaged        взять unstaged-изменения
      --base <ref>      дифф <ref>...HEAD
      --include-untracked  включить неотслеживаемые файлы
      --context <text>  дополнительный контекст для модели
      --no-secret-scan  не сканировать патч на секреты
${COMMON_HELP}

Примеры:
  oc-pilot test-gen --staged --apply
  oc-pilot test-gen src/billing.ts --apply --rounds 1
  oc-pilot test-gen --base main --json
  oc-pilot test-gen --diff changes.diff --no-run
  oc-pilot test-gen --staged --coverage --apply
  oc-pilot test-gen --from-slop --apply`;

function describeStatus(status: string): string {
  if (status === "pass") return "тесты прошли";
  if (status === "fail") return "тесты упали";
  if (status === "not-run") return "тесты не запускались";
  return status;
}

export async function runTestGen(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const apply = asBoolean(values, "apply");
  const runTests = apply && !asBoolean(values, "no-run");
  const roundsRaw = asString(values, "rounds");
  const rounds = roundsRaw ? parsePositiveInt(roundsRaw, "rounds", 5) : 2;
  const fromSlop = asBoolean(values, "from-slop");
  const slopFilesRaw = asString(values, "slop-files");
  const slopFiles = slopFilesRaw ? parsePositiveInt(slopFilesRaw, "slop-files", 50) : 3;
  const coverageFile = asString(values, "coverage-file");

  if (fromSlop) {
    const conflicts: string[] = [];
    if (asString(values, "diff") !== undefined) conflicts.push("--diff");
    if (asBoolean(values, "stdin")) conflicts.push("--stdin");
    for (const flag of ["staged", "unstaged", "base", "include-untracked"]) {
      if (asBoolean(values, flag)) conflicts.push(`--${flag}`);
    }
    if (asBoolean(values, "coverage") || coverageFile !== undefined) conflicts.push("--coverage");
    if (positionals.length > 0) conflicts.push("пути");
    if (conflicts.length > 0) {
      throw new PilotError(`--from-slop не сочетается с: ${conflicts.join(", ")}`, {
        hint: "--from-slop сам выбирает файлы для тестов по скану slop.",
        exitCode: 2,
      });
    }
  }

  const payload = await generateTests(
    ctx,
    fromSlop
      ? { kind: "slop", limit: slopFiles }
      : { kind: "diff", data: await loadDiff(values, ctx, positionals, { optionalGit: true }) },
    {
      apply,
      runTests,
      keepFailing: asBoolean(values, "keep-failing"),
      force: asBoolean(values, "force"),
      noSecretScan: asBoolean(values, "no-secret-scan"),
      rounds,
      commandOverride: asString(values, "command"),
      coverageRequested: asBoolean(values, "coverage") || Boolean(coverageFile),
      coverageFile,
      context: asString(values, "context"),
    },
  );
  if (!payload) return 0;

  const { patch, status, files, tests } = payload;
  if (ctx.flags.json) {
    writeOutput(JSON.stringify(payload, null, 2), ctx.flags.output);
    return status === "fail" ? 1 : 0;
  }
  if (!patch) {
    if (status === "not-run") return 0;
    log.warn("Тесты не сгенерированы: подходящего патча не нашлось.");
    return 1;
  }

  log.info(`Файлов в патче: ${files.length} (${files.join(", ")}).`);
  if (apply) {
    log.info(`Статус: ${describeStatus(status)}.`);
  }
  if (tests && tests.exitCode !== 0) {
    log.warn(`Команда тестов завершилась с кодом ${String(tests.exitCode)}.`);
  }
  const text = apply ? `Статус: ${describeStatus(status)}.\n` : `${patch}\n`;
  if (ctx.flags.output) {
    const wrote = writeOutput(text, ctx.flags.output);
    if (wrote) log.success(`Отчёт сохранён: ${wrote}`);
  } else if (!apply) {
    process.stdout.write(text);
  }

  return status === "fail" ? 1 : 0;
}
