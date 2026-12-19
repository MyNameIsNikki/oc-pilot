# oc-pilot Brand Guidelines

## Brand promise

**Agent says “fixed.” Prove the change before it ships.**

oc-pilot gives developers local, inspectable evidence about an agent-generated change before they commit or open a pull request.

## Positioning

oc-pilot is a local evidence gate for AI-generated code changes. It sits beside the checkout and answers three questions:

1. What changed?
2. What did the deterministic checks verify?
3. Which fix claim can be reproduced across Git trees?

The product category is **local evidence gates for coding agents**, delivered through a zero-dependency CLI and an MCP server.

## Audience

- Developers using coding agents who need a quick, local review boundary.
- Maintainers building MCP workflows who need read-only defaults, explicit write gates and machine-readable decisions.
- Teams that want deterministic checks before CI or hosted semantic review.

## Message hierarchy

### Primary message

**Inspect. Check. Prove.**

### Supporting messages

- Keep the review close to the selected diff.
- Make the evidence visible before shipping.
- Start MCP read-only and grant writes deliberately.
- Treat `pass`, `fail` and `incomplete` as different outcomes.

### Proof language

Use “evidence”, “recorded result”, “reproducible claim”, “scoped check” and “local gate”. Explain what was checked and what remains uncertain.

## Voice

| Attribute | Means | Does not mean | Example |
| --- | --- | --- | --- |
| Direct | State the action and result plainly. | Abrasive or breathless copy. | “Run the gate on the staged diff.” |
| Evidence-led | Tie claims to a command, result or artifact. | Implied certainty from a badge or score. | “The receipt records the test and preflight result.” |
| Calmly skeptical | Name limits and incomplete evidence. | Fear-based security marketing. | “A passing check does not prove production correctness.” |
| Agent-aware | Describe the human and agent boundary. | Treating an agent as an authority. | “The agent proposes; the gate shows what was verified.” |

## Terms to prefer

- local evidence gate
- selected diff
- deterministic preflight
- explicit decision
- read-only by default
- deliberate write permission
- recorded proof
- incomplete evidence

## Terms to avoid

- “guaranteed secure” or “production safe”
- “replaces code review”
- “zero false positives”
- “best”, “#1” or “most accurate” without an independently reproducible benchmark
- “AI-proof”
- “autonomous approval”

## Visual direction

Use a restrained developer-tool visual language: high-contrast terminal-inspired surfaces, clear pass/fail/incomplete states, compact diagrams and evidence artifacts. Prefer diagrams and terminal output that explain a workflow over decorative AI imagery. Never use color alone to communicate a verdict in a product surface.

## Claim policy

Every public performance claim needs a linked evaluation protocol and reproducible result. A feature claim should point to a command, test, resource or documentation section. If evidence is unavailable, describe the capability without a numerical promise.

## Channels

- README: primary promise, three-step workflow, first command and limits.
- MCP Registry/Glama: concise server identity, read-only default and tool outcome semantics.
- Docs: reproducible demo, integration commands and evaluation protocol.
- Release notes: concrete behavior changes and verified test counts.
