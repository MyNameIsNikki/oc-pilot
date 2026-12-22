import assert from "node:assert/strict";
import { test } from "node:test";
import { POLICY_PRESETS, POLICY_PRESET_NAMES, parsePolicyPreset, policyPresetHelp } from "./policy-preset.js";
import { runCli } from "../test-support/cli.js";

test("policy presets cover the documented names and disable only known checks", () => {
  assert.deepEqual(POLICY_PRESET_NAMES, ["strict", "startup", "legacy", "ci-fast"]);
  assert.deepEqual(POLICY_PRESETS.strict.disabled, []);
  assert.equal(POLICY_PRESETS.strict.maxSlopDelta, 0);
  assert.equal(POLICY_PRESETS.strict.includeTests, true);
  assert.deepEqual(POLICY_PRESETS["ci-fast"].disabled, ["slop", "honeypot", "injection", "deps"]);
  for (const name of POLICY_PRESET_NAMES) {
    assert.equal(parsePolicyPreset(name).name, name);
    assert.match(policyPresetHelp(), new RegExp(name));
  }
});

test("unknown policy preset is a usage error", () => {
  assert.throws(() => parsePolicyPreset("turbo"), /Неизвестный пресет политики: turbo/);
  const result = runCli(["prove", "--preset", "turbo", "--help"], process.cwd());
  assert.equal(result.status, 0);
  const failed = runCli(["preflight", "--preset", "turbo", "--json"], process.cwd());
  assert.equal(failed.status, 2);
  assert.match(failed.stderr, /Допустимые значения: strict, startup, legacy, ci-fast/);
});
