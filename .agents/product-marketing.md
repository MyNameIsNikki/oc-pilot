# Product Marketing Context

**Document version:** v1
**Last updated:** 2026-12-19

## Product Overview

**One-liner:** Agent says “fixed.” Prove the change before it ships.

**What it does:** oc-pilot is a local CLI and MCP server that inspects agent-generated diffs, runs deterministic preflight checks and records evidence about what was verified. Flight Recorder commands can replay one regression claim across the base commit, checkpoints and current tree.

**Product category:** Local evidence gate for coding agents.

**Product type:** Open-source developer tool distributed through npm, with CLI, MCP, GitHub Action and GitHub/GitLab review integrations.

**Business model:** Open source under MIT. No paid plan or hosted service is assumed in the product context.

## Target Audience

**Target companies:** Individual developers and teams adopting coding agents, plus MCP builders who need a controlled tool boundary.

**Decision-makers:** Developers, tech leads, platform engineers and maintainers of agent workflows.

**Primary use case:** Check an agent-generated change locally before commit or pull request, then preserve evidence for a human shipping decision.

**Jobs to be done:**

- Inspect a selected diff for secrets, weakened tests, SAST/authz signals, dependency risk and boundary violations.
- Run a deterministic local gate without sending code to a model or hosted review service.
- Prove one regression claim across known Git trees and record the result.

## Problems & Pain Points

**Core problem:** An agent can report that a fix is complete while a removed assertion, secret, authorization gap or unverified test remains in the change.

**Why alternatives fall short:** Hosted semantic reviewers and model-backed tools can provide broader reasoning, but they do not always provide a local, deterministic, inspectable evidence boundary with explicit MCP permissions.

**Emotional tension:** Developers want the speed of agents without handing the final shipping decision to an opaque process.

## Competitive Landscape

**Direct:** Local and hosted AI code reviewers — stronger semantic reasoning or collaboration can come with provider, service or workflow requirements.

**Secondary:** Manual review and CI-only gates — familiar and valuable, but they may not show a focused evidence trail for the agent change before it reaches the branch.

**Indirect:** Agent trust alone — fast, but it does not establish what was checked.

## Differentiation

**Key differentiators:**

- Standard deterministic preflight runs locally without a model or provider account after installation.
- MCP starts read-only by default and exposes machine-readable coverage, decisions and policy denials.
- Flight Recorder and receipts preserve evidence about commands, checkpoints, tests and tree state.

**How we do it differently:** The product treats an agent result as a claim that needs scoped evidence. It does not present a passing check as a production guarantee.

**Why that is better:** Teams can inspect the evidence boundary before deciding whether to commit, open a pull request or request deeper semantic review.

## Objections

| Objection | Response |
| --- | --- |
| “We already have CI.” | Keep CI. Use oc-pilot before the change leaves the local checkout and preserve the evidence that CI does not explain by itself. |
| “Heuristics can miss issues.” | Correct. The product documents that limitation and is designed to complement tests, CI and human review. |
| “Our agent already reviews code.” | Use oc-pilot as the local evidence and permission boundary around the agent’s proposed change. |

**Anti-persona:** Teams looking for a hosted platform that autonomously approves production changes or promises complete vulnerability detection.

## Customer Language

**Words to use:** evidence gate, selected diff, deterministic, local, read-only by default, explicit decision, prove a fix.

**Words to avoid:** magic, guaranteed, autonomous approval, production-safe, replaces review, zero false positives.

## Brand Voice

| Attribute | Meaning | Example line |
| --- | --- | --- |
| Direct | Short, operational instructions. | “Inspect the diff. Check the change. Prove the claim.” |
| Evidence-led | Claims point to observable artifacts. | “The receipt records what was verified.” |
| Calmly skeptical | Limits are visible. | “Incomplete evidence is not a pass.” |
| Agent-aware | Humans retain the shipping decision. | “The agent proposes; the gate shows what was checked.” |

## Proof Points

**Verified product facts:**

- Open-source MIT project.
- Node.js 22+ and zero runtime dependencies.
- Official MCP Registry listing: `io.github.MyNameIsNikki/oc-pilot`.
- MCP read-only default with explicit write permission and stable structured decisions.
- Reproducible local demo and published evaluation protocol in `docs/`.

**Unverified claims to avoid:** Detection rates, comparative accuracy, speed superiority, production safety and category leadership.

## Goals

**Business/product goal:** Become the trusted local evidence layer around coding-agent changes.

**Conversion action:** Run the built-in demo, then run `check preflight --staged` on a real staged change.

**Current metrics:** MISSING. Add only verified usage, adoption or evaluation results.

## Learnings

| Date | Learning | Evidence | Applies to | Status |
| --- | --- | --- | --- | --- |
| 2026-12-19 | A concrete Inspect → Check → Prove workflow is clearer than a generic AI code-review claim. | README and reproducible demo were updated to use the workflow. | README, docs, launch copy | watch |

## Changelog

- v1 (2026-12-19) — Created the shared positioning and voice context from the repository README, MCP behavior and evaluation docs.
