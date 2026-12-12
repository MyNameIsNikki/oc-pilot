import assert from "node:assert/strict";
import test from "node:test";
import {
  buildManifest,
  checkCoverage,
  checkDeclaration,
  declareTool,
  declineConfirm,
  declineWrite,
  parseDeclaration,
  type ToolCatalogEntry,
} from "./guard.js";
import { TOOL_CATALOG, TOOL_CATALOG_COMPACT } from "../mcp.js";

function fixture(name: string, actions: string[] = [], readOnly = true): ToolCatalogEntry {
  return {
    name,
    annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: actions },
      },
    },
  };
}

test("declineWrite blocks every kind of write input and allows reads", () => {
  assert.equal(declineWrite("review", {}), undefined);

  assert.match(declineWrite("stats", { clear: true }) ?? "", /--allow-write/);
  assert.equal(declineWrite("stats", { clear: false }), undefined);
  assert.equal(declineWrite("stats", {}), undefined);

  assert.match(declineWrite("antibody", { action: "learn" }) ?? "", /--allow-write/);
  assert.match(declineWrite("antibody", { action: "clear" }) ?? "", /--allow-write/);
  assert.equal(declineWrite("antibody", { action: "list" }), undefined);

  assert.match(declineWrite("deps", { fix: true }) ?? "", /--allow-write/);
  assert.match(declineWrite("deps", { sbom: "cyclonedx" }) ?? "", /--allow-write/);
  assert.equal(declineWrite("deps", { fix: false }), undefined);

  assert.match(declineWrite("mutate", {}) ?? "", /--allow-write/);
  assert.match(declineWrite("receipt_create", {}) ?? "", /--allow-write/);
});

test("declineWrite gates test_fix on how the tests are run", () => {
  assert.equal(declineWrite("test_fix", { log: "failing test output" }), undefined);
  assert.match(declineWrite("test_fix", {}) ?? "", /captured log/);
  assert.match(declineWrite("test_fix", { command: "npm test" }) ?? "", /captured log/);
});

test("declineWrite gates only the writing members of a tool family", () => {
  assert.equal(declineWrite("flight_status", {}), undefined);
  assert.equal(declineWrite("flight_grep", {}), undefined);
  assert.match(declineWrite("flight_start", {}) ?? "", /--allow-write/);
  assert.match(declineWrite("flight_export", {}) ?? "", /--allow-write/);
});

test("declineConfirm holds calls that a person must approve", () => {
  assert.match(declineConfirm("mitosis", { action: "apply" }) ?? "", /confirm=true/);
  assert.equal(declineConfirm("mitosis", { action: "apply", confirm: true }), undefined);
  assert.equal(declineConfirm("mitosis", { action: "plan" }), undefined);

  assert.match(declineConfirm("intent", { action: "set" }) ?? "", /confirm=true/);
  assert.equal(declineConfirm("intent", { action: "check" }), undefined);

  assert.match(declineConfirm("mayday", { action: "rollback" }) ?? "", /confirm=true/);
  assert.match(declineConfirm("receipt_create", {}) ?? "", /confirm=true/);
  assert.equal(declineConfirm("receipt_create", { confirm: true }), undefined);
  assert.equal(declineConfirm("receipt_verify", {}), undefined);
  assert.equal(declineConfirm("review", {}), undefined);
});

test("declareTool derives the policy from the gate tables", () => {
  const read = declareTool(fixture("review"));
  assert.equal(read.policy, "read");
  assert.equal(read.readOnlyHint, true);

  const mixed = declareTool(fixture("antibody", ["learn", "list", "clear"]));
  assert.equal(mixed.policy, "mixed");
  assert.deepEqual(mixed.writeActions, ["clear", "forget", "learn"]);
  assert.deepEqual(mixed.actions, ["learn", "list", "clear"]);

  const write = declareTool(fixture("mutate"));
  assert.equal(write.policy, "write");

  const confirm = declareTool(fixture("mitosis", ["plan", "apply"]));
  assert.deepEqual(confirm.confirmActions, ["apply"]);
  assert.equal(declareTool(fixture("receipt_create")).confirmAlways, true);
});

test("checkCoverage reports gates and annotations that drift apart", () => {
  assert.deepEqual(checkCoverage([fixture("review")]).problems.length > 0, true);
  assert.deepEqual(checkCoverage(TOOL_CATALOG).problems, []);

  const hiddenWriter = checkCoverage([{ ...fixture("mutate"), annotations: { readOnlyHint: true } }]);
  assert.ok(hiddenWriter.problems.some((problem) => problem.includes("mutate")));

  const badAction = checkCoverage([fixture("antibody", ["list"])]);
  assert.ok(badAction.problems.some((problem) => problem.includes("antibody learn")));

  const unknownTool = checkCoverage([fixture("review"), fixture("stats"), fixture("sast"), fixture("authz")]);
  assert.ok(unknownTool.problems.some((problem) => problem.includes("mutate")));
});

