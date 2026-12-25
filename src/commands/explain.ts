import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { AnalysisFinding } from "../types.js";
import { PilotError } from "../core/errors.js";
import { severityLabel } from "../core/findings.js";
import { getCliLocale, t } from "../core/i18n.js";
import { writeOutput } from "../core/io.js";
import { loadLastReview, matchFindings, parseTarget } from "../core/last-review.js";
import { log } from "../core/log.js";
import { COMMON_HELP, commonHelp, parseCommandArgs, resolveContext, withCommon } from "../core/options.js";
import { asString } from "../core/parse.js";
import { SCHEMA_VERSION } from "../core/schema.js";
import { scanText } from "../core/secrets.js";

const OPTIONS = withCommon({});

const HELP = `oc-pilot explain — показать, что именно нашло последнее ревью

Использование:
  oc-pilot explain <файл:строка>   объяснить находки для места в коде
  oc-pilot explain                 перечислить все находки последнего ревью

Результат берётся из .git/oc-pilot/last-review.json: файл пишет команда
review при каждом прогоне и он не попадает в рабочее дерево.

Опции:
${COMMON_HELP}      -h, --help          Показать эту справку

Примеры:
  oc-pilot explain src/wallet.ts:42
  oc-pilot explain --json
`;

function helpText(): string {
  if (getCliLocale() !== "en") return HELP;
  return `oc-pilot explain — show what the last review found

Usage:
  oc-pilot explain <file:line>   explain findings for a code location
  oc-pilot explain               list all findings from the last review

The data comes from .git/oc-pilot/last-review.json: the review command
writes it on every run and it never enters the working tree.

Options:
${commonHelp()}      -h, --help          Show this help

Examples:
  oc-pilot explain src/wallet.ts:42
  oc-pilot explain --json
`;
}

function readSnippet(cwd: string, file: string, line: number, radius = 2): string[] {
  const root = resolve(cwd);
  const absolute = resolve(root, file);
  if (!absolute.startsWith(`${root}${sep}`) && absolute !== root) return [];
  if (!existsSync(absolute)) return [];
  try {
    if (!statSync(absolute).isFile()) return [];
    const lines = readFileSync(absolute, "utf8").split(/\r?\n/);
    const from = Math.max(1, line - radius);
    const to = Math.min(lines.length, line + radius);
    const out: string[] = [];
    for (let index = from; index <= to; index += 1) {
      const raw = lines[index - 1] ?? "";
      const redacted = scanText(raw, file).redacted;
      out.push(`${index === line ? ">" : " "} ${String(index).padStart(4, " ")} ${redacted}`);
    }
    return out;
  } catch {
    return [];
  }
}

function renderFinding(finding: AnalysisFinding): string {
  const where = finding.location ? ` ${finding.location}` : "";
  return `${severityLabel(finding.severity)}${where} — ${finding.text}`;
}

export async function runExplain(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (values.help) {
    process.stdout.write(helpText());
    return 0;
  }

  const ctx = resolveContext(values);
  const review = loadLastReview(ctx.cwd);
  if (!review) {
    log.error(t(
      "Нет сохранённого ревью: сначала запустите oc-pilot review.",
      "No saved review: run oc-pilot review first.",
    ));
    return 1;
  }

  if (positionals.length > 1) {
    throw new PilotError(t(
      "explain принимает один аргумент вида файл:строка",
      "explain accepts one file:line argument",
    ), { exitCode: 2 });
  }

  const targetValue = positionals[0] ?? asString(values, "target");
  const target = targetValue ? parseTarget(targetValue) : undefined;
  if (targetValue && !target) {
    throw new PilotError(t(`Не удалось разобрать «${targetValue}»`, `Could not parse "${targetValue}"`), {
      hint: t("Ожидается путь и строка, например src/wallet.ts:42", "Expected a path and line, e.g. src/wallet.ts:42"),
      exitCode: 2,
    });
  }

  const findings = target ? matchFindings(review.findings, target) : review.findings.slice(0, 20);

  if (ctx.flags.json) {
    const payload = {
      schemaVersion: SCHEMA_VERSION,
      createdAt: review.createdAt,
      recipe: review.recipe,
      model: review.model ?? null,
      target: target ?? null,
      findings,
    };
    writeOutput(JSON.stringify(payload, null, 2), ctx.flags.output);
    return 0;
  }

  if (findings.length === 0) {
    log.info(target
      ? t(
          `Находок не найдено для ${target.file}:${target.line}. Последнее ревью: ${review.createdAt}.`,
          `No findings for ${target.file}:${target.line}. Last review: ${review.createdAt}.`,
        )
      : t(
          `Находок не найдено. Последнее ревью: ${review.createdAt}.`,
          `No findings. Last review: ${review.createdAt}.`,
        ));
    return 0;
  }

  const header = target
    ? t(`Находки для ${target.file}:${target.line}`, `Findings for ${target.file}:${target.line}`)
    : t(`Находки последнего ревью (${review.createdAt})`, `Findings from the last review (${review.createdAt})`);
  const lines = [header, ""];
  for (const finding of findings) lines.push(`- ${renderFinding(finding)}`);

  if (target) {
    const snippet = readSnippet(ctx.cwd, target.file, target.line);
    if (snippet.length > 0) {
      lines.push("", t("Код:", "Code:"), ...snippet);
    } else {
      lines.push("", t("Файл не найден в рабочем дереве — показаны только находки.", "File not found in the working tree — showing findings only."));
    }
  }

  writeOutput(lines.join("\n"), ctx.flags.output);
  return 0;
}
