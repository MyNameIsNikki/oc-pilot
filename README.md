# oc-pilot

## Your coding agent says “fixed.” Check the same command on the base and working tree.

AI agents can write code quickly. They can also remove an assertion, leak a secret, widen a dependency, or leave a diff nobody has reviewed closely.

`oc-pilot` is a local CLI and MCP server for checking coding-agent changes before they reach a commit or pull request. Its Flight Recorder stores selected session events and checkpoints; `flight prove` reruns a chosen command across the base, checkpoints and current working tree.

[![npm](https://img.shields.io/npm/v/oc-pilot?label=npm)](https://www.npmjs.com/package/oc-pilot)
[![CI](https://github.com/MyNameIsNikki/oc-pilot/actions/workflows/ci.yml/badge.svg)](https://github.com/MyNameIsNikki/oc-pilot/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Русский](README.ru.md) · [Command reference](docs/reference.md) · [Integrations](docs/integrations.md) · [Changelog](CHANGELOG.md)

![The oc-pilot review loop: inspect a diff, run local checks, review evidence, then make the human shipping decision.](assets/README-flow.svg)

## Why teams use it

The useful unit of review is the change, not the entire repository. `oc-pilot` keeps the gate close to the diff and gives an agent a controlled way to inspect it.

- **Catch risky changes early.** Scan for secrets, weakened tests, SAST findings, risky dependency changes, authorization issues, and boundary violations.
- **Keep routine checks local.** The standard preflight is offline after installation. It does not require a model, provider account, or network access.
- **Make agent work inspectable.** Flight Recorder keeps a hash-chained session with commands, notes, checkpoints, replayable worktrees, and exportable bundles.
- **Turn “it worked here” into recorded evidence.** Receipts can include test and preflight results, commit and worktree state, diff information, and optional Ed25519 signatures.
- **Give agents a safety-aware interface.** Connect an MCP client in read-only mode, start with a compact tool profile, and opt into write permissions deliberately.

The project is designed to answer **what was checked and what remains uncertain**. A passing check, a model verdict, or a valid signature does not prove production correctness.

## The proof moment

An agent saying “fixed” is a claim. `oc-pilot` can run the same command against the base commit, recorded checkpoints, and the current working tree, then show whether the result changed from red to green.

```sh
npx oc-pilot@0.178.0 flight prove \
  --claim "the regression is fixed" \
  -- node --test test/regression.test.mjs
```

The result is `proven` when the selected command fails on the base and passes on the current working tree. If it passes on the base, passes only at an intermediate checkpoint then fails at the end, or never passes, the verdict is rejected, regressed, or unproven. This is evidence about one command and specific trees, not proof of causation or a universal safety certificate.

![The proof loop: a failing base check becomes a passing current-working-tree check.](assets/README-proof.svg)

For a real regression, commit a test that fails on the buggy code first. Start the recorder from that clean commit, apply the fix, create a checkpoint, and run `flight prove`. The example uses Node's built-in test runner; in other projects, use a command whose dependencies and prerequisites are available in detached worktrees as well as in the current checkout. Starting after the fix or naming a checkpoint `before-fix` does not create a valid baseline.

## Start in under a minute

From the root of a Git repository:

```sh
npx oc-pilot@0.178.0
```

The examples below use `0.178.0`, the current release. Pin the version your team has reviewed when adopting a newer release.

The quick check reports an **AI Hygiene Score**, up to three issues, and one suggested next command. It examines tracked changes relative to `HEAD`; before the first commit it examines staged changes. It does not invoke a model or run tests. An empty or oversized diff receives no score.

For the pre-commit gate, stage exactly what you intend to commit:

```sh
git add -A
npx oc-pilot@0.178.0 check preflight --staged
```

You will see which checks passed and which need attention. Fix the underlying issue, then run the gate again. For example, restore a weakened assertion instead of silencing the finding.

Useful alternatives:

```sh
# Inspect tracked, unstaged changes
npx oc-pilot@0.178.0 check preflight --unstaged

# Review a committed branch against its base
npx oc-pilot@0.178.0 check preflight --base main

# See the built-in walkthrough in a throwaway repository
npx oc-pilot@0.178.0 demo
```

`--staged` only sees staged files. Preflight is a gate around your workflow, not a replacement for the project's own test suite.

## Security checks you can inspect

The repository includes deterministic tests for the security checks. These are synthetic cases, not a real scan or a detection-rate benchmark.

| Area | Tested scenario | Assertion |
| --- | --- | --- |
| Secrets | AWS/OpenAI-style keys and private-key blocks | Findings include locations and redact credential values from rendered output. |
| Test integrity | Weakened matchers, removed assertions, skipped checks | Changed test weaknesses are reported; configured preflight gates can fail. |
| SAST | High-severity command injection | Findings above the configured severity threshold fail the gate. |
| Authorization | IDOR route without an ownership check | High-severity authz findings fail; valid ownership checks are covered. |
| Prompt injection | Instruction override, role hijack, invisible Unicode and base64 | Scanner tests check expected patterns; high findings fail preflight. |
| Evidence integrity | Modified Flight Recorder event | Hash-chain verification reports tampered events as invalid. |

![Illustrative security preflight output with synthetic, redacted findings. This is not a real scan.](assets/README-security.svg)

Source tests include `scanDiff detects added secrets with correct line numbers` (`src/core/secrets.test.ts`), `flags a strict matcher replaced by an existence check` (`src/core/test-weakening.test.ts`), `SAST findings fail only above the configured gate` and `authz findings fail only above the configured gate` (`src/core/preflight.test.ts`), and `verifyFlightEvents detects a modified event` (`src/core/flight.test.ts`). Coverage does not establish detection rates or guarantee that every vulnerability will be found.

## A practical agent workflow

Use the same loop whether the change comes from a human or an AI agent:

```text
1. Define the intended change
2. Let the agent work in a trusted checkout
3. Inspect the diff
4. Run oc-pilot preflight
5. Run the project's tests
6. Review model suggestions and proposed patches
7. Record a receipt when the evidence needs to travel
8. Commit only after the result is understood
```

For a model-backed patch, preview before applying. Pin the version your team reviewed:

```sh
npx oc-pilot@0.178.0 fix patch --staged
```

The command proposes a patch without applying it. Review the patch, then opt into application only when you understand the change.

## What is inside the gate?

The grouped CLI keeps common checks discoverable. Pin `0.178.0` in these examples; use the version your team has reviewed when adopting a newer release.

| Command | Use it for |
| --- | --- |
| `oc-pilot@0.178.0 check preflight --staged` | Run the offline gate on the staged diff. |
| `oc-pilot@0.178.0 security scan --staged` | Look for exposed secrets. |
| `oc-pilot@0.178.0 test guard --staged` | Find removed or weakened test checks. |
| `oc-pilot@0.178.0 arch boundaries` | Check module boundaries against project rules. |
| `oc-pilot@0.178.0 chaos butterfly --command "npm test"` | Run a command with local fault injection. |
| `oc-pilot@0.178.0 fix patch --staged` | Ask a configured model to propose a patch. |
| `oc-pilot@0.178.0 mcp serve --read-only` | Start the local MCP server for an agent. |

The repository also includes workflows for Intent, receipts, Flight Recorder, mutation and fuzz checks, vaccines, Warden policies, dependency and ecosystem checks, test-failure analysis, and more.

Browse all flags and examples in the [command reference](docs/reference.md):

```sh
npx oc-pilot@0.178.0 --help
npx oc-pilot@0.178.0 help check preflight
npx oc-pilot@0.178.0 lab --help
```

## Connect your coding agent with MCP

`oc-pilot-mcp` exposes the same local controls to MCP-compatible clients over stdio. Start read-only and pass the repository explicitly.

The compact profile advertises six tools: `check`, `review`, `scan`, `test_guard`, `boundaries`, and `flight_prove`. Use `--mcp-profile=full` when an integration needs more of the catalog. The profile changes the advertised tools, not write permissions.

### Cursor

Merge this entry into your project's `.cursor/mcp.json`, preserving existing servers:

```json
{
  "mcpServers": {
    "oc-pilot": {
      "command": "npx",
      "args": ["-y", "oc-pilot@0.178.0", "mcp", "--read-only", "--cwd", "/absolute/path/to/project"]
    }
  }
}
```

### Claude Code

From the repository:

```sh
claude mcp add oc-pilot -- npx -y oc-pilot@0.178.0 mcp --read-only --cwd .
claude mcp list
```

### OpenCode V2

Merge this into the project's `opencode.jsonc`, then verify it with `opencode mcp list`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "oc-pilot": {
        "type": "local",
        "command": ["npx", "-y", "oc-pilot@0.178.0", "mcp", "--read-only", "--cwd", "."]
      }
    }
  }
}
```

Ask the agent to run `check` on staged changes and summarize the result. More clients, HTTP transport, engines, profiles, and CI setup are covered in the [integration guide](docs/integrations.md).

## Receipts and Flight Recorder

When a change needs more than a terminal line, preserve the evidence.

### Receipts

Receipts can record the commit, diff, tests, preflight results, worktree state, and evidence completeness. Optional Ed25519 signing adds an authenticity check; it does not turn the recorded checks into a guarantee about external systems.

```sh
npx oc-pilot@0.178.0 receipt --staged
npx oc-pilot@0.178.0 receipt --verify
```

### Flight Recorder

Flight Recorder captures a local agent session as a hash-chained journal. It can record commands and notes, create full-worktree checkpoints without moving `HEAD`, replay a checkpoint in a shadow worktree, compare or bisect checkpoints, export a redacted bundle, and verify the exported evidence.

```sh
npx oc-pilot@0.178.0 flight start --name "review agent change"
npx oc-pilot@0.178.0 flight checkpoint --label before-fix
npx oc-pilot@0.178.0 flight exec -- npm test
npx oc-pilot@0.178.0 flight checkpoint --label after-fix
npx oc-pilot@0.178.0 flight end
npx oc-pilot@0.178.0 flight export
```

The recorder reports the history it captured. It cannot observe every external agent or prove that a passing local command represents production behavior.

## Install and use in a repository

For a repeatable team or CI setup, pin the version you tested:

```sh
npm install --save-dev oc-pilot@0.178.0
npx oc-pilot@0.178.0 check preflight --staged
```

The package requires Node.js 22 or newer and has zero runtime dependencies. Git is required for repository-aware checks. After installation, standard preflight checks can run without a model or network. Secret scanning is best-effort and can miss credentials; do not use it as the only control. MCP is single-tenant and is not a sandbox; do not share an instance across untrusted users or repositories.

For a CI gate, fetch enough Git history to resolve the base ref and use an explicit base. See the [CI gate example](docs/integrations.md#ci-gate).

## Safety and data boundaries

- Standard preflight is local and offline after installation.
- Model-backed review and patch generation use your configured engine. Check that engine's data handling before using it on private code.
- The MCP examples use `--read-only`. Write-capable workflows require explicit permissions and should be enabled only when your agent and checkout are trusted.
- Review generated patches before using `--apply`.
- Commands that execute project tests or other project code run with the permissions of the current user. Use a trusted checkout.
- Empty or oversized diffs do not receive a Hygiene Score; they are not silently treated as clean.

## What it does not claim

`oc-pilot` is an evidence and review layer around agent-driven development. It does not claim:

- that a green test suite proves production correctness;
- that a model verdict is an independent proof;
- that a receipt signature proves the recorded work was correct;
- universal black-box capture across every agent or provider;
- a complete repository or environment digital twin;
- a calibrated public trust score.

These boundaries are part of the product. A useful control plane makes uncertainty visible instead of hiding it behind one score.

## FAQ

### Does preflight need an API key?

No. Standard preflight is deterministic and runs locally after installation. Model-backed review or patch generation uses the engine you configure.

### Does the quick check run my test suite?

No. The quick check inspects the diff and reports the Hygiene Score. Run your normal project tests separately. Preflight may inspect test changes, but that is not the same as executing the tests.

### Does a passing gate mean the change is safe to ship?

It means the configured checks passed for the inspected inputs. It does not prove the code is correct in production or cover behavior outside those checks.

### Can an MCP agent modify files?

Start with `--read-only`. Write-capable tools are controlled separately by explicit server permissions; choosing the full tool profile alone does not grant write access.

## Project links

- [Russian README](README.ru.md)
- [Command reference](docs/reference.md)
- [Integration guide](docs/integrations.md)
- [Changelog](CHANGELOG.md)
- [Security policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)
- [MIT license](LICENSE)

The repository is licensed under MIT, and `package.json` declares SPDX identifier `MIT`. The full license text in [`LICENSE`](LICENSE) controls reuse and redistribution.

## Follow the development

Development notes and other related projects are shared at [t.me/kurilka_dev](https://t.me/kurilka_dev). Follow along for build updates and experiments; product claims and release status should still be verified against this repository and its release history.
