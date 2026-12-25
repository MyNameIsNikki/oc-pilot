import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { initGitRepo, stageFile } from "./test-support/git-fixture.js";
import { runCli } from "./test-support/cli.js";

const MCP = resolve("dist/mcp.js");

interface JsonRpcResponse {
  id?: number;
  result?: {
    content?: Array<{ text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
}

test("MCP verify_proof verifies signed-off proof artifacts offline and flags tampering", (t) => {
  const dir = initGitRepo(t, "oc-pilot-mcp-verify-proof-");
  stageFile(dir, "value.ts", "export const value = 1;\n");

  const generated = runCli(["prove", "--staged", "--no-slop", "--no-run", "--no-flight", "--json"], dir);
  assert.equal(generated.status, 0, generated.stdout + generated.stderr);

  const artifactPath = join(dir, ".git", "oc-pilot", "proof.json");
  const artifact = JSON.parse(readFileSync(artifactPath, "utf8")) as Record<string, unknown>;
  writeFileSync(join(dir, "tampered.json"), JSON.stringify({ ...artifact, decision: "fail", evidenceStatus: "failed" }));

  const requests = [
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "verify_proof", arguments: {} } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "verify_proof", arguments: { proof: "tampered.json", receipt: ".git/oc-pilot/receipt.json" } } },
  ];
  const run = spawnSync(process.execPath, [MCP, "--cwd", dir, "--mcp-profile=full", "--read-only"], {
    input: `${requests.map((request) => JSON.stringify(request)).join("\n")}\n`,
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(run.status, 0, run.stderr);
  const responses = (run.stdout ?? "").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as JsonRpcResponse);

  const listed = responses.find((response) => response.id === 1)?.result as unknown as { tools?: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> };
  const tool = listed.tools?.find((entry) => entry.name === "verify_proof");
  assert.ok(tool);
  assert.equal(tool.annotations?.readOnlyHint, true);

  const valid = responses.find((response) => response.id === 2)?.result;
  assert.equal(valid?.isError, false);
  assert.equal(valid?.structuredContent?.schemaVersion, 1);
  assert.equal(valid?.structuredContent?.ok, true);
  assert.equal(valid?.structuredContent?.decision, "incomplete");
  assert.equal(valid?.structuredContent?.signature, "missing");

  const tampered = responses.find((response) => response.id === 3)?.result;
  assert.equal(tampered?.isError, false);
  assert.equal(tampered?.structuredContent?.ok, false);
  assert.equal(tampered?.structuredContent?.decisionConsistent, false);
});
