import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PilotError } from "../core/errors.js";
import { getCliLocale, t } from "../core/i18n.js";
import { writeOutput } from "../core/io.js";
import { log } from "../core/log.js";
import { COMMON_HELP, commonHelp, parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean, asString, type ArgsValues } from "../core/parse.js";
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
import { PREFLIGHT_HELP, PREFLIGHT_OPTION_SPEC, preflightHelp, runOfflinePreflight } from "./preflight-common.js";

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

function helpText(): string {
  if (getCliLocale() !== "en") return HELP;
  return `Usage:
  oc-pilot receipt [options]
  oc-pilot receipt --verify [--receipt <file>]

Runs tests and offline preflight, then saves a JSON receipt bound to the commit.
The receipt stores the commit SHA, branch, dirty-worktree flag, diff stats,
test results and the full preflight report, plus the SHA-256 of all that data.
No model calls. The default location is .git/oc-pilot/receipt.json.

Options:
${preflightHelp()}      --verify              verify the saved receipt instead of creating one
      --require-complete    with --verify require tests and a complete preflight
      --sign                sign the receipt with an Ed25519 key
      --key <file>          private key for --sign (or OC_PILOT_RECEIPT_KEY)
      --public-key <file>   public key for --verify (or .oc-pilot/receipt.pub)
      --keygen <file>       create a key pair: <file> and <file>.pub
      --receipt <file>      receipt path for --verify
      --out <file>          save a copy to the given file
      --no-run              do not run tests
      --command <cmd>       test command (otherwise testCommand or auto-detected)
${commonHelp()}

Examples:
  oc-pilot receipt
  oc-pilot receipt --json
  oc-pilot receipt --out receipt.json
  oc-pilot receipt --verify
  oc-pilot receipt --verify --receipt receipt.json
  oc-pilot receipt --keygen receipt.key
  oc-pilot receipt --sign --key receipt.key
  oc-pilot receipt --verify --public-key receipt.key.pub`;
}

function runVerify(values: ArgsValues, ctx: ReturnType<typeof resolveContext>): number {
  const explicit = asString(values, "receipt");
  const path = explicit ?? receiptPath(ctx.cwd);
  if (!path) {
    throw new PilotError(t("Не найдена квитанция для проверки", "No receipt found to verify"), {
      hint: t(
        "Укажите --receipt <file> или запустите команду в git-репозитории.",
        "Pass --receipt <file> or run the command inside a git repository.",
      ),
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
      reason: t(`квитанция не найдена: ${path}`, `receipt not found: ${path}`),
    };
    const text = ctx.flags.json
      ? `${JSON.stringify({ path, ...verification }, null, 2)}\n`
      : t(
          `Проверка: недействительна — квитанция не найдена: ${path}.\n`,
          `Verification: invalid — receipt not found: ${path}.\n`,
        );
    const wrote = writeOutput(text, ctx.flags.output);
    if (wrote) log.success(t(`Отчёт сохранён: ${wrote}`, `Report saved: ${wrote}`));
    return 1;
  }

  const explicitKey = asString(values, "public-key") ?? process.env.OC_PILOT_RECEIPT_PUBLIC_KEY;
  let publicKey: string | undefined;
  if (explicitKey) {
    try {
      publicKey = readFileSync(resolve(ctx.cwd, explicitKey), "utf8");
    } catch {
      throw new PilotError(t(`Не удалось прочитать публичный ключ: ${explicitKey}`, `Could not read the public key: ${explicitKey}`), {
        hint: t("Укажите --public-key <file> с Ed25519-ключом в PEM.", "Point --public-key <file> at an Ed25519 PEM key."),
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
      ? t("действительна", "valid")
      : verification.signature === "invalid"
        ? t("недействительна", "invalid")
        : verification.signature === "unchecked"
          ? t("не проверялась", "not checked")
          : t("отсутствует", "missing");
  const text = ctx.flags.json
    ? `${JSON.stringify({ path, ...verification }, null, 2)}\n`
    : t(
        `${renderReceipt(receipt, path)}Подпись: ${signatureText}.\nПроверка: ${verification.ok ? "действительна" : `недействительна — ${verification.reason}`}.\n${verification.verificationWarnings.length > 0 ? `Предупреждения проверки: ${verification.verificationWarnings.join(", ")}\n` : ""}`,
        `${renderReceipt(receipt, path)}Signature: ${signatureText}.\nVerification: ${verification.ok ? "valid" : `invalid — ${verification.reason}`}.\n${verification.verificationWarnings.length > 0 ? `Verification warnings: ${verification.verificationWarnings.join(", ")}\n` : ""}`,
      );
  const wrote = writeOutput(text, ctx.flags.output);
  if (wrote) log.success(t(`Отчёт сохранён: ${wrote}`, `Report saved: ${wrote}`));

  if (!verification.ok) return 1;
  return asBoolean(values, "require-complete") && verification.evidenceStatus !== "complete" ? 1 : 0;
}

export async function runReceipt(argv: string[]): Promise<number> {
  const { values, positionals } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(helpText());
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
    log.success(t(`Приватный ключ: ${target}`, `Private key: ${target}`));
    log.success(t(`Публичный ключ: ${target}.pub`, `Public key: ${target}.pub`));
    log.info(t(
      `Скопируйте публичный ключ в ${receiptPublicKeyPath(ctx.cwd)}, чтобы ready и CI проверяли подпись.`,
      `Copy the public key to ${receiptPublicKeyPath(ctx.cwd)} so ready and CI verify the signature.`,
    ));
    return 0;
  }

  if (asBoolean(values, "verify")) {
    if (asBoolean(values, "sign")) {
      throw new PilotError(t("--verify не сочетается с --sign", "--verify cannot be combined with --sign"), {
        hint: t(
          "Подписывайте квитанцию при создании, а проверяйте отдельной командой.",
          "Sign the receipt when creating it, then verify it in a separate command.",
        ),
        exitCode: 2,
      });
    }
    return runVerify(values, ctx);
  }

  const { data, report: preflight } = await runOfflinePreflight(ctx, values, positionals, { invariants: false });
  const tests = await runEvidenceTests(values, ctx, "квитанция");
  const { receipt } = buildEvidenceReceipt(values, ctx, data, preflight, tests);

  const saved = saveReceipt(ctx.cwd, receipt, asString(values, "out"));
  const text = ctx.flags.json ? `${JSON.stringify(receipt, null, 2)}\n` : renderReceipt(receipt, saved);
  const wrote = writeOutput(text, ctx.flags.output);
  if (wrote) log.success(t(`Отчёт сохранён: ${wrote}`, `Report saved: ${wrote}`));

  const failed = tests?.passed === false || preflight.status === "fail";
  return failed ? 1 : 0;
}
