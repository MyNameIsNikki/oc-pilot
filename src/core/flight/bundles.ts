import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { PilotError } from "../errors.js";
import { runGit } from "../git.js";
import { verifyFlightEvents } from "./events.js";
import { resolveFlightId, showFlight } from "./sessions.js";
import type { FlightCheckpoint, FlightEvent, FlightMeta, FlightShow, FlightVerifyResult } from "./types.js";
import { flightCheckpoints } from "./worktrees.js";

export interface FlightBundleSignature {
  type: "hmac-sha256";
  value: string;
}

export interface FlightExportResult {
  format: string;
  exportedAt: string;
  meta: FlightMeta;
  verification: FlightVerifyResult;
  events: FlightEvent[];
  checkpoints: Array<FlightCheckpoint & { patch: string }>;
  digest: string;
  signature?: FlightBundleSignature;
}

export interface FlightBundleVerifyResult {
  format: string;
  id?: string;
  digestOk: boolean;
  chainOk: boolean;
  signature: "valid" | "invalid" | "missing" | "unchecked";
  valid: boolean;
  errors: string[];
}

const SECRET_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9]{20,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /((?:api[_-]?key|token|secret|password)\s*[:=]\s*["']?)[^"'\s]{8,}/gi,
];

const FLIGHT_BUNDLE_FORMAT = "oc-pilot-flight-export/v1";
const MAX_FLIGHT_BUNDLE_BYTES = 64 * 1024 * 1024;
const MAX_FLIGHT_EVENTS = 100_000;
const MAX_FLIGHT_CHECKPOINTS = 10_000;
const FLIGHT_EVENT_KINDS = new Set([
  "session.start", "command.start", "command.end", "file.checkpoint",
  "gate.result", "approval", "note", "session.end",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isGitObjectId(value: unknown): value is string {
  return typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value);
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isCommand(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string");
}

function isNonNegativeNumber(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isOptional(value: unknown, guard: (entry: unknown) => boolean): boolean {
  return value === undefined || guard(value);
}

function isEventPayload(kind: string, payload: Record<string, unknown>): boolean {
  switch (kind) {
    case "session.start":
      return isOptional(payload.name, (entry) => typeof entry === "string") &&
        isOptional(payload.cwd, (entry) => typeof entry === "string") &&
        isOptional(payload.baseCommit, (entry) => entry === null || isGitObjectId(entry)) &&
        isOptional(payload.branch, (entry) => entry === null || typeof entry === "string");
    case "command.start":
      return isOptional(payload.command, isCommand) &&
        isOptional(payload.timeoutMs, isNonNegativeNumber);
    case "command.end":
      return isOptional(payload.command, isCommand) &&
        isOptional(payload.exitCode, (entry) => entry === null || Number.isInteger(entry)) &&
        isOptional(payload.signal, isOptionalString) && isOptional(payload.durationMs, isNonNegativeNumber) &&
        isOptional(payload.timedOut, (entry) => typeof entry === "boolean") &&
        isOptional(payload.stdoutTail, (entry) => typeof entry === "string") &&
        isOptional(payload.stderrTail, (entry) => typeof entry === "string") &&
        isOptional(payload.error, isOptionalString);
    case "file.checkpoint":
      return typeof payload.label === "string" && isGitObjectId(payload.tree) &&
        isGitObjectId(payload.commit) && isTimestamp(payload.createdAt);
    case "note":
      return typeof payload.text === "string";
    case "session.end":
      return isOptional(payload.checkpoints, (entry) => Number.isSafeInteger(entry)) &&
        isOptional(payload.commands, (entry) => Number.isSafeInteger(entry)) &&
        isOptional(payload.durationMs, isNonNegativeNumber);
    default:
      return true;
  }
}

function isFlightEvent(value: unknown): value is FlightEvent {
  if (!isRecord(value)) return false;
  return Number.isSafeInteger(value.seq) && (value.seq as number) > 0 &&
    isTimestamp(value.ts) && typeof value.kind === "string" && FLIGHT_EVENT_KINDS.has(value.kind) &&
    typeof value.prev === "string" && (value.prev === "genesis" || /^sha256:[0-9a-f]{64}$/.test(value.prev)) &&
    typeof value.hash === "string" && /^sha256:[0-9a-f]{64}$/.test(value.hash) && isRecord(value.payload) &&
    isEventPayload(value.kind, value.payload);
}

function isFlightMeta(value: unknown): value is FlightMeta {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && /^[A-Za-z0-9._-]{1,80}$/.test(value.id) &&
    typeof value.name === "string" && value.name.length <= 2000 &&
    isTimestamp(value.startedAt) && typeof value.cwd === "string" && value.cwd.length <= 4000 &&
    (value.baseCommit === null || isGitObjectId(value.baseCommit)) &&
    (value.branch === null || typeof value.branch === "string" && value.branch.length <= 2000);
}

function isFlightCheckpoint(value: unknown): value is FlightCheckpoint & { patch: string } {
  if (!isRecord(value)) return false;
  return typeof value.label === "string" && value.label.length <= 2000 &&
    isGitObjectId(value.tree) && isGitObjectId(value.commit) && isTimestamp(value.createdAt) &&
    typeof value.patch === "string";
}

function isFlightBundle(value: unknown): value is FlightExportResult {
  if (!isRecord(value) || value.format !== FLIGHT_BUNDLE_FORMAT || !isTimestamp(value.exportedAt) ||
    !isFlightMeta(value.meta) || !Array.isArray(value.events) || value.events.length > MAX_FLIGHT_EVENTS ||
    !value.events.every(isFlightEvent) || !Array.isArray(value.checkpoints) ||
    value.checkpoints.length > MAX_FLIGHT_CHECKPOINTS || !value.checkpoints.every(isFlightCheckpoint) ||
    !/^sha256:[0-9a-f]{64}$/.test(String(value.digest))) return false;
  const verification = value.verification;
  if (!isRecord(verification) || typeof verification.valid !== "boolean" ||
    !Number.isSafeInteger(verification.events) || !Array.isArray(verification.errors) ||
    !verification.errors.every((error) => typeof error === "string")) return false;
  if (verification.events !== value.events.length) return false;
  const computedVerification = verifyFlightEvents(value.events);
  if (verification.valid !== computedVerification.valid ||
    JSON.stringify(verification.errors) !== JSON.stringify(computedVerification.errors)) return false;
  const eventCheckpoints = value.events
    .filter((event) => event.kind === "file.checkpoint")
    .map((event) => event.payload);
  if (eventCheckpoints.length !== value.checkpoints.length) return false;
  for (const [index, event] of eventCheckpoints.entries()) {
    const checkpoint = value.checkpoints[index];
    if (!checkpoint || event.label !== checkpoint.label || event.tree !== checkpoint.tree ||
      event.commit !== checkpoint.commit || event.createdAt !== checkpoint.createdAt) return false;
  }
  return true;
}

function redactText(text: string): string {
  let output = text;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, (_match, prefix: unknown) =>
      typeof prefix === "string" && prefix.length > 0 ? `${prefix}[REDACTED]` : "[REDACTED]",
    );
  }
  return output;
}

function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, redactValue(entry)]),
    );
  }
  return value;
}

