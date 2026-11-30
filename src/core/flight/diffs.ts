import { PilotError } from "../errors.js";
import { runGit } from "../git.js";
import { loadFlightBundle } from "./bundles.js";
import { resolveFlightId, showFlight } from "./sessions.js";
import { flightCheckpoints, resolveCheckpoint } from "./worktrees.js";

export interface FlightDiffResult {
  id: string;
  from: { label: string; commit: string };
  to: { label: string; commit: string };
  stat: string;
  patch: string;
}

export function diffFlight(
  cwd: string,
  id?: string,
  fromRef?: string,
  toRef?: string,
): FlightDiffResult {
  const show = showFlight(cwd, resolveFlightId(cwd, id));
  const checkpoints = flightCheckpoints(show);
  const base = show.meta.baseCommit ?? "HEAD";
  const from = fromRef
    ? { label: fromRef, commit: resolveCheckpoint(checkpoints, fromRef).commit }
    : { label: "base", commit: base };
  const to = toRef
    ? { label: toRef, commit: resolveCheckpoint(checkpoints, toRef).commit }
    : { label: checkpoints[checkpoints.length - 1]?.label ?? "head", commit: checkpoints[checkpoints.length - 1]?.commit ?? "HEAD" };
  const stat = runGit(["diff", "--no-color", "--stat", from.commit, to.commit], cwd);
  const patch = runGit(["diff", "--no-color", from.commit, to.commit], cwd);
  if (stat.status !== 0 || patch.status !== 0) {
    throw new PilotError(`Не удалось получить diff: ${(stat.stderr || patch.stderr).trim() || "git diff failed"}.`);
  }
  const limit = 200_000;
  return {
    id: show.meta.id,
    from,
    to,
    stat: stat.stdout.trimEnd(),
    patch: patch.stdout.length > limit ? `${patch.stdout.slice(0, limit)}\n... (обрезано)` : patch.stdout,
  };
}

export interface FlightBundleDiffResult {
  id: string;
  base: string;
  label: string;
  commit: string;
  patch: string;
}

export function diffFlightBundle(file: string, ref?: string): FlightBundleDiffResult {
  const bundle = loadFlightBundle(file);
  if (bundle.checkpoints.length === 0) {
    throw new PilotError("В bundle нет чекпоинтов.", {
      hint: "Сделайте чекпоинт в полёте и экспортируйте его заново.",
      exitCode: 2,
    });
  }
  const wanted = ref?.trim();
  const checkpoint = wanted
    ? bundle.checkpoints.find(
        (item) => item.label === wanted || item.commit.startsWith(wanted),
      )
    : bundle.checkpoints.at(-1);
  if (!checkpoint) {
    const labels = bundle.checkpoints.map(
      (item) => item.label ?? item.commit.slice(0, 12),
    );
    throw new PilotError(`Чекпоинт не найден: ${wanted}.`, {
      hint: `Доступно: ${labels.join(", ")}.`,
      exitCode: 2,
    });
  }
  return {
    id: bundle.meta.id,
    base: bundle.meta.baseCommit ?? "HEAD",
    label: checkpoint.label ?? checkpoint.commit.slice(0, 12),
    commit: checkpoint.commit,
    patch: checkpoint.patch,
  };
}

export function renderFlightBundleDiff(result: FlightBundleDiffResult): string {
  return [`[FLIGHT BUNDLE DIFF] ${result.base}..${result.label}`, result.patch]
    .filter((line) => line.length > 0)
    .join("\n");
}

export function renderFlightDiff(result: FlightDiffResult): string {
  return [`[FLIGHT DIFF] ${result.from.label}..${result.to.label}`, result.stat, result.patch]
    .filter((part) => part.length > 0)
    .join("\n");
}
