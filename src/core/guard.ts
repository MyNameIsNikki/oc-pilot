import { createHash } from "node:crypto";

/** Repo-relative path of the pinned coverage manifest written by `guard --save`. */
export const COVERAGE_PIN = ".oc-pilot/coverage.json";

/**
 * Coverage declarations for the MCP tool surface.
 *
 * The write and confirm gates below are the single source of truth: the MCP
 * server refuses calls with them, and `oc-pilot guard` publishes them as a
 * machine-readable manifest. An external firewall can therefore hold exactly
 * the calls that the server itself would refuse, instead of guessing from
 * prose or from the coarse per-tool MCP annotations.
 *
 * Keep this file free of MCP and CLI imports so both sides can depend on it.
 */

export type ToolInput = Record<string, unknown>;

/** read: every call is safe; mixed: only some inputs write; write: every call writes. */
export type CoveragePolicy = "read" | "mixed" | "write";

export interface WriteGate {
  /** Exact tool name, or a prefix ending in `*` that matches a tool family. */
  tool: string;
  /** Exact tool names when one gate covers a fixed family (used with `tool`). */
  tools?: readonly string[];
  /** Actions that need the write grant; other actions stay read-only. */
  actions?: readonly string[];
  /** Boolean flags that need the write grant when set to true. */
  flags?: readonly string[];
  /** Extra predicate for gates that actions and flags cannot express. */
  match?: (input: ToolInput) => boolean;
  /** Refusal text shown in read-only mode. */
  message: string;
}

export interface ConfirmGate {
  tool: string;
  actions?: readonly string[];
  /** Flag that must be true, usually `confirm`. */
  flag: string;
  /** Refusal text when the flag is missing. */
  message: string;
}

const WRITE_SUFFIX = "; start the MCP server with --allow-write";

/**
 * Input-level write gates, evaluated in order while the server runs read-only.
 * Every gate must name a tool that exists in the catalog; `guard` verifies it.
 */
