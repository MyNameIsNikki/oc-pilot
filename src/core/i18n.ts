import { normalizePromptLang } from "./lang.js";

export type CliLocale = "ru" | "en";

let locale: CliLocale = "ru";

export function getCliLocale(): CliLocale {
  return locale;
}

export function setCliLocale(next: CliLocale): void {
  locale = next;
}

/** Pick the Russian or English variant for CLI-facing text. Russian is the default. */
export function t(ru: string, en: string): string {
  return locale === "en" ? en : ru;
}

/**
 * Detect the CLI locale before argument parsing: an explicit `--lang` flag on the
 * command line wins over OC_PILOT_LANG. Invalid values fall back to Russian and are
 * reported later by parsePromptLang when the command actually parses them.
 */
export function initCliLocale(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): CliLocale {
  let raw: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--") break;
    if (arg === "--lang") {
      raw = argv[index + 1];
      break;
    }
    if (arg.startsWith("--lang=")) {
      raw = arg.slice("--lang=".length);
      break;
    }
  }
  if (raw === undefined) raw = env.OC_PILOT_LANG;
  locale = raw !== undefined ? (normalizePromptLang(raw) ?? "ru") : "ru";
  return locale;
}
