import type { DepSeverity } from "./deps-health.js";
import { PilotError } from "./errors.js";
import type { PreflightCheckId } from "./preflight.js";

export type PolicyPresetName = "strict" | "startup" | "legacy" | "ci-fast";

export interface PolicyPreset {
  name: PolicyPresetName;
  description: string;
  disabled: PreflightCheckId[];
  gate: DepSeverity;
  maxSlopDelta: number;
  includeTests: boolean;
}

export const POLICY_PRESETS: Readonly<Record<PolicyPresetName, PolicyPreset>> = {
  strict: {
    name: "strict",
    description: "все проверки, Slop Index не растёт, тестовые файлы тоже сканируются",
    disabled: [],
    gate: "high",
    maxSlopDelta: 0,
    includeTests: true,
  },
  startup: {
    name: "startup",
    description: "все проверки, умеренный рост Slop Index до 25 пунктов",
    disabled: [],
    gate: "high",
    maxSlopDelta: 25,
    includeTests: false,
  },
  legacy: {
    name: "legacy",
    description: "для старых репозиториев: без slop и honeypot, остальное по умолчанию",
    disabled: ["slop", "honeypot"],
    gate: "high",
    maxSlopDelta: 10,
    includeTests: false,
  },
  "ci-fast": {
    name: "ci-fast",
    description: "быстрый CI-гейт: секреты, SAST, authz и тесты без slop, honeypot, injection и deps",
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
  throw new PilotError(`Неизвестный пресет политики: ${raw}`, {
    hint: `Допустимые значения: ${POLICY_PRESET_NAMES.join(", ")}.`,
    exitCode: 2,
  });
}

export function policyPresetHelp(): string {
  return POLICY_PRESET_NAMES.map((name) => `  ${name.padEnd(8)} ${POLICY_PRESETS[name].description}`).join("\n");
}
