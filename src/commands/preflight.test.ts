import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SarifLog } from "../core/sarif.js";
import { runCli } from "../test-support/cli.js";

test("preflight SARIF annotates staged findings without source text and keeps the gate exit code", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "oc-pilot-preflight-sarif-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  const file = "sample test.test.ts";
  writeFileSync(join(cwd, file), "test.skip('private fixture label', () => {});\n");
  execFileSync("git", ["add", "--", file], { cwd, stdio: "pipe" });
  const args = ["check", "preflight", "--staged", "--no-slop"];
  const ordinary = runCli([...args, "--json"], cwd);
  assert.equal(ordinary.status, 1, ordinary.stderr);
  assert.equal(JSON.parse(ordinary.stdout).status, "fail");

  const output = join(cwd, "report.sarif");
  const result = runCli([...args, "--format", "sarif", "-o", output], cwd);
  assert.equal(result.status, ordinary.status, result.stderr);
  const raw = readFileSync(output, "utf8");
  const doc = JSON.parse(raw) as SarifLog;
  assert.equal(doc.version, "2.1.0");
  const [run] = doc.runs;
  assert.ok(run.tool.driver.rules.some((rule) => rule.id === "oc-pilot/tests/skipped-test"));
  assert.deepEqual(run.results.find((finding) => finding.ruleId === "oc-pilot/tests/skipped-test"), {
    ruleId: "oc-pilot/tests/skipped-test",
    level: "error",
    message: { text: "Test weakening: skipped-test." },
    locations: [{ physicalLocation: { artifactLocation: { uri: "sample%20test.test.ts" }, region: { startLine: 1 } } }],
  });
  assert.doesNotMatch(raw, /private fixture label|test\.skip\(/);

  const disabled = runCli([...args, "--no-tests", "--format", "sarif"], cwd);
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.deepEqual((JSON.parse(disabled.stdout) as SarifLog).runs[0].results, []);
});

test("staged preflight blocks new type suppressions even when the working copy is fixed", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "oc-pilot-slop-guard-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  const file = "value.ts";
  writeFileSync(join(cwd, file), "// @ts-ignore\nexport const value = 1;\n");
  execFileSync("git", ["add", "--", file], { cwd, stdio: "pipe" });
  writeFileSync(join(cwd, file), "export const value = 1;\n");

  const args = ["check", "preflight", "--staged", "--no-slop", "--format", "sarif"];
  const blocked = runCli(args, cwd);
  assert.equal(blocked.status, 1, blocked.stderr);
  const report = JSON.parse(blocked.stdout) as SarifLog;
  assert.ok(report.runs[0].results.some((result) => result.ruleId === "oc-pilot/tests/suppressed-type-check"));

  execFileSync("git", ["add", "--", file], { cwd, stdio: "pipe" });
  const fixed = runCli(args, cwd);
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.deepEqual((JSON.parse(fixed.stdout) as SarifLog).runs[0].results, []);
});
