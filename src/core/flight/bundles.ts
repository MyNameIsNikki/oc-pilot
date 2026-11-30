import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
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
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new PilotError(`Не удалось прочитать flight bundle: ${error instanceof Error ? error.message : String(error)}`, {
      hint: "Передайте JSON-файл, созданный oc-pilot flight export.",
      exitCode: 2,
    });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PilotError("Flight bundle должен быть JSON-объектом.", {
      hint: "Передайте файл, созданный oc-pilot flight export.",
      exitCode: 2,
    });
  }
  const bundle = parsed as FlightExportResult;
  if (
    typeof bundle.format !== "string" ||
    typeof bundle.digest !== "string" ||
    !bundle.meta ||
    typeof bundle.meta !== "object" ||
    !Array.isArray(bundle.events)
  ) {
    throw new PilotError("Flight bundle повреждён: нет обязательных полей.", {
      hint: "Передайте файл, созданный oc-pilot flight export.",
      exitCode: 2,
    });
  }
  return bundle;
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
