import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDiffFacts,
  buildPolygraphPrompt,
  checkClaim,
  evaluatePolygraph,
  parsePolygraphClaims,
  renderPolygraph,
  type PolygraphClaim,
} from "./polygraph.js";

const FULL_DIFF = [
  "diff --git a/src/app.ts b/src/app.ts",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -1,1 +1,3 @@",
  " export const value = 1;",
  "+export function login(req) {",
  "+  return eval(req.query.code);",
  "+}",
  "diff --git a/src/app.test.ts b/src/app.test.ts",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/src/app.test.ts",
  "@@ -0,0 +1,2 @@",
  '+import { login } from "./app.js";',
  '+test("login", () => { expect(login({})).toBeDefined(); });',
  "diff --git a/package.json b/package.json",
  "--- a/package.json",
  "+++ b/package.json",
  "@@ -1,3 +1,4 @@",
  " {",
  '+  "zod": "^3.23.8",',
  '   "name": "x"',
  " }",
  "diff --git a/old.ts b/old.ts",
  "deleted file mode 100644",
  "--- a/old.ts",
  "+++ /dev/null",
  "@@ -1,1 +0,0 @@",
  "-export const old = 1;",
  "",
].join("\n");

function claim(
  kind: PolygraphClaim["kind"],
  text: string,
  polarity: PolygraphClaim["polarity"] = "positive",
): PolygraphClaim {
  return { kind, text, polarity };
}

test("parsePolygraphClaims accepts strict JSON and normalizes unknown kinds", () => {
  const parsed = parsePolygraphClaims(
    '```json\n{"claims":[{"kind":"test-added","text":"adds a regression test"},{"kind":"nonsense","text":"no new deps","negated":true}]}\n```',
  );
  assert.equal(parsed?.length, 2);
  assert.deepEqual(parsed?.[0], { kind: "test-added", text: "adds a regression test", polarity: "positive" });
  assert.equal(parsed?.[1]?.kind, "other");
  assert.equal(parsed?.[1]?.polarity, "negative");
  assert.deepEqual(parsePolygraphClaims('{"claims":[]}'), []);
  assert.deepEqual(parsePolygraphClaims('{"claims":[{"text":""}]}'), []);
  assert.equal(parsePolygraphClaims("not json"), undefined);
});

test("buildPolygraphPrompt asks for strict JSON claims and includes the message and diff", () => {
  const prompt = buildPolygraphPrompt("adds a test and no behavior change", FULL_DIFF);
  assert.match(prompt, /strict JSON/);
  assert.match(prompt, /test-added/);
  assert.match(prompt, /negative/);
  assert.match(prompt, /adds a test and no behavior change/);
  assert.match(prompt, /diff --git a\/src\/app\.ts/);
});

test("buildDiffFacts extracts files, tests, dependencies and changed lines", () => {
  const facts = buildDiffFacts(FULL_DIFF);
  assert.deepEqual(facts.added, ["src/app.test.ts"]);
  assert.deepEqual(facts.removed, ["old.ts"]);
  assert.ok(facts.modified.includes("src/app.ts"));
  assert.ok(facts.modified.includes("package.json"));
  assert.equal(facts.testsTouched, true);
  assert.equal(facts.docsTouched, false);
  assert.equal(facts.behaviorTouched, true);
  assert.ok(facts.dependencies.includes("zod"));
  assert.ok(facts.addedLines.some((line) => line.path === "src/app.ts" && line.line === 2));
});

test("removed lines starting with -- are still collected inside hunks", () => {
  const diff = [
    "diff --git a/config.yml b/config.yml",
    "--- a/config.yml",
    "+++ b/config.yml",
    "@@ -1,2 +1,1 @@",
    " keep: true",
    "---",
    "-footer: gone",
  ].join("\n");
  const facts = buildDiffFacts(diff);
  assert.deepEqual(facts.changedLines.filter((line) => line.kind === "removed").map((line) => line.text), [
    "--",
    "footer: gone",
  ]);
});