type FlightBundleBase = Omit<FlightExportResult, "digest" | "signature">;

function flightBundleDigest(manifest: FlightBundleBase): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(manifest)).digest("hex")}`;
}

function hmacFlightDigest(key: Buffer, digest: string): string {
  return createHmac("sha256", key).update(digest).digest("hex");
}

export function generateFlightKey(): string {
  return randomBytes(32).toString("hex");
}

export function exportFlight(cwd: string, id?: string, keyPath?: string): FlightExportResult {
  const show = showFlight(cwd, resolveFlightId(cwd, id));
  const base = show.meta.baseCommit ?? "HEAD";
  const checkpoints = flightCheckpoints(show).map((checkpoint) => {
    const patch = runGit(["diff", "--no-color", base, checkpoint.commit], cwd);
    return {
      ...checkpoint,
      patch: patch.status === 0 ? redactText(patch.stdout) : "",
    };
  });
  const manifest: FlightBundleBase = {
    format: "oc-pilot-flight-export/v1",
    exportedAt: new Date().toISOString(),
    meta: { ...show.meta, cwd: "." },
    verification: show.verification,
    events: show.events.map((event) => redactValue(event) as FlightEvent),
    checkpoints,
  };
  const digest = flightBundleDigest(manifest);
  const result: FlightExportResult = { ...manifest, digest };
  if (keyPath) {
    result.signature = {
      type: "hmac-sha256",
      value: hmacFlightDigest(readFileSync(keyPath), digest),
    };
  }
  return result;
}

export function loadFlightBundle(file: string): FlightExportResult {
  let parsed: unknown;
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const info = fstatSync(fd);
    if (!info.isFile()) throw new Error("bundle is not a regular file");
    if (info.size > MAX_FLIGHT_BUNDLE_BYTES) {
      throw new Error(`bundle exceeds ${MAX_FLIGHT_BUNDLE_BYTES} byte limit`);
    }
    // Read at most the original size plus one byte. The extra byte detects
    // growth after fstat without allocating the 64 MiB ceiling for tiny files.
    const bytes = Buffer.allocUnsafe(Math.min(info.size + 1, MAX_FLIGHT_BUNDLE_BYTES + 1));
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_FLIGHT_BUNDLE_BYTES) throw new Error(`bundle exceeds ${MAX_FLIGHT_BUNDLE_BYTES} byte limit`);
    parsed = JSON.parse(bytes.subarray(0, length).toString("utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new PilotError(`Не удалось прочитать flight bundle: ${error instanceof Error ? error.message : String(error)}`, {
      hint: `Передайте JSON-файл, созданный oc-pilot flight export. ${reason.includes("byte limit") ? reason : ""}`.trim(),
      exitCode: 2,
    });
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* Do not mask the load result. */ }
    }
  }
  if (!isFlightBundle(parsed)) {
    throw new PilotError("Flight bundle повреждён: нет обязательных полей.", {
      hint: `Ожидается корректный ${FLIGHT_BUNDLE_FORMAT} с валидными метаданными, событиями, чекпоинтами и digest.`,
      exitCode: 2,
    });
  }
  return parsed;
}

export function signFlightBundle(bundle: FlightExportResult, keyPath: string): FlightExportResult {
  const { digest, signature: _signature, ...base } = bundle;
  if (flightBundleDigest(base) !== digest) {
    throw new PilotError("Flight bundle повреждён: digest не совпадает.", {
      hint: "Не подписывайте изменённый bundle; сначала проверьте его через flight verify-bundle.",
      exitCode: 2,
    });
  }
  return {
    ...base,
    digest,
    signature: { type: "hmac-sha256", value: hmacFlightDigest(readFileSync(keyPath), digest) },
  };
}

export function flightShowFromBundle(bundle: FlightExportResult): FlightShow {
  return {
    meta: bundle.meta,
    events: bundle.events,
    verification: verifyFlightEvents(bundle.events),
  };
}

export function verifyFlightBundle(file: string, keyPath?: string): FlightBundleVerifyResult {
  const bundle = loadFlightBundle(file);
  const { digest, signature, ...base } = bundle;
  const digestOk = flightBundleDigest(base) === digest;
  const chain = verifyFlightEvents(bundle.events);
  const errors: string[] = [];
  if (!digestOk) errors.push("digest не совпадает");
  if (!chain.valid) errors.push(...chain.errors);
  let signatureStatus: FlightBundleVerifyResult["signature"] = "missing";
  if (signature !== undefined) {
    if (
      typeof signature !== "object" ||
      signature === null ||
      signature.type !== "hmac-sha256" ||
      typeof signature.value !== "string"
    ) {
      signatureStatus = "invalid";
      errors.push("неизвестный формат подписи");
    } else if (!keyPath) {
      signatureStatus = "unchecked";
      errors.push("подпись есть, но ключ не указан");
    } else {
      const expected = Buffer.from(hmacFlightDigest(readFileSync(keyPath), digest), "hex");
      const actual = Buffer.from(signature.value, "hex");
      signatureStatus =
        expected.length === actual.length && timingSafeEqual(expected, actual) ? "valid" : "invalid";
      if (signatureStatus === "invalid") errors.push("подпись не совпадает");
    }
  }
  return {
    format: bundle.format,
    id: typeof bundle.meta.id === "string" ? bundle.meta.id : undefined,
    digestOk,
    chainOk: chain.valid,
    signature: signatureStatus,
    valid: digestOk && chain.valid && signatureStatus !== "invalid" && signatureStatus !== "unchecked",
    errors,
  };
}
