import { resolve } from "node:path";
import { asBoolean, asString } from "../core/parse.js";
import { collectMetrics, renderMetrics } from "../core/metrics.js";
import { writeOutput } from "../core/io.js";
import { parseCommandArgs, type OptionSpec } from "../core/options.js";
import { PilotError } from "../core/errors.js";

const OPTIONS: OptionSpec = {
  logs: { type: "string" },
  "exception-types": { type: "string" },
  cwd: { type: "string", short: "C" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

const HELP = `Использование:
  oc-pilot metrics --logs <файл|каталог> [опции]

Считает агрегированные метрики по логам: уровни, типы исключений и
длительности. Сообщения и стектрейсы не выводятся.

Опции:
      --logs <путь>         файл лога или каталог с логами
      --exception-types <список>  дополнительные типы исключений через запятую
  -C, --cwd <каталог>       база для относительного пути к логам
      --json                вывести метрики как JSON
  -h, --help                показать справку

Примеры:
  oc-pilot metrics --logs logs/
  oc-pilot metrics --logs app.log --json
`;

export function runMetrics(argv: string[]): number {
  const { values } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }
  const logsPath = asString(values, "logs");
  if (!logsPath) {
    throw new PilotError("Не указан путь к логам.", {
      hint: "Используйте: oc-pilot metrics --logs <файл|каталог>.",
      exitCode: 2,
    });
  }
  const customTypes = asString(values, "exception-types")?.split(",").map((type) => type.trim());
  const result = collectMetrics(resolve(asString(values, "cwd") ?? process.cwd(), logsPath), customTypes);
  writeOutput(
    asBoolean(values, "json") ? JSON.stringify(result, null, 2) : renderMetrics(result),
  );
  return 0;
}
