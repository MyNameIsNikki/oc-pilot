import type { DepSeverity } from "./deps-health.js";
import { PilotError } from "./errors.js";
import type { PreflightCheckId } from "./preflight.js";
import { getCliLocale, t } from "./i18n.js";

export type PolicyPresetName = "strict" | "startup" | "legacy" | "ci-fast";

export interface PolicyPreset {
  name: PolicyPresetName;
  description: string;
  descriptionEn: string;
  disabled: PreflightCheckId[];
  gate: DepSeverity;
  maxSlopDelta: number;
  includeTests: boolean;
}

export const POLICY_PRESETS: Readonly<Record<PolicyPresetName, PolicyPreset>> = {
  strict: {
    name: "strict",
    description: "все проверки, Slop Index не растёт, тестовые файлы тоже сканируются",
    descriptionEn: "all checks, Slop Index cannot grow, test files are scanned too",
    disabled: [],
    gate: "high",
    maxSlopDelta: 0,
    includeTests: true,
  },
  startup: {
    name: "startup",
    description: "все проверки, умеренный рост Slop Index до 25 пунктов",
    descriptionEn: "all checks, moderate Slop Index growth up to 25 points",
    disabled: [],
    gate: "high",
    maxSlopDelta: 25,
    includeTests: false,
  },
  legacy: {
    name: "legacy",
    description: "для старых репозиториев: без slop и honeypot, остальное по умолчанию",
    descriptionEn: "for older repositories: no slop or honeypot, everything else by default",
    disabled: ["slop", "honeypot"],
    gate: "high",
    maxSlopDelta: 10,
    includeTests: false,
  },
  "ci-fast": {
    name: "ci-fast",
    description: "быстрый CI-гейт: секреты, SAST, authz и тесты без slop, honeypot, injection и deps",
    descriptionEn: "fast CI gate: secrets, SAST, authz and tests without slop, honeypot, injection or deps",
    disabled: ["slop", "honeypot", "injection", "deps"],
    gate: "high",
    maxSlopDelta: 10,
    includeTests: false,
  },
};

export const POLICY_PRESET_NAMES = Object.keys(POLICY_PRESETS) as PolicyPresetName[];

export function parsePolicyPreset(raw: string): PolicyPreset {
  const name = raw.trim().toLowerCase();
  if ((POLICY_PRESET_NAMES as string[]).includes(name)) {
    return POLICY_PRESETS[name as PolicyPresetName];
  }
  throw new PilotError(t(`Неизвестный пресет политики: ${raw}`, `Unknown policy preset: ${raw}`), {
    hint: t(`Допустимые значения: ${POLICY_PRESET_NAMES.join(", ")}.`, `Allowed values: ${POLICY_PRESET_NAMES.join(", ")}.`),
    exitCode: 2,
  });
}

export function policyPresetHelp(): string {
  return POLICY_PRESET_NAMES.map((name) => {
    const preset = POLICY_PRESETS[name];
    return `  ${name.padEnd(8)} ${getCliLocale() === "en" ? preset.descriptionEn : preset.description}`;
  }).join("\n");
}
