import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runShellCommand } from "../core/command.js";
import type { DiffData } from "../core/diff-source.js";
import { PilotError } from "../core/errors.js";
import { log } from "../core/log.js";
import type { resolveContext } from "../core/options.js";
import { asBoolean, asString, type ArgsValues } from "../core/parse.js";
import type { PreflightReport } from "../core/preflight.js";
import { detectTestCommand } from "../core/project.js";
import {
  RECEIPT_VERSION,
  buildReceipt,
  gitSnapshot,
  signReceipt,
  type Receipt,
  type ReceiptBody,
  type ReceiptTestRun,
} from "../core/receipt.js";
import { VERSION } from "../version.js";

type Ctx = ReturnType<typeof resolveContext>;

/** Runs the test command for a receipt or proof unless `--no-run` disables the run. */
export async function runEvidenceTests(values: ArgsValues, ctx: Ctx, subject: "доказательство" | "квитанция"): Promise<ReceiptTestRun | null> {
  if (asBoolean(values, "no-run")) return null;
  const testCommand = asString(values, "command") ?? ctx.config.testCommand ?? detectTestCommand(ctx.cwd)?.command;
  if (!testCommand) {
    log.warn(`Команда тестов не найдена — ${subject} будет без прогона тестов.`);
    return null;
  }
  log.detail(`Запуск тестов: ${testCommand}`);
  const result = await runShellCommand(testCommand, ctx.cwd, {
    timeoutMs: ctx.config.timeoutSeconds * 1000,
    verbose: ctx.flags.verbose,
    maxBufferChars: Math.max(200_000, ctx.config.maxOutputChars * 5),
  });
  return {
    command: testCommand,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    durationMs: result.durationMs,
    passed: result.exitCode === 0,
    outputTail: result.output.slice(-2_000),
  };
}

/** Builds and optionally signs a receipt from the recorded evidence; shared by `receipt` and `prove`. */
export function buildEvidenceReceipt(
  values: ArgsValues,
  ctx: Ctx,
  data: DiffData,
  preflight: PreflightReport,
  tests: ReceiptTestRun | null,
): { receipt: Receipt; snapshot: ReturnType<typeof gitSnapshot> } {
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
    preflight,
  };
  if (!asBoolean(values, "sign")) return { receipt: buildReceipt(body), snapshot };

  const signKey = asString(values, "key") ?? process.env.OC_PILOT_RECEIPT_KEY;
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
  return { receipt: signReceipt(body, privateKey), snapshot };
}
