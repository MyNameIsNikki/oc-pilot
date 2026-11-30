import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PilotError } from "../errors.js";
import { runGit } from "../git.js";
import { resolveFlightId, showFlight } from "./sessions.js";
import type { FlightCheckpoint, FlightReplayResult, FlightRestoreResult, FlightShow } from "./types.js";

export function flightCheckpoints(show: FlightShow): FlightCheckpoint[] {
  return show.events
    .filter((event) => event.kind === "file.checkpoint")
    .map((event) => event.payload as unknown as FlightCheckpoint);
}

export function resolveCheckpoint(checkpoints: FlightCheckpoint[], ref?: string): FlightCheckpoint {
  if (checkpoints.length === 0) {
    throw new PilotError("В полёте нет чекпоинтов.", {
      hint: "Создайте чекпоинт: oc-pilot flight checkpoint --label <метка>.",
      exitCode: 2,
    });
  }
  if (!ref) return checkpoints[checkpoints.length - 1]!;
  const exact = [...checkpoints].reverse().find((checkpoint) => checkpoint.label === ref);
  if (exact) return exact;
  const byCommit = [...checkpoints].reverse().find((checkpoint) => checkpoint.commit.startsWith(ref));
  if (byCommit) return byCommit;
  throw new PilotError(`Чекпоинт не найден: ${ref}.`, {
    hint: "Посмотрите oc-pilot flight show <id>.",
    exitCode: 2,
  });
}

function sanitizeLabel(label: string): string {
  return label.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 40) || "checkpoint";
}

export function replayFlight(
  cwd: string,
  id?: string,
  to?: string,
  path?: string,
): FlightReplayResult {
  const show = showFlight(cwd, resolveFlightId(cwd, id));
  const checkpoint = resolveCheckpoint(flightCheckpoints(show), to);
  const target = path
    ? resolve(cwd, path)
    : join(
        tmpdir(),
        `oc-pilot-flight-${show.meta.id}-${sanitizeLabel(checkpoint.label)}-${randomBytes(3).toString("hex")}`,
      );
  if (existsSync(target)) {
    throw new PilotError(`Путь уже существует: ${target}.`, {
      hint: "Укажите другой --path или удалите старый worktree.",
    });
  }
  const result = runGit(["worktree", "add", "--detach", target, checkpoint.commit], cwd);
  if (result.status !== 0) {
    throw new PilotError(`Не удалось создать worktree: ${result.stderr.trim() || "git worktree failed"}.`);
  }
  return { id: show.meta.id, label: checkpoint.label, commit: checkpoint.commit, path: target };
}

export function restoreFlight(
  cwd: string,
  ref?: string,
  id?: string,
  force = false,
  dryRun = false,
): FlightRestoreResult {
  const show = showFlight(cwd, resolveFlightId(cwd, id));
  const checkpoint = resolveCheckpoint(flightCheckpoints(show), ref);
  const diff = runGit(["diff", "--name-only", checkpoint.commit, "--", "."], cwd);
  if (diff.status !== 0) {
    throw new PilotError(`Не удалось сравнить чекпоинт: ${diff.stderr.trim() || "git diff failed"}.`);
  }
  const files = diff.stdout
    .split("\n")
    .map((file) => file.trim())
    .filter((file) => file.length > 0);
  if (dryRun) {
    return {
      id: show.meta.id,
      label: checkpoint.label,
      commit: checkpoint.commit,
      mode: "restore",
      dryRun: true,
      files,
    };
  }
  const status = runGit(["status", "--porcelain"], cwd);
  if (status.status !== 0) {
    throw new PilotError(`Не удалось проверить рабочее дерево: ${status.stderr.trim() || "git status failed"}.`);
  }
  if (!force && status.stdout.trim().length > 0) {
    throw new PilotError("Рабочее дерево содержит изменения.", {
      hint: "Сделайте коммит, stash или используйте --force.",
    });
  }
  const restore = runGit(["restore", "--source", checkpoint.commit, "--worktree", "--", "."], cwd);
  if (restore.status !== 0) {
    throw new PilotError(`Не удалось восстановить чекпоинт: ${restore.stderr.trim() || "git restore failed"}.`);
  }
  return {
    id: show.meta.id,
    label: checkpoint.label,
    commit: checkpoint.commit,
    mode: "restore",
    dryRun: false,
    files,
  };
}
