import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describeDiffSource, loadDiff } from "../core/diff-source.js";
import { PilotError } from "../core/errors.js";
import {
  buildIntentPrompt,
  buildSphinxPrompt,
  evaluateIntent,
  inspectIntentDrift,
  parseCriteria,
  parseIntentResults,
  parseSphinxReport,
  readPersistedIntent,
  saveIntent,
  type IntentReport,
  type SphinxReport,
} from "../core/intent.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString } from "../core/parse.js";
import { detectProjectType } from "../core/project.js";
import { executeRecipeDetailed } from "../core/run.js";
import { RECEIPT_VERSION, buildReceipt, gitSnapshot, renderReceipt, saveReceipt } from "../core/receipt.js";
import type { PreflightCheckId, PreflightReport } from "../core/preflight.js";
import { VERSION } from "../version.js";

const OPTIONS: OptionSpec = withCommon({
  criteria: { type: "string" },
  "criteria-text": { type: "string" },
  request: { type: "string" },
  "request-file": { type: "string" },
  context: { type: "string" },
  strict: { type: "boolean" },
  diff: { type: "string" },
  stdin: { type: "boolean" },
  staged: { type: "boolean" },
  unstaged: { type: "boolean" },
  base: { type: "string" },
  "include-untracked": { type: "boolean" },
  replace: { type: "boolean" },
  "receipt-out": { type: "string" },
});

const HELP = `Использование:
  oc-pilot intent set --criteria criteria.md [--replace]
  oc-pilot intent drift [--json]
  oc-pilot intent check --criteria criteria.md [--receipt-out <file>] [опции diff]
  oc-pilot intent sphinx --request "текст задачи"

set сохраняет критерии и git baseline в .oc-pilot/intent.json; перезапись
требует явного --replace. drift сравнивает HEAD и diff с baseline и только
помечает критерии для повторной проверки; он не утверждает, что критерии met.
check проверяет критерии приёмки против diff: met, partial, unmet,
unverifiable. sphinx допрашивает требования до кода и печатает вопросы,
допущения и тестируемые критерии.
check и sphinx используют модель; set и drift работают локально.

Опции:
      --criteria <file>      файл с критериями (check)
      --criteria-text <text> критерии текстом (check)
      --replace              явно заменить сохранённый intent (set)
      --request <text>       текст задачи (sphinx)
      --request-file <file>  файл с задачей (sphinx)
      --context <text>       дополнительный контекст
      --strict               check падает и на partial/unverifiable
      --receipt-out <file>   сохранить модельную оценку связанных Intent criteria в отдельную квитанцию
      --diff <file|->        готовый unified diff
      --stdin                читать diff из stdin
      --staged               только staged-изменения
      --unstaged             только unstaged-изменения
      --base <ref>           diff против ветки
      --include-untracked    добавить неотслеживаемые файлы
${COMMON_HELP}

Коды выхода check:
  0  все критерии met
  1  есть unmet (или partial/unverifiable при --strict)
  2  ошибка модели или входа

Коды выхода sphinx:
  0  вопросов и допущений нет
  1  [REQUIREMENTS AMBIGUOUS]
  2  ошибка модели

Примеры:
  oc-pilot intent set --criteria docs/acceptance.md
  oc-pilot intent drift --json
  oc-pilot intent check --criteria docs/acceptance.md --staged
  oc-pilot intent check --criteria-text "- [ ] reset token expires" --base main
  oc-pilot intent sphinx --request "добавить сброс пароля по email"`;

function readTextFile(cwd: string, path: string): string {
  try {
    return readFileSync(resolve(cwd, path), "utf8");
  } catch {
    throw new PilotError(`Не удалось прочитать ${path}`, {
      hint: "Проверьте путь к файлу.",
      exitCode: 2,
    });
  }
}

function intentError(source: string, message: string): IntentReport {
  return {
    source,
    results: [],
    counts: { met: 0, partial: 0, unmet: 0, unverifiable: 0 },
    status: "error",
    summary: message,
    content: `Intent: error\n${message}\n`,
  };
}

