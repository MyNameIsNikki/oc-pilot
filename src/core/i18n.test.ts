import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { getCliLocale, initCliLocale, setCliLocale } from "./i18n.js";
import { initGitRepo, stageFile } from "../test-support/git-fixture.js";
import { runCli } from "../test-support/cli.js";

test("initCliLocale detects --lang and OC_PILOT_LANG with Russian default", () => {
  setCliLocale("ru");
  assert.equal(initCliLocale(["preflight"], {}), "ru");
  assert.equal(getCliLocale(), "ru");
  assert.equal(initCliLocale(["--help", "--lang", "en"], {}), "en");
  assert.equal(initCliLocale(["preflight", "--lang=english"], {}), "en");
  assert.equal(initCliLocale(["preflight"], { OC_PILOT_LANG: "en" }), "en");
  assert.equal(initCliLocale(["preflight", "--lang", "ru"], { OC_PILOT_LANG: "en" }), "ru");
  assert.equal(initCliLocale(["preflight", "--lang", "de"], { OC_PILOT_LANG: "en" }), "ru");
  assert.equal(initCliLocale(["preflight", "--", "--lang", "en"], {}), "ru");
  setCliLocale("ru");
});

test("CLI help, errors and key command output honor the English locale", (t) => {
  const dir = initGitRepo(t, "oc-pilot-i18n-");
  const empty = mkdtempSync(join(tmpdir(), "oc-pilot-i18n-empty-"));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  stageFile(dir, "value.ts", "export const value = 1;\n");

  const topRu = runCli(["--help"], dir);
  assert.equal(topRu.status, 0, topRu.stderr);
  assert.match(topRu.stdout, /Использование:/);
  const topEn = runCli(["--help", "--lang", "en"], dir);
  assert.equal(topEn.status, 0, topEn.stderr);
  assert.match(topEn.stdout, /Usage: oc-pilot <group> <subcommand> \[options\]/);
  assert.match(topEn.stdout, /Command groups:/);

  const allEn = runCli(["help", "all"], dir, { OC_PILOT_LANG: "en" });
  assert.equal(allEn.status, 0, allEn.stderr);
  assert.match(allEn.stdout, /Global options:/);
  assert.match(allEn.stdout, /Exit codes:/);
  assert.match(allEn.stdout, /^  ratchet +/m);

  const groupEn = runCli(["check", "--help", "--lang", "en"], dir);
  assert.equal(groupEn.status, 0, groupEn.stderr);
  assert.match(groupEn.stdout, /Change and project readiness checks/);
  assert.match(groupEn.stdout, /Usage: oc-pilot check <subcommand> \[options\]/);

  const unknownEn = runCli(["nosuch", "--lang", "en"], dir);
  assert.equal(unknownEn.status, 2);
  assert.match(unknownEn.stderr, /Unknown command/);

  const badFormat = runCli(["preflight", "--format", "bogus", "--lang", "en"], dir);
  assert.equal(badFormat.status, 2);
  assert.match(badFormat.stderr, /Invalid --format/);

  const helpEn = runCli(["preflight", "--help", "--lang", "en"], dir);
  assert.equal(helpEn.status, 0, helpEn.stderr);
  assert.match(helpEn.stdout, /Offline check of a change before commit/);

  const quiet = ["--staged", "--no-deps", "--no-slop", "--no-tests", "--no-injection", "--no-honeypot"];
  const preflightRu = runCli(["preflight", ...quiet], dir);
  assert.equal(preflightRu.status, 0, preflightRu.stderr);
  assert.match(preflightRu.stdout, /Preflight пройден/);
  const preflightEn = runCli(["preflight", ...quiet, "--lang", "en"], empty);
  assert.equal(preflightEn.status, 0, preflightEn.stderr);
  assert.match(preflightEn.stdout, /Preflight passed/);

  const proofRun = runCli(["prove", "--staged", "--no-slop", "--no-run", "--no-flight", "--json"], dir);
  assert.equal(proofRun.status, 0, proofRun.stderr);
  const verifyEn = runCli(["prove", "--verify", "--lang", "en"], dir);
  assert.equal(verifyEn.status, 0, verifyEn.stdout + verifyEn.stderr);
  assert.match(verifyEn.stdout, /Proof verification: valid/);
  const verifyRu = runCli(["prove", "--verify"], dir);
  assert.equal(verifyRu.status, 0, verifyRu.stdout + verifyRu.stderr);
  assert.match(verifyRu.stdout, /Проверка доказательства: действительна/);

  const ratchetHelp = runCli(["ratchet", "status", "--help", "--lang", "en"], dir);
  assert.equal(ratchetHelp.status, 0, ratchetHelp.stderr);
  assert.match(ratchetHelp.stdout, /Compares the ratchet baseline with current preflight findings/);
});
