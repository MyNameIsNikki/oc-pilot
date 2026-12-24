import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runCli } from "../test-support/cli.js";

function gitRepo(t: { after: (fn: () => void) => void }, prefix: string): string {
  const cwd = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd });
  execFileSync("git", ["config", "user.name", "Test"], { cwd });
  writeFileSync(join(cwd, "README.md"), "# test\n");
  execFileSync("git", ["add", "--", "README.md"], { cwd, stdio: "pipe" });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd, stdio: "pipe" });
  return cwd;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

test("preflight ratchet suppresses baselined findings and fails on new ones", (t) => {
  const cwd = gitRepo(t, "oc-pilot-ratchet-");
  mkdirSync(join(cwd, "src"), { recursive: true });
  const vulnerable = ['const { exec } = require("child_process");', "exec(req.query.cmd);", ""].join("\n");
  writeFileSync(join(cwd, "src", "app.js"), vulnerable);
  git(cwd, "add", "src/app.js");

  const first = runCli(["preflight", "--staged", "--no-deps", "--no-slop", "--json"], cwd);
  assert.equal(first.status, 1, first.stderr);
  const firstPayload = JSON.parse(first.stdout) as {
    schemaVersion: number;
    checks: Array<{ id: string; status: string }>;
    ratchet?: unknown;
  };
  assert.equal(firstPayload.schemaVersion, 1);
  assert.equal(firstPayload.checks.find((check) => check.id === "sast")?.status, "fail");
  assert.equal(firstPayload.ratchet, undefined);

  const update = runCli(["preflight", "--staged", "--no-deps", "--no-slop", "--update-baseline", "--json"], cwd);
  assert.equal(update.status, 0, update.stdout + update.stderr);
  const updated = JSON.parse(update.stdout) as {
    ratchet: { baseline: string; updated: boolean; total: number; suppressed: number; remaining: number; entries: number };
    checks: Array<{ id: string; status: string }>;
  };
  assert.equal(updated.ratchet.baseline, ".oc-pilot/ratchet.json");
  assert.equal(updated.ratchet.updated, true);
  assert.ok(updated.ratchet.total >= 1);
  assert.equal(updated.ratchet.remaining, 0);
  assert.equal(updated.ratchet.suppressed, updated.ratchet.total);
  assert.equal(updated.ratchet.entries, updated.ratchet.total);
  assert.equal(updated.checks.find((check) => check.id === "sast")?.status, "pass");

  const baselineFile = JSON.parse(readFileSync(join(cwd, ".oc-pilot", "ratchet.json"), "utf8")) as {
    version: number;
    findings: { sast: string[] };
  };
  assert.equal(baselineFile.version, 1);
  assert.ok(baselineFile.findings.sast.length >= 1);
  for (const fingerprint of baselineFile.findings.sast) assert.match(fingerprint, /^[0-9a-f]{32}$/);

  const repeat = runCli(["preflight", "--staged", "--no-deps", "--no-slop", "--baseline", ".oc-pilot/ratchet.json", "--json"], cwd);
  assert.equal(repeat.status, 0, repeat.stderr);
  const repeatPayload = JSON.parse(repeat.stdout) as {
    ratchet: { updated: boolean; suppressed: number; remaining: number; total: number };
  };
  assert.equal(repeatPayload.ratchet.updated, false);
  assert.equal(repeatPayload.ratchet.remaining, 0);
  assert.equal(repeatPayload.ratchet.suppressed, updated.ratchet.total);

  // Default baseline file is picked up without --baseline; a new file yields a new fingerprint.
  writeFileSync(join(cwd, "src", "other.js"), vulnerable);
  git(cwd, "add", "src/other.js");
  const regression = runCli(["preflight", "--staged", "--no-deps", "--no-slop", "--json"], cwd);
  assert.equal(regression.status, 1, regression.stderr);
  const regressionPayload = JSON.parse(regression.stdout) as {
    ratchet: { updated: boolean; suppressed: number; remaining: number };
    checks: Array<{ id: string; status: string }>;
  };
  assert.equal(regressionPayload.ratchet.updated, false);
  assert.ok(regressionPayload.ratchet.suppressed >= 1);
  assert.ok(regressionPayload.ratchet.remaining >= 1);
  assert.equal(regressionPayload.checks.find((check) => check.id === "sast")?.status, "fail");

  const missing = runCli(["preflight", "--staged", "--no-deps", "--no-slop", "--baseline", "missing-ratchet.json", "--json"], cwd);
  assert.equal(missing.status, 2, missing.stdout + missing.stderr);
});

