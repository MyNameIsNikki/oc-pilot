import { loadDiff } from "../core/diff-source.js";
import { PilotError } from "../core/errors.js";
import { fixDiff, runFixInShadow } from "../core/fix.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString, parsePositiveInt } from "../core/parse.js";
import { stripShadowArgs } from "../core/shadow.js";

const OPTIONS: OptionSpec = withCommon({
  staged: { type: "boolean" },
  unstaged: { type: "boolean" },
  base: { type: "string" },
  diff: { type: "string" },
  stdin: { type: "boolean" },
  "include-untracked": { type: "boolean" },
  context: { type: "string" },
  command: { type: "string" },
  apply: { type: "boolean" },
  shadow: { type: "boolean" },
  "no-tests": { type: "boolean" },
  "keep-on-test-failure": { type: "boolean" },
  "from-sast": { type: "boolean" },
  "from-authz": { type: "boolean" },
  rounds: { type: "string" },
  "no-secret-scan": { type: "boolean" },
  "no-snapshot": { type: "boolean" },
});

const HELP = `Использование:
  oc-pilot fix [пути...] [опции]

Просит модель предложить минимальный unified diff, проверяет его через
git apply --check и по желанию применяет. С --apply и тестами выполняет
цикл: применить → прогнать тесты → откатить при падении → попробовать снова.

Опции:
      --apply                применить патч к рабочему дереву
      --shadow               гонять apply в .oc-pilot/shadow-tree и переносить diff только при успехе
      --command <cmd>        команда тестов (по умолчанию автоопределение)
      --no-tests             не запускать тесты после применения
      --keep-on-test-failure оставить патч, даже если тесты упали
      --from-sast            исправить SAST-находки в изменённых файлах
      --from-authz           исправить находки авторизации маршрутов
      --rounds <n>           попыток исправления, 1..5 (по умолчанию 2)
      --staged               только staged-изменения
      --unstaged             только unstaged-изменения
      --base <ref>           diff <ref>...HEAD
      --diff <file|->        готовый diff
      --stdin                читать diff из stdin
      --include-untracked    включить новые файлы
      --context <text|@file> дополнительный контекст
      --no-secret-scan       не искать секреты в diff и патче
      --no-snapshot          не создавать снимок перед --apply
${COMMON_HELP}

Примеры:
  oc-pilot fix
  oc-pilot fix --apply
  oc-pilot fix --apply --command "npm test" --rounds 3
  oc-pilot fix --from-sast --staged --apply
  oc-pilot fix --from-authz --staged --apply
  oc-pilot fix src/wallet.go --apply
  oc-pilot restore            # откат к снимку последнего fix --apply
`;

export async function runFix(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const apply = asBoolean(values, "apply");
  const shadow = asBoolean(values, "shadow");
  if (shadow && !apply) {
    throw new PilotError("--shadow имеет смысл только вместе с --apply", {
      hint: "Без --apply fix ничего не пишет на диск.",
      exitCode: 2,
    });
  }

  const data = await loadDiff(values, ctx, positionals);
  if (!data.diff.trim()) {
    log.info("Изменений нет — исправлять нечего.");
    return 0;
  }

  if (shadow) {
    return runFixInShadow(ctx.cwd, data.diff, (diffPath, worktreePath) => {
      const inner = stripShadowArgs(argv);
      inner.push("--diff", diffPath, "--cwd", worktreePath, "--apply", "--no-snapshot");
      return runFix(inner);
    });
  }

  const roundsRaw = asString(values, "rounds");
  return fixDiff(data, ctx, {
    apply,
    noTests: asBoolean(values, "no-tests"),
    rounds: roundsRaw ? parsePositiveInt(roundsRaw, "rounds", 5) : 2,
    command: asString(values, "command"),
    userContext: asString(values, "context"),
    fromSast: asBoolean(values, "from-sast"),
    fromAuthz: asBoolean(values, "from-authz"),
    noSnapshot: asBoolean(values, "no-snapshot"),
    noSecretScan: asBoolean(values, "no-secret-scan"),
    keepOnTestFailure: asBoolean(values, "keep-on-test-failure"),
  }, (result) => {
    if (ctx.flags.json) {
      const path = writeOutput(JSON.stringify(result.payload, null, 2), ctx.flags.output);
      if (path) log.success(`Результат записан: ${path}`);
    } else if (result.kind === "patch") {
      process.stdout.write(`${result.analysis.trim()}\n\n### ${result.title}\n\n\`\`\`diff\n${result.patch}\n\`\`\`\n`);
    } else {
      log.error(`Не удалось получить зелёные тесты за ${result.rounds} попыт(и). Рабочее дерево восстановлено.`);
    }
  });
}
