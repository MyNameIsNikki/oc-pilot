import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runCli } from "../test-support/cli.js";

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

test("no-argument CLI reports scope and does not score an empty diff", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "oc-pilot-hygiene-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-q");
  writeFileSync(join(cwd, "untracked.ts"), "export const missing = true;\n");
  const result = runCli([], cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /AI Hygiene Score: нет оценки/);
  assert.match(result.stdout, /только staged/);
  assert.match(result.stdout, /npx oc-pilot check preflight --staged/);
  assert.doesNotMatch(result.stdout, /untracked\.ts/);
});

test("no-argument CLI detects weakened tests and suggests a scoped follow-up", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "oc-pilot-hygiene-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-q");
  writeFileSync(join(cwd, "sample.test.ts"), "test.skip('example', () => {});\n");
  git(cwd, "add", "sample.test.ts");
  const result = runCli([], cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /AI Hygiene Score: 90\/100/);
  assert.match(result.stdout, /sample\.test\.ts:1 — skipped-test/);
  assert.match(result.stdout, /npx oc-pilot test guard --fail-on-weakening --staged/);
  assert.doesNotMatch(result.stdout, /test\.skip\(/);
});

test("oversized diffs are reported as incomplete, not clean", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "oc-pilot-hygiene-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-q");
  writeFileSync(join(cwd, "large.txt"), "ordinary line\n".repeat(25_000));
  git(cwd, "add", "large.txt");
  const result = runCli([], cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /AI Hygiene Score: нет оценки/);
  assert.match(result.stdout, /Быстрая проверка не завершена/);
});
