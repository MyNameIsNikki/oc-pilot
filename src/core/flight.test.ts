import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  deleteFlight,
  activeFlight,
  appendFlightEvent,
  addFlightNote,
  auditFlights,
  bisectFlight,
  compareFlights,
  compareFlightShows,
  createCheckpoint,
  diffFlight,
  diffFlightBundle,
  endFlight,
  execInFlight,
  exportFlight,
  filterFlightEvents,
  flightStats,
  flightEventHash,
  flightStatus,
  loadFlightBundle,
  flightShowFromBundle,
  generateFlightKey,
  grepFlightBundle,
  grepFlights,
  listFlights,
  proveClaim,
  pruneFlights,
  renderFlightProof,
  renderFlightDelete,
  readFlightEvents,
  renderFlightCompareHtml,
  renderFlightHtml,
  renderFlightAudit,
  renderFlightStatsHtml,
  renderFlightSummary,
  renderFlightStatus,
  replayFlight,
  restoreFlight,
  type FlightStats,
  type FlightEvent,
  showFlight,
  signFlightBundle,
  startFlight,
  verifyFlightBundle,
  verifyFlightEvents,
} from "./flight.js";

function git(args: string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-pilot-flight-"));
  git(["init", "-q"], dir);
  git(["config", "user.email", "test@example.com"], dir);
  git(["config", "user.name", "Test"], dir);
  git(["config", "core.autocrlf", "false"], dir);
  writeFileSync(join(dir, "a.txt"), "one\n", "utf8");
  git(["add", "a.txt"], dir);
  git(["commit", "-qm", "init"], dir);
  return dir;
}

test("startFlight creates a hash-chained session and active status", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "test flight");
    assert.equal(session.meta.name, "test flight");
    assert.equal(session.events.length, 1);
    assert.equal(session.events[0]?.kind, "session.start");
    assert.equal(session.events[0]?.prev, "genesis");
    assert.match(session.events[0]?.hash ?? "", /^sha256:[0-9a-f]{64}$/);
    assert.equal(verifyFlightEvents(session.events).valid, true);

    const active = activeFlight(dir);
    assert.equal(active?.meta.id, session.meta.id);
    const status = flightStatus(dir);
    assert.equal(status.active, true);
    assert.equal(status.session?.meta.id, session.meta.id);
    assert.equal(status.checkpoints, 0);
    assert.equal(status.notes, 0);

    addFlightNote(dir, "list note");
    const flights = listFlights(dir);
    assert.equal(flights.length, 1);
    assert.equal(flights[0]?.id, session.meta.id);
    assert.equal(flights[0]?.ended, false);
    assert.equal(flights[0]?.notes, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("flightStatus reports the last flight after end", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "last-status");
    endFlight(dir);
    const status = flightStatus(dir);
    assert.equal(status.active, false);
    assert.equal(status.last?.id, session.meta.id);
    assert.equal(status.last?.name, "last-status");
    assert.match(renderFlightStatus(status), /Последний: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFlightEvents detects a modified event", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "tamper");
    appendFlightEvent(session.dir, "gate.result", { gate: "tests", status: "pass" });
    const events = readFlightEvents(session.dir);
    assert.equal(verifyFlightEvents(events).valid, true);

    const tampered = structuredClone(events);
    const target = tampered[1];
    assert.ok(target);
    target.payload.status = "fail";
    const result = verifyFlightEvents(tampered);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((error) => error.includes("хеш")));

    const file = join(session.dir, "events.jsonl");
    writeFileSync(file, `${tampered.map((event) => JSON.stringify(event)).join("\n")}\n`, "utf8");
    const shown = showFlight(dir, session.meta.id);
    assert.equal(shown.verification.valid, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFlightEvents reports malformed event structures instead of throwing", () => {
  const result = verifyFlightEvents([null as unknown as FlightEvent]);
  assert.equal(result.valid, false);
  assert.equal(result.events, 1);
  assert.ok(result.errors.some((error) => error.includes("неверная структура")));
});

