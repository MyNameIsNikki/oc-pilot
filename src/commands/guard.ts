import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PilotError } from "../core/errors.js";
import {
  buildManifest,
  checkCoverage,
  checkDeclaration,
  parseDeclaration,
  COVERAGE_PIN,
  type CoverageManifest,
  type DeclarationCheck,
} from "../core/guard.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString } from "../core/parse.js";
import { TOOL_CATALOG, TOOL_CATALOG_COMPACT } from "../mcp.js";
import { VERSION } from "../version.js";

const OPTIONS: OptionSpec = withCommon({
  check: { type: "boolean" },
  verify: { type: "string" },
  save: { type: "boolean" },
});

const HELP = `Использование:
  oc-pilot guard [--json] [--check] [--save]
  oc-pilot guard --verify <file> [--json]

Публикует манифест покрытия MCP-инструментов: для каждого инструмента видно,
безопасен ли вызов как есть (read), требует ли он --allow-write (write) или
зависит от аргументов (mixed). Манифест строится из тех же таблиц, по которым
сервер отказывает вызовам в read-only режиме, поэтому внешний файрвол может
доверять ему вместо догадок по описаниям и аннотациям.

Политики:
  read    все вызовы безопасны
  mixed   запись включают отдельные action или флаг
  write   любой вызов требует --allow-write

Сервер по умолчанию запускается в read-only; запись включает --allow-write.

Опции:
      --json              Напечатать манифест JSON с digest sha256
      --check             Проверить декларации и закреплённый манифест
      --save              Закрепить манифест в ${COVERAGE_PIN}
      --verify <file>     Сверить внешнюю декларацию с реальными гейтами
${COMMON_HELP}

Декларация для --verify — это JSON с массивом tools (как в guard --json) или
объектом tools, где имя инструмента отображается в политику, плюс необязательный
digest. Инструмент, объявленный read, но требующий записи, даёт ошибку;
излишне строгая запись и непокрытые инструменты — предупреждения.

--save фиксирует манифест в репозитории, чтобы файрвол и CI могли закрепить
покрытие. Если файл ${COVERAGE_PIN} существует, --check сверяет его с текущей
сборкой: устаревший или опасный манифест даёт код 1, пока его не обновят
командой guard --save.

Коды выхода:
  0  манифест согласован или декларация совпала
  1  декларации разошлись с гейтами, внешняя декларация опасна или закреплённый манифест устарел
  2  неверные аргументы или нечитаемая декларация

Примеры:
  oc-pilot guard
  oc-pilot guard --json
  oc-pilot guard --check
  oc-pilot guard --save
  oc-pilot guard --json > coverage.json
  oc-pilot guard --verify coverage.json`;

function summarize(manifest: CoverageManifest): string[] {
  const counts = { read: 0, mixed: 0, write: 0 };
  for (const tool of manifest.tools) counts[tool.policy] += 1;
  const confirms = manifest.tools.filter((tool) => tool.confirmAlways || tool.confirmActions.length > 0).length;
  return [
    `Инструментов: ${manifest.tools.length} · read: ${counts.read} · mixed: ${counts.mixed} · write: ${counts.write}`,
    `Подтверждение человека: ${confirms} инструмент(ов)`,
    `Профиль по умолчанию: compact · ${manifest.compactTools.length} инструмент(ов); остальные — --mcp-profile=full`,
    `Режим по умолчанию: read-only (${manifest.readOnlyByDefault ? "--allow-write включает запись" : "запись включена"})`,
    `Digest: ${manifest.digest}`,
    `Версия сервера: ${manifest.serverVersion}`,
  ];
}

