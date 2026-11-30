import readline from "node:readline/promises";
import { asBoolean, asString } from "../core/parse.js";
import { loadDiff } from "../core/diff-source.js";
import type { AnalysisFinding } from "../types.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { severityLabel } from "../core/findings.js";
import { analysisFindingsToSarifResults, buildSarif } from "../core/sarif.js";
import { writeOutput } from "../core/io.js";
import { reviewDiff } from "../core/review.js";

const OPTIONS: OptionSpec = withCommon({
  staged: { type: "boolean" },
  unstaged: { type: "boolean" },
  base: { type: "string" },
  diff: { type: "string" },
  stdin: { type: "boolean" },
  "include-untracked": { type: "boolean" },
  context: { type: "string" },
  "no-secret-scan": { type: "boolean" },
  "fail-on-secrets": { type: "boolean" },
  router: { type: "boolean" },
  "no-router": { type: "boolean" },
  "router-model": { type: "string" },
  baseline: { type: "boolean" },
  "update-baseline": { type: "boolean" },
  pr: { type: "boolean" },
  "no-pr-inline": { type: "boolean" },
  "no-mr-inline": { type: "boolean" },
  "pr-status": { type: "boolean" },
  mr: { type: "boolean" },
  "mr-status": { type: "boolean" },
  "second-opinion": { type: "boolean" },
  "second-opinion-model": { type: "string" },
  "second-opinion-base-url": { type: "string" },
  "second-opinion-api-key-env": { type: "string" },
  "require-tests": { type: "boolean" },
  "no-test-weakening": { type: "boolean" },
  interactive: { type: "boolean" },
});

const HELP = `Использование:
  oc-pilot review [пути...] [опции]

Анализирует изменения, находит баги, уязвимости и нарушения идиом языка.

Опции:
      --staged              только staged-изменения
      --unstaged            только unstaged-изменения
      --base <ref>          diff <ref>...HEAD (для PR)
      --diff <file|->       готовый diff из файла или stdin
      --stdin               читать diff из stdin
      --include-untracked   включить новые файлы (до 200)
      --context <text|@file> дополнительный контекст
      --no-secret-scan      не искать секреты и не редактировать diff
      --fail-on-secrets     exit 3 при critical-секретах
      --format sarif        SARIF 2.1.0 вместо текста (GitHub Code Scanning)
      --router              двухфазный роутинг: дешёвый триаж перед ревью (openai)
      --no-router           отключить роутинг, включённый в конфиге
      --router-model <m>    модель триажа (по умолчанию routerModel из конфига)
      --baseline            фильтровать известные находки из .oc-pilot/baseline.json
      --update-baseline     записать текущие находки в baseline и выйти (код 0)
      --pr                  отправить review в PR: inline-комментарии к строкам (Actions)
      --no-pr-inline        только один сводный комментарий, без inline
      --pr-status           выставить статус-чек oc-pilot (нужен для branch protection)
      --mr                  отправить review в GitLab merge request (CI_MERGE_REQUEST_IID)
      --no-mr-inline        только сводная заметка в MR, без inline-обсуждений
      --mr-status           выставить статус oc-pilot в GitLab (GITLAB_TOKEN)
      --second-opinion      проверить критичные находки второй моделью (openai)
      --second-opinion-model <m>  модель проверки (по умолчанию secondOpinionModel)
      --second-opinion-base-url <url> отдельный endpoint для проверки
      --second-opinion-api-key-env <name> отдельный env с ключом
      --require-tests       exit 3, если логика изменена без тестов
      --no-test-weakening   exit 3, если тесты ослаблены (skip, удалённые проверки)
      --interactive         разобрать находки и скрыть часть в baseline
${COMMON_HELP}

Примеры:
  oc-pilot review
  oc-pilot review --staged --fail-on-secrets
  oc-pilot review --base main
  git diff | oc-pilot review --stdin
  oc-pilot review src/wallet.go --context "User.Balance не может быть отрицательным"
  oc-pilot review --base main --format sarif -o oc-pilot.sarif
  oc-pilot review --staged --baseline --fail-on critical
  oc-pilot review --staged --update-baseline
  oc-pilot review --base main --pr
  oc-pilot review --base main --pr --pr-status
  oc-pilot review --staged --second-opinion --require-tests
`;

export async function runReview(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const data = await loadDiff(values, ctx, positionals);

  // Two-phase routing resolution: flag > no-flag > config > disabled.
  const routerModel = asString(values, "router-model") ?? ctx.config.routerModel;
  const routerEnabled = asBoolean(values, "router")
    ? true
    : asBoolean(values, "no-router")
      ? false
      : ctx.config.routerEnabled ?? false;
  return reviewDiff(data, ctx, {
    userContext: asString(values, "context"),
    baseline: asBoolean(values, "baseline"),
    updateBaseline: asBoolean(values, "update-baseline"),
    publication: {
      github: asBoolean(values, "pr")
        ? { inline: !asBoolean(values, "no-pr-inline"), status: asBoolean(values, "pr-status") }
        : undefined,
      gitlab: asBoolean(values, "mr")
        ? { inline: !asBoolean(values, "no-mr-inline"), status: asBoolean(values, "mr-status") }
        : undefined,
    },
    interactive: asBoolean(values, "interactive"),
    requireTests: asBoolean(values, "require-tests"),
    forbidWeakening: asBoolean(values, "no-test-weakening"),
    failOnSecrets: asBoolean(values, "fail-on-secrets"),
    noSecretScan: asBoolean(values, "no-secret-scan"),
    router: { enabled: routerEnabled, model: routerModel },
    secondOpinion: {
      enabled: asBoolean(values, "second-opinion") || (ctx.config.secondOpinionEnabled ?? false),
      model: asString(values, "second-opinion-model") ?? ctx.config.secondOpinionModel,
      baseUrl: asString(values, "second-opinion-base-url") ?? ctx.config.secondOpinionBaseUrl,
      apiKeyEnv: asString(values, "second-opinion-api-key-env") ?? ctx.config.secondOpinionApiKeyEnv,
    },
  }, {
    async chooseHidden(findings) {
      if (!process.stdin.isTTY) {
        log.warn("--interactive работает только в терминале (stdin не TTY) — вывожу как есть.");
        return undefined;
      }
      return promptHideFindings(findings);
    },
    writeText(text) {
      writeOutput(text, ctx.flags.output);
    },
    writeSarif(findings) {
      const sarif = buildSarif(analysisFindingsToSarifResults(findings, ctx.cwd));
      const path = writeOutput(JSON.stringify(sarif, null, 2), ctx.flags.output);
      if (path) log.success(`SARIF записан: ${path}`);
    },
  });
}

async function promptHideFindings(findings: AnalysisFinding[]): Promise<AnalysisFinding[]> {
  if (findings.length === 0) return [];
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const chosen: typeof findings = [];
  try {
    for (const [index, finding] of findings.entries()) {
      const location = finding.location ? ` \`${finding.location}\`` : "";
      process.stdout.write(`${index + 1}/${findings.length} ${severityLabel(finding.severity)}${location} — ${finding.text}\n`);
      const answer = await rl.question("Скрыть в baseline? [y/N] ");
      if (answer.trim().toLowerCase().startsWith("y")) chosen.push(finding);
    }
  } finally {
    rl.close();
  }
  return chosen;
}
