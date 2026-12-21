#!/usr/bin/env node
import { COMMAND_GROUPS, getCommandGroup, getGroupCommand, legacyLabNotice, renderGroupHelp, type CommandGroup } from "./command-groups.js";
import { getCommandLoader } from "./command-registry.js";
import { PilotError, toPilotError } from "./core/errors.js";
import { log } from "./core/log.js";
import { COMMON_HELP } from "./core/options.js";
import { VERSION } from "./version.js";

const HELP = `oc-pilot ${VERSION} — контроль качества кода от ИИ-агентов

Использование: oc-pilot <группа> <подкоманда> [опции]

Группы команд:
${Object.entries(COMMAND_GROUPS).map(([name, group]) => `  ${name.padEnd(10)}${group.description}`).join("\n")}

Примеры:
  oc-pilot check preflight --staged
  oc-pilot security scan --staged
  oc-pilot mcp doctor
  oc-pilot demo

Справка: oc-pilot help <группа> [подкоманда]
Экспериментальные и специализированные команды: oc-pilot lab --help
Все команды и прежние имена: oc-pilot help all
Версия: oc-pilot --version
`;

const FULL_HELP = `oc-pilot ${VERSION} — AI-ревью, разбор тестов и документация для агентов

Использование:
  oc-pilot <команда> [опции]

Команды:
  review      Ревью git-diff: баги, уязвимости, идиомы языка
  demo        Демо за 20 секунд: полёт, чекпоинт и доказательство claim
  metrics     Метрики по логам: уровни, типы исключений, длительности
  test-fix    Разбор падения тестов и минимальный фикс
  test-gen    Сгенерировать тесты на изменённый код и оставить только зелёные
  test-guard  Найти ослабление тестов: skip, удалённые проверки, матчеры
  flaky       Найти нестабильные тесты: несколько прогонов и сравнение
  mutate      Мутационное тестирование: проверить, что тесты ловят баги
  fuzz        Безопасный JIT-фаззинг экспортов из diff
  bankruptcy  Детерминированный прогноз техдолга и дата банкротства
  query       Графовый AQL-запрос к коду: find, where, select, count
  sandbox     Запуск JS/ESM в node:vm с заглушками и таймаутом
  hivemind    P2P-сеть агентов: ed25519, ECDH и шифрованный TCP
  sast        Детерминированный SAST: инъекции, SSRF, path traversal, XSS
  authz       Проверка маршрутов: авторизация, IDOR, админ-доступ
  fix         Патч от модели, git apply и цикл тестов с откатом
  docgen      Генерация GoDoc/RustDoc/JSDoc/docstrings
  custom      Свободный запрос к oc-pilot
  scan        Офлайн-поиск секретов в diff (без LLM)
  deps        Аудит зависимостей: фантомные импорты, лишние пакеты, lockfile
  ecosystem-verify  Проверить импорты и новые пакеты: выдуманные API, свежие зависимости
  env-sync    Переменные окружения из diff против .env и .env.example
  mock-leak   Заглушки и хардкод в прод-коде: пути, токены, if (true)
  coverage    Покрытие изменённых строк: непокрытые строки и гейт
  pack        Собрать компактный контекст задачи: подписи, связи, правила
  zoom-symbol Достать полное тело одного символа из файла
  contract-drift  Дрейф контрактов: удалённые поля, типы, потребители
  anti-regression  Повторно добавленные строки, которые человек уже удалял
  boundaries  Границы слоёв: запрещённые импорты между модулями
  test-plan   Выбрать тесты, затронутые изменением, по графу импортов
  compliance  Подписанный аудит-манифест коммита: квитанция, проверки, SBOM
  brag        Локальная HTML-страница о работе: коммиты, запуски, находки
  battle      Два агента: Coder чинит, Hacker ищет дыры, до чистого состояния
  cleanup     План уборки: зависимости, slop, env, тесты
  roast       Прожарка diff: токсичный сеньор с конкретными претензиями
  arch-diff   Mermaid-схема добавленных и удалённых архитектурных связей
  cinema      Терминальный таймлапс сессии: коммиты, запуски, находки
  bounty      ASCII-плакат WANTED для самого проблемного файла
  autopsy     Разбор коммита: улики, подозреваемые и хронология
  echo        SVG-бейджи и опциональная анонимная отправка статистики
  invariants  Смысловые инварианты проекта против diff
  preflight   Офлайн-проверка изменения: секреты, зависимости, тесты, slop
  honeypot    Приманки для агентов: deploy, status, remove
  alien-dna   Проверка архитектурной ДНК: паттерны diff против HEAD
  hyper-chamber  Симуляция года работы и поиск утечек памяти
  butterfly    Локальный chaos engineering для тестов: 500, задержки, битый JSON
  blindfold    Обезличить код и допросить модель на скрытые уязвимости
  skeptic      Проверить diff исполняемым тестом: clean, bug или unfalsifiable
  antibody     Учить SAST-находки и ловить их повторное появление в diff
  polygraph    Проверить утверждения коммита или PR против реального diff
  passport     Манифест происхождения: коммит, файлы, агент, модель и проверки
  oracle       Сравнить поведение HEAD и diff на одном корпусе входов
  vaccine      Превратить исправленный баг в регрессионный тест-вакцину
  mitosis      Разбить большой diff на маленькие проверяемые коммиты
  intent       Проверить критерии приёмки против diff и допросить требования
  scalpel      Минимальный патч под падающий тест и blast radius изменений
  mayday       Найти первый плохой коммит и подготовить безопасный откат
  clairvoyant  Предсказать затронутые тесты и минимальный набор для CI
  hemorrhage   Доказать регрессию производительности на бенчмарке
  cuckoo       Аудит возможностей недоверенного JS/ESM в песочнице
  chronos      История файла: fixes, reverts, инциденты и hotspot score
  flight       Чёрный ящик агентской сессии: журнал, чекпоинты и проверка цепочки
  beacon       Подписанный манифест проверки коммита для PR и CI
  quarantine   Флейки с владельцем и сроком, чтобы подавление не стало вечным
  mirage       Записать и воспроизвести fetch и время без сети
  warden       Политика репозитория как код: запрещённое и обязательное в diff
  tribunal     Три модельных ревьюера и только консенсусные находки
  apoptosis   Найти сенесцентные функции по @lifespan и удалить их после тестов
  injection   Поиск prompt-injection и скрытых инструкций в тексте для агента
  receipt     Квитанция о тестах и preflight, привязанная к коммиту
  prove       Одна команда — одно доказательство: preflight, тесты, квитанция и артефакт proof.json
  ready       Оценить готовность репозитория к работе с ИИ-агентом
  commit      Сгенерировать commit-сообщение по staged (--apply — закоммитить)

  install-hook  Установить git-хуки pre-commit/pre-push (preflight/review)

  restore     Восстановить рабочее дерево из снимка fix --apply
  cache       Кеш ответов движка: --stats, --prune, --clear
  stats       Статистика использования: запуски, кеш, находки (--clear)
  day         Сводка активности агента за период (--since)
  impact      Показать, где ещё используются изменённые в diff символы
  explain     Объяснить находки последнего ревью для файла:строки
  reviewers   Предложить ревьюеров по истории файлов из diff и CODEOWNERS
  replay      Вывести последнее сохранённое ревью в text/json/sarif/md
  slop        Slop Index 0-100: дубликаты, мёртвый код, churn и TODO-кладбище
  setup       Установить MCP-сервер в Claude Code, Cursor, OpenCode, Codex, Gemini, DeepSeek Harness, VS Code
  doctor      Проверить установку, движок, ключи, git и MCP-конфиги
  guard       Манифест покрытия MCP: что безопасно, что требует --allow-write
  mcp         Запустить MCP-сервер (stdio или --http)
  init        Создать .oc-pilot.json
  version     Показать версию
  help        Показать помощь

Глобальные опции:
${COMMON_HELP}

Примеры:
  oc-pilot review
  oc-pilot review --base main --fail-on critical --fail-on-secrets
  oc-pilot review --no-repo-context
  oc-pilot fix --apply --command "go test ./..."
  oc-pilot test-fix --command "go test ./..."
  oc-pilot test-gen --staged --apply
  oc-pilot test-guard --staged --fail-on-weakening
  oc-pilot flaky --runs 5
  oc-pilot mutate --staged --min-score 80
  oc-pilot fuzz --duration 2s --memory-limit 128MB
  oc-pilot bankruptcy --history 30d --format json
  oc-pilot query "find(CallExpression).where(name, 'stripe').select(file, line)"
  oc-pilot sandbox run scripts/demo.mjs --timeout 500ms
  oc-pilot hivemind init
  oc-pilot coverage --staged --coverage-file coverage/lcov.info --fail-under 80
  oc-pilot env-sync --staged --fail-on-missing
  oc-pilot mock-leak --staged --fail-on-leak high
  oc-pilot pack "fix the login redirect" --staged --budget 12000
  oc-pilot pack --hologram --max-tokens 30000 --output context.md
  oc-pilot zoom-symbol src/core/pack.ts buildPack
  oc-pilot contract-drift --staged --fail-on-drift high
  oc-pilot anti-regression --staged --fail-on-regression
  oc-pilot boundaries --init
  oc-pilot boundaries --staged --fail-on-violation
  oc-pilot test-plan --staged --fail-on-uncovered
  oc-pilot compliance --sign --key receipt.key
  oc-pilot brag --since-days 30 --output brag.html
  oc-pilot battle "fix the retry logic" --apply --rounds 3
  oc-pilot cleanup --staged --fail-on-task high
  oc-pilot arch-diff --staged --fail-on-removed
  oc-pilot roast --staged --persona linus
  oc-pilot cinema --since-days 30 --output cinema.html
  oc-pilot bounty --limit 10 --since-days 90
  oc-pilot autopsy HEAD~1 --depth 10
  oc-pilot echo --name my-team --svg --output badges.svg
  oc-pilot invariants --staged --fail-on violation
  oc-pilot sast --staged --fail-on-issue high
  oc-pilot authz --staged
  oc-pilot deps --json
  oc-pilot ecosystem-verify --staged --fail-on-issue high
  oc-pilot preflight --staged
  oc-pilot honeypot deploy
  oc-pilot alien-dna --staged
  oc-pilot hyper-chamber run scripts/task.mjs
  oc-pilot butterfly --command "npm test"
  oc-pilot blindfold --file src/checkout.ts
  oc-pilot skeptic --staged
  oc-pilot antibody learn
  oc-pilot antibody scan --staged
  oc-pilot polygraph --commit HEAD
  oc-pilot passport write --commit HEAD --check preflight=pass
  oc-pilot oracle --command "node harness.mjs {input}" --input corpus.json --staged
  oc-pilot vaccine create --fix HEAD --context "что сломалось"
  oc-pilot mitosis plan --strategy type
  oc-pilot intent check --criteria docs/acceptance.md --staged
  oc-pilot scalpel --log test-failure.log --apply
  oc-pilot mayday bisect --good v1.2.0 --bad HEAD --command "npm test"
  oc-pilot clairvoyant --staged
  oc-pilot hemorrhage --command "node bench.mjs" --runs 10
  oc-pilot cuckoo dist/tool.mjs
  oc-pilot chronos src/auth.ts
  oc-pilot flight start --name "fix auth"
  oc-pilot beacon stamp --check tests=pass --key beacon.key
  oc-pilot quarantine add --test "auth flow" --owner alice --reason "race"
  oc-pilot mirage record --command "node test.mjs" --cassette cassettes/login.json
  oc-pilot warden check --staged
  oc-pilot tribunal --staged
  oc-pilot apoptosis scan --fail-on-senescent
  oc-pilot injection --fail-on medium
  oc-pilot receipt --staged
  oc-pilot prove --staged
  oc-pilot prove --base main --command "npm test" --sign --key receipt.key
  oc-pilot docgen "src/**/*.ts" --symbol buildPrompt
  git diff | oc-pilot scan --stdin
  oc-pilot commit --apply
  oc-pilot custom "Найди гонки данных" --git-diff
  oc-pilot setup --all
  oc-pilot setup --client claude --http https://example.com/mcp --token "$OC_PILOT_MCP_TOKEN"
  oc-pilot doctor
  oc-pilot reviewers --base main --limit 5
  oc-pilot replay --as md -o pr-comment.md
  oc-pilot slop --since origin/main --max-delta 10
  oc-pilot review --engine openai --model deepseek-chat --base-url https://api.deepseek.com/v1
  oc-pilot mcp --cwd /path/to/project

Коды возврата:
  0 — успех
  1 — ошибка выполнения
  2 — ошибка аргументов
  3 — политика (--fail-on-secrets / --fail-on / --strict)
`;

