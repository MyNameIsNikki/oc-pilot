import type { FlightBisectResult, FlightProofResult } from "./proof.js";
import type { FlightReplayResult, FlightRestoreResult } from "./types.js";

export function renderFlightProof(result: FlightProofResult): string {
  const lines = [
    `[FLIGHT PROVE] ${result.verdict.toUpperCase()}: ${result.claim}`,
    `Проверка: ${result.command.join(" ")}`,
  ];
  if (result.transition) {
    lines.push(`Переход: ${result.transition.from} → ${result.transition.to}`);
  }
  lines.push("Шаги:");
  for (const step of result.steps) {
    lines.push(
      `  ${step.ok ? "ok" : "fail"} ${step.ref} (${step.commit.slice(0, 12)}) код ${step.exitCode ?? "?"}`,
    );
  }
  if (result.errors.length > 0) {
    lines.push("", ...result.errors.map((error) => `! ${error}`));
  }
  return lines.join("\n");
}

export function renderFlightReplay(result: FlightReplayResult): string {
  return `[FLIGHT REPLAY] ${result.label} (${result.commit.slice(0, 12)}) → ${result.path}`;
}

export function renderFlightRestore(result: FlightRestoreResult): string {
  const files = result.files.length > 0 ? `: ${result.files.join(", ")}` : "";
  return `[FLIGHT RESTORE] ${result.dryRun ? "будет восстановлено" : "восстановлено"} ${result.label} (${result.commit.slice(0, 12)})${files}`;
}

export function renderFlightBisect(result: FlightBisectResult): string {
  const lines = [`[FLIGHT BISECT] ${result.id}: ${result.steps.length} чекпоинтов.`];
  for (const step of result.steps) {
    const marker = step === result.firstBad ? "FAIL" : "ok";
    lines.push(
      `  ${marker} ${step.label} ${step.commit.slice(0, 12)} exit ${step.exitCode ?? "?"}${step.timedOut ? " timeout" : ""}`,
    );
  }
  if (result.firstBad) {
    lines.push(`[FIRST BAD STEP] ${result.firstBad.label} (${result.firstBad.commit.slice(0, 12)}).`);
  } else {
    lines.push("[FLIGHT BISECT] все чекпоинты прошли.");
  }
  return lines.join("\n");
}
