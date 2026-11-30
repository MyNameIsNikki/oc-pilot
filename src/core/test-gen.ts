import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { runShellCommand } from "./command.js";
import { collectDiffStats } from "./diff.js";
import {
  changedLines,
  coverageGaps,
  describeCoverage,
  formatCoverageGaps,
  loadCoverage,
  type CoverageSummary,
} from "./coverage.js";
import { describeDiffSource, type DiffData } from "./diff-source.js";
import { PilotError } from "./errors.js";
import { log } from "./log.js";
import { applyPatch, checkPatch, extractPatch, patchTargets, revertPatch } from "./patch.js";
import { detectProjectType, detectTestCommand } from "./project.js";
import { executeRecipeDetailed } from "./run.js";
import { loadSecretIgnore, scanDiff } from "./secrets.js";
import { isTestFile } from "./slop/source.js";
import {
  describeTarget,
  formatTestTargets,
  selectTestTargets,
  type TestTarget,
  type TestTargetSelection,
} from "./slop/test-debt.js";
import type { CommandContext, DiffStats } from "../types.js";

type TestGenSource = { kind: "diff"; data: DiffData } | { kind: "slop"; limit: number };

interface TestGenOptions {
  apply: boolean;
  runTests: boolean;
  keepFailing: boolean;
  force: boolean;
  noSecretScan: boolean;
  rounds: number;
  commandOverride?: string;
  coverageRequested: boolean;
  coverageFile?: string;
  context?: string;
}

interface TestRun {
  command: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  output: string;
}

/** Context lines that turn the generic custom recipe into a test generator. */
function baseContext(
  input: { source: string; stats: DiffStats; untracked: string[] },
  context: string | undefined,
  coverageText?: string,
  slopText?: string,
): string[] {
  const parts = [
    slopText
      ? "TEST_GEN_MODE: the files in GIT_DIFF are untested source files selected by the slop scan (see TEST_DEBT_TARGETS). Write tests that cover their public behavior. Do not modify the files in GIT_DIFF."
      : coverageText
        ? "TEST_GEN_MODE: write tests for the uncovered changed lines listed in COVERAGE_GAPS. Lines that are already covered need no new test."
        : "TEST_GEN_MODE: write tests that cover the behavior changed in GIT_DIFF.",
    "Return the normal output schema. Put exactly one ```diff fenced patch under `#### Solution`.",
    "The patch must only add or modify test files (*.test.ts, *.spec.ts, *_test.go, test_*.py). Do not change production code.",
    "Match the test framework and conventions already used in the repository; keep tests deterministic and offline.",
    slopText
      ? "DIFF_SOURCE: скан slop (содержимое уже включено в GIT_DIFF)"
      : `DIFF_SOURCE: ${describeDiffSource(input.source)}`,
    `DIFF_STATS: ${input.stats.files} файл(ов), +${input.stats.additions} / -${input.stats.deletions}`,
  ];
  if (slopText) parts.push(slopText);
  if (coverageText) parts.push(coverageText);
  if (input.untracked.length > 0) parts.push(`UNTRACKED_FILES: ${input.untracked.join(", ")}`);
  if (context?.trim()) parts.push(`USER_CONTEXT: ${context.trim()}`);
  return parts;
}

/** Compact coverage block for the JSON payload. */
function coveragePayload(summary: CoverageSummary, cwd: string) {
  return {
    report: relative(cwd, summary.report.path).replace(/\\/g, "/"),
    format: summary.report.format,
    uncoveredLines: summary.uncoveredLines,
    gaps: summary.gaps,
    missing: summary.missing,
  };
}

/** Compact slop-target block for the JSON payload. */
function targetPayload(targets: TestTarget[]) {
  return targets.map((target) => ({
    file: target.file,
    score: target.score,
    lines: target.lines,
    reasons: target.reasons,
    commits: target.commits ?? null,
    testCommits: target.testCommits ?? null,
    days: target.days ?? null,
    duplicateBlocks: target.duplicateBlocks ?? null,
    duplicateTokens: target.duplicateTokens ?? null,
    todos: target.todos ?? null,
  }));
}

