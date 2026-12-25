#!/usr/bin/env node
import { COMMAND_GROUPS, getCommandGroup, getGroupCommand, legacyLabNotice, renderGroupHelp, type CommandGroup } from "./command-groups.js";
import { getCommandLoader } from "./command-registry.js";
import { PilotError, toPilotError } from "./core/errors.js";
import { getCliLocale, initCliLocale, t } from "./core/i18n.js";
import { log } from "./core/log.js";
import { COMMON_HELP, commonHelp } from "./core/options.js";
import { VERSION } from "./version.js";

function renderTopHelp(): string {
  if (getCliLocale() === "en") {
    return `oc-pilot ${VERSION} — code quality control for AI agents

Usage: oc-pilot <group> <subcommand> [options]

Command groups:
${Object.entries(COMMAND_GROUPS).map(([name, group]) => `  ${name.padEnd(10)}${group.descriptionEn}`).join("\n")}

Examples:
  oc-pilot check preflight --staged
  oc-pilot security scan --staged
  oc-pilot mcp doctor
  oc-pilot demo

Help: oc-pilot help <group> [subcommand]
Experimental and specialized commands: oc-pilot lab --help
All commands and legacy names: oc-pilot help all
Version: oc-pilot --version
`;
  }
  return `oc-pilot ${VERSION} — контроль качества кода от ИИ-агентов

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
}

const COMMAND_SUMMARIES_EN: ReadonlyArray<readonly [string, string]> = [
  ["review", "Git diff review: bugs, vulnerabilities, language idioms"],
  ["demo", "20-second demo: flight, checkpoint and claim proof"],
  ["metrics", "Log metrics: levels, exception types, durations"],
  ["test-fix", "Diagnose a test failure and make the minimal fix"],
  ["test-gen", "Generate tests for changed code and keep only passing ones"],
  ["test-guard", "Detect weakened tests: skips, removed assertions, matchers"],
  ["flaky", "Find flaky tests with repeated runs and comparison"],
  ["mutate", "Mutation testing: check that tests catch bugs"],
  ["fuzz", "Safe JIT fuzzing of exports from the diff"],
  ["bankruptcy", "Deterministic tech-debt forecast and bankruptcy date"],
  ["query", "Graph AQL query over code: find, where, select, count"],
  ["sandbox", "Run JS/ESM in node:vm with stubs and a timeout"],
  ["hivemind", "P2P agent network: ed25519, ECDH and encrypted TCP"],
  ["sast", "Deterministic SAST: injections, SSRF, path traversal, XSS"],
  ["authz", "Route check: authorization, IDOR, admin access"],
  ["fix", "Model patch, git apply and a test loop with rollback"],
  ["docgen", "Generate GoDoc/RustDoc/JSDoc/docstrings"],
  ["custom", "Free-form request to oc-pilot"],
  ["scan", "Offline secret scan of the diff (no LLM)"],
  ["deps", "Dependency audit: phantom imports, extra packages, lockfile"],
  ["ecosystem-verify", "Verify imports and new packages: invented APIs, fresh dependencies"],
  ["env-sync", "Environment variables from the diff vs .env and .env.example"],
  ["mock-leak", "Stubs and hardcode in production code: paths, tokens, if (true)"],
  ["coverage", "Coverage of changed lines: uncovered lines and a gate"],
  ["pack", "Build compact task context: signatures, relations, rules"],
  ["zoom-symbol", "Extract the full body of one symbol from a file"],
  ["contract-drift", "Contract drift: removed fields, types, consumers"],
  ["anti-regression", "Lines re-added that a human already deleted"],
  ["boundaries", "Layer boundaries: forbidden imports between modules"],
  ["test-plan", "Select tests affected by the change via the import graph"],
  ["compliance", "Signed commit audit manifest: receipt, checks, SBOM"],
  ["brag", "Local HTML page about the work: commits, runs, findings"],
  ["battle", "Two agents: Coder fixes, Hacker finds holes, until clean"],
  ["cleanup", "Cleanup plan: dependencies, slop, env, tests"],
  ["roast", "Roast the diff: a toxic senior with concrete complaints"],
  ["arch-diff", "Mermaid diagram of added and removed architecture links"],
  ["cinema", "Terminal timelapse of the session: commits, runs, findings"],
  ["bounty", "WANTED ASCII poster for the most problematic file"],
  ["autopsy", "Commit post-mortem: evidence, suspects and timeline"],
  ["echo", "SVG badges and optional anonymous stats upload"],
  ["invariants", "Project semantic invariants against the diff"],
  ["preflight", "Offline change check: secrets, dependencies, tests, slop"],
  ["honeypot", "Agent decoys: deploy, status, remove"],
  ["alien-dna", "Architecture DNA check: diff patterns vs HEAD"],
  ["hyper-chamber", "Simulate a year of runtime and find memory leaks"],
  ["butterfly", "Local chaos engineering for tests: 500, delays, broken JSON"],
  ["blindfold", "Obfuscate code and interrogate the model about hidden vulnerabilities"],
  ["skeptic", "Test the diff with an executable test: clean, bug or unfalsifiable"],
  ["antibody", "Learn SAST findings and catch them reappearing in the diff"],
  ["polygraph", "Check commit or PR claims against the real diff"],
  ["passport", "Provenance manifest: commit, files, agent, model and checks"],
  ["oracle", "Compare HEAD and diff behavior on one input corpus"],
  ["vaccine", "Turn a fixed bug into a regression test vaccine"],
  ["mitosis", "Split a large diff into small verifiable commits"],
  ["intent", "Check acceptance criteria against the diff and question requirements"],
  ["scalpel", "Minimal patch for a failing test and change blast radius"],
  ["mayday", "Find the first bad commit and prepare a safe rollback"],
  ["clairvoyant", "Predict affected tests and the minimal CI set"],
  ["hemorrhage", "Prove a performance regression on a benchmark"],
  ["cuckoo", "Audit capabilities of untrusted JS/ESM in a sandbox"],
  ["chronos", "File history: fixes, reverts, incidents and hotspot score"],
  ["flight", "Agent session black box: journal, checkpoints and chain verification"],
  ["beacon", "Signed commit check manifest for PR and CI"],
  ["quarantine", "Flaky tests with an owner and expiry so suppression is not forever"],
  ["mirage", "Record and replay fetch and time without network"],
  ["warden", "Repository policy as code: forbidden and required in the diff"],
  ["tribunal", "Three model reviewers and only consensus findings"],
  ["apoptosis", "Find senescent functions by @lifespan and remove them after tests"],
  ["injection", "Find prompt injection and hidden instructions in agent-facing text"],
  ["receipt", "Tests and preflight receipt bound to the commit"],
  ["prove", "One command, one proof: preflight, tests, receipt and proof.json artifact"],
  ["ratchet", "Compare the ratchet baseline with current findings; prune stale entries"],
  ["ready", "Assess repository readiness for AI agents"],
  ["commit", "Generate a commit message for staged changes (--apply commits)"],
  ["install-hook", "Install pre-commit/pre-push git hooks (preflight/review)"],
  ["restore", "Restore the working tree from a fix --apply snapshot"],
  ["cache", "Engine response cache: --stats, --prune, --clear"],
  ["stats", "Usage statistics: runs, cache, findings (--clear)"],
  ["day", "Agent activity summary for a period (--since)"],
  ["impact", "Show where symbols changed in the diff are used elsewhere"],
  ["explain", "Explain last review findings for a file:line"],
  ["reviewers", "Suggest reviewers from file history in the diff and CODEOWNERS"],
  ["replay", "Print the last saved review as text/json/sarif/md"],
  ["slop", "Slop Index 0-100: duplicates, dead code, churn and TODO graveyard"],
  ["setup", "Install the MCP server into Claude Code, Cursor, OpenCode, Codex, Gemini, DeepSeek Harness, VS Code"],
  ["doctor", "Check installation, engine, keys, git and MCP configs"],
  ["guard", "MCP coverage manifest: what is safe, what needs --allow-write"],
  ["mcp", "Start the MCP server (stdio or --http)"],
  ["init", "Create .oc-pilot.json"],
  ["version", "Show version"],
  ["help", "Show help"],
];

function renderFullHelp(): string {
  if (getCliLocale() !== "en") return FULL_HELP;
  return `oc-pilot ${VERSION} — AI review, test triage and documentation for agents

Usage:
  oc-pilot <command> [options]

Commands:
${COMMAND_SUMMARIES_EN.map(([name, text]) => `  ${name.padEnd(18)} ${text}`).join("\n")}

Global options:
${commonHelp()}

Examples:
  oc-pilot review
  oc-pilot review --base main --fail-on critical --fail-on-secrets
  oc-pilot review --no-repo-context
  oc-pilot preflight --staged
  oc-pilot preflight --staged --update-baseline
  oc-pilot ratchet status --staged
  oc-pilot prove --staged
  oc-pilot prove --verify .oc-pilot/proof.json
  oc-pilot receipt --staged
  oc-pilot docgen "src/**/*.ts" --symbol buildPrompt
  git diff | oc-pilot scan --stdin
  oc-pilot commit --apply
  oc-pilot custom "Find data races" --git-diff
  oc-pilot setup --all
  oc-pilot doctor
  oc-pilot replay --as md -o pr-comment.md
  oc-pilot review --engine openai --model deepseek-chat --base-url https://api.deepseek.com/v1
  oc-pilot mcp --cwd /path/to/project

Exit codes:
  0 — success
  1 — runtime error
  2 — argument error
  3 — policy (--fail-on-secrets / --fail-on / --strict)
`;
}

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

function withoutLangArgs(args: string[]): string[] {
  const result: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--lang") {
      index += 1;
      continue;
    }
    if (arg.startsWith("--lang=")) continue;
    result.push(arg);
  }
  return result;
}

async function main(argv: string[]): Promise<number> {
  initCliLocale(argv);
  const command = argv[0];

  if (!command) return (await import("./commands/hygiene.js")).runHygiene();

  if (command === "--help" || command === "-h" || command === "help") {
    const helpArgs = withoutLangArgs(argv.slice(1));
    if (command === "help" && helpArgs[0] === "all") {
      process.stdout.write(renderFullHelp());
      return 0;
    }
    const groupName = command === "help" ? helpArgs[0] : undefined;
    const group = groupName ? getCommandGroup(groupName) : undefined;
    if (groupName && group && (!group.direct || helpArgs[1])) {
      return runGroup(groupName, group, helpArgs[1] ? [helpArgs[1], "--help"] : []);
    }
    const load = command === "help" && helpArgs[0] ? getCommandLoader(helpArgs[0]) : undefined;
    if (load) {
      return (await load())(["--help"]);
    }
    process.stdout.write(renderTopHelp());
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
      throw new PilotError(t(`Неизвестная глобальная опция: ${command}`, `Unknown global option: ${command}`), {
        hint: t("Сначала укажите команду, например: oc-pilot review --help", "Specify a command first, e.g. oc-pilot review --help"),
        exitCode: 2,
      });
    }
    throw new PilotError(t(`Неизвестная команда: ${command}`, `Unknown command: ${command}`), {
      hint: t(
        "Доступные команды: review, reviewers, test-fix, test-gen, test-guard, flaky, mutate, fuzz, bankruptcy, query, sandbox, hivemind, sast, authz, fix, docgen, custom, scan, deps, ecosystem-verify, env-sync, mock-leak, coverage, pack, zoom-symbol, contract-drift, anti-regression, boundaries, test-plan, compliance, brag, battle, cleanup, arch-diff, roast, cinema, bounty, autopsy, echo, invariants, preflight, honeypot, alien-dna, hyper-chamber, butterfly, blindfold, skeptic, antibody, polygraph, passport, oracle, vaccine, mitosis, intent, scalpel, mayday, clairvoyant, hemorrhage, cuckoo, chronos, flight, beacon, quarantine, mirage, warden, tribunal, apoptosis, injection, receipt, prove, ready, commit, install-hook, restore, cache, stats, day, impact, explain, replay, slop, setup, doctor, guard, mcp, demo, metrics, init.",
        "Available commands: review, reviewers, test-fix, test-gen, test-guard, flaky, mutate, fuzz, bankruptcy, query, sandbox, hivemind, sast, authz, fix, docgen, custom, scan, deps, ecosystem-verify, env-sync, mock-leak, coverage, pack, zoom-symbol, contract-drift, anti-regression, boundaries, test-plan, compliance, brag, battle, cleanup, arch-diff, roast, cinema, bounty, autopsy, echo, invariants, preflight, honeypot, alien-dna, hyper-chamber, butterfly, blindfold, skeptic, antibody, polygraph, passport, oracle, vaccine, mitosis, intent, scalpel, mayday, clairvoyant, hemorrhage, cuckoo, chronos, flight, beacon, quarantine, mirage, warden, tribunal, apoptosis, injection, receipt, prove, ready, commit, install-hook, restore, cache, stats, day, impact, explain, replay, slop, setup, doctor, guard, mcp, demo, metrics, init.",
      ),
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
  if (subcommand === "help" || (subcommand !== "--lang" && !group.direct && (!subcommand || subcommand === "--help" || subcommand === "-h"))) {
    process.stdout.write(renderGroupHelp(name, group));
    return 0;
  }
  if (subcommand === "--lang" || subcommand?.startsWith("--lang=")) {
    process.stdout.write(renderGroupHelp(name, group));
    return 0;
  }
  if (group.direct) return (await getCommandLoader(group.direct)!())(args);
  throw new PilotError(t(`Неизвестная команда: ${name} ${subcommand}`, `Unknown command: ${name} ${subcommand}`), {
    hint: t(`Доступные подкоманды: oc-pilot help ${name}`, `Available subcommands: oc-pilot help ${name}`),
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
