import { getCliLocale, t } from "./core/i18n.js";

export interface CommandGroup {
  description: string;
  descriptionEn: string;
  commands: Readonly<Record<string, string>>;
  direct?: string;
}

export const COMMAND_GROUPS: Readonly<Record<string, CommandGroup>> = {
  check: { description: "Проверки изменений и готовности проекта", descriptionEn: "Change and project readiness checks", commands: {
    preflight: "preflight", ratchet: "ratchet", review: "review", ready: "ready", receipt: "receipt", prove: "prove", intent: "intent", slop: "slop",
  } },
  fix: { description: "Исправления и восстановление", descriptionEn: "Fixes and recovery", direct: "fix", commands: {
    patch: "fix", restore: "restore",
  } },
  security: { description: "Статический аудит кода и зависимостей", descriptionEn: "Static code and dependency audit", commands: {
    scan: "scan", sast: "sast", authz: "authz", deps: "deps", injection: "injection",
  } },
  test: { description: "Генерация, проверка и покрытие тестов", descriptionEn: "Test generation, checks and coverage", commands: {
    gen: "test-gen", fix: "test-fix", guard: "test-guard", plan: "test-plan", coverage: "coverage", flaky: "flaky",
  } },
  arch: { description: "Границы модулей и архитектурные изменения", descriptionEn: "Module boundaries and architecture changes", commands: {
    boundaries: "boundaries", diff: "arch-diff", impact: "impact", contracts: "contract-drift",
  } },
  chaos: { description: "Локальные проверки устойчивости", descriptionEn: "Local resilience checks", commands: {
    butterfly: "butterfly", mutate: "mutate",
  } },
  mcp: { description: "Сервер, настройка и диагностика MCP", descriptionEn: "MCP server, setup and diagnostics", direct: "mcp", commands: {
    serve: "mcp", setup: "setup", doctor: "doctor", guard: "guard",
  } },
};

const LAB_NAMES = [
  "alien-dna", "apoptosis", "autopsy", "bankruptcy", "beacon", "blindfold", "bounty", "brag",
  "chronos", "cinema", "clairvoyant", "echo", "flight", "hemorrhage", "hyper-chamber", "intent",
  "mayday", "mirage", "mitosis", "oracle", "passport", "polygraph", "quarantine", "roast",
  "scalpel", "tribunal", "vaccine", "warden",
] as const;

export const LAB_GROUP: CommandGroup = {
  description: "Экспериментальные и специализированные команды",
  descriptionEn: "Experimental and specialized commands",
  commands: Object.fromEntries(LAB_NAMES.map((name) => [name, name])),
};

export function getCommandGroup(name: string): CommandGroup | undefined {
  if (name === "lab") return LAB_GROUP;
  return Object.hasOwn(COMMAND_GROUPS, name) ? COMMAND_GROUPS[name] : undefined;
}

export function getGroupCommand(group: CommandGroup, name: string): string | undefined {
  return Object.hasOwn(group.commands, name) ? group.commands[name] : undefined;
}

export function legacyLabNotice(name: string, interactive: boolean): string | undefined {
  if (!interactive || !getGroupCommand(LAB_GROUP, name)) return undefined;
  return t(
    `Примечание: oc-pilot ${name} пока работает; предпочтительный вызов: oc-pilot lab ${name}.\n`,
    `Note: oc-pilot ${name} still works; preferred invocation: oc-pilot lab ${name}.\n`,
  );
}

export function renderGroupHelp(name: string, group: CommandGroup): string {
  const entries = Object.entries(group.commands).map(([subcommand, command]) =>
    `  ${subcommand}${subcommand === command ? "" : ` (${command})`}`,
  );
  if (getCliLocale() === "en") {
    return [group.descriptionEn, "", `Usage: oc-pilot ${name} <subcommand> [options]`, "", ...entries,
      "", `Details: oc-pilot help ${name} <subcommand>`, ""].join("\n");
  }
  return [group.description, "", `Использование: oc-pilot ${name} <подкоманда> [опции]`, "", ...entries,
    "", `Подробности: oc-pilot help ${name} <подкоманда>`, ""].join("\n");
}
