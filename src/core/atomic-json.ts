import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { PilotError } from "./errors.js";

export interface AtomicJsonWrite {
  resolved: string;
  payload: unknown;
  mode?: number;
  symlinkMessage: string;
  failure: (error: unknown) => PilotError;
}

/** Writes pretty JSON through a temporary file and an atomic rename, refusing symlink targets. */
export function writeJsonAtomically(options: AtomicJsonWrite): string {
  const { resolved, payload, mode, symlinkMessage, failure } = options;
  mkdirSync(dirname(resolved), { recursive: true });
  const temporary = `${resolved}.${randomUUID()}.tmp`;
  try {
    const existing = lstatSync(resolved, { throwIfNoEntry: false });
    if (existing?.isSymbolicLink()) throw new Error(symlinkMessage);
    writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      ...(mode === undefined ? {} : { mode }),
    });
    renameSync(temporary, resolved);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* best effort cleanup */ }
    throw failure(error);
  }
  return resolved;
}