test("the real catalog publishes a sorted, unique, digest-stable manifest", () => {
  const manifest = buildManifest(TOOL_CATALOG, "0.0.0-test", TOOL_CATALOG_COMPACT.map((tool) => tool.name));
  const names = manifest.tools.map((tool) => tool.tool);

  assert.equal(manifest.version, 1);
  assert.equal(manifest.readOnlyByDefault, true);
  assert.equal(manifest.tools.length, TOOL_CATALOG.length);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  assert.match(manifest.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(buildManifest(TOOL_CATALOG, "0.0.0-test", manifest.compactTools).digest, manifest.digest);
  // The digest covers the declarations, not the version: a release that only
  // bumps the version must not invalidate a firewall's cached manifest.
  assert.equal(buildManifest(TOOL_CATALOG, "0.0.0-other", manifest.compactTools).digest, manifest.digest);
  assert.equal(buildManifest(TOOL_CATALOG, "0.0.0-other").serverVersion, "0.0.0-other");

  assert.deepEqual(manifest.compactTools, ["boundaries", "check", "flight_prove", "review", "scan", "test_guard"]);
  for (const name of manifest.compactTools) assert.ok(names.includes(name), `${name} is compact but not in the catalog`);
  assert.notEqual(buildManifest(TOOL_CATALOG, "0.0.0-test", []).digest, manifest.digest);

  for (const tool of manifest.tools) {
    assert.ok(["read", "mixed", "write"].includes(tool.policy));
    if (tool.policy === "write") assert.equal(tool.readOnlyHint, false, `${tool.tool} is a writer but claims readOnlyHint`);
  }
});

test("parseDeclaration accepts both declaration shapes and rejects junk", () => {
  const array = parseDeclaration({
    server: "oc-pilot",
    digest: "sha256:abc",
    tools: [
      { tool: "review", policy: "read" },
      { tool: "stats", policy: "mixed", readOnlyHint: true },
    ],
  });
  assert.equal(array.server, "oc-pilot");
  assert.equal(array.digest, "sha256:abc");
  assert.deepEqual(array.tools, [
    { tool: "review", policy: "read" },
    { tool: "stats", policy: "mixed" },
  ]);

  const map = parseDeclaration({ tools: { review: "read", fix: "write" } });
  assert.deepEqual(map.tools, [
    { tool: "review", policy: "read" },
    { tool: "fix", policy: "write" },
  ]);
  assert.equal(map.digest, undefined);

  assert.throws(() => parseDeclaration(null), /JSON object/);
  assert.throws(() => parseDeclaration({}), /tools array or a tools object/);
  assert.throws(() => parseDeclaration({ tools: {} }), /covers no tools/);
  assert.throws(() => parseDeclaration({ tools: { review: "sometimes" } }), /unknown policy/);
  assert.throws(() => parseDeclaration({ tools: [{ policy: "read" }] }), /without a name/);
  assert.throws(() => parseDeclaration({ tools: ["review"] }), /must be an object/);
});

test("checkDeclaration fails on declared readers that actually write", () => {
  const manifest = buildManifest(TOOL_CATALOG, "0.0.0-test", TOOL_CATALOG_COMPACT.map((tool) => tool.name));
  const full = manifest.tools.map((tool) => ({ tool: tool.tool, policy: tool.policy }));
  const clean = checkDeclaration({ tools: full, digest: manifest.digest }, manifest);
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.errors, []);
  assert.deepEqual(clean.warnings, []);
  assert.equal(clean.checked, manifest.tools.length);
  assert.deepEqual(clean.digest, { declared: manifest.digest, expected: manifest.digest, ok: true });

  const unsafe = checkDeclaration(
    {
      tools: [
        { tool: "stats", policy: "read" },
        { tool: "review", policy: "read" },
        { tool: "ghost", policy: "read" },
      ],
      digest: "sha256:stale",
    },
    manifest,
  );
  assert.equal(unsafe.ok, false);
  assert.match(unsafe.errors.join("\n"), /stats: declared read but the server requires --allow-write/);
  assert.match(unsafe.errors.join("\n"), /unknown tool: ghost/);
  assert.match(unsafe.errors.join("\n"), /digest mismatch/);
  assert.ok(unsafe.warnings.some((warning) => /not declared: \d+ tool/.test(warning)));

  const conservative = checkDeclaration({ tools: [{ tool: "review", policy: "write" }] }, manifest);
  assert.equal(conservative.ok, true);
  assert.ok(conservative.warnings.some((warning) => /review: declared write but every call is safe/.test(warning)));
});
