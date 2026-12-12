import { diagnoseSetup } from "../core/doctor.js";
import { parseCommandArgs, resolveContext, withCommon, type OptionSpec } from "../core/options.js";
import { asBoolean } from "../core/parse.js";
import { HOOK_MARKER, installHook } from "./install-hook.js";

export { versionInvocation } from "../core/hooks.js";

const OPTIONS: OptionSpec = withCommon({
  fix: { type: "boolean" },
});

const HELP = `Usage:
  oc-pilot doctor [options]

Checks the local setup without calling a model: Node.js, git, the selected
engine, credentials, test discovery, MCP client configuration, git hooks,
and the response cache.

Options:
  -C, --cwd <dir>       Project directory (default: current)
      --config <path>   Path to .oc-pilot.json
      --engine <name>   Check this engine: opencode or openai
      --base-url <url>  OpenAI-compatible base URL
      --api-key-env <n> Environment variable that stores the API key
  -m, --model <id>      Model to verify in the selected engine
      --strict          Exit 1 on warnings as well as errors
      --fix             Refresh outdated oc-pilot hooks and prune expired cache
      --json            Machine-readable report
  -h, --help            Show this help

Examples:
  oc-pilot doctor
  oc-pilot doctor --engine openai --model deepseek-chat
  oc-pilot doctor --fix
  oc-pilot doctor --json
`;

export async function runDoctor(argv: string[]): Promise<number> {
  const { values } = parseCommandArgs(argv, OPTIONS);
  if (asBoolean(values, "help")) {
    process.stdout.write(HELP);
    return 0;
  }

  const ctx = resolveContext(values);
  const report = diagnoseSetup(ctx, {
    fix: asBoolean(values, "fix"),
    hookMarker: HOOK_MARKER,
    refreshHook: (cwd, kind) => {
      // Force backs up the outdated managed hook before rewriting it.
      installHook(cwd, kind, true);
    },
  });
  const { checks, summary, version } = report;

  if (ctx.flags.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`oc-pilot doctor ${version}\n\n`);
    for (const check of checks) {
      const icon = check.status === "ok" ? "✅" : check.status === "warn" ? "⚠️" : check.status === "error" ? "❌" : "ℹ️";
      process.stdout.write(`${icon} ${check.title}\n`);
      if (check.detail) process.stdout.write(`   ${check.detail}\n`);
      for (const item of check.items ?? []) process.stdout.write(`   • ${item}\n`);
      if (check.fix) process.stdout.write(`   fix: ${check.fix}\n`);
    }
    process.stdout.write(
      `\nSummary: ${summary.ok} ok, ${summary.warn} warning(s), ${summary.error} error(s), ${summary.info} note(s).\n`,
    );
  }

  if (summary.error > 0) return 1;
  if (ctx.flags.strict && summary.warn > 0) return 1;
  return 0;
}
