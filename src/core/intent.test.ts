import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildIntentPrompt,
  buildSphinxPrompt,
  evaluateIntent,
  parseCriteria,
  parseIntentResults,
  parseSphinxReport,
  saveIntent,
  readPersistedIntent,
  inspectIntentDrift,
  renderIntent,
  renderSphinx,
  type IntentCriterionResult,
} from "./intent.js";

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-intent-"));
  const init = spawnSync("git", ["init", "-q"], { cwd: dir });
  assert.equal(init.status, 0);
  writeFileSync(join(dir, "app.ts"), "export const value = 1;\n", "utf8");
  assert.equal(spawnSync("git", ["add", "app.ts"], { cwd: dir }).status, 0);
  assert.equal(spawnSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "init"], { cwd: dir }).status, 0);
  return dir;
}

function commitFile(dir: string, content: string): void {
  writeFileSync(join(dir, "app.ts"), content, "utf8");
  assert.equal(spawnSync("git", ["add", "app.ts"], { cwd: dir }).status, 0);
  assert.equal(spawnSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "change"], { cwd: dir }).status, 0);
}

test("parseCriteria accepts checklists, numbered lists and plain lines", () => {
  const text = [
    "# Acceptance",
    "- [ ] reset token expires",
    "- [x] email is sent",
    "1. audit log entry",
    "* plain criterion",
    "// comment",
    "",
  ].join("\n");
  assert.deepEqual(parseCriteria(text), [
    "reset token expires",
    "email is sent",
    "audit log entry",
    "plain criterion",
  ]);
  assert.deepEqual(parseCriteria("   \n\n"), []);
});

test("buildIntentPrompt lists criteria and asks for strict JSON verdicts", () => {
  const prompt = buildIntentPrompt(["reset works", "audit logged"], "diff --git a/x b/x", "auth flow");
  assert.match(prompt, /strict JSON/);
  assert.match(prompt, /reset works/);
  assert.match(prompt, /audit logged/);
  assert.match(prompt, /auth flow/);
  assert.match(prompt, /diff --git a\/x b\/x/);
});

test("parseIntentResults aligns verdicts and fills missing criteria", () => {
  const criteria = ["reset works", "audit logged", "email sent"];
  const parsed = parseIntentResults(
    '```json\n{"criteria":[{"text":"reset works","status":"met","evidence":"src/auth.ts"},{"text":"audit logged","status":"unmet","evidence":"no log call"}]}\n```',
    criteria,
  );
  assert.equal(parsed?.length, 3);
  assert.equal(parsed?.[0]?.status, "met");
  assert.equal(parsed?.[0]?.evidence, "src/auth.ts");
  assert.equal(parsed?.[1]?.status, "unmet");
  assert.equal(parsed?.[2]?.status, "unverifiable");
  assert.match(parsed?.[2]?.evidence ?? "", /точным текстом критерия/);
  assert.equal(parseIntentResults("not json", criteria), undefined);
});

test("parseIntentResults never assigns a verdict by position or chooses among duplicate matches", () => {
  const wrongText = parseIntentResults(
    '{"criteria":[{"text":"unrelated criterion","status":"met","evidence":"invented match"}]}',
    ["required criterion"],
  );
  assert.equal(wrongText?.[0]?.status, "unverifiable");

  const duplicated = parseIntentResults(
    '{"criteria":[{"text":"required criterion","status":"met","evidence":"first"},{"text":" REQUIRED CRITERION ","status":"unmet","evidence":"second"}]}',
    ["required criterion"],
  );
  assert.equal(duplicated?.[0]?.status, "unverifiable");
  assert.match(duplicated?.[0]?.evidence ?? "", /несколько оценок/);
});

test("evaluateIntent reports met, partial, unmet and inconclusive", () => {
  const criteria = ["a", "b"];
  const result = (status: IntentCriterionResult["status"]): IntentCriterionResult => ({
    text: "x",
    status,
    evidence: "e",
  });

  const met = evaluateIntent(criteria, [result("met"), result("met")], "staged");
  assert.equal(met.status, "met");
  assert.match(met.summary, /\[INTENT MET\]/);

  const unmet = evaluateIntent(criteria, [result("met"), result("unmet")], "staged");
  assert.equal(unmet.status, "unmet");
  assert.equal(unmet.counts.unmet, 1);
  assert.match(unmet.summary, /\[INTENT UNMET\]/);

  const partial = evaluateIntent(criteria, [result("partial"), result("met")], "staged");
  assert.equal(partial.status, "partial");

  const inconclusive = evaluateIntent(criteria, [result("unverifiable"), result("met")], "staged");
  assert.equal(inconclusive.status, "inconclusive");
});

test("buildSphinxPrompt asks for questions, assumptions and criteria", () => {
  const prompt = buildSphinxPrompt("add password reset", "existing auth module");
  assert.match(prompt, /questions/);
  assert.match(prompt, /assumptions/);
  assert.match(prompt, /criteria/);
  assert.match(prompt, /add password reset/);
  assert.match(prompt, /existing auth module/);
});

