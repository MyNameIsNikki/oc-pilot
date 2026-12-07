import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PilotError } from "./errors.js";
import type { PreflightReport } from "./preflight.js";
import {
  RECEIPT_VERSION,
  buildReceipt,
  generateReceiptKeyPair,
  gitSnapshot,
  readReceipt,
  receiptHash,
  receiptPath,
  renderReceipt,
  receiptEvidence,
  saveReceipt,
  signReceipt,
  verifyReceipt,
  verifyReceiptSignature,
  type ReceiptBody,
} from "./receipt.js";

const REPORT: PreflightReport = {
  status: "pass",
  diff: { source: "git diff HEAD", files: 1, additions: 2, deletions: 0 },
  checks: [
    { id: "secrets", label: "Секреты", status: "pass", summary: "секретов не найдено", details: [] },
    { id: "deps", label: "Зависимости", status: "pass", summary: "проблем нет", details: [] },
  ],
};

function body(commit: string | null): ReceiptBody {
  return {
    version: RECEIPT_VERSION,
    tool: "oc-pilot",
    toolVersion: "0.33.0",
    createdAt: "2026-11-05T00:00:00.000Z",
    commit,
    branch: "main",
    dirty: false,
    diff: { files: 1, additions: 2, deletions: 0 },
    files: ["src/a.ts"],
    tests: {
      command: "npm test",
      exitCode: 0,
      timedOut: false,
      durationMs: 12,
      passed: true,
      outputTail: "ok",
    },
    preflight: REPORT,
  };
}

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-receipt-"));
  spawnSync("git", ["init", "-q"], { cwd: dir });
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n", "utf8");
  spawnSync("git", ["add", "a.ts"], { cwd: dir });
  spawnSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "init"], {
    cwd: dir,
  });
  return dir;
}

function head(dir: string): string {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" });
  return result.stdout.trim();
}

test("receiptHash is stable and covers the body", () => {
  assert.equal(receiptHash(body(null)), receiptHash(body(null)));
  assert.notEqual(receiptHash(body(null)), receiptHash({ ...body(null), files: ["src/b.ts"] }));
  const assessment = {
    baselineCommit: "a".repeat(40),
    baselineDiffHash: "b".repeat(64),
    diffHash: "c".repeat(64),
    diffSource: "--diff changes.patch",
      criteria: [{ id: "a0d5b4fd56615b7e", text: "reset token expires", status: "met" as const, evidence: "src/reset.ts implements expiry" }],
  };
  assert.notEqual(receiptHash(body(null)), receiptHash({ ...body(null), intentAssessment: assessment }));
});

