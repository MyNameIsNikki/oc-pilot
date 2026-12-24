import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ProofArtifact } from "./prove.js";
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

test("prove writes a passing proof artifact and receipt for a benign staged change", (t) => {
  const cwd = gitRepo(t, "oc-pilot-prove-pass-");
  writeFileSync(join(cwd, "package.json"), '{"name":"fixture","version":"1.0.0"}\n');
  writeFileSync(join(cwd, "package-lock.json"), JSON.stringify({ name: "fixture", version: "1.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "fixture", version: "1.0.0" } } }) + "\n");
  execFileSync("git", ["add", "--", "package.json", "package-lock.json"], { cwd, stdio: "pipe" });
  const deploy = runCli(["honeypot", "deploy"], cwd);
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  writeFileSync(join(cwd, "value.ts"), "export const value = 1;\n");
  execFileSync("git", ["add", "--", "value.ts"], { cwd, stdio: "pipe" });

  const result = runCli(["prove", "--staged", "--command", "node --version", "--require-complete", "--no-flight", "--json"], cwd);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const proof = JSON.parse(result.stdout) as ProofArtifact;
  assert.equal(proof.version, 2);
  assert.equal(proof.decision, "pass");
  assert.equal(proof.evidenceStatus, "complete");
  assert.deepEqual(proof.evidenceReasons, []);
  assert.equal(proof.preflight.status, "pass");
  assert.equal(proof.tests?.passed, true);
  assert.match(proof.receipt.hash, /^[0-9a-f]{64}$/);

  const artifact = JSON.parse(readFileSync(join(cwd, ".git", "oc-pilot", "proof.json"), "utf8")) as ProofArtifact;
  assert.equal(artifact.decision, "pass");
  assert.ok(existsSync(join(cwd, ".git", "oc-pilot", "receipt.json")));
});

test("prove records incomplete evidence when checks are skipped and tests do not run", (t) => {
  const cwd = gitRepo(t, "oc-pilot-prove-incomplete-");
  writeFileSync(join(cwd, "value.ts"), "export const value = 1;\n");
  execFileSync("git", ["add", "--", "value.ts"], { cwd, stdio: "pipe" });

  const result = runCli(["prove", "--staged", "--no-slop", "--no-run", "--json"], cwd);
  assert.equal(result.status, 0, result.stderr);
  const proof = JSON.parse(result.stdout) as ProofArtifact;
  assert.equal(proof.version, 2);
  assert.equal(proof.decision, "incomplete");
  assert.equal(proof.evidenceStatus, "incomplete");
  assert.ok(proof.evidenceReasons.includes("tests_not_run"));
  assert.ok(proof.evidenceReasons.includes("preflight_skipped:slop"));
  assert.equal(proof.preflight.status, "pass");
  assert.equal(proof.tests, null);
  assert.match(proof.receipt.hash, /^[0-9a-f]{64}$/);

  const artifact = JSON.parse(readFileSync(join(cwd, ".git", "oc-pilot", "proof.json"), "utf8")) as ProofArtifact;
  assert.equal(artifact.decision, "incomplete");
  assert.ok(existsSync(join(cwd, ".git", "oc-pilot", "receipt.json")));

  const strict = runCli(["prove", "--staged", "--no-slop", "--no-run", "--require-complete", "--no-flight", "--json"], cwd);
  assert.equal(strict.status, 3, strict.stderr);
  assert.equal((JSON.parse(strict.stdout) as ProofArtifact).decision, "incomplete");
});

test("prove fails on a weakened test and records the failure in the artifact", (t) => {
  const cwd = gitRepo(t, "oc-pilot-prove-fail-");
  writeFileSync(join(cwd, "sample.test.ts"), "test" + ".skip('skipped', () => {});\n");
  execFileSync("git", ["add", "--", "sample.test.ts"], { cwd, stdio: "pipe" });

  const result = runCli(["prove", "--staged", "--no-slop", "--no-run", "--json"], cwd);
  assert.equal(result.status, 1, result.stderr);
  const proof = JSON.parse(result.stdout) as ProofArtifact;
  assert.equal(proof.decision, "fail");
  assert.equal(proof.preflight.status, "fail");
  assert.ok(proof.preflight.checks.some((check) => check.id === "tests" && check.status === "fail"));
});

test("prove signs the receipt and records a flight checkpoint when asked", (t) => {
  const cwd = gitRepo(t, "oc-pilot-prove-sign-");
  const key = join(cwd, "receipt.key");
  const keygen = runCli(["receipt", "--keygen", key], cwd);
  assert.equal(keygen.status, 0, keygen.stderr);

  const result = runCli([
    "prove", "--no-slop", "--no-run", "--json",
    "--sign", "--key", key, "--start-flight", "--flight-name", "prove-test",
  ], cwd);
  assert.equal(result.status, 0, result.stderr);
  const proof = JSON.parse(result.stdout) as ProofArtifact;
  assert.equal(proof.decision, "incomplete");
  assert.ok(proof.receipt.signature, "receipt should be signed");
  assert.ok(proof.flight, "flight checkpoint should be recorded");
  assert.match(proof.flight.checkpoint, /^prove-incomplete-/);

  const verify = runCli(["receipt", "--verify", "--public-key", `${key}.pub`, "--json"], cwd);
  assert.equal(verify.status, 0, verify.stdout + verify.stderr);
  assert.equal(JSON.parse(verify.stdout).signature, "valid");
});

test("prove --preset legacy disables slop and honeypot checks", (t) => {
  const cwd = gitRepo(t, "oc-pilot-prove-preset-");
  const result = runCli(["prove", "--preset", "legacy", "--no-run", "--json"], cwd);
  assert.equal(result.status, 0, result.stderr);
  const proof = JSON.parse(result.stdout) as ProofArtifact;
  const status = Object.fromEntries(proof.preflight.checks.map((check) => [check.id, check.status]));
  assert.equal(status.slop, "skip");
  assert.equal(status.honeypot, "skip");
  assert.equal(status.secrets, "pass");
  assert.equal(proof.decision, "incomplete");
});

test("prove --no-flight leaves the flight journal untouched", (t) => {
  const cwd = gitRepo(t, "oc-pilot-prove-noflight-");
  const start = runCli(["flight", "start", "--name", "idle"], cwd);
  assert.equal(start.status, 0, start.stderr);

  const result = runCli(["prove", "--no-slop", "--no-run", "--no-flight", "--json"], cwd);
  assert.equal(result.status, 0, result.stderr);
  const proof = JSON.parse(result.stdout) as ProofArtifact;
  assert.equal(proof.flight, null);
});
