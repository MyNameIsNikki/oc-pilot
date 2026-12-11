import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, utimesSync, writeFileSync, type Stats } from "node:fs";
import { dirname, join } from "node:path";
import type { AnalysisResult } from "../types.js";
import { estimateCostUsd, normalizeBaseUrl, runOpenAiCompatible, type ApiRunOptions } from "./engine.js";
import { PilotError } from "./errors.js";
import { getRepoRoot, isGitRepo, runGit } from "./git.js";
import { log } from "./log.js";
import { countApiCallsSince, readStats, recordApiCall, sumCostSince, todayStartMs } from "./stats.js";

export const DEFAULT_CACHE_TTL_SECONDS = 86_400;
export const CACHE_MAX_BYTES = 50 * 1024 * 1024;
export const CACHE_MAX_AGE_MS = 14 * 86_400_000;
const CACHE_VERSION = 1;
const ENTRY_NAME = /^[a-f0-9]{64}\.json$/;

interface CacheEntry {
  version: number;
  createdAt: number;
  expiresAt: number;
  text: string;
}

export interface CachedApiOptions extends ApiRunOptions {
  cwd: string;
  ttlSeconds: number;
  /** Uncached calls per local day before the gate refuses to spend more (0 = unlimited). */
  dailyLimit?: number;
  /** Estimated USD per local day before the gate refuses to spend more (0 = unlimited). */
  maxCostUsd?: number;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Cache key: any change to the prompt, model or endpoint invalidates the entry. */
export function cacheKey(options: {
  systemPrompt: string;
  input: string;
  model?: string;
  baseUrl?: string;
}): string {
  return sha256(
    JSON.stringify({
      model: options.model?.trim() ?? "",
      baseUrl: normalizeBaseUrl(options.baseUrl),
      systemPrompt: options.systemPrompt,
      input: options.input,
    }),
  );
}

/** Cache lives inside .git so it never pollutes the working tree. */
export function cacheRoot(cwd: string): string | undefined {
  if (!isGitRepo(cwd)) return undefined;
  const repoRoot = getRepoRoot(cwd);
  const gitDir = runGit(["rev-parse", "--git-dir"], repoRoot);
  if (gitDir.status !== 0) return undefined;
  const raw = gitDir.stdout.trim();
  const resolved = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(raw) ? raw : join(repoRoot, raw);
  return join(resolved, "oc-pilot", "cache");
}

function entryPath(root: string, key: string): string {
  return join(root, `${key}.json`);
}

function readEntry(root: string, key: string, now: number): string | undefined {
  if (!cacheDirectoryReady(root)) return undefined;
  const path = entryPath(root, key);
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1) return undefined;
    const entry = parseEntry(path, stat.size);
    if (!entry || isExpired(entry, now)) {
      removeEntry({ path, stat });
      return undefined;
    }
    // mtime tracks recency; TTL is always calculated from the payload.
    try { utimesSync(path, stat.atime, now / 1000); } catch { /* best effort */ }
    return entry.text;
  } catch {
    return undefined;
  }
}