function sphinxError(message: string): SphinxReport {
  return {
    status: "error",
    questions: [],
    assumptions: [],
    criteria: [],
    summary: message,
    content: `Sphinx: error\n${message}\n`,
  };
}

export async function runIntent(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }

  const subcommand = positionals[0] ?? "check";
  if (!["check", "sphinx", "set", "drift"].includes(subcommand)) {
    throw new PilotError("Неизвестная подкоманда intent", {
      hint: "Доступно: set, drift, check, sphinx.",
      exitCode: 2,
    });
  }
  const ctx = resolveContext(values);

  if (subcommand === "set") {
    const criteriaFile = asString(values, "criteria");
    const criteriaText = criteriaFile
      ? readTextFile(ctx.cwd, criteriaFile)
      : (asString(values, "criteria-text") ?? "");
    const source = criteriaFile ?? "criteria-text";
    const stored = saveIntent(ctx.cwd, criteriaText, source, asBoolean(values, "replace"));
    const report = {
      status: "saved",
      path: ".oc-pilot/intent.json",
      baselineCommit: stored.baselineCommit,
      criteria: stored.criteria,
      message: "Критерии сохранены. Это запись намерения, а не оценка их выполнения.",
    };
    writeOutput(ctx.flags.json ? JSON.stringify(report, null, 2) :
      `Intent saved\nBaseline: ${stored.baselineCommit}\nCriteria: ${stored.criteria.length}\n${report.message}\n`);
    return 0;
  }

  if (subcommand === "drift") {
    const report = inspectIntentDrift(ctx.cwd);
    writeOutput(ctx.flags.json ? JSON.stringify(report, null, 2) : [
      `Intent drift: ${report.status}`,
      `Baseline: ${report.baselineCommit}`,
      `Current: ${report.currentCommit ?? "unavailable"}`,
      ...report.criteria.map((criterion) => `  [${criterion.status}] ${criterion.id} ${criterion.text}`),
      report.message,
      "Выполненность критериев не оценивалась. Используйте intent check для модельной проверки diff.",
      "",
    ].join("\n"));
    return report.status === "unavailable" ? 2 : report.status === "changed" ? 1 : 0;
  }

  if (subcommand === "sphinx") {
    const requestFile = asString(values, "request-file");
    const request = requestFile
      ? readTextFile(ctx.cwd, requestFile).trim()
      : (asString(values, "request") ?? "").trim();
    if (!request) {
      throw new PilotError("Нужен текст задачи", {
        hint: "Передайте --request или --request-file.",
        exitCode: 2,
      });
    }

    const result = await executeRecipeDetailed(
      {
        recipe: "custom",
        projectType: detectProjectType(ctx.cwd, []),
        additionalContext: buildSphinxPrompt(request, asString(values, "context")),
        diff: "",
        secretFindings: [],
        changedFiles: [],
        failOnSecrets: false,
        noSecretScan: true,
        meta: { source: "sphinx" },
      },
      ctx,
    );
    const report = parseSphinxReport(result.analysis ?? "");
    if (!report) {
      const error = sphinxError("[SPHINX ERROR]: модель не вернула JSON с вопросами и критериями.");
      const wrote = ctx.flags.json
        ? writeOutput(JSON.stringify(error, null, 2), ctx.flags.output)
        : writeOutput(error.content, ctx.flags.output);
      if (wrote) log.success(`Результат сохранён: ${wrote}`);
      log.error(error.summary);
      return 2;
    }
    const wrote = ctx.flags.json
      ? writeOutput(JSON.stringify(report, null, 2), ctx.flags.output)
      : writeOutput(report.content, ctx.flags.output);
    if (wrote) log.success(`Результат сохранён: ${wrote}`);
    if (report.status === "ambiguous") {
      log.warn(report.summary);
      return 1;
    }
    log.success(report.summary);
    return 0;
  }

  const criteriaFile = asString(values, "criteria");
  const criteriaText = criteriaFile
    ? readTextFile(ctx.cwd, criteriaFile)
    : (asString(values, "criteria-text") ?? "");
  const criteria = parseCriteria(criteriaText);
  if (criteria.length === 0) {
    throw new PilotError("Нужны критерии приёмки", {
      hint: "Передайте --criteria <file> или --criteria-text.",
      exitCode: 2,
    });
  }

  const receiptOut = asString(values, "receipt-out");
  const persistedIntent = receiptOut ? readPersistedIntent(ctx.cwd) : undefined;
  if (persistedIntent) {
    const normalized = (text: string) => text.trim().toLocaleLowerCase("en-US");
    const saved = persistedIntent.criteria.map((item) => normalized(item.text));
    if (saved.length !== criteria.length || saved.some((text, index) => text !== normalized(criteria[index]!))) {
      throw new PilotError("Критерии не совпадают с сохранённым Intent", {
        hint: "Для --receipt-out передайте те же критерии в том же порядке, что сохранены в .oc-pilot/intent.json.",
        exitCode: 2,
      });
    }
  }

  const data = await loadDiff(values, ctx, [], { optionalGit: true });
  if (!data.diff.trim()) {
    if (receiptOut) {
      throw new PilotError("Нельзя создать Intent-квитанцию без diff", {
        hint: "Передайте непустой diff, который будет оценён моделью.",
        exitCode: 2,
      });
    }
    log.info("Изменений нет — проверять критерии не по чему.");
    return 0;
  }
  const source = describeDiffSource(data.source);
  const result = await executeRecipeDetailed(
    {
      recipe: "custom",
      projectType: detectProjectType(ctx.cwd, data.changedFiles),
      additionalContext: buildIntentPrompt(criteria, data.diff, asString(values, "context")),
      diff: "",
      secretFindings: [],
      changedFiles: [],
      failOnSecrets: false,
      noSecretScan: true,
      meta: { source },
    },
    ctx,
  );
  const parsed = parseIntentResults(result.analysis ?? "", criteria);
  if (!parsed) {
    const error = intentError(source, "[INTENT ERROR]: модель не вернула JSON с оценками критериев.");
    const wrote = ctx.flags.json
      ? writeOutput(JSON.stringify(error, null, 2), ctx.flags.output)
      : writeOutput(error.content, ctx.flags.output);
    if (wrote) log.success(`Результат сохранён: ${wrote}`);
    log.error(error.summary);
    return 2;
  }

  const report = evaluateIntent(criteria, parsed, source);
  if (receiptOut && persistedIntent) {
    const snapshot = gitSnapshot(ctx.cwd);
    const checkIds: PreflightCheckId[] = ["secrets", "sast", "authz", "deps", "tests", "slop", "honeypot", "injection"];
    const preflight: PreflightReport = {
      status: "pass",
      diff: { source, ...data.stats },
      checks: checkIds.map((id) => ({
        id,
        label: id,
        status: "skip",
        summary: "не запускалось командой intent check",
        details: [],
      })),
    };
    const receipt = buildReceipt({
      version: RECEIPT_VERSION,
      tool: "oc-pilot",
      toolVersion: VERSION,
      createdAt: new Date().toISOString(),
      ...snapshot,
      diff: data.stats,
      files: data.changedFiles,
      tests: null,
      preflight,
      intentAssessment: {
        baselineCommit: persistedIntent.baselineCommit,
        baselineDiffHash: persistedIntent.baselineDiffHash,
        diffHash: createHash("sha256").update(data.diff, "utf8").digest("hex"),
        diffSource: source,
        criteria: persistedIntent.criteria.map((criterion, index) => ({
          ...criterion,
          ...report.results[index]!,
        })),
      },
    });
    const savedPath = saveReceipt(ctx.cwd, receipt, receiptOut);
    log.success(`Квитанция Intent сохранена: ${savedPath}`);
    log.info(renderReceipt(receipt));
  }
  const wrote = ctx.flags.json
    ? writeOutput(JSON.stringify(report, null, 2), ctx.flags.output)
    : writeOutput(report.content, ctx.flags.output);
  if (wrote) log.success(`Результат сохранён: ${wrote}`);

  if (report.status === "unmet") {
    log.error(report.summary);
    return 1;
  }
  if (asBoolean(values, "strict") && report.status !== "met") {
    log.error(report.summary);
    return 1;
  }
  if (report.status === "met") log.success(report.summary);
  else log.warn(report.summary);
  return 0;
}
