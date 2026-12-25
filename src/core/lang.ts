import type { PromptLang } from "../types.js";
import { PilotError } from "./errors.js";
import { t } from "./i18n.js";

export const PROMPT_LANGS: PromptLang[] = ["en", "ru"];

export function isPromptLang(value: string): value is PromptLang {
  return value === "en" || value === "ru";
}

export function normalizePromptLang(value: string): PromptLang | undefined {
  const normalized = value.trim().toLowerCase();
  if (isPromptLang(normalized)) return normalized;
  if (normalized === "english") return "en";
  if (normalized === "russian" || normalized === "рус") return "ru";
  return undefined;
}

export function parsePromptLang(value: string, source = "--lang"): PromptLang {
  const parsed = normalizePromptLang(value);
  if (parsed !== undefined) return parsed;
  throw new PilotError(t(`Некорректное значение ${source}: ${value}`, `Invalid value for ${source}: ${value}`), {
    hint: t(`Допустимо: ${PROMPT_LANGS.join(", ")}.`, `Allowed values: ${PROMPT_LANGS.join(", ")}.`),
    exitCode: 2,
  });
}
