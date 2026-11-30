import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCli } from "../test-support/cli.js";

test("blindfold privacy preview exports only the redacted fragment", () => {
  const cwd = mkdtempSync(join(tmpdir(), "oc-pilot-blindfold-preview-"));
  try {
    writeFileSync(join(cwd, "private-name.ts"), '// private comment\nconst customer = { internalKey: "private value", threshold: 918273 };\nif (customer.threshold) customer.internalKey;');
    const result = runCli(["lab", "blindfold", "--file", "private-name.ts", "--privacy-preview", "--json"], cwd);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /private|customer|internalKey|threshold|918273|mapping/);
    assert.deepEqual(JSON.parse(result.stdout), {
      code: ' \nconst id_A = { id_B: "[redacted]", id_C: 0 };\nif (id_A.id_C) id_A.id_B;',
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("blindfold privacy preview produces no fragment for unsupported syntax", () => {
  const cwd = mkdtempSync(join(tmpdir(), "oc-pilot-blindfold-preview-"));
  try {
    writeFileSync(join(cwd, "input.ts"), 'const value = `private ${`nested`}`;');
    const result = runCli(["lab", "blindfold", "--file", "input.ts", "--privacy-preview", "--json"], cwd);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout.trim(), "");
    assert.doesNotMatch(result.stderr, /private|nested/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
