import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMAND_GROUPS, LAB_GROUP, legacyLabNotice } from "./command-groups.js";
import { getCommandLoader } from "./command-registry.js";
import { runCli } from "./test-support/cli.js";

test("command groups advertise the seven namespaces and resolve registered handlers", () => {
  assert.deepEqual(Object.keys(COMMAND_GROUPS), ["check", "fix", "security", "test", "arch", "chaos", "mcp"]);
  for (const group of Object.values(COMMAND_GROUPS)) {
    for (const target of Object.values(group.commands)) assert.ok(getCommandLoader(target), target);
    if (group.direct) assert.ok(getCommandLoader(group.direct), group.direct);
  }
  const help = runCli(["--help"]);
  assert.equal(help.status, 0);
  for (const name of Object.keys(COMMAND_GROUPS)) assert.match(help.stdout, new RegExp(`^  ${name} +`, "m"));
  const all = runCli(["help", "all"]);
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /^  metrics +/m);
});

test("grouped command help matches legacy help, including fix and MCP flags", () => {
  for (const [group, subcommand, legacy] of [
    ["check", "preflight", "preflight"],
    ["check", "intent", "intent"],
    ["fix", "patch", "fix"],
    ["security", "scan", "scan"],
    ["test", "guard", "test-guard"],
    ["arch", "boundaries", "boundaries"],
    ["chaos", "butterfly", "butterfly"],
    ["mcp", "serve", "mcp"],
  ]) {
    const direct = runCli([legacy, "--help"]);
    assert.equal(direct.status, 0, direct.stderr);
    assert.notEqual(direct.stdout, "");
    assert.deepEqual(runCli([group, subcommand, "--help"]), direct);
    assert.deepEqual(runCli(["help", group, subcommand]), direct);
  }
});

test("namespace help and unknown subcommands do not invoke a handler", () => {
  const help = runCli(["check", "--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /^  preflight$/m);
  for (const name of ["fix", "mcp"]) {
    const group = runCli([name, "help"]);
    assert.equal(group.status, 0, group.stderr);
    assert.match(group.stdout, new RegExp(`oc-pilot ${name} <`));
  }
  const unknown = runCli(["check", "constructor"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /oc-pilot help check/);
});

test("lab lists only its registered commands and keeps legacy help compatible in scripts", () => {
  for (const target of Object.values(LAB_GROUP.commands)) assert.ok(getCommandLoader(target), target);
  const help = runCli(["lab", "--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /^  flight$/m);
  assert.doesNotMatch(help.stdout, /^  fix$/m);
  const direct = runCli(["flight", "--help"]);
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(direct.stderr, "");
  assert.deepEqual(runCli(["lab", "flight", "--help"]), direct);
  assert.deepEqual(runCli(["help", "lab", "flight"]), direct);
  const unknown = runCli(["lab", "fix"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /oc-pilot help lab/);
});

test("legacy lab migration notices are interactive only", () => {
  assert.match(legacyLabNotice("flight", true) ?? "", /oc-pilot lab flight/);
  assert.equal(legacyLabNotice("flight", false), undefined);
  assert.equal(legacyLabNotice("fix", true), undefined);
  assert.equal(legacyLabNotice("constructor", true), undefined);
});
