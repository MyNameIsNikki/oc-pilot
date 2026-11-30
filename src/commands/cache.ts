import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { CACHE_MAX_BYTES, cacheStats, clearCache, pruneCacheWithStats } from "../core/cache.js";
import { PilotError } from "../core/errors.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString } from "../core/parse.js";

const OPTIONS: OptionSpec = withCommon({
  stats: { type: "boolean" },
  prune: { type: "boolean" },
  clear: { type: "boolean" },
});

const HELP = `Использование:
  oc-pilot cache [опции]
  oc-pilot cache prune [опции]

Управление кешем ответов движка (engine=openai). Кеш лежит в
.git/oc-pilot/cache, ключ — хеш промпта и модели, TTL — cacheTtlSeconds.
При записи кеш сокращается до 50 МиБ; записи хранятся не более 14 дней.

Без опций печатает статистику.

Опции:
      --stats            Показать статистику кеша (по умолчанию)
      --prune            То же, что cache prune: удалить просроченные и лишние записи
      --clear            Удалить все записи кеша
${COMMON_HELP}

Примеры:
  oc-pilot cache
  oc-pilot cache prune
  oc-pilot cache --clear
`;

export async function runCache(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }
  if (positionals.length > 1 || (positionals.length === 1 && positionals[0] !== "prune")) {
    throw new PilotError("Неизвестная подкоманда cache. Используйте cache --help.", { exitCode: 2 });
  }
  const prune = positionals[0] === "prune" || asBoolean(values, "prune");
  const clear = asBoolean(values, "clear");
  if (prune && clear) {
    throw new PilotError("Очистку prune нельзя совмещать с --clear.", { exitCode: 2 });
  }

  const rawCwd = asString(values, "cwd");
  const cwd = rawCwd ? resolve(process.cwd(), rawCwd) : process.cwd();
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
    throw new PilotError(`Директория не найдена: ${cwd}`, { exitCode: 2 });
  }

  if (clear) {
    const removed = clearCache(cwd);
    log.success(`Кеш очищен: удалено записей: ${removed}.`);
    return 0;
  }

  if (prune) {
    const { removed, freedBytes } = pruneCacheWithStats(cwd);
    log.success(`Кеш сокращён: удалено записей: ${removed}, освобождено байт: ${freedBytes}.`);
    return 0;
  }

  const stats = cacheStats(cwd);
  if (!stats) {
    log.info("Кеш недоступен: нет каталога .git/oc-pilot/cache.");
    return 0;
  }
  log.info(`Записей: ${stats.entries} · размер: ${stats.bytes} / ${CACHE_MAX_BYTES} байт · просрочено или повреждено: ${stats.expired}.`);
  log.detail("Путь: .git/oc-pilot/cache");
  return 0;
}
