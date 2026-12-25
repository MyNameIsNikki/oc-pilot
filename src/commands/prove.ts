import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { writeJsonAtomically } from "../core/atomic-json.js";
import { PilotError } from "../core/errors.js";
import { activeFlight, addFlightNote, createCheckpoint, startFlight } from "../core/flight.js";
import { getCliLocale, t } from "../core/i18n.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, commonHelp, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString, type ArgsValues } from "../core/parse.js";
import { renderPreflight, type PreflightReport } from "../core/preflight.js";
import { preflightSarif } from "../core/preflight-sarif.js";
import { verifyProofArtifact, renderProofVerification } from "../core/proof-verify.js";
import {
  receiptEvidence,
  receiptPath,
  readReceiptPublicKey,
  saveReceipt,
  type ReceiptTestRun,
} from "../core/receipt.js";
import { SCHEMA_VERSION } from "../core/schema.js";
import { VERSION } from "../version.js";
import { buildEvidenceReceipt, runEvidenceTests } from "./evidence.js";
import { PREFLIGHT_HELP, PREFLIGHT_OPTION_SPEC, preflightHelp, runOfflinePreflight } from "./preflight-common.js";

const PROOF_VERSION = 2;

const OPTIONS: OptionSpec = withCommon({
  ...PREFLIGHT_OPTION_SPEC,
  command: { type: "string" },
  "no-run": { type: "boolean" },
  sign: { type: "boolean" },
  key: { type: "string" },
  "receipt-out": { type: "string" },
  "flight-name": { type: "string" },
  "start-flight": { type: "boolean" },
  "no-flight": { type: "boolean" },
  "require-complete": { type: "boolean" },
  verify: { type: "boolean" },
  receipt: { type: "string" },
  "public-key": { type: "string" },
  "check-commit": { type: "boolean" },
});

const HELP = `Использование:
  oc-pilot prove [пути] [опции]
  oc-pilot prove --verify [proof.json] [--receipt <file>] [--public-key <file>] [--check-commit]

Одна команда — одно доказательство изменения. Запускает офлайн-preflight,
прогон тестов (если команда найдена или задана), собирает квитанцию
и записывает артефакт .git/oc-pilot/proof.json с вердиктом pass, fail или incomplete.
Вердикт incomplete означает, что часть проверок пропущена или тесты не запускались;
флаг --require-complete делает такой вердикт блокирующим (код 3).
Если в репозитории активен полёт (oc-pilot flight start), дополнительно
пишет заметку и чекпоинт в журнал полёта.

Опции:
${PREFLIGHT_HELP}      --command <cmd>       команда тестов (по умолчанию testCommand или автоопределение)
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
      --verify              офлайн проверить артефакт, квитанцию и вердикт (код 0 или 1)
      --receipt <file>      квитанция для --verify (по умолчанию рядом с артефактом)
      --public-key <file>   публичный ключ для --verify (или .oc-pilot/receipt.pub)
      --check-commit        при --verify требовать совпадения коммита артефакта с HEAD
${COMMON_HELP}

Коды возврата:
  0  доказательство pass или incomplete (без --require-complete); для --verify — проверка пройдена
  1  доказательство fail; для --verify — проверка не пройдена
  2  ошибка аргументов или сохранения
  3  доказательство incomplete при --require-complete

Примеры:
  oc-pilot prove --staged
  oc-pilot prove --base main --command "npm test"
  oc-pilot prove --staged --sign --key receipt.key --json
  oc-pilot prove --staged --start-flight
  oc-pilot prove --verify .git/oc-pilot/proof.json --json
  oc-pilot preflight --update-baseline && oc-pilot preflight --baseline .oc-pilot/ratchet.json`;

