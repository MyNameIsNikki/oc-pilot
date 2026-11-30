import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { PilotError } from "../errors.js";
import { getRepoRoot, runGit } from "../git.js";
import { appendFlightEvent } from "./events.js";
import { requireActiveFlight } from "./sessions.js";
import type { FlightCheckpoint, FlightExecResult } from "./types.js";

const MAX_TAIL = 8000;

function runGitWithEnv(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export function createCheckpoint(cwd: string, label: string): FlightCheckpoint {
  const session = requireActiveFlight(cwd);
  const wanted = label.trim();
  if (
    wanted.length > 0 &&
    session.events.some(
      (event) =>
        event.kind === "file.checkpoint" &&
        String((event.payload as Record<string, unknown>).label ?? "") === wanted,
    )
  ) {
    throw new PilotError(`Чекпоинт с меткой «${wanted}» уже есть.`, {
      hint: "Выберите другую метку: --label <имя>.",
      exitCode: 2,
    });
  }
  const repoRoot = getRepoRoot(cwd);
  const indexFile = join(session.dir, `index-${randomBytes(4).toString("hex")}.tmp`);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_INDEX_FILE: indexFile,
    GIT_AUTHOR_NAME: "oc-pilot flight",
    GIT_AUTHOR_EMAIL: "flight@oc-pilot.local",
    GIT_COMMITTER_NAME: "oc-pilot flight",
    GIT_COMMITTER_EMAIL: "flight@oc-pilot.local",
    GIT_PAGER: "cat",
    GIT_TERMINAL_PROMPT: "0",
  };
  try {
    const added = runGitWithEnv(["add", "-A"], repoRoot, env);
    if (added.status !== 0) {
      throw new PilotError("Не удалось подготовить снимок рабочего дерева.", {
        hint: added.stderr.trim() || "Проверьте состояние git-индекса.",
      });
    }
    const treeResult = runGitWithEnv(["write-tree"], repoRoot, env);
    if (treeResult.status !== 0) {
      throw new PilotError("Не удалось записать дерево снимка.", {
        hint: treeResult.stderr.trim() || "Проверьте git-репозиторий.",
      });
    }
    const tree = treeResult.stdout.trim();
    const head = runGit(["rev-parse", "--verify", "HEAD"], repoRoot);
    const args = ["commit-tree", tree];
    if (head.status === 0) args.push("-p", head.stdout.trim());
    args.push("-m", `oc-pilot flight checkpoint: ${label}`);
    const commitResult = runGitWithEnv(args, repoRoot, env);
    if (commitResult.status !== 0) {
      throw new PilotError("Не удалось создать снимок полёта.", {
        hint: commitResult.stderr.trim() || "Проверьте git-репозиторий.",
      });
    }
    const checkpoint: FlightCheckpoint = {
      label,
      tree,
      commit: commitResult.stdout.trim(),
      createdAt: new Date().toISOString(),
    };
    appendFlightEvent(session.dir, "file.checkpoint", { ...checkpoint });
    return checkpoint;
  } finally {
    rmSync(indexFile, { force: true });
  }
}

export function tail(value: string): string {
  if (value.length <= MAX_TAIL) return value;
  return value.slice(-MAX_TAIL);
}

export function execInFlight(
  cwd: string,
  command: string[],
  options: { timeoutMs?: number; quiet?: boolean } = {},
): FlightExecResult {
  const session = requireActiveFlight(cwd);
  if (command.length === 0) {
    throw new PilotError("Не указана команда для flight exec.", {
      hint: "Используйте: oc-pilot flight exec -- npm test.",
    });
  }
  const timeoutMs = options.timeoutMs ?? 600_000;
  const started = Date.now();
  const eventStart = appendFlightEvent(session.dir, "command.start", { command, timeoutMs });
  const result = spawnSync(command[0] as string, command.slice(1), {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  const durationMs = Date.now() - started;
  const timedOut =
    result.signal === "SIGTERM" ||
    (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  const exitCode = result.status;
  const stdoutTail = tail(result.stdout ?? "");
  const stderrTail = tail(result.stderr ?? "");
  const eventEnd = appendFlightEvent(session.dir, "command.end", {
    command,
    exitCode,
    signal: result.signal,
    durationMs,
    timedOut,
    stdoutTail,
    stderrTail,
    error: result.error ? String(result.error.message) : undefined,
  });
  if (!options.quiet) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  return {
    command,
    exitCode,
    signal: result.signal,
    durationMs,
    timedOut,
    stdoutTail,
    stderrTail,
    eventStart,
    eventEnd,
  };
}
