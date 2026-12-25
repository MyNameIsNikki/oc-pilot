import { PilotError } from "./errors.js";
import { t } from "./i18n.js";

export type ArgsValues = Record<string, string | boolean | (string | boolean)[] | undefined>;

export function asString(values: ArgsValues, key: string): string | undefined {
  const value = values[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new PilotError(t(`Опция --${key} ожидает значение`, `Option --${key} expects a value`), { exitCode: 2 });
  }
  return value;
}

export function asBoolean(values: ArgsValues, key: string): boolean {
  return values[key] === true;
}

export function parseSize(raw: string, flag: string): number {
  const match = /^(\d+(?:[.,]\d+)?)\s*(b|k|kb|kib|m|mb|mib)?$/i.exec(raw.trim());
  if (!match) {
    throw new PilotError(t(`Некорректное значение --${flag}: ${raw}`, `Invalid value for --${flag}: ${raw}`), {
      hint: t("Используйте число с суффиксом k или m, например 120k.", "Use a number with a k or m suffix, e.g. 120k."),
      exitCode: 2,
    });
  }
  const value = Number(match[1]!.replace(",", "."));
  const unit = (match[2] ?? "b").toLowerCase();
  const multiplier = unit === "m" || unit === "mb" || unit === "mib" ? 1_000_000 : unit === "b" ? 1 : 1_000;
  const result = Math.round(value * multiplier);
  if (!Number.isFinite(result) || result < 1) {
    throw new PilotError(t(`Некорректное значение --${flag}: ${raw}`, `Invalid value for --${flag}: ${raw}`), { exitCode: 2 });
  }
  return result;
}

export function parseSeconds(raw: string, flag: string): number {
  const match = /^(\d+(?:[.,]\d+)?)\s*(s|sec|m|min)?$/i.exec(raw.trim());
  if (!match) {
    throw new PilotError(t(`Некорректное значение --${flag}: ${raw}`, `Invalid value for --${flag}: ${raw}`), {
      hint: t("Используйте секунды (300) или длительность (5m).", "Use seconds (300) or a duration (5m)."),
      exitCode: 2,
    });
  }
  const value = Number(match[1]!.replace(",", "."));
  const unit = (match[2] ?? "s").toLowerCase();
  const seconds = unit === "m" || unit === "min" ? value * 60 : value;
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new PilotError(t(`Некорректное значение --${flag}: ${raw}`, `Invalid value for --${flag}: ${raw}`), { exitCode: 2 });
  }
  return Math.round(seconds);
}

export function parsePositiveInt(raw: string, flag: string, max = Number.MAX_SAFE_INTEGER): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0 || value > max) {
    throw new PilotError(t(`Некорректное значение --${flag}: ${raw}`, `Invalid value for --${flag}: ${raw}`), { exitCode: 2 });
  }
  return value;
}