export interface ProofArtifact {
  schemaVersion: number;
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

function helpText(): string {
  if (getCliLocale() !== "en") return HELP;
  return `Usage:
  oc-pilot prove [paths] [options]
  oc-pilot prove --verify [proof.json] [--receipt <file>] [--public-key <file>] [--check-commit]

One command — one proof of change. Runs offline preflight and the test suite
(when detected or configured), collects a receipt and writes the proof artifact
.git/oc-pilot/proof.json with a pass, fail or incomplete verdict.
An incomplete verdict means some checks were skipped or tests did not run;
--require-complete turns that verdict into a blocking one (exit 3).
When a flight is active (oc-pilot flight start), also records a note and
checkpoint in the flight journal.

Options:
${preflightHelp()}      --command <cmd>       test command (default testCommand or auto-detected)
      --no-run              do not run tests
      --sign                sign the receipt with an Ed25519 key
      --key <file>          private key for --sign (or OC_PILOT_RECEIPT_KEY)
      --receipt-out <file>  where to save the receipt (default .git/oc-pilot/receipt.json)
  -o, --output <file>       where to write the artifact (default .git/oc-pilot/proof.json)
      --format sarif        print preflight findings in SARIF 2.1.0 instead of text
      --start-flight        start a flight if none is active
      --flight-name <name>  flight name for --start-flight (default prove)
      --no-flight           do not write a note or checkpoint to the flight journal
      --require-complete    return exit 3 when the proof is incomplete
      --verify              verify the artifact, receipt and verdict offline (exit 0 or 1)
      --receipt <file>      receipt for --verify (default next to the artifact)
      --public-key <file>   public key for --verify (or .oc-pilot/receipt.pub)
      --check-commit        with --verify require the artifact commit to match HEAD
${commonHelp()}

Exit codes:
  0  proof is pass or incomplete (without --require-complete); for --verify — verification passed
  1  proof is fail; for --verify — verification failed
  2  argument or save error
  3  proof is incomplete with --require-complete

Examples:
  oc-pilot prove --staged
  oc-pilot prove --base main --command "npm test"
  oc-pilot prove --staged --sign --key receipt.key --json
  oc-pilot prove --staged --start-flight
  oc-pilot prove --verify .git/oc-pilot/proof.json --json
  oc-pilot preflight --update-baseline && oc-pilot preflight --baseline .oc-pilot/ratchet.json`;
}

function writeArtifact(path: string, payload: ProofArtifact): string {
  const resolved = isAbsolute(path) ? path : resolve(path);
  return writeJsonAtomically({
    resolved,
    payload,
    symlinkMessage: "Proof destination must not be a symbolic link",
    failure: (error) => new PilotError(t("Не удалось сохранить артефакт доказательства", "Could not save the proof artifact"), {
      hint: error instanceof Error ? error.message : t("Проверьте путь и права на запись.", "Check the path and write permissions."),
      exitCode: 2,
    }),
  });
}

function renderProof(proof: ProofArtifact, artifactPath: string, receiptSaved: string): string {
  const lines = [
    renderPreflight(proof.preflight).trimEnd(),
    "",
    t(`Доказательство: ${proof.decision}`, `Proof: ${proof.decision}`),
    t(
      `  коммит: ${proof.commit ?? "нет"}${proof.dirty ? " (грязное дерево)" : ""}`,
      `  commit: ${proof.commit ?? "none"}${proof.dirty ? " (dirty worktree)" : ""}`,
    ),
    t(
      `  тесты: ${proof.tests === null ? "не запускались" : `${proof.tests.passed ? "pass" : "fail"} — ${proof.tests.command}`}`,
      `  tests: ${proof.tests === null ? "not run" : `${proof.tests.passed ? "pass" : "fail"} — ${proof.tests.command}`}`,
    ),
    t(
      `  квитанция: ${receiptSaved} (${proof.receipt.hash.slice(0, 12)}${proof.receipt.signature ? ", подписана" : ""})`,
      `  receipt: ${receiptSaved} (${proof.receipt.hash.slice(0, 12)}${proof.receipt.signature ? ", signed" : ""})`,
    ),
    t(
      `  полёт: ${proof.flight ? `${proof.flight.id}, чекпоинт ${proof.flight.checkpoint}` : "не записан"}`,
      `  flight: ${proof.flight ? `${proof.flight.id}, checkpoint ${proof.flight.checkpoint}` : "not recorded"}`,
    ),
    ...(proof.decision !== "pass" && proof.evidenceReasons.length > 0
      ? [t(`  причины: ${proof.evidenceReasons.join(", ")}`, `  reasons: ${proof.evidenceReasons.join(", ")}`)]
      : []),
    t(`  артефакт: ${artifactPath}`, `  artifact: ${artifactPath}`),
  ];
  return `${lines.join("\n")}\n`;
}

function runVerify(values: ArgsValues, ctx: ReturnType<typeof resolveContext>, positionals: string[]): number {
  if (positionals.length > 1) {
    throw new PilotError(t("prove --verify принимает один путь к артефакту", "prove --verify accepts one artifact path"), {
      hint: t(
        "Использование: oc-pilot prove --verify [proof.json] [--receipt <file>].",
        "Usage: oc-pilot prove --verify [proof.json] [--receipt <file>].",
      ),
      exitCode: 2,
    });
  }
  const keyFile = asString(values, "public-key") ?? process.env.OC_PILOT_RECEIPT_PUBLIC_KEY;
  let publicKeyPem: string | undefined;
  if (keyFile) {
    try {
      publicKeyPem = readFileSync(resolve(ctx.cwd, keyFile), "utf8");
    } catch {
      throw new PilotError(t(`Не удалось прочитать публичный ключ: ${keyFile}`, `Could not read the public key: ${keyFile}`), {
        hint: t("Укажите --public-key <file> с Ed25519-ключом в PEM.", "Point --public-key <file> at an Ed25519 PEM key."),
        exitCode: 2,
      });
    }
  }
  const verification = verifyProofArtifact({
    cwd: ctx.cwd,
    proofPath: positionals[0],
    receiptPath: asString(values, "receipt"),
    publicKeyPem,
    checkCommit: asBoolean(values, "check-commit"),
  });
  const text = ctx.flags.json
    ? `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...verification }, null, 2)}\n`
    : renderProofVerification(verification);
  const wrote = writeOutput(text, ctx.flags.output);
  if (wrote) log.success(t(`Отчёт сохранён: ${wrote}`, `Report saved: ${wrote}`));
  return verification.ok ? 0 : 1;
}

export async function runProve(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(helpText());
    return 0;
  }