export async function runGuard(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  if (positionals.length > 0) {
    throw new PilotError("Команда guard не принимает аргументов. Используйте guard --help.", { exitCode: 2 });
  }

  const ctx = resolveContext(values);
  const json = asBoolean(values, "json");
  const checkOnly = asBoolean(values, "check");
  const verifyPath = asString(values, "verify");
  const save = asBoolean(values, "save");
  if (save && (checkOnly || verifyPath !== undefined)) {
    throw new PilotError("Нельзя сочетать --save с --check или --verify.", { exitCode: 2 });
  }
  const manifest = buildManifest(TOOL_CATALOG, VERSION, TOOL_CATALOG_COMPACT.map((tool) => tool.name));
  const drift = checkCoverage(TOOL_CATALOG);

  if (drift.problems.length > 0) {
    if (json) {
      writeOutput(JSON.stringify({ ok: false, problems: drift.problems }, null, 2), ctx.flags.output);
    } else {
      for (const problem of drift.problems) log.error(problem);
      log.error("Декларации покрытия разошлись с гейтами записи; манифест не выпущен.");
    }
    return 1;
  }

  if (save) {
    const target = join(ctx.cwd, COVERAGE_PIN);
    try {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`);
    } catch (error) {
      throw new PilotError(`Не удалось сохранить манифест в ${COVERAGE_PIN}: ${(error as Error).message}`, {
        exitCode: 2,
      });
    }
    if (json) {
      writeOutput(
        JSON.stringify({ saved: COVERAGE_PIN, tools: manifest.tools.length, digest: manifest.digest }, null, 2),
        ctx.flags.output,
      );
    } else {
      log.success(`Манифест закреплён: ${COVERAGE_PIN}`);
      log.info(`Digest: ${manifest.digest}`);
    }
    return 0;
  }

  if (verifyPath !== undefined) {
    if (checkOnly) throw new PilotError("Нельзя сочетать --verify и --check.", { exitCode: 2 });
    let raw: string;
    try {
      raw = readFileSync(verifyPath, "utf8").replace(/^\uFEFF/, "");
    } catch (error) {
      throw new PilotError(`Не удалось прочитать декларацию ${verifyPath}: ${(error as Error).message}`, { exitCode: 2 });
    }
    let declaration;
    try {
      declaration = parseDeclaration(JSON.parse(raw));
    } catch (error) {
      throw new PilotError(`Некорректная декларация ${verifyPath}: ${(error as Error).message}`, { exitCode: 2 });
    }
    const result = checkDeclaration(declaration, manifest);
    if (!declaration.digest) {
      result.warnings.unshift("digest не указан: файрвол не сможет закрепить декларацию за сборкой сервера");
    }
    if (json) {
      writeOutput(JSON.stringify({ file: verifyPath, ...result }, null, 2), ctx.flags.output);
    } else {
      for (const warning of result.warnings) log.warn(warning);
      for (const problem of result.errors) log.error(problem);
      if (result.ok) {
        log.success(`Декларация совпала с реальными гейтами: ${result.checked} инструмент(ов).`);
      } else {
        log.error("Декларация опасна: файрвол пропустит вызовы, которые требуют --allow-write.");
      }
    }
    return result.ok ? 0 : 1;
  }

  if (checkOnly) {
    const pinPath = join(ctx.cwd, COVERAGE_PIN);
    let pinned: DeclarationCheck | undefined;
    if (existsSync(pinPath)) {
      let raw: string;
      try {
        raw = readFileSync(pinPath, "utf8").replace(/^\uFEFF/, "");
      } catch (error) {
        throw new PilotError(`Не удалось прочитать ${COVERAGE_PIN}: ${(error as Error).message}`, { exitCode: 2 });
      }
      let declaration;
      try {
        declaration = parseDeclaration(JSON.parse(raw));
      } catch (error) {
        throw new PilotError(`Некорректный закреплённый манифест ${COVERAGE_PIN}: ${(error as Error).message}`, {
          exitCode: 2,
        });
      }
      pinned = checkDeclaration(declaration, manifest);
    }
    const ok = pinned ? pinned.ok : true;
    if (json) {
      const report = pinned
        ? { ok, tools: manifest.tools.length, digest: manifest.digest, pinned: { file: COVERAGE_PIN, ...pinned } }
        : { ok, tools: manifest.tools.length, digest: manifest.digest };
      writeOutput(JSON.stringify(report, null, 2), ctx.flags.output);
    } else {
      if (pinned) {
        for (const warning of pinned.warnings) log.warn(warning);
        for (const problem of pinned.errors) log.error(problem);
      }
      if (ok) {
        log.success(`Декларации согласованы с гейтами: ${manifest.tools.length} инструмент(ов).`);
        if (pinned) log.success(`Закреплённый манифест совпадает: ${COVERAGE_PIN}`);
      } else {
        log.error(`Закреплённый манифест устарел или опасен: ${COVERAGE_PIN}; обновите его командой oc-pilot guard --save.`);
      }
    }
    return ok ? 0 : 1;
  }

  if (json) {
    writeOutput(JSON.stringify(manifest, null, 2), ctx.flags.output);
    return 0;
  }

  for (const line of summarize(manifest)) log.info(line);
  log.detail("Манифест для файрвола: oc-pilot guard --json");
  return 0;
}
