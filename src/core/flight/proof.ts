import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PilotError } from "../errors.js";
import { runGit } from "../git.js";
import { tail } from "./runner.js";
import { resolveFlightId, showFlight } from "./sessions.js";
import { flightCheckpoints, replayFlight } from "./worktrees.js";

export interface FlightBisectStep {
  label: string;
  commit: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdoutTail: string;
  stderrTail: string;
}

export interface FlightBisectResult {
  id: string;
  command: string[];
  steps: FlightBisectStep[];
  firstBad?: FlightBisectStep;
}

function removeWorktree(cwd: string, path: string): void {
  const result = runGit(["worktree", "remove", "--force", path], cwd);
  if (result.status !== 0) rmSync(path, { recursive: true, force: true });
}

export interface FlightProofStep {
  ref: string;
  commit: string;
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
}

export interface FlightProofResult {
  id: string;
  claim: string;
  command: string[];
  verdict: "proven" | "rejected" | "regressed" | "unproven";
  steps: FlightProofStep[];
  transition?: { from: string; to: string };
  errors: string[];
}

function runProofCommand(dir: string, command: string[], timeoutMs: number) {
  const result = spawnSync(command[0] as string, command.slice(1), {
    cwd: dir,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  const timedOut =
    result.signal === "SIGTERM" ||
    (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  return { ok: !timedOut && result.status === 0, exitCode: result.status, timedOut };
}

function withProofWorktree<T>(cwd: string, commit: string, run: (dir: string) => T): T {
  const target = join(tmpdir(), `oc-pilot-proof-${randomBytes(4).toString("hex")}`);
  const added = runGit(["worktree", "add", "--detach", target, commit], cwd);
  if (added.status !== 0) {
    throw new PilotError(
      `Не удалось подготовить worktree для ${commit.slice(0, 12)}: ${added.stderr.trim() || "git worktree add failed"}.`,
      { exitCode: 2 },
    );
  }
  try {
    return run(target);
  } finally {
    runGit(["worktree", "remove", "--force", target], cwd);
    rmSync(target, { recursive: true, force: true });
  }
}

export function proveClaim(
  cwd: string,
  claim: string,
  command: string[],
  id?: string,
  timeoutMs = 600_000,
): FlightProofResult {
  const text = claim.trim();
  if (text.length === 0) {
    throw new PilotError("Пустое утверждение для prove.", {
      hint: "Передайте --claim \"что должно быть верно\".",
      exitCode: 2,
    });
  }
  if (command.length === 0) {
    throw new PilotError("Не указана проверка для prove.", {
      hint: "Передайте команду после --: oc-pilot prove --claim \"...\" -- npm test.",
      exitCode: 2,
    });
  }
  const show = showFlight(cwd, resolveFlightId(cwd, id));
  const base = show.meta.baseCommit ?? "HEAD";
  const steps: FlightProofStep[] = [];
  const errors: string[] = [];

  const baseRun = withProofWorktree(cwd, base, (dir) => runProofCommand(dir, command, timeoutMs));
  steps.push({ ref: "base", commit: base, ...baseRun });

  for (const checkpoint of flightCheckpoints(show)) {
    const label = checkpoint.label ?? checkpoint.commit.slice(0, 12);
    const run = withProofWorktree(cwd, checkpoint.commit, (dir) =>
      runProofCommand(dir, command, timeoutMs),
    );
    steps.push({ ref: label, commit: checkpoint.commit, ...run });
  }

  const headRun = runProofCommand(cwd, command, timeoutMs);
  steps.push({ ref: "head", commit: "HEAD", ...headRun });

  const firstOk = steps.findIndex((step) => step.ok);
  const transition =
    firstOk > 0 ? { from: steps[firstOk - 1]?.ref ?? "base", to: steps[firstOk]?.ref ?? "head" } : undefined;

  let verdict: FlightProofResult["verdict"];
  if (steps[0]?.ok) {
    verdict = "rejected";
    errors.push("Проверка проходит уже на базовом коммите: она не воспроизводит проблему.");
  } else if (!steps.at(-1)?.ok) {
    const wasGreen = steps.some((step) => step.ok);
    verdict = wasGreen ? "regressed" : "unproven";
    errors.push(
      wasGreen
        ? "Проверка была зелёной, но на итоговом дереве снова красная."
        : "Проверка ни разу не стала зелёной.",
    );
  } else {
    verdict = "proven";
  }

  return { id: show.meta.id, claim: text, command, verdict, steps, transition, errors };
}

export function bisectFlight(
  cwd: string,
  id: string | undefined,
  command: string[],
  timeoutMs = 600_000,
): FlightBisectResult {
  if (command.length === 0) {
    throw new PilotError("Не указана команда для bisect.", {
      hint: "Передайте команду после --: oc-pilot flight bisect -- <команда>.",
    });
  }
  const show = showFlight(cwd, resolveFlightId(cwd, id));
  const checkpoints = flightCheckpoints(show);
  if (checkpoints.length === 0) {
    throw new PilotError("В полёте нет чекпоинтов для bisect.", {
      hint: "Создайте чекпоинты: oc-pilot flight checkpoint --label <метка>.",
      exitCode: 2,
    });
  }
  const steps: FlightBisectStep[] = [];
  let firstBad: FlightBisectStep | undefined;
  for (const checkpoint of checkpoints) {
    const replay = replayFlight(cwd, show.meta.id, checkpoint.commit);
    const startedAt = Date.now();
    const result = spawnSync(command[0]!, command.slice(1), {
      cwd: replay.path,
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    const errorCode = (result.error as NodeJS.ErrnoException | undefined)?.code;
    const timedOut = errorCode === "ETIMEDOUT" || result.signal === "SIGTERM";
    const exitCode = typeof result.status === "number" ? result.status : null;
    const step: FlightBisectStep = {
      label: checkpoint.label,
      commit: checkpoint.commit,
      exitCode,
      timedOut,
      durationMs: Date.now() - startedAt,
      stdoutTail: tail(result.stdout ?? ""),
      stderrTail: tail(result.stderr ?? ""),
    };
    steps.push(step);
    removeWorktree(cwd, replay.path);
    if (timedOut || exitCode !== 0) {
      firstBad = step;
      break;
    }
  }
  return firstBad ? { id: show.meta.id, command, steps, firstBad } : { id: show.meta.id, command, steps };
}