  const ctx = resolveContext(values);
  if (asBoolean(values, "verify")) return runVerify(values, ctx, positionals);

  const { data, input, report, invariants } = await runOfflinePreflight(ctx, values, positionals);
  const tests = await runEvidenceTests(values, ctx, "доказательство");
  const { receipt, snapshot } = buildEvidenceReceipt(values, ctx, data, report, tests);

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
      log.warn(t(
        `Журнал полёта не обновлён: ${error instanceof Error ? error.message : String(error)}`,
        `Flight journal not updated: ${error instanceof Error ? error.message : String(error)}`,
      ));
      flight = null;
    }
  }

  const proof: ProofArtifact = {
    schemaVersion: SCHEMA_VERSION,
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
  if (!ctx.flags.json && ctx.flags.format !== "sarif") {
    log.success(t(`Доказательство записано: ${saved}`, `Proof written: ${saved}`));
  }
  if (readReceiptPublicKey(ctx.cwd) && !proof.receipt.signature) {
    log.detail(t(
      "Публичный ключ квитанции найден: подпишите доказательство через --sign --key <file>.",
      "Receipt public key found: sign the proof with --sign --key <file>.",
    ));
  }

  if (decision === "fail") return 1;
  if (decision === "incomplete" && asBoolean(values, "require-complete")) return 3;
  return 0;
}
