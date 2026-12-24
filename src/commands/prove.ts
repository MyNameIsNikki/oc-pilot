import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, lstatSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { runShellCommand } from "../core/command.js";
import type { DepSeverity } from "../core/deps-health.js";
import { describeDiffSource, loadDiff } from "../core/diff-source.js";
import { PilotError } from "../core/errors.js";
import { activeFlight, addFlightNote, createCheckpoint, startFlight } from "../core/flight.js";
import { checkInvariants } from "../core/invariants.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString, type ArgsValues } from "../core/parse.js";
import { buildPreflightReport, renderPreflight, type PreflightCheckId, type PreflightReport } from "../core/preflight.js";
import { collectPreflightInput } from "../core/preflight-run.js";
import { parsePolicyPreset, policyPresetHelp } from "../core/policy-preset.js";
import { preflightSarif } from "../core/preflight-sarif.js";
import { detectTestCommand } from "../core/project.js";
import {
  RECEIPT_VERSION,
  buildReceipt,
  gitSnapshot,
  receiptEvidence,
  receiptPath,
  readReceiptPublicKey,
  saveReceipt,
  signReceipt,
  type Receipt,
  type ReceiptBody,
  type ReceiptTestRun,
} from "../core/receipt.js";
import { writeOutput } from "../core/io.js";
import { VERSION } from "../version.js";

const PROOF_VERSION = 2;

const OPTIONS: OptionSpec = withCommon({
  preset: { type: "string" },
  diff: { type: "string" },
  stdin: { type: "boolean" },
  staged: { type: "boolean" },
  unstaged: { type: "boolean" },
  base: { type: "string" },
  "include-untracked": { type: "boolean" },
  since: { type: "string" },
  "max-delta": { type: "string" },
  "fail-on-issue": { type: "string" },
  "no-secret-scan": { type: "boolean" },
  "no-sast": { type: "boolean" },
  "no-authz": { type: "boolean" },
  "no-deps": { type: "boolean" },
  "no-tests": { type: "boolean" },
  "include-tests": { type: "boolean" },
  "no-slop": { type: "boolean" },
  "no-honeypot": { type: "boolean" },
  "no-injection": { type: "boolean" },
  "injection-include": { type: "string", multiple: true },
  "injection-exclude": { type: "string", multiple: true },
  "injection-whole-repo": { type: "boolean" },
  invariants: { type: "boolean" },
  "fail-on-invariants": { type: "boolean" },
  command: { type: "string" },
  "no-run": { type: "boolean" },
  sign: { type: "boolean" },
  key: { type: "string" },
  "receipt-out": { type: "string" },
  "flight-name": { type: "string" },
  "start-flight": { type: "boolean" },
  "no-flight": { type: "boolean" },
  "require-complete": { type: "boolean" },
});

const HELP = `Использование:
  oc-pilot prove [пути] [опции]

Одна команда — одно доказательство изменения. Запускает офлайн-preflight,
прогон тестов (если команда найдена или задана), собирает квитанцию
и записывает артефакт .git/oc-pilot/proof.json с вердиктом pass, fail или incomplete.
Вердикт incomplete означает, что часть проверок пропущена или тесты не запускались;
флаг --require-complete делает такой вердикт блокирующим (код 3).
Если в репозитории активен полёт (oc-pilot flight start), дополнительно
пишет заметку и чекпоинт в журнал полёта.

Опции:
      --preset <name>       пресет политики preflight (флаги ниже переопределяют его):
${policyPresetHelp()}
      --base <ref>          сравнить с ref (git diff ref...HEAD)
      --staged              проверить staged-изменения
      --unstaged            проверить unstaged-изменения
      --include-untracked   включить неотслеживаемые файлы
      --diff <file>         готовый unified diff вместо git-состояния
      --since <ref>         база для дельты slop (по умолчанию HEAD)
      --max-delta <n>       допустимый рост Slop Index (по умолчанию 10)
      --fail-on-issue <lvl> порог SAST, authz и зависимостей: high, medium или low (по умолчанию high)
      --no-secret-scan      не проверять секреты
      --no-sast             не запускать SAST
      --no-authz            не проверять авторизацию маршрутов
      --no-deps             не проверять зависимости
      --no-tests            не искать ослабление тестов
      --include-tests       сканировать тестовые файлы в SAST/authz
      --no-slop             не считать дельту Slop Index
      --no-honeypot         не проверять приманки honeypot
      --no-injection        не проверять prompt-injection
      --invariants          дополнительно проверить .oc-pilot/invariants.md моделью
      --fail-on-invariants  считать нарушение инвариантов блокирующим
      --command <cmd>       команда тестов (по умолчанию testCommand или автоопределение)
      --no-run              не запускать тесты
      --sign                подписать квитанцию Ed25519-ключом
      --key <file>          приватный ключ для --sign (или OC_PILOT_RECEIPT_KEY)
      --receipt-out <file>  куда сохранить квитанцию (по умолчанию .git/oc-pilot/receipt.json)
  -o, --output <file>       куда записать артефакт (по умолчанию .git/oc-pilot/proof.json)
      --format sarif        вместо текста вывести preflight-находки в SARIF 2.1.0
      --start-flight        начать полёт, если его нет
      --flight-name <имя>   имя полёта для --start-flight (по умолчанию prove)
      --no-flight           не писать заметку и чекпоинт в журнал полёта
      --require-complete    вернуть код 3, если доказательство incomplete
${COMMON_HELP}

Коды возврата:
  0  доказательство pass или incomplete (без --require-complete)
  1  доказательство fail
  2  ошибка аргументов или сохранения
  3  доказательство incomplete при --require-complete

Примеры:
  oc-pilot prove --staged
  oc-pilot prove --base main --command "npm test"
  oc-pilot prove --staged --sign --key receipt.key --json
  oc-pilot prove --staged --start-flight`;