test("parseSphinxReport marks missing decisions as ambiguous", () => {
  const ambiguous = parseSphinxReport(
    '{"questions":["who can reset?"],"assumptions":["email is verified"],"criteria":["expired token returns 401"]}',
  );
  assert.equal(ambiguous?.status, "ambiguous");
  assert.equal(ambiguous?.questions.length, 1);
  assert.equal(ambiguous?.assumptions.length, 1);
  assert.equal(ambiguous?.criteria.length, 1);
  assert.match(ambiguous?.summary ?? "", /\[REQUIREMENTS AMBIGUOUS\]/);

  const clear = parseSphinxReport('{"questions":[],"assumptions":[],"criteria":["reset works"]}');
  assert.equal(clear?.status, "clear");
  assert.match(clear?.summary ?? "", /\[REQUIREMENTS CLEAR\]/);
  assert.equal(parseSphinxReport("not json"), undefined);
});

test("renderIntent and renderSphinx return the rendered content", () => {
  const report = evaluateIntent(
    ["a"],
    [{ text: "a", status: "met", evidence: "src/a.ts" }],
    "staged",
  );
  assert.match(renderIntent(report), /Intent: met/);

  const sphinx = parseSphinxReport('{"questions":["q"],"assumptions":[],"criteria":[]}');
  assert.ok(sphinx);
  assert.match(renderSphinx(sphinx), /Sphinx: ambiguous/);
});

test("persisted intent is stable, refuses implicit replacement, and reports drift without claiming completion", () => {
  const dir = makeRepo();
  try {
    const first = saveIntent(dir, "- [ ] reset token expires\n- audit event is recorded");
    const again = saveIntent(dir, "- [ ] reset token expires\n- audit event is recorded", "manual", true);
    assert.deepEqual(first.criteria.map((item) => item.id), again.criteria.map((item) => item.id));
    assert.deepEqual(readPersistedIntent(dir), again);
    assert.equal(inspectIntentDrift(dir).status, "unchanged");
    assert.throws(() => saveIntent(dir, "replacement criterion"), /Intent уже сохранён/);
    const replaced = saveIntent(dir, "replacement criterion", "manual", true);
    assert.equal(replaced.criteria.length, 1);
    assert.equal(readPersistedIntent(dir).criteria[0]?.text, "replacement criterion");

    saveIntent(dir, "reset token expires", "manual", true);
    commitFile(dir, "export const value = 2;\n");
    const drift = inspectIntentDrift(dir);
    assert.equal(drift.status, "changed");
    assert.equal(drift.criteria[0]?.status, "needs_review");
    assert.match(drift.message, /повторно проверьте/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("persisted intent detects working diff changes and rejects malformed or oversized state", () => {
  const dir = makeRepo();
  try {
    saveIntent(dir, "reset token expires");
    writeFileSync(join(dir, "app.ts"), "export const value = 3;\n", "utf8");
    assert.equal(inspectIntentDrift(dir).status, "changed");

    const intentFile = join(dir, ".oc-pilot", "intent.json");
    writeFileSync(intentFile, "{\"version\":99}", "utf8");
    assert.throws(() => readPersistedIntent(dir), /сохранённый Intent/);
    writeFileSync(intentFile, "x".repeat(128 * 1024 + 1), "utf8");
    assert.throws(() => readPersistedIntent(dir), /сохранённый Intent/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("persisted intent requires a committed HEAD", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-intent-unborn-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: dir }).status, 0);
    assert.throws(() => saveIntent(dir, "reset token expires"), /Intent|HEAD/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("persisted intent validates canonical IDs, duplicate criteria and source bounds", () => {
  const dir = makeRepo();
  try {
    const saved = saveIntent(dir, "Reset token expires");
    const intentFile = join(dir, ".oc-pilot", "intent.json");
    const forgedId = { ...saved, criteria: [{ ...saved.criteria[0]!, id: "0000000000000000" }] };
    writeFileSync(intentFile, JSON.stringify(forgedId), "utf8");
    assert.throws(() => readPersistedIntent(dir), /сохранённый Intent/);

    const duplicateId = {
      ...saved,
      criteria: [saved.criteria[0], { ...saved.criteria[0]!, text: "Other distinct criterion" }],
    };
    writeFileSync(intentFile, JSON.stringify(duplicateId), "utf8");
    assert.throws(() => readPersistedIntent(dir), /сохранённый Intent/);

    const duplicateText = {
      ...saved,
      criteria: [
        saved.criteria[0],
        { ...saved.criteria[0]!, text: " reset TOKEN expires " },
      ],
    };
    writeFileSync(intentFile, JSON.stringify(duplicateText), "utf8");
    assert.throws(() => readPersistedIntent(dir), /сохранённый Intent/);

    assert.throws(() => saveIntent(dir, "Reset token expires", "   "), /источник Intent/);
    assert.throws(() => saveIntent(dir, "Reset token expires", "s".repeat(201)), /источник Intent/);
    assert.throws(
      () => saveIntent(dir, "- reset token expires\n-  RESET TOKEN EXPIRES "),
      /повторяются/,
    );

    const normalized = saveIntent(dir, "Reset token expires", " design " , true);
    assert.equal(normalized.source, "design");
    assert.equal(normalized.criteria[0]?.id, saved.criteria[0]?.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