test("verifyFlightEvents rejects hash-valid events with invalid field shapes", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "invalid event shapes");
    const valid = readFlightEvents(session.dir)[0]!;
    const invalidBases: Array<Record<string, unknown>> = [
      { ...valid, seq: 0 },
      { ...valid, ts: "not-a-date" },
      { ...valid, ts: "2025-02-03" },
      { ...valid, kind: "unknown.event" },
      { ...valid, payload: [] },
    ];

    for (const invalidBase of invalidBases) {
      const { hash: _hash, ...body } = invalidBase;
      const normalized = { ...body, prev: "genesis" };
      const forged = { ...normalized, hash: flightEventHash(normalized as Omit<FlightEvent, "hash">) } as FlightEvent;
      const result = verifyFlightEvents([forged]);
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((error) => error.includes("неверная структура")));
    }

    const malformedPrev = { ...valid, prev: "forged" };
    const { hash: _hash, ...prevBody } = malformedPrev;
    const withMalformedPrev = { ...prevBody, hash: flightEventHash(prevBody) };
    const prevResult = verifyFlightEvents([withMalformedPrev]);
    assert.equal(prevResult.valid, false);
    assert.ok(prevResult.errors.some((error) => error.includes("неверная структура")));

    const malformedHash = { ...valid, hash: "not-a-hash" } as FlightEvent;
    assert.equal(verifyFlightEvents([malformedHash]).valid, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFlightEvents rejects hash-shaped but incorrect digests", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "invalid event digest");
    const valid = readFlightEvents(session.dir)[0]!;
    const forged = { ...valid, hash: `sha256:${"0".repeat(64)}` };
    const result = verifyFlightEvents([forged]);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((error) => error.includes("хеш не совпадает")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFlightEvents requires the canonical ISO timestamp format", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "timestamp format");
    const valid = readFlightEvents(session.dir)[0]!;
    const base = { ...valid, ts: "2025-02-03" };
    const { hash: _hash, ...body } = base;
    const event = { ...body, hash: flightEventHash(body) };
    const result = verifyFlightEvents([event]);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((error) => error.includes("неверная структура")));
    assert.ok(verifyFlightEvents([event, valid]).errors.some((error) => error.includes("разорвана цепочка prev")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFlightEvents does not trust a valid hash after a malformed event", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "malformed chain");
    appendFlightEvent(session.dir, "gate.result", { gate: "tests", status: "pass" });
    const validEvents = readFlightEvents(session.dir);
    const malformedThenTail = [null, validEvents[0]] as unknown as FlightEvent[];

    const result = verifyFlightEvents(malformedThenTail);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((error) => error.includes("неверная структура")));
    assert.ok(result.errors.some((error) => error.includes("разорвана цепочка")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyFlightEvents rejects lifecycle events outside the session boundaries", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "lifecycle boundaries");
    appendFlightEvent(session.dir, "note", { text: "before end" });
    const events = readFlightEvents(session.dir);
    const ended = endFlight(dir);
    const tailBase = {
      seq: ended.events.length + 1,
      ts: new Date().toISOString(),
      kind: "note" as const,
      prev: ended.events.at(-1)!.hash,
      payload: { text: "after end" },
    };
    assert.equal(
      verifyFlightEvents([...ended.events, { ...tailBase, hash: flightEventHash(tailBase) }]).valid,
      false,
    );

    const restartedBase = {
      seq: 2,
      ts: new Date().toISOString(),
      kind: "session.start" as const,
      prev: events[0]!.hash,
      payload: { name: "second start" },
    };
    const duplicateStart = [events[0]!, { ...restartedBase, hash: flightEventHash(restartedBase) }];
    assert.ok(verifyFlightEvents(duplicateStart).errors.some((error) => error.includes("повторное session.start")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("addFlightNote refuses to extend a tampered active journal", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "tampered active");
    appendFlightEvent(session.dir, "gate.result", { gate: "tests", status: "pass" });
    const events = readFlightEvents(session.dir);
    const changed = structuredClone(events);
    changed[0]!.payload.name = "forged";
    writeFileSync(join(session.dir, "events.jsonl"), `${changed.map((event) => JSON.stringify(event)).join("\n")}\n`, "utf8");

    assert.throws(() => addFlightNote(dir, "append evidence"), /журнал.*повреждён/i);
    assert.equal(readFlightEvents(session.dir).length, events.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("endFlight refuses to finalize a tampered active journal", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "tampered active");
    const events = readFlightEvents(session.dir);
    const changed = structuredClone(events);
    changed[0]!.payload.name = "forged";
    writeFileSync(join(session.dir, "events.jsonl"), `${changed.map((event) => JSON.stringify(event)).join("\n")}\n`, "utf8");

    assert.throws(() => endFlight(dir), /журнал.*повреждён/i);
    assert.ok(activeFlight(dir), "the active pointer must remain available for recovery");
    assert.equal(readFlightEvents(session.dir).length, events.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createCheckpoint creates a dangling commit without moving HEAD", () => {
  const dir = makeRepo();
  try {
    const before = git(["rev-parse", "HEAD"], dir);
    const session = startFlight(dir, "checkpoint");
    writeFileSync(join(dir, "a.txt"), "two\n", "utf8");
    writeFileSync(join(dir, "b.txt"), "untracked\n", "utf8");

    const checkpoint = createCheckpoint(dir, "after edit");
    assert.match(checkpoint.commit, /^[0-9a-f]{40}$/);
    assert.match(checkpoint.tree, /^[0-9a-f]{40}$/);
    assert.equal(git(["rev-parse", "HEAD"], dir), before);
    assert.equal(git(["cat-file", "-t", checkpoint.commit], dir), "commit");
    assert.equal(git(["show", `${checkpoint.commit}:a.txt`], dir), "two");
    assert.equal(git(["show", `${checkpoint.commit}:b.txt`], dir), "untracked");

    const events = readFlightEvents(session.dir);
    const saved = events.find((event) => event.kind === "file.checkpoint");
    assert.equal(saved?.payload.label, "after edit");
    assert.equal(saved?.payload.commit, checkpoint.commit);
    assert.equal(verifyFlightEvents(events).valid, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("endFlight appends session.end and clears the active pointer", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "finish");
    const result = endFlight(dir);
    assert.equal(result.meta.id, session.meta.id);
    assert.equal(result.events.at(-1)?.kind, "session.end");
    assert.equal(result.summary.checkpoints, 0);
    assert.equal(activeFlight(dir), undefined);
    assert.equal(flightStatus(dir).active, false);
    assert.equal(listFlights(dir)[0]?.ended, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("execInFlight records command output and exit code", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "exec");
    const result = execInFlight(dir, [process.execPath, "-e", "console.log('flight-ok')"], {
      quiet: true,
    });
    assert.equal(result.exitCode, 0);
    assert.match(result.stdoutTail, /flight-ok/);
    const events = readFlightEvents(session.dir);
    assert.equal(events.filter((event) => event.kind === "command.start").length, 1);
    assert.equal(events.filter((event) => event.kind === "command.end").length, 1);
    assert.equal(verifyFlightEvents(events).valid, true);

    const failed = execInFlight(
      dir,
      [process.execPath, "-e", "process.exit(3)"],
      { quiet: true },
    );
    assert.equal(failed.exitCode, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("startFlight refuses a second active flight", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "first");
    assert.throws(() => startFlight(dir, "second"), /Уже идёт полёт/);
    endFlight(dir);
    const second = startFlight(dir, "second");
    assert.equal(second.meta.name, "second");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readFlightEvents rejects malformed JSONL", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "broken");
    writeFileSync(join(session.dir, "events.jsonl"), "{not json}\n", "utf8");
    assert.throws(() => readFlightEvents(session.dir), /Повреждён журнал/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Flight Recorder reports malformed or invalid metadata as a recovery error", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "metadata validation");
    const metadataPath = join(session.dir, "meta.json");
    writeFileSync(metadataPath, "{broken", "utf8");
    assert.throws(() => activeFlight(dir), /Не удалось прочитать метаданные полёта/);

    writeFileSync(metadataPath, JSON.stringify({ ...session.meta, startedAt: "not-a-date" }), "utf8");
    assert.throws(() => showFlight(dir, session.meta.id), /Некорректная структура метаданных/);

    writeFileSync(metadataPath, JSON.stringify({ ...session.meta, id: ".." }), "utf8");
    assert.throws(() => activeFlight(dir), /Некорректная структура метаданных/);

    for (const invalid of [
      { ...session.meta, name: "   " },
      { ...session.meta, cwd: "" },
      { ...session.meta, baseCommit: "not-a-git-hash" },
    ]) {
      writeFileSync(metadataPath, JSON.stringify(invalid), "utf8");
      assert.throws(() => showFlight(dir, session.meta.id), /Некорректная структура метаданных/);
    }

    writeFileSync(metadataPath, "{}", "utf8");
    truncateSync(metadataPath, 64 * 1024 + 1);
    assert.throws(() => activeFlight(dir), /Не удалось прочитать метаданные полёта/);

    writeFileSync(metadataPath, JSON.stringify(session.meta), "utf8");
    const eventsPath = join(session.dir, "events.jsonl");
    const eventsTarget = join(session.dir, "events-target.jsonl");
    writeFileSync(eventsTarget, readFileSync(eventsPath, "utf8"), "utf8");
    rmSync(eventsPath);
    try {
      symlinkSync(eventsTarget, eventsPath);
      assert.throws(() => readFlightEvents(session.dir), /Не удалось безопасно прочитать журнал/);
    } catch (error) {
      if (!(error instanceof Error) || !["EPERM", "EACCES", "ENOTSUP", "UNKNOWN"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }

    writeFileSync(eventsPath, "", "utf8");
    truncateSync(eventsPath, 64 * 1024 * 1024 + 1);
    assert.throws(() => readFlightEvents(session.dir), /Не удалось безопасно прочитать журнал/);
    writeFileSync(eventsPath, "", "utf8");
    const target = join(session.dir, "meta-target.json");
    writeFileSync(target, JSON.stringify(session.meta), "utf8");
    rmSync(metadataPath);
    try {
      symlinkSync(target, metadataPath);
      assert.throws(() => activeFlight(dir), /Не удалось прочитать метаданные полёта/);
    } catch (error) {
      if (!(error instanceof Error) || !["EPERM", "EACCES", "ENOTSUP", "UNKNOWN"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("proveClaim finds the fail-to-pass transition", () => {
  const dir = makeRepo();
  try {
    const command = [
      process.execPath,
      "-e",
      "process.exit(require('fs').readFileSync('proof.txt','utf8').includes('ok')?0:1)",
    ];
    startFlight(dir, "prove");
    writeFileSync(join(dir, "proof.txt"), "ok\n", "utf8");
    createCheckpoint(dir, "proof-ok");
    endFlight(dir);

    const proven = proveClaim(dir, "proof.txt is ok", command);
    assert.equal(proven.verdict, "proven");
    assert.equal(proven.steps[0]?.ok, false);
    assert.equal(proven.steps.at(-1)?.ok, true);
    assert.ok(proven.transition);
    assert.match(renderFlightProof(proven), /FLIGHT PROVE/);

    const rejected = proveClaim(dir, "always true", [
      process.execPath,
      "-e",
      "process.exit(0)",
    ]);
    assert.equal(rejected.verdict, "rejected");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("replayFlight materializes a checkpoint in a shadow worktree", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "replay");
    writeFileSync(join(dir, "b.txt"), "two\n", "utf8");
    const checkpoint = createCheckpoint(dir, "after-b");
    const result = replayFlight(dir, undefined, "after-b");
    try {
      assert.equal(result.label, "after-b");
      assert.equal(result.commit, checkpoint.commit);
      assert.equal(readFileSync(join(result.path, "b.txt"), "utf8"), "two\n");
      assert.equal(git(["rev-parse", "HEAD"], result.path), checkpoint.commit);
    } finally {
      git(["worktree", "remove", "--force", result.path], dir);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("restoreFlight restores a checkpoint and refuses a dirty tree", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "restore");
    writeFileSync(join(dir, "b.txt"), "two\n", "utf8");
    createCheckpoint(dir, "after-b");
    endFlight(dir);

    writeFileSync(join(dir, "a.txt"), "changed\n", "utf8");
    writeFileSync(join(dir, "c.txt"), "keep\n", "utf8");
    const dry = restoreFlight(dir, "after-b", undefined, false, true);
    assert.equal(dry.dryRun, true);
    assert.ok(dry.files.includes("a.txt"));
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "changed\n");
    assert.throws(() => restoreFlight(dir, "after-b"), /Рабочее дерево содержит изменения/);

    const result = restoreFlight(dir, "after-b", undefined, true);
    assert.equal(result.label, "after-b");
    assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "one\n");
    assert.equal(readFileSync(join(dir, "b.txt"), "utf8"), "two\n");
    assert.equal(readFileSync(join(dir, "c.txt"), "utf8"), "keep\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("auditFlights reports tampered sessions", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "clean");
    endFlight(dir);
    const broken = startFlight(dir, "broken");
    endFlight(dir);

    const events = readFlightEvents(broken.dir);
    const tampered = structuredClone(events);
    const first = tampered[0];
    assert.ok(first);
    first.payload = { ...(first.payload as Record<string, unknown>), injected: true };
    writeFileSync(
      join(broken.dir, "events.jsonl"),
      `${tampered.map((event) => JSON.stringify(event)).join("\n")}\n`,
      "utf8",
    );

    const audit = auditFlights(dir);
    assert.equal(audit.total, 2);
    assert.equal(audit.valid, 1);
    assert.equal(audit.tampered, 1);
    const bad = audit.flights.find((flight) => flight.id === broken.meta.id);
    assert.equal(bad?.valid, false);
    assert.ok((bad?.errors.length ?? 0) > 0);
    assert.match(renderFlightAudit(audit), /FLIGHT AUDIT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("showFlight defaults to the latest flight and exits 2 on an empty journal", () => {
  const dir = makeRepo();
  try {
    assert.throws(
      () => showFlight(dir),
      (error: unknown) => (error as { exitCode?: number }).exitCode === 2,
    );
    const session = startFlight(dir, "default");
    endFlight(dir);
    assert.equal(showFlight(dir).meta.id, session.meta.id);
    assert.throws(
      () => showFlight(dir, "no-such-flight"),
      (error: unknown) => (error as { exitCode?: number }).exitCode === 2,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createCheckpoint rejects a duplicate label", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "dup-labels");
    createCheckpoint(dir, "dup");
    assert.throws(() => createCheckpoint(dir, "dup"), /уже есть/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("diffFlight compares the base commit with a checkpoint", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "diff");
    writeFileSync(join(dir, "b.txt"), "two\n", "utf8");
    createCheckpoint(dir, "after-b");
    const result = diffFlight(dir);
    assert.equal(result.from.label, "base");
    assert.equal(result.to.label, "after-b");
    assert.match(result.stat, /b\.txt/);
    assert.match(result.patch, /\+two/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("diffFlightBundle reads a checkpoint patch from an exported bundle", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "bundle-diff");
    writeFileSync(join(dir, "b.txt"), "two\n", "utf8");
    createCheckpoint(dir, "after-b");
    endFlight(dir);
    const bundlePath = join(dir, "bundle.json");
    writeFileSync(bundlePath, JSON.stringify(exportFlight(dir)), "utf8");

    const result = diffFlightBundle(bundlePath, "after-b");
    assert.equal(result.label, "after-b");
    assert.ok(result.base.length > 0);
    assert.match(result.patch, /b\.txt/);
    assert.throws(() => diffFlightBundle(bundlePath, "missing"), /Чекпоинт не найден/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bisectFlight finds the first failing checkpoint", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "bisect");
    writeFileSync(join(dir, "a.txt"), "good\n", "utf8");
    createCheckpoint(dir, "good");
    writeFileSync(join(dir, "a.txt"), "bad\n", "utf8");
    createCheckpoint(dir, "bad");
    writeFileSync(join(dir, "a.txt"), "bad\n", "utf8");
    createCheckpoint(dir, "worse");
    const script =
      "const fs=require('fs');process.exit(fs.readFileSync('a.txt','utf8').includes('bad')?1:0)";
    const result = bisectFlight(dir, undefined, [process.execPath, "-e", script], 60_000);
    assert.equal(result.steps.length, 2);
    assert.equal(result.firstBad?.label, "bad");
    assert.equal(result.firstBad?.exitCode, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("filterFlightEvents filters by kind and keeps the tail", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "filter");
    addFlightNote(dir, "первая");
    createCheckpoint(dir, "cp-filter");
    addFlightNote(dir, "вторая");
    const show = showFlight(dir);
    const notes = filterFlightEvents(show.events, "note");
    assert.equal(notes.length, 2);
    assert.ok(notes.every((event) => event.kind === "note"));
    assert.equal(filterFlightEvents(show.events, undefined, 2).length, 2);
    assert.equal(filterFlightEvents(show.events, "note", 1)[0]?.payload.text, "вторая");
    assert.throws(() => filterFlightEvents(show.events, "bogus"), /Неизвестный тип события/);
    assert.throws(() => filterFlightEvents(show.events, undefined, 0), /Некорректный --last/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("grepFlights finds notes and command output across sessions", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "grep-one");
    addFlightNote(dir, "почему выбран этот фикс");
    execInFlight(dir, [process.execPath, "-e", "console.log('needle-output')"], { quiet: true });
    createCheckpoint(dir, "needle-cp");
    endFlight(dir);

    startFlight(dir, "grep-two");
    addFlightNote(dir, "another note");
    endFlight(dir);

    const notes = grepFlights(dir, "почему");
    assert.equal(notes.total, 1);
    assert.equal(notes.matches[0]?.kind, "note");
    assert.equal(notes.matches[0]?.name, "grep-one");

    const output = grepFlights(dir, "needle-output");
    assert.ok(output.total >= 1);

    const checkpoint = grepFlights(dir, "needle-cp");
    assert.equal(checkpoint.total, 1);
    assert.equal(checkpoint.matches[0]?.kind, "file.checkpoint");

    const limited = grepFlights(dir, "e", undefined, 1);
    assert.equal(limited.matches.length, 1);
    assert.ok(limited.total > 1);

    const onlyNotes = grepFlights(dir, "о", undefined, 50, "note");
    assert.ok(onlyNotes.total >= 1);
    assert.ok(onlyNotes.matches.every((match) => match.kind === "note"));
    assert.throws(() => grepFlights(dir, "e", undefined, 50, "bogus"), /Неизвестный тип события/);

    assert.throws(() => grepFlights(dir, "   "), /Пустой поисковый запрос/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("grepFlightBundle searches an exported bundle", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "grep-bundle");
    addFlightNote(dir, "bundle needle note");
    endFlight(dir);
    const bundlePath = join(dir, "grep-bundle.json");
    writeFileSync(bundlePath, JSON.stringify(exportFlight(dir, session.meta.id), null, 2), "utf8");

    const result = grepFlightBundle(bundlePath, "needle");
    assert.equal(result.total, 1);
    assert.equal(result.matches[0]?.kind, "note");
    assert.equal(result.matches[0]?.name, "grep-bundle");

    const byKind = grepFlightBundle(bundlePath, "needle", 50, "command.end");
    assert.equal(byKind.total, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("renderFlightSummary lists checkpoints and commands", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "summary");
    execInFlight(dir, [process.execPath, "-e", "process.exit(0)"], { quiet: true });
    addFlightNote(dir, "почему так");
    createCheckpoint(dir, "cp-one");
    endFlight(dir);
    const markdown = renderFlightSummary(showFlight(dir, session.meta.id));
    assert.match(markdown, /^# Полёт: summary/);
    assert.match(markdown, /\| cp-one \|/);
    assert.match(markdown, /## Команды/);
    assert.match(markdown, /## Заметки/);
    assert.match(markdown, /- почему так/);
    assert.match(markdown, /Цепочка: целая/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("renderFlightCompareHtml escapes names and shows differences", () => {
  const side = (id: string, name: string) => ({
    id,
    name,
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:00:01.000Z",
    durationMs: 1000,
    events: 2,
    notes: 1,
    commands: 1,
    checkpoints: 1,
    failedCommands: 0,
    valid: true,
    baseCommit: "abc",
  });
  const html = renderFlightCompareHtml({
    a: side("a", "<script>alert(1)</script>"),
    b: side("b", "B"),
    common: [["npm", "test"]],
    onlyA: [["node", "-e", "x"]],
    onlyB: [],
    exitCodeDifferences: [{ command: ["npm", "test"], a: 0, b: 1 }],
    sameFinalTree: false,
  });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /Exit code differences/);
  assert.match(html, /Notes/);
  assert.match(html, /different tree/);
});

test("compareFlights reports command differences and final tree equality", () => {
  const dir = makeRepo();
  try {
    const command = [
      process.execPath,
      "-e",
      "process.exit(require('fs').readFileSync('a.txt','utf8').includes('bad')?1:0)",
    ];
    const first = startFlight(dir, "first");
    execInFlight(dir, command, { quiet: true });
    addFlightNote(dir, "first note");
    createCheckpoint(dir, "first-green");
    endFlight(dir);

    writeFileSync(join(dir, "a.txt"), "bad\n", "utf8");
    const second = startFlight(dir, "second");
    execInFlight(dir, command, { quiet: true });
    createCheckpoint(dir, "second-red");
    endFlight(dir);

    const result = compareFlights(dir, first.meta.id, second.meta.id);
    assert.equal(result.a.commands, 1);
    assert.equal(result.b.commands, 1);
    assert.equal(result.a.notes, 1);
    assert.equal(result.b.notes, 0);
    assert.equal(result.a.checkpoints, 1);
    assert.equal(result.b.checkpoints, 1);
    assert.equal(result.a.failedCommands, 0);
    assert.equal(result.b.failedCommands, 1);
    assert.equal(result.common.length, 1);
    assert.deepEqual(result.onlyA, []);
    assert.deepEqual(result.onlyB, []);
    assert.equal(result.exitCodeDifferences.length, 1);
    assert.equal(result.exitCodeDifferences[0]?.a, 0);
    assert.equal(result.exitCodeDifferences[0]?.b, 1);
    assert.equal(result.sameFinalTree, false);
    assert.equal(result.a.valid, true);
    assert.equal(result.b.valid, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pruneFlights removes old ended sessions and keeps the active flight", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "first");
    endFlight(dir);
    startFlight(dir, "second");
    endFlight(dir);
    const active = startFlight(dir, "active");

    const dry = pruneFlights(dir, { keep: 0, dryRun: true });
    assert.equal(dry.removed.length, 2);
    assert.equal(dry.kept, 1);
    assert.equal(dry.active, active.meta.id);
    assert.equal(dry.dryRun, true);
    assert.equal(listFlights(dir).length, 3);

    const real = pruneFlights(dir, { keep: 0 });
    assert.equal(real.removed.length, 2);
    assert.equal(listFlights(dir).length, 1);
    assert.equal(activeFlight(dir)?.meta.id, active.meta.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("deleteFlight removes an ended flight and refuses the active one", () => {
  const dir = makeRepo();
  try {
    const first = startFlight(dir, "delete-me");
    createCheckpoint(dir, "delete-cp");
    endFlight(dir);
    const active = startFlight(dir, "keep-me");

    assert.throws(() => deleteFlight(dir, active.meta.id), /Нельзя удалить активный полёт/);

    const preview = deleteFlight(dir, first.meta.id, true);
    assert.equal(preview.dryRun, true);
    assert.equal(preview.removed, false);
    assert.equal(preview.checkpoints, 1);
    assert.match(renderFlightDelete(preview), /\[FLIGHT DELETE\]/);
    assert.equal(listFlights(dir).length, 2);

    const removed = deleteFlight(dir, first.meta.id);
    assert.equal(removed.removed, true);
    assert.equal(removed.id, first.meta.id);
    assert.equal(listFlights(dir).length, 1);
    assert.equal(activeFlight(dir)?.meta.id, active.meta.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("addFlightNote appends a hash-chained note", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "notes");
    const result = addFlightNote(dir, "почему так");
    assert.equal(result.note, "почему так");
    assert.equal(result.seq, 2);
    const show = showFlight(dir, result.id);
    assert.equal(show.verification.valid, true);
    const note = show.events.find((event) => event.kind === "note");
    assert.equal(note?.payload.text, "почему так");
    assert.throws(() => addFlightNote(dir, "   "), /Пустая заметка/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generateFlightKey returns unique 64-character hex keys", () => {
  const first = generateFlightKey();
  const second = generateFlightKey();
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.match(second, /^[0-9a-f]{64}$/);
  assert.notEqual(first, second);
});

test("renderFlightStatsHtml escapes command names", () => {
  const stats: FlightStats = {
    total: 2,
    active: 0,
    ended: 2,
    events: 10,
    commands: 2,
    notes: 3,
    checkpoints: 2,
    failedCommands: 1,
    durationMs: 1000,
    averageDurationMs: 500,
    last: {
      id: "20260101000000-abcdef",
      name: "<b>last</b>",
      startedAt: "2026-01-01T00:00:00.000Z",
      ended: true,
    },
    topCommands: [{ command: "<script>alert(1)</script>", runs: 2, failures: 1 }],
  };
  const html = renderFlightStatsHtml(stats);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /Top commands/);
  assert.match(html, /Failed commands/);
  assert.match(html, /Last flight/);
  assert.match(html, /&lt;b&gt;last&lt;\/b&gt;/);
});

test("flightStats aggregates sessions and commands", () => {
  const dir = makeRepo();
  try {
    const command = [
      process.execPath,
      "-e",
      "process.exit(require('fs').readFileSync('a.txt','utf8').includes('bad')?1:0)",
    ];
    startFlight(dir, "first");
    execInFlight(dir, command, { quiet: true });
    addFlightNote(dir, "first note");
    createCheckpoint(dir, "first-cp");
    endFlight(dir);

    writeFileSync(join(dir, "a.txt"), "bad\n", "utf8");
    startFlight(dir, "second");
    execInFlight(dir, command, { quiet: true });
    createCheckpoint(dir, "second-cp");
    endFlight(dir);

    const stats = flightStats(dir);
    assert.equal(stats.total, 2);
    assert.equal(stats.ended, 2);
    assert.equal(stats.active, 0);
    assert.equal(stats.events, 11);
    assert.equal(stats.commands, 2);
    assert.equal(stats.notes, 1);
    assert.equal(stats.checkpoints, 2);
    assert.equal(stats.failedCommands, 1);
    assert.equal(stats.topCommands.length, 1);
    assert.equal(stats.topCommands[0]?.runs, 2);
    assert.equal(stats.topCommands[0]?.failures, 1);
    assert.equal(stats.last?.name, "second");
    assert.equal(stats.last?.ended, true);
    assert.ok(stats.durationMs >= 0);
    assert.ok(stats.averageDurationMs >= 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("renderFlightHtml escapes content and includes checkpoints", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "<script>alert(1)</script>");
    execInFlight(dir, [process.execPath, "-e", "console.log('<img src=x>')"], { quiet: true });
    writeFileSync(join(dir, "b.txt"), "<b>patch</b>\n", "utf8");
    createCheckpoint(dir, "<b>after</b>");
    endFlight(dir);

    const bundle = exportFlight(dir, session.meta.id);
    const html = renderFlightHtml(bundle);
    assert.match(html, /^<!doctype html>/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.match(html, /&lt;b&gt;after&lt;\/b&gt;/);
    assert.match(html, /&lt;img src=x&gt;/);
    assert.match(html, /chain valid/);
    assert.match(html, /Timeline/);

    const tampered = {
      ...bundle,
      events: bundle.events.map((event, index) =>
        index === 0
          ? {
              ...event,
              payload: { ...(event.payload as Record<string, unknown>), name: "tampered" },
            }
          : event,
      ),
    };
    const tamperedHtml = renderFlightHtml(tampered);
    assert.match(tamperedHtml, /chain tampered/);
    assert.match(tamperedHtml, /Chain errors/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exportFlight defaults to the most recent flight after end", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "ended");
    createCheckpoint(dir, "ended-cp");
    endFlight(dir);
    assert.equal(activeFlight(dir), undefined);

    const result = exportFlight(dir);
    assert.equal(result.meta.id, session.meta.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("compareFlightShows compares two loaded bundles", () => {
  const dir = makeRepo();
  try {
    const first = startFlight(dir, "bundle-a");
    execInFlight(dir, [process.execPath, "-e", "process.exit(0)"], { quiet: true });
    createCheckpoint(dir, "a-cp");
    endFlight(dir);

    const second = startFlight(dir, "bundle-b");
    execInFlight(dir, [process.execPath, "-e", "process.exit(0)"], { quiet: true });
    createCheckpoint(dir, "b-cp");
    endFlight(dir);

    const aPath = join(dir, "a.json");
    const bPath = join(dir, "b.json");
    writeFileSync(aPath, JSON.stringify(exportFlight(dir, first.meta.id)), "utf8");
    writeFileSync(bPath, JSON.stringify(exportFlight(dir, second.meta.id)), "utf8");

    const result = compareFlightShows(
      flightShowFromBundle(loadFlightBundle(aPath)),
      flightShowFromBundle(loadFlightBundle(bPath)),
    );
    assert.equal(result.a.name, "bundle-a");
    assert.equal(result.b.name, "bundle-b");
    assert.equal(result.a.valid, true);
    assert.equal(result.b.valid, true);
    assert.equal(result.common.length, 1);
    assert.equal(typeof result.sameFinalTree, "boolean");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadFlightBundle reads an exported bundle", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "portable");
    createCheckpoint(dir, "portable-cp");
    endFlight(dir);
    const bundle = exportFlight(dir, session.meta.id);
    const bundlePath = join(dir, "portable.json");
    writeFileSync(bundlePath, JSON.stringify(bundle, null, 2), "utf8");

    const loaded = loadFlightBundle(bundlePath);
    assert.equal(loaded.meta.id, session.meta.id);
    assert.equal(loaded.digest, bundle.digest);
    assert.equal(loaded.events.length, bundle.events.length);
    assert.equal(loaded.checkpoints.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadFlightBundle rejects unsupported, malformed and oversized bundles", () => {
  const dir = makeRepo();
  const path = join(dir, "invalid-bundle.json");
  try {
    const session = startFlight(dir, "bundle-validation");
    execInFlight(dir, [process.execPath, "-e", "process.exit(0)"], { quiet: true });
    createCheckpoint(dir, "bundle-cp");
    endFlight(dir);
    const bundle = exportFlight(dir, session.meta.id);

    writeFileSync(path, JSON.stringify({ ...bundle, format: "oc-pilot-flight-export/v2" }), "utf8");
    assert.throws(() => loadFlightBundle(path), /Flight bundle повреждён/);

    writeFileSync(path, JSON.stringify({ ...bundle, events: [{ ...bundle.events[0], payload: null }] }), "utf8");
    assert.throws(() => loadFlightBundle(path), /Flight bundle повреждён/);

    writeFileSync(path, JSON.stringify({
      ...bundle,
      events: bundle.events.map((event) => event.kind === "command.end"
        ? { ...event, payload: { ...event.payload, command: "node" } }
        : event),
    }), "utf8");
    assert.throws(() => loadFlightBundle(path), /Flight bundle повреждён/);

    writeFileSync(path, JSON.stringify({ ...bundle, checkpoints: [{ ...bundle.checkpoints[0], commit: "bad" }] }), "utf8");
    assert.throws(() => loadFlightBundle(path), /Flight bundle повреждён/);

    writeFileSync(path, JSON.stringify({
      ...bundle,
      checkpoints: [{ ...bundle.checkpoints[0], commit: "a".repeat(40) }],
    }), "utf8");
    assert.throws(() => loadFlightBundle(path), /Flight bundle повреждён/);

    writeFileSync(path, JSON.stringify({ ...bundle, verification: { ...bundle.verification, valid: false } }), "utf8");
    assert.throws(() => loadFlightBundle(path), /Flight bundle повреждён/);

    writeFileSync(path, JSON.stringify({ ...bundle, signature: { type: "unknown", value: "bad" } }), "utf8");
    assert.equal(verifyFlightBundle(path).signature, "invalid");
    assert.equal(verifyFlightBundle(path).valid, false);

    writeFileSync(path, "{}", "utf8");
    truncateSync(path, 64 * 1024 * 1024 + 1);
    assert.throws(() => loadFlightBundle(path), /byte limit/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("flightShowFromBundle recomputes the chain for a loaded bundle", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "bundle-show");
    createCheckpoint(dir, "bundle-cp");
    endFlight(dir);
    const bundle = exportFlight(dir, session.meta.id);

    const show = flightShowFromBundle(bundle);
    assert.equal(show.meta.id, session.meta.id);
    assert.equal(show.events.length, bundle.events.length);
    assert.equal(show.verification.valid, true);

    const tampered = {
      ...bundle,
      events: bundle.events.map((event, index) =>
        index === 0
          ? { ...event, payload: { ...(event.payload as Record<string, unknown>), name: "tampered" } }
          : event,
      ),
    };
    assert.equal(flightShowFromBundle(tampered).verification.valid, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("signFlightBundle re-signs a valid bundle and refuses a tampered one", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "resign");
    createCheckpoint(dir, "resign-cp");
    endFlight(dir);

    const keyOne = join(dir, "one.key");
    const keyTwo = join(dir, "two.key");
    writeFileSync(keyOne, "first-secret", "utf8");
    writeFileSync(keyTwo, "second-secret", "utf8");

    const signed = exportFlight(dir, session.meta.id, keyOne);
    const resigned = signFlightBundle(signed, keyTwo);
    const path = join(dir, "resigned.json");
    writeFileSync(path, JSON.stringify(resigned, null, 2), "utf8");
    const verified = verifyFlightBundle(path, keyTwo);
    assert.equal(verified.signature, "valid");
    assert.equal(verified.valid, true);

    const tampered = { ...signed, exportedAt: "2000-01-01T00:00:00.000Z" };
    assert.throws(() => signFlightBundle(tampered, keyTwo), /digest не совпадает/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exportFlight signs a bundle and verifyFlightBundle checks it", () => {
  const dir = makeRepo();
  try {
    const session = startFlight(dir, "signed");
    createCheckpoint(dir, "signed-cp");
    endFlight(dir);

    const keyPath = join(dir, "flight.key");
    writeFileSync(keyPath, "flight-secret", "utf8");
    const bundle = exportFlight(dir, session.meta.id, keyPath);
    assert.equal(bundle.signature?.type, "hmac-sha256");
    const bundlePath = join(dir, "bundle.json");
    writeFileSync(bundlePath, JSON.stringify(bundle, null, 2), "utf8");

    const verified = verifyFlightBundle(bundlePath, keyPath);
    assert.equal(verified.digestOk, true);
    assert.equal(verified.chainOk, true);
    assert.equal(verified.signature, "valid");
    assert.equal(verified.valid, true);
    assert.deepEqual(verified.errors, []);

    const noKey = verifyFlightBundle(bundlePath);
    assert.equal(noKey.signature, "unchecked");
    assert.equal(noKey.valid, false);

    const wrongKeyPath = join(dir, "wrong.key");
    writeFileSync(wrongKeyPath, "wrong-secret", "utf8");
    const wrongKey = verifyFlightBundle(bundlePath, wrongKeyPath);
    assert.equal(wrongKey.signature, "invalid");
    assert.equal(wrongKey.valid, false);

    const tampered = { ...bundle, exportedAt: "2000-01-01T00:00:00.000Z" };
    const tamperedPath = join(dir, "tampered.json");
    writeFileSync(tamperedPath, JSON.stringify(tampered, null, 2), "utf8");
    const tamperedResult = verifyFlightBundle(tamperedPath, keyPath);
    assert.equal(tamperedResult.digestOk, false);
    assert.equal(tamperedResult.valid, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exportFlight redacts secrets and includes a digest", () => {
  const dir = makeRepo();
  try {
    startFlight(dir, "export");
    writeFileSync(join(dir, "secret.txt"), "token=abcdefgh12345\n", "utf8");
    createCheckpoint(dir, "with-secret");
    const result = exportFlight(dir);
    assert.equal(result.format, "oc-pilot-flight-export/v1");
    assert.equal(result.meta.id, activeFlight(dir)?.meta.id);
    assert.equal(result.checkpoints.length, 1);
    assert.match(result.digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(JSON.stringify(result).includes("abcdefgh12345"), false);
    assert.match(JSON.stringify(result), /\[REDACTED\]/);
    assert.equal(result.verification.valid, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
