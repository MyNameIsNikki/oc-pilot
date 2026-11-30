import type { PreflightInput, PreflightReport } from "./preflight.js";
import { buildSarif, SECRET_RULE_ID, type SarifLevel, type SarifResultInput } from "./sarif.js";

function artifactUri(file: string | undefined): string | undefined {
  if (!file) return undefined;
  const normalized = file.replace(/\\/g, "/");
  if (/^(?:\/|[A-Za-z]:)|[\u0000-\u001f\u007f]/.test(normalized)) return undefined;
  const parts = normalized.split("/");
  if (parts.includes("..")) return undefined;
  try {
    return parts.filter((part) => part && part !== ".").map(encodeURIComponent).join("/") || undefined;
  } catch (error) {
    if (error instanceof URIError) return undefined;
    throw error;
  }
}

function level(severity: "high" | "medium" | "low"): SarifLevel {
  return severity === "high" ? "error" : severity === "medium" ? "warning" : "note";
}

export function preflightSarif(input: PreflightInput, report: PreflightReport): string {
  const results: SarifResultInput[] = [];
  const ran = new Set(report.checks.filter((check) => check.status !== "skip").map((check) => check.id));
  const add = (ruleId: string, severity: SarifLevel, message: string, file?: string, line?: number) => {
    results.push({ ruleId, level: severity, message, file: artifactUri(file), line });
  };

  if (ran.has("secrets")) for (const item of input.secrets ?? []) {
    add(SECRET_RULE_ID, item.severity === "critical" ? "error" : "warning", `Potential secret: ${item.kind}.`, item.file, item.line);
  }
  if (ran.has("sast")) for (const item of input.sast ?? []) {
    add(`oc-pilot/sast/${item.rule}`, level(item.severity), `Static analysis finding: ${item.rule}.`, item.file, item.line);
  }
  if (ran.has("authz")) for (const item of input.authz ?? []) {
    add(`oc-pilot/authz/${item.rule}`, level(item.severity), `Authorization finding: ${item.rule}.`, item.file, item.line);
  }
  if (ran.has("deps")) for (const item of input.deps?.issues ?? []) {
    for (const file of new Set(item.files?.length ? item.files : ["package.json"])) {
      add(`oc-pilot/deps/${item.kind}`, level(item.severity), `Dependency issue: ${item.kind}.`, file);
    }
  }
  if (ran.has("tests")) for (const item of input.weaknesses ?? []) {
    add(`oc-pilot/tests/${item.kind}`, "error", `Test weakening: ${item.kind}.`, item.file, item.line);
  }
  if (ran.has("honeypot")) for (const item of input.honeypot?.triggers ?? []) {
    add(`oc-pilot/honeypot/${item.kind}`, "error", `Honeypot triggered: ${item.kind}.`, item.path);
  }
  if (ran.has("injection")) for (const item of input.injection?.findings ?? []) {
    add(`oc-pilot/injection/${item.kind}`, level(item.severity), `Prompt injection finding: ${item.kind}.`, item.file, item.line);
  }
  if (report.checks.some((check) => check.id === "slop" && check.status === "fail")) {
    add("oc-pilot/slop/delta", "error", "The repository-level Slop Index exceeded its configured growth limit.");
  }

  return `${JSON.stringify(buildSarif(results, { declareResultRules: true, preciseLocations: true }), null, 2)}\n`;
}
