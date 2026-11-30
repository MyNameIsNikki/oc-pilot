import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runCli } from "../test-support/cli.js";

test("flight records checkpoints, status, verify and end", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-cli-flight-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir });
    spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
    spawnSync("git", ["config", "user.name", "Test"], { cwd: dir });
    writeFileSync(join(dir, "a.txt"), "one\n", "utf8");
    spawnSync("git", ["add", "."], { cwd: dir });
    spawnSync("git", ["commit", "-qm", "init"], { cwd: dir });

    const start = runCli(["flight", "start", "--name", "cli", "--json"], dir);
    assert.equal(start.status, 0, start.stderr);
    const started = JSON.parse(start.stdout) as { active: boolean; session: { meta: { id: string } } };
    assert.equal(started.active, true);
    assert.match(started.session.meta.id, /^[A-Za-z0-9._-]+$/);

    const note = runCli(["flight", "note", "почему так", "--json"], dir);
    assert.equal(note.status, 0, note.stderr);
    const noted = JSON.parse(note.stdout) as { seq: number; note: string };
    assert.equal(noted.note, "почему так");
    assert.ok(noted.seq >= 2);

    writeFileSync(join(dir, "b.txt"), "two\n", "utf8");
    const checkpoint = runCli(["flight", "checkpoint", "--label", "after-b", "--json"], dir);
    assert.equal(checkpoint.status, 0, checkpoint.stderr);
    const saved = JSON.parse(checkpoint.stdout) as { label: string; commit: string };
    assert.equal(saved.label, "after-b");
    assert.match(saved.commit, /^[0-9a-f]{40}$/);
    const duplicateCheckpoint = runCli(
      ["flight", "checkpoint", "--label", "after-b", "--json"],
      dir,
    );
    assert.equal(duplicateCheckpoint.status, 2, duplicateCheckpoint.stderr);

    const diff = runCli(["flight", "diff", "--json"], dir);
    assert.equal(diff.status, 0, diff.stderr);
    const changes = JSON.parse(diff.stdout) as {
      stat: string;
      patch: string;
      to: { label: string };
    };
    assert.equal(changes.to.label, "after-b");
    assert.match(changes.stat, /b\.txt/);
    assert.match(changes.patch, /\+two/);

    const status = runCli(["flight", "status", "--json"], dir);
    assert.equal(status.status, 0, status.stderr);
    const active = JSON.parse(status.stdout) as { active: boolean; session: { meta: { id: string } } };
    assert.equal(active.active, true);
    assert.equal(active.session.meta.id, started.session.meta.id);

    const verify = runCli(["flight", "verify", "--id", started.session.meta.id, "--json"], dir);
    assert.equal(verify.status, 0, verify.stderr);
    const verified = JSON.parse(verify.stdout) as { valid: boolean; errors: string[] };
    assert.equal(verified.valid, true);
    assert.deepEqual(verified.errors, []);

    const end = runCli(["flight", "end", "--json"], dir);
    assert.equal(end.status, 0, end.stderr);
    const ended = JSON.parse(end.stdout) as { active?: boolean };
    assert.notEqual(ended.active, true);

    const shown = runCli(["flight", "show", "--json"], dir);
    assert.equal(shown.status, 0, shown.stderr);
    const shownFlight = JSON.parse(shown.stdout) as { meta: { id: string } };
    assert.equal(shownFlight.meta.id, started.session.meta.id);

    const verifiedDefault = runCli(["flight", "verify", "--json"], dir);
    assert.equal(verifiedDefault.status, 0, verifiedDefault.stderr);
    const defaultVerify = JSON.parse(verifiedDefault.stdout) as { id: string; valid: boolean };
    assert.equal(defaultVerify.id, started.session.meta.id);
    assert.equal(defaultVerify.valid, true);

    const idleStatus = runCli(["flight", "status", "--json"], dir);
    assert.equal(idleStatus.status, 2);
    const idle = JSON.parse(idleStatus.stdout) as { active: boolean; last?: { id: string } };
    assert.equal(idle.active, false);
    assert.equal(idle.last?.id, started.session.meta.id);

    const noFlightCheckpoint = runCli(["flight", "checkpoint", "--json"], dir);
    assert.equal(noFlightCheckpoint.status, 2);

    const missingShow = runCli(["flight", "show", "no-such-flight", "--json"], dir);
    assert.equal(missingShow.status, 2);

    const secondStart = runCli(["flight", "start", "--name", "second", "--json"], dir);
    assert.equal(secondStart.status, 0, secondStart.stderr);
    const second = JSON.parse(secondStart.stdout) as { session: { meta: { id: string } } };
    const secondCheckpoint = runCli(["flight", "checkpoint", "--label", "same-tree", "--json"], dir);
    assert.equal(secondCheckpoint.status, 0, secondCheckpoint.stderr);
    const secondEnd = runCli(["flight", "end", "--json"], dir);
    assert.equal(secondEnd.status, 0, secondEnd.stderr);

    const html = runCli(["flight", "html", "--id", started.session.meta.id, "--json"], dir);
    assert.equal(html.status, 0, html.stderr);
    const report = JSON.parse(html.stdout) as { id: string; html: string };
    assert.equal(report.id, started.session.meta.id);
    assert.match(report.html, /^<!doctype html>/);
    assert.match(report.html, /after-b/);
    assert.match(report.html, /Timeline/);

    const exported = runCli(
      ["flight", "export", "--id", started.session.meta.id, "--output", "bundle.json", "--json"],
      dir,
    );
    assert.equal(exported.status, 0, exported.stderr);
    const fromBundle = runCli(["flight", "html", "--bundle", "bundle.json", "--json"], dir);
    assert.equal(fromBundle.status, 0, fromBundle.stderr);
    const bundled = JSON.parse(fromBundle.stdout) as { id: string; html: string };
    assert.equal(bundled.id, started.session.meta.id);
    assert.match(bundled.html, /^<!doctype html>/);

    const summary = runCli(
      ["flight", "summary", "--id", started.session.meta.id, "--json"],
      dir,
    );
    assert.equal(summary.status, 0, summary.stderr);
    const summarized = JSON.parse(summary.stdout) as { id: string; markdown: string };
    assert.match(summarized.markdown, /^# Полёт: /);
    assert.match(summarized.markdown, /after-b/);
    assert.match(summarized.markdown, /## Команды/);

    const summaryFromBundle = runCli(
      ["flight", "summary", "--bundle", "bundle.json", "--json"],
      dir,
    );
    assert.equal(summaryFromBundle.status, 0, summaryFromBundle.stderr);
    const bundledSummary = JSON.parse(summaryFromBundle.stdout) as { id: string; markdown: string };
    assert.equal(bundledSummary.id, started.session.meta.id);
    assert.match(bundledSummary.markdown, /^# Полёт: /);
    assert.match(bundledSummary.markdown, /Цепочка: целая/);

    const showFromBundle = runCli(["flight", "show", "--bundle", "bundle.json", "--json"], dir);
    assert.equal(showFromBundle.status, 0, showFromBundle.stderr);
    const bundledShow = JSON.parse(showFromBundle.stdout) as {
      meta: { id: string };
      verification: { valid: boolean };
    };
    assert.equal(bundledShow.meta.id, started.session.meta.id);
    assert.equal(bundledShow.verification.valid, true);

    const keygen = runCli(["flight", "keygen", "--output", "flight.key", "--cwd", dir], dir);
    assert.equal(keygen.status, 0, keygen.stderr);
    const resign = runCli(
      ["flight", "export", "--bundle", "bundle.json", "--key", "flight.key", "--output", "resigned.json", "--json"],
      dir,
    );
    assert.equal(resign.status, 0, resign.stderr);
    const verifyResigned = runCli(
      ["flight", "verify-bundle", "resigned.json", "--key", "flight.key", "--json"],
      dir,
    );
    assert.equal(verifyResigned.status, 0, verifyResigned.stderr);
    assert.equal((JSON.parse(verifyResigned.stdout) as { signature: string }).signature, "valid");

    const compare = runCli(
      ["flight", "compare", started.session.meta.id, second.session.meta.id, "--json"],
      dir,
    );
    assert.equal(compare.status, 0, compare.stderr);
    const compared = JSON.parse(compare.stdout) as {
      a: { id: string; checkpoints: number };
      b: { id: string; checkpoints: number };
      sameFinalTree: boolean | null;
    };
    assert.equal(compared.a.id, started.session.meta.id);
    assert.equal(compared.b.id, second.session.meta.id);
    assert.equal(compared.a.checkpoints, 1);
    assert.equal(compared.b.checkpoints, 1);
    assert.equal(compared.sameFinalTree, true);

    const exportedSecond = runCli(
      ["flight", "export", "--id", second.session.meta.id, "--output", "bundle-b.json", "--json"],
      dir,
    );
    assert.equal(exportedSecond.status, 0, exportedSecond.stderr);
    const compareBundles = runCli(
      ["flight", "compare", "--bundles", "bundle.json", "bundle-b.json", "--json"],
      dir,
    );
    assert.equal(compareBundles.status, 0, compareBundles.stderr);
    const comparedBundles = JSON.parse(compareBundles.stdout) as {
      a: { id: string };
      b: { id: string };
    };
    assert.equal(comparedBundles.a.id, started.session.meta.id);
    assert.equal(comparedBundles.b.id, second.session.meta.id);

    const stats = runCli(["flight", "stats", "--json"], dir);
    assert.equal(stats.status, 0, stats.stderr);
    const totals = JSON.parse(stats.stdout) as {
      total: number;
      commands: number;
      checkpoints: number;
    };
    assert.equal(totals.total, 2);
    assert.equal(totals.commands, 0);
    assert.equal(totals.checkpoints, 2);

    const audit = runCli(["flight", "verify", "--all", "--json"], dir);
    assert.equal(audit.status, 0, audit.stderr);
    const audited = JSON.parse(audit.stdout) as { total: number; tampered: number };
    assert.equal(audited.total, 2);
    assert.equal(audited.tampered, 0);

    const prune = runCli(["flight", "prune", "--keep", "1", "--dry-run", "--json"], dir);
    assert.equal(prune.status, 0, prune.stderr);
    const pruned = JSON.parse(prune.stdout) as { removed: string[]; dryRun: boolean };
    assert.equal(pruned.removed.length, 1);
    assert.equal(pruned.dryRun, true);

    const listed = runCli(["flight", "list", "--limit", "1", "--json"], dir);
    assert.equal(listed.status, 0, listed.stderr);
    const sessions = JSON.parse(listed.stdout) as { flights: Array<{ id: string }> };
    assert.equal(sessions.flights.length, 1);

    const grepped = runCli(["flight", "grep", "почему", "--json"], dir);
    assert.equal(grepped.status, 0, grepped.stderr);
    const found = JSON.parse(grepped.stdout) as { total: number; matches: Array<{ kind: string }> };
    assert.ok(found.total >= 1);
    assert.equal(found.matches[0]?.kind, "note");

    const grepByKind = runCli(["flight", "grep", "почему", "--kind", "note", "--json"], dir);
    assert.equal(grepByKind.status, 0, grepByKind.stderr);
    const byKind = JSON.parse(grepByKind.stdout) as {
      total: number;
      matches: Array<{ kind: string }>;
    };
    assert.ok(byKind.total >= 1);
    assert.ok(byKind.matches.every((match) => match.kind === "note"));

    const grepBundle = runCli(["flight", "grep", "почему", "--bundle", "bundle.json", "--json"], dir);
    assert.equal(grepBundle.status, 0, grepBundle.stderr);
    const grepFromBundle = JSON.parse(grepBundle.stdout) as { total: number };
    assert.ok(grepFromBundle.total >= 1);

    const bundleDiff = runCli(
      ["flight", "diff", "--bundle", "bundle.json", "--to", "after-b", "--json"],
      dir,
    );
    assert.equal(bundleDiff.status, 0, bundleDiff.stderr);
    const bundlePatch = JSON.parse(bundleDiff.stdout) as { label: string; patch: string };
    assert.equal(bundlePatch.label, "after-b");
    assert.match(bundlePatch.patch, /b\.txt/);

    const prove = runCli(
      [
        "flight",
        "prove",
        "--claim",
        "b.txt is two",
        "--id",
        started.session.meta.id,
        "--json",
        "--",
        process.execPath,
        "-e",
        "process.exit(require('fs').readFileSync('b.txt','utf8').includes('two')?0:1)",
      ],
      dir,
    );
    assert.equal(prove.status, 0, prove.stderr);
    const proof = JSON.parse(prove.stdout) as { verdict: string; steps: unknown[] };
    assert.equal(proof.verdict, "proven");
    assert.ok(proof.steps.length >= 2);

    const bundleText = readFileSync(join(dir, "bundle.json"), "utf8");
    writeFileSync(
      join(dir, "bundle-bad.json"),
      bundleText.replace("почему так", "подменено"),
      "utf8",
    );
    const grepBad = runCli(
      ["flight", "grep", "почему", "--bundle", "bundle-bad.json", "--json"],
      dir,
    );
    assert.equal(grepBad.status, 2, grepBad.stderr);
    const compareBad = runCli(
      ["flight", "compare", "--bundles", "bundle.json", "bundle-bad.json", "--json"],
      dir,
    );
    assert.equal(compareBad.status, 2, compareBad.stderr);

    writeFileSync(
      join(dir, "bundle-digest.json"),
      bundleText.replace(/"exportedAt": "[^"]*"/, '"exportedAt": "2000-01-01T00:00:00.000Z"'),
      "utf8",
    );
    const grepDigest = runCli(
      ["flight", "grep", "почему", "--bundle", "bundle-digest.json", "--json"],
      dir,
    );
    assert.equal(grepDigest.status, 2, grepDigest.stderr);
    const compareDigest = runCli(
      ["flight", "compare", "--bundles", "bundle.json", "bundle-digest.json", "--json"],
      dir,
    );
    assert.equal(compareDigest.status, 2, compareDigest.stderr);
    const showDigest = runCli(
      ["flight", "show", "--bundle", "bundle-digest.json", "--json"],
      dir,
    );
    assert.equal(showDigest.status, 2, showDigest.stderr);
    const summaryDigest = runCli(
      ["flight", "summary", "--bundle", "bundle-digest.json", "--json"],
      dir,
    );
    assert.equal(summaryDigest.status, 2, summaryDigest.stderr);
    const htmlDigest = runCli(
      ["flight", "html", "--bundle", "bundle-digest.json", "--json"],
      dir,
    );
    assert.equal(htmlDigest.status, 2, htmlDigest.stderr);
    const diffDigest = runCli(
      ["flight", "diff", "--bundle", "bundle-digest.json", "--to", "after-b", "--json"],
      dir,
    );
    assert.equal(diffDigest.status, 2, diffDigest.stderr);

    const filtered = runCli(
      ["flight", "show", "--id", started.session.meta.id, "--kind", "note", "--json"],
      dir,
    );
    assert.equal(filtered.status, 0, filtered.stderr);
    const filteredShow = JSON.parse(filtered.stdout) as {
      events: Array<{ kind: string }>;
      totalEvents: number;
    };
    assert.ok(filteredShow.events.length >= 1);
    assert.ok(filteredShow.events.every((event) => event.kind === "note"));
    assert.ok(filteredShow.totalEvents >= filteredShow.events.length);

    const missingCheckpoint = runCli(
      ["flight", "restore", "no-such-cp", "--dry-run", "--json"],
      dir,
    );
    assert.equal(missingCheckpoint.status, 2, missingCheckpoint.stderr);
    const missingReplay = runCli(["flight", "replay", "--to", "no-such-cp", "--json"], dir);
    assert.equal(missingReplay.status, 2, missingReplay.stderr);

    const noCheckpoint = runCli(["flight", "start", "--name", "no-checkpoint", "--json"], dir);
    assert.equal(noCheckpoint.status, 0, noCheckpoint.stderr);
    const bisectNoCheckpoints = runCli(
      ["flight", "bisect", "--", process.execPath, "-e", "process.exit(0)"],
      dir,
    );
    assert.equal(bisectNoCheckpoints.status, 2, bisectNoCheckpoints.stderr);
    const endNoCheckpoint = runCli(["flight", "end", "--json"], dir);
    assert.equal(endNoCheckpoint.status, 0, endNoCheckpoint.stderr);

    const eventsPath = join(
      dir,
      ".git",
      "oc-pilot",
      "flights",
      started.session.meta.id,
      "events.jsonl",
    );
    const rawEvents = readFileSync(eventsPath, "utf8");
    writeFileSync(eventsPath, rawEvents.replace('"after-b"', '"evil"'), "utf8");
    const tamperedSummary = runCli(
      ["flight", "summary", "--id", started.session.meta.id, "--json"],
      dir,
    );
    assert.equal(tamperedSummary.status, 2, tamperedSummary.stderr);
    const tamperedHtml = runCli(
      ["flight", "html", "--id", started.session.meta.id, "--json"],
      dir,
    );
    assert.equal(tamperedHtml.status, 2, tamperedHtml.stderr);

    const deletePreview = runCli(
      ["flight", "delete", second.session.meta.id, "--dry-run", "--json"],
      dir,
    );
    assert.equal(deletePreview.status, 0, deletePreview.stderr);
    const previewDelete = JSON.parse(deletePreview.stdout) as {
      dryRun: boolean;
      removed: boolean;
    };
    assert.equal(previewDelete.dryRun, true);
    assert.equal(previewDelete.removed, false);

    const deleted = runCli(["flight", "delete", second.session.meta.id, "--json"], dir);
    assert.equal(deleted.status, 0, deleted.stderr);
    const deletedFlight = JSON.parse(deleted.stdout) as { id: string; removed: boolean };
    assert.equal(deletedFlight.id, second.session.meta.id);
    assert.equal(deletedFlight.removed, true);

    const badLimit = runCli(["flight", "grep", "почему", "--limit", "0", "--json"], dir);
    assert.equal(badLimit.status, 2, badLimit.stderr);
    const badListLimit = runCli(["flight", "list", "--limit", "abc", "--json"], dir);
    assert.equal(badListLimit.status, 2, badListLimit.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("flight output resolves relative to --cwd", () => {
  const repo = mkdtempSync(join(tmpdir(), "oc-pilot-cwd-repo-"));
  const shell = mkdtempSync(join(tmpdir(), "oc-pilot-cwd-shell-"));
  try {
    spawnSync("git", ["init"], { cwd: repo, stdio: "ignore" });
    const result = runCli(
      ["flight", "stats", "--html", "--output", "stats.html", "--cwd", repo],
      shell,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(repo, "stats.html")), true);
    assert.equal(existsSync(join(shell, "stats.html")), false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(shell, { recursive: true, force: true });
  }
});

test("flight keygen writes a 64-hex key", () => {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-cli-keygen-"));
  try {
    const result = runCli(["flight", "keygen", "--output", "flight.key", "--cwd", dir], dir);
    assert.equal(result.status, 0, result.stderr);
    const key = readFileSync(join(dir, "flight.key"), "utf8").trim();
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.doesNotMatch(result.stderr, /[0-9a-f]{64}/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