test("checkClaim supports, contradicts and leaves claims unverifiable", () => {
  const facts = buildDiffFacts(FULL_DIFF);
  assert.equal(checkClaim(claim("test-added", "adds a regression test"), facts).status, "supported");
  assert.equal(checkClaim(claim("file-added", "adds `src/app.test.ts`"), facts).status, "supported");
  assert.equal(checkClaim(claim("file-added", "adds `src/missing.ts`"), facts).status, "contradicted");
  assert.equal(checkClaim(claim("file-removed", "removes `old.ts`"), facts).status, "supported");
  assert.equal(checkClaim(claim("api-change", "changes the public API"), facts).status, "supported");
  assert.equal(checkClaim(claim("dependency", "adds `zod`"), facts).status, "supported");
  assert.equal(checkClaim(claim("dependency", "adds `lodash`"), facts).status, "contradicted");
  assert.equal(checkClaim(claim("docs", "updates the README"), facts).status, "contradicted");
  assert.equal(checkClaim(claim("security", "improves security"), facts).status, "contradicted");
  assert.equal(checkClaim(claim("behavior", "no behavior change", "negative"), facts).status, "contradicted");
  assert.equal(checkClaim(claim("refactor", "pure refactor"), facts).status, "unverifiable");
  assert.equal(checkClaim(claim("other", "makes the code nicer"), facts).status, "unverifiable");
});

test("test-added requires a visible assertion, and security improvements remain unproven by keywords", () => {
  const emptyTestDiff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1 @@",
    '+test("rejects invalid credentials", () => {});',
  ].join("\n");
  const emptyTestFacts = buildDiffFacts(emptyTestDiff);
  assert.equal(emptyTestFacts.testAssertionsAdded, false);
  assert.equal(
    checkClaim(claim("test-added", "adds a regression test"), emptyTestFacts).status,
    "unverifiable",
  );

  const assertedTestDiff = [
    emptyTestDiff,
    '+  expect(login({ password: "wrong" })).toBe(null);',
  ].join("\n");
  const assertedTestFacts = buildDiffFacts(assertedTestDiff);
  assert.equal(assertedTestFacts.testAssertionsAdded, true);
  assert.equal(
    checkClaim(claim("test-added", "adds a regression test"), assertedTestFacts).status,
    "supported",
  );

  const securityDiff = [
    "diff --git a/src/auth.ts b/src/auth.ts",
    "--- a/src/auth.ts",
    "+++ b/src/auth.ts",
    "@@ -0,0 +1,2 @@",
    "+// Improve security with token validation",
    "+export function auth() { return true; }",
  ].join("\n");
  const securityCheck = checkClaim(claim("security", "improves security"), buildDiffFacts(securityDiff));
  assert.equal(securityCheck.status, "unverifiable");
  assert.match(securityCheck.evidence, /нельзя доказать улучшение безопасности/);
});

test("test-added does not treat comments or string literals as visible assertions", () => {
  for (const apparentAssertions of [
    ['+// expect(login({ password: "wrong" })).toBe(null);'],
    ['+const example = "expect(login()).toBe(null)";'],
    ['+const example = `expect(login()).toBe(null)`;'],
    ['+const example = `', '+expect(login()).toBe(null);', '+`;'],
    ['+const example = /expect(login()).toBe(null)/;'],
    ['+const example = /[a-z/]+expect\(login\(\)\)\.toBe\(null\)/gi;'],
    ['+const example = `result: ${/expect(login()).toBe(null)/.source}`;'],
    ['+/* assert.equal(login(), null); */'],
    ['+/*', '+ expect(login()).toBe(null);', '+*/'],
  ]) {
    const diff = [
      "diff --git a/src/login.test.ts b/src/login.test.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/login.test.ts",
      `@@ -0,0 +1,${apparentAssertions.length + 2} @@`,
      '+test("rejects invalid credentials", () => {',
      ...apparentAssertions,
      '+});',
    ].join("\n");
    const facts = buildDiffFacts(diff);
    assert.equal(facts.testAssertionsAdded, false, apparentAssertions.join("\n"));
    assert.equal(checkClaim(claim("test-added", "adds a regression test"), facts).status, "unverifiable");
  }
});

