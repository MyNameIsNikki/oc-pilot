import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { CommandContext } from "../types.js";
import {
  DEFAULT_API_KEY_ENV,
  isLoopbackUrl,
  normalizeBaseUrl,
} from "./engine.js";
import { detectTestCommand } from "./project.js";
import { cacheStats, pruneCache } from "./cache.js";
import { parseBinaryVersion, readBinaryVersion, resolveHookBinary, resolveHooksDir } from "./hooks.js";
import { VERSION } from "../version.js";

type Status = "ok" | "warn" | "error" | "info";

interface Check {
  id: string;
  status: Status;
  title: string;
  detail?: string;
  fix?: string;
  items?: string[];
}

interface DoctorReport {
  version: string;
  cwd: string;
  configPath: string | null;
  engine: string;
  checks: Check[];
  summary: { ok: number; warn: number; error: number; info: number };
}

interface DoctorOptions {
  fix: boolean;
  hookMarker: string;
  refreshHook: (cwd: string, kind: "pre-commit" | "pre-push") => void;
}

function major(version: string): number {
  return Number(version.replace(/^v/, "").split(".")[0]);
}

function findExecutable(name: string): string | undefined {
  const path = process.env.PATH;
  if (!path) return undefined;
  const extensions = process.platform === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  for (const directory of path.split(process.platform === "win32" ? ";" : ":")) {
    if (!directory) continue;
    for (const extension of extensions) {
      const candidate = join(directory, `${name}${extension}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

function readJson(path: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function objectAt(root: Record<string, unknown> | undefined, key: string): Record<string, unknown> | undefined {
  const value = root?.[key];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function mcpClients(cwd: string): string[] {
  const clients: string[] = [];
  const home = homedir();
  const projectChecks: Array<[string, string, string[]]> = [
    ["Claude Code", join(cwd, ".mcp.json"), ["mcpServers"]],
    ["Cursor", join(cwd, ".cursor", "mcp.json"), ["mcpServers"]],
    ["Gemini CLI", join(cwd, ".gemini", "settings.json"), ["mcpServers"]],
    ["VS Code", join(cwd, ".vscode", "mcp.json"), ["servers"]],
    ["Generic .agents", join(cwd, ".agents", "mcp.json"), ["mcpServers"]],
  ];
  for (const [name, path, keys] of projectChecks) {
    const root = existsSync(path) ? readJson(path) : undefined;
    if (keys.some((key) => Boolean(objectAt(root, key)?.["oc-pilot"]))) clients.push(name);
  }

  const openCodeProject = [join(cwd, "opencode.json"), join(cwd, ".opencode", "opencode.json")];
  for (const path of openCodeProject) {
    const root = existsSync(path) ? readJson(path) : undefined;
    if (objectAt(objectAt(root, "mcp"), "servers")?.["oc-pilot"]) {
      clients.push("OpenCode");
      break;
    }
  }

  const zcodeProject = join(cwd, ".zcode", "config.json");
  const zcodeRoot = existsSync(zcodeProject) ? readJson(zcodeProject) : undefined;
  if (objectAt(objectAt(zcodeRoot, "mcp"), "servers")?.["oc-pilot"]) clients.push("ZCode");

  if (!clients.includes("ZCode")) {
    const zcodeGlobal = join(home, ".zcode", "cli", "config.json");
    const zcodeGlobalRoot = existsSync(zcodeGlobal) ? readJson(zcodeGlobal) : undefined;
    if (objectAt(objectAt(zcodeGlobalRoot, "mcp"), "servers")?.["oc-pilot"]) clients.push("ZCode");
  }

  const globalChecks: Array<[string, string, string[]]> = [
    ["Claude Code", join(home, ".claude.json"), ["mcpServers"]],
    ["Gemini CLI", join(home, ".gemini", "settings.json"), ["mcpServers"]],
    ["Windsurf", join(home, ".codeium", "windsurf", "mcp_config.json"), ["mcpServers"]],
    ["Generic .agents", join(home, ".agents", "mcp.json"), ["mcpServers"]],
  ];
  for (const [name, path, keys] of globalChecks) {
    if (clients.includes(name)) continue;
    const root = existsSync(path) ? readJson(path) : undefined;
    if (keys.some((key) => Boolean(objectAt(root, key)?.["oc-pilot"]))) clients.push(name);
  }

  const codex = join(home, ".codex", "config.toml");
  if (existsSync(codex)) {
    try {
      if (/\[mcp_servers\.oc[_-]pilot\]/.test(readFileSync(codex, "utf8"))) clients.push("Codex");
    } catch {
      // Ignore an unreadable config.
    }
  }
  return [...new Set(clients)];
}

export type McpTransport = "stdio" | "http" | "unknown";

export interface McpInventoryEntry {
  client: string;
  server: string;
  source: string;
  transport: McpTransport;
  /** true/false for oc-pilot entries; null for other servers, whose write surface is unknown. */
  write: boolean | null;
  reason: string;
}

const OC_PILOT_NAME = /^oc[-_]pilot/i;

function classifyOcPilot(name: string, haystack: string): { write: boolean | null; reason: string } {
  if (!OC_PILOT_NAME.test(name)) return { write: null, reason: "no coverage declaration" };
  const readOnlyFlag = /--read-only(\s|$|"|')/.test(haystack);
  const allowWrite = /--allow-write(\s|$|"|')/.test(haystack);
  if (readOnlyFlag && allowWrite) return { write: null, reason: "invalid: --read-only and --allow-write are mutually exclusive" };
  if (readOnlyFlag) return { write: false, reason: "--read-only" };
  if (allowWrite) return { write: true, reason: "--allow-write" };
  const disabled = /OC_PILOT_MCP_READ_ONLY\s*[:=]\s*"?false/i.test(haystack);
  if (disabled) return { write: true, reason: "OC_PILOT_MCP_READ_ONLY=false" };
  return { write: false, reason: "read-only default" };
}

function mcpJsonServer(client: string, name: string, source: string, raw: unknown): McpInventoryEntry {
  const entry = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const command = typeof entry.command === "string" ? entry.command : "";
  const args = Array.isArray(entry.args) ? entry.args.filter((value): value is string => typeof value === "string") : [];
  const url = typeof entry.url === "string" ? entry.url : "";
  const env = entry.env && typeof entry.env === "object" && !Array.isArray(entry.env) ? JSON.stringify(entry.env) : "";
  const transport: McpTransport = url ? "http" : command || args.length > 0 ? "stdio" : "unknown";
  const { write, reason } = classifyOcPilot(name, [command, ...args, env].join(" "));
  return { client, server: name, source, transport, write, reason };
}

function collectMcpServers(
  client: string,
  source: string,
  root: Record<string, unknown> | undefined,
  keys: string[],
  entries: McpInventoryEntry[],
): void {
  for (const key of keys) {
    const servers = objectAt(root, key);
    if (!servers) continue;
    for (const [name, raw] of Object.entries(servers)) entries.push(mcpJsonServer(client, name, source, raw));
    return;
  }
}

function tomlSections(text: string): Array<{ header: string; body: string }> {
  const sections: Array<{ header: string; body: string }> = [];
  let current: { header: string; body: string } | undefined;
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (header) {
      current = { header: header[1]!.trim(), body: "" };
      sections.push(current);
    } else if (current) {
      current.body += `${line}\n`;
    }
  }
  return sections;
}

function codexMcpServers(source: string, text: string): McpInventoryEntry[] {
  const servers = new Map<string, { body: string; env: string }>();
  for (const section of tomlSections(text)) {
    const env = /^mcp_servers\.(.+)\.env$/.exec(section.header);
    const plain = /^mcp_servers\.(.+)$/.exec(section.header);
    const name = env?.[1] ?? plain?.[1];
    if (!name) continue;
    const current = servers.get(name) ?? { body: "", env: "" };
    if (env) current.env += `${section.body}\n`;
    else current.body += `${section.body}\n`;
    servers.set(name, current);
  }
  const entries: McpInventoryEntry[] = [];
  for (const [name, value] of servers) {
    const command = /^\s*command\s*=\s*"([^"]*)"/m.exec(value.body)?.[1] ?? "";
    const argsBlock = /^\s*args\s*=\s*\[([\s\S]*?)\]/m.exec(value.body)?.[1] ?? "";
    const args = [...argsBlock.matchAll(/"([^"]*)"/g)].map((match) => match[1]!);
    const { write, reason } = classifyOcPilot(name, [value.body, value.env].join(" "));
    entries.push({
      client: "Codex",
      server: name,
      source,
      transport: command || args.length > 0 ? "stdio" : "unknown",
      write,
      reason,
    });
  }
  return entries;
}

/** Lists MCP servers in every supported client config and whether oc-pilot entries can write. */
export function mcpInventory(cwd: string): McpInventoryEntry[] {
  const home = homedir();
  const entries: McpInventoryEntry[] = [];
  const jsonConfigs: Array<[string, string, string[]]> = [
    ["Claude Code", join(cwd, ".mcp.json"), ["mcpServers"]],
    ["Cursor", join(cwd, ".cursor", "mcp.json"), ["mcpServers"]],
    ["Gemini CLI", join(cwd, ".gemini", "settings.json"), ["mcpServers"]],
    ["VS Code", join(cwd, ".vscode", "mcp.json"), ["servers"]],
    ["Generic .agents", join(cwd, ".agents", "mcp.json"), ["mcpServers"]],
    ["Claude Code", join(home, ".claude.json"), ["mcpServers"]],
    ["Gemini CLI", join(home, ".gemini", "settings.json"), ["mcpServers"]],
    ["Windsurf", join(home, ".codeium", "windsurf", "mcp_config.json"), ["mcpServers"]],
    ["Generic .agents", join(home, ".agents", "mcp.json"), ["mcpServers"]],
  ];
  for (const [client, path, keys] of jsonConfigs) {
    if (!existsSync(path)) continue;
    collectMcpServers(client, path, readJson(path), keys, entries);
  }

  const nestedConfigs: Array<[string, string]> = [
    ["OpenCode", join(cwd, "opencode.json")],
    ["OpenCode", join(cwd, ".opencode", "opencode.json")],
    ["ZCode", join(cwd, ".zcode", "config.json")],
    ["ZCode", join(home, ".zcode", "cli", "config.json")],
  ];
  for (const [client, path] of nestedConfigs) {
    if (!existsSync(path)) continue;
    const servers = objectAt(objectAt(readJson(path), "mcp"), "servers");
    if (!servers) continue;
    for (const [name, raw] of Object.entries(servers)) entries.push(mcpJsonServer(client, name, path, raw));
  }

  const codex = join(home, ".codex", "config.toml");
  if (existsSync(codex)) {
    try {
      entries.push(...codexMcpServers(codex, readFileSync(codex, "utf8")));
    } catch {
      // Ignore an unreadable config.
    }
  }
  return entries;
}

export function describeMcpEntry(entry: McpInventoryEntry): string {
  const state =
    entry.write === null
      ? "unknown write surface (no coverage declaration)"
      : entry.write
        ? `WRITE ENABLED (${entry.reason})`
        : "read-only";
  return `${entry.client} · ${entry.server} — ${state}, ${entry.transport}`;
}

function checkEngine(ctx: CommandContext): Check[] {
  const checks: Check[] = [];
  const engine = ctx.config.engine;
  if (engine === "opencode") {
    const executable = findExecutable("opencode");
    if (!executable) {
      checks.push({
        id: "engine",
        status: "error",
        title: "OpenCode CLI not found",
        detail: "The default engine runs reviews through OpenCode.",
        fix: "npm install -g opencode-ai && opencode auth list",
      });
    } else {
      const version = readBinaryVersion(executable);
      checks.push({
        id: "engine",
        status: version ? "ok" : "warn",
        title: version ? `OpenCode ${version}` : "OpenCode found but --version failed",
        detail: executable,
        fix: version ? undefined : "Run `opencode --version` manually and check the installation.",
      });
    }
    if (!ctx.config.model) {
      checks.push({
        id: "model",
        status: "info",
        title: "No explicit model",
        detail: "OpenCode will use its configured default model. Set --model or model in .oc-pilot.json for reproducibility.",
      });
    } else {
      checks.push({ id: "model", status: "ok", title: `Model: ${ctx.config.model}` });
    }
    return checks;
  }

  const baseUrl = normalizeBaseUrl(ctx.config.baseUrl);
  if (!ctx.config.model) {
    checks.push({
      id: "model",
      status: "error",
      title: "No model for engine=openai",
      detail: "The OpenAI-compatible engine needs a concrete model name.",
      fix: "oc-pilot doctor --model deepseek-chat, or set model in .oc-pilot.json",
    });
  } else {
    checks.push({ id: "model", status: "ok", title: `Model: ${ctx.config.model}` });
  }

  const envName = ctx.config.apiKeyEnv?.trim() || DEFAULT_API_KEY_ENV;
  let key = process.env[envName]?.trim();
  if (!key && envName === DEFAULT_API_KEY_ENV) key = process.env.OPENAI_API_KEY?.trim();
  if (!key && !isLoopbackUrl(baseUrl)) {
    checks.push({
      id: "credentials",
      status: "error",
      title: `API key is not set (${envName})`,
      detail: "Remote OpenAI-compatible endpoints require a bearer token.",
      fix: `export ${envName}=...  (PowerShell: $env:${envName}="...")`,
    });
  } else {
    checks.push({
      id: "credentials",
      status: "ok",
      title: key ? `API key is set (${envName})` : "Local endpoint without an API key",
      detail: baseUrl,
    });
  }
  if (baseUrl.startsWith("http://") && !isLoopbackUrl(baseUrl)) {
    checks.push({
      id: "transport",
      status: "warn",
      title: "Plain HTTP endpoint",
      detail: "The API key and source code travel unencrypted. Use HTTPS or a trusted tunnel.",
    });
  } else {
    checks.push({ id: "transport", status: "ok", title: `Endpoint: ${baseUrl}` });
  }
  return checks;
}

function checkGit(cwd: string): Check[] {
  const version = readBinaryVersion("git");
  if (!version) {
    return [
      {
        id: "git",
        status: "error",
        title: "git not found",
        detail: "Diff collection and fix/test workflows need git.",
        fix: "Install git and reopen the terminal.",
      },
    ];
  }
  const inside = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd,
    encoding: "utf8",
    timeout: 10_000,
    windowsHide: true,
  });
  const inRepo = inside.status === 0 && inside.stdout.trim() === "true";
  return [
    { id: "git", status: "ok", title: version },
    {
      id: "repository",
      status: inRepo ? "ok" : "warn",
      title: inRepo ? "Inside a git repository" : "Not a git repository",
      detail: inRepo
        ? "Diff collection, review and fix use the repository history."
        : "review and fix can still work with --diff, but normal diff collection needs git.",
      fix: inRepo ? undefined : "git init",
    },
  ];
}

function checkHooks(cwd: string, { fix, hookMarker, refreshHook }: DoctorOptions): Check[] {
  const checks: Check[] = [];
  let hooksDir: string | undefined;
  try {
    hooksDir = resolveHooksDir(cwd);
  } catch {
    hooksDir = undefined;
  }
  if (!hooksDir) {
    checks.push({
      id: "hooks",
      status: "info",
      title: "Git hooks directory not found",
      detail: "Not a git repository or git is unavailable.",
    });
    return checks;
  }

  let sawAnyHook = false;
  const managed: Array<{ kind: string; path: string }> = [];
  for (const kind of ["pre-commit", "pre-push"] as const) {
    const hookPath = join(hooksDir, kind);
    if (!existsSync(hookPath)) continue;
    sawAnyHook = true;
    let content = "";
    try {
      content = readFileSync(hookPath, "utf8");
    } catch {
      // Unreadable hook: treat as foreign.
    }
    if (content.includes(hookMarker)) {
      managed.push({ kind, path: hookPath });
      continue;
    }
    if (content.includes("oc-pilot hook")) {
      if (fix) {
        refreshHook(cwd, kind);
        checks.push({
          id: "hooks",
          status: "ok",
          title: `${kind} hook refreshed to the current format`,
          detail: hookPath,
        });
      } else {
        checks.push({
          id: "hooks",
          status: "warn",
          title: `${kind} hook uses an outdated oc-pilot format`,
          detail: hookPath,
          fix: "oc-pilot doctor --fix",
        });
      }
      continue;
    }
    checks.push({
      id: "hooks",
      status: "warn",
      title: `${kind} hook belongs to another tool`,
      detail: hookPath,
      fix: "oc-pilot install-hook --force (backs up the existing hook)",
    });
  }

  if (managed.length > 0) {
    const binary = resolveHookBinary(cwd);
    const paths = managed.map((hook) => hook.path).join(", ");
    if (!binary) {
      checks.push({
        id: "hooks",
        status: "warn",
        title: "oc-pilot binary not found for the installed hooks",
        detail: `${paths}. The hook will skip its check. Set OC_PILOT_BIN or install oc-pilot.`,
        fix: "npm install -g oc-pilot (or set OC_PILOT_BIN)",
      });
    } else {
      const reported = readBinaryVersion(binary);
      const actual = parseBinaryVersion(reported);
      if (!actual) {
        checks.push({
          id: "hooks",
          status: "warn",
          title: "oc-pilot binary version could not be determined",
          detail: `${binary} --version failed or returned an unknown format. Managed hooks: ${paths}.`,
          fix: "npm install -g oc-pilot (or set OC_PILOT_BIN)",
        });
      } else if (actual !== VERSION) {
        checks.push({
          id: "hooks",
          status: "warn",
          title: `hook uses oc-pilot ${actual}, current is ${VERSION}`,
          detail: `Resolved binary: ${binary} (reports ${reported}). Managed hooks: ${paths}.`,
          fix: "npm install -g oc-pilot (or set OC_PILOT_BIN)",
        });
      } else {
        for (const hook of managed) {
          checks.push({
            id: "hooks",
            status: "ok",
            title: `${hook.kind} hook: oc-pilot (managed)`,
            detail: hook.path,
          });
        }
      }
    }
  }

  if (!sawAnyHook) {
    checks.push({
      id: "hooks",
      status: "info",
      title: "oc-pilot hooks are not installed",
      detail: "Optional: a pre-commit preflight gate and a pre-push review.",
      fix: "oc-pilot install-hook",
    });
  }
  return checks;
}

function checkCache(cwd: string, fix: boolean): Check[] {
  const stats = cacheStats(cwd);
  if (!stats) {
    return [
      {
        id: "cache",
        status: "info",
        title: "Response cache disabled",
        detail: "The cache lives in .git/oc-pilot/cache and requires a git repository.",
      },
    ];
  }

  if (fix && stats.expired > 0) {
    const removed = pruneCache(cwd);
    return [
      {
        id: "cache",
        status: "ok",
        title: `Response cache: pruned ${removed} expired ${removed === 1 ? "entry" : "entries"}`,
        detail: `${Math.max(stats.entries - removed, 0)} entries left in .git/oc-pilot/cache`,
      },
    ];
  }

  if (stats.expired > 0) {
    return [
      {
        id: "cache",
        status: "warn",
        title: `Response cache: ${stats.expired} expired ${stats.expired === 1 ? "entry" : "entries"}`,
        detail: `${stats.entries} entries, ${Math.round(stats.bytes / 1024)} KB in .git/oc-pilot/cache`,
        fix: "oc-pilot doctor --fix",
      },
    ];
  }

  if (stats.entries === 0) {
    return [
      {
        id: "cache",
        status: "info",
        title: "Response cache is empty",
        detail: "engine=openai responses are cached in .git/oc-pilot/cache.",
      },
    ];
  }

  return [
    {
      id: "cache",
      status: "ok",
      title: `Response cache: ${stats.entries} entries`,
      detail: `${Math.round(stats.bytes / 1024)} KB in .git/oc-pilot/cache`,
    },
  ];
}

export function diagnoseSetup(ctx: CommandContext, options: DoctorOptions): DoctorReport {
  const checks: Check[] = [];

  const nodeMajor = major(process.versions.node);
  checks.push({
    id: "node",
    status: nodeMajor >= 22 ? "ok" : "error",
    title: `Node.js v${process.versions.node}`,
    detail: nodeMajor >= 22 ? undefined : "Node.js 22 or newer is required.",
    fix: nodeMajor >= 22 ? undefined : "Install Node.js 22+ from https://nodejs.org",
  });

  checks.push({
    id: "config",
    status: "ok",
    title: ctx.configPath ? `Config: ${ctx.configPath}` : "Config: built-in defaults",
    detail: ctx.configPath ? undefined : "Run `oc-pilot init` to create .oc-pilot.json.",
  });

  checks.push(...checkEngine(ctx));
  checks.push(...checkGit(ctx.cwd));

  const detected = detectTestCommand(ctx.cwd);
  checks.push({
    id: "tests",
    status: detected ? "ok" : "info",
    title: detected ? `Test command: ${detected.command}` : "Test command not detected",
    detail: detected ? detected.source : "test-fix and fix --apply may need --command.",
  });

  const clients = mcpClients(ctx.cwd);
  const inventory = mcpInventory(ctx.cwd);
  const writeCapable = inventory.filter((entry) => entry.write === true);
  const configured = clients.length > 0;
  const readOnly = configured && writeCapable.length === 0 && inventory.length > 0;
  checks.push({
    id: "mcp",
    status: configured ? (writeCapable.length > 0 ? "warn" : "ok") : inventory.length > 0 ? "info" : "warn",
    title: configured
      ? `MCP configured: ${clients.join(", ")}${writeCapable.length > 0 ? ` · ${writeCapable.length} write-capable` : readOnly ? " · read-only" : ""}`
      : inventory.length > 0
        ? `MCP: oc-pilot is not configured · ${inventory.length} other server(s)`
        : "MCP is not configured for a detected client",
    detail: configured
      ? writeCapable.length > 0
        ? "Write-capable oc-pilot entries can change files, so a Guard-style firewall would hold their write tools."
        : "Write tools stay blocked until --allow-write; servers without a coverage declaration are listed as unknown."
      : inventory.length > 0
        ? "Other servers are listed with unknown write surfaces, so no guard can judge them until they declare coverage."
        : "Optional, but this is how other agents call oc-pilot.",
    fix: !configured
      ? "oc-pilot setup --all"
      : writeCapable.length > 0
        ? "Remove --allow-write (or OC_PILOT_MCP_READ_ONLY=false) from the client config."
        : undefined,
    items: inventory.length > 0 ? inventory.map(describeMcpEntry) : undefined,
  });

  const rules = join(ctx.cwd, ".oc-pilot", "rules.md");
  checks.push({
    id: "rules",
    status: existsSync(rules) ? "ok" : "info",
    title: existsSync(rules) ? "Project rules found" : "No project rules (optional)",
    detail: existsSync(rules) ? rules : "Add .oc-pilot/rules.md to teach the reviewer your conventions.",
  });

  checks.push(...checkHooks(ctx.cwd, options));
  checks.push(...checkCache(ctx.cwd, options.fix));

  const summary = {
    ok: checks.filter((check) => check.status === "ok").length,
    warn: checks.filter((check) => check.status === "warn").length,
    error: checks.filter((check) => check.status === "error").length,
    info: checks.filter((check) => check.status === "info").length,
  };
  return {
    version: VERSION,
    cwd: ctx.cwd,
    configPath: ctx.configPath ?? null,
    engine: ctx.config.engine,
    checks,
    summary,
  };
}
