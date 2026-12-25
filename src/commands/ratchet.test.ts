import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { initGitRepo, stageFile } from "../test-support/git-fixture.js";
import { runCli } from "../test-support/cli.js";

interface StatusPayload {
  schemaVersion: number;
  baseline: string;
  version: number;
  createdAt: string;
  pruned: boolean;
  scanned: string[];
  entries: { total: number; byKind: Record<string, number> };
  current: { total: number; byKind: Record<string, number> };
  matched: { total: number; byKind: Record<string, number> };
  stale: { total: number; byKind: Record<string, number> };
  new: { total: number; byKind: Record<string, number> };
  prune: { updated: boolean; removed: number; remaining: number };
}

test("ratchet status reports matches, stale and new entries, and --prune drops stale ones", (t) => {
  const dir = initGitRepo(t, "oc-pilot-ratchet-status-");
  const risky = ["const { exec } = require(\"child_process\");", "exec(req.query.cmd);", ""].join("\n");
  stageFile(dir, "src/handler.js", risky);

  const created = runCli(["preflight", "--staged", "--no-deps", "--no-slop", "--update-baseline", "--json"], dir);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  const baselinePath = join(dir, ".oc-pilot", "ratchet.json");
  const before = JSON.parse(readFileSync(baselinePath, "utf8")) as { findings: { sast: string[] } };
  assert.ok(before.findings.sast.length >= 1);

  // Replace the staged file with safe code: the baselined SAST entries become stale.
  stageFile(dir, "src/handler.js", "export const safe = 1;\n");

  const status = runCli(["ratchet", "status", "--staged", "--no-deps", "--no-slop", "--json"], dir);
  assert.equal(status.status, 0, status.stdout + status.stderr);
  const payload = JSON.parse(status.stdout) as StatusPayload;
  assert.equal(payload.schemaVersion, 1);
  assert.equal(payload.baseline, ".oc-pilot/ratchet.json");
  assert.equal(payload.pruned, false);
  assert.equal(payload.entries.byKind.sast, before.findings.sast.length);
  assert.equal(payload.matched.byKind.sast, 0);
  assert.equal(payload.stale.byKind.sast, before.findings.sast.length);
  assert.equal(payload.new.byKind.sast, 0);
  assert.equal(payload.prune.updated, false);
  assert.deepEqual(JSON.parse(readFileSync(baselinePath, "utf8")).findings.sast, before.findings.sast);

  // A skipped check is not scanned, so its entries are neither stale nor pruned.
  const unscanned = runCli(["ratchet", "status", "--staged", "--no-deps", "--no-slop", "--no-sast", "--prune", "--json"], dir);
  assert.equal(unscanned.status, 0, unscanned.stdout + unscanned.stderr);
  const unscannedPayload = JSON.parse(unscanned.stdout) as StatusPayload;
  assert.ok(!unscannedPayload.scanned.includes("sast"));
  assert.equal(unscannedPayload.stale.byKind.sast, 0);
  assert.equal(unscannedPayload.prune.removed, 0);
  assert.equal(JSON.parse(readFileSync(baselinePath, "utf8")).findings.sast.length, before.findings.sast.length);

  const pruned = runCli(["ratchet", "status", "--staged", "--no-deps", "--no-slop", "--prune", "--json"], dir);
  assert.equal(pruned.status, 0, pruned.stdout + pruned.stderr);
  const prunedPayload = JSON.parse(pruned.stdout) as StatusPayload;
  assert.equal(prunedPayload.pruned, true);
  assert.equal(prunedPayload.prune.updated, true);
  assert.equal(prunedPayload.prune.removed, before.findings.sast.length);
  assert.equal(prunedPayload.prune.remaining, prunedPayload.entries.total - before.findings.sast.length);
  assert.deepEqual(JSON.parse(readFileSync(baselinePath, "utf8")).findings.sast, []);

  const textRu = runCli(["ratchet", "status", "--staged", "--no-deps", "--no-slop"], dir);
  assert.equal(textRu.status, 0, textRu.stderr);
  assert.match(textRu.stdout, /Baseline: \.oc-pilot\/ratchet\.json/);
  const textEn = runCli(["ratchet", "status", "--staged", "--no-deps", "--no-slop", "--lang", "en"], dir);
  assert.equal(textEn.status, 0, textEn.stderr);
  assert.match(textEn.stdout, /Baseline entries/);

  const missing = runCli(["ratchet", "status", "--staged", "--baseline", "absent-ratchet.json"], dir);
  assert.equal(missing.status, 2, missing.stdout + missing.stderr);
  const wrong = runCli(["ratchet", "bogus"], dir);
  assert.equal(wrong.status, 2, wrong.stdout + wrong.stderr);
  const help = runCli(["ratchet", "status", "--help"], dir);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /oc-pilot ratchet status/);
});