async function main(argv: string[]): Promise<number> {
  const command = argv[0];

  if (!command) return (await import("./commands/hygiene.js")).runHygiene();

  if (command === "--help" || command === "-h" || command === "help") {
    if (command === "help" && argv[1] === "all") {
      process.stdout.write(FULL_HELP);
      return 0;
    }
    const groupName = command === "help" ? argv[1] : undefined;
    const group = groupName ? getCommandGroup(groupName) : undefined;
    if (groupName && group && (!group.direct || argv[2])) {
      return runGroup(groupName, group, argv[2] ? [argv[2], "--help"] : []);
    }
    const load = command === "help" && argv[1] ? getCommandLoader(argv[1]) : undefined;
    if (load) {
      return (await load())(["--help"]);
    }
    process.stdout.write(HELP);
    return 0;
  }

  if (command === "--version" || command === "-v" || command === "version") {
    process.stdout.write(`oc-pilot ${VERSION}\n`);
    return 0;
  }

  const group = getCommandGroup(command);
  if (group) return runGroup(command, group, argv.slice(1));

  const load = getCommandLoader(command);
  if (!load) {
    if (command.startsWith("-")) {
      throw new PilotError(`Неизвестная глобальная опция: ${command}`, {
        hint: "Сначала укажите команду, например: oc-pilot review --help",
        exitCode: 2,
      });
    }
    throw new PilotError(`Неизвестная команда: ${command}`, {
      hint: "Доступные команды: review, reviewers, test-fix, test-gen, test-guard, flaky, mutate, fuzz, bankruptcy, query, sandbox, hivemind, sast, authz, fix, docgen, custom, scan, deps, ecosystem-verify, env-sync, mock-leak, coverage, pack, zoom-symbol, contract-drift, anti-regression, boundaries, test-plan, compliance, brag, battle, cleanup, arch-diff, roast, cinema, bounty, autopsy, echo, invariants, preflight, honeypot, alien-dna, hyper-chamber, butterfly, blindfold, skeptic, antibody, polygraph, passport, oracle, vaccine, mitosis, intent, scalpel, mayday, clairvoyant, hemorrhage, cuckoo, chronos, flight, beacon, quarantine, mirage, warden, tribunal, apoptosis, injection, receipt, prove, ready, commit, install-hook, restore, cache, stats, day, impact, explain, replay, slop, setup, doctor, guard, mcp, demo, metrics, init.",
      exitCode: 2,
    });
  }

  const notice = legacyLabNotice(command,
    Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY && !process.env.CI));
  if (notice) process.stderr.write(notice);
  return (await load())(argv.slice(1));
}

async function runGroup(name: string, group: CommandGroup, args: string[]): Promise<number> {
  const [subcommand] = args;
  const target = subcommand ? getGroupCommand(group, subcommand) : undefined;
  if (target) return (await getCommandLoader(target)!())(args.slice(1));
  if (subcommand === "help" || (!group.direct && (!subcommand || subcommand === "--help" || subcommand === "-h"))) {
    process.stdout.write(renderGroupHelp(name, group));
    return 0;
  }
  if (group.direct) return (await getCommandLoader(group.direct)!())(args);
  throw new PilotError(`Неизвестная команда: ${name} ${subcommand}`, {
    hint: `Доступные подкоманды: oc-pilot help ${name}`,
    exitCode: 2,
  });
}

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    const pilot = toPilotError(error);
    log.error(pilot.message);
    if (pilot.hint) {
      for (const line of pilot.hint.split(/\r?\n/)) log.detail(line);
    }
    if (!(error instanceof PilotError) && process.env.OC_PILOT_DEBUG) {
      process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    }
    process.exitCode = pilot.exitCode;
  });