test("test-added recognizes assertions in template interpolation expressions", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,3 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const diagnostic = `result: ${expect(login({ password: "wrong" })).toBe(null)}`;',
    '+});',
  ].join("\n");
  const facts = buildDiffFacts(diff);
  assert.equal(facts.testAssertionsAdded, true);
  assert.equal(checkClaim(claim("test-added", "adds a regression test"), facts).status, "supported");
});

test("test-added recognizes assertions across multiline interpolation and object braces", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,8 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const diagnostic = `result: ${format({',
    '+    value: expect(login({ password: "wrong" })).toBe(null),',
    '+  })}`;',
    '+});',
  ].join("\n");
  const facts = buildDiffFacts(diff);
  assert.equal(facts.testAssertionsAdded, true);
  assert.equal(checkClaim(claim("test-added", "adds a regression test"), facts).status, "supported");
});

test("test-added recognizes assertions after a regex literal", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,3 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const matcher = /expect\\(login\\(\\)\\)/gi; expect(login()).toBe(null);',
    '+});',
  ].join("\n");
  assert.equal(buildDiffFacts(diff).testAssertionsAdded, true);
});

test("test-added does not mask division as a regex literal", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,3 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const ratio = 10 / 2 / expect(login()).toBe(null);',
    '+});',
  ].join("\n");
  assert.equal(buildDiffFacts(diff).testAssertionsAdded, true);
});

test("test-added ignores regex literals with comment-like text and flags", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,3 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const matcher = /\\/\\* expect\\(login\\(\\)\\) \\*\\//gimsu;',
    '+});',
  ].join("\n");
  assert.equal(buildDiffFacts(diff).testAssertionsAdded, false);
});

test("test-added recognizes assertions after a regex inside interpolation", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,3 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const diagnostic = `result: ${/invalid/.test(input) && expect(login()).toBe(null)}`;',
    '+});',
  ].join("\n");
  assert.equal(buildDiffFacts(diff).testAssertionsAdded, true);
});

test("test-added ignores regex literals after return and arrow prefixes", () => {
  for (const regexLine of [
    '+  const matcher = () => /expect(login()).toBe(null)/gi;',
    '+  function matcher() { return /expect(login()).toBe(null)/gi; }',
  ]) {
    const diff = [
      "diff --git a/src/login.test.ts b/src/login.test.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/login.test.ts",
      "@@ -0,0 +1,3 @@",
      '+test("rejects invalid credentials", () => {',
      regexLine,
      '+});',
    ].join("\n");
    assert.equal(buildDiffFacts(diff).testAssertionsAdded, false, regexLine);
  }
});

test("test-added ignores regex literals in control statement bodies", () => {
  for (const regexLine of [
    '+  if (ready) /expect(login()).toBe(null)/.test(input);',
    '+  while (ready) /expect(login()).toBe(null)/.test(input);',
    '+  if (ready && nested(value)) /expect(login()).toBe(null)/.test(input);',
  ]) {
    const diff = [
      "diff --git a/src/login.test.ts b/src/login.test.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/login.test.ts",
      "@@ -0,0 +1,3 @@",
      '+test("rejects invalid credentials", () => {',
      regexLine,
      '+});',
    ].join("\n");
    assert.equal(buildDiffFacts(diff).testAssertionsAdded, false, regexLine);
  }
});

test("test-added ignores regex literals after else and do", () => {
  for (const regexLine of [
    '+  if (ready) {} else /expect(login()).toBe(null)/.test(input);',
    '+  do /expect(login()).toBe(null)/.test(input); while (ready);',
  ]) {
    const diff = [
      "diff --git a/src/login.test.ts b/src/login.test.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/login.test.ts",
      "@@ -0,0 +1,3 @@",
      '+test("rejects invalid credentials", () => {',
      regexLine,
      '+});',
    ].join("\n");
    assert.equal(buildDiffFacts(diff).testAssertionsAdded, false, regexLine);
  }
});

