import { resolve } from "node:path";
import { PilotError } from "../core/errors.js";
import { log } from "../core/log.js";
import { parseCommandArgs, type OptionSpec } from "../core/options.js";
import { asBoolean, asString } from "../core/parse.js";
import { prepareMcpSetup, writeMcpSetup, type ClientPlan } from "../core/setup.js";

const OPTIONS: OptionSpec = {
  cwd: { type: "string", short: "C" },
  client: { type: "string", multiple: true },
  all: { type: "boolean" },
  global: { type: "boolean" },
  print: { type: "boolean" },
  force: { type: "boolean" },
  local: { type: "boolean" },
  npx: { type: "boolean" },
  "allow-write": { type: "boolean" },
  "server-command": { type: "string" },
  http: { type: "string" },
  token: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
};

const HELP = `Usage:
  oc-pilot setup [options]

Install the oc-pilot MCP server into agent CLIs by writing their native
configuration files. Existing settings and other MCP servers are preserved.

Options:
  -C, --cwd <dir>            Project directory (default: current)
      --client <name>        claude, cursor, opencode, codex, gemini, vscode, windsurf, zcode, agents
                             Repeatable. Default: auto-detect installed clients
      --all                  Configure every supported client
      --global               Write user-level config instead of project config
      --print                Print configs without writing files
      --local                Use this installation (node + dist/mcp.js)
      --npx                  Use npx -y oc-pilot@<version> mcp instead of a local path
      --allow-write          Allow the agent to apply patches and run tests
      --server-command <cmd> Override the MCP command, e.g. oc-pilot-mcp
      --http <url>           Use a remote Streamable HTTP MCP endpoint
      --token <value>        Enable bearer auth via OC_PILOT_MCP_TOKEN (value is not stored)
      --force                Back up and replace an invalid JSON config
      --json                 Machine-readable result
  -h, --help                 Show this help

Examples:
  npx -y oc-pilot setup
  npx -y oc-pilot setup --all --local
  npx -y oc-pilot setup --client claude --client cursor
  npx -y oc-pilot setup --client claude --local --allow-write
  npx -y oc-pilot setup --http https://oc-pilot.example.com/mcp --token "$OC_PILOT_MCP_TOKEN"
`;

function strings(values: Record<string, unknown>, key: string): string[] {
  const value = values[key];
  if (value === undefined) return [];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") return [value];
  throw new PilotError(`--${key} expects a value`, { exitCode: 2 });
}

function printPlan(plan: ClientPlan): void {
  process.stdout.write(`\n# ${plan.name} -> ${plan.path}\n`);
  if (plan.format === "toml") {
    process.stdout.write(plan.toml ?? "");
  } else {
    process.stdout.write(`${JSON.stringify(plan.config, null, 2)}\n`);
  }
}

export async function runSetup(argv: string[]): Promise<number> {
  const { values } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const inputDir = asString(values, "cwd");
  const cwd = inputDir ? resolve(process.cwd(), inputDir) : process.cwd();
  const http = asString(values, "http");
  const force = asBoolean(values, "force");
  const plans = prepareMcpSetup(cwd, strings(values, "client"), asBoolean(values, "all"), {
    global: asBoolean(values, "global"),
    local: asBoolean(values, "local"),
    npx: asBoolean(values, "npx"),
    allowWrite: asBoolean(values, "allow-write"),
    serverCommand: asString(values, "server-command"),
    http,
    token: asString(values, "token") ?? process.env.OC_PILOT_MCP_TOKEN,
    force,
  });

  if (asBoolean(values, "print")) {
    if (asBoolean(values, "json")) {
      process.stdout.write(`${JSON.stringify({ cwd, clients: plans }, null, 2)}\n`);
    } else {
      for (const plan of plans) printPlan(plan);
    }
    return 0;
  }

  writeMcpSetup(plans, force);

  if (asBoolean(values, "json")) {
    process.stdout.write(`${JSON.stringify({
      cwd,
      transport: http ? "http" : "stdio",
      clients: plans.map((plan) => ({ id: plan.id, name: plan.name, path: plan.path })),
    }, null, 2)}\n`);
    return 0;
  }

  log.success(`oc-pilot MCP configured for ${plans.length} client(s).`);
  for (const plan of plans) log.detail(`${plan.name}: ${plan.path}`);
  if (http) {
    log.detail(`Remote endpoint: ${http}`);
  } else {
    log.detail("Restart the client or reload its MCP servers, then ask it to call review or scan.");
  }
  return 0;
}
