import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve as resolvePath } from "node:path";
import { test } from "node:test";
import { runDoctor, versionInvocation } from "./doctor.js";
import { describeMcpEntry, mcpInventory } from "../core/doctor.js";
import { cacheKey, cacheRoot, cacheStats } from "../core/cache.js";
import { HOOK_MARKER } from "./install-hook.js";
import { VERSION } from "../version.js";

function makeRepo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  execSync("git init", { cwd: dir, stdio: "ignore" });
  execSync("git config user.email test@example.com", { cwd: dir, stdio: "ignore" });
  execSync("git config user.name Test", { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "a.txt"), "one\n");
  execSync("git add -A", { cwd: dir, stdio: "ignore" });
  execSync("git commit -m init", { cwd: dir, stdio: "ignore" });
  return dir;
}

function hooksDir(dir: string): string {
  const raw = execSync("git rev-parse --git-path hooks", { cwd: dir }).toString().trim();
  return isAbsolute(raw) ? raw : resolvePath(dir, raw);
}

function doctorArgs(dir: string, extra: string[] = []): string[] {
  return [
    "--cwd", dir,
    "--engine", "openai",
    "--model", "test-model",
    "--base-url", "http://localhost:9/v1",
    ...extra,
  ];
}

function addLocalBinary(dir: string, version: string): void {
  const binDir = join(dir, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  if (process.platform === "win32") {
    writeFileSync(join(binDir, "oc-pilot.cmd"), `@echo oc-pilot ${version}\r\n`, "utf8");
    return;
  }
  const bin = join(binDir, "oc-pilot");
  writeFileSync(bin, `#!/bin/sh\necho "oc-pilot ${version}"\n`, "utf8");
  chmodSync(bin, 0o755);
}

test("doctor --fix refreshes an outdated oc-pilot hook", async () => {
  const dir = makeRepo("oc-pilot-doctor-hooks-");
  try {
    const hookPath = join(hooksDir(dir), "pre-commit");
    writeFileSync(hookPath, "#!/bin/sh\n# oc-pilot hook v0\nexec oc-pilot scan --staged\n", "utf8");

    const code = await runDoctor(doctorArgs(dir));
    assert.equal(code, 0);
    assert.ok(readFileSync(hookPath, "utf8").includes("# oc-pilot hook v0"), "no fix without --fix");

    const fixed = await runDoctor(doctorArgs(dir, ["--fix"]));
    assert.equal(fixed, 0);
    const content = readFileSync(hookPath, "utf8");
    assert.ok(content.includes(HOOK_MARKER));
    assert.ok(content.includes("preflight --staged"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("doctor warns when an installed managed hook cannot resolve oc-pilot", async () => {
  const dir = makeRepo("oc-pilot-doctor-hook-binary-");
  try {
    const hookPath = join(hooksDir(dir), "pre-commit");
    writeFileSync(hookPath, "#!/bin/sh\n# oc-pilot hook v2\noc-pilot preflight --staged\n", "utf8");

    const previous = process.env.OC_PILOT_BIN;
    process.env.OC_PILOT_BIN = join(dir, "missing-oc-pilot");
    const original = process.stdout.write;
    let output = "";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      output += chunk.toString();
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await runDoctor(doctorArgs(dir, ["--json"]));
      assert.equal(code, 0);
    } finally {
      process.stdout.write = original;
      if (previous === undefined) delete process.env.OC_PILOT_BIN;
      else process.env.OC_PILOT_BIN = previous;
    }

    const report = JSON.parse(output) as {
      checks: Array<{ id: string; status: string; title: string; detail?: string }>;
    };
    const warning = report.checks.find(
      (check) => check.title === "oc-pilot binary not found for the installed hooks",
    );
    assert.ok(warning);
    assert.equal(warning.status, "warn");
    assert.match(warning.detail ?? "", /OC_PILOT_BIN/);
    assert.equal(
      report.checks.filter((check) => check.id === "hooks" && check.status === "ok").length,
      0,
      "a hook without a binary must not also be reported ok",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("doctor warns when the managed hook uses another oc-pilot version", async () => {
  const dir = makeRepo("oc-pilot-doctor-hook-version-");
  try {
    const hookPath = join(hooksDir(dir), "pre-commit");
    writeFileSync(hookPath, "#!/bin/sh\n# oc-pilot hook v2\noc-pilot preflight --staged\n", "utf8");
    addLocalBinary(dir, "0.0.1");

    const original = process.stdout.write;
    let output = "";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      output += chunk.toString();
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await runDoctor(doctorArgs(dir, ["--json"]));
      assert.equal(code, 0);
    } finally {
      process.stdout.write = original;
    }

    const report = JSON.parse(output) as {
      checks: Array<{ id: string; status: string; title: string; detail?: string }>;
    };
    const warning = report.checks.find((check) =>
      check.title.includes(`hook uses oc-pilot 0.0.1, current is ${VERSION}`),
    );
    assert.ok(warning);
    assert.equal(warning.status, "warn");
    assert.match(warning.detail ?? "", /0\.0\.1/);
    assert.equal(
      report.checks.filter((check) => check.id === "hooks" && check.status === "ok").length,
      0,
      "a stale hook must not also be reported ok",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("doctor describes an existing git repository accurately", async () => {
  const dir = makeRepo("oc-pilot-doctor-repository-");
  try {
    const original = process.stdout.write;
    let output = "";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      output += chunk.toString();
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await runDoctor(doctorArgs(dir, ["--json"]));
      assert.equal(code, 0);
    } finally {
      process.stdout.write = original;
    }

    const report = JSON.parse(output) as {
      checks: Array<{ id: string; status: string; title: string; detail?: string }>;
    };
    const repository = report.checks.find((check) => check.id === "repository");
    assert.ok(repository);
    assert.equal(repository.status, "ok");
    assert.equal(repository.title, "Inside a git repository");
    assert.match(repository.detail ?? "", /repository history/);
    assert.doesNotMatch(repository.detail ?? "", /needs git/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("versionInvocation runs plain commands without a shell", () => {
  const invocation = versionInvocation("git");
  assert.equal(invocation.file, "git");
  assert.deepEqual(invocation.args, ["--version"]);
  assert.equal(invocation.windowsVerbatimArguments, undefined);
});

test("versionInvocation routes Windows command shims through cmd.exe", () => {
  if (process.platform !== "win32") return;
  const invocation = versionInvocation("C:\\tools\\opencode.cmd");
  assert.equal(invocation.file, process.env.ComSpec ?? "cmd.exe");
  assert.deepEqual(invocation.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.equal(invocation.args[3], '"C:\\tools\\opencode.cmd" --version');
  assert.equal(invocation.windowsVerbatimArguments, true);
});

test("doctor keeps foreign hooks alone and prunes expired cache with --fix", async () => {
  const dir = makeRepo("oc-pilot-doctor-cache-");
  try {
    const hookPath = join(hooksDir(dir), "pre-commit");
    writeFileSync(hookPath, "#!/bin/sh\nexec husky\n", "utf8");

    const root = cacheRoot(dir)!;
    mkdirSync(root, { recursive: true });
    const staleKey = cacheKey({ systemPrompt: "s", input: "stale", model: "m" });
    writeFileSync(
      join(root, `${staleKey}.json`),
      JSON.stringify({ version: 1, createdAt: 0, expiresAt: 1, text: "old" }),
      "utf8",
    );

    const code = await runDoctor(doctorArgs(dir, ["--fix"]));
    assert.equal(code, 0);

    assert.equal(readFileSync(hookPath, "utf8"), "#!/bin/sh\nexec husky\n", "foreign hooks must stay");
    assert.equal(cacheStats(dir)?.entries ?? 0, 0, "expired entries must be pruned");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function withHome<T>(home: string, run: () => Promise<T> | T): Promise<T> {
  const keys = ["HOME", "USERPROFILE"] as const;
  const previous = keys.map((key) => process.env[key]);
  for (const key of keys) process.env[key] = home;
  try {
    return await run();
  } finally {
    keys.forEach((key, index) => {
      const value = previous[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
}

test("doctor inventories MCP servers and flags write-capable oc-pilot entries", async () => {
  const dir = makeRepo("oc-pilot-doctor-mcp-");
  const home = mkdtempSync(join(tmpdir(), "oc-pilot-doctor-home-"));
  const cleanup = (path: string): void => {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    const readOnlyConfig = join(dir, ".mcp.json");
    writeFileSync(
      readOnlyConfig,
      JSON.stringify({
        mcpServers: {
          "oc-pilot": { command: "node", args: ["dist/mcp.js"] },
          foreign: { command: "other-mcp" },
        },
      }),
    );

    const readOnly = await withHome(home, () => mcpInventory(dir));
    const own = readOnly.find((entry) => entry.server === "oc-pilot");
    const other = readOnly.find((entry) => entry.server === "foreign");
    assert.equal(own?.client, "Claude Code");
    assert.equal(own?.source, readOnlyConfig);
    assert.equal(own?.write, false);
    assert.equal(own?.reason, "read-only default");
    assert.equal(own?.transport, "stdio");
    assert.equal(other?.write, null, "a foreign server has no coverage declaration");
    assert.match(readOnly.map(describeMcpEntry).join("\n"), /oc-pilot — read-only, stdio/);
    assert.match(readOnly.map(describeMcpEntry).join("\n"), /foreign — unknown write surface/);

    writeFileSync(
      readOnlyConfig,
      JSON.stringify({ mcpServers: { "oc-pilot": { command: "node", args: ["dist/mcp.js", "--allow-write"] } } }),
    );
    const writable = await withHome(home, () => mcpInventory(dir));
    assert.equal(writable[0]?.write, true);
    assert.equal(writable[0]?.reason, "--allow-write");

    writeFileSync(
      readOnlyConfig,
      JSON.stringify({
        mcpServers: {
          "oc-pilot": {
            command: "node",
            args: ["dist/mcp.js", "--read-only", "--allow-write"],
            env: { OC_PILOT_MCP_READ_ONLY: "true" },
          },
        },
      }),
    );
    const conflictingFlags = await withHome(home, () => mcpInventory(dir));
    assert.equal(conflictingFlags[0]?.write, null, "invalid mutually exclusive arguments must not be reported as valid");
    assert.match(conflictingFlags[0]?.reason ?? "", /mutually exclusive/);

    writeFileSync(
      readOnlyConfig,
      JSON.stringify({
        mcpServers: {
          "oc-pilot": {
            command: "node",
            args: ["dist/mcp.js", "--read-only"],
            env: { OC_PILOT_MCP_READ_ONLY: "false" },
          },
        },
      }),
    );
    const conflictingEnv = await withHome(home, () => mcpInventory(dir));
    assert.equal(conflictingEnv[0]?.write, false, "explicit --read-only overrides the environment default");
    assert.equal(conflictingEnv[0]?.reason, "--read-only");

    mkdirSync(join(home, ".codex"), { recursive: true });
    writeFileSync(
      join(home, ".codex", "config.toml"),
      [
        "[mcp_servers.oc-pilot]",
        'command = "node"',
        'args = ["dist/mcp.js"]',
        "",
        "[mcp_servers.oc-pilot.env]",
        'OC_PILOT_MCP_READ_ONLY = "false"',
        "",
        "[mcp_servers.other]",
        'command = "other-mcp"',
        "",
      ].join("\n"),
    );
    const codex = await withHome(home, () => mcpInventory(dir));
    const codexOwn = codex.find((entry) => entry.client === "Codex" && entry.server === "oc-pilot");
    const codexOther = codex.find((entry) => entry.client === "Codex" && entry.server === "other");
    assert.equal(codexOwn?.write, true);
    assert.equal(codexOwn?.reason, "OC_PILOT_MCP_READ_ONLY=false");
    assert.equal(codexOther?.write, null);

    const original = process.stdout.write;
    let output = "";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      output += chunk.toString();
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await withHome(home, () => runDoctor(doctorArgs(dir, ["--json"])));
      assert.equal(code, 0);
    } finally {
      process.stdout.write = original;
    }

    const report = JSON.parse(output) as {
      checks: Array<{ id: string; status: string; title: string; items?: string[] }>;
    };
    const mcp = report.checks.find((check) => check.id === "mcp");
    assert.ok(mcp);
    assert.equal(mcp.status, "warn");
    assert.match(mcp.title, /write-capable/);
    assert.ok(mcp.items?.some((item) => item.includes("oc-pilot") && item.includes("WRITE ENABLED")));
    assert.ok(mcp.items?.some((item) => item.includes("Codex") && item.includes("WRITE ENABLED")));
  } finally {
    cleanup(dir);
    cleanup(home);
  }
});

test("doctor lists foreign MCP servers even without an oc-pilot client", async () => {
  const dir = makeRepo("oc-pilot-doctor-mcp-foreign-");
  const home = mkdtempSync(join(tmpdir(), "oc-pilot-doctor-home-"));
  const cleanup = (path: string): void => {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    writeFileSync(
      join(dir, ".mcp.json"),
      JSON.stringify({ mcpServers: { foreign: { command: "other-mcp", args: ["--serve"] } } }),
    );

    const inventory = await withHome(home, () => mcpInventory(dir));
    assert.equal(inventory.length, 1);
    assert.equal(inventory[0]?.server, "foreign");
    assert.equal(inventory[0]?.write, null);

    const original = process.stdout.write;
    let output = "";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      output += chunk.toString();
      return true;
    }) as typeof process.stdout.write;
    try {
      const code = await withHome(home, () => runDoctor(doctorArgs(dir, ["--json"])));
      assert.equal(code, 0);
    } finally {
      process.stdout.write = original;
    }

    const report = JSON.parse(output) as {
      checks: Array<{ id: string; status: string; title: string; fix?: string; items?: string[] }>;
    };
    const mcp = report.checks.find((check) => check.id === "mcp");
    assert.ok(mcp);
    assert.equal(mcp.status, "info");
    assert.match(mcp.title, /oc-pilot is not configured · 1 other server/);
    assert.equal(mcp.fix, "oc-pilot setup --all");
    assert.ok(mcp.items?.some((item) => item.includes("foreign") && item.includes("unknown write surface")));
  } finally {
    cleanup(dir);
    cleanup(home);
  }
});
