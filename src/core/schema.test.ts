import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SCHEMA_DIALECT, SCHEMA_PATHS, SCHEMA_VERSION, type SchemaName } from "./schema.js";

type Schema = Record<string, unknown>;

/** Minimal JSON Schema (2020-12) subset validator: type, const, enum, required, properties, items, minimum, pattern. */
function validate(schema: Schema, value: unknown, path = "$"): string[] {
  const errors: string[] = [];
  const types = schema.type === undefined ? undefined : Array.isArray(schema.type) ? (schema.type as string[]) : [schema.type as string];
  if (types) {
    const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    const matches = types.some((type) => (type === "integer" ? typeof value === "number" && Number.isInteger(value) : type === "number" ? typeof value === "number" : type === actual));
    if (!matches) return [`${path}: expected ${types.join("|")}, got ${actual}`];
  }
  if ("const" in schema && value !== schema.const) errors.push(`${path}: expected const ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errors.push(`${path}: not in enum`);
  if (typeof value === "number" && typeof schema.minimum === "number" && value < schema.minimum) errors.push(`${path}: below minimum`);
  if (typeof value === "string" && typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) errors.push(`${path}: pattern mismatch`);
  if (Array.isArray(value) && schema.items && typeof schema.items === "object") {
    value.forEach((item, index) => errors.push(...validate(schema.items as Schema, item, `${path}[${index}]`)));
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of Array.isArray(schema.required) ? (schema.required as string[]) : []) {
      if (!(key in record)) errors.push(`${path}.${key}: required`);
    }
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    for (const [key, subschema] of Object.entries(properties)) {
      if (key in record) errors.push(...validate(subschema, record[key], `${path}.${key}`));
    }
  }
  return errors;
}

function loadSchema(name: SchemaName): Schema {
  return JSON.parse(readFileSync(SCHEMA_PATHS[name], "utf8")) as Schema;
}

const passCheck = { id: "secrets", label: "секреты", status: "pass", summary: "секретов не найдено", details: [] };
const report = { status: "pass", checks: [passCheck], diff: { source: "staged", files: 1, additions: 1, deletions: 0 } };

test("shipped schemas declare draft 2020-12 and the current schemaVersion", () => {
  for (const name of Object.keys(SCHEMA_PATHS) as SchemaName[]) {
    const schema = loadSchema(name);
    assert.equal(schema.$schema, SCHEMA_DIALECT, name);
    assert.equal((schema.properties as Record<string, Schema>).schemaVersion?.const, SCHEMA_VERSION, name);
  }
});

test("preflight schema accepts a report with ratchet and rejects bad checks", () => {
  const schema = loadSchema("preflight");
  assert.deepEqual(validate(schema, { schemaVersion: SCHEMA_VERSION, ...report }), []);
  assert.deepEqual(
    validate(schema, {
      schemaVersion: SCHEMA_VERSION,
      ...report,
      ratchet: { baseline: ".oc-pilot/ratchet.json", updated: false, total: 2, suppressed: 2, remaining: 0, entries: 2 },
    }),
    [],
  );
  assert.notDeepEqual(validate(schema, { schemaVersion: SCHEMA_VERSION, ...report, status: "skip" }), []);
  assert.notDeepEqual(validate(schema, { ...report }), []);
});

test("explain schema accepts an empty target and rejects a malformed finding", () => {
  const schema = loadSchema("explain");
  assert.deepEqual(
    validate(schema, { schemaVersion: SCHEMA_VERSION, createdAt: "2026-01-01T00:00:00.000Z", recipe: "review", model: null, target: null, findings: [] }),
    [],
  );
  assert.deepEqual(
    validate(schema, {
      schemaVersion: SCHEMA_VERSION,
      createdAt: "2026-01-01T00:00:00.000Z",
      recipe: "review",
      model: "m",
      target: { file: "src/a.ts", line: 3 },
      findings: [{ severity: "high", location: "src/a.ts:3", text: "problem" }],
    }),
    [],
  );
  assert.notDeepEqual(validate(schema, { schemaVersion: SCHEMA_VERSION, createdAt: "x", recipe: "review", model: null, target: null, findings: [{ severity: "high" }] }), []);
});

test("prove schema accepts pass, incomplete and signed artifacts and rejects version 1", () => {
  const schema = loadSchema("prove");
  const base = {
    schemaVersion: SCHEMA_VERSION,
    version: 2,
    tool: "oc-pilot",
    toolVersion: "0.201.0",
    createdAt: "2026-01-01T00:00:00.000Z",
    decision: "pass",
    evidenceStatus: "complete",
    evidenceReasons: [],
    commit: "a".repeat(40),
    branch: "main",
    dirty: false,
    diff: report.diff,
    preflight: report,
    tests: { command: "node --version", exitCode: 0, timedOut: false, durationMs: 10, passed: true, outputTail: "" },
    receipt: { path: ".git/oc-pilot/receipt.json", hash: "b".repeat(64), signature: "c".repeat(88) },
    flight: null,
  };
  assert.deepEqual(validate(schema, base), []);
  assert.deepEqual(validate(schema, { ...base, decision: "incomplete", evidenceStatus: "incomplete", evidenceReasons: ["tests_not_run"], tests: null }), []);
  assert.notDeepEqual(validate(schema, { ...base, version: 1 }), []);
  assert.notDeepEqual(validate(schema, { ...base, decision: "maybe" }), []);
  assert.notDeepEqual(validate(schema, { ...base, receipt: { path: "x", hash: "nope", signature: null } }), []);
});
