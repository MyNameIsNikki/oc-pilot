import assert from "node:assert/strict";
import test from "node:test";
import { analyzeTestWeakness, describeTestWeakening } from "./test-weakening.js";

function makeDiff(file: string, body: string[]): string {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,1 +1,${body.length} @@`,
    ...body,
  ].join("\n");
}

test("counts blank context lines when computing line numbers", () => {
  const diff = makeDiff("tests/wallet.test.ts", [
    " const setup = prepare();",
    "",
    '+  it.skip("withdraws", () => {})',
    " const teardown = cleanup();",
  ]);
  const findings = analyzeTestWeakness(diff);
  assert.deepEqual(findings.map((finding) => [finding.kind, finding.line]), [["skipped-test", 3]]);
});

test("flags skipped and focused tests in added lines", () => {
  const diff = makeDiff("tests/wallet.test.ts", [
    '+  it.skip("withdraws", () => {})',
    '+  describe.only("deposits", () => {})',
    '+  xit("legacy path", () => {})',
  ]);
  const findings = analyzeTestWeakness(diff);
  assert.deepEqual(findings.map((finding) => finding.kind), [
    "skipped-test",
    "focused-test",
    "skipped-test",
  ]);
  assert.deepEqual(findings.map((finding) => finding.line), [1, 2, 3]);
  assert.equal(findings[0]?.file, "tests/wallet.test.ts");
});

test("flags removed assertions that were not replaced", () => {
  const diff = makeDiff("src/wallet.spec.ts", [
    "-  expect(balance).toBe(0)",
    "-  expect(history).toHaveLength(2)",
    "+  // TODO verify balance",
  ]);
  const findings = analyzeTestWeakness(diff).filter((finding) => finding.kind === "removed-assertions");
  assert.equal(findings.length, 1);
  assert.match(findings[0]?.detail ?? "", /удалено проверок: 2/);
});

test("does not flag assertions that were rewritten", () => {
  const diff = makeDiff("src/wallet.spec.ts", [
    "-  expect(balance).toBe(0)",
    "+  expect(balance).toBe(0.0)",
  ]);
  assert.deepEqual(analyzeTestWeakness(diff), []);
});

test("flags commented-out assertions and raised timeouts", () => {
  const diff = makeDiff("__tests__/pay.test.js", [
    "+  // expect(result).toBe(42)",
    "+  jest.setTimeout(30000)",
    "+  setTimeout(500)",
  ]);
  const findings = analyzeTestWeakness(diff);
  assert.deepEqual(findings.map((finding) => finding.kind), [
    "commented-assertion",
    "raised-timeout",
  ]);
});

test("ignores non-test files and unchanged assertions", () => {
  const diff = makeDiff("src/runner.ts", [
    "+  it.skip(\"not a test\", () => {})",
    "+  // expect(nothing)",
  ]);
  assert.deepEqual(analyzeTestWeakness(diff), []);

  const untouched = makeDiff("tests/app.test.ts", ["+  it(\"works\", () => {})"]);
  assert.deepEqual(analyzeTestWeakness(untouched), []);
});

test("flags a strict matcher replaced by an existence check", () => {
  const diff = makeDiff("src/wallet.spec.ts", [
    "-  expect(balance).toEqual(0)",
    "+  expect(balance).toBeDefined()",
  ]);
  const findings = analyzeTestWeakness(diff);
  assert.deepEqual(findings.map((finding) => finding.kind), ["weakened-matcher"]);
});

test("flags suppressed type checks and swallowed assertions", () => {
  const diff = makeDiff("tests/pay.test.ts", [
    "+  // @ts-ignore",
    "+  try { expect(total).toBe(42); } catch (error) {}",
  ]);
  const findings = analyzeTestWeakness(diff);
  assert.deepEqual(findings.map((finding) => finding.kind), [
    "suppressed-type-check",
    "swallowed-assertion",
  ]);
});

test("flags a removed test that was not replaced", () => {
  const diff = makeDiff("tests/wallet.test.ts", [
    '-  it("withdraws", () => {})',
    '+  it("withdraws from savings", () => {})',
  ]);
  const removed = analyzeTestWeakness(diff).filter((finding) => finding.kind === "removed-test");
  assert.equal(removed.length, 1);
  assert.match(removed[0]?.detail ?? "", /withdraws/);
});

test("does not flag a removed test with the same name", () => {
  const diff = makeDiff("tests/wallet.test.ts", [
    '-  it("withdraws", () => {})',
    '+  it("withdraws", () => {})',
  ]);
  assert.deepEqual(analyzeTestWeakness(diff), []);
});

test("describeTestWeakening lists findings and caps the list", () => {
  const findings = Array.from({ length: 12 }, (_, index) => ({
    file: "tests/a.test.ts",
    line: index + 1,
    kind: "skipped-test" as const,
    detail: "тест помечен как .skip",
  }));
  const text = describeTestWeakening(findings);
  const lines = text.split("\n");
  assert.equal(lines.length, 11);
  assert.match(lines[0] ?? "", /tests\/a\.test\.ts:1 \[skipped-test\]/);
  assert.match(text, /…и ещё 2/);
});

test("detects removed node:assert checks even when a whole test file is deleted", () => {
  const diff = [
    'diff --git "a/test space.test.ts" "b/test space.test.ts"',
    '--- "a/test space.test.ts"',
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '-assert.equal(actual, expected);',
    '-assert.deepStrictEqual(result, expected);',
  ].join("\n");
  const findings = analyzeTestWeakness(diff);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.kind, "removed-assertions");
  assert.equal(findings[0]?.file, "test space.test.ts");
  assert.match(findings[0]?.detail ?? "", /удалено проверок: 2/);
});

test("detects new source suppressions without treating documentation or context as findings", () => {
  const diff = makeDiff("src/app.ts", [
    " // @ts-ignore already present",
    "+// @ts-ignore new directive",
    "+/* eslint-disable-next-line */",
    "+const result = value as any;",
    "+const docs = 'const result = value as any';",
    "+const invariant = 'eslint-disable';",
    "+const stable: unknown = value;",
  ]);
  assert.deepEqual(analyzeTestWeakness(diff).map(({ kind, line }) => [kind, line]), [
    ["suppressed-type-check", 2], ["disabled-lint", 3], ["explicit-any", 4],
  ]);
});

test("detects newly disabled ESLint security rules, not enabled rules or other files", () => {
  const rules = ['+"security/detect-eval-with-expression": ["off"],', '+"no-unsanitized/method": 2,'];
  assert.deepEqual(analyzeTestWeakness(makeDiff("eslint.config.js", rules)).map(({ kind }) => kind), ["weakened-security-rule"]);
  assert.deepEqual(analyzeTestWeakness(makeDiff("src/rule-data.js", rules)), []);
});