export interface ProofArtifact {
  version: number;
  tool: "oc-pilot";
  toolVersion: string;
  createdAt: string;
  decision: "pass" | "fail" | "incomplete";
  /** Completeness of the recorded evidence (same rules as receipt evidence). */
  evidenceStatus: "complete" | "incomplete" | "failed";
  evidenceReasons: string[];
  commit: string | null;
  branch: string | null;
  dirty: boolean;
  diff: PreflightReport["diff"];
  preflight: PreflightReport;
  invariants?: unknown;
  tests: ReceiptTestRun | null;
  receipt: { path: string; hash: string; signature: string | null };
  flight: { id: string; checkpoint: string; commit: string } | null;
}

function parseGate(raw: string | undefined): DepSeverity {
  if (raw === undefined || raw.trim() === "") return "high";
  const value = raw.trim().toLowerCase();
  if (value === "high" || value === "medium" || value === "low") return value;
  throw new PilotError(`Некорректный порог --fail-on-issue: ${raw}`, {
    hint: "Допустимые значения: high, medium, low.",
    exitCode: 2,
  });
}

function optionalNumber(values: ArgsValues, key: string): number | undefined {
  const raw = asString(values, key);
  if (raw === undefined || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new PilotError(`Некорректное значение --${key}: ${raw}`, {
      hint: "Ожидается число.",
      exitCode: 2,
    });
  }
  return parsed;
}

function parsePathList(values: ArgsValues, option: "injection-include" | "injection-exclude"): string[] | undefined {
  const raw = values[option];
  if (raw === undefined) return undefined;
  const valuesList = Array.isArray(raw) ? raw : [raw];
  const paths = valuesList.flatMap((value) => {
    if (typeof value !== "string") throw new PilotError(`Опция --${option} ожидает значение`, { exitCode: 2 });
    return value.split(",").map((path) => path.trim()).filter(Boolean);
  });
  if (paths.length === 0) {
    throw new PilotError(`Некорректное значение --${option}`, { hint: "Укажите путь или glob.", exitCode: 2 });
  }
  return [...new Set(paths)];
}

function writeArtifact(path: string, payload: ProofArtifact): string {
  const resolved = isAbsolute(path) ? path : resolve(path);
  mkdirSync(dirname(resolved), { recursive: true });
  const temporary = `${resolved}.${randomUUID()}.tmp`;
  try {
    const existing = lstatSync(resolved, { throwIfNoEntry: false });
    if (existing?.isSymbolicLink()) throw new Error("Proof destination must not be a symbolic link");
    writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    renameSync(temporary, resolved);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* best effort cleanup */ }
    throw new PilotError("Не удалось сохранить артефакт доказательства", {
      hint: error instanceof Error ? error.message : "Проверьте путь и права на запись.",
      exitCode: 2,
    });
  }
  return resolved;
}

