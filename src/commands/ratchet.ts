import { relative, resolve } from "node:path";
import { PilotError } from "../core/errors.js";
import { getCliLocale, t } from "../core/i18n.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { commonHelp, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString } from "../core/parse.js";
import {
  DEFAULT_RATCHET_PATH,
  RATCHET_KINDS,
  collectRatchetFingerprints,
  loadRatchetBaseline,
  saveRatchetBaseline,
  type RatchetFindings,
  type RatchetKind,
} from "../core/ratchet.js";
import { SCHEMA_VERSION } from "../core/schema.js";
import { PREFLIGHT_OPTION_SPEC, preflightHelp, runOfflinePreflight } from "./preflight-common.js";

const spec: OptionSpec = { ...PREFLIGHT_OPTION_SPEC };
delete spec["update-baseline"];
const OPTIONS: OptionSpec = withCommon({ ...spec, prune: { type: "boolean" } });

const HELP = `Использование:
  oc-pilot ratchet status [пути] [опции preflight] [--baseline <file>] [--prune]

Сравнивает ratchet baseline с текущими находками preflight: сколько записей
совпало, какие устарели и какие находки новые. Без --prune файл baseline
не изменяется. С --prune из baseline удаляются устаревшие записи; записи
проверок, которые в этом запуске не выполнялись, сохраняются.

Опции:
      --baseline <file>     путь к ratchet baseline (по умолчанию ${DEFAULT_RATCHET_PATH})
      --prune               перезаписать baseline, оставив только актуальные записи
${preflightHelp()}${commonHelp()}

Примеры:
  oc-pilot ratchet status --staged
  oc-pilot ratchet status --staged --json
  oc-pilot ratchet status --staged --prune
  oc-pilot ratchet status --base main --baseline .oc-pilot/ratchet.json`;

function helpText(): string {
  if (getCliLocale() !== "en") return HELP;
  return `Usage:
  oc-pilot ratchet status [paths] [preflight options] [--baseline <file>] [--prune]

Compares the ratchet baseline with current preflight findings: how many entries
match, which are stale and which findings are new. Without --prune the baseline
file is not modified. With --prune stale entries are removed from the baseline;
entries for checks that did not run in this invocation are preserved.

Options:
      --baseline <file>     ratchet baseline path (default ${DEFAULT_RATCHET_PATH})
      --prune               rewrite the baseline keeping only current entries
${preflightHelp()}${commonHelp()}

Examples:
  oc-pilot ratchet status --staged
  oc-pilot ratchet status --staged --json
  oc-pilot ratchet status --staged --prune
  oc-pilot ratchet status --base main --baseline .oc-pilot/ratchet.json`;
}

interface KindCounts {
  total: number;
  byKind: Record<RatchetKind, number>;
}

function countSets(sets: Record<RatchetKind, Set<string>>): KindCounts {
  const byKind = {} as Record<RatchetKind, number>;
  let total = 0;
  for (const kind of RATCHET_KINDS) {
    byKind[kind] = sets[kind].size;
    total += sets[kind].size;
  }
  return { total, byKind };
}

function shownPath(cwd: string, file: string): string {
  const abs = resolve(cwd, file);
  const rel = relative(resolve(cwd), abs);
  return rel && !rel.startsWith("..") && !rel.includes(":") ? rel.replace(/\\/g, "/") : file;
}

function formatKinds(label: string, counts: KindCounts): string {
  const parts = RATCHET_KINDS.filter((kind) => counts.byKind[kind] > 0).map((kind) => `${kind} ${counts.byKind[kind]}`);
  return `${label}: ${counts.total}${parts.length > 0 ? ` (${parts.join(", ")})` : ""}`;
}