test("test-added carries regex-prefix context across lines without leaking past statements", () => {
  for (const [prefix, regex] of [
    ["return", "/expect(login()).toBe(null)/;"],
    ["if (ready)", "/expect(login()).toBe(null)/.test(input);"],
  ]) {
    const buildDiff = (includeRealAssertion: boolean): string => [
      "diff --git a/src/login.test.ts b/src/login.test.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/login.test.ts",
      `@@ -0,0 +1,${includeRealAssertion ? 5 : 4} @@`,
      '+test("rejects invalid credentials", () => {',
      `+  ${prefix}`,
      `+    ${regex}`,
      ...(includeRealAssertion ? ['+  expect(login()).toBe(null);'] : []),
      '+});',
    ].join("\n");
    assert.equal(buildDiffFacts(buildDiff(false)).testAssertionsAdded, false, `${prefix}: regex contents must not count`);
    assert.equal(buildDiffFacts(buildDiff(true)).testAssertionsAdded, true, `${prefix}: real assertion after the regex should count`);
  }
});

test("test-added ignores assertions inside strings in template interpolation expressions", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,3 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const diagnostic = `result: ${format("expect(login()).toBe(null)")}`;',
    '+});',
  ].join("\n");
  assert.equal(buildDiffFacts(diff).testAssertionsAdded, false);
});

test("test-added ignores assertion-like text in nested template literals", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,3 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const diagnostic = `result: ${format(`expect(login()).toBe(null)`)}`;',
    '+});',
  ].join("\n");
  assert.equal(buildDiffFacts(diff).testAssertionsAdded, false);
});

test("test-added masks assertion-like text in nested template literals with interpolation", () => {
  const diff = [
    "diff --git a/src/login.test.ts b/src/login.test.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/login.test.ts",
    "@@ -0,0 +1,3 @@",
    '+test("rejects invalid credentials", () => {',
    '+  const diagnostic = `result: ${format(`value: ${"expect(login()).toBe(null)"}`)}`;',
    '+});',
  ].join("\n");
  assert.equal(buildDiffFacts(diff).testAssertionsAdded, false);
});

test("evaluatePolygraph reports contradicted claims with evidence", () => {
  const report = evaluatePolygraph(
    FULL_DIFF,
    [claim("test-added", "adds a regression test"), claim("docs", "updates the README")],
    "staged",
  );
  assert.equal(report.status, "contradicted");
  assert.equal(report.counts.supported, 1);
  assert.equal(report.counts.contradicted, 1);
  assert.match(report.summary, /\[CLAIM CONTRADICTED\]/);
  assert.match(report.content, /src\/app\.test\.ts/);
  assert.match(report.content, /документация не тронута/);
});

test("evaluatePolygraph verifies consistent claims and marks empty input inconclusive", () => {
  const verified = evaluatePolygraph(
    FULL_DIFF,
    [claim("test-added", "adds a regression test"), claim("file-added", "adds `src/app.test.ts`")],
    "staged",
  );
  assert.equal(verified.status, "verified");
  assert.match(verified.summary, /\[POLYGRAPH VERIFIED\]/);

  const empty = evaluatePolygraph(FULL_DIFF, [], "staged");
  assert.equal(empty.status, "inconclusive");
  assert.match(empty.summary, /\[POLYGRAPH INCONCLUSIVE\]/);

  const other = evaluatePolygraph(FULL_DIFF, [claim("other", "improves the vibe")], "staged");
  assert.equal(other.status, "inconclusive");
});

test("renderPolygraph shows status, claims and evidence", () => {
  const report = evaluatePolygraph(FULL_DIFF, [claim("test-added", "adds a regression test")], "staged");
  const text = renderPolygraph(report);
  assert.match(text, /Polygraph: verified/);
  assert.match(text, /test-added/);
  assert.match(text, /src\/app\.test\.ts/);
});