export const WRITE_GATES: readonly WriteGate[] = [
  {
    tool: "intent",
    actions: ["set"],
    message: `intent set writes .oc-pilot/intent.json${WRITE_SUFFIX}`,
  },
  {
    tool: "receipt_create",
    message: `receipt_create writes a receipt and may run tests${WRITE_SUFFIX}`,
  },
  {
    tool: "fix",
    flags: ["apply"],
    message: `fix apply is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "test_fix",
    match: (input) => Boolean(readString(input, "command")) || !readString(input, "log"),
    message: `running tests is disabled in read-only mode; pass a captured log or start the server with --allow-write`,
  },
  {
    tool: "commit",
    flags: ["apply"],
    message: `commit apply is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "stats",
    flags: ["clear"],
    message: `stats clear is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "sast",
    flags: ["update_baseline"],
    message: `updating a baseline is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "authz",
    flags: ["update_baseline"],
    message: `updating a baseline is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "mutate",
    message: `mutation testing rewrites source files temporarily and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "battle",
    flags: ["apply"],
    message: `battle apply rewrites the working tree and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "cleanup",
    flags: ["apply"],
    message: `cleanup apply rewrites package.json and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "echo",
    flags: ["submit"],
    message: `echo submit sends telemetry and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "test_gen",
    flags: ["apply"],
    message: `test_gen apply writes test files and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "deps",
    match: (input) => readFlag(input, "fix") || Boolean(readString(input, "sbom")),
    message: `deps fix and sbom write files and are disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "antibody",
    actions: ["learn", "forget", "clear"],
    message: `antibody learn/forget/clear write .oc-pilot/antibodies.json and are disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "passport",
    actions: ["write", "clear"],
    message: `passport write/clear write .oc-pilot/passport.json and are disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "vaccine",
    actions: ["create", "forget", "clear"],
    message: `vaccine create/forget/clear write .oc-pilot/vaccines and are disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "mitosis",
    actions: ["apply"],
    message: `mitosis apply creates commits and a branch and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "scalpel",
    flags: ["apply"],
    message: `scalpel apply writes to the worktree and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "mayday",
    actions: ["rollback"],
    message: `mayday rollback creates a branch and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "beacon",
    actions: ["stamp", "clear"],
    message: `beacon stamp/clear write .oc-pilot/beacon.json and are disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "quarantine",
    actions: ["add", "remove", "clear"],
    message: `quarantine add/remove/clear write .oc-pilot/quarantine.json and are disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "mirage",
    actions: ["record", "clear"],
    message: `mirage record/clear write cassettes and are disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "warden",
    actions: ["init"],
    message: `warden init writes .oc-pilot/policy.json and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "honeypot",
    actions: ["deploy", "remove"],
    message: `honeypot deploy/remove writes files and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "apoptosis",
    actions: ["apply"],
    message: `apoptosis apply rewrites source files and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "scan_injection",
    flags: ["fix"],
    message: `scan_injection fix writes files and is disabled in read-only mode${WRITE_SUFFIX}`,
  },
  {
    tool: "flight_*",
    tools: [
      "flight_start",
      "flight_exec",
      "flight_note",
      "flight_checkpoint",
      "flight_end",
      "flight_replay",
      "flight_bisect",
      "flight_prove",
      "flight_delete",
      "flight_prune",
      "flight_restore",
      "flight_export",
    ],
    message: `flight write actions are disabled in read-only mode${WRITE_SUFFIX}`,
  },
];

/** Calls that a person must confirm even when the server has the write grant. */
export const CONFIRM_GATES: readonly ConfirmGate[] = [
  {
    tool: "mitosis",
    actions: ["apply"],
    flag: "confirm",
    message: "mitosis apply needs confirm=true",
  },
  {
    tool: "intent",
    actions: ["set"],
    flag: "confirm",
    message: "intent set writes .oc-pilot/intent.json; call again with confirm=true after reviewing the criteria",
  },
  {
    tool: "mayday",
    actions: ["rollback"],
    flag: "confirm",
    message: "mayday rollback needs confirm=true",
  },
  {
    tool: "receipt_create",
    flag: "confirm",
    message: "receipt_create requires confirm=true; this writes a receipt and may run project tests",
  },
];

function readString(input: ToolInput, name: string): string | undefined {
  const value = input[name];
  return typeof value === "string" ? value : undefined;
}

function readFlag(input: ToolInput, name: string): boolean {
  return input[name] === true;
}

function toolMatches(spec: string, name: string): boolean {
  if (spec.endsWith("*")) return name.startsWith(spec.slice(0, -1));
  return spec === name;
}

/** True when the gate covers this tool name (honours an explicit family list). */
function gateCovers(gate: WriteGate, name: string): boolean {
  if (gate.tools?.length) return gate.tools.includes(name);
  return toolMatches(gate.tool, name);
}

function gateApplies(gate: WriteGate, input: ToolInput): boolean {
  if (gate.match) return gate.match(input);
  const hasConditions = Boolean(gate.actions?.length || gate.flags?.length);
  if (!hasConditions) return true;
  const action = readString(input, "action");
  if (gate.actions?.length && action !== undefined && gate.actions.includes(action)) return true;
  if (gate.flags?.some((flag) => readFlag(input, flag))) return true;
  return false;
}

/** Returns the refusal text when this call needs the write grant and does not have it. */
export function declineWrite(name: string, input: ToolInput): string | undefined {
  for (const gate of WRITE_GATES) {
    if (gateCovers(gate, name) && gateApplies(gate, input)) return gate.message;
  }
  return undefined;
}

/** Returns the refusal text when this call needs a person's confirmation. */
export function declineConfirm(name: string, input: ToolInput): string | undefined {
  for (const gate of CONFIRM_GATES) {
    if (!toolMatches(gate.tool, name)) continue;
    const action = readString(input, "action");
    if (gate.actions?.length && (action === undefined || !gate.actions.includes(action))) continue;
    if (!readFlag(input, gate.flag)) return gate.message;
  }
  return undefined;
}

export interface ToolCatalogEntry {
  name: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  inputSchema?: Record<string, unknown>;
}

export interface ToolDeclaration {
  tool: string;
  policy: CoveragePolicy;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  openWorldHint: boolean;
  /** Actions declared by the tool schema. */
  actions: string[];
  /** Actions that need the write grant. Empty with policy=write means every call. */
  writeActions: string[];
  /** Boolean arguments that need the write grant when true. */
  writeFlags: string[];
  /** Actions that additionally need confirm=true. */
  confirmActions: string[];
  /** True when every call needs confirm=true. */
  confirmAlways: boolean;
}

export interface CoverageManifest {
  version: 1;
  server: "oc-pilot";
  serverVersion: string;
  /** The server runs read-only unless it was started with --allow-write. */
  readOnlyByDefault: boolean;
  tools: ToolDeclaration[];
  /**
   * Tools exposed by the default compact MCP profile. The rest require
   * --mcp-profile=full, so a firewall can tell "not allowed" from "not loaded".
   */
  compactTools: string[];
  digest: string;
}

function schemaActions(entry: ToolCatalogEntry): string[] {
  const properties = entry.inputSchema?.["properties"];
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return [];
  const action = (properties as Record<string, unknown>)["action"];
  if (!action || typeof action !== "object" || Array.isArray(action)) return [];
  const values = (action as Record<string, unknown>)["enum"];
  if (!Array.isArray(values)) return [];
  return values.filter((value): value is string => typeof value === "string");
}

/** Derives one declaration from the catalog entry and the gate tables above. */
export function declareTool(entry: ToolCatalogEntry): ToolDeclaration {
  const gates = WRITE_GATES.filter((gate) => gateCovers(gate, entry.name));
  const confirms = CONFIRM_GATES.filter((gate) => toolMatches(gate.tool, entry.name));
  const unconditional = gates.some((gate) => !gate.match && !gate.actions?.length && !gate.flags?.length);
  const policy: CoveragePolicy = gates.length === 0 ? "read" : unconditional ? "write" : "mixed";
  const writeActions = new Set<string>();
  const writeFlags = new Set<string>();
  for (const gate of gates) {
    for (const action of gate.actions ?? []) writeActions.add(action);
    for (const flag of gate.flags ?? []) writeFlags.add(flag);
  }
  const confirmActions = new Set<string>();
  let confirmAlways = false;
  for (const gate of confirms) {
    if (gate.actions?.length) {
      for (const action of gate.actions) confirmActions.add(action);
    } else {
      confirmAlways = true;
    }
  }
  return {
    tool: entry.name,
    policy,
    readOnlyHint: entry.annotations?.readOnlyHint === true,
    destructiveHint: entry.annotations?.destructiveHint === true,
    openWorldHint: entry.annotations?.openWorldHint === true,
    actions: schemaActions(entry),
    writeActions: [...writeActions].sort(),
    writeFlags: [...writeFlags].sort(),
    confirmActions: [...confirmActions].sort(),
    confirmAlways,
  };
}

/** Stable JSON: sorted keys are not needed because the shape is fixed and tools are sorted. */
export function buildManifest(
  entries: readonly ToolCatalogEntry[],
  serverVersion: string,
  compactTools: readonly string[] = [],
): CoverageManifest {
  const tools = entries.map(declareTool).sort((a, b) => a.tool.localeCompare(b.tool));
  const compact = [...compactTools].sort();
  const digest = createHash("sha256")
    .update(JSON.stringify({ version: 1, server: "oc-pilot", tools, compactTools: compact }))
    .digest("hex");
  return {
    version: 1,
    server: "oc-pilot",
    serverVersion,
    readOnlyByDefault: true,
    tools,
    compactTools: compact,
    digest: `sha256:${digest}`,
  };
}

export interface CoverageDrift {
  problems: string[];
}

/**
 * Cross-checks the gate tables against the tool catalog and the annotations.
 * A stale gate, a typo or an annotation that hides an unconditional writer is
 * exactly the drift an external firewall cannot detect on its own.
 */
export function checkCoverage(
  entries: readonly ToolCatalogEntry[],
  gates: readonly WriteGate[] = WRITE_GATES,
  confirms: readonly ConfirmGate[] = CONFIRM_GATES,
): CoverageDrift {
  const problems: string[] = [];
  const names = new Set(entries.map((entry) => entry.name));
  for (const gate of gates) {
    if (gate.tools?.length) {
      for (const name of gate.tools) {
        if (!names.has(name)) problems.push(`write gate names unknown tool: ${name}`);
      }
      continue;
    }
    const matched = gate.tool.endsWith("*")
      ? entries.some((entry) => toolMatches(gate.tool, entry.name))
      : names.has(gate.tool);
    if (!matched) problems.push(`write gate names unknown tool: ${gate.tool}`);
  }
  for (const gate of confirms) {
    if (!names.has(gate.tool)) problems.push(`confirm gate names unknown tool: ${gate.tool}`);
    else if (gate.actions?.length) {
      const declared = schemaActions(entries.find((entry) => entry.name === gate.tool) as ToolCatalogEntry);
      for (const action of gate.actions) {
        if (!declared.includes(action)) {
          problems.push(`confirm gate names unknown action: ${gate.tool} ${action}`);
        }
      }
    }
  }
  for (const entry of entries) {
    const unconditional = gates.some(
      (gate) => gateCovers(gate, entry.name) && !gate.match && !gate.actions?.length && !gate.flags?.length,
    );
    if (unconditional && entry.annotations?.readOnlyHint === true) {
      problems.push(`tool ${entry.name} always needs --allow-write but is declared readOnlyHint`);
    }
    for (const gate of gates) {
      if (!gateCovers(gate, entry.name)) continue;
      const declared = schemaActions(entry);
      for (const action of gate.actions ?? []) {
        if (declared.length > 0 && !declared.includes(action)) {
          problems.push(`write gate names unknown action: ${entry.name} ${action}`);
        }
      }
    }
  }
  return { problems };
}

export interface ExternalDeclaration {
  server?: string;
  digest?: string;
  tools: Array<{ tool: string; policy: CoveragePolicy }>;
}

/**
 * Reads a declaration in either shape a firewall may keep: this command's own
 * `tools` array (from `guard --json`) or a plain map of tool name to policy.
 */
export function parseDeclaration(value: unknown): ExternalDeclaration {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("declaration must be a JSON object");
  }
  const record = value as Record<string, unknown>;
  const raw = record["tools"];
  const tools = new Map<string, CoveragePolicy>();
  const add = (tool: string, policy: unknown): void => {
    if (policy !== "read" && policy !== "mixed" && policy !== "write") {
      throw new Error(`unknown policy for ${tool}: ${String(policy)}`);
    }
    tools.set(tool, policy);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error("each tool declaration must be an object");
      }
      const entry = item as Record<string, unknown>;
      if (typeof entry["tool"] !== "string" || !entry["tool"]) {
        throw new Error("tool declaration without a name");
      }
      add(entry["tool"], entry["policy"]);
    }
  } else if (raw && typeof raw === "object") {
    for (const [tool, policy] of Object.entries(raw as Record<string, unknown>)) add(tool, policy);
  } else {
    throw new Error("declaration needs a tools array or a tools object");
  }
  if (tools.size === 0) throw new Error("declaration covers no tools");
  const server = typeof record["server"] === "string" ? record["server"] : undefined;
  const digest = typeof record["digest"] === "string" ? record["digest"] : undefined;
  return { server, digest, tools: [...tools].map(([tool, policy]) => ({ tool, policy })) };
}

export interface DeclarationCheck {
  ok: boolean;
  checked: number;
  errors: string[];
  warnings: string[];
  digest?: { declared: string; expected: string; ok: boolean };
}

/**
 * Compares an external declaration with the manifest derived from the gates.
 * Declaring a writer as read is an error: a firewall would let it through.
 * Declaring a read-only tool as mixed or write is only a warning: it is stricter.
 */
export function checkDeclaration(declaration: ExternalDeclaration, manifest: CoverageManifest): DeclarationCheck {
  const expected = new Map(manifest.tools.map((tool) => [tool.tool, tool]));
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const item of declaration.tools) {
    const actual = expected.get(item.tool);
    if (!actual) {
      errors.push(`unknown tool: ${item.tool}`);
      continue;
    }
    if (item.policy === actual.policy) continue;
    if (item.policy === "read") {
      errors.push(`${item.tool}: declared read but the server requires --allow-write (${actual.policy})`);
    } else if (actual.policy === "read") {
      warnings.push(`${item.tool}: declared ${item.policy} but every call is safe (read)`);
    } else {
      warnings.push(`${item.tool}: declared ${item.policy} but the server policy is ${actual.policy}`);
    }
  }
  const covered = new Set(declaration.tools.map((item) => item.tool));
  const missing = manifest.tools.filter((tool) => !covered.has(tool.tool)).map((tool) => tool.tool);
  if (missing.length > 0) {
    const preview = missing.slice(0, 5).join(", ");
    warnings.push(`not declared: ${missing.length} tool(s): ${preview}${missing.length > 5 ? ", …" : ""}`);
  }
  let digest: DeclarationCheck["digest"];
  if (declaration.digest) {
    const ok = declaration.digest === manifest.digest;
    digest = { declared: declaration.digest, expected: manifest.digest, ok };
    if (!ok) errors.push(`digest mismatch: declared ${declaration.digest}, expected ${manifest.digest}`);
  }
  return { ok: errors.length === 0, checked: declaration.tools.length, errors, warnings, digest };
}
