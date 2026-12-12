import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runCli } from "../test-support/cli.js";
import { VERSION } from "../version.js";

interface Manifest {
  version: number;
  server: string;
  serverVersion: string;
  readOnlyByDefault: boolean;
  tools: Array<{
    tool: string;
    policy: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    writeActions: string[];
    writeFlags: string[];
    confirmActions: string[];
    confirmAlways: boolean;
  }>;
  compactTools: string[];
  digest: string;
}

function readManifest(): Manifest {
  const result = runCli(["guard", "--json"]);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as Manifest;
}

test("guard --json publishes a stable per-call coverage manifest", () => {
  const manifest = readManifest();
  assert.equal(manifest.version, 1);
  assert.equal(manifest.server, "oc-pilot");
  assert.equal(manifest.serverVersion, VERSION);
  assert.equal(manifest.readOnlyByDefault, true);
  assert.match(manifest.digest, /^sha256:[0-9a-f]{64}$/);

  const names = manifest.tools.map((tool) => tool.tool);
  assert.equal(names.length, 99);
  assert.deepEqual(names, [...names].sort());
  assert.equal(new Set(names).size, names.length);

  assert.deepEqual(manifest.compactTools, [
    "boundaries",
    "check",
    "flight_prove",
    "review",
    "scan",
    "test_guard",
  ]);
  for (const name of manifest.compactTools) assert.ok(names.includes(name), `${name} is in the catalog`);

  const policies = new Set(["read", "mixed", "write"]);
  for (const tool of manifest.tools) {
    assert.ok(policies.has(tool.policy), `${tool.tool} has a known policy`);
    assert.ok(Array.isArray(tool.writeActions));
    assert.ok(Array.isArray(tool.writeFlags));
    assert.ok(Array.isArray(tool.confirmActions));
    if (tool.policy === "write") assert.notEqual(tool.readOnlyHint, true, `${tool.tool} is not declared read-only`);
  }

  assert.equal(manifest.tools.filter((tool) => tool.policy === "write").length, 14);
  assert.equal(manifest.tools.filter((tool) => tool.confirmActions.length > 0 || tool.confirmAlways).length, 4);
});

test("guard --check reports that declarations match the enforced gates", () => {
  const result = runCli(["guard", "--check"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /99/);
});

test("guard prints a human summary with the digest", () => {
  const result = runCli(["guard"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /sha256:[0-9a-f]{64}/);
  assert.match(result.stderr, /--allow-write/);
});

test("guard rejects positional arguments and explains --help", () => {
  const bogus = runCli(["guard", "bogus"]);
  assert.equal(bogus.status, 2);

  const help = runCli(["guard", "--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.ok(help.stdout.includes("Использование:"));
});

test("guard --verify accepts its own manifest and rejects a tampered one", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-guard-"));
  try {
    const manifest = readManifest();
    const clean = join(dir, "coverage.json");
    writeFileSync(clean, JSON.stringify(manifest));

    const accepted = runCli(["guard", "--verify", clean, "--json"]);
    assert.equal(accepted.status, 0, accepted.stderr);
    const report = JSON.parse(accepted.stdout) as {
      ok: boolean;
      checked: number;
      errors: string[];
      warnings: string[];
      digest: { ok: boolean };
    };
    assert.equal(report.ok, true);
    assert.equal(report.checked, manifest.tools.length);
    assert.deepEqual(report.errors, []);
    assert.equal(report.digest.ok, true);

    const tampered = join(dir, "tampered.json");
    writeFileSync(
      tampered,
      JSON.stringify({
        tools: manifest.tools.map((tool) => ({
          tool: tool.tool,
          policy: tool.tool === "stats" ? "read" : tool.policy,
        })),
        digest: manifest.digest,
      }),
    );
    const rejected = runCli(["guard", "--verify", tampered]);
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /stats: declared read but the server requires --allow-write/);

    const broken = join(dir, "broken.json");
    writeFileSync(broken, "{not json");
    assert.equal(runCli(["guard", "--verify", broken]).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