test("prove --verify checks artifact, receipt, decision and signature offline", (t) => {
  const cwd = gitRepo(t, "oc-pilot-verify-");
  writeFileSync(join(cwd, "package.json"), '{"name":"fixture","version":"1.0.0"}\n');
  writeFileSync(
    join(cwd, "package-lock.json"),
    JSON.stringify({ name: "fixture", version: "1.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "fixture", version: "1.0.0" } } }) + "\n",
  );
  git(cwd, "add", "--", "package.json", "package-lock.json");
  const deploy = runCli(["honeypot", "deploy"], cwd);
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  writeFileSync(join(cwd, "value.ts"), "export const value = 1;\n");
  git(cwd, "add", "--", "value.ts");

  const key = join(cwd, "receipt.key");
  const keygen = runCli(["receipt", "--keygen", key], cwd);
  assert.equal(keygen.status, 0, keygen.stderr);
  const proved = runCli(
    ["prove", "--staged", "--command", "node --version", "--sign", "--key", key, "--require-complete", "--no-flight", "--json"],
    cwd,
  );
  assert.equal(proved.status, 0, proved.stdout + proved.stderr);
  const proof = JSON.parse(proved.stdout) as {
    schemaVersion: number;
    decision: string;
    [key: string]: unknown;
  };
  assert.equal(proof.schemaVersion, 1);
  assert.equal(proof.decision, "pass");

  const verified = runCli(["prove", "--verify", "--public-key", `${key}.pub`, "--check-commit", "--json"], cwd);
  assert.equal(verified.status, 0, verified.stdout + verified.stderr);
  const report = JSON.parse(verified.stdout) as {
    schemaVersion: number;
    ok: boolean;
    hashOk: boolean;
    bound: boolean;
    decisionConsistent: boolean;
    signature: string;
    commit: { artifact: string | null; head: string | null; matches: boolean | null };
    warnings: string[];
    reasons: string[];
  };
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.ok, true);
  assert.equal(report.hashOk, true);
  assert.equal(report.bound, true);
  assert.equal(report.decisionConsistent, true);
  assert.equal(report.signature, "valid");
  assert.equal(report.commit.matches, true);
  assert.deepEqual(report.reasons, []);

  // A tampered verdict no longer matches the receipt evidence.
  writeFileSync(join(cwd, "tampered.json"), JSON.stringify({ ...proof, decision: "fail", evidenceStatus: "failed" }));
  const tamperedProof = runCli(
    ["prove", "--verify", "tampered.json", "--receipt", ".git/oc-pilot/receipt.json", "--public-key", `${key}.pub`, "--json"],
    cwd,
  );
  assert.equal(tamperedProof.status, 1, tamperedProof.stdout + tamperedProof.stderr);
  const tamperedProofReport = JSON.parse(tamperedProof.stdout) as { ok: boolean; decisionConsistent: boolean; reasons: string[] };
  assert.equal(tamperedProofReport.ok, false);
  assert.equal(tamperedProofReport.decisionConsistent, false);
  assert.ok(tamperedProofReport.reasons.length > 0);

  // A receipt edited without updating its hash is rejected.
  const receipt = JSON.parse(readFileSync(join(cwd, ".git", "oc-pilot", "receipt.json"), "utf8")) as {
    tests: { command: string };
  };
  receipt.tests.command = "echo ok";
  writeFileSync(join(cwd, ".git", "oc-pilot", "receipt-edited.json"), JSON.stringify(receipt));
  const editedReceipt = runCli(
    ["prove", "--verify", "--receipt", ".git/oc-pilot/receipt-edited.json", "--public-key", `${key}.pub`, "--json"],
    cwd,
  );
  assert.equal(editedReceipt.status, 1, editedReceipt.stdout + editedReceipt.stderr);
  const editedReport = JSON.parse(editedReceipt.stdout) as { ok: boolean; hashOk: boolean; bound: boolean };
  assert.equal(editedReport.ok, false);
  assert.equal(editedReport.hashOk, false);

  const missingReceipt = runCli(["prove", "--verify", "--receipt", "missing-receipt.json", "--json"], cwd);
  assert.equal(missingReceipt.status, 1, missingReceipt.stdout + missingReceipt.stderr);
  const missingReport = JSON.parse(missingReceipt.stdout) as { ok: boolean; reasons: string[] };
  assert.equal(missingReport.ok, false);
  assert.ok(missingReport.reasons.some((reason) => reason.includes("квитанция")));

  // Moving HEAD keeps the artifact valid but is reported, and --check-commit makes it blocking.
  writeFileSync(join(cwd, "after.txt"), "next\n");
  git(cwd, "add", "--", "after.txt");
  git(cwd, "commit", "-q", "-m", "next");
  const moved = runCli(["prove", "--verify", "--public-key", `${key}.pub`, "--json"], cwd);
  assert.equal(moved.status, 0, moved.stdout + moved.stderr);
  const movedReport = JSON.parse(moved.stdout) as { ok: boolean; commit: { matches: boolean | null }; warnings: string[] };
  assert.equal(movedReport.ok, true);
  assert.equal(movedReport.commit.matches, false);
  assert.ok(movedReport.warnings.includes("commit_mismatch"));
  const strict = runCli(["prove", "--verify", "--public-key", `${key}.pub`, "--check-commit", "--json"], cwd);
  assert.equal(strict.status, 1, strict.stdout + strict.stderr);
  const strictReport = JSON.parse(strict.stdout) as { ok: boolean; reasons: string[] };
  assert.equal(strictReport.ok, false);
  assert.ok(strictReport.reasons.some((reason) => reason.includes("HEAD")));
});

test("prove --verify accepts an unsigned incomplete artifact and reports missing signature", (t) => {
  const cwd = gitRepo(t, "oc-pilot-verify-incomplete-");
  writeFileSync(join(cwd, "value.ts"), "export const value = 1;\n");
  git(cwd, "add", "--", "value.ts");
  const proved = runCli(["prove", "--staged", "--no-slop", "--no-run", "--no-flight", "--json"], cwd);
  assert.equal(proved.status, 0, proved.stdout + proved.stderr);
  assert.equal(JSON.parse(proved.stdout).decision, "incomplete");

  const verified = runCli(["prove", "--verify", "--json"], cwd);
  assert.equal(verified.status, 0, verified.stdout + verified.stderr);
  const report = JSON.parse(verified.stdout) as { ok: boolean; decision: string; signature: string; warnings: string[] };
  assert.equal(report.ok, true);
  assert.equal(report.decision, "incomplete");
  assert.equal(report.signature, "missing");
  assert.ok(report.warnings.includes("signature_missing"));

  const absent = runCli(["prove", "--verify", "no-such-proof.json", "--json"], cwd);
  assert.equal(absent.status, 1, absent.stdout + absent.stderr);
  const absentReport = JSON.parse(absent.stdout) as { ok: boolean; reasons: string[] };
  assert.equal(absentReport.ok, false);
  assert.ok(absentReport.reasons.some((reason) => reason.includes("не найдено")));
});
