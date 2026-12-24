import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadDiff } from "../core/diff-source.js";
import { PilotError } from "../core/errors.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString, type ArgsValues } from "../core/parse.js";
import { buildPreflightReport } from "../core/preflight.js";
import { collectPreflightInput } from "../core/preflight-run.js";
import { parsePolicyPreset } from "../core/policy-preset.js";
import {
  generateReceiptKeyPair,
  readReceipt,
  readReceiptPublicKey,
  receiptPath,
  receiptPublicKeyPath,
  renderReceipt,
  saveReceipt,
  verifyReceipt,
} from "../core/receipt.js";
import { buildEvidenceReceipt, runEvidenceTests } from "./evidence.js";
import {
  PREFLIGHT_HELP,
  PREFLIGHT_OPTION_SPEC,
  applyRatchetFromValues,
  collectPreflightOptions,
} from "./preflight-common.js";

const OPTIONS: OptionSpec = withCommon({
  ...PREFLIGHT_OPTION_SPEC,
  verify: { type: "boolean" },
  "require-complete": { type: "boolean" },
  sign: { type: "boolean" },
  key: { type: "string" },
  "public-key": { type: "string" },
  keygen: { type: "string" },
  receipt: { type: "string" },
  out: { type: "string" },
  "no-run": { type: "boolean" },
  command: { type: "string" },
});

const HELP = `Использование:
  oc-pilot receipt [опции]
  oc-pilot receipt --verify [--receipt <file>]

Прогоняет тесты и офлайн-preflight, затем сохраняет JSON-квитанцию,
привязанную к коммиту. Квитанция хранит SHA коммита, ветку, признак
изменённого дерева, статистику диффа, результат тестов и полный отчёт
preflight, а также SHA-256 всех этих данных. Модель не вызывается.
По умолчанию файл лежит в .git/oc-pilot/receipt.json.

Опции:
${PREFLIGHT_HELP}      --verify              проверить сохранённую квитанцию вместо создания
      --require-complete    с --verify требовать тесты и полный preflight
      --sign                подписать квитанцию Ed25519-ключом
      --key <file>          приватный ключ для --sign (или OC_PILOT_RECEIPT_KEY)
      --public-key <file>   публичный ключ для --verify (или .oc-pilot/receipt.pub)
      --keygen <file>       создать пару ключей: <file> и <file>.pub
      --receipt <file>      путь к квитанции для --verify
      --out <file>          сохранить копию в указанный файл
      --no-run              не запускать тесты
      --command <cmd>       команда тестов (иначе testCommand или автоопределение)
${COMMON_HELP}

Примеры:
  oc-pilot receipt
  oc-pilot receipt --json
  oc-pilot receipt --out receipt.json
  oc-pilot receipt --verify
  oc-pilot receipt --verify --receipt receipt.json
  oc-pilot receipt --keygen receipt.key
  oc-pilot receipt --sign --key receipt.key
  oc-pilot receipt --verify --public-key receipt.key.pub`;

function runVerify(values: ArgsValues, ctx: ReturnType<typeof resolveContext>): number {
  const explicit = asString(values, "receipt");
  const path = explicit ?? receiptPath(ctx.cwd);
  if (!path) {
    throw new PilotError("Не найдена квитанция для проверки", {
      hint: "Укажите --receipt <file> или запустите команду в git-репозитории.",
      exitCode: 2,
    });
  }

  if (!existsSync(path)) {
    const verification = {
      ok: false,
      hashOk: false,
      stale: false,
      commit: null,
      head: null,
      signature: "missing",
      verificationWarnings: [],
      reason: `квитанция не найдена: ${path}`,
    };
    const text = ctx.flags.json
      ? `${JSON.stringify({ path, ...verification }, null, 2)}\n`
      : `Проверка: недействительна — квитанция не найдена: ${path}.\n`;
    const wrote = writeOutput(text, ctx.flags.output);
    if (wrote) log.success(`Отчёт сохранён: ${wrote}`);
    return 1;
  }

  const explicitKey = asString(values, "public-key") ?? process.env.OC_PILOT_RECEIPT_PUBLIC_KEY;
  let publicKey: string | undefined;
  if (explicitKey) {
    try {
      publicKey = readFileSync(resolve(ctx.cwd, explicitKey), "utf8");
    } catch {
      throw new PilotError(`Не удалось прочитать публичный ключ: ${explicitKey}`, {
        hint: "Укажите --public-key <file> с Ed25519-ключом в PEM.",
        exitCode: 2,
      });
    }
  } else {
    publicKey = readReceiptPublicKey(ctx.cwd);
  }

  const receipt = readReceipt(path);
  const verification = verifyReceipt(ctx.cwd, receipt, publicKey);
  const signatureText =
    verification.signature === "valid"
      ? "действительна"
      : verification.signature === "invalid"
        ? "недействительна"
        : verification.signature === "unchecked"
          ? "не проверялась"
          : "отсутствует";
  const text = ctx.flags.json
    ? `${JSON.stringify({ path, ...verification }, null, 2)}\n`
    : `${renderReceipt(receipt, path)}Подпись: ${signatureText}.\nПроверка: ${verification.ok ? "действительна" : `недействительна — ${verification.reason}`}.\n${verification.verificationWarnings.length > 0 ? `Предупреждения проверки: ${verification.verificationWarnings.join(", ")}\n` : ""}`;
  const wrote = writeOutput(text, ctx.flags.output);
  if (wrote) log.success(`Отчёт сохранён: ${wrote}`);

  if (!verification.ok) return 1;
  return asBoolean(values, "require-complete") && verification.evidenceStatus !== "complete" ? 1 : 0;
}

export async function runReceipt(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const keygenPath = asString(values, "keygen");
  if (keygenPath) {
    const target = resolve(ctx.cwd, keygenPath);
    const pair = generateReceiptKeyPair();
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, pair.privateKey, { encoding: "utf8", mode: 0o600 });
    writeFileSync(`${target}.pub`, pair.publicKey, "utf8");
    log.success(`Приватный ключ: ${target}`);
    log.success(`Публичный ключ: ${target}.pub`);
    log.info(`Скопируйте публичный ключ в ${receiptPublicKeyPath(ctx.cwd)}, чтобы ready и CI проверяли подпись.`);
    return 0;
  }

  if (asBoolean(values, "verify")) {
    if (asBoolean(values, "sign")) {
      throw new PilotError("--verify не сочетается с --sign", {
        hint: "Подписывайте квитанцию при создании, а проверяйте отдельной командой.",
        exitCode: 2,
      });
    }
    return runVerify(values, ctx);
  }

  const presetRaw = asString(values, "preset");
  const preset = presetRaw === undefined ? undefined : parsePolicyPreset(presetRaw);
  const data = await loadDiff(values, ctx, positionals, { optionalGit: true });
  const gathered = collectPreflightInput(ctx.cwd, data, collectPreflightOptions(ctx, values, preset));
  const preflight = buildPreflightReport(applyRatchetFromValues(ctx, values, gathered));
  const tests = await runEvidenceTests(values, ctx, "квитанция");
  const { receipt } = buildEvidenceReceipt(values, ctx, data, preflight, tests);

  const saved = saveReceipt(ctx.cwd, receipt, asString(values, "out"));
  const text = ctx.flags.json ? `${JSON.stringify(receipt, null, 2)}\n` : renderReceipt(receipt, saved);
  const wrote = writeOutput(text, ctx.flags.output);
  if (wrote) log.success(`Отчёт сохранён: ${wrote}`);

  const failed = tests?.passed === false || preflight.status === "fail";
  return failed ? 1 : 0;
}
