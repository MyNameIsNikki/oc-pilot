import type { AnalysisFinding, CommandContext, FailOn } from "../types.js";
import { appendToBaseline, filterAnalysisText, filterFindings, findingFingerprint, loadBaseline, writeBaseline } from "./baseline.js";
import { describeDiffSource, type DiffData } from "./diff-source.js";
import { analyzeDependencyChanges, describeDependencyFindings } from "./deps.js";
import { parseFindings, shouldFail } from "./findings.js";
import { describeInjectionFindings, scanDiffForInjection } from "./injection.js";
import { log } from "./log.js";
import { detectProjectType } from "./project.js";
import { publishReview } from "./review-publication.js";
import { executeRecipe, executeRecipeDetailed, type RouterOptions, type SecondOpinionPreferences } from "./run.js";
import { analyzeTestDelta, describeTestDelta } from "./test-delta.js";
import { analyzeTestWeakness, describeTestWeakening } from "./test-weakening.js";

interface ReviewOptions {
  userContext?: string;
  baseline: boolean;
  updateBaseline: boolean;
  publication: Parameters<typeof publishReview>[4];
  interactive: boolean;
  requireTests: boolean;
  forbidWeakening: boolean;
  failOnSecrets: boolean;
  noSecretScan: boolean;
  router: RouterOptions;
  secondOpinion: SecondOpinionPreferences;
}

interface ReviewOutput {
  chooseHidden(findings: AnalysisFinding[]): Promise<AnalysisFinding[] | undefined>;
  writeText(text: string): void;
  writeSarif(findings: AnalysisFinding[]): void;
}

export async function reviewDiff(data: DiffData, ctx: CommandContext, options: ReviewOptions, output: ReviewOutput): Promise<number> {
  if (!data.diff.trim()) {
    log.info("Изменений нет — анализировать нечего.");
    return 0;
  }

  const { additionalContext, testGap, weakenedTests, meta } = prepareReview(data, options.userContext);
  const testPolicy = { requireTests: options.requireTests, forbidWeakening: options.forbidWeakening, testGap, weakenedTests };
  const baseline = options.baseline || options.updateBaseline ? loadBaseline(ctx.cwd) : undefined;
  if (options.baseline && baseline && baseline.count === 0) {
    log.warn("Baseline пуст или не найден (.oc-pilot/baseline.json).");
  }

  const payload = {
    recipe: "review" as const,
    projectType: detectProjectType(ctx.cwd, data.changedFiles),
    additionalContext,
    diff: data.payloadDiff,
    secretFindings: data.findings,
    changedFiles: data.changedFiles,
    failOnSecrets: options.failOnSecrets,
    noSecretScan: options.noSecretScan,
    baseline: baseline ? [...baseline.fingerprints] : undefined,
    meta,
  };

  const capture = ctx.flags.format === "sarif";
  const publish = Boolean(options.publication.github || options.publication.gitlab);
  const recipeOptions = { router: options.router, secondOpinion: options.secondOpinion };
  if (!capture && !options.updateBaseline && !publish && !options.interactive) {
    const code = await executeRecipe(payload, ctx, recipeOptions);
    return applyReviewTestPolicy(code, testPolicy);
  }

  const runCtx = capture ? { ...ctx, flags: { ...ctx.flags, json: false, output: undefined } } : ctx;
  const execution = await executeRecipeDetailed(payload, runCtx, {
    ...recipeOptions,
    capture: capture || options.interactive,
  });
  if (ctx.flags.dryRun) return execution.exitCode;

  const rawFindings = execution.analysis ? parseFindings(execution.analysis) : [];
  if (options.updateBaseline) {
    const written = writeBaseline(ctx.cwd, rawFindings);
    log.success(`Baseline обновлён: находок ${written.count} → ${written.path}`);
    return 0;
  }

  if (options.interactive) {
    const analysis = execution.analysis ?? "";
    const chosen = await output.chooseHidden(rawFindings.slice(0, 30));
    if (!chosen) {
      output.writeText(analysis);
      return execution.exitCode;
    }
    const { findings, text } = applyInteractiveReviewBaseline(ctx.cwd, analysis, rawFindings, chosen);
    output.writeText(text);
    return interactiveReviewExitCode(findings, data.findings, payload.failOnSecrets, ctx.config.failOn);
  }

  const filtered = baseline && baseline.count > 0 ? filterFindings(rawFindings, baseline.fingerprints) : undefined;
  const findings = filtered?.kept ?? rawFindings;
  if (capture) output.writeSarif(findings);
  if (publish) await publishReview(ctx.cwd, data.diff, findings, filtered?.knownCount ?? 0, options.publication);

  return applyReviewTestPolicy(execution.exitCode, testPolicy);
}