function renderProof(proof: ProofArtifact, artifactPath: string, receiptSaved: string): string {
  const lines = [
    renderPreflight(proof.preflight).trimEnd(),
    "",
    `Доказательство: ${proof.decision}`,
    `  коммит: ${proof.commit ?? "нет"}${proof.dirty ? " (грязное дерево)" : ""}`,
    `  тесты: ${proof.tests === null ? "не запускались" : `${proof.tests.passed ? "pass" : "fail"} — ${proof.tests.command}`}`,
    `  квитанция: ${receiptSaved} (${proof.receipt.hash.slice(0, 12)}${proof.receipt.signature ? ", подписана" : ""})`,
    `  полёт: ${proof.flight ? `${proof.flight.id}, чекпоинт ${proof.flight.checkpoint}` : "не записан"}`,
    ...(proof.decision !== "pass" && proof.evidenceReasons.length > 0 ? [`  причины: ${proof.evidenceReasons.join(", ")}`] : []),
    `  артефакт: ${artifactPath}`,
  ];
  return `${lines.join("\n")}\n`;
}

export async function runProve(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const presetRaw = asString(values, "preset");
  const preset = presetRaw === undefined ? undefined : parsePolicyPreset(presetRaw);
  const disabled = new Set<PreflightCheckId>(preset?.disabled ?? []);
  if (asBoolean(values, "no-secret-scan")) disabled.add("secrets");
  if (asBoolean(values, "no-sast")) disabled.add("sast");
  if (asBoolean(values, "no-authz")) disabled.add("authz");
  if (asBoolean(values, "no-deps")) disabled.add("deps");
  if (asBoolean(values, "no-tests")) disabled.add("tests");
  if (asBoolean(values, "no-slop")) disabled.add("slop");
  if (asBoolean(values, "no-honeypot")) disabled.add("honeypot");
  if (asBoolean(values, "no-injection")) disabled.add("injection");

  const data = await loadDiff(values, ctx, positionals, { optionalGit: true });
  const gate = parseGate(asString(values, "fail-on-issue") ?? preset?.gate);
  const input = collectPreflightInput(ctx.cwd, data, {
    disabled: [...disabled],
    depsGate: gate,
    sastGate: gate,
    authzGate: gate === "high" ? "high" : "medium",
    maxSlopDelta: optionalNumber(values, "max-delta") ?? preset?.maxSlopDelta,
    since: asString(values, "since"),
    includeTests: asBoolean(values, "include-tests") || (preset?.includeTests ?? false),
    injectionWholeRepo: asBoolean(values, "injection-whole-repo") || ctx.config.preflightInjectionWholeRepo,
    injectionInclude: [
      ...(ctx.config.preflightInjectionInclude ?? []),
      ...(parsePathList(values, "injection-include") ?? []),
    ],
    injectionExclude: [
      ...(ctx.config.preflightInjectionExclude ?? []),
      ...(parsePathList(values, "injection-exclude") ?? []),
    ],
  });
  const report = buildPreflightReport(input);

  const invariants = asBoolean(values, "invariants")
    ? await checkInvariants(
        ctx.cwd,
        ctx,
        {
          diff: data.diff,
          payloadDiff: data.payloadDiff,
          changedFiles: data.changedFiles,
          findings: data.findings,
          source: describeDiffSource(data.source),
        },
        { strict: asBoolean(values, "fail-on-invariants") },
      )
    : undefined;

  let tests: ReceiptTestRun | null = null;
  if (!asBoolean(values, "no-run")) {
    const testCommand =
      asString(values, "command") ?? ctx.config.testCommand ?? detectTestCommand(ctx.cwd)?.command;
    if (!testCommand) {
      log.warn("Команда тестов не найдена — доказательство будет без прогона тестов.");
    } else {
      log.detail(`Запуск тестов: ${testCommand}`);
      const result = await runShellCommand(testCommand, ctx.cwd, {
        timeoutMs: ctx.config.timeoutSeconds * 1000,
        verbose: ctx.flags.verbose,
        maxBufferChars: Math.max(200_000, ctx.config.maxOutputChars * 5),
      });
      tests = {
        command: testCommand,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        passed: result.exitCode === 0,
        outputTail: result.output.slice(-2_000),
      };
    }
  }

  const snapshot = gitSnapshot(ctx.cwd);
  const body: ReceiptBody = {
    version: RECEIPT_VERSION,
    tool: "oc-pilot",
    toolVersion: VERSION,
    createdAt: new Date().toISOString(),
    commit: snapshot.commit,
    branch: snapshot.branch,
    dirty: snapshot.dirty,
    worktreeHash: snapshot.worktreeHash,
    diff: data.stats,
    files: data.changedFiles,
    tests,
    preflight: report,
  };

  const sign = asBoolean(values, "sign");
  const signKey = asString(values, "key") ?? process.env.OC_PILOT_RECEIPT_KEY;
  let receipt: Receipt;
  if (sign) {
    if (!signKey) {
      throw new PilotError("Для --sign нужен приватный ключ", {
        hint: "Укажите --key <file> или переменную OC_PILOT_RECEIPT_KEY. Создайте пару: oc-pilot receipt --keygen <file>.",
        exitCode: 2,
      });
    }
    let privateKey: string;
    try {
      privateKey = readFileSync(resolve(ctx.cwd, signKey), "utf8");
    } catch {
      throw new PilotError(`Не удалось прочитать приватный ключ: ${signKey}`, {
        hint: "Укажите путь к Ed25519-ключу в PEM (PKCS#8).",
        exitCode: 2,
      });
    }
    receipt = signReceipt(body, privateKey);
  } else {
    receipt = buildReceipt(body);
  }

  const receiptTarget = asString(values, "receipt-out") ?? receiptPath(ctx.cwd) ?? join(ctx.cwd, ".oc-pilot", "receipt.json");
  const receiptSaved = saveReceipt(ctx.cwd, receipt, receiptTarget);

  const evidence = receiptEvidence(receipt);
  const failed = tests?.passed === false || report.status === "fail" || invariants?.exitCode === 3;
  const decision: ProofArtifact["decision"] = failed ? "fail" : evidence.status === "complete" ? "pass" : "incomplete";

  let flight: ProofArtifact["flight"] = null;
  if (!asBoolean(values, "no-flight")) {
    try {
      const started = asBoolean(values, "start-flight") && !activeFlight(ctx.cwd);
      if (started) startFlight(ctx.cwd, asString(values, "flight-name") ?? "prove");
      const session = activeFlight(ctx.cwd);
      if (session) {
        addFlightNote(
          ctx.cwd,
          `prove: ${decision}; preflight=${report.status}; tests=${tests === null ? "not-run" : tests.passed ? "pass" : "fail"}`,
        );
        const checkpoint = createCheckpoint(ctx.cwd, `prove-${decision}-${Date.now().toString(36)}`);
        flight = { id: session.meta.id, checkpoint: checkpoint.label, commit: checkpoint.commit };
      }
    } catch (error) {
      log.warn(`Журнал полёта не обновлён: ${error instanceof Error ? error.message : String(error)}`);
      flight = null;
    }
  }

  const proof: ProofArtifact = {
    version: PROOF_VERSION,
    tool: "oc-pilot",
    toolVersion: VERSION,
    createdAt: new Date().toISOString(),
    decision,
    evidenceStatus: evidence.status,
    evidenceReasons: evidence.reasons,
    commit: snapshot.commit,
    branch: snapshot.branch,
    dirty: snapshot.dirty,
    diff: report.diff,
    preflight: report,
    ...(invariants ? { invariants } : {}),
    tests,
    receipt: { path: receiptSaved, hash: receipt.hash, signature: receipt.signature ?? null },
    flight,
  };

  const gitReceipt = receiptPath(ctx.cwd);
  const artifactPath = ctx.flags.output ?? (gitReceipt ? join(dirname(gitReceipt), "proof.json") : join(ctx.cwd, ".oc-pilot", "proof.json"));
  const saved = writeArtifact(artifactPath, proof);

  const text = ctx.flags.format === "sarif"
    ? preflightSarif(input, report)
    : ctx.flags.json
      ? `${JSON.stringify(proof, null, 2)}\n`
      : renderProof(proof, saved, receiptSaved);
  writeOutput(text);
  if (!ctx.flags.json && ctx.flags.format !== "sarif") log.success(`Доказательство записано: ${saved}`);
  if (readReceiptPublicKey(ctx.cwd) && !proof.receipt.signature) {
    log.detail("Публичный ключ квитанции найден: подпишите доказательство через --sign --key <file>.");
  }

  if (decision === "fail") return 1;
  if (decision === "incomplete" && asBoolean(values, "require-complete")) return 3;
  return 0;
}
