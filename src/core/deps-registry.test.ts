import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkStagedRegistry, stagedRegistryCandidates } from "./deps-registry.js";
import { runGit } from "./git.js";

test("registry candidates use staged manifests and public npm lockfile entries only", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "pilot-registry-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => {
    const result = runGit(args, cwd);
    assert.equal(result.status, 0, result.stderr);
  };
  const write = (path: string, value: unknown) => writeFileSync(join(cwd, path), JSON.stringify(value));
  git("init");
  write("package.json", { name: "workspace", dependencies: { unchanged: "^1.0.0" } });
  git("add", "package.json");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-m", "base");
  mkdirSync(join(cwd, "nested package"));
  write("nested package/package.json", { dependencies: { "from-nested": "1.0.0" } });
  write("package.json", { dependencies: { unchanged: "^1.0.0", added: "^2.0.0", "@private/example": "1.0.0", local: "file:../local" } });
  write("package-lock.json", { lockfileVersion: 3, packages: {
    "node_modules/added": { version: "2.0.1", resolved: "https://registry.npmjs.org/added/-/added-2.0.1.tgz" },
    "node_modules/foreign": { version: "3.0.0", resolved: "https://example.test/foreign.tgz" },
  } });
  git("add", "package.json", "package-lock.json", "nested package/package.json");
  write("package.json", { dependencies: { unstaged: "3.0.0" } });
  const result = stagedRegistryCandidates(cwd);
  assert.equal(result.skipped, 3);
  assert.deepEqual(result.candidates.map(({ name, version }) => `${name}:${version ?? ""}`).sort(), [
    "added:", "added:2.0.1", "from-nested:1.0.0",
  ]);
  const optedIn = stagedRegistryCandidates(cwd, ["from-nested"], true);
  assert.ok(optedIn.candidates.some(({ name }) => name === "@private/example"));
  assert.ok(!optedIn.candidates.some(({ name }) => name === "from-nested"));
});

test("registry check distinguishes missing packages and versions, fresh names and unverified requests", async () => {
  const requests: string[] = [];
  const request: typeof fetch = async (url, init) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.origin, "https://registry.npmjs.org");
    assert.equal(init?.redirect, "error");
    assert.ok(init.signal);
    const name = decodeURIComponent(parsed.pathname.slice(1));
    requests.push(name);
    if (name === "absent") return new Response(null, { status: 404 });
    if (name === "unavailable") return new Response(null, { status: 429 });
    return Response.json({ name, versions: { "1.0.0": {} }, time: { created: "2026-11-22T00:00:00Z" } });
  };
  const result = await checkStagedRegistry({ skipped: 1, candidates: [
    { name: "absent" }, { name: "@scope/fresh", version: "1.0.0" }, { name: "@scope/fresh", version: "2.0.0" },
    { name: "unavailable" },
  ] }, request, Date.parse("2026-11-24T00:00:00Z"));
  assert.deepEqual(requests.sort(), ["@scope/fresh", "absent", "unavailable"]);
  assert.deepEqual(result, { checked: 2, skipped: 1, findings: [
    { name: "@scope/fresh", version: "2.0.0", issue: "missing-version" },
    { name: "@scope/fresh", issue: "recent-package" },
    { name: "absent", issue: "missing-package" },
    { name: "unavailable", issue: "unverified" },
  ] });
});
