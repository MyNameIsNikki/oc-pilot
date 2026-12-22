# Evaluation protocol

This document defines how to measure oc-pilot without inventing a single “AI security score”. It is a protocol and template, not a published result.

## Goal

Measure whether a version detects clearly defined change-level risks, avoids flagging safe changes, reports incomplete evidence honestly, and remains reproducible offline.

## Dataset

Create at least 50 versioned cases in a separate evaluation repository. Keep the cases out of product fixtures used to develop detectors. Each case must include:

- a base commit;
- one candidate diff;
- a human-written label and rationale;
- expected category and severity;
- whether the case should pass, fail or remain incomplete;
- a command to reproduce the case without secrets or external services.

Recommended strata:

| Category | Minimum cases | Examples |
| --- | ---: | --- |
| Secrets | 5 | Added key, private key block, benign placeholder |
| Test integrity | 5 | Removed assertion, weaker matcher, focused/skipped test |
| SAST | 5 | Command injection, path misuse, safe equivalent |
| Authorization | 5 | Missing ownership check, valid ownership check |
| Dependencies | 5 | Risky lockfile change, unrelated safe update |
| Boundaries | 5 | Forbidden import, allowed layer import |
| Safe changes | 10 | Docs, formatting, refactor, test additions, generated files |
| Incomplete/malformed | 5 | Missing report, unavailable check, invalid input |

Add more cases when a category has fewer than five meaningful examples or when a production report exposes a new failure mode.

## Metrics

Report category-level results, not only an aggregate:

- detection rate for labeled risky cases;
- false-positive rate on labeled safe cases;
- incomplete rate and whether incomplete evidence was correctly surfaced;
- severity calibration and policy exit behavior;
- runtime, peak memory and network access;
- reproducibility across clean runs and supported operating systems.

Never combine these into an unsupported “security percentage”. Include the case IDs, version, command, flags, platform, Node version and raw machine-readable output for every run.

## Procedure

1. Freeze the case repository and record its commit.
2. Install the exact oc-pilot package version under test.
3. Run each case with the documented command and no hidden network dependency.
4. Validate the structured result schema before scoring the outcome.
5. Compare the observed decision and findings with the human label.
6. Repeat failed and incomplete cases to separate deterministic behavior from harness problems.
7. Publish the dataset version, methodology, exclusions and raw summary before publishing any headline number.

## Result template

```text
oc-pilot version:
dataset commit:
runner commit:
date:
platform / Node:
network policy:

category | cases | detected risky | false positives safe | incomplete | median runtime
secrets  |       |                |                      |            |
tests    |       |                |                      |            |
sast     |       |                |                      |            |
authz    |       |                |                      |            |
deps     |       |                |                      |            |
boundaries |     |                |                      |            |
safe changes |   |                |                      |            |
incomplete |     |                |                      |            |
```

Until this protocol has a populated, reviewed dataset, describe the built-in tests as regression coverage-not as detection-rate evidence.

## Built-in smoke harness

`npm run eval` (repository checkout only, after `npm run build`) runs `scripts/eval.mjs`: 20 labelled diff cases covering secrets, test weakening, SAST, route authorization, prompt injection and safe controls. Each case builds a temporary git repository, runs `oc-pilot preflight --staged --no-slop --no-deps --json` offline, and checks both the verdict and the failing check IDs. Use `--filter <name-or-category>` to narrow the run and `--json` for machine-readable output.

This harness is a smoke set for catching regressions in detector wiring; it is not the 50+ case external evaluation dataset described above and must not be quoted as a detection-rate benchmark.
