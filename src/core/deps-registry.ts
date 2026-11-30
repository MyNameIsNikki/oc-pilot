import { PilotError } from "./errors.js";
import { getRepoRoot, runGit } from "./git.js";

const REGISTRY = "https://registry.npmjs.org";
const PACKAGE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[a-z\d.-]+)?(?:\+[a-z\d.-]+)?$/i;
const RANGE = /^[v\d~^*xX<>=|][\dvxX.*~^<>=| \t+-]*$/;
const MAX_PACKAGES = 100;
const MAX_BODY = 8 * 1024 * 1024;
const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

interface Candidate {
  name: string;
  version?: string;
}

interface RegistryInput {
  candidates: Candidate[];
  skipped: number;
}

type RegistryIssue = "missing-package" | "missing-version" | "recent-package" | "unverified";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function manifestEntries(value: Record<string, unknown>): Map<string, string> {
  const result = new Map<string, string>();
  for (const section of SECTIONS) {
    for (const [name, spec] of Object.entries(record(value[section]))) {
      if (typeof spec === "string") result.set(`${section}:${name}`, spec);
    }
  }
  return result;
}

function readBlob(root: string, object: string): Record<string, unknown> {
  const result = runGit(["--no-lazy-fetch", "show", object], root);
  if (result.status === 0) {
    try {
      const parsed: unknown = JSON.parse(result.stdout);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return record(parsed);
    } catch {
      // Do not include manifest text or Git stderr in the report.
    }
  }
  throw new PilotError("Не удалось прочитать npm-манифест из Git.", { exitCode: 2 });
}

export function stagedRegistryCandidates(cwd: string, ignore: string[] = [], includeScoped = false): RegistryInput {
  const root = getRepoRoot(cwd);
  const diff = runGit([
    "--no-lazy-fetch", "diff", "--cached", "--name-status", "--no-renames", "--diff-filter=AMT", "-z", "--",
    ":(glob)**/package.json", ":(glob)**/package-lock.json", ":(glob)**/npm-shrinkwrap.json",
  ], root);
  if (diff.status !== 0) throw new PilotError("Не удалось прочитать Git-индекс.", { exitCode: 2 });
  const fields = diff.stdout.split("\0");
  const ignored = new Set(ignore);
  const candidates = new Map<string, Candidate>();
  const skipped = new Set<string>();
  const add = (name: string, eligible: boolean, version?: string): void => {
    if (ignored.has(name)) return;
    if (!eligible || name.length > 214 || !PACKAGE.test(name) || (!includeScoped && name.startsWith("@"))) {
      skipped.add(name);
      return;
    }
    candidates.set(`${name}:${version ?? ""}`, { name, version });
  };

  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [status, path] = [fields[i], fields[i + 1]];
    const before = status === "A" ? {} : readBlob(root, `HEAD:${path}`);
    const after = readBlob(root, `:${path}`);
    if (path === "package.json" || path.endsWith("/package.json")) {
      const previous = manifestEntries(before);
      for (const [key, spec] of manifestEntries(after)) {
        if (previous.get(key) === spec) continue;
        const value = spec.trim();
        add(key.slice(key.indexOf(":") + 1), RANGE.test(value) || VERSION.test(value) || value === "latest",
          VERSION.test(value) ? value : undefined);
      }
      continue;
    }
    if (after.lockfileVersion !== 2 && after.lockfileVersion !== 3) {
      throw new PilotError("Для registry-check нужен npm lockfile версии 2 или 3.", { exitCode: 2 });
    }
    const previous = record(before.packages);
    for (const [location, raw] of Object.entries(record(after.packages))) {
      const name = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(location)?.[1];
      if (!name) continue;
      const { version, resolved, link } = record(raw);
      const old = record(previous[location]);
      if (version === old.version && resolved === old.resolved && link === old.link && Object.hasOwn(previous, location)) continue;
      const publicVersion = typeof version === "string" && VERSION.test(version) ? version : undefined;
      add(name, !link && !!publicVersion && typeof resolved === "string" && resolved.startsWith(`${REGISTRY}/`) &&
        (record(raw).name === undefined || record(raw).name === name), publicVersion);
    }
  }
  return { candidates: [...candidates.values()], skipped: skipped.size };
}

async function readMetadata(response: Response): Promise<Record<string, unknown>> {
  if (!response.body) throw new Error("Missing body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY) {
        await reader.cancel();
        throw new Error("Metadata limit exceeded");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return record(JSON.parse(text + decoder.decode()));
}

export async function checkStagedRegistry(input: RegistryInput, request = fetch, now = Date.now()) {
  const byName = new Map<string, Set<string>>();
  for (const { name, version } of input.candidates) {
    const versions = byName.get(name) ?? new Set<string>();
    if (version) versions.add(version);
    byName.set(name, versions);
  }
  if (byName.size > MAX_PACKAGES) throw new PilotError(`Превышен лимит проверки: ${MAX_PACKAGES} npm-пакетов.`, { exitCode: 2 });
  const names = [...byName.keys()].sort();
  const findings: Array<{ name: string; issue: RegistryIssue; version?: string }> = [];
  const deadline = AbortSignal.timeout(15_000);
  for (let start = 0; start < names.length; start += 4) {
    await Promise.all(names.slice(start, start + 4).map(async (name) => {
      try {
        deadline.throwIfAborted();
        const response = await request(`${REGISTRY}/${encodeURIComponent(name)}`, {
          redirect: "error",
          signal: AbortSignal.any([deadline, AbortSignal.timeout(4_000)]),
        });
        if (response.status === 404 || response.status === 410) {
          findings.push({ name, issue: "missing-package" });
          await response.body?.cancel().catch(() => undefined);
          return;
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error("Unexpected registry status");
        }
        const metadata = await readMetadata(response);
        const versions = record(metadata.versions);
        if (metadata.name !== name || Object.keys(versions).length === 0) throw new Error("Invalid registry metadata");
        for (const version of byName.get(name) ?? []) {
          if (!Object.hasOwn(versions, version)) findings.push({ name, version, issue: "missing-version" });
        }
        const created = record(metadata.time).created;
        const createdAt = typeof created === "string" ? Date.parse(created) : NaN;
        if (Number.isFinite(createdAt) && now - createdAt >= 0 && now - createdAt < 7 * 86_400_000) {
          findings.push({ name, issue: "recent-package" });
        }
      } catch {
        findings.push({ name, issue: "unverified" });
      }
    }));
  }
  findings.sort((a, b) => a.name.localeCompare(b.name, "en") || a.issue.localeCompare(b.issue, "en") ||
    (a.version ?? "").localeCompare(b.version ?? "", "en"));
  return { checked: names.length - findings.filter(({ issue }) => issue === "unverified").length, skipped: input.skipped, findings };
}