test("intent assessment is optional, validated and rendered separately from test evidence", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-intent-receipt-"));
  const valid = buildReceipt({
    ...body(null),
    intentAssessment: {
      baselineCommit: "a".repeat(40),
      baselineDiffHash: "b".repeat(64),
      diffHash: "c".repeat(64),
      diffSource: "--diff changes.patch",
      criteria: [{ id: "a0d5b4fd56615b7e", text: "reset token expires", status: "met", evidence: "src/reset.ts implements expiry" }],
    },
  });
  const legacy = buildReceipt(body(null));
  try {
    const validPath = join(dir, "intent.json");
    writeFileSync(validPath, JSON.stringify(valid), "utf8");
    assert.equal(readReceipt(validPath).intentAssessment?.criteria[0]?.status, "met");
    assert.equal(verifyReceipt(dir, valid).hashOk, true);
    assert.match(renderReceipt(valid), /Intent assessment: модельная оценка сохранённых критериев \(met 1, partial 0, unmet 0, unverifiable 0\)/);
    assert.match(renderReceipt(valid), /Тесты и preflight не являются доказательством выполнения Intent/);
    assert.equal(receiptEvidence(valid).status, "incomplete");

    const forgedIdPath = join(dir, "forged-id.json");
    writeFileSync(forgedIdPath, JSON.stringify({
      ...valid,
      intentAssessment: {
        ...valid.intentAssessment,
        criteria: [{ ...valid.intentAssessment!.criteria[0], id: "0123456789abcdef" }],
      },
    }), "utf8");
    assert.throws(() => readReceipt(forgedIdPath), /Не удалось прочитать квитанцию/);

    const duplicatePath = join(dir, "duplicate-criteria.json");
    const criterion = valid.intentAssessment!.criteria[0]!;
    writeFileSync(duplicatePath, JSON.stringify({
      ...valid,
      intentAssessment: {
        ...valid.intentAssessment,
        criteria: [criterion, { ...criterion, text: " RESET TOKEN EXPIRES " }],
      },
    }), "utf8");
    assert.throws(() => readReceipt(duplicatePath), /Не удалось прочитать квитанцию/);

    const legacyPath = join(dir, "legacy.json");
    writeFileSync(legacyPath, JSON.stringify(legacy), "utf8");
    assert.equal(readReceipt(legacyPath).intentAssessment, undefined);

    const malformedPath = join(dir, "malformed.json");
    writeFileSync(malformedPath, JSON.stringify({
      ...valid,
      intentAssessment: { ...valid.intentAssessment, criteria: [{ ...valid.intentAssessment!.criteria[0], status: "needs_review" }] },
    }), "utf8");
    assert.throws(() => readReceipt(malformedPath), /Не удалось прочитать квитанцию/);
    assert.equal(verifyReceipt(dir, {
      ...valid,
      intentAssessment: { ...valid.intentAssessment!, diffHash: "d".repeat(64) },
    }).hashOk, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildReceipt round-trips through verifyReceipt", () => {
  const dir = makeRepo();
  try {
    const receipt = buildReceipt(body(head(dir)));
    const verification = verifyReceipt(dir, receipt);
    assert.equal(verification.ok, true);
    assert.equal(verification.hashOk, true);
    assert.equal(verification.stale, false);
    assert.equal(verification.reason, undefined);
    assert.equal(verification.evidenceStatus, "incomplete");
    assert.equal(verification.testsStatus, "passed");
    assert.equal(verification.preflightStatus, "incomplete");
    assert.deepEqual(verification.skippedChecks, ["missing:sast", "missing:authz", "missing:tests", "missing:slop", "missing:honeypot", "missing:injection"]);
    assert.deepEqual(verification.evidenceReasons, [
      "preflight_missing:sast",
      "preflight_missing:authz",
      "preflight_missing:tests",
      "preflight_missing:slop",
      "preflight_missing:honeypot",
      "preflight_missing:injection",
    ]);
    assert.deepEqual(verification.verificationWarnings, ["signature_missing", "worktree_unchecked"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("receiptEvidence separates integrity from test and preflight completeness", () => {
  const fullPreflight: PreflightReport = {
    status: "pass",
    diff: { source: "git diff HEAD", files: 1, additions: 2, deletions: 0 },
    checks: ["secrets", "sast", "authz", "deps", "tests", "slop", "honeypot", "injection"].map((id) => ({
      id: id as PreflightReport["checks"][number]["id"],
      label: id,
      status: "pass" as const,
      summary: "passed",
      details: [],
    })),
  };
  const complete = buildReceipt({ ...body(null), tests: body(null).tests, preflight: fullPreflight });
  assert.deepEqual(receiptEvidence(complete), {
    status: "complete",
    tests: "passed",
    preflight: "passed",
    skippedChecks: [],
    reasons: [],
  });

  const noTests = buildReceipt({ ...body(null), tests: null, preflight: fullPreflight });
  assert.equal(receiptEvidence(noTests).status, "incomplete");
  assert.equal(receiptEvidence(noTests).tests, "not_run");
  assert.deepEqual(receiptEvidence(noTests).reasons, ["tests_not_run"]);

  const failedTests = buildReceipt({
    ...body(null),
    tests: { ...body(null).tests!, passed: false, exitCode: 1 },
    preflight: fullPreflight,
  });
  assert.equal(receiptEvidence(failedTests).status, "failed");
  assert.deepEqual(receiptEvidence(failedTests).reasons, ["tests_failed"]);

  const skippedPreflight = buildReceipt({
    ...body(null),
    preflight: { ...fullPreflight, checks: fullPreflight.checks.map((check) => check.id === "sast" ? { ...check, status: "skip" as const } : check) },
  });
  assert.equal(receiptEvidence(skippedPreflight).status, "incomplete");
  assert.deepEqual(receiptEvidence(skippedPreflight).reasons, ["preflight_skipped:sast"]);

  const failedPreflight = buildReceipt({
    ...body(null),
    preflight: { ...fullPreflight, status: "fail", checks: fullPreflight.checks.map((check) => check.id === "sast" ? { ...check, status: "fail" as const } : check) },
  });
  assert.equal(receiptEvidence(failedPreflight).status, "failed");
  assert.deepEqual(receiptEvidence(failedPreflight).reasons, ["preflight_failed", "preflight_failed:sast"]);
});

test("verifyReceipt rejects a tampered body", () => {
  const dir = makeRepo();
  try {
    const receipt = buildReceipt(body(head(dir)));
    const tampered = { ...receipt, tests: { ...receipt.tests!, passed: false } };
    const verification = verifyReceipt(dir, tampered);
    assert.equal(verification.ok, false);
    assert.equal(verification.hashOk, false);
    assert.match(verification.reason ?? "", /хеш не совпадает/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyReceipt marks a receipt stale after a new commit", () => {
  const dir = makeRepo();
  try {
    const receipt = buildReceipt(body(head(dir)));
    writeFileSync(join(dir, "a.ts"), "export const a = 2;\n", "utf8");
    spawnSync("git", ["add", "a.ts"], { cwd: dir });
    spawnSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "next"], {
      cwd: dir,
    });

    const verification = verifyReceipt(dir, receipt);
    assert.equal(verification.ok, false);
    assert.equal(verification.stale, true);
    assert.match(verification.reason ?? "", /HEAD/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("receipt fingerprint detects tracked edits without a new commit", () => {
  const dir = makeRepo();
  try {
    const snapshot = gitSnapshot(dir);
    const receipt = buildReceipt({ ...body(snapshot.commit), worktreeHash: snapshot.worktreeHash });
    assert.equal(verifyReceipt(dir, receipt).worktreeStatus, "unchanged");
    writeFileSync(join(dir, "a.ts"), "export const a = 2;\n", "utf8");
    const verification = verifyReceipt(dir, receipt);
    assert.equal(verification.stale, true);
    assert.equal(verification.worktreeStatus, "changed");
    assert.match(verification.reason ?? "", /рабочее дерево изменилось/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("receipt fingerprint covers content changes while the worktree is already dirty", () => {
  const dir = makeRepo();
  try {
    writeFileSync(join(dir, "a.ts"), "export const a = 2;\n", "utf8");
    const snapshot = gitSnapshot(dir);
    const receipt = buildReceipt({ ...body(snapshot.commit), dirty: snapshot.dirty, worktreeHash: snapshot.worktreeHash });
    assert.equal(verifyReceipt(dir, receipt).worktreeStatus, "unchanged");
    writeFileSync(join(dir, "a.ts"), "export const a = 3;\n", "utf8");
    assert.equal(verifyReceipt(dir, receipt).worktreeStatus, "changed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("receipt fingerprint detects staged and untracked changes", () => {
  const dir = makeRepo();
  try {
    const snapshot = gitSnapshot(dir);
    const receipt = buildReceipt({ ...body(snapshot.commit), worktreeHash: snapshot.worktreeHash });
    writeFileSync(join(dir, "a.ts"), "export const a = 2;\n", "utf8");
    spawnSync("git", ["add", "a.ts"], { cwd: dir });
    assert.equal(verifyReceipt(dir, receipt).worktreeStatus, "changed");

    const stagedSnapshot = gitSnapshot(dir);
    const stagedReceipt = buildReceipt({ ...body(stagedSnapshot.commit), worktreeHash: stagedSnapshot.worktreeHash });
    writeFileSync(join(dir, "new.ts"), "export const newValue = 1;\n", "utf8");
    assert.equal(verifyReceipt(dir, stagedReceipt).worktreeStatus, "changed");
    writeFileSync(join(dir, "new.ts"), "export const newValue = 2;\n", "utf8");
    assert.equal(verifyReceipt(dir, stagedReceipt).worktreeStatus, "changed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy receipt without worktree fingerprint remains verifiable but unchecked", () => {
  const dir = makeRepo();
  try {
    const receipt = buildReceipt(body(head(dir)));
    const verification = verifyReceipt(dir, receipt);
    assert.equal(verification.ok, true);
    assert.equal(verification.stale, false);
    assert.equal(verification.worktreeStatus, "unchecked");
    assert.deepEqual(verification.verificationWarnings, ["signature_missing", "worktree_unchecked"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveReceipt stores under .git and reads back", () => {
  const dir = makeRepo();
  try {
    const receipt = buildReceipt(body(head(dir)));
    const saved = saveReceipt(dir, receipt);
    assert.equal(saved, receiptPath(dir));
    assert.equal(existsSync(saved), true);
    const loaded = readReceipt(saved);
    assert.equal(loaded.hash, receipt.hash);
    assert.equal(verifyReceipt(dir, loaded).ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveReceipt outside a repository requires an explicit path", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-receipt-plain-"));
  try {
    const receipt = buildReceipt(body(null));
    assert.throws(() => saveReceipt(dir, receipt), /--out/);
    const saved = saveReceipt(dir, receipt, join(dir, "receipt.json"));
    assert.equal(readReceipt(saved).hash, receipt.hash);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveReceipt atomically replaces regular files and refuses symlink destinations", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-receipt-save-"));
  const target = join(dir, "receipt.json");
  const linked = join(dir, "linked.json");
  const outside = join(dir, "outside.json");
  try {
    const first = buildReceipt(body(null));
    const second = buildReceipt({ ...body(null), createdAt: "2026-01-02T03:04:05.000Z" });
    writeFileSync(target, JSON.stringify(first), "utf8");
    assert.equal(saveReceipt(dir, second, target), target);
    assert.equal(readReceipt(target).hash, second.hash);

    writeFileSync(outside, "outside stays unchanged", "utf8");
    try {
      symlinkSync(outside, linked, "file");
    } catch {
      t.skip("symlink creation is unavailable");
      return;
    }
    assert.throws(
      () => saveReceipt(dir, second, linked),
      (error: unknown) => error instanceof PilotError && /symbolic link/.test(error.hint ?? ""),
    );
    assert.equal(readFileSync(outside, "utf8"), "outside stays unchanged");
    assert.equal(readlinkSync(linked), outside);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readReceipt reports a missing file", () => {
  assert.throws(() => readReceipt(join(tmpdir(), "oc-pilot-missing-receipt.json")), /не найдена/);
});

test("readReceipt rejects malformed nested fields instead of casting them", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-invalid-receipt-"));
  const valid = buildReceipt(body(null));
  const malformed: unknown[] = [
    { ...valid, version: RECEIPT_VERSION + 1 },
    { ...valid, createdAt: "not-a-date" },
    { ...valid, createdAt: "2026-02-30T12:00:00.000Z" },
    { ...valid, createdAt: "2026-11-05" },
    { ...valid, toolVersion: "" },
    { ...valid, signature: "not-base64!" },
    { ...valid, signature: Buffer.from("too short").toString("base64") },
    { ...valid, signature: `${Buffer.alloc(64).toString("base64")}extra` },
    { ...valid, tests: { ...valid.tests!, timedOut: "false" } },
    { ...valid, diff: { ...valid.diff, additions: -1 } },
    { ...valid, preflight: { ...valid.preflight, checks: null } },
    { ...valid, preflight: { ...valid.preflight, checks: [{ ...valid.preflight.checks[0], status: "unknown" }] } },
    { ...valid, preflight: { ...valid.preflight, checks: [valid.preflight.checks[0], valid.preflight.checks[0]] } },
    { ...valid, worktreeHash: 42 },
  ];
  try {
    for (const [index, receipt] of malformed.entries()) {
      const path = join(dir, `invalid-${index}.json`);
      writeFileSync(path, JSON.stringify(receipt), "utf8");
      assert.throws(() => readReceipt(path), /Не удалось прочитать квитанцию/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readReceipt fails closed on unsupported versions and invalid envelope metadata", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-receipt-envelope-"));
  const valid = buildReceipt(body(null));
  try {
    const cases: unknown[] = [
      { ...valid, version: RECEIPT_VERSION + 1 },
      { ...valid, createdAt: "not-a-date" },
      { ...valid, toolVersion: "" },
      { ...valid, toolVersion: "x".repeat(101) },
    ];
    for (const [index, receipt] of cases.entries()) {
      const path = join(dir, `invalid-envelope-${index}.json`);
      writeFileSync(path, JSON.stringify(receipt), "utf8");
      assert.throws(
        () => readReceipt(path),
        (error: unknown) => error instanceof Error && /Не удалось прочитать квитанцию/.test(error.message) &&
          (index !== 0 || "hint" in error && typeof error.hint === "string" && /Версия 2 не поддерживается/.test(error.hint)),
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readReceipt accepts a legacy v1 envelope without optional worktree or Intent fields", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-legacy-envelope-"));
  const { worktreeHash: _worktreeHash, intentAssessment: _intentAssessment, ...legacy } = {
    ...buildReceipt(body(null)),
    worktreeHash: "a".repeat(64),
    intentAssessment: undefined,
  };
  const path = join(dir, "legacy-v1.json");
  try {
    writeFileSync(path, JSON.stringify(legacy), "utf8");
    const loaded = readReceipt(path);
    assert.equal(loaded.version, RECEIPT_VERSION);
    assert.equal(loaded.worktreeHash, undefined);
    assert.equal(loaded.intentAssessment, undefined);
    assert.equal(verifyReceipt(dir, loaded).hashOk, true);
    assert.match(renderReceipt(loaded), /Квитанция:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verification warnings remain separate from hash integrity and evidence results", () => {
  const dir = makeRepo();
  try {
    const receipt = buildReceipt(body(head(dir)));
    const result = verifyReceipt(dir, receipt);
    assert.equal(result.ok, true);
    assert.equal(result.hashOk, true);
    assert.equal(result.evidenceStatus, "incomplete");
    assert.deepEqual(result.verificationWarnings, ["signature_missing", "worktree_unchecked"]);

    const altered = { ...receipt, tests: { ...receipt.tests!, passed: false } };
    const tamperedResult = verifyReceipt(dir, altered);
    assert.equal(tamperedResult.hashOk, false);
    assert.equal(tamperedResult.evidenceStatus, "failed");
    assert.deepEqual(tamperedResult.verificationWarnings, ["signature_missing", "worktree_unchecked"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readReceipt rejects oversized files before parsing JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-large-receipt-"));
  const path = join(dir, "receipt.json");
  try {
    writeFileSync(path, "{}", "utf8");
    truncateSync(path, 16 * 1024 * 1024 + 1);
    assert.throws(() => readReceipt(path), /Не удалось прочитать квитанцию/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readReceipt rejects symlink paths instead of following them", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-receipt-link-"));
  const target = join(dir, "target.json");
  const link = join(dir, "receipt.json");
  try {
    writeFileSync(target, JSON.stringify(buildReceipt(body(null))), "utf8");
    try {
      symlinkSync(target, link, "file");
    } catch {
      t.skip("symlink creation is unavailable");
      return;
    }
    assert.throws(() => readReceipt(link), /Не удалось прочитать квитанцию/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("signReceipt signs the hash and verifies with the matching key", () => {
  const dir = makeRepo();
  try {
    const pair = generateReceiptKeyPair();
    const receipt = signReceipt(body(head(dir)), pair.privateKey);
    assert.equal(typeof receipt.signature, "string");
    assert.match(renderReceipt(receipt), /Подпись: Ed25519/);

    const checked = verifyReceipt(dir, receipt, pair.publicKey);
    assert.equal(checked.ok, true);
    assert.equal(checked.signature, "valid");

    const unchecked = verifyReceipt(dir, receipt);
    assert.equal(unchecked.ok, true);
    assert.equal(unchecked.signature, "unchecked");
    assert.deepEqual(unchecked.verificationWarnings, ["signature_unchecked", "worktree_unchecked"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verification warns when the recorded HEAD cannot be read", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-receipt-no-git-"));
  try {
    const receipt = buildReceipt(body("0123456789abcdef"));
    const verification = verifyReceipt(dir, receipt);
    assert.equal(verification.ok, true);
    assert.equal(verification.head, null);
    assert.deepEqual(verification.verificationWarnings, ["signature_missing", "worktree_unchecked", "head_unavailable"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyReceipt rejects a receipt signed by another key", () => {
  const dir = makeRepo();
  try {
    const pair = generateReceiptKeyPair();
    const other = generateReceiptKeyPair();
    const receipt = signReceipt(body(head(dir)), pair.privateKey);
    const checked = verifyReceipt(dir, receipt, other.publicKey);
    assert.equal(checked.ok, false);
    assert.equal(checked.signature, "invalid");
    assert.match(checked.reason ?? "", /подпись/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyReceiptSignature rejects noncanonical Base64 on direct inputs", () => {
  const dir = makeRepo();
  try {
    const pair = generateReceiptKeyPair();
    const signed = signReceipt(body(head(dir)), pair.privateKey);
    assert.equal(verifyReceiptSignature(signed, pair.publicKey), true);
    assert.equal(
      verifyReceiptSignature({ ...signed, signature: `${signed.signature}!!!!` }, pair.publicKey),
      false,
    );
    const malformed = { ...signed, signature: `${signed.signature}!!!!` };
    const checkedWithKey = verifyReceipt(dir, malformed, pair.publicKey);
    assert.equal(checkedWithKey.signature, "invalid");
    assert.match(checkedWithKey.reason ?? "", /формат подписи/);
    const checkedWithoutKey = verifyReceipt(dir, malformed);
    assert.equal(checkedWithoutKey.signature, "invalid");
    assert.match(checkedWithoutKey.reason ?? "", /формат подписи/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyReceipt requires a signature when a public key is given", () => {
  const dir = makeRepo();
  try {
    const pair = generateReceiptKeyPair();
    const receipt = buildReceipt(body(head(dir)));
    const checked = verifyReceipt(dir, receipt, pair.publicKey);
    assert.equal(checked.ok, false);
    assert.equal(checked.signature, "missing");
    assert.match(checked.reason ?? "", /не подписана/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("signReceipt rejects an invalid private key", () => {
  assert.throws(() => signReceipt(body(null), "not a key"), /приватный ключ/);
});

test("renderReceipt describes the run", () => {
  const receipt = buildReceipt(body("abcdef1234567890"));
  const text = renderReceipt(receipt, "/tmp/receipt.json");
  assert.match(text, /Квитанция: abcdef123456 \(main, чистое дерево\)/);
  assert.match(text, /Дифф: 1 файл\(ов\), \+2 \/ -0/);
  assert.match(text, /Тесты: npm test — пройдены \(12 мс\)/);
  assert.match(text, /Preflight: неполный — проверок с замечаниями: 0 из 2; отсутствует: 6/);
  assert.match(text, /Доказательства: incomplete/);
  assert.match(text, /Хеш: /);
  assert.match(text, /Сохранено: \/tmp\/receipt\.json/);
  assert.equal(text.endsWith("\n"), true);
});

test("renderReceipt does not call an all-skipped preflight a pass", () => {
  const receipt = buildReceipt({
    ...body("abcdef1234567890"),
    preflight: {
      ...REPORT,
      checks: REPORT.checks.map((check) => ({ ...check, status: "skip", summary: "не запускалось" })),
    },
  });
  assert.match(renderReceipt(receipt), /Preflight: не запускался/);
  assert.equal(receiptEvidence(receipt).status, "incomplete");
});

test("renderReceipt does not call an empty preflight a pass", () => {
  const receipt = buildReceipt({
    ...body("abcdef1234567890"),
    preflight: { ...REPORT, checks: [] },
  });
  assert.match(renderReceipt(receipt), /Preflight: не запускался/);
  assert.equal(receiptEvidence(receipt).status, "incomplete");
});

test("renderReceipt marks a partial passing preflight incomplete", () => {
  const receipt = buildReceipt({ ...body("abcdef1234567890"), preflight: REPORT });
  assert.match(renderReceipt(receipt), /Preflight: неполный — проверок с замечаниями: 0 из 2; отсутствует: 6/);
  assert.equal(receiptEvidence(receipt).preflight, "incomplete");
});

test("renderReceipt reports skipped checks alongside passing preflight checks", () => {
  const receipt = buildReceipt({
    ...body("abcdef1234567890"),
    preflight: {
      ...REPORT,
      checks: REPORT.checks.map((check, index) => ({
        ...check,
        status: index === 0 ? "pass" : "skip",
        summary: index === 0 ? "ok" : "not run",
      })),
    },
  });
  assert.match(renderReceipt(receipt), /Preflight: неполный/);
  assert.match(renderReceipt(receipt), /пропущено: 1/);
});
