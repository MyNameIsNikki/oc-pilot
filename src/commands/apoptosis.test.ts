import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { checkExpiry } from "../core/expiry.js";
import { runCli } from "../test-support/cli.js";

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

function fixture(t: TestContext): string {
  const cwd = mkdtempSync(join(tmpdir(), "oc-pilot-expiry-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-q");
  return cwd;
}

test("expiry checks committed marker lines, validates dates and includes the entire UTC deadline day", (t) => {
  const cwd = fixture(t);
  const file = "temporary code.ts";
  writeFileSync(join(cwd, file), [
    "// @expires 2000-02-28 private fixture details",
    "/* @expires 2000-02-29 */",
    "// @expires 2000-03-01",
    "// @expires 2001-02-29",
    "const example = '// @expires 1999-12-31';",
  ].join("\r\n"));
  git(cwd, "add", file);
  git(cwd, "-c", "user.name=Expiry test", "-c", "user.email=expiry@example.invalid", "commit", "-qm", "fixture");
  writeFileSync(join(cwd, file), "// staged replacement without a date\n");
  git(cwd, "add", file);
  assert.deepEqual(checkExpiry(cwd, new Date("2000-02-29T23:59:59Z")), {
    as_of: "2000-02-29",
    findings: [
      { file, line: 1, reason: "expired", date: "2000-02-28" },
      { file, line: 4, reason: "invalid" },
    ],
  });
  const result = runCli(["lab", "apoptosis", "check", "--json"], cwd);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).findings.length, 4);
  assert.doesNotMatch(result.stdout, /private fixture details|staged replacement/);
});

test("expiry fails closed without a commit and passes a commit without markers", (t) => {
  const cwd = fixture(t);
  const args = ["lab", "apoptosis", "check", "--json"];
  assert.equal(runCli(args, cwd).status, 2);
  git(cwd, "-c", "user.name=Expiry test", "-c", "user.email=expiry@example.invalid", "commit", "--allow-empty", "-qm", "fixture");
  const result = runCli(args, cwd);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).findings, []);
});