export async function runRatchet(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(helpText());
    return 0;
  }
  if (positionals[0] !== "status") {
    throw new PilotError(t(
      "Команда ratchet поддерживает только подкоманду status",
      "The ratchet command only supports the status subcommand",
    ), {
      hint: t("Использование: oc-pilot ratchet status [опции]", "Usage: oc-pilot ratchet status [options]"),
      exitCode: 2,
    });
  }

  const ctx = resolveContext(values);
  const { input } = await runOfflinePreflight(ctx, values, positionals.slice(1), { ratchet: false, invariants: false });
  const baselineFile = asString(values, "baseline") ?? DEFAULT_RATCHET_PATH;
  const baseline = loadRatchetBaseline(ctx.cwd, baselineFile);
  const current = collectRatchetFingerprints(input);

  const scannedFlags: Record<RatchetKind, boolean> = {
    secrets: input.secrets !== null && input.secrets !== undefined,
    sast: input.sast !== null && input.sast !== undefined,
    authz: input.authz !== null && input.authz !== undefined,
    deps: input.deps !== null && input.deps !== undefined,
    tests: input.weaknesses !== null && input.weaknesses !== undefined,
    injection: input.injection !== null && input.injection !== undefined,
    honeypot: input.honeypot !== null && input.honeypot !== undefined,
  };
  const scanned = RATCHET_KINDS.filter((kind) => scannedFlags[kind]);

  const baselineSets = {} as Record<RatchetKind, Set<string>>;
  const currentSets = {} as Record<RatchetKind, Set<string>>;
  const matchedSets = {} as Record<RatchetKind, Set<string>>;
  const staleSets = {} as Record<RatchetKind, Set<string>>;
  const newSets = {} as Record<RatchetKind, Set<string>>;
  const kept: RatchetFindings = {} as RatchetFindings;
  for (const kind of RATCHET_KINDS) {
    const baseSet = new Set(baseline.findings[kind]);
    const curSet = new Set(scannedFlags[kind] ? current[kind] : []);
    baselineSets[kind] = baseSet;
    currentSets[kind] = curSet;
    const matched = new Set([...baseSet].filter((entry) => curSet.has(entry)));
    const stale = scannedFlags[kind] ? new Set([...baseSet].filter((entry) => !curSet.has(entry))) : new Set<string>();
    const fresh = new Set([...curSet].filter((entry) => !baseSet.has(entry)));
    matchedSets[kind] = matched;
    staleSets[kind] = stale;
    newSets[kind] = fresh;
    kept[kind] = [...(scannedFlags[kind] ? matched : baseSet)];
  }

  const entriesCounts = countSets(baselineSets);
  const currentCounts = countSets(currentSets);
  const matchedCounts = countSets(matchedSets);
  const staleCounts = countSets(staleSets);
  const newCounts = countSets(newSets);
  const pruned = asBoolean(values, "prune");
  let prune = { updated: false, removed: 0, remaining: entriesCounts.total };
  if (pruned) {
    const saved = saveRatchetBaseline(ctx.cwd, baselineFile, kept);
    prune = { updated: true, removed: staleCounts.total, remaining: RATCHET_KINDS.reduce((sum, kind) => sum + saved.baseline.findings[kind].length, 0) };
  }

  const shown = shownPath(ctx.cwd, baselineFile);
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    baseline: shown,
    version: baseline.version,
    createdAt: baseline.createdAt,
    pruned,
    scanned,
    entries: entriesCounts,
    current: currentCounts,
    matched: matchedCounts,
    stale: staleCounts,
    new: newCounts,
    prune,
  };

  const lines = getCliLocale() === "en"
    ? [
        `Baseline: ${shown} (created ${baseline.createdAt || "unknown"})`,
        formatKinds(pruned ? "Baseline entries before prune" : "Baseline entries", entriesCounts),
        formatKinds("Current findings", currentCounts),
        formatKinds("Matched", matchedCounts),
        formatKinds("Stale", staleCounts),
        formatKinds("New", newCounts),
        ...(pruned
          ? [`Baseline updated: removed ${prune.removed}, remaining ${prune.remaining}.`]
          : ["Baseline not modified: add --prune to remove stale entries."]),
      ]
    : [
        `Baseline: ${shown} (создан ${baseline.createdAt || "неизвестно"})`,
        formatKinds(pruned ? "Записей в baseline до prune" : "Записей в baseline", entriesCounts),
        formatKinds("Текущих находок", currentCounts),
        formatKinds("Совпало", matchedCounts),
        formatKinds("Устарело", staleCounts),
        formatKinds("Новых", newCounts),
        ...(pruned
          ? [`Baseline обновлён: удалено ${prune.removed}, осталось ${prune.remaining}.`]
          : ["Baseline не изменялся: добавьте --prune, чтобы удалить устаревшие записи."]),
      ];

  const text = ctx.flags.json ? `${JSON.stringify(payload, null, 2)}\n` : `${lines.join("\n")}\n`;
  const wrote = writeOutput(text, ctx.flags.output);
  if (wrote) log.success(t(`Отчёт сохранён: ${wrote}`, `Report saved: ${wrote}`));
  return 0;
}
