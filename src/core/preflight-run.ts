import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { auditDependencies, type DepSeverity } from "./deps-health.js";
import { authzFingerprint, loadFindingsBaseline, sastFingerprint } from "./findings-baseline.js";
import type { DiffData } from "./diff-source.js";
import { log } from "./log.js";
import { t } from "./i18n.js";
import {
  buildPreflightReport,
  scopeDependencyIssues,
  type PreflightCheckId,
  type PreflightInput,
  type PreflightReport,
} from "./preflight.js";
import { scanSource, type SastFinding, type SastSeverity } from "./sast.js";
import { scanAuthzSource, type AuthzFinding, type AuthzSeverity } from "./authz.js";
import { analyzeAgainst } from "./slop/index.js";
import { isCodeFile, isGeneratedPath, isTestFile } from "./slop/source.js";
import { detectHoneypotTriggers } from "./honeypot.js";
import { filterInjectionPaths, scanInjection } from "./injection.js";
import { analyzeTestWeakness } from "./test-weakening.js";

export interface CollectPreflightOptions {
  disabled?: PreflightCheckId[];
  depsGate?: DepSeverity;
  sastGate?: SastSeverity;
  authzGate?: AuthzSeverity;
  maxSlopDelta?: number;
  since?: string;
  /** Include test files in SAST/authz. Default: false, fixtures are noisy. */
  includeTests?: boolean;
  /** Scan injection only in changed files by default; widen with wholeRepo. */
  injectionWholeRepo?: boolean;
  injectionInclude?: string[];
  injectionExclude?: string[];
}

/**
 * Runs every offline preflight check against an already loaded diff.
 * Shared by the `preflight` and `receipt` commands so both report the same
 * verdict for the same working tree.
 */
export function collectPreflight(
  cwd: string,
  data: DiffData,
  options: CollectPreflightOptions = {},
): PreflightReport {
  return buildPreflightReport(collectPreflightInput(cwd, data, options));
}

export function collectPreflightInput(
  cwd: string,
  data: DiffData,
  options: CollectPreflightOptions,
): PreflightInput {
  const disabled = options.disabled ?? [];

  let deps: { audit: ReturnType<typeof auditDependencies>; issues: ReturnType<typeof scopeDependencyIssues> } | null = null;
  let depsSkip: string | undefined;
  if (!disabled.includes("deps")) {
    const audit = auditDependencies(cwd);
    if (!audit.supported) {
      const reason = audit.unsupportedReason ?? audit.packageName;
      depsSkip = t(`не поддерживается: ${reason}`, `not supported: ${reason}`);
    }
    deps = { audit, issues: scopeDependencyIssues(audit.issues, data.changedFiles, data.diff) };
  }

  let slop: { report: ReturnType<typeof analyzeAgainst>["current"]; delta: ReturnType<typeof analyzeAgainst>["delta"] } | null = null;
  let slopSkip: string | undefined;
  if (!disabled.includes("slop")) {
    const ref = options.since ?? "HEAD";
    try {
      const result = analyzeAgainst(cwd, ref, { blame: false, limit: 10 });
      slop = { report: result.current, delta: result.delta };
    } catch (error) {
      if (options.since !== undefined) throw error;
      slopSkip = t(`нет базы для сравнения (${ref})`, `no baseline to compare (${ref})`);
      log.detail(t(
        `Дельта slop недоступна: ${error instanceof Error ? error.message : String(error)}`,
        `Slop delta unavailable: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  }

  let sastBaseline = new Set<string>();
  let authzBaseline = new Set<string>();
  try {
    const baseline = loadFindingsBaseline(cwd);
    sastBaseline = new Set(baseline.baseline.sast);
    authzBaseline = new Set(baseline.baseline.authz);
  } catch (error) {
    log.warn(t(
      `Baseline не прочитан: ${error instanceof Error ? error.message : String(error)}`,
      `Findings baseline not read: ${error instanceof Error ? error.message : String(error)}`,
    ));
  }

  let sast: SastFinding[] | null = null;
  let sastSkip: string | undefined;
  if (!disabled.includes("sast")) {
    const files = data.changedFiles.filter(
      (file) =>
        isCodeFile(file) &&
        !isGeneratedPath(file) &&
        existsSync(join(cwd, file)) &&
        (options.includeTests === true || !isTestFile(file)),
    );
    if (files.length === 0) {
      sastSkip = t("нет изменённых файлов для анализа", "no changed files to analyze");
    } else {
      sast = [];
      for (const file of files) {
        const text = readFileSync(join(cwd, file), "utf8");
        sast.push(...scanSource(file, text).findings);
      }
      sast = sast.filter((finding) => !sastBaseline.has(sastFingerprint(finding)));
    }
  }

  let authz: AuthzFinding[] | null = null;
  let authzSkip: string | undefined;
  if (!disabled.includes("authz")) {
    const files = data.changedFiles.filter(
      (file) =>
        isCodeFile(file) &&
        !isGeneratedPath(file) &&
        existsSync(join(cwd, file)) &&
        (options.includeTests === true || !isTestFile(file)),
    );
    if (files.length === 0) {
      authzSkip = t("нет изменённых файлов для анализа", "no changed files to analyze");
    } else {
      authz = [];
      for (const file of files) {
        const text = readFileSync(join(cwd, file), "utf8");
        authz.push(...scanAuthzSource(file, text).findings);
      }
      authz = authz.filter((finding) => !authzBaseline.has(authzFingerprint(finding)));
    }
  }

  const includeFilters = options.injectionInclude && options.injectionInclude.length > 0 ? options.injectionInclude : undefined;
  const changedInjectionFiles = data.changedFiles.map((file) => relative(cwd, resolve(cwd, file)).split(sep).join("/"));
  const injectionInclude = options.injectionWholeRepo
    ? includeFilters
    : [...new Set([...changedInjectionFiles, ...(includeFilters ?? [])])];
  const injectionExclude = options.injectionExclude;
  const scopedInjectionFiles = injectionInclude === undefined ? undefined : filterInjectionPaths(injectionInclude, injectionExclude);
  return {
    diff: { source: data.source, stats: data.stats },
    secrets: disabled.includes("secrets") ? null : data.findings,
    sast,
    sastSkip,
    authz,
    authzSkip,
    deps,
    depsSkip,
    weaknesses: disabled.includes("tests") ? null : analyzeTestWeakness(data.diff),
    slop,
    slopSkip,
    honeypot: disabled.includes("honeypot") ? null : detectHoneypotTriggers(cwd, data.diff, data.changedFiles),
    injection: disabled.includes("injection") ? null : scopedInjectionFiles !== undefined && scopedInjectionFiles.length === 0
      ? {
        files: 0,
        skipped: 0,
        findings: [],
        counts: { high: 0, medium: 0, low: 0 },
        summary: t("В выбранном scope файлов нет.", "No files in the selected scope."),
        content: t(
          "Injection scan: 0 file(s), 0 finding(s)\nВ выбранном scope файлов нет.\n",
          "Injection scan: 0 file(s), 0 finding(s)\nNo files in the selected scope.\n",
        ),
      }
      : scanInjection(cwd, { include: injectionInclude, exclude: injectionExclude }),
    injectionScope: {
      mode: options.injectionWholeRepo ? "whole-repo" : "diff",
      include: includeFilters,
      exclude: injectionExclude,
    },
    disabled,
    depsGate: options.depsGate,
    sastGate: options.sastGate,
    authzGate: options.authzGate,
    maxSlopDelta: options.maxSlopDelta,
  };
}