export function prepareReview(data: DiffData, userContext?: string) {
  const parts = [
    `DIFF_SOURCE: ${describeDiffSource(data.source)}`,
    `DIFF_STATS: ${data.stats.files} файл(ов), +${data.stats.additions} / -${data.stats.deletions}`,
  ];

  if (data.untracked.length > 0) {
    parts.push(`UNTRACKED_FILES (в diff):\n${data.untracked.map((file) => `- ${file}`).join("\n")}`);
  }

  const depFindings = analyzeDependencyChanges(data.diff);
  if (depFindings.length > 0) {
    parts.push(`DEPENDENCY_CHANGES (проверь риски перед одобрением):\n${describeDependencyFindings(depFindings)}`);
    log.warn(`Зависимости: подозрительных изменений ${depFindings.length}.`);
  }

  const testDelta = analyzeTestDelta(data.changedFiles, data.diff);
  if (testDelta.gap) {
    parts.push(`TEST_COVERAGE_HINT: ${describeTestDelta(testDelta)} — обдумай, нужны ли тесты/обновления тестов.`);
    log.warn(describeTestDelta(testDelta));
  }

  const testWeakness = analyzeTestWeakness(data.diff);
  if (testWeakness.length > 0) {
    parts.push(`TEST_WEAKENING (похоже, тесты ослаблены вместо починки кода):\n${describeTestWeakening(testWeakness)}`);
    log.warn(`Ослабление тестов: подозрительных мест ${testWeakness.length}.`);
  }

  const injectionFindings = scanDiffForInjection(data.diff);
  if (injectionFindings.length > 0) {
    parts.push(
      `PROMPT_INJECTION_RISKS (строки похожи на инструкции для ИИ — провери источник):\n${describeInjectionFindings(injectionFindings)}`,
    );
    log.warn(`Возможные prompt-injection маркеры: ${injectionFindings.length}.`);
  }

  if (userContext && userContext.trim()) {
    parts.push(`USER_CONTEXT:\n${userContext.trim()}`);
  }

  return {
    additionalContext: parts.join("\n\n"),
    testGap: testDelta.gap,
    weakenedTests: testWeakness.length > 0,
    meta: {
      source: data.source,
      ...(depFindings.length > 0
        ? { dependencies: { risky: depFindings.filter((finding) => finding.risks.length > 1).length } }
        : {}),
      ...(testDelta.gap
        ? { testDelta: { addedCodeLines: testDelta.addedCodeLines, codeFiles: testDelta.codeFiles.length } }
        : {}),
      ...(testWeakness.length > 0 ? { testWeakening: testWeakness.length } : {}),
      ...(injectionFindings.length > 0 ? { injection: injectionFindings.length } : {}),
    },
  };
}

export function applyInteractiveReviewBaseline(
  cwd: string,
  text: string,
  findings: AnalysisFinding[],
  chosen: AnalysisFinding[],
): { text: string; findings: AnalysisFinding[] } {
  if (chosen.length === 0) return { text, findings };

  appendToBaseline(cwd, chosen);
  log.success(`Baseline пополнен: находок ${chosen.length} — будущие прогоны их скроют.`);
  const known = new Set(chosen.map((finding) => findingFingerprint(finding)));
  return { findings: filterFindings(findings, known).kept, text: filterAnalysisText(text, known) };
}

export function interactiveReviewExitCode(
  findings: AnalysisFinding[],
  secretFindings: DiffData["findings"],
  failOnSecrets: boolean,
  failOn: FailOn,
): number {
  const blocked =
    (failOnSecrets && secretFindings.some((finding) => finding.severity === "critical")) ||
    shouldFail(findings, failOn);
  return blocked ? 3 : 0;
}

export function applyReviewTestPolicy(
  exitCode: number,
  checks: { requireTests: boolean; forbidWeakening: boolean; testGap: boolean; weakenedTests: boolean },
): number {
  if (exitCode !== 0) return exitCode;
  if (checks.requireTests && checks.testGap) {
    log.warn("--require-tests: логика изменена без тестов.");
    return 3;
  }
  if (checks.forbidWeakening && checks.weakenedTests) {
    log.warn("--no-test-weakening: тесты ослаблены, а не починены.");
    return 3;
  }
  return exitCode;
}