function skippedPayload(source: string, coverage: ReturnType<typeof coveragePayload> | null, targets: [] | null) {
  return {
    applied: false,
    patch: null,
    files: [],
    status: "not-run" as const,
    tests: null,
    rounds: 0,
    analysis: null,
    meta: { source },
    coverage,
    targets,
  };
}

export async function generateTests(ctx: CommandContext, input: TestGenSource, options: TestGenOptions) {
  const { apply, runTests, keepFailing, force, noSecretScan, rounds, commandOverride } = options;
  const data = input.kind === "diff" ? input.data : undefined;
  let selection: TestTargetSelection | undefined;

  if (input.kind === "slop") {
    selection = selectTestTargets(ctx.cwd, { limit: input.limit });
    if (selection.targets.length === 0) {
      log.success("Файлов без тестов не найдено — генерировать тесты не для чего.");
      return skippedPayload("slop", null, []);
    }
    log.info(
      `Цели по slop (без тестов ${String(selection.untested)} из ${String(selection.filesScanned)} файлов): ` +
        `${selection.targets.map((target) => `${target.file} — ${describeTarget(target)}`).join("; ")}.`,
    );
  } else if (input.data.changedFiles.length === 0) {
    log.info("Изменённых файлов нет — генерировать тесты не для чего.");
    return undefined;
  }

  const payloadDiff = data ? data.payloadDiff : selection!.payloadDiff;
  const changedFiles = data ? data.changedFiles : selection!.targets.map((target) => target.file);
  const source = data ? data.source : "slop";
  const stats: DiffStats = data ? data.stats : collectDiffStats(payloadDiff);

  const testCommand = commandOverride ?? ctx.config.testCommand ?? detectTestCommand(ctx.cwd)?.command;
  if (runTests && !testCommand) {
    throw new PilotError("Не найдена команда тестов", {
      hint: "Укажите --command или поле testCommand в .oc-pilot.json.",
      exitCode: 2,
    });
  }

  const captureCtx = { ...ctx, flags: { ...ctx.flags, json: false, output: undefined } };
  const projectType = detectProjectType(ctx.cwd, changedFiles);

  let coverage: CoverageSummary | undefined;
  if (options.coverageRequested) {
    const report = loadCoverage(ctx.cwd, options.coverageFile);
    if (!report) {
      throw new PilotError("Отчёт покрытия не найден", {
        hint: "Соберите покрытие или укажите файл: --coverage-file coverage/lcov.info.",
        exitCode: 2,
      });
    }
    coverage = coverageGaps(report, changedLines(payloadDiff));
    if (coverage.gaps.length === 0) {
      if (coverage.missing.length === 0) {
        log.success(`Все изменённые строки уже покрыты тестами (${describeCoverage(coverage)}).`);
        return skippedPayload(source, coveragePayload(coverage, ctx.cwd), null);
      }
      log.warn(`Нет данных покрытия для: ${coverage.missing.join(", ")} — пишу тесты по всему диффу.`);
      coverage = undefined;
    } else {
      log.info(`Покрытие: ${describeCoverage(coverage)}.`);
    }
  }

  const contextParts = baseContext(
    { source, stats, untracked: data?.untracked ?? [] },
    options.context,
    coverage ? formatCoverageGaps(coverage) : undefined,
    selection ? formatTestTargets(selection.targets) : undefined,
  );

  let patch: string | undefined;
  let analysis: string | undefined;
  let test: TestRun | null = null;
  let roundsUsed = 0;

  for (let round = 1; round <= rounds; round += 1) {
    roundsUsed = round;
    const execution = await executeRecipeDetailed(
      {
        recipe: "custom",
        projectType,
        additionalContext: contextParts.join("\n\n"),
        diff: payloadDiff,
        secretFindings: data?.findings ?? [],
        changedFiles,
        noSecretScan,
        meta: { source, testGenRound: round },
      },
      captureCtx,
      { capture: true, slicing: false },
    );

    analysis = execution.analysis;
    const candidate = extractPatch(execution.analysis ?? "");
    if (!candidate) {
      log.warn(`Раунд ${round}: модель не вернула diff-блок.`);
      contextParts.push("TEST_GEN_FEEDBACK: the previous reply had no ```diff block. Return exactly one patch under `#### Solution`.");
      continue;
    }

    const targets = patchTargets(candidate);
    if (targets.length === 0) {
      log.warn(`Раунд ${round}: в патче нет файлов.`);
      continue;
    }

    const foreign = targets.filter((file) => !isTestFile(file));
    if (foreign.length > 0) {
      log.warn(`Раунд ${round}: патч трогает не тестовые файлы (${foreign.join(", ")}) — отклоняю.`);
      contextParts.push(
        `TEST_GEN_FEEDBACK: the patch touched non-test files (${foreign.join(", ")}). Only test files are allowed.`,
      );
      continue;
    }

    if (!force) {
      const existing = targets.filter((file) => existsSync(join(ctx.cwd, file)));
      if (existing.length > 0) {
        log.warn(`Раунд ${round}: файлы уже существуют (${existing.join(", ")}) — нужен --force.`);
        contextParts.push(
          `TEST_GEN_FEEDBACK: these test files already exist (${existing.join(", ")}). Create new files instead or avoid rewriting them.`,
        );
        continue;
      }
    }

    const secretReport = scanDiff(candidate, { ignore: loadSecretIgnore(ctx.cwd) });
    if (secretReport.findings.some((finding) => finding.severity === "critical")) {
      throw new PilotError("В сгенерированных тестах найдены секреты", {
        hint: "Проверьте патч вручную: в тестовых данных не должно быть реальных ключей и токенов.",
        exitCode: 2,
      });
    }

    const check = await checkPatch(ctx.cwd, candidate);
    if (check.exitCode !== 0) {
      log.warn(`Раунд ${round}: патч не применяется — ${(check.stderr || check.stdout).trim().slice(0, 300)}`);
      contextParts.push(
        `TEST_GEN_FEEDBACK: the patch does not apply cleanly. Fix the context lines and try again.\n${(check.stderr || check.stdout).trim()}`,
      );
      continue;
    }

    patch = candidate;
    if (!apply) break;

    await applyPatch(ctx.cwd, candidate);
    if (!runTests) break;

    test = (await runShellCommand(testCommand!, ctx.cwd, {
      timeoutMs: ctx.config.timeoutSeconds * 1000,
      verbose: ctx.flags.verbose,
      maxBufferChars: Math.max(200_000, ctx.config.maxOutputChars * 5),
    })) as TestRun;

    if (test.exitCode === 0) break;

    if (keepFailing) break;

    await revertPatch(ctx.cwd, candidate);
    patch = undefined;
    contextParts.push(
      `TEST_GEN_FEEDBACK: the generated tests failed (exit ${String(test.exitCode)}). Produce a corrected patch.\n${test.output.slice(0, 4_000)}`,
    );
    if (round === rounds) break;
  }

  const status = patch ? (test ? (test.exitCode === 0 ? "pass" : "fail") : "not-run") : "fail";
  const files = patch ? patchTargets(patch) : [];
  return {
    applied: apply && Boolean(patch),
    patch: patch ?? null,
    files,
    status,
    tests: test,
    rounds: roundsUsed,
    analysis: analysis ?? null,
    meta: { source },
    coverage: coverage ? coveragePayload(coverage, ctx.cwd) : null,
    targets: selection ? targetPayload(selection.targets) : null,
  };

}
