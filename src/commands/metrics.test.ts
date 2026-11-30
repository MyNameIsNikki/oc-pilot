import assert from "node:assert/strict";
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runCli } from "../test-support/cli.js";

test("metrics aggregates JSONL and text without returning log details", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-metrics-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "events.jsonl"), [
    JSON.stringify({ level: "fatal", error: { name: "TypeError", stack: "PRIVATE_STACK" }, duration_ms: 4 }),
    JSON.stringify({ level: "warn", exception: { type: "PrivateError", message: "PRIVATE_MESSAGE" }, elapsed_ms: "20" }),
    JSON.stringify({ severity: "info", exception_type: "AppError", duration: 1234 }),
    JSON.stringify({ level: "constructor", name: "PRIVATE_IDENTIFIER", duration_ms: -1 }),
  ].join("\r\n"));
  writeFileSync(join(dir, "events.log"), "[ERROR] TypeError: PRIVATE_TEXT\nDEBUG duration_ms=8\n");
  writeFileSync(join(dir, "ignored.bin"), "ERROR: TypeError");
  const result = runCli(["metrics", "-C", dir, "--logs", ".", "--exception-types", "AppError", "--json"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    files: 2, lines: 6, error_count: 2, warn_count: 1, info_count: 1, debug_count: 1, other_count: 1,
    exceptions: [{ type: "TypeError", count: 2 }, { type: "AppError", count: 1 }, { type: "other", count: 1 }],
    durations_ms: { count: 3, p50: 8, p95: 20, max: 20 },
  });
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_|PrivateError|events\.jsonl/);
});

test("metrics reports no samples and fails safely on unavailable or oversized sources", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-metrics-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, "events.log");
  writeFileSync(log, "INFO ready\n");
  const empty = runCli(["metrics", "--logs", log, "--json"]);
  assert.equal(empty.status, 0, empty.stderr);
  assert.deepEqual(JSON.parse(empty.stdout).durations_ms, { count: 0, p50: null, p95: null, max: null });
  const missing = runCli(["metrics", "--logs", join(dir, "PRIVATE_PATH"), "--json"]);
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, "");
  assert.doesNotMatch(missing.stderr, /PRIVATE_PATH/);
  truncateSync(log, 8 * 1024 * 1024 + 1);
  const oversized = runCli(["metrics", "--logs", log, "--json"]);
  assert.equal(oversized.status, 2);
  assert.equal(oversized.stdout, "");
  assert.match(oversized.stderr, /лимит/);
});