function cacheDirectoryReady(root: string, create = false): boolean {
  try {
    // The Git directory may be external (worktree); only inspect our two components.
    for (const path of [dirname(root), root]) {
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat && create) {
        try { mkdirSync(path, { mode: 0o700 }); } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      if (!(stat ?? lstatSync(path)).isDirectory()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function parseEntry(path: string, size: number): CacheEntry | undefined {
  if (size > CACHE_MAX_BYTES) return undefined;
  try {
    const entry = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) as Partial<CacheEntry> | null;
    if (entry?.version !== CACHE_VERSION || typeof entry.text !== "string" ||
        typeof entry.createdAt !== "number" || !Number.isFinite(entry.createdAt) ||
        typeof entry.expiresAt !== "number" || !Number.isFinite(entry.expiresAt)) return undefined;
    return entry as CacheEntry;
  } catch {
    return undefined;
  }
}

function isExpired(entry: CacheEntry, now: number): boolean {
  return now >= Math.min(entry.expiresAt, entry.createdAt + CACHE_MAX_AGE_MS);
}

function writeEntry(root: string, key: string, text: string, ttlSeconds: number, now: number): void {
  if (!cacheDirectoryReady(root, true)) return;
  const temporary = join(root, `${randomUUID()}.tmp`);
  try {
    const entry: CacheEntry = {
      version: CACHE_VERSION,
      createdAt: now,
      expiresAt: now + Math.min(ttlSeconds * 1000, CACHE_MAX_AGE_MS),
      text,
    };
    const serialized = JSON.stringify(entry);
    if (Buffer.byteLength(serialized) <= CACHE_MAX_BYTES) {
      writeFileSync(temporary, serialized, { encoding: "utf8", flag: "wx", mode: 0o600 });
      renameSync(temporary, entryPath(root, key));
    }
  } catch {
    // A read-only or missing .git directory must never fail a review.
  } finally {
    try { unlinkSync(temporary); } catch { /* already moved or never created */ }
    pruneEntries(root, now);
  }
}

export interface CacheStats {
  entries: number;
  bytes: number;
  expired: number;
}

interface EntryFile {
  path: string;
  stat: Stats;
}

function* cacheFiles(root: string): Generator<EntryFile> {
  if (!cacheDirectoryReady(root)) return;
  let names: string[];
  try { names = readdirSync(root); } catch { return; }
  for (const name of names) {
    if (!ENTRY_NAME.test(name)) continue;
    const path = join(root, name);
    try {
      const stat = lstatSync(path);
      if (stat.isFile() && stat.nlink === 1) yield { path, stat };
    } catch { /* removed concurrently */ }
  }
}

function removeEntry({ path, stat }: EntryFile): boolean {
  try {
    const current = lstatSync(path);
    if (!current.isFile() || current.nlink !== 1 || current.ino !== stat.ino || current.dev !== stat.dev ||
        current.size !== stat.size || current.mtimeMs !== stat.mtimeMs) return false;
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

export function cacheStats(cwd: string): CacheStats | undefined {
  const root = cacheRoot(cwd);
  if (!root || !cacheDirectoryReady(root)) return undefined;
  const now = Date.now();
  const stats: CacheStats = { entries: 0, bytes: 0, expired: 0 };
  for (const { path, stat } of cacheFiles(root)) {
    stats.entries += 1;
    stats.bytes += stat.size;
    const entry = parseEntry(path, stat.size);
    if (!entry || isExpired(entry, now)) stats.expired += 1;
  }
  return stats;
}

export interface CachePruneResult {
  removed: number;
  freedBytes: number;
}

function pruneEntries(root: string, now: number): CachePruneResult {
  const result: CachePruneResult = { removed: 0, freedBytes: 0 };
  const keep: EntryFile[] = [];
  let bytes = 0;
  const remove = (file: EntryFile): boolean => {
    if (!removeEntry(file)) return false;
    result.removed += 1;
    result.freedBytes += file.stat.size;
    return true;
  };
  for (const file of cacheFiles(root)) {
    const entry = parseEntry(file.path, file.stat.size);
    if (!entry || isExpired(entry, now)) {
      if (!remove(file)) bytes += file.stat.size;
    } else {
      keep.push(file);
      bytes += file.stat.size;
    }
  }
  if (bytes > CACHE_MAX_BYTES) {
    keep.sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs || a.path.localeCompare(b.path));
    for (const file of keep) {
      if (bytes <= CACHE_MAX_BYTES) break;
      // Concurrent replacements are skipped and picked up by the next sweep.
      if (remove(file)) bytes -= file.stat.size;
    }
  }
  return result;
}

export function pruneCacheWithStats(cwd: string): CachePruneResult {
  const root = cacheRoot(cwd);
  return root ? pruneEntries(root, Date.now()) : { removed: 0, freedBytes: 0 };
}

/** Removes stale and excess entries; retains the count-only API used by doctor. */
export function pruneCache(cwd: string): number {
  return pruneCacheWithStats(cwd).removed;
}

/** Deletes every cached response. Returns the number of deleted files. */
export function clearCache(cwd: string): number {
  const root = cacheRoot(cwd);
  if (!root) return 0;
  let removed = 0;
  for (const file of cacheFiles(root)) if (removeEntry(file)) removed += 1;
  return removed;
}

/**
 * runOpenAiCompatible with a local response cache. Repeated runs of the same
 * diff (CI retries, hooks, slicing re-runs) do not call the API again.
 */
export async function cachedRunOpenAi(options: CachedApiOptions): Promise<AnalysisResult & { cached?: boolean }> {
  const { cwd, ttlSeconds, dailyLimit, maxCostUsd, ...api } = options;

  const enforceDailyLimit = (): void => {
    if (!dailyLimit || dailyLimit <= 0) return;
    const used = countApiCallsSince(readStats(cwd), todayStartMs());
    if (used >= dailyLimit) {
      throw new PilotError(
        `Дневной лимит API-вызовов oc-pilot исчерпан (${used}/${dailyLimit}).`,
        { hint: "Кеш всё ещё работает (--no-cache обходить не стоит); лимит задаётся maxDailyApiCalls / OC_PILOT_MAX_DAILY_API_CALLS.", exitCode: 1 },
      );
    }
  };

  const enforceCostLimit = (): void => {
    if (!maxCostUsd || maxCostUsd <= 0) return;
    const spent = sumCostSince(readStats(cwd), todayStartMs());
    if (spent >= maxCostUsd) {
      throw new PilotError(
        `Дневной лимит расходов oc-pilot исчерпан ($${spent.toFixed(2)} из $${maxCostUsd.toFixed(2)}).`,
        { hint: "Кеш всё ещё работает; лимит задаётся maxCostUsd / OC_PILOT_MAX_COST. Цены берутся из встроенной таблицы для известных моделей.", exitCode: 1 },
      );
    }
  };

  if (ttlSeconds <= 0) {
    enforceDailyLimit();
    enforceCostLimit();
    const direct = await runOpenAiCompatible(api);
    recordApiCall(cwd, {
      model: api.model,
      cached: false,
      durationMs: direct.durationMs,
      costUsd: estimateCostUsd(api.model, direct.usage),
    });
    return direct;
  }

  const root = cacheRoot(cwd);
  if (!root) return runOpenAiCompatible(api);

  const key = cacheKey(api);
  const now = Date.now();
  const hit = readEntry(root, key, now);
  if (hit !== undefined) {
    log.detail("Ответ движка взят из локального кеша (без вызова API).");
    recordApiCall(cwd, { model: api.model, cached: true, durationMs: 0, costUsd: 0 });
    return { text: hit, durationMs: 0, stderr: "", cached: true };
  }

  enforceDailyLimit();
  enforceCostLimit();
  const result = await runOpenAiCompatible(api);
  recordApiCall(cwd, {
    model: api.model,
    cached: false,
    durationMs: result.durationMs,
    costUsd: estimateCostUsd(api.model, result.usage),
  });
  writeEntry(root, key, result.text, ttlSeconds, Date.now());
  return { ...result, cached: false };
}
