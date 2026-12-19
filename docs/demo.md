# Reproducible demo: inspect, check, prove

This walkthrough demonstrates one scoped claim in a disposable Git repository. It is not a benchmark and does not measure vulnerability-detection accuracy.

## Prerequisites

- Node.js 22 or newer
- Git
- A clean disposable repository
- A regression command whose dependencies are available in detached worktrees

## Run the built-in demo

The fastest first look creates and removes its own temporary repository:

```sh
npx -y oc-pilot@latest demo
```

## Prove a real regression

Start from a clean commit where the regression test fails. Then record the baseline, apply the fix, and record a checkpoint:

```sh
npx -y oc-pilot@0.195.0 flight start --name "reproducible fix demo"
npx -y oc-pilot@0.195.0 flight checkpoint --label before-fix
# Apply the fix, then capture the changed tree.
npx -y oc-pilot@0.195.0 flight checkpoint --label after-fix
npx -y oc-pilot@0.195.0 flight prove \
  --claim "the regression is fixed" -- \
  node --test test/regression.test.mjs
npx -y oc-pilot@0.195.0 flight end
```

`flight prove` runs the selected command at the base, every checkpoint and the current tree. `proven` means the command failed at the base and passed at the current tree without a later failing checkpoint. `rejected`, `regressed` and `unproven` are meaningful outcomes, not tool crashes.

## Check a staged diff

```sh
npx -y oc-pilot@0.195.0 check preflight --staged
```

The MCP `check` and `preflight` tools expose the same decision vocabulary: `pass`, `fail` or `incomplete`. A `fail` is a policy verdict; `incomplete` means the evidence was not sufficient to make a safe pass/fail decision.

## Limits

- The proof is about one command and specific Git trees.
- It does not prove causation, production correctness or absence of unrelated regressions.
- The command must be meaningful on the base and available in detached worktrees.
- Standard preflight is deterministic and local, but it is narrower than semantic model review.
- Do not publish a demo result as a benchmark or detection-rate claim.
