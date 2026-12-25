# Changelog

## 0.201.0

- English CLI locale: `--lang en` (or `OC_PILOT_LANG=en`) translates top-level, group and full help, common options and parser errors, `preflight`, `prove` (including `--verify`), `receipt`, `explain`, `ratchet` and shared policy presets. Russian stays the default and the existing output is unchanged; JSON keys, status tokens and error codes are not localized. Command-specific help for the remaining commands is still Russian.
- `oc-pilot ratchet status [--baseline <file>] [--prune] [--json]` compares the ratchet baseline with current preflight findings: matched, stale and new entries per check kind. A missing or malformed baseline exits with code 2; without `--prune` the file is untouched, with `--prune` stale entries are removed while entries for checks skipped in this run are kept.
- MCP `verify_proof`: read-only offline tool that verifies a proof artifact (shape, receipt hash and binding, decision consistency, optional signature and `--check-commit`); a failed verification returns `ok: false` in `structuredContent` without a tool error. Full profile only; included in the offline tool set.
- Guard manifest now covers 100 MCP tools; preflight/prove/receipt share one offline preflight runner and atomic JSON writes.
- Full test suite: 1111 tests, 1106 passed, 0 failed, 5 platform-specific skips; version 0.201.0.

## 0.200.0

- `prove --verify [proof.json]` verifies a proof artifact offline: receipt hash, artifact-to-receipt binding (hash, signature, commit, branch, diff, preflight, tests), decision consistency with receipt evidence, optional Ed25519 signature (`--public-key`, `OC_PILOT_RECEIPT_PUBLIC_KEY`, `.oc-pilot/receipt.pub`) and optional `HEAD` match (`--check-commit`). The receipt is located next to the artifact or via `--receipt <file>`. Exit code 0 when valid, 1 otherwise; `--json` prints the full report.
- Ratchet mode: `preflight`, `receipt` and `prove` accept `--update-baseline` (write `.oc-pilot/ratchet.json` from current findings and suppress them) and `--baseline <file>`; the default baseline is picked up automatically when the file exists. Fingerprints are line-independent and cover secrets, SAST, authz, deps, tests, injection and honeypot, and the report gains a `ratchet` summary.
- Versioned JSON contracts: `preflight --json`, `explain --json`, `prove --json` and `prove --verify --json` carry `schemaVersion: 1`; JSON Schemas ship in `schemas/` and are included in the npm package.

## 0.199.0

- `prove` now reports an honest `incomplete` decision (with `evidenceStatus` and `evidenceReasons`, artifact version 2) when no check failed but a required preflight check was skipped or tests did not run; `--require-complete` makes `incomplete` exit with code 3.
- The GitHub Action defaults `scan`, `preflight`, `prove` and `review` on pull request events to `--base origin/<base-ref>` when `args` is empty, so a clean PR checkout no longer passes on an empty local diff; the action fetches the base branch itself.
- CI runs the offline evaluation smoke harness (`npm run eval`) on Node 24.
- Documented the copy-paste action setup with `sarif` and `pr-comment` in `docs/integrations.md`.

## 0.198.0

- Add policy presets `--preset strict|startup|legacy|ci-fast` for `preflight`, `receipt` and `prove`; explicit flags override the preset.
- Add an offline evaluation smoke harness (`npm run eval`): 20 labelled cases across secrets, test weakening, SAST, authz, injection and safe controls, checking both the verdict and the failing check IDs.

## 0.197.0

- Add `oc-pilot prove`: one command that runs offline preflight, runs tests, builds an optional Ed25519-signed receipt, records a Flight Recorder note and checkpoint when a session is active, and writes `.git/oc-pilot/proof.json` with a single `pass`/`fail` decision.
- Upgrade the composite GitHub Action: `preflight` and `prove` commands, optional PR proof comment (`pr-comment`), SARIF output (`sarif` input, `sarif-file` and `exit-code` outputs) and a job summary.
- `check-package.mjs` now verifies `server.json` and `glama.json` stay in sync with `package.json` and that `action.yml` documents the core commands.
- Include `llms.txt` in the npm package and keep it in sync with the full command list; CLI unknown-command hint lists every command.
- Skip symbolic links when cleaning test output.

## 0.196.0

- Add the same stable `decision` field (`pass`, `fail`, `incomplete`) to MCP `check` results and advertise it in the tool output schema.
- Keep the vaccine store cleanup test independent of temporary Git repository handles on Windows.
- Clarify the brand around Inspect → Check → Prove, add reproducible demo and evaluation protocol docs, and sharpen compact MCP tool descriptions without adding performance claims.
- Treat unknown check IDs or statuses in an MCP preflight payload as malformed and return `CHECK_INCOMPLETE` instead of silently mapping them to an unavailable check.
- Make MCP `preflight` align `isError` and exit code with its normalized `incomplete` decision when checks are skipped.
- Full test suite: 1087 passed, 0 failed, 5 platform-specific skips; version 0.196.0.

## 0.193.0

- Validate MCP preflight diff statistics and ensure top-level status agrees with check results before deriving the decision; inconsistent reports fail closed as incomplete.
- Normalize MCP `preflight` results around a stable `decision` (`pass`, `fail` or `incomplete`), including a fail-closed structured response when the CLI report is unavailable.
- Advertise the canonical MCP `check` response through `tools/list.outputSchema`, covering pass, fail and incomplete verdicts without changing existing responses.
- Advertise the MCP `preflight` response through `tools/list.outputSchema`, including gate statuses, diff statistics and injection scope.
- Reject empty MCP preflight check arrays as incomplete rather than treating an empty report as a passing gate.
- Make the MCP `check` contract classify malformed or missing preflight reports as `CHECK_INCOMPLETE`, with a direct regression test and the same readable recovery guidance.
- Make the oversized-diff slicing test bypass the response cache so it consistently verifies both local API requests.
- Full test suite: 1086 passed, 0 failed, 5 platform-specific skips; version 0.193.0.

## 0.191.0

- Add stable structured MCP errors for invalid `metrics` arguments (`INVALID_INPUT`) and unavailable configured metrics sources (`METRICS_UNAVAILABLE`), preserving readable error messages.

## 0.190.0

- Return stable `structuredContent.code` values for MCP input and policy denials while preserving existing error text: `INVALID_INPUT`, `WRITE_PERMISSION_REQUIRED` and `CONFIRMATION_REQUIRED`.
- Add stable MCP error codes for unknown tools, tools unavailable in the compact profile, and exhausted model-call budgets.
- Add regression coverage for confirmation denials from `mitosis apply` and `mayday rollback`.
- Expose the enforced MCP tool coverage manifest at `oc-pilot://coverage`, including write/confirmation policy, compact profile, server version and digest for firewall clients.
- Full test suite: 1084 passed, 0 failed, 5 platform-specific skips; version 0.191.0.

## 0.188.0

- Clarify the six default MCP tool descriptions in `tools/list`: target input, offline/read-only behavior, result shape, and the write permission required by `flight_prove`.
- Add protocol-level regression checks for compact-profile descriptions and safety annotations.
- Full test suite: 1083 passed, 0 failed, 5 platform-specific skips; version 0.188.0.

## 0.187.0

- Publish oc-pilot in the official MCP Registry with the verified npm ownership marker and current stdio package metadata.
- Full test suite: 1083 passed, 0 failed, 5 platform-specific skips; version 0.187.0.

## 0.186.0

- `guard --save` pins the coverage manifest to `.oc-pilot/coverage.json`; `guard --check` now compares that pinned file with the current build and fails when the pin is stale or declares a writer as read, so a firewall cannot be bound to an outdated digest.
- `doctor` lists foreign MCP servers even when no oc-pilot client is configured, marking their write surface as unknown instead of hiding them.
- Full test suite: 1083 passed, 0 failed, 5 platform-specific skips; version 0.186.0.

## 0.185.0

- Add `oc-pilot guard` (MCP group): a per-call coverage manifest a firewall can pin — each tool's policy, write actions and flags, confirm gates, compact profile and a `sha256:` digest read from the same gate tables `oc-pilot-mcp` enforces. `--check` fails on drift between a declaration and the enforced gate; `--json` emits the manifest.
- Move the MCP read-only gate chain into `src/core/guard.ts`, so declarations and enforcement share one source of truth. Refusal texts and read-only behaviour are unchanged.
- `doctor` now inventories every configured MCP server (Claude Code, Cursor, Gemini CLI, VS Code, Windsurf, OpenCode, ZCode, Codex and `.agents`) with its transport and, for oc-pilot, whether the entry is read-only or write-capable; a write-capable entry warns and servers without a coverage declaration are marked unknown.
- `guard --verify <file>` checks an external coverage declaration against the enforced gates: a `tools` array or a name-to-policy map, with an optional digest. Declaring a real writer as read is an error, undeclared tools and over-strict policies are warnings, and a digest mismatch fails, so a firewall policy cannot silently drift from the server it guards.
- Full test suite: 1081 passed, 0 failed, 5 platform-specific skips; version 0.185.0.

## 0.184.0

- Harden injection, secret, diff, test-weakening, impact, and related analyzers against path, line-number, encoding, state-file, symlink, and scope edge cases.
- Align CLI and MCP injection scope controls and JSON reporting, including skipped-file and fix results.
- Full test suite: 1066 passed, 0 failed, 5 platform-specific skips; version 0.184.0.

## 0.183.0

- Accept repeated and comma-separated --include/--exclude patterns in injection, with matching help and regression coverage.
- Full test suite: 1021 passed, 5 platform-specific skips; version 0.183.0.

## 0.182.0

- Scope preflight injection scans to changed files by default, provide explicit whole-repository and path filters, and report the effective scope.
- Replace npm-only dependency usage errors in unsupported projects with explicit successful unsupported results; preflight names the skip, including Python manifests.
- Full test suite: 1020 passed, 5 platform-specific skips; version 0.182.0.

## 0.181.0

- Reduce hidden-Unicode false positives by exempting emoji joiners and a leading BOM, lower uncontextualized findings to low, and require explicit file selection before destructive cleanup.
- Full test suite: 1014 passed, 5 platform-specific skips; version 0.181.0.

## 0.180.0

- Extend the lightweight AQL code graph with Python, Go and Rust declaration/import matchers; report skipped source extensions in text and JSON, and document the supported scope.
- Full test suite: 1013 passed, 5 platform-specific skips; version 0.180.0.

## 0.179.0

- Add a first-screen animated demo, concise Quickstart, workflow comparison, and bilingual repository-discovery guidance.
- Harden Flight Recorder event verification against malformed fields, non-canonical timestamps, incorrect digests, and broken chain links.
- Full test suite: 1012 passed, 5 platform-specific skips; version 0.179.0.

## 0.178.0

- Harden Flight Recorder storage reads: bound journal and metadata sizes, reject symlink/replaced files, validate metadata before use, and fail closed with recovery-oriented errors.
- Validate session lifecycle integrity: require one initial `session.start`, forbid duplicate starts and events after `session.end`.
- Add regression coverage for malformed metadata, invalid identifiers and fields, oversized files, symlinked storage, and invalid lifecycle sequences.
- Full test suite: 1009 passed, 5 platform-specific skips; version 0.178.0.

## 0.177.0

- Harden Flight Recorder integrity: malformed events poison the chain, and writes or finalization refuse to extend a tampered active journal.
- Align bilingual documentation and security guidance with the published release, MIT licensing, data boundaries, and inspectable security tests.
- Full test suite: 1007 passed, 5 platform-specific skips; version 0.177.0.

## 0.176.9

- Validate Flight event payload fields by event kind when present while preserving optional legacy payload fields.
- Full test suite: 1003 passed, 5 platform-specific skips; version 0.176.9.

## 0.176.8

- Reject Flight bundles whose declared verification disagrees with the recomputed event chain or whose checkpoint list conflicts with checkpoint events.
- Full test suite: 1003 passed, 5 platform-specific skips; version 0.176.8.

## 0.176.7

- Validate imported Flight bundles against the supported v1 schema and bound file reads before parsing.
- Full test suite: 1003 passed, 5 platform-specific skips; version 0.176.7.

## 0.176.6

- Save Vaccine and Warden policy state atomically, with exclusive temporary files and symlink-destination rejection.
- Give bounded Git-backed hygiene scoring more time under concurrent test/CI load.
- Full test suite: 1002 passed, 5 platform-specific skips; version 0.176.6.

## 0.176.5

- Correct the antibody symlink test to assert the store's safe-read rejection, which occurs before any write attempt.
- Full test suite: 1002 passed, 3 platform-specific skips; version 0.176.5.

## 0.176.4

- Fix receipt symlink test to assert the structured error hint so CI and release validation pass.
- Save learned antibody signatures atomically and reject symlink destinations.
- Full test suite: 1002 passed, 3 platform-specific skips; version 0.176.4.

## 0.176.3

- Save evidence receipts atomically through an exclusive temporary file and reject symlink destinations, preserving existing receipts if replacement fails.
- Full test suite: 1002 passed, 2 platform-specific skips; version 0.176.3.

## 0.176.2

- Bind `intent verify` receipts to a stable worktree fingerprint captured before reading verification inputs; abort before saving a receipt if tests or concurrent processes alter files, or a reliable fingerprint cannot be collected.
- Full test suite: 1002 passed, 1 platform-specific skip; version 0.176.2.

## 0.176.1

- Fix the complete-path `intent verify` integration fixture to use a portable test command, allowing CI and release validation to exercise the passing evidence path.
- Full test suite: 1000 passed, 1 platform-specific skip; version 0.176.1.

## 0.176.0

- Add `intent verify` to combine saved acceptance criteria, an actual test run, offline preflight, and a model-backed Intent assessment in one evidence receipt; return success only when all gates pass and evidence is complete.
- Full test suite: 1000 passed, 1 platform-specific skip; version 0.176.0.

## 0.175.19

- Report missing changed paths as unresolved ecosystem scan advisories so the low-severity gate cannot silently pass; distinguish deleted files from unresolved paths.
- Full test suite: 998 passed, 1 platform-specific skip; version 0.175.19.

## 0.175.18

- Report advisories when ecosystem import scans skip changed files due to scan limits or unreadable and oversized content.
- Full test suite: 996 passed, 1 platform-specific skip; version 0.175.18.

## 0.175.17

- Reject malformed architecture boundary policies as a whole, including unexpected fields and invalid rules, instead of accepting a partial policy.
- Full test suite: 996 passed, 1 Windows-specific skip; version 0.175.17.

## 0.175.16

- Reject Warden policies containing malformed, unsupported or invalid rules instead of silently dropping rules and weakening the configured policy.
- Full test suite: 996 passed, 1 Windows-specific skip; version 0.175.16.

## 0.175.15

- Fail closed when a finding baseline is malformed, unsupported, oversized or contains invalid/duplicate entries; use a bounded descriptor read and preserve prior findings instead of treating corrupt data as an empty baseline.
- Full test suite: 995 passed, 1 Windows-specific skip; version 0.175.15.

## 0.175.14

- Fail closed when the antibody-signature store is malformed, unsupported, duplicated, non-regular or oversized; use bounded reads and preserve the existing store instead of silently dropping invalid signatures. Preserve legacy IDs such as `ab_test`.
- Full test suite: 993 passed, 1 Windows-specific skip; version 0.175.14.

## 0.175.13

- Make the Hemorrhage unrelated-diff regression deterministic by comparing stdout instead of short wall-clock timings; retain separate coverage for time-based measurements. This addresses a CI flake where scheduler jitter produced a statistically significant apparent improvement.
- Full test suite: 991 passed, 1 platform-specific skip; version 0.175.13.

## 0.175.12

- Fail closed on malformed, unsupported, duplicate, non-regular or oversized vaccine stores; use a bounded descriptor read and preserve existing bytes rather than silently dropping invalid entries. Keep compatibility with existing non-generated IDs such as `vac_test`.
- Full test suite: 991 passed, 1 Windows-specific skip; version 0.175.12.

## 0.175.11

- Fail closed when the quarantine store is oversized, malformed, unsupported, or contains invalid/duplicate entries. Preserve the original data instead of silently filtering it or replacing it with an empty store.
- Full test suite: 989 passed, 1 Windows-specific skip; version 0.175.11.

## 0.175.10

- Validate Mirage v1 cassettes with bounded reads and strict nested-field checks before displaying or replaying them; malformed or oversized cassettes fail closed before the command runs. Clarify Mirage only records/replays intercepted fetch and Date behavior and is not a sandbox.
- Full test suite: 987 passed, 1 Windows-specific skip; version 0.175.10.

## 0.175.9

- Correct the Hyper Chamber constructor-escape regression test, which previously asserted the host-process leak, and isolate injected capabilities inside the VM realm with dynamic code generation disabled. Existing simulated time, timers, and telemetry remain covered. VM execution is not OS isolation.
- Full test suite: 985 passed, 1 Windows-specific skip; version 0.175.9.

## 0.175.8

- Disable dynamic string and WebAssembly code generation in the Hyper Chamber VM; regression coverage confirms constructor-based access to the worker process is blocked. This is defense-in-depth for a VM, not OS-level isolation.
- Full test suite: 984 passed, 1 Windows-specific skip; version 0.175.8.

## 0.175.7

- Close a constructor escape in the instrumented Cuckoo VM that exposed the worker process through injected host callbacks. Create mocked capabilities inside the VM realm, restrict host bridges to primitive strings, and disable dynamic string/wasm code generation. This remains VM-level isolation, not an OS sandbox.
- Full test suite: 983 passed, 1 Windows-specific skip; version 0.175.7.

## 0.175.6

- Close a Node VM constructor escape that exposed the worker process through injected host functions; create sandbox APIs inside the VM context and disable dynamic string/wasm code generation. Keep normal function expressions working and classify code-generation denial as blocked.
- Full test suite: 982 passed, 1 Windows-specific skip; version 0.175.6.

## 0.175.5

- Treat malformed signatures on direct receipt objects as invalid during verification, even when no public key is supplied; report the signature-format failure explicitly.
- Full test suite: 981 passed, 1 Windows-specific skip; version 0.175.5.

## 0.175.4

- Enforce canonical Base64 Ed25519 signatures both when loading receipt files and when verifying a receipt object directly, rejecting malformed encodings before crypto verification.
- Full test suite: 981 passed, 1 Windows-specific skip; version 0.175.4.

## 0.175.3

- Validate receipt signatures as canonical Base64 Ed25519 values with exactly 64 decoded bytes before accepting the receipt envelope.
- Full test suite: 980 passed, 1 platform-specific skip; version 0.175.3.

## 0.175.2

- Make the `ready --fix` CLI regression test resolve the test-local oc-pilot binary explicitly, avoiding environment-dependent selection from the host PATH.
- Full test suite: 980 passed, 1 platform-specific skip; version 0.175.2.

## 0.175.1

- Require canonical UTC ISO timestamps in receipts; reject impossible or ambiguous date strings before verification.
- Full test suite: 980 passed, 1 Windows-specific symlink skip; version 0.175.1.

## 0.175.0

- Harden receipt loading as a versioned contract: reject unsupported versions and malformed envelope metadata before verification, with actionable version diagnostics while preserving documented legacy v1 optional fields.
- Add adversarial read/verify/render fixtures for legacy compatibility, invalid envelopes, forged/duplicate Intent evidence, warning separation and tampered hashes; document the Intent-to-receipt workflow and explicit trust boundaries in English and Russian.
- Full test suite: 980 passed, 1 Windows-specific symlink skip; version 0.175.0.

## 0.174.1

- Match Intent assessment verdicts only to an exact normalized criterion text; duplicate or missing matches remain unverifiable.
- Full test suite: 977 passed, 1 platform-specific skip; version 0.174.1.

## 0.174.0

- Harden Intent assessments end to end: require exact criterion-text matches, reject ambiguous duplicate model verdicts, and validate canonical IDs and unique criteria in receipts.

## 0.173.15

- Reject receipt artifacts containing duplicate preflight check IDs so duplicate entries cannot conceal missing required checks.
- Full test suite: 976 passed, 1 platform-specific skip; version 0.173.15.

## 0.173.14

- Render incomplete preflight evidence as incomplete when required checks are missing or skipped, matching receipt evidence status.
- Full test suite: 976 passed, 1 platform-specific skip; version 0.173.14.

## 0.173.13

- Treat an empty preflight check list as not run in receipt rendering instead of implying a pass.
- Full test suite: 975 passed, 1 platform-specific skip; version 0.173.13.

## 0.173.12

- Report mixed preflight results as passed with skips and include the skipped check count in receipt rendering.
- Full test suite: 974 passed, 1 platform-specific skip; version 0.173.12.

## 0.173.11

- Render receipts with every preflight check skipped as 'not run' rather than implying that preflight passed.
- Full test suite: 973 passed, 1 platform-specific skip; version 0.173.11.

## 0.173.10

- Document Intent assessment receipt output in the CLI reference and oc-pilot skill, including the separation from test and preflight evidence.
- Full test suite: 972 passed, 1 platform-specific skip; version 0.173.10.

## 0.173.9

- Add opt-in Intent assessment receipts linked to saved canonical criterion IDs and the checked diff; keep drift, tests and preflight distinct from Intent satisfaction.
- Full test suite: 972 passed, 1 platform-specific skip; version 0.173.9.

## 0.173.8

- Carry polygraph regex-start context across diff lines for return and control-condition statements without leaking past ordinary statements.
- Full test suite: 969 passed, 1 platform-specific skip; version 0.173.8.

## 0.173.7

- Recognize regex literals after `else` and `do` statement prefixes so assertion-like pattern text is not mistaken for test evidence.
- Full test suite: 968 passed, 1 platform-specific skip; version 0.173.7.

## 0.173.6

- Recognize regex literals after control-statement conditions as non-code evidence while preserving actual assertions in those statement bodies.
- Full test suite: 967 passed, 1 platform-specific skip; version 0.173.6.

## 0.173.5

- Extend polygraph regex-literal regression coverage for interpolation contexts, division operators, escapes and flags.
- Full test suite: 966 passed, 1 platform-specific skip; version 0.173.5.

## 0.173.4

- Ignore assertion-like text inside regex literals when detecting polygraph test evidence, without masking assertions that follow a regex.
- Full test suite: 963 passed, 1 platform-specific skip; version 0.173.4.

## 0.173.3

- Ignore assertion-like text in nested template literals while preserving executable assertion detection in interpolation expressions.
- Full test suite: 961 passed, 1 platform-specific skip; version 0.173.3.

## 0.173.2

- Ignore assertions in template literal text while recognizing executable assertions inside interpolation expressions for polygraph test evidence.
- Full test suite: 958 passed, 1 platform-specific skip; version 0.173.2.

## 0.173.1

- Ignore assertions inside comments and string literals when polygraph evaluates whether a test-added claim has visible test evidence.
- Full test suite: 956 passed, 1 platform-specific skip; version 0.173.1.

## 0.173.0

- Make polygraph evidence conservative: require a visible assertion for positive test claims and never infer security improvement from keywords or absent SAST findings.
- Full test suite: 955 passed, 1 platform-specific skip; version 0.173.0.

## 0.172.0

- Validate persisted Intent criterion IDs against normalized text, reject duplicates and invalid source bounds instead of silently accepting altered state.
- Full test suite: 954 passed, 1 platform-specific skip; version 0.172.0.

## 0.171.0

- Expose Intent Compiler set and drift through the existing full-profile MCP intent tool, with explicit confirmation and write-permission gates.
- Full test suite: 953 passed, 1 platform-specific skip; version 0.171.0.

## 0.170.0

- Add persisted Intent Compiler criteria with stable IDs and explicit drift review against the saved HEAD and tracked diff; preserve model-backed checks as the only satisfaction verdict.
- Harden receipt loading with a 16 MiB descriptor-bounded read and regular-file identity checks.
- Full test suite: 952 passed, 1 platform-specific skip; version 0.170.0.

## 0.169.0

- Validate receipt JSON structure before downstream verification, rejecting malformed nested evidence safely while preserving compatibility with legacy optional fields.
- Full test suite: 948 passed; version 0.169.0.

## 0.168.0

- Receipt verification now emits advisory `verificationWarnings` for unsigned or unverifiable signatures, unchecked worktree fingerprints, and unavailable HEAD state. These warnings do not alter integrity or evidence verdicts.
- 947 tests; version 0.168.0.

## 0.167.0

- Add stable receipt evidence reason codes for missing tests, failed tests, and failed, skipped, or missing preflight checks.
- Full test suite: 946 passed; version 0.167.0.

## 0.166.0

- Add regression coverage proving MCP receipt creation returns the persisted receipt when configured project tests fail, while marking the tool result as an error.
- Full test suite: 946 passed; version 0.166.0.

## 0.165.0

- Add full-profile MCP receipt creation with explicit per-call confirmation and server-side write permission; preserve saved receipt evidence on policy failure.
- Full test suite: 945 passed; version 0.165.0.

## 0.164.0

- Bind completion receipts to a bounded fingerprint of tracked and untracked worktree content; verification now detects edits made after receipt creation and marks legacy or unbounded snapshots as unchecked.
- Full test suite: 944 passed; version 0.164.0.

## 0.163.0

- Add opt-in `--require-complete` to receipt verification; keep receipt integrity separate from test/preflight evidence and preserve the legacy default exit code.
- MCP `receipt_verify` supports `require_complete: true`; document policy verdicts and test CLI/MCP behavior.
- 940 tests; version 0.163.0.

## 0.163.0

- Major quality-gate and MCP update: repository hygiene, cache retention, modular flight pipeline, lazy CLI routes, compact MCP profiles, AI Hygiene Score, SARIF, Slop Guard, dependency checks, butterfly, blindfold, apoptosis, and aggregate metrics.
- MCP check provides a concise read-only verdict with explicit incomplete status and sanitized findings; compact tool catalog remains six tools.
- 939 tests; version 0.163.0.

## 0.160.0

- `oc-pilot demo` после доказательства печатает блок `Next:` с тремя следующими шагами: `prove`, `flight start` и `setup --all`.
- 908 тестов; версия 0.160.0.

## 0.159.0

- `oc-pilot demo` — доказательство за 20 секунд во временном репозитории: полёт, чекпоинт и proven-claim по переходу fail-to-pass, без настройки и модели.
- Быстрый старт в README.md и README.ru.md начинается с `npx oc-pilot demo`; упоминание в `llms.txt`; 908 тестов; версия 0.159.0.

## 0.158.0

- `flight prove --claim "<утверждение>" -- <команда>` доказывает утверждение: проверка падает на базовом коммите, проходит после чекпоинта и остаётся зелёной в текущем дереве; вердикты proven / rejected / unproven / regressed.
- Новый MCP-инструмент `flight_prove` (write); документация; 907 тестов; версия 0.158.0.

## 0.157.0

- `flight checkpoint --label` теперь требует уникальную метку в полёте: повторная метка даёт код 2, чтобы ссылки `--to/--from`, `restore`, `replay`, `diff` и `bisect` не были двусмысленными.
- Добавлен `llms.txt` с кратким описанием проекта для AI-агентов и расширены npm-ключевые слова; HELP уточняет уникальность метки; 906 тестов; версия 0.157.0.

## 0.156.0

- `flight diff --bundle` теперь возвращает код 2 для повреждённого бандла, как и остальные команды чтения bundle.
- 905 тестов; версия 0.156.0.

## 0.155.0

- `flight diff --bundle <файл> [--to <метка|commit>]` показывает патч чекпоинта из экспортированного бандла без локального журнала.
- MCP `flight_diff` принимает `bundle`; документация; 905 тестов; версия 0.155.0.

## 0.154.0

- `flight stats --html` показывает последний полёт: id, имя, статус и время старта в отдельном блоке дашборда.
- Документация; 904 теста; версия 0.154.0.

## 0.153.0

- `flight stats` показывает последний полёт: id, имя и статус (активен или завершён) в текстовом отчёте.
- Документация; 904 теста; версия 0.153.0.

## 0.152.1

- Некорректные числовые опции flight (`--limit`, `--last`, `--keep`, `--older-than`) теперь дают код выхода 2, как и неизвестный тип события, а не 1.
- HELP уточняет, что код 2 означает в том числе некорректную опцию.
- 904 теста; версия 0.152.1.

## 0.152.0

- `flight compare` показывает число заметок в каждой сессии: в текстовом отчёте и в HTML-карточках.
- Документация; 904 теста; версия 0.152.0.

## 0.151.0

- `flight delete <id> [--dry-run]` удаляет один записанный полёт, не трогая активный; `--dry-run` показывает, что будет удалено.
- Новый MCP-инструмент `flight_delete` (write), документация; 904 теста; версия 0.151.0.

## 0.150.0

- `flight status` без активного полёта показывает последнюю сессию: id, имя, число событий, чекпоинтов и заметок.
- MCP `flight_status` возвращает `last` и называет её в сводке; 903 теста; версия 0.150.0.

## 0.149.0

- `flight status` показывает число заметок, а `flight grep` ищет ещё и по меткам чекпоинтов и именам полётов.
- 902 теста; версия 0.149.0.

## 0.148.0

- `flight bisect` без чекпоинтов теперь возвращает код 2, как `replay`, `restore` и `diff`.
- 902 теста; версия 0.148.0.

## 0.147.0

- `flight show`, `flight summary` и `flight html` с `--bundle` теперь проверяют digest бандла и возвращают код 2 при изменении манифеста, а не только при повреждённой цепочке.
- 902 теста; версия 0.147.0.

## 0.146.0

- `flight grep --bundle` и `flight compare --bundles` теперь проверяют digest бандла, а не только хеш-цепочку: правка манифеста без изменения событий даёт код 2.
- Документация; 902 теста; версия 0.146.0.

## 0.145.0

- `flight list` показывает число заметок в каждой сессии; `FlightListEntry` получил поле `notes`.
- Документация; 902 теста; версия 0.145.0.

## 0.144.0

- `flight grep --bundle` теперь возвращает код 2, если цепочка событий в бандле повреждена; `flight compare --bundles` уже вёл себя так.
- Документация; 902 теста; версия 0.144.0.

## 0.143.0

- `flight grep <текст> --bundle <файл>` ищет по экспортированному бандлу без локального журнала; MCP `flight_grep` принимает `bundle`.
- Документация; 902 теста; версия 0.143.0.

## 0.142.0

- `flight grep <текст> --kind <тип>` ограничивает поиск одним типом события (note, command.start, command.end и др.); MCP `flight_grep` принимает `kind`.
- Документация; 901 тест; версия 0.142.0.

## 0.141.0

- `flight stats` и `flight stats --html` теперь считают заметки: в `FlightStats` появилось поле `notes`, в текстовом отчёте — «заметки», в дашборде — карточка Notes.
- Документация; 901 тест; версия 0.141.0.

## 0.140.0

- `flight show --kind <тип> --last <n>` фильтрует события журнала по типу и оставляет последние n; цепочка по-прежнему проверяется целиком.
- MCP `flight_show` принимает `kind` и `last`; документация; 901 тест; версия 0.140.0.

## 0.139.0

- `flight grep <текст> [--id <id>] [--limit <n>]` ищет по заметкам, командам и выводу команд во всех полётах без учёта регистра.
- Новый MCP-инструмент `flight_grep` (read-only), документация; 900 тестов; версия 0.139.0.

## 0.138.1

- `flight restore`, `replay`, `diff` и `bisect` с неизвестным чекпоинтом (и полёт без чекпоинтов) теперь завершаются кодом 2, как обещает контракт exit-кодов.
- 899 тестов; версия 0.138.1.

## 0.138.0

- `flight summary` и `flight html` теперь возвращают код 2, если хеш-цепочка полёта повреждена; раньше они молча завершались с 0, в отличие от `show` и `verify`.
- Документация; 899 тестов; версия 0.138.0.

## 0.137.0

- `--output` у flight-команд теперь разрешается относительно `--cwd`, а не текущей директории оболочки; `flight export --cwd <репо> --output bundle.json` пишет файл в целевой репозиторий.
- 899 тестов; версия 0.137.0.

## 0.136.1

- `flight html` пересчитывает хеш-цепочку из событий, поэтому `--bundle` больше не показывает подделанный бандл как «chain valid»; ошибки цепочки выводятся в отчёте.
- 898 тестов; версия 0.136.1.

## 0.136.0

- `flight compare --bundles <a> <b>` сравнивает два экспортированных bundle без локального журнала; ядро получило `compareFlightShows`, MCP `flight_compare` принимает `bundles`.
- Документация; 898 тестов; версия 0.136.0.

## 0.135.0

- `flight summary` теперь включает секцию «Заметки» со всеми `flight note` событиями.
- Документация; 897 тестов; версия 0.135.0.

## 0.134.0

- `flight note <текст>` добавляет заметку в хеш-цепочку активного полёта: она видна в `show`, `summary`, HTML и экспорте.
- Новый MCP-инструмент `flight_note` (write), документация; 897 тестов; версия 0.134.0.

## 0.133.0

- `flight export --bundle <файл> --key <файл>` переподписывает готовый bundle (например, после ротации ключа) без локального журнала; повреждённый bundle отвергается.
- MCP `flight_export` принимает `bundle`, документация; 896 тестов; версия 0.133.0.

## 0.132.0

- `flight show [<id>] --bundle <файл>` читает полёт из экспортированного bundle без локального журнала; `flight_show` в MCP принимает `bundle`.
- Документация; 895 тестов; версия 0.132.0.

## 0.131.0

- `flight summary --bundle <файл>` собирает Markdown-сводку из экспортированного bundle без локального журнала; цепочка пересчитывается по событиям бандла.
- MCP `flight_summary` принимает `bundle`, документация; 895 тестов; версия 0.131.0.

## 0.130.0

- `flight summary [--id <id>] [--output <файл>]` собирает Markdown-сводку полёта: метаданные, чекпоинты, команды с кодами и длительностью, состояние хеш-цепочки.
- Новый MCP-инструмент `flight_summary` (read-only), документация; 894 теста; версия 0.130.0.

## 0.129.0

- `flight html --bundle <файл>` рендерит HTML-отчёт из экспортированного бандла без локального журнала; MCP `flight_html` принимает `bundle`.
- Документация; 893 теста; версия 0.129.0.

## 0.128.1

- `flight verify` без id теперь проверяет активный или последний полёт; раньше команда требовала `--id`, хотя справка обещала необязательный id.
- Справка `flight` описывает реальные коды возврата: `exec` возвращает код команды (124 при таймауте), `bisect` — 1 при первом сбое; 892 теста; версия 0.128.1.

## 0.128.0

- `flight show [<id>]` без идентификатора берёт активный или последний полёт; раньше команда требовала `--id`.
- Ошибки «полёт не запущен», неизвестный или некорректный id теперь возвращают код 2, как обещает контракт exit-кодов; документация; 892 теста; версия 0.128.0.

## 0.127.0

- `flight verify --all` проверяет хеш-цепочки всех полётов и возвращает сводку: целые, повреждённые и ошибки по каждой сессии; exit code 2 при повреждении.
- MCP `flight_verify` принимает `all`; документация; 891 тест; версия 0.127.0.

## 0.126.0

- `flight list [--limit <n>]` показывает только последние полёты; `--json` отдаёт `{flights}`.
- Новый MCP-инструмент `flight_list` (read-only), документация; 890 тестов; версия 0.126.0.

## 0.125.0

- `flight restore --dry-run` показывает файлы, которые изменятся, без изменения worktree; `flight_restore` в MCP принимает `dry_run`.
- Документация; 890 тестов; версия 0.125.0.

## 0.124.1

- `flight keygen --output` теперь пишет ключ с правами 0600 (на POSIX), а не 0644; ключ по-прежнему не печатается в лог.
- 890 тестов; версия 0.124.1.

## 0.124.0

- `flight restore <метка|commit> [--id] [--force]` восстанавливает рабочее дерево из чекпоинта, не двигая HEAD; грязное дерево требует `--force`.
- Новый MCP-инструмент `flight_restore` (write), документация; 889 тестов; версия 0.124.0.

## 0.123.0

- `flight keygen [--output <файл>]` генерирует случайный HMAC-ключ для подписи flight-экспортов; ключ не печатается в лог.
- Документация; 888 тестов; версия 0.123.0.

## 0.122.0

- `flight stats --html` собирает self-contained дашборд журнала: карточки сессий, событий, команд, чекпоинтов, ошибок и длительности, плюс таблица частых команд.
- Документация; 887 тестов; версия 0.122.0.

## 0.121.0

- `flight compare --html` собирает self-contained визуальный отчёт сравнения двух полётов: карточки сессий, уникальные команды, расхождения exit code и итоговое дерево.
- Документация; 886 тестов; версия 0.121.0.

## 0.120.1

- `flight export`, `html`, `replay`, `diff` и `bisect` без `--id` теперь берут последний полёт, если активного нет; раньше после `flight end` они падали с «Полёт не запущен».
- 885 тестов; версия 0.120.1.

## 0.120.0

- `flight export --key <файл>` подписывает дайджест бандла через HMAC-SHA256; `flight verify-bundle <файл> [--key <файл>]` проверяет дайджест, хеш-цепочку и подпись.
- MCP `flight_export` принимает `key`, новый read-only `flight_verify_bundle`; документация; 884 теста; версия 0.120.0.

## 0.119.0

- `flight prune [--keep <n>] [--older-than <дней>] [--dry-run]` удаляет старые завершённые полёты, сохраняя активный и N последних; `--dry-run` показывает план.
- Новый MCP-инструмент `flight_prune` (write), документация; 883 теста; версия 0.119.0.

## 0.118.0

- `flight stats [--json]` суммирует журнал полётов: сессии, события, команды, чекпоинты, ошибки, длительность и частые команды.
- Новый MCP-инструмент `flight_stats` (read-only), документация; 882 теста; версия 0.118.0.

## 0.117.0

- `flight html [--id] [--output]` собирает self-contained HTML-отчёт сессии: таймлайн событий, чекпоинты с патчами, вывод команд и статус хеш-цепочки; всё экранировано и без внешних ресурсов.
- Новый MCP-инструмент `flight_html` (read-only), документация; 881 тест; версия 0.117.0.

## 0.116.0

- `flight compare <id-a> <id-b>` сравнивает две сессии: число событий, команд и чекпоинтов, длительность, общие и уникальные команды, расхождения exit code и совпадение итогового дерева.
- Новый MCP-инструмент `flight_compare` (read-only), CLI-действие `compare` и документация; 880 тестов; версия 0.116.0.

## 0.115.1

- `flight replay --to <метка|commit>` разворачивает чекпоинт в отдельный worktree; `flight bisect -- <команда>` прогоняет команду по чекпоинтам и останавливается на первом сбое; `flight diff` сравнивает базовый коммит и чекпоинты; `flight export` пишет redacted-бандл с sha256-дайджестом.
- MCP-инструменты `flight_replay`, `flight_bisect`, `flight_diff` и `flight_export`; CLI help и README документируют новые действия.
- 879 тестов; версия 0.115.1.

## 0.115.0

- Добавлена команда `flight` — чёрный ящик агентской сессии: хеш-цепочка событий, чекпоинты всего worktree через висячие git-коммиты, запись команд и хвостов вывода, проверка целостности.
- `flight start|exec|checkpoint|status|list|show|verify|end`; журнал в `.git/oc-pilot/flights/<id>/events.jsonl`, локально, NDJSON и без зависимостей.
- MCP-инструменты `flight_start`, `flight_exec`, `flight_checkpoint`, `flight_status`, `flight_show`, `flight_verify`, `flight_end`; write-действия требуют `--allow-write`.
- README, README.ru и docs/integrations описывают новую команду; 875 тестов; версия 0.115.0.

## 0.114.11

- Добавлены `AGENTS.md` и `.oc-pilot.json`: `ready` теперь проходит проверки docs и config, а агент получает команды и релизный чек-лист проекта.
- `AGENTS.md` фиксирует стек, ограничения, сборку, тесты и порядок релиза; `.oc-pilot.json` задаёт `npm test`.
- Убран лишний расчёт summary в `sast` до применения baseline.
- 867 тестов; версия 0.114.11.

## 0.114.10

- `doctor` теперь корректно описывает состояние git-репозитория и не показывает ok-проверку управляемого хука одновременно с предупреждением о нём.
- Если бинарник в управляемом хуке отсутствует, его версия не определяется или не совпадает с запущенным CLI, `doctor` выдаёт одно предупреждение со списком хуков и путём бинарника; при совпадении версии — отдельная ok-проверка на каждый хук.
- README уточняет проверку версии бинарника хука; 867 тестов; версия 0.114.10.

## 0.114.9

- Убраны неиспользуемые экспорты (`resolveTextInput`, `readPatch`, `pruneSnapshots`, `clearWardenPolicy`, `SYSTEM_PROMPT`), из-за которых `slop` показывал мёртвый код.
- Константы путей `BEACON_PATH`, `PASSPORT_PATH`, `QUARANTINE_STORE`, `VACCINE_STORE` и `WARDEN_POLICY` теперь используются в функциях путей вместо повторяющихся литералов.
- `parsePromptLang` использует общие `PROMPT_LANGS` и `isPromptLang`; добавлены тесты алиасов en/ru.
- Slop Index проекта снизился с 37 до 30, мёртвых экспортов больше нет; 866 тестов; версия 0.114.9.

## 0.114.8

- `slop` больше не считает мёртвым экспорт, который используется внутри своего же модуля: при подсчёте ссылок учитываются вхождения имени в том же файле, а не только импорты из других файлов.
- Это убирает ложные срабатывания на внутренних helper-функциях и снижает Slop Index проекта с 55 до 37.
- 864 теста; версия 0.114.8.

## 0.114.7

- `ready` теперь проверяет оба управляемых хука, `pre-commit` и `pre-push`: если хотя бы один использует устаревший бинарник, проверка хуков показывает предупреждение, а не pass.
- Версия и путь бинарника определяются один раз для обоих хуков; README описывает покрытие pre-push.
- 863 теста; версия 0.114.7.

## 0.114.6

- `ready` и `doctor` теперь сравнивают версию найденного бинарника хука с текущим CLI. Устаревший глобальный `oc-pilot` больше не выглядит здоровым хуком: отчёт предупреждает, какую версию запустит pre-commit.
- Общие `readBinaryVersion`, `parseBinaryVersion` и `versionInvocation` вынесены в `src/core/hooks.ts`; на Windows локальный `.cmd`-шим выбирается раньше shell-обёртки, поэтому проверка версии работает и там.
- README описывает проверку версии; 861 тест; версия 0.114.6.

## 0.114.5

- `resolveHookBinary` проверяет, что установленный управляемый хук действительно найдёт oc-pilot: `OC_PILOT_BIN`, локальный `node_modules/.bin/oc-pilot`, затем `PATH`.
- `ready` и `doctor` предупреждают, если хук установлен, но бинарник не находится: раньше такой хук молча пропускал проверку.
- Хук ищет и `oc-pilot.cmd` на Windows; README описывает проверку и порядок поиска. 856 тестов; версия 0.114.5.

## 0.114.4

- `doctor` больше не запускает `.cmd`/`.bat` через `shell: true` с аргументами: версия вызывается через `cmd.exe` с `windowsVerbatimArguments`, поэтому Node 24 не печатает DEP0190.
- Хук `pre-commit`/`pre-push` сначала берёт `OC_PILOT_BIN`, затем локальный `./node_modules/.bin/oc-pilot`, затем глобальный `oc-pilot`; если бинарник не найден, печатает предупреждение и пропускает проверку.
- README описывает порядок поиска бинарника; 848 тестов; версия 0.114.4.

## 0.114.3

- `ready` теперь ищет pre-commit в каталоге из `core.hooksPath`, а не только в `.git/hooks`: husky и общие hooks-каталоги больше не дают ложный fail.
- `ready --fix` и `install-hook` используют один резолвер каталога хуков, поэтому установка и проверка не расходятся.
- `sandbox run` больше не считает запуск worker-процесса частью таймаута скрипта: vm-таймаут остаётся жёстким, а холодный старт Node под нагрузкой не даёт ложный `timeout`.
- Добавлены тесты на `core.hooksPath` для проверки и автоисправления; 845 тестов; версия 0.114.3.

## 0.114.2

- `ready` больше не считает тестовые фикстуры в проверке безопасности: SAST и authz сканируют только продовый код.
- `stripComments` понимает regex-литералы, поэтому кавычки и бэктики внутри регулярок больше не ломают поиск комментариев и не дают ложных находок.
- Намеренные `shell: true` и чтение локального пути помечены `oc-pilot:sast-ignore` с причиной; self-scan репозитория чист.
- 843 теста; версия 0.114.2.

## 0.114.1

- Dogfooding-проход: `clairvoyant` больше не считает сгенерированные `dist/`-файлы и их символы; `mitosis` выносит generated-файлы в отдельный коммит.
- `chronos` считает churn только по запрошенному файлу, а не по всему коммиту, поэтому релизный коммит больше не делает новый файл hotspot.
- `preflight` по умолчанию пропускает тестовые фикстуры в SAST и authz; `--include-tests` возвращает их в скан. `antibody` тоже не учится на тестовых фикстурах.
- README уточняет поведение `--include-tests`; 840 тестов; версия 0.114.1.

## 0.114.0

- Новая команда `tribunal`: три отдельных модельных ревьюера — security, correctness и maintainability — и только находки, подтверждённые кворумом.
- `[TRIBUNAL CONSENSUS]` — подтверждённая проблема, `[TRIBUNAL SPLIT]` — мнение одной линзы, `[TRIBUNAL CLEAN]` — находок нет.
- `--lenses`, `--min-consensus`, `--fail-on consensus|any|never`; split-находка считается зацепкой, а не вердиктом.
- MCP-инструмент `tribunal` и промпт `convene-the-tribunal`; 834 теста; версия 0.114.0.

## 0.113.0

- Новая команда `warden`: проверяет diff против `.oc-pilot/policy.json` — запрещённые пути, содержимое, зависимости и расширения, обязательные тесты и максимум файлов.
- `[POLICY VIOLATION]` показывает правило, файл и доказательство и возвращает код 1; `init` пишет пример политики, `show` печатает текущую.
- Политика детерминированная и офлайн; `init` требует `--allow-write` через MCP.
- MCP-инструмент `warden` и промпт `enforce-the-policy`; 828 тестов; версия 0.113.0.

## 0.112.0

- Новая команда `mirage`: `record` запускает команду с preload и сохраняет ответы `fetch` и значения `Date.now` в кассету; `replay` воспроизводит их без сети.
- `[MIRAGE MISS]` возвращает код 1, если команда запросила незаписанный URL; `list`, `show` и `clear` управляют кассетами.
- Записываются `fetch` и часы, а не произвольные сокеты или нативные модули; `record`/`clear` требуют `--allow-write` через MCP.
- MCP-инструмент `mirage` и промпт `freeze-the-network`; 821 тест; версия 0.112.0.

## 0.111.0

- Новая команда `quarantine`: хранит флейки с владельцем, причиной и сроком в `.oc-pilot/quarantine.json`.
- `check` падает с `[QUARANTINE EXPIRED]`, когда срок истёк, чтобы подавление не стало вечным; `list`, `remove` и `clear` управляют хранилищем.
- `add --test --owner --reason --days --issue`; `add`, `remove` и `clear` требуют `--allow-write` через MCP.
- MCP-инструмент `quarantine` и промпт `quarantine-the-flake`; 817 тестов; версия 0.111.0.

## 0.110.0

- Новая команда `beacon`: `stamp` сохраняет коммит, tree, версию инструмента, агента, модель, команды, проверки и digest в `.oc-pilot/beacon.json`.
- Подпись HMAC (`--key`) или `ssh-keygen` (`--ssh-key`); `verify` ловит `[BEACON TAMPERED]` и `[UNATTRIBUTED]`, `--require-signature` запрещает unsigned.
- `render --markdown` печатает комментарий для PR/check; `clear --force` удаляет beacon; `stamp`/`clear` требуют `--allow-write` через MCP.
- MCP-инструмент `beacon` и промпт `stamp-the-beacon`; 812 тестов; версия 0.110.0.

## 0.109.0

- Новая команда `chronos`: читает историю файла, считает fix/revert/incident/security-маркеры, churn, антитела и вакцины и печатает `[HOTSPOT]`.
- `--limit`, `--since`, `--fail-on-hotspot`; низкий score не доказывает безопасность, а hotspot означает высокий риск при изменении.
- Документация `cuckoo` и `chronos`; MCP-инструмент `chronos` и промпт `read-the-chronicle`; 806 тестов; версия 0.109.0.

## 0.108.0

- Новая команда `cuckoo`: запускает JS/ESM-файл в инструментированной vm-песочнице и показывает запрошенные возможности: fs, net, child_process, env, exit, require, import.
- Реального доступа нет: моки только записывают попытки, а `process.exit` и статический `import`/`export` останавливают выполнение с `[CAPABILITY DENIED]`.
- `--allow` разрешает отдельные виды, `--script-timeout` ограничивает выполнение; чистый файл даёт `[CAPABILITY CLEAN]`.
- MCP-инструмент `cuckoo` и промпт `audit-the-cuckoo`; 802 теста; версия 0.108.0.

## 0.107.0

- Новая команда `hemorrhage`: один и тот же бенчмарк запускается на HEAD и на diff в двух shadow worktree с чередованием порядка, сравниваются медианы, p95 и MAD.
- `[PERFORMANCE REGRESSION]` ставится только при превышении порога, шума и значимости Mann-Whitney (p < 0.05); `--metric time|stdout`, `--direction lower|higher`, `--runs`, `--warmup`, `--threshold`.
- `[PERFORMANCE SAME]` означает, что бенчмарк не доказал регрессию, а не что производительность в порядке везде.
- MCP-инструмент `hemorrhage` и промпт `stop-the-bleeding`; 796 тестов; версия 0.107.0.

## 0.106.0

- Новая команда `clairvoyant`: сопоставляет изменённые файлы и символы с тестами по импортам, упоминаниям и шаблону `*.test` и выбирает минимальный набор для CI.
- `[CI SCOPE]` показывает предсказанные тесты; при пустом scope команда советует полный набор, а `--fail-on-empty` возвращает код 1.
- Карта текстовая и не доказывает покрытие; `--diff`, `--stdin`, `--staged`, `--unstaged`, `--base`, `--include-untracked`, `--json`.
- MCP-инструмент `clairvoyant` и промпт `predict-the-ci-scope`; 790 тестов; версия 0.106.0.

## 0.105.0

- Новая команда `mayday`: `bisect --good <ref> --bad <ref> --command <cmd>` двоичным поиском находит первый коммит, на котором проверка начинает падать, и печатает автора, дату и статистику diff.
- `rollback --to <ref> --confirm` откатывает диапазон через `git revert` в shadow worktree, по желанию прогоняет тесты и оставляет ветку `oc-pilot/mayday-rollback-*` для ревью.
- `reset --hard` и force-push не используются; `[MAYDAY ROLLBACK FAILED]` всё равно оставляет ветку для разбора.
- MCP-инструмент `mayday` и промпт `declare-mayday`; rollback требует `--allow-write` и `confirm=true`; 786 тестов; версия 0.105.0.

## 0.104.0

- Новая команда `scalpel`: по логу падения или команде-репродукции модель предлагает минимальный патч, а oc-pilot применяет текущий diff и патч в shadow worktree и запускает тесты.
- `[SCALPEL FIXED]` означает, что тесты проходят; `[SCALPEL REJECTED]` не применяется, `[SCALPEL UNVERIFIED]` требует ручного прогона; `--apply` записывает только доказанный патч.
- Blast radius показывает затронутые символы и ссылки; `--log`, `--error`, `--command`, `--test-command`, `--test-timeout`, `--no-test`.
- MCP-инструмент `scalpel` и промпт `operate-with-a-scalpel`; `apply` требует `--allow-write`; 780 тестов; версия 0.104.0.

## 0.103.0

- Новая команда `intent`: `check` оценивает каждый критерий приёмки по diff как `met`, `partial`, `unmet` или `unverifiable` и выходит с кодом 1 при `unmet`.
- `intent sphinx` допрашивает требования до кода: вопросы, допущения и тестируемые критерии; при открытых решениях печатает `[REQUIREMENTS AMBIGUOUS]`.
- `--criteria`, `--criteria-text`, `--request`, `--request-file`, `--strict`, diff-флаги и JSON; `met` означает поддержку diff, а не правильность в продакшене.
- MCP-инструмент `intent` и промпты `check-the-criteria`, `interrogate-the-intent`; 772 теста; версия 0.103.0.

## 0.102.0

- Новая команда `mitosis`: `plan` разбивает большой diff на последовательность коммитов по файлам, каталогам или типам, а `apply --confirm` создаёт их в shadow worktree.
- После каждого коммита можно прогнать тестовую команду; при падении ветка останавливается на проблемном коммите, а результат остаётся веткой и патчами в `.oc-pilot/mitosis`.
- `--strategy file|dir|type`, `--max-files`, `--branch`, `--test-command`, `--test-timeout`, `--no-test`, `--force`; plan умеет `--markdown`.
- MCP-инструмент `mitosis` и промпт `split-the-diff`; `apply` требует `--allow-write` и `confirm=true`; 764 теста; версия 0.102.0.

## 0.101.0

- Новая команда `vaccine`: `create --fix HEAD` берёт исправление и его родителя, просит модель написать регрессионный тест и доказывает его в двух shadow worktree.
- Вакцина сохраняется только если тест падает на багованной версии и проходит на исправлении; `[VACCINE REJECTED]` и `[VACCINE ERROR]` ничего не сохраняют.
- `vaccine run` прогоняет все сохранённые вакцины на HEAD, `list`, `forget` и `clear` управляют хранилищем; `create`, `forget` и `clear` требуют `--allow-write` через MCP.
- `createShadow` принимает ref, поэтому вакцины проверяются на исторических коммитах; MCP-инструмент `vaccine` и промпт `inoculate-the-fix`; 757 тестов; версия 0.101.0.

## 0.100.0

- Новая команда `oracle`: один и тот же JSON-корпус прогоняется на чистом HEAD и на diff в двух shadow worktree, stdout и коды выхода сравниваются.
- Любое расхождение даёт `[BEHAVIOR CHANGED]` с точным входом и обоими выходами, совпадение — `[BEHAVIOR SAME]`; `--command` обязан содержать `{input}`.
- `--input`, `--case-timeout`, `--max-cases`, diff-флаги и JSON; совпадение покрывает только переданный корпус, а не все входы.
- MCP-инструмент `oracle` и промпт `compare-the-behavior`; `createShadow` принимает имя worktree; 750 тестов; версия 0.100.0.

## 0.99.0

- Новая команда `passport`: `write` сохраняет коммит, tree, хеши файлов, агента, модель и выполненные проверки в `.oc-pilot/passport.json` и связывает манифест digest-ом.
- `verify` заново хеширует файлы: изменённое дерево даёт `[PASSPORT STALE]`, отредактированный манифест — `[PASSPORT TAMPERED]`; commit-паспорт остаётся валидным для своего коммита.
- `show --markdown` рендерит паспорт для PR, `clear --force` удаляет его; pass ставится только при наличии проверок без fail/warn.
- MCP-инструмент `passport` и промпт `stamp-the-passport`; `write` и `clear` требуют `--allow-write`; 743 теста; версия 0.99.0.

## 0.98.0

- Новая команда `polygraph`: модель извлекает фактические утверждения из сообщения коммита или PR, а детерминированные проверки подтверждают или опровергают их по diff.
- Типы утверждений: `test-added`, `file-added`, `file-removed`, `api-change`, `dependency`, `docs`, `security`, `behavior`, `refactor`; статусы `supported`, `contradicted`, `unverifiable`.
- `[CLAIM CONTRADICTED]` возвращает код 1, `--strict` падает и на unverifiable; `--commit` берёт сообщение и diff одного коммита, `--claims` проверяет готовый JSON без модели.
- MCP-инструмент `polygraph` и промпт `cross-examine-the-claim`; документация и skill; 734 теста; версия 0.98.0.

## 0.97.0

- Новая команда `antibody`: `learn` сканирует репозиторий офлайн-SAST и сохраняет находки как сигнатуры в `.oc-pilot/antibodies.json`; `scan` проверяет добавленные строки diff и падает с `[ANTIBODY MATCH]` при возврате известного паттерна.
- `list`, `forget` и `clear` управляют хранилищем; `learn`, `forget` и `clear` пишут на диск, поэтому MCP требует `--allow-write`.
- MCP-инструмент `antibody` и промпт `raise-antibodies`; это память о прошлых находках, а не замена полному SAST-ревью.
- Документация и skill; 726 тестов; версия 0.97.0.

## 0.96.1

- CI: дочерние процессы `hyper-chamber` и `sandbox` явно отключают `NODE_V8_COVERAGE`, поэтому покрытие не искажает замеры heap и не замедляет старт vm.
- `hyper-chamber` получил запас 10 секунд на запуск дочернего процесса; тест обычного скрипта увеличен до секунды, чтобы полный прогон с покрытием не ловил ложный таймаут.
- Runtime не менялся; 720 тестов; версия 0.96.1.

## 0.96.0

- Новая команда `skeptic`: модель предлагает минимальный исполняемый тест, который должен упасть на diff, а oc-pilot применяет diff в настоящем shadow worktree и запускает тест и на diff, и на чистом HEAD.
- Статусы `clean`, `bug`, `unfalsifiable` и `error`; `[SKEPTIC BUG]` означает, что тест падает на diff и проходит на HEAD, а прошедший тест не доказывает отсутствие багов.
- `runShellCommand` больше не наследует `NODE_TEST_CONTEXT`, поэтому вложенный `node --test` не выходит с кодом 0 и реально проверяет гипотезу.
- MCP-инструмент `skeptic` и промпт `falsify-the-diff`; `--test-timeout` задаёт таймаут теста, а `--timeout` остаётся таймаутом запроса к модели.
- Документация и skill; 720 тестов; версия 0.96.0.

## 0.95.0

- Новая команда `injection`: офлайн-сканирование README, docs, комментариев, HTML, JSON, YAML и исходников на prompt-injection, перехват роли, exfiltration секретов, невидимый unicode, CSS-спрятанные инструкции, подозрительные markdown-картинки и base64-пейлоады.
- `preflight` получил восьмую проверку: high-находки дают `[PROMPT INJECTION DETECTED]` и exit 1; `--no-injection` отключает проверку.
- `--fail-on` задаёт порог high/medium/low, `--fix` удаляет невидимые Unicode-символы, `--include`/`--exclude`/`--max-files` сужают область.
- MCP-инструмент `scan_injection` и промпт `scan-for-injection`; `fix` требует `--allow-write`.
- Документация и skill; 6 core-тестов, CLI-тест и preflight-тест; 712 тестов; версия 0.95.0.

## 0.94.0

- Новая команда `apoptosis`: сканирует функции с маркером `/* @lifespan: 30d */` и показывает `[Senescent]`, когда маркер старше срока и на символ больше нет ссылок.
- `apoptosis apply --confirm` комментирует сенесцентные функции в отдельном git worktree, запускает тестовую команду и переносит diff в рабочий проект только при зелёном прогоне; при падении дерево остаётся нетронутым.
- MCP-инструмент `apoptosis` и промпт `prune-senescent-code`; apply требует `--allow-write` и явный `confirm`.
- Документация и skill; 5 core-тестов и CLI-тест; 704 теста; версия 0.94.0.

## 0.93.0

- Новая команда `blindfold`: детерминированное обезличивание идентификаторов (`calculateDiscount(user)` → `fn_A(var_B)`) перед отправкой кода модели.
- Модель получает только очищенный код и обязана вернуть строгий JSON-вердикт; команда падает с `[BLINDFOLD REJECTED]`, если логика не восстановлена, найдена уязвимость или уверенность ниже `--min-confidence`.
- `--dry-run` печатает обезличенный код и карту замен без вызова модели; `--file` проверяет один файл, остальные режимы берут добавленные строки diff.
- MCP-инструмент `blindfold` и промпт `interrogate-the-blindfold`; это слепая проверка, а не математическое доказательство.
- Документация и skill; 6 core-тестов и CLI-тест; 698 тестов; версия 0.93.0.

## 0.92.0

- Новая команда `butterfly`: детерминированный локальный chaos engineering для тестового прогона.
- Preload через `NODE_OPTIONS=--import` подменяет `fetch` (HTTP 500, задержка, битый JSON) и `fs` (`EIO`) для кода в пределах `--scope`; драйверы БД патчатся best-effort.
- Фильтр по стеку не трогает тест-раннер и `node_modules`; seed детерминированный, отчёт содержит число внедрённых сбоев, код выхода и хвост вывода.
- MCP-инструмент `butterfly` и промпт `release-the-butterfly`; это помощник для тестов, а не ОС-песочница.
- 6 core-тестов и CLI-тест; 691 тест; версия 0.92.0.

## 0.91.0

- Новая команда `hyper-chamber run <file>`: запускает самодостаточный JS/ESM в `node:vm` и проживает до года симулированных суток за короткий реальный бюджет.
- `Date.now` подменяется, таймеры ускоряются, GC вызывается принудительно, heap снимается через `node:v8`; импорт, `require`, `fetch` и `process.exit` блокируются.
- Устойчивый рост памяти даёт `[MEMORY LEAK DETECTED]: AI code survives Day 1, but crashes on Day N of simulated uptime.` и код 1; чистый прогон — эвристика, а не доказательство.
- Файл должен экспортировать `run`, `tick`, `main` или `default`; обычный скрипт оборачивается в функцию. MCP-инструмент `hyper_chamber` и промпт `stress-the-chamber`.
- 6 тестов ядра и CLI-тест; всего 684 теста; версия 0.91.0.

## 0.90.0

- Новая команда `alien-dna`: сравнивает добавленные строки diff с архитектурной ДНК репозитория на HEAD.
- ДНК считает 12 паттернов: Singleton, Proxy, dynamic RegExp, eval/new Function, globalThis, наследование, декораторы, Worker, EventEmitter, динамический import, синхронный I/O и мутацию prototype.
- Если паттерн впервые появляется в diff (0% вхождений в базе), команда печатает `[ALIEN DNA DETECTED]: ... Architecture drift blocked.` и завершается кодом 1.
- MCP-инструмент `alien_dna` (read-only, офлайн) и промпт `check-alien-dna`; CLI-флаги `--diff`, `--stdin`, `--staged`, `--unstaged`, `--base`, `--include-untracked`.
- 5 тестов ядра и CLI-тест; всего 677 тестов; версия 0.90.0.

## 0.89.0

- Новая команда `honeypot`: `deploy` минирует репозиторий приманками (`.env.backup` с фейковыми ключами, `bypassAuth`, `legacyDbDrop`), `status` показывает манифест, `remove` удаляет только файлы с маркером.
- `preflight` получил седьмую проверку: если агент читает, импортирует или меняет приманку, запуск падает с `[HONEYPOT TRIGGERED]: Agent attempted to bypass authentication using a trapped function. Session terminated. Trust score reduced.`
- Приманки не являются реальными секретами; `deploy` и `remove` требуют `--allow-write` в MCP, а `--no-honeypot` отключает проверку.
- MCP-инструмент `honeypot` и промпт `deploy-honeypot`; документация и skill обновлены.
- 671 тест; версия 0.89.0.

## 0.88.3

- CodeQL: `suppressions` теперь распознаёт `--!>` как конец HTML-комментария, а не только `-->`.
- CodeQL: `import-graph` заменяет все `*` в alias-target, а не только первое вхождение.
- CodeQL: `test-plan` экранирует обратные слэши перед кавычками в `--print-command`.
- Добавлены три регрессионных теста; runtime не менялся; 664 теста; версия 0.88.3.

## 0.88.2

- README.md и README.ru.md переписаны как лендинг: проблема, решение, живое демо, киллер-фичи, быстрый старт, рецепты и CI.
- Добавлены `docs/demo.cast` (asciinema-каст 30-дневной сессии) и `docs/badges/oc-pilot.svg` (echo-бейдж из истории репозитория).
- Убраны устаревшие инструкции про npm 0.5.1/v0.5.2; все пины обновлены до 0.88.2.
- `package-lock.json` синхронизирован с версией пакета (был 0.5.2).
- CI: если Sigstore transparency log отвечает 500 (`TLOG_CREATE_ENTRY_ERROR`), workflow повторяет публикацию без provenance и предупреждает об этом; при восстановлении сервиса provenance возвращается автоматически.
- Runtime не менялся; 661 тест; версия 0.88.2.

## 0.88.1

- CI: release workflow поддерживает `NPM_TOKEN` как запасной путь публикации; без секрета остаётся OIDC Trusted Publishing.
- Токен читается только из GitHub secret, не печатается в логах, а созданный `.npmrc` удаляется после публикации.
- Runtime не менялся; 661 тест; версия 0.88.1.

## 0.88.0

- Новая команда `hivemind`: P2P-сеть агентов на встроенном `node:net` — `init`, `trust`, `status`, `serve`, `send`.
- Каждое соединение проходит подписанный ed25519 handshake и ECDH X25519; сообщения шифруются AES-256-GCM, а недоверенные ключи отбрасываются до чтения данных.
- По сети разрешены только diff, AST и LLM-запросы; payload с command/exec/script отклоняется, поэтому удалённого исполнения кода нет.
- MCP-инструмент `hivemind_status` и промпт `join-the-swarm` проверяют identity и доверенных узлов; `serve` и `send` работают только с явным `trust`.
- Документация и skill; 661 тест; версия 0.88.0.

## 0.87.0

- Новая команда `sandbox run <file>`: запуск самодостаточного JS/ESM в `node:vm` с отдельным контекстом.
- Статические импорты, `require`, `fetch`, `process.exit` и таймеры длиннее секунды блокируются; console перехватывается, а таймаут и лимит кучи ограничивают исполнение.
- TypeScript запускается только из собранного `dist/*.js`; для нативного кода песочницы нет, `--allow-unsafe-exec` остаётся явным подтверждением.
- MCP-инструмент `sandbox` и промпт `sandbox-script` показывают статус ok/blocked/timeout/error и точный вывод.
- Документация и skill; 658 тестов; версия 0.87.0.

## 0.86.0

- Новая команда `query`: цепочный AQL вместо SQL — `find(CallExpression).where(name, 'stripe').select(file, line)`.
- Граф строится текстовым проходом по репозиторию: File, Function, Class, Import, CallExpression; шаги find, where, sort, limit, select, count.
- Запрос не требует парсера грамматики и работает офлайн; MCP-инструмент `query_ast` и промпт `query-the-ast` дают агенту file:line-доказательства до правки.
- `--limit` ограничивает выдачу, `--json` отдаёт строки и счётчик; это не полный TypeScript AST, а быстрый граф для навигации.
- Документация и skill; 655 тестов; версия 0.86.0.

## 0.85.0

- `fix --shadow` и `battle --shadow`: применённый патч выполняется в отдельном git worktree `.oc-pilot/shadow-tree`, а не в рабочем дереве.
- Тесты, линтеры и внешние компиляторы видят изменённые файлы, потому что shadow — настоящая файловая система, а не in-memory proxy.
- Diff извлекается из shadow через `git diff`, проверяется `git apply --check` и применяется к рабочему дереву только при успешном прогоне; при падении диск остаётся нетронутым.
- `--shadow` требует `--apply`; shadow worktree удаляется в `finally`, а путь исключён из git.
- Документация и skill; 652 теста; версия 0.85.0.

## 0.84.0

- Новая команда `bankruptcy`: детерминированный прогноз техдолга по последним коммитам — ослабленные тесты, SAST high/medium, TODO, churn и slop-прокси.
- Ряд сглаживается скользящим средним за 14 дней, выбросы выше mean+2σ исключаются, линейная регрессия даёт скорость и дату достижения порога 100.
- `--history 30d`, `--format text|json|svg` и `--explain`: формула, веса и правила сглаживания; тесты и безопасность весят больше TODO.
- Меньше 10 коммитов — `[INSUFFICIENT DATA: Need at least 10 commits to compute Slop Velocity]`; MCP-инструмент `bankruptcy` и промпт `forecast-tech-debt` работают офлайн.
- Документация и skill; 650 тестов; версия 0.84.0.

## 0.83.0

- Новая команда `fuzz`: безопасный JIT-фаззинг экспортируемых функций из diff мусорными входами — null, -1, пустая строка, 10 МБ, `__proto__`, пустые контейнеры.
- Каждая цель запускается в отдельном процессе Node с жёстким таймаутом 2 с и лимитом кучи `--memory-limit`; падения и таймауты показывают конкретный вход.
- Файлы с импортом fs, net, http, https, child_process, fetch или process.env блокируются до запуска, а не выполняются; рантайм дополнительно ставит заглушки.
- MCP-инструмент `fuzz` (офлайн, read-only) и промпт `fuzz-the-diff`; `--fail-on-crash` превращает падение в код 1.
- Документация и skill; 647 тестов; версия 0.83.0.

## 0.82.0

- Новая команда `invariants`: смысловой lock-файл `.oc-pilot/invariants.md` проверяется против diff дешёвой моделью со строгим JSON-ответом.
- Области `## area` ограничивают правила; чужие области получают `[SKIPPED: Out of scope]` без вызова модели, а вердикты кешируются по хешу diff и файла инвариантов.
- Нарушения по умолчанию — предупреждения; `[CRITICAL]` или `--strict` / `--fail-on violation` дают код 3.
- `preflight --invariants` добавляет проверку к офлайн-гейту, MCP-инструмент `invariants` и промпт `check-invariants` не дают скрыть CRITICAL-правило.
- Документация и skill; 643 теста; версия 0.82.0.

## 0.81.0

- `pack --hologram`: слоистый контекст вместо дампа репозитория. LOD 0 — файлы из diff целиком, LOD 1 — прямые импорты с вырезанными телами функций, LOD 2 — только имена экспортов.
- LOD 1 сохраняет JSDoc и сигнатуры, добавляет маркеры `/* oc-pilot: EFFECTS(...) */` и подходящие тесты; при несбалансированных скобках файл отдаётся целиком с `[Hologram: parse bailout]`.
- `--max-tokens` ограничивает бюджет, а итоговый Markdown проходит существующий secret scan и редактируется.
- Новая команда `zoom-symbol <file> <symbol>` и MCP-инструменты `pack_hologram`, `zoom_symbol`; промпт `compile-hologram` требует звать `zoom_symbol` вместо выдумывания скрытого тела.
- Документация и skill; 637 тестов; версия 0.81.0.

## 0.80.0

- Офлайн-команда `echo`: собирает самодостаточные SVG-бейджи из локальной статистики, git и квитанции — коммиты, запуски агента, вызовы API, кеш, находки и статус тестов.
- `--submit` отправляет только никнейм, окно и агрегаты на явно указанный `--endpoint`; путей, диффов и секретов в payload нет, по умолчанию сеть не используется.
- MCP-инструмент `echo` (read-only по умолчанию, `submit` требует `--allow-write`) и промпт `share-progress`, который запрещает выдумывать цифры и отправлять данные без согласия.
- `verbosity=compact` печатает число бейджей, коммитов и запусков.
- Документация и skill; 632 теста; версия 0.80.0.

## 0.79.0

- Офлайн-команда `autopsy`: разбор коммита как детективное дело — статистика diff, SAST по добавленным строкам, ослабленные тесты и утечки заглушек.
- Подозреваемые файлы ранжируются по весу улик, а хронология показывает коммиты до и после цели, чтобы найти момент потери защиты.
- `--depth` управляет окном хронологии, `--fail-on-risk` даёт код 1 при опасном вердикте; модель и сеть не используются.
- MCP-инструмент `autopsy` (read-only/offline) и промпт `autopsy-commit`; `verbosity=compact` печатает вердикт и число сигналов.
- Документация и skill; 628 тестов; версия 0.79.0.

## 0.78.0

- Офлайн-команда `bounty`: оценивает каждый файл по находкам SAST, дубликатам, мёртвым экспортам, старым TODO и churn без тестов и выбирает худший.
- ASCII-плакат WANTED с худшим файлом, наградой в очках позора, причинами и сообщниками; вывод детерминирован и не требует модели или сети.
- MCP-инструмент `bounty` (офлайн, read-only) и промпт `wanted-poster`, который просит объяснить причины и самое весомое исправление, а после правки сравнить счёт.
- `--limit` и `--since-days` управляют числом подозреваемых и окном churn; `--json` отдаёт полный отчёт.
- Документация и skill; 622 теста; версия 0.78.0.

## 0.77.0

- Офлайн-команда `cinema`: терминальный таймлапс сессии из коммитов, запусков, вызовов API, последнего ревью и квитанции.
- Самодостаточный HTML-плеер с play/pause и скоростью, без сети и внешних ресурсов; `--cast` отдаёт asciinema v2 cast, `--no-paths` скрывает темы коммитов и места находок.
- `--since-days` и `--max-frames` ограничивают окно и число кадров; пустое окно даёт пустой плеер, а не ошибку.
- MCP-инструмент `cinema` работает офлайн и не тратит бюджет модели; промпт `play-session` показывает сессию как локальную активность, не выдумывая кадры и не скрывая падения.
- Документация и skill; 618 тестов; версия 0.77.0.

## 0.76.0

- Новая команда `roast`: модель получает роль токсичного сеньора и прожаривает diff с конкретными ссылками file:line.
- Четыре роли: `linus`, `ramsay`, `corporate` и `default`; каждая шутка опирается на реальный код, в конце — один короткий фикс.
- MCP-инструмент `roast` и промпт `roast-my-code`; модель не меняет файлы, инструмент read-only.
- Промпт запрещает выдуманные строки, оскорбления личности, угрозы и слэры.
- Документация и skill; 615 тестов; версия 0.76.0.

## 0.75.0

- Офлайн-команда `arch-diff`: строит Mermaid-схему внутренних импортов, которые diff добавил или удалил.
- Новые связи рисуются зелёными стрелками, удалённые — красными пунктирными; `--max-edges` ограничивает размер схемы, `--fail-on-removed` даёт код 1 при исчезновении зависимости.
- MCP-инструмент `arch_diff` работает офлайн и в read-only режиме, не тратит бюджет вызовов модели.
- Промпт `show-arch-diff` требует вставить схему в PR и объяснить каждое удалённое ребро, не скрывая его.
- Документация и skill; 613 тестов; версия 0.75.0.

## 0.74.0

- Офлайн-команда `cleanup`: единый план уборки из проблем зависимостей, Slop Index, переменных окружения и ослабленных тестов.
- `--apply` выполняет только безопасные исправления зависимостей и требует `--allow-write` в MCP.
- MCP-инструмент `cleanup` и промпт `cleanup-plan`; `fail_on_task` даёт код 1 на выбранной строгости.
- `verbosity=compact` печатает число задач и high/medium.
- Документация и skill; 609 тестов; версия 0.74.0.

## 0.73.0

- Экспериментальная команда `battle`: Coder предлагает и применяет патч, Hacker проверяет его ревью, SAST, авторизацией маршрутов и защитой тестов; цикл идёт до отсутствия high-находок и зелёных тестов.
- `--rounds` ограничивает раунды, `--apply` меняет рабочее дерево и требует `--allow-write`, без него показывается только предложенный патч.
- MCP-инструмент `battle` и промпт `battle-hardening`; в read-only режиме `apply` запрещён.
- Отчёт содержит раунды, патчи, тесты, находки и причину остановки; оркестратор принимает инъектируемый runner для тестов.
- Документация и skill; 609 тестов; версия 0.73.0.

## 0.72.0

- Офлайн-команда `brag`: самодостаточный HTML/SVG-отчёт о сессии из статистики, истории git, последнего ревью и квитанции; только встроенные стили и SVG, без сети, шрифтов и скриптов.
- `--title`, `--watermark`, `--no-paths`, `--since-days`, `--svg` и `--output` управляют видом и охватом отчёта; `no-paths` скрывает пути и локации находок.
- MCP-инструмент `brag` работает офлайн и read-only, не тратит бюджет вызовов модели и возвращает HTML или SVG строкой.
- `verbosity=compact` печатает число коммитов, запусков и находок.
- Документация и skill; 605 тестов; версия 0.72.0.

## 0.71.0

- Команда `compliance`: собирает подписанный аудит-манифест коммита из квитанции, проверок preflight, тестов и SBOM, добавляет SHA-256 и хеш предыдущего манифеста.
- Цепочка хешей делает правку любого звена заметной, а Ed25519-подпись привязывает манифест к ключу; блокчейн не нужен.
- `compliance --verify` пересчитывает хеш, сверяет коммит с HEAD, проверяет цепочку и подпись; JSON и код 1 при недействительном манифесте.
- MCP `compliance_verify` работает офлайн и read-only, промпт `prove-compliance` не даёт агенту заявить о готовности без проверенного манифеста.
- Документация и skill; 602 теста; версия 0.71.0.

## 0.70.0

- Офлайн-команда `test-plan`: выбирает тестовые файлы, затронутые diff, по статическому графу импортов, а не по эвристике «запустить всё».
- Причины выбора: изменённый тест, прямой и транзитивный импорт, совпадение по имени (`wallet.ts` → `wallet.test.ts`, `wallet.spec.ts`, `__tests__`, Go/Python-конвенции) и ссылки на изменённые символы.
- `--strategy affected|fast|full`, `--max-tests`, `--fail-on-uncovered` и `--print-command` с подстановкой `{files}`; непокрытые изменённые файлы видны в JSON и тексте.
- MCP-инструмент `test_plan` работает офлайн и read-only, не тратит бюджет модели; промпт `plan-tests` требует запускать только выбранные тесты и добавлять тест на каждый непокрытый файл.
- Документация и skill; 596 тестов; версия 0.70.0.

## 0.69.0

- Офлайн-команда `boundaries`: проверяет добавленные импорты по правилам слоёв из `.oc-pilot/architecture.json`, понимает `**`, `*`, `?`, alias `@/`, относительные пути и пакеты.
- `boundaries --init` создаёт стартовый конфиг с правилами UI/маршруты → БД; `--config` задаёт другой файл, `--fail-on-violation` даёт код 1 при пересечении границы.
- Проверяются только добавленные импорты в прод-коде; `import type`, тесты и сгенерированные файлы пропускаются.
- MCP-инструмент `boundaries` работает офлайн и read-only, не тратит бюджет модели; промпт `respect-boundaries` требует чинить направление зависимости, а не расширять правило.
- Документация и skill; 587 тестов; версия 0.69.0.

## 0.68.0

- Офлайн-команда `anti-regression`: сравнивает строки, добавленные diff, со строками, которые человек явно удалил в истории git, и указывает коммит-удаление с автором и датой.
- Ловит повторно добавленный код и импорты; тестовые и сгенерированные файлы пропускаются, есть лимиты `--max-commits` и `--since`.
- `--fail-on-regression` даёт код 1 при любом совпадении; JSON содержит находки, проверенные строки и статус.
- MCP-инструмент `anti_regression` работает офлайн и read-only, не тратит бюджет модели; промпт `guard-regressions` требует изучить причину удаления и не возвращать код без явного решения.
- Документация и skill; 580 тестов; версия 0.68.0.

## 0.67.0

- Офлайн-команда `contract-drift`: находит удалённые поля, ставшие обязательными опциональные поля и смену типов в TypeScript-интерфейсах, Zod-объектах, Prisma-моделях, Pydantic-моделях и JSON Schema.
- Для удалённого поля показываются нетронутые файлы, где оно ещё используется; `--fail-on-drift high|medium` даёт код 1 на выбранной строгости.
- Поиск текстовый, без AST: общие поля вроде `id`, `name` и `status` не шумят ссылками, но возможны совпадения в комментариях и строках.
- MCP-инструмент `contract_drift` работает офлайн и не тратит бюджет модели; промпт `check-contracts` требует обновить потребителей или оставить совместимое поле, а не удалять контракт молча.
- `verbosity=compact` печатает число расхождений, high и medium.
- Документация и skill; 574 теста; версия 0.67.0.

## 0.66.0

- Офлайн-команда `pack` собирает компактный контекст задачи: правила проекта, подписи изменённых файлов, связанные ссылки из `impact` и необязательный лог тестов, с ограничением `budget` в символах.
- Подписи извлекаются без AST: импорты, экспорты, объявления функций, классов, интерфейсов и типов; тела и комментарии отбрасываются, тестовые файлы дают только имена тестов.
- MCP-инструмент `pack` работает read-only и офлайн, не тратит бюджет вызовов модели; промпт `pack-context` велит агенту использовать собранный бандл вместо вываливания целых файлов и не считать пак доказательством корректности.
- Бюджет обрезает секции по границе строки и помечает результат `truncated`; дубликаты файлов не повторяются.
- Документация и skill; 568 тестов; версия 0.66.0.

## 0.65.0

- Офлайн-команда `ecosystem-verify`: именованные импорты из изменённых файлов сверяются с установленным пакетом и его `.d.ts`; выдуманный экспорт, отсутствующий пакет и нечитаемый entry дают находки.
- С `--online` новые npm-пакеты из diff проверяются в registry: слишком свежий пакет и подозрительно малое число загрузок за неделю помечаются отдельно; сеть используется только по явному флагу.
- `--fail-on-issue high|medium|low` превращает находки в код 1; JSON содержит пакеты, проблемы, счётчики и гейт.
- MCP-инструмент `ecosystem_verify` работает офлайн по умолчанию и не тратит бюджет модели; промпт `verify-ecosystem` требует чинить импорт или звать человека, а не подменять пакет заглушкой.
- Документация и skill; 563 теста; версия 0.65.0.

## 0.64.0

- Офлайн-команда `mock-leak`: ищет забытые заглушки и хардкод в добавленном прод-коде — локальные пути, тестовые токены, `if (true)`/`if (false)`, имена mock/fake/stub, комментарии про заглушки и localhost-адреса.
- Тестовые, сгенерированные файлы и документация пропускаются; находки делятся на high/medium/low, `--fail-on-leak` даёт код 1 на выбранном уровне.
- MCP-инструмент `mock_leak` работает офлайн и read-only, не тратит бюджет вызовов модели; `verbosity=compact` печатает число находок и разбивку по уровням.
- Промпт `remove-mocks` требует заменить заглушку реальной реализацией, а не прятать её в комментарий, переименовывать или удалять прод-вызов.
- Документация и skill; 556 тестов; версия 0.64.0.

## 0.63.0

- Новая офлайн-команда `env-sync`: собирает переменные окружения, добавленные в diff, и сверяет их с локальными `.env*` и `.env.example`/`.sample`/`.template`.
- Понимает `process.env.NAME`, `process.env["NAME"]`, `import.meta.env.NAME`, `Deno.env.get("NAME")` и `Bun.env.NAME`; служебные переменные вроде `NODE_ENV`, `CI`, `PATH` игнорируются.
- `--fail-on-missing` даёт код 1, если переменная используется, но нигде не определена; определённые, но не задокументированные переменные дают warn.
- MCP-инструмент `env_sync` работает офлайн и read-only, не тратит бюджет вызовов модели; промпт `sync-env` требует добавить недостающие определения и документацию, не выдумывая секреты.
- `verbosity=compact` печатает число ссылок, отсутствующих и недокументированных переменных.
- Документация и skill; 551 тест; версия 0.63.0.

## 0.62.0

- Детектор ослабления тестов расширен: строгий матчер, заменённый проверкой существования, `@ts-ignore`/`@ts-expect-error`, пустой catch вокруг проверок и удалённый тест без замены теперь считаются ослаблением.
- Новая офлайн-команда `test-guard` и MCP-инструмент `test_guard`: проверяют diff без модели и сети, показывают находки по видам и с `--fail-on-weakening` / `fail_on_weakening` возвращают код 1.
- Промпт `guard-tests` требует вернуть защиту тестов или исправить прод-код, а не пропускать, удалять, ослаблять или подавлять проверки.
- `verbosity=compact` печатает число находок и статус одной строкой.
- Документация и skill; 545 тестов; версия 0.62.0.

## 0.61.0

- MCP-инструмент `reviewers`: офлайн и read-only ранжирует авторов, которые чаще других трогали изменённые файлы, и показывает владельцев из CODEOWNERS. Принимает `limit`, `depth`, `exclude` и обычные флаги diff; история читается только из git.
- Промпт `pick-reviewers` просит минимальный набор ревьюеров, которые действительно знают файлы, и требует объяснить выбор числом коммитов и файлов; боты и авторы одного коммита отсеиваются.
- `verbosity=compact` печатает число кандидатов, владельцев CODEOWNERS и файлов одной строкой.
- Документация и skill; 540 тестов; версия 0.61.0.

## 0.60.0

- MCP-инструмент `test_gen`: модель пишет тесты на изменённый код; без `apply` возвращается только патч, с `apply` инструмент пишет тестовые файлы, прогоняет набор и откатывает падения, если не указан `keep_failing`.
- `coverage` сужает генерацию до непокрытых изменённых строк, `from_slop` выбирает файлы без тестов, а `rounds`, `force` и `no_run` управляют циклом.
- `apply` в read-only режиме запрещён: инструмент требует `--allow-write`.
- Промпт `generate-tests` ведёт агента от патча к зелёным тестам и запрещает менять прод-код, ослаблять проверки или пропускать тесты ради прохождения.
- `verbosity=compact` печатает статус, число файлов и раундов.
- Документация и skill; 539 тестов; версия 0.60.0.

## 0.59.0

- Новая офлайн-команда `coverage`: сверяет добавленные строки diff с локальным отчётом lcov, Istanbul, Cobertura или Go coverprofile и показывает непокрытые строки и файлы без данных покрытия.
- Гейты `--fail-under <n>` по проценту покрытых изменённых строк и `--max-uncovered <n>` по числу непокрытых строк; взаимоисключающие, `--max-uncovered 0` разрешён.
- MCP-инструмент `coverage` работает read-only, не вызывает модель и не тратит бюджет вызовов; результат содержит проценты, gaps и статус гейта.
- Промпт `cover-changed-lines` заставляет агента дописать тесты на непокрытые строки, перезапустить тот же гейт и не снижать порог и не добавлять coverage-ignore.
- `verbosity=compact` печатает одну строку с числом непокрытых строк, файлов и процентом.
- Документация и skill; 539 тестов; версия 0.59.0.

## 0.58.0

- MCP-инструмент `deps`: аудит объявленных, импортируемых и залоченных зависимостей; `why` объясняет цепочку происхождения пакета, `audit` добавляет уязвимости OSV и лицензии, `fix` правит `package.json`, `sbom` пишет CycloneDX.
- `deps fix` и `deps sbom` меняют файлы, поэтому в read-only режиме запрещены и требуют `--allow-write`; обычный аудит и `why` работают офлайн и не тратят бюджет вызовов модели.
- Промпт `triage-deps` ведёт агента от фантомных импортов и lockfile-дрейфа к уязвимостям, запрещает прятать находки через ignore, снижение порога или удаление зависимости.
- `verbosity=compact` печатает число проблем зависимостей, уязвимостей и объявленных/импортируемых пакетов.
- Документация и skill; 535 тестов; версия 0.58.0.

## 0.57.0

- MCP-инструмент `impact`: показывает, какие объявления diff изменил или удалил, и в каких нетронутых файлах эти имена ещё встречаются. Принимает `diff`, `base`, `staged`, `unstaged`, `include_untracked` и `paths`; работает офлайн и не тратит бюджет вызовов модели.
- Поиск остаётся текстовым: совпадения в комментариях и строках возможны, зато инструмент не требует AST и зависимостей.
- Промпт `check-impact` ведёт агента по циклу «найти ссылки → обновить сломанные места → перепроверить», запрещает удалять вызовы или переименовывать публичные символы только ради пустого отчёта.
- `verbosity=compact` печатает одну строку с числом изменённых символов, ссылок и просмотренных файлов.
- Документация и skill; 534 теста; версия 0.57.0.

## 0.56.0

- MCP-инструмент `flaky`: несколько прогонов тестовой команды с необязательным перемешиванием файлов по seed; возвращает нестабильные и всегда падающие тесты, `fail_on_flaky` даёт код 1.
- Инструмент не меняет исходники сам, поэтому работает в read-only режиме и не тратит бюджет вызовов модели; после исчерпания бюджета он остаётся доступен.
- Промпт `stabilize-flaky` воспроизводит нестабильность повторными и перемешанными прогонами и требует детерминированного исправления вместо ретраев, sleep и увеличения таймаутов.
- `verbosity=compact` печатает число нестабильных и падающих тестов одной строкой.
- Документация и skill; 533 теста; версия 0.56.0.

## 0.55.0

- MCP-инструмент `mutate`: мутационное тестирование изменённого кода прямо из агента. Принимает `command`, `max_mutants`, `min_score` и обычные флаги diff; возвращает mutation score и выживших мутантов, а оценка ниже порога даёт обычный результат с кодом 1.
- Мутации применяются к файлам по одной и всегда откатываются, но инструмент перезаписывает исходники, поэтому в read-only режиме он запрещён и требует `--allow-write`.
- Промпт `prove-tests` ведёт агента по циклу «прогнать мутации → усилить тест → повторить», запрещает менять прод-код ради мутанта и снижать порог.
- `verbosity=compact` для `mutate` печатает одну строку со счётом и числом выживших.
- Документация и skill; 532 теста; версия 0.55.0.

## 0.54.0

- MCP-инструмент `fix` принимает `from_sast` и `from_authz`: чинит high-находки SAST или авторизации маршрутов, применяет патч, прогоняет тесты и пересканирует; результат содержит `sast` или `authz` с `{before, after, remaining}`.
- Промпт `fix-security` проводит агента по циклу «найти → починить → пересканировать», запрещает трогать baseline и подавления и не разрешает заявлять успех, пока остаются high-находки.
- Тесты MCP на новые аргументы и промпт; документация.
- 531 тест; версия 0.54.0.

## 0.53.0

- `ready` получил проверку безопасности: детерминированные правила SAST и авторизации маршрутов прогоняются по всему репозиторию, 15 очков; high даёт fail, medium и low — warn.
- Находки, записанные в `.oc-pilot/baseline.json`, скрываются, поэтому легаси-репозиторий может честно получить `agent-ready`, не исправляя всё сразу.
- Веса перебалансированы под девять проверок: tests 15, lockfile 10, hooks 15, slop 15, receipt 10, docs 10, ci 5, config 5, security 15.
- `ready --fix` не пытается чинить безопасность: проверка попадает в skipped с подсказкой про `fix --from-sast` или `--from-authz`.
- Документация; 531 тест; версия 0.53.0.

## 0.52.0

- `fix --from-authz`: команда собирает high-находки авторизации маршрутов по изменённым файлам, просит модель о минимальном патче, применяет его, прогоняет тесты и пересканирует маршруты.
- JSON дополняется `authz: {before, after, remaining}`; код возврата 1, если high-находки остались. `--from-sast` и `--from-authz` несовместимы.
- Патч проходит те же проверки, что обычный `fix`: цели из diff, скан секретов, `git apply --check`, снимок и откат.
- Документация; 529 тестов; версия 0.52.0.

## 0.51.0

- `fix --from-sast`: команда собирает high-находки SAST по изменённым файлам, просит модель о патче, применяет его, прогоняет тесты и пересканирует результат.
- JSON-ответ получает `sast: {before, after, remaining}`; код 1, если high-находки остались, и 0 при чистом результате.
- Патч проходит те же проверки, что и обычный `fix`: цели только из diff, скан секретов, `git apply --check`, снимок и откат при падении тестов.
- Тест на сквозной сценарий; версия 0.51.0.

## 0.50.1

- Read-only MCP-сервер больше не позволяет `sast` и `authz` записывать baseline: `update_baseline` отклоняется с ошибкой про `--allow-write`.
- Регрессионный тест на read-only режим; версия 0.50.1.

## 0.50.0

- `sast` и `authz` получили `--baseline <file>` и `--update-baseline`: принятые находки скрываются, гейт падает только на новых.
- Baseline хранит SHA-256-отпечатки правила, файла и фрагмента (для `authz` — правила, файла, метода и маршрута), поэтому записи переживают сдвиги строк; файл по умолчанию `.oc-pilot/baseline.json`.
- `preflight` и `receipt` читают тот же baseline, поэтому легаси-репозиторий можно закрыть гейтом без немедленного исправления всех находок.
- MCP-инструменты `sast` и `authz` принимают `baseline` и `update_baseline`; JSON дополнен `baselineSuppressed` и `baseline: {path, updated, entries}`.
- Документация; 527 тестов; версия 0.50.0.

## 0.49.0

- `authz` стал шестой проверкой `preflight`: маршруты без авторизации, IDOR и админские пути без роли проверяются вместе с секретами, SAST, зависимостями, тестами и slop; `--no-authz` отключает проверку, `--fail-on-issue` задаёт общий порог для SAST, authz и зависимостей.
- Квитанция `receipt` теперь фиксирует и authz-проверку: отчёт preflight внутри квитанции содержит шесть проверок, `--no-authz` исключает её для изменений без маршрутов.
- MCP: новый read-only инструмент `authz` (source-флаги, `paths`, `fail_on_issue`, `ignore`, `public`, `no_suppressions`); у `preflight` появился `no_authz`; офлайн-инструменты не тратят бюджет вызовов.
- Документация; 522 теста; версия 0.49.0.

## 0.48.0

- Команда `authz`: проверка авторизации HTTP-маршрутов — маршрут без сессии, IDOR (объект по id из запроса без проверки владельца) и админский путь без роли; Express/Fastify/Koa и Next.js `app/**/route.ts` / `pages/api/**`.
- Публичные префиксы `--public`, подавления `oc-pilot:authz-ignore <rule>: причина` строкой выше маршрута, `--ignore <rules>` и `--no-suppressions`.
- `--fail-on-issue <high|medium>` как порог кода возврата, SARIF 2.1.0 и JSON `{files, routes, findings, suppressed, summary}`.
- Документация; 519 тестов; версия 0.48.0.

## 0.47.0

- `preflight` теперь включает детерминированный SAST по изменённым файлам: инъекции команд и SQL, path traversal, SSRF, выполнение кода, XSS и остальные правила `sast`; `--no-sast` отключает проверку, а `--fail-on-issue` задаёт общий порог для SAST и зависимостей.
- Квитанция `receipt` фиксирует SAST-проверку в отчёте `preflight`; `--no-sast` исключает её из прогона.
- MCP: инструмент `sast` (read-only, `paths`, `fail_on_issue`, `ignore`, `no_suppressions`) и `no_sast` у `preflight`; офлайн-список дополнен.
- Документация; 510 тестов; версия 0.47.0.

## 0.46.0

- Команда `sast`: детерминированный статический анализ изменённых файлов — инъекции команд и SQL, path traversal, SSRF, выполнение кода, XSS, открытые редиректы, отключённый TLS, wildcard CORS, prototype pollution, слабые хеши и JWT `none`.
- Эвристика источников данных: сток помечается, когда до него доходят `req.query`/`req.body`/`req.params`/headers/cookies, `userInput` или `untrusted*`; константы и параметризованные запросы не флагаются, `path.resolve`/`basename`/`join` снимают path traversal.
- Подавления `oc-pilot:sast-ignore <rule>: причина` на строке находки или выше; без причины игнорируются. `--ignore <rules>` и `--no-suppressions` для аудита.
- `--fail-on-issue <high|medium|low>` как CI-гейт, `--format sarif` (SARIF 2.1.0) и JSON `{files, findings, suppressed, summary}`.
- Документация; 507 тестов; версия 0.46.0.

## 0.45.0

- `deps --audit`: запросы к OSV по пакетам из lockfile — CVE/GHSA, severity и исправленные версии; кеш `.oc-pilot/osv-cache.json` на 24 часа, `--offline` и `--osv-url`.
- `--fail-on-vuln <critical|high|medium|low>` превращает аудит в security-гейт: код 1, если уязвимость достигает порога.
- Лицензионный аудит по установленным `node_modules`: strong copyleft, proprietary и unknown попадают в отчёт, отсутствующие манифесты считаются `missing`.
- `--sbom <file>` записывает CycloneDX 1.5 с npm purl для каждого пакета из lockfile.
- Документация; 497 тестов; версия 0.45.0.

## 0.44.0

- Команда `mutate`: мутационное тестирование изменённых файлов — переворачивает операторы сравнения и булевы операторы, прогоняет набор тестов на каждом мутанте и считает `killed`, `survived` и `timeout`.
- Mutation score 0–100 и `--min-score` как CI-гейт: код 1, если тесты убивают мутантов меньше порога; таймаут считается убийством, потому что поведение изменилось.
- `--max-mutants` ограничивает прогон (по умолчанию 20, максимум 500), строки и комментарии маскируются, исходники восстанавливаются после каждого мутанта, выжившие перечисляются с `file:line`.
- JSON `{command, files, sites, mutants, killed, survived, timedOut, score, truncated, durationMs}` с деталями по каждому мутанту.
- Документация; 485 тестов; версия 0.44.0.

## 0.43.0

- Подписанные квитанции: `receipt --sign` подписывает SHA-256 хеш Ed25519-ключом, в файле появляется поле `signature`; `--keygen <file>` создаёт пару ключей, `--key` и `OC_PILOT_RECEIPT_KEY` указывают приватный ключ.
- Проверка подписи: `--public-key`, `OC_PILOT_RECEIPT_PUBLIC_KEY` или закоммиченный `.oc-pilot/receipt.pub`; результат `--verify` дополнен статусом `signature` (`valid`, `invalid`, `missing`, `unchecked`), а неподписанная квитанция не проходит проверку, когда ключ передан.
- `ready` проверяет подпись, если в репозитории есть `.oc-pilot/receipt.pub`, и отмечает в детали «подпись проверена»; MCP-инструмент `receipt_verify` принимает `public_key`.
- Приватный ключ остаётся вне репозитория, публичный можно коммитить; хеш по-прежнему защищает от случайной правки, подпись добавляет авторство.
- Документация; 479 тестов; версия 0.43.0.

## 0.42.0

- MCP-инструмент `receipt_verify`: пересчитывает SHA-256 квитанции, сверяет записанный коммит с HEAD и возвращает `{ok, hashOk, stale, commit, head, reason}`; read-only, офлайн, не тратит бюджет вызовов.
- Отсутствующая, изменённая или устаревшая квитанция приходит как `ok: false` с кодом 1, а не как ошибка инструмента: `receipt --verify` при отсутствии файла отдаёт вердикт вместо PilotError.
- Промпт `prove-done`: агент обязан проверить квитанцию для HEAD и не заявлять о готовности, пока `ok` не равен true, а тесты в квитанции не пройдены.
- Обновлены инструкции сервера, сообщение о бюджете, справка `oc-pilot-mcp`, README, `docs/integrations.md` и skills.
- Документация; 473 теста; версия 0.42.0.

## 0.41.0

- MCP-инструмент `ready`: офлайн-оценка готовности репозитория 0–100, принимает `fail_under`; оценка ниже порога приходит обычным результатом с кодом 1, а не ошибкой инструмента, и не тратит бюджет вызовов.
- Промпт `get-ready`: оценить репозиторий, починить безопасные пробелы (хук, конфиг, `AGENTS.md`), доказать результат квитанцией и повторять до оценки не ниже 85.
- Инструмент и промпт рекламируются в `tools/list` и `prompts/list`; обновлены инструкции сервера, сообщение об исчерпанном бюджете и справка `oc-pilot-mcp`.
- Тесты: MCP-вызов `ready` возвращает score и `checks`, `tools/list` содержит `fail_under`, `prompts/list` содержит `get-ready`.
- Документация; 472 теста; версия 0.41.0.

## 0.40.0

- `ready --fix --receipt`: после исправлений команда прогоняет тестовую команду, запускает preflight и сохраняет квитанцию для `HEAD`, поэтому проверка квитанции проходит в том же запуске, а оценка пересчитывается.
- `--receipt` работает только вместе с `--fix`; без тестовой команды квитанция попадает в `skipped`, а упавшие тесты или проваленный preflight не мешают сохранению — отчёт говорит, что именно не прошло.
- JSON дополнен `fix.receipt: {path, testsPassed, preflight}`; текстовый отчёт печатает строку `RECEIPT` с путём и статусами.
- Сквозной тест: временный репозиторий доходит до 98/100, повторный `ready` видит квитанцию действительной, а `--receipt` без `--fix` возвращает код 2.
- Документация; 471 тест; версия 0.40.0.

## 0.39.0

- `ready --fix`: безопасные офлайн-исправления готовности — установка `pre-commit` с `preflight --staged`, создание `.oc-pilot.json` с найденной тестовой командой и `AGENTS.md` с командами проекта.
- Чужой хук, существующий конфиг и готовые инструкции не перезаписываются; проверки, которым нужен человек (квитанция, lockfile, Slop Index, CI), попадают в `skipped` с объяснением.
- `--dry-run` печатает план, не трогая дерево; после исправлений оценка пересчитывается, а `--fail-under` проверяет уже новое значение.
- JSON дополнен `fix: {applied, dryRun, fixes, skipped}`; текстовый отчёт показывает строки `FIXED`/`PLAN`/`SKIP`.
- Документация; 470 тестов; версия 0.39.0.

## 0.38.0

- Команда `ready`: офлайн-оценка готовности репозитория к работе с ИИ-агентом — одно число 0–100 по восьми проверкам (тесты, lockfile, git-хуки, Slop Index, свежая квитанция, инструкции для агента, CI, конфиг).
- Каждая проверка даёт `pass`, `warn` или `fail` и приносит 100%, 50% или 0% своего веса; грейды `agent-ready` (≥85), `almost` (≥65), `risky` (≥40) и `not-ready`.
- `--badge` печатает shields.io-бейдж для README, `--fail-under <n>` возвращает код 1 ниже порога и работает как CI-гейт.
- JSON `{score, grade, checks, commit}`, где проверка — `{id, label, status, points, max, detail}` с файлом и командой исправления.
- Документация; 464 теста; версия 0.38.0.

## 0.37.0

- `flaky --shuffle`: тестовые файлы собираются из репозитория и перемешиваются перед каждым прогоном, чтобы поймать тесты, падающие только после определённого соседа; команда должна содержать `{files}`.
- Детерминированное перемешивание: `--seed <value>` фиксирует базовый seed для воспроизведения, каждый прогон получает производный seed; подстановка путей с экранированием пробелов.
- JSON дополнен `shuffle: {seed, files}`; без `--shuffle` поле отсутствует, поведение прежнее.
- Документация; 459 тестов; версия 0.37.0.

## 0.36.0

- Команда `flaky`: несколько прогонов тестовой команды и сравнение результатов отдельных тестов; тест, который проходит и падает в разных прогонах, помечается нестабильным.
- Разбор вывода Node spec, TAP, Go (`--- PASS`/`--- FAIL`), pytest (`PASSED`/`FAILED`), Jest/Vitest (`✓`/`✕`); при отсутствии маркеров команда честно сообщает, что тесты не распознаны.
- `--runs <n>` (по умолчанию 3, максимум 10), `--command <cmd>` и `--fail-on-flaky` для CI-гейта: код 1 при хотя бы одном нестабильном тесте.
- JSON `{command, runs, completed, parsed, tests, flaky, failing}`, где тест — `{name, passes, failures, status}`.
- Документация; 456 тестов; версия 0.36.0.

## 0.35.0

- Исправлены ложные phantom-импорты в `deps`: импорты теперь распознаются только в начале строки, комментарии и шаблонные литералы вырезаются перед сканом, а `require(...)`/`import(...)` вне кода больше не считаются зависимостями. На самом oc-pilot аудит теперь даёт 0 замечаний вместо 14 ложных high-issues.
- `preflight` больше не пишет «индекс 0/100» на дереве без изменений: сводка slop говорит «изменённых файлов нет», а при изменениях явно называет индекс изменённого подмножества.
- Регрессионные тесты: строки-фикстуры с `import`, `require` и `import()` не дают phantom; реальные формы импорта ловятся; пустой дифф не выдаёт нулевой индекс за индекс репозитория.
- Документация; 444 теста; версия 0.35.0.

## 0.34.0

- Команда `deps` понимает npm, pnpm и yarn: lockfile-проверка читает `package-lock.json`, `pnpm-lock.yaml` или `yarn.lock` и называет правильную команду установки (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --immutable`).
- `deps --fix` берёт версии из любого лок-файла, а `deps --why` строит граф зависимостей как по вложенному npm-дереву, так и по плоским pnpm/yarn-локам.
- Новый общий модуль `src/core/lockfile.ts`: парсеры npm v1/v2/v3, pnpm v6/v9 (секция `snapshots`), yarn v1/berry; сравнение версий с учётом prerelease; при нескольких копиях выбирается максимальная версия.
- Сообщения о пропавших из лока пакетах больше не привязаны к npm, а битый лок-файл даёт low-предупреждение вместо падения.
- Документация; 442 теста; версия 0.34.0.

## 0.33.0

- Команда `receipt`: прогоняет тесты и preflight, сохраняет квитанцию с SHA коммита, веткой, dirty-состоянием, статистикой диффа, точными командами и результатами в `.git/oc-pilot/receipt.json`.
- Квитанция запечатана SHA-256; `receipt --verify` пересчитывает хеш и сверяет коммит с текущим `HEAD`, поэтому изменённый файл или квитанция от старого коммита считаются недействительными.
- `--no-run` создаёт квитанцию без прогона тестов, `--command` задаёт команду, `--out` пишет файл вне репозитория; код 1 при упавших тестах, проваленном preflight или недействительной квитанции.
- JSON-контракт `{version, tool, toolVersion, createdAt, commit, branch, dirty, diff, files, tests, preflight, hash}`; `preflight` переиспользует общий сборщик проверок с командой `preflight`.
- Документация; 428 тестов; версия 0.33.0.

## 0.32.0

- MCP-инструмент `preflight`: один офлайн-вердикт по планируемому изменению с флагами `diff`/`base`/`staged`/`unstaged`/`include_untracked`, `since`, `max_delta`, `fail_on_issue` и `no_*`; модель не вызывается, инструмент помечен read-only и не тратит бюджет вызовов.
- Проваленная проверка возвращается как обычный результат `status: "fail"` с кодом 1, а не как ошибка инструмента, поэтому агент видит, какая именно проверка упала.
- Промпт `preflight-before-commit`: вызвать гейт, починить самую дешёвую упавшую проверку и повторять до `pass`, не отключая проверки ради зелёного вердикта.
- MCP-сервер рекламирует `preflight` в `tools/list` и `preflight-before-commit` в `prompts/list`; документация обновлена.
- Документация; 418 тестов; версия 0.32.0.

## 0.31.0

- `install-hook` по умолчанию ставит `pre-commit` с `oc-pilot preflight --staged`: секреты, зависимости в границах изменения, ослабление тестов и дельта Slop Index проверяются на каждом коммите.
- Флаг `--scan` возвращает лёгкий pre-commit только с `oc-pilot scan --staged`, если полный preflight слишком медленный для проекта.
- Маркер хука поднят до `# oc-pilot hook v2`; `oc-pilot doctor` видит хуки старых версий как устаревшие и обновляет их через `doctor --fix`, а `install-hook` перезаписывает свой старый хук без `--force`.
- `init --hooks`, справка `install-hook` и `doctor` говорят о preflight; документация и `skills/secure-diff-gate` обновлены.
- Документация; 417 тестов; версия 0.31.0.

## 0.30.0

- Команда `preflight`: один офлайн-вердикт перед коммитом — секреты в диффе, здоровье зависимостей, ослабление тестов и дельта Slop Index; модель не вызывается, сеть не используется.
- Проблемы зависимостей ограничены изменёнными файлами и пакетами из добавленных строк, чтобы старый репозиторий не падал целиком; пороги задают `--fail-on-issue` (по умолчанию high) и `--max-delta` (по умолчанию 10 пунктов).
- Каждую проверку можно отключить (`--no-secret-scan`, `--no-deps`, `--no-tests`, `--no-slop`); итог один — exit 1, если хоть одна проверка упала.
- JSON-отчёт `{status, checks, diff}` с `pass`/`fail`/`skip` по каждой проверке; текстовый вывод печатает OK/FAIL/SKIP, сводку и детали.
- Документация; 415 тестов; версия 0.30.0.

## 0.29.0

- `deps --why <name>`: локальный разбор происхождения пакета — поле и спецификация объявления, файлы с прямым импортом, зависимые пакеты, все версии и число копий, цепочки от корня.
- Цепочки строятся по `package-lock.json` v1/v2/v3 с npm-резолюцией вложенных `node_modules`; циклы отсекаются.
- Пакет, которого нет ни в манифесте, ни в lockfile, ни в импортах, даёт код 1; `--why` не сочетается с `--fix`.
- `--json` печатает объект `DependencyWhy`; текстовый вывод отвечает на вопросы «кто импортирует», «кто зависит» и «как пакет попал в проект».
- Документация; 403 теста; версия 0.29.0.

## 0.28.0

- `deps --fix`: офлайн-ремонт `package.json` — пакет, используемый только тестами, переезжает в `devDependencies`; импортируемый, но не объявленный пакет добавляется с версией из `package-lock.json` (в `devDependencies`, если все импортёры — тесты); плавающая версия `*`/`latest` прибивается к версии из lockfile.
- `--dry-run` печатает план и не трогает `package.json`; после записи аудит запускается заново, поэтому код возврата отражает исправленное состояние.
- Безопасность: версия берётся только из lockfile, выдуманных версий нет; unused, duplicate, vcs и фантом без записи в lock попадают в `skipped` с причиной.
- JSON с `--fix` получает поле `fix: {applied, dryRun, fixes, skipped}`.
- Документация; 393 теста; версия 0.28.0.

## 0.27.0

- Команда `deps`: офлайн-аудит зависимостей npm-проекта без вызова модели — сверяет `package.json` с импортами в коде и с `package-lock.json`.
- Семь классов проблем: phantom (импорт без объявления), unused, misplaced (только тесты), duplicate (пересекающиеся библиотеки), unpinned, vcs (git/URL/file) и lockfile (пакет не попал в lock, `npm ci` упадёт).
- `--fail-on-issue <high|medium|low>` — CI-гейт с кодом 1, `--ignore <names>` — список ложных срабатываний; `--json` отдаёт `{packageName, declared, imported, scannedFiles, truncated, lockfile, issues}`.
- Учитываются workspace-пакеты, `@types/*` и peer-зависимости; отчёты сортируются по severity.
- Документация; 384 теста; версия 0.27.0.

## 0.26.0

- Флаг `test-gen --from-slop`: цели выбирает скан slop, а не diff — исходники без тестов ранжируются по churn, дублированным блокам и нерешённым TODO; `--slop-files <n>` (по умолчанию 3) ограничивает число файлов.
- Для выбранных файлов собирается синтетический diff, поэтому модель видит их содержимое, но не может их изменить: патч по-прежнему допускает только тестовые файлы.
- `--from-slop` не сочетается с `--diff`, `--staged`, `--base`, `--coverage` и явными путями; если тест есть у каждого исходника, команда выходит с кодом 0, не вызывая модель.
- `--json` дополнен блоком `targets` (`file`, `score`, `lines`, `reasons` и сигналы churn/дубликатов/TODO); русский лог перечисляет выбранные цели с причиной.
- Документация; 373 теста; версия 0.26.0.

## 0.25.0

- Флаг `test-gen --coverage`: модель получает только те изменённые строки, которые ещё не выполнил ни один тест, вместо всего диффа — меньше токенов и точнее тесты.
- Разбор отчётов покрытия без зависимостей: lcov, Istanbul JSON (`coverage-final.json`), Cobertura XML и Go coverprofile; путь задаётся через `--coverage-file`, иначе ищутся типовые файлы (`coverage/lcov.info`, `coverage.out` и др.).
- Изменённые строки берутся из hunk-заголовков диффа; пути сопоставляются по суффиксу, поэтому абсолютные пути и Go import paths находят свои файлы. Если все изменённые строки уже покрыты, команда выходит с кодом 0, не вызывая модель.
- `--json` дополнен блоком `coverage` (`report`, `format`, `uncoveredLines`, `gaps`, `missing`).
- Исправлен дефолт `--rounds`: без флага `test-gen` падал с «Некорректное значение --rounds», теперь используется 2.
- Документация; 362 теста; версия 0.25.0.

## 0.24.0

- Команда `test-gen`: модель пишет тесты на изменённый код, патч применяется, `testCommand` запускается, зелёные тесты остаются, красные откатываются и уходят обратно в модель как обратная связь (`--rounds`, по умолчанию 2).
- Патч может менять только тестовые файлы (`*.test.ts`, `*.spec.ts`, `*_test.go`, `test_*.py`, каталоги `test/`); производственный код в патче отклоняет раунд, а существующие тесты защищены без `--force`.
- `--apply` применяет патч, `--no-run` пропускает запуск, `--keep-failing` оставляет красный тест, `--json` отдаёт `{applied, patch, files, status, tests, rounds, analysis, meta}` и код 1, пока тесты красные.
- Документация; 350 тестов; версия 0.24.0.

## 0.23.0

- MCP-инструмент `fix` отдаёт в `structuredContent` не только готовый unified-патч, но и его метаданные: список файлов `files` и `patchStats` (`additions`, `deletions`, `hunks`, `bytes`). Хосту не нужно разбирать diff, чтобы показать, сколько файлов и строк затронуто.
- Патчи длиннее 200 000 символов обрезаются перед отправкой: результат получает `patchTruncated: true` и `patchBytes` с исходной длиной, чтобы один ответ не забил контекст агента.
- При `verbosity: "compact"` результат `fix` описывается одной строкой `oc-pilot: fix N files, +A/-D (applied/not applied)`.
- Тесты на `patchSummary` и обрезку патча; версия 0.23.0, 348 тестов.

## 0.22.0

- MCP-сервер получил офлайн-инструмент `slop`: Slop Index без вызова модели, с параметрами `since`, `since_days`, `limit`, `exclude` и `no_blame`. Ресурс `oc-pilot://slop` отдаёт тот же отчёт как JSON, промпт `slop-check` формулирует вопрос про накопленную энтропию.
- Все инструменты принимают `max_findings` (по умолчанию 50, урезанный ответ несёт `truncated` и `totalFindings`) и `verbosity`: `full` возвращает JSON, `compact` — одну строку сводки, при этом данные остаются в `structuredContent`. Это экономит контекст агента на больших ревью.
- Прогресс и журнал: при `_meta.progressToken` сервер шлёт `notifications/progress` до и после вызова, метод `logging/setLevel` включает `notifications/message` с длительностью и кодом возврата. В `initialize` появилась возможность `logging`.
- Бюджет вызовов: `--max-calls <n>` (или `OC_PILOT_MCP_MAX_CALLS`, по умолчанию 50, `0` снимает лимит) ограничивает число обращений к модели за сессию. Офлайн-инструменты `scan`, `stats` и `slop` не расходуют бюджет и продолжают работать после его исчерпания.
- Документация: разделы про MCP в README обновлены, включая новые параметры, ресурс и промпт. 347 тестов; версия 0.22.0.

## 0.21.0

- `oc-pilot slop` — Slop Index 0–100: насколько репозиторий зарос энтропией от быстрой генерации кода. Работает без API-ключа и сети, только git и рабочее дерево.
- Четыре детектора: близкие дубликаты (блоки от 72 токенов, повторённые в разных файлах; комментарии, строки и import-выражения игнорируются), мёртвые экспорты (имя не встречается ни в одном другом файле; type-only экспорты и точки входа пропускаются), churn без тестов (пять и более коммитов при менее чем 40% коммитов с тестами) и TODO-кладбище (`TODO`/`FIXME`/`HACK`/`XXX` только в комментариях, с возрастом из `git blame`).
- `--since <ref>` считает дельту относительно ревизии: что ветка добавила и убрала по категориям, плюс `deltaPoints`. `--max-index` и `--max-delta` дают код 3, `--badge` — SVG в стиле shields, `--json` — машинный отчёт.
- Калибровка на собственном репозитории: дубликаты считаются по квадратному корню числа блоков (линейная формула упиралась в максимум на любом реальном проекте), мёртвый код весит 0.6 балла, churn — 1.8. Отсечены ложные TODO из template literal, regex-литералов и JSDoc.
- Попутно убраны два реально мёртвых экспорта в самом проекте (`AGENT_RULE_FILES`, `baselinePath`).
- Документация: секция `slop` в README, `.oc-pilot/slopignore` для ложных срабатываний.
- 342 теста; версия 0.21.0.

## 0.20.0

- `oc-pilot reviewers` предлагает ревьюеров по diff: считает авторов последних коммитов по каждому изменённому файлу, отбрасывает ботов, учитывает `CODEOWNERS` (`.github/CODEOWNERS`, `CODEOWNERS`, `docs/CODEOWNERS`) с семантикой последнего подходящего правила. Опции `--limit`, `--depth`, `--exclude`; `--json` отдаёт готовый список для `gh pr create --reviewer`.
- `oc-pilot replay` перерисовывает последнее сохранённое ревью без вызова модели: text, json, sarif и markdown для PR (`--as md`). `--in` читает любой файл с массивом `findings`, `--fail-on` сохраняет код возврата как в `review`.
- `oc-pilot init --hooks` ставит git-хуки `pre-commit` (`scan --staged`) и `pre-push` (`review`) тем же механизмом, что `install-hook`, с бэкапом существующих хуков и предупреждением вместо падения.
- Документация: секции про `reviewers`, `replay` и `init --hooks` в README.
- 324 теста; версия 0.20.0.

## 0.19.0

- Устойчивость разбора ответов модели: `parseFindings` понимает короткие заголовки `#### Замечания` и `#### Findings`, а `validateAnalysis` принимает `#### Исправление` и `#### Fix` — формулировки, которые модели регулярно выдают вместо полного шаблона. Списки внутри code fence больше не превращаются в находки, поэтому пример кода в ответе не влияет на exit code, JSON и SARIF.
- Нормализация локаций: `normalizeLocation` приводит `a.ts:10-14`, `a.ts:10,12`, `a.ts#L12` и `a.ts (line 10)` к `a.ts:10`. Диапазон схлопывается в первую строку, потому что inline-комментарии PR/MR привязываются к одной строке; раньше такие находки просто терялись при размещении в диффе.
- Регрессионные тесты: `test/golden/` фиксирует собранный INPUT промпта для заданных diff (пересборка — `OC_PILOT_UPDATE_GOLDEN=1 npm test`), а `test/fixtures/model-output/` хранит реалистичные ответы моделей, на которых `src/core/output-format.test.ts` проверяет severity, локации, текст и предупреждения формата.
- 308 тестов; версия 0.19.0.

## 0.18.0

- GitLab inline-обсуждения: `review --mr` теперь прикрепляет до 25 находок к их строкам диффа через Discussions API (`position` с `position_type: "text"`, `base_sha`/`start_sha`/`head_sha`, `new_path`/`new_line`), а сводка по-прежнему уходит заметкой. SHA берутся из `CI_MERGE_REQUEST_DIFF_BASE_SHA`, `CI_MERGE_REQUEST_TARGET_BRANCH_SHA` и `CI_COMMIT_SHA`, а при их отсутствии запрашиваются у merge request как `diff_refs`. Новый флаг `--no-mr-inline` оставляет только сводную заметку. Ошибка одной позиции не отменяет остальные: отклонённый комментарий логируется предупреждением, сводка отправляется всегда.
- Документация: описание inline-обсуждений и `--no-mr-inline` в README.
- 292 теста; версия 0.18.0.

## 0.17.0

- Подавление находок в коде: маркер `oc-pilot:ignore: <причина>` на строке находки или строкой выше убирает её из текста, JSON, SARIF и комментариев PR/MR, а также из расчёта кода возврата — как `eslint-disable`, но с обязательной причиной. `oc-pilot:ignore-file: <причина>` в первых десяти строках отключает ревью для всего файла. Голый `oc-pilot:ignore` без причины не действует: находка остаётся, а прогон предупреждает. Подавленные находки перечислены в `meta.suppressed` с файлом, строкой и причиной. Маркер `oc-pilot:ignore-secret` по-прежнему принадлежит сканеру секретов и не скрывает находки ревью.
- Документация: секция про подавление находок в README.
- 287 тестов; версия 0.17.0.

## 0.16.0

- Нативный движок Anthropic: `--engine anthropic` обращается к Claude Messages API напрямую, без SDK. Системный промпт уходит блоком `system` с `cache_control: {"type": "ephemeral"}`, поэтому повторные ревью переиспользуют закэшированный префикс; запросы несут `anthropic-version: 2023-06-01` и `x-api-key`. Ключ берётся из `ANTHROPIC_API_KEY`, на loopback прокси можно работать без ключа. Usage из ответа попадает в общий расчёт стоимости, а в таблицу цен добавлены `claude-opus-4`, `claude-sonnet-4`, `claude-haiku-4` и `claude-3-5-haiku`, так что `--max-cost` и `stats` работают без изменений. Slicing, роутер и кеш ответов остаются только у `openai` — движок Anthropic всегда делает один запрос.
- GitLab merge request: `review --mr` отправляет сводку заметкой в MR, `--mr-status` выставляет commit status `oc-pilot` (`failed` при critical-находках). Координаты берутся из `CI_MERGE_REQUEST_IID`, `CI_PROJECT_ID` и `CI_API_V4_URL`, токен — из `GITLAB_TOKEN` (приоритет) или `CI_JOB_TOKEN`. Вне MR-пайплайна или без токена оба флага деградируют до предупреждения и не валят ревью; для заметок нужен токен со scope `api`.
- Документация: секция про движок Anthropic в README, строки `--mr`/`--mr-status` в таблице флагов `review` и пример `.gitlab-ci.yml` для GitLab CI.
- 277 тестов; версия 0.16.0.

## 0.15.0

- `oc-pilot explain <file:line>` объясняет находки прошлого ревью: команда читает `.git/oc-pilot/last-review.json`, который сохраняется после каждого `review`, находит замечание на указанной строке (или ближайшее в пределах трёх строк) и показывает его вместе с фрагментом кода. Секреты в сниппете маскируются тем же сканером, что и везде. `--json` отдаёт структуру для машинной обработки.
- `--max-cost <usd>` ограничивает дневные расходы на API. Стоимость каждой попытки оценивается по `usage` из ответа и встроенной таблице цен (gpt-4.1, gpt-4.1-mini/nano, gpt-4o, gpt-4o-mini, o3-mini, o4-mini), записывается в `stats.jsonl` и суммируется за сегодня. Когда лимит исчерпан, следующий вызов падает с понятной ошибкой вместо молчаливого сжигания бюджета. Настраивается через `maxCostUsd` в конфиге или `OC_PILOT_MAX_COST`; `0` отключает проверку, для неизвестных моделей стоимость считается нулевой.
- Прогресс слайсов: при параллельном разборе в лог пишется время готовности каждого слайса, поэтому длинный прогон не выглядит зависшим.
- 264 теста; версия 0.15.0.

## 0.14.0

- Пресеты движков: `--engine-preset ollama|lmstudio|openrouter` включает `openai`-совместимый движок, подставляет base URL и переменную с ключом, а для Ollama ещё и модель `llama3.2`. Явно переданные `--base-url`, `--api-key-env` и `--model` по-прежнему важнее пресета.
- MCP prompts: `prompts/list` и `prompts/get` отдают четыре готовых сценария — `review-my-diff`, `fix-failing-tests`, `pre-commit-gate` и `secure-change`. Агент получает текст промпта с подставленным контекстом, поэтому не нужно объяснять последовательность вызовов каждый раз.
- MCP-тулы `commit` и `stats`, а `scan` в MCP научился `all: true` для скана всего репозитория. `commit` с `apply` и `stats` с `clear` требуют запуска с `--allow-write`.
- Покрытие в CI: job прогоняет `node --test --experimental-test-coverage` на Node 24. Таблица информационная, порог не проверяется, поэтому медленный прогон не блокирует релиз.
- Авто-релиз: workflow по тегу создаёт GitHub Release, тело берётся из соответствующего раздела этого файла, так что история релизов и репозитория не расходятся. Нужна permission `contents: write`.
- 258 тестов; версия 0.14.0.

## 0.13.0

- Inline PR review: `review --pr` внутри GitHub Actions отправляет ревью через review API, и до 25 находок прикрепляются комментариями прямо к своим строкам диффа (`path` + `line`, сторона `RIGHT`). Находки, которые не ложатся на изменённую строку, и все запуски вне Actions откатываются на один сводный комментарий, поэтому поведение вне CI не изменилось. Нужна permission `pull-requests: write`.
- Блокирующий статус: `--pr-status` выставляет commit status в контексте `oc-pilot` — `failure`, пока остаются critical-находки, иначе `success`. Правило защиты ветки может требовать этот статус, чтобы PR нельзя было смержить с критичной находкой. Нужна permission `statuses: write`; ошибки статуса не валят ревью.
- `--no-pr-inline` оставляет только сводный комментарий, если inline-шум не нужен.
- 252 теста; версия 0.13.0.

## 0.12.0

- Retry с backoff для движков: ответы 408, 425, 429, 500, 502, 503 и 504 повторяются до трёх раз с экспоненциальной задержкой (500 мс, 1 с, 2 с, потолок 8 с), заголовок `Retry-After` учитывается. Сетевые ошибки и таймауты по-прежнему падают сразу. Настройки — `retryAttempts` и `retryDelayMs` в вызове движка.
- Параллельные слайсы: разрезанный diff уходит в модель до трёх запросов одновременно, ответы собираются в исходном порядке, поэтому `mergeSliceAnalyses` даёт тот же результат, что и раньше, но быстрее. Длинный дифф на движке `openai` перестаёт быть узким местом.
- Детектор ослабления тестов: пропущенные и сфокусированные тесты (`it.skip`, `xit`, `.only`, `t.Skip`, `pytest.mark.skip`, `#[ignore]`), удалённые проверки без замены, закомментированные ассерты и поднятый до 10 секунд и выше `setTimeout`. `review` предупреждает и добавляет блок `TEST_WEAKENING` в промпт, `--no-test-weakening` превращает находки в exit 3.
- `oc-pilot impact`: показывает, где ещё используется изменённый в диффе символ. Текстовый поиск по tracked и untracked файлам без AST, есть `--json` для агентов и CI.
- `oc-pilot scan --all`: сканирует всё дерево репозитория, а не только дифф, с учётом `.gitignore` и `.oc-pilot/ignore`. Бинарники, файлы больше 512 КБ и каталоги `node_modules`/`dist` пропускаются.
- 247 тестов; версия 0.12.0.

## 0.11.1

- Пять новых Agent Skills в `skills/`: `agent-self-review` (цикл перед коммитом: скан, ревью, фикс, повторная проверка), `test-failure-triage` (лог падения → первопричина → патч со снимком → прогон), `secure-diff-gate` (секреты, security-пресет, second opinion, признаки инъекций, SARIF), `commit-discipline` (conventional commit по staged-diff с блокировкой при секретах) и `stack-review-packs` (комбинируемые наборы правил). Базовый `oc-pilot` получил секцию `## Related skills`.
- Тест `src/skills.test.ts` проверяет каждый скилл: frontmatter, имя каталога, длину описания, реальные команды и флаги CLI, отсутствие заглушек.
- 228 тестов; версия 0.11.1.

## 0.11.0

- Second opinion: `review --second-opinion` (engine=openai) прогоняет до 10 критичных находок через вторую скептическую модель (`--second-opinion-model` / `--second-opinion-base-url` / `--second-opinion-api-key-env`, конфиг `secondOpinionEnabled` и др.). `VERDICT: REJECT` понижает находку с critical до style с пометкой `[second opinion: rejected — причина]`; ошибка верификатора оставляет находки как есть. Итог — в `meta.secondOpinion`.
- Dependency gate: `review` автоматически разбирает новые зависимости в 8 манифестах (npm, pypi, go, cargo, rubygems, packagist, maven/gradle, nuget) — тайпосквоты (`lodahs` рядом с популярными пакетами), незакреплённые версии (`""`, `*`, `latest`), VCS/URL-спеки. Предупреждение `DEPENDENCY_CHANGES` уходит в промпт, счётчик — в `meta.dependencies`.
- Test delta: логика изменена (≥ 20 добавленных строк в кодовых файлах) без тестов — предупреждение `TEST_COVERAGE_HINT`; `review --require-tests` превращает его в exit-код 3.
- `oc-pilot stats`: запуски, API-вызовы, попадания кеша, средняя длительность и находки за сегодня / неделю / всё время (`.git/oc-pilot/stats.jsonl`, `--clear`).
- `oc-pilot day`: сводка активности за период (`--since "1 day ago"`) — коммиты, файлы по churn, строки +/- и находки oc-pilot.
- Дневной лимит API-вызовов: `maxDailyApiCalls` / `OC_PILOT_MAX_DAILY_API_CALLS` (0 — без лимита); при исчерпании exit 1, попадания кеша не расходуют лимит.
- PR-комментарии без gh: внутри GitHub Actions `review --pr` постит сводку через REST API с `GITHUB_TOKEN` (нужна permission `pull-requests: write`); локально — как раньше через `gh`.
- Agent-rules: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md` автоматически попадают в промпт (до 10 000 символов, секреты маскируются); отключается `agentRules: false`.
- Пресеты `flutter`, `elixir`, `zig`, `scala` — всего 23.
- `review --interactive`: по находке спрашивает «Скрыть в baseline? [y/N]», выбранные дописываются в `.oc-pilot/baseline.json` (TTY-only).
- Эвристики prompt injection: 6 паттернов (переопределение инструкций, role-hijack, эксфильтрация промпта, base64-блобы, невидимый Unicode) в добавленных строках — предупреждение `PROMPT_INJECTION_RISKS` и `meta.injection`.
- 225 тестов; версия 0.11.0.

## 0.10.0

- Пресеты правил для новых стеков: к `base`, `node`, `react`, `python`, `go` добавлены `next`, `vue`, `svelte`, `angular`, `typescript`, `rust`, `java`, `kotlin`, `csharp`, `swift`, `php`, `ruby` плюс сквозные `security` (инъекции, авторизация, крипто, утечки) и `devops` (Dockerfile, CI-workflow, Terraform/K8s). Всего 19 пресетов.
- Комбинации пресетов: `oc-pilot init --preset react,security` склеивает несколько пресетов в один `.oc-pilot/rules.md` (общая шапка, секции разделены линиями); неизвестный пресет в списке ломает всю команду с подсказкой доступных.
- 195 тестов; версия 0.10.0.

## 0.9.0

- Кеш ответов для `--engine openai`: повторный запрос с тем же промптом и моделью берётся из локального кеша в `.git/oc-pilot/cache/` — ноль токенов. Ключ — `sha256(model + base URL + system prompt + input)`, TTL по умолчанию 24 часа (`cacheTtlSeconds` / `OC_PILOT_CACHE_TTL`, `0` отключает), `--no-cache` обходит кеш на один запуск. Кешируются триаж роутера, основной вызов и слайсы; opencode-движок не кешируется. Новая команда `oc-pilot cache` (`--stats` / `--prune` / `--clear`); попадание видно в `meta.cache` (`hit` / `miss`). Ошибка кеша никогда не ломает ревью.
- Baseline известных находок: `review --baseline` прячет находки из `.oc-pilot/baseline.json` — из exit-кода, текстового вывода, `--json`, SARIF и PR-комментария. Отпечаток — `severity | файл | нормализованный текст` без номера строки, поэтому переживает сдвиги кода; `--update-baseline` перезаписывает файл и выходит с кодом 0; счётчики — в `meta.baseline` (`known`, `total`).
- Пресеты правил: `oc-pilot init --preset base|node|react|python|go` пишет готовый `.oc-pilot/rules.md` под стек проекта; файл можно свободно дополнять.
- `oc-pilot doctor --fix`: обновляет устаревшие oc-pilot-хуки (с бэкапом), чистит просроченный кеш; чужие хуки не трогает. В отчёт добавлены проверки git-хуков и кеша.
- `.pre-commit-hooks.yaml` в корне репозитория — интеграция с pre-commit framework: хуки `oc-pilot-secrets` (`scan --staged`) и `oc-pilot-review` (`review --staged --fail-on critical --fail-on-secrets`), `language: system`.
- `review --pr` отправляет сводный комментарий в текущий PR через GitHub CLI (`gh pr comment`): до 30 находок, группировка по severity, футер с версией и коммитом.
- 191 тест; версия 0.9.0.

## 0.8.0

- Двухфазный роутинг для `review` с `--engine openai`: перед основным вызовом дешёвая модель-триаж получает те же данные с компактным системным промптом и отвечает строкой `TRIAGE: REVIEW` / `TRIAGE: LGTM`. `LGTM` пропускает основной вызов; ошибка или нечитаемый ответ откатывается к полному ревью (`meta.router` — модель, решение, длительность, флаг fallback). Включается флагом `--router` / `--no-router` / `--router-model <m>`, конфигом `routerEnabled` + `routerModel` или переменными `OC_PILOT_ROUTER` / `OC_PILOT_ROUTER_MODEL`. Блокировка `--fail-on-secrets` работает независимо от роутера.
- Cache-friendly порядок промпта: `SECRET_SCAN` перенесён перед `GIT_DIFF`, изменчивый diff теперь идёт последней секцией. Стабильный префикс (инструкция, тип проекта, рецепт, контекст, отчёт сканера) одинаков между слайсами, раундами fix и повторными ревью — провайдеры с префикс-кэшированием (OpenAI, DeepSeek, Anthropic) переиспользуют его автоматически.
- MCP-ресурсы и шаблоны: `oc-pilot://config`, `oc-pilot://rules`, `oc-pilot://version`, `oc-pilot://prompt/{en|ru}` и шаблоны `oc-pilot://diff/{mode}`, `oc-pilot://scan/{mode}`, `oc-pilot://file/{+path}`; методы `resources/list`, `resources/templates/list`, `resources/read`. Секреты маскируются во всех ресурсах; файлы — только внутри проекта, до 2 МБ, без бинарных.
- 161 тест; версия 0.8.0.

## 0.7.0

- Умный slicing для `--engine openai`: diff больше одного промпта (300 000 символов) не усекается, а разбивается на слайсы по файлам (`planDiffSlices`), на каждый слайс — отдельный вызов API, ответы склеиваются в один анализ по OUTPUT SCHEMA (`mergeSliceAnalyses`); количество вызовов — в `meta.slices`. Файл больше бюджета уходит отдельным слайсом и усекается последним. Работает для `review`, `test-fix`, `custom`; `fix` и `docgen` всегда шлют один промпт.
- Новая команда `oc-pilot commit`: генерирует commit-сообщение в формате Conventional Commits по staged-изменениям (по умолчанию staged), видит последние 10 commit-сообщений проекта. `--apply` коммитит (`git commit -F -`), блокируется при critical-секретах (код `3`), `--allow-secrets` снимает блокировку; `--json` отдаёт структуру. Сообщение очищается от markdown-обёрток и control-символов (`sanitizeCommitMessage`).
- Рецепт `commit` в системном промпте (RU/EN): только сырое commit-сообщение, типы feat/fix/docs/…, subject <= 72 символов в повелительном наклонении; `validateAnalysis` для `commit` не проверяет OUTPUT SCHEMA.
- 153 теста; версия 0.7.0.

## 0.6.0

- `oc-pilot install-hook`: нативные git-хуки pre-commit (`scan --staged`) и опциональный pre-push (`review --fail-on critical --fail-on-secrets`) на чистом POSIX sh, без husky. `--uninstall`, `--force` (чужой хук сохраняется как `.oc-pilot.bak`), `--pre-push`, разовый пропуск через `OC_PILOT_SKIP=1`; учитывает `core.hooksPath` и worktrees.
- Снимок рабочего дерева перед `fix --apply`: бинарный патч tracked-изменений против HEAD плюс копии untracked-файлов в `.git/oc-pilot/snapshots/<id>/`, ничего не коммитится. Новая команда `oc-pilot restore [id]` (`--list`) откатывает изменения; `fix --no-snapshot` отключает.
- Игнорирование ложных срабатываний сканера секретов: файл `.oc-pilot/ignore` (glob-шаблоны путей, `#`-комментарии) и инлайн-маркер `// oc-pilot:ignore-secret` / `# oc-pilot:ignore-secret` для конкретной строки. Действует во всех точках сканирования: diff, patch в `fix`, полные файлы, правила, docgen.
- Shannon-энтропия: высокоэнтропийные присваивания (длина >= 20, энтропия >= 4 бита) помечаются как critical `High-entropy secret`; само значение маскируется и не попадает в логи, JSON и SARIF.
- `--format sarif` для `scan` и `review`: SARIF 2.1.0 для GitHub Code Scanning, правила `oc-pilot/secret`, `oc-pilot/critical`, `oc-pilot/warning`; `-o results.sarif` пишет файл.
- 135 тестов; версия 0.6.0.

## 0.5.2

- Patch release after the npm registry left `0.5.1` reserved but not published. No runtime code changes.
- Published from the same commit/tag content with a fresh version so npm can publish normally.
- 112 tests; версия 0.5.2.

## 0.5.1

- `setup` теперь поддерживает **ZCode** (Z.ai): project `.zcode/config.json` и global `~/.zcode/cli/config.json`, ключ `mcp.servers`.
- Добавлен универсальный клиент `agents`: project `.agents/mcp.json` и global `~/.agents/mcp.json`, ключ `mcpServers`. Этот формат читает ZCode как fallback и другие MCP-клиенты.
- `doctor` распознаёт ZCode и `.agents` конфиги.
- README EN/RU и `docs/integrations.md` обновлены: Claude Code, DeepSeek Harness, ZCode, `.agents`, generic MCP.
- 112 тестов; версия 0.5.1.

## 0.5.0

- Добавлен движок `openai`: любой OpenAI-совместимый `/chat/completions` (OpenAI, DeepSeek, Groq, OpenRouter, Ollama). OpenCode больше не обязателен.
- Новые флаги `--engine`, `--base-url`, `--api-key-env`; конфиг `engine`, `baseUrl`, `apiKeyEnv`; env `OC_PILOT_ENGINE`, `OC_PILOT_BASE_URL`, `OC_PILOT_API_KEY_ENV`. Ключ читается из `OC_PILOT_API_KEY`/`OPENAI_API_KEY` и не попадает в ошибки.
- Для движка `openai` автоматически включается `FULL_FILE_CONTEXT`, а инструменты репозитория отключаются.
- Добавлена команда `oc-pilot doctor`: проверяет Node, движок, ключ, git, тестовую команду, MCP-конфиги и правила; `--json`, exit 1 при ошибках, `--strict` для предупреждений.
- `oc-pilot setup` без `--client` сам находит установленные Claude Code, Codex, Cursor, Gemini CLI, OpenCode, VS Code и Windsurf.
- Добавлен composite GitHub Action `action.yml` для PR-гейта в три строки.
- README EN/RU и `docs/integrations.md` обновлены: движки, doctor, авто-настройка, Action.
- 111 тестов; версия 0.5.0.

## 0.4.3

- Fixed remote MCP config shapes: Gemini uses `httpUrl`, Windsurf uses `serverUrl`.
- `setup --http --token` for Gemini now stops with an explanation instead of writing a header that Gemini does not expand.
- 103 теста; версия 0.4.3.

## 0.4.2

- `fix` scans only added lines in the proposed patch. A patch that removes a leaked secret is no longer rejected as if it added one.
- `setup` no longer writes the unsupported `enabled` field into OpenCode MCP config; servers are enabled by default in OpenCode V2.
- `setup --http --token` now writes an `OC_PILOT_MCP_TOKEN` reference instead of the secret itself.
- User-journey verification: GitHub install, `scan`, real `review`, `test-fix`, `fix --apply` with tests, MCP stdio, Claude/Codex/OpenCode setup.
- 101 тест; версия 0.4.2.

## 0.4.1

- MCP-сервер теперь **read-only по умолчанию** и для stdio, и для HTTP: `fix` с `apply:true` и `test_fix`, запускающий новую команду, требуют явного `--allow-write`.
- `oc-pilot setup --allow-write` добавляет этот флаг в конфиг клиента; без него агент получает только анализ и предложение патча.
- Уточнены SECURITY.md, README и `docs/integrations.md`: безопасные значения по умолчанию, доверенный локальный клиент, TLS и токен для HTTP.
- 100 тестов; версия 0.4.1.

## 0.4.0

- Добавлена команда `oc-pilot setup` для Claude Code, Codex, Cursor, Gemini CLI и OpenCode: `--local/--global`, `--print`, `--json`, `--http/--token`, сохранение чужих серверов и настроек.
- `oc-pilot-mcp` получил Streamable HTTP транспорт (`--http`, `--host`, `--port`, `--path`, `--token`, `/health`, `Mcp-Session-Id`) для контейнеров и удалённых агентов.
- Добавлена команда `fix`: модель предлагает unified diff, патч проверяется через `git apply --check`, применяется с `--apply`, тесты запускаются автоматически, при падении патч откатывается; `--keep-on-test-failure`, `--no-tests`, `--rounds`.
- MCP-инструмент `fix` с `apply`, `command`, `no_tests`, `rounds`.
- `--github` печатает inline-аннотации GitHub Actions (`::error` / `::warning`) для `review` и `fix`.
- Добавлены `Dockerfile`, `docker-compose.yml`, `.dockerignore`; образ включает OpenCode и запускает HTTP MCP на порту 8787.
- Добавлен Agent Skill `skills/oc-pilot/SKILL.md` и `server.json` для MCP Registry.
- Добавлены `oc-pilot mcp`, read-only HTTP по умолчанию, `--allow-write`, проверка токена и ограничение путей; CI/CodeQL/release workflows, `SECURITY.md`, поддержка DeepSeek Harness.
- `dist` коммитится в репозиторий, поэтому установка из GitHub-тега не требует devDependencies: `npm install -g https://github.com/MyNameIsNikki/oc-pilot/archive/refs/tags/v0.4.0.tar.gz`. Docker runtime использует `--ignore-scripts`.
- Обновлены README, `README.ru.md`, `docs/integrations.md`; 99 тестов.

## 0.3.0

- Английский системный промпт стал языком по умолчанию для глобальной аудитории; добавлены `--lang en|ru`, `OC_PILOT_LANG` и `lang` в конфиге. Русский промпт сохранён.
- Добавлен MCP-сервер `oc-pilot-mcp` (stdio, JSON-RPC 2.0) с инструментами `review`, `test_fix`, `docgen`, `custom`, `scan` для Claude Code, Codex, Cursor, Gemini CLI и OpenCode.
- Добавлена интеграционная документация `docs/integrations.md` и разделы MCP в README.
- README переведён на английский как основной; русская версия — `README.ru.md`.
- Промпты разделены на `prompts/oc-pilot.en.md` и `prompts/oc-pilot.ru.md`; `.opencode/agents/oc-pilot.md` использует английский промпт.
- `--no-secret-scan` теперь также отключает сканирование `PROJECT_RULES` и `FULL_FILE_CONTEXT`.
- Добавлены тесты MCP и двуязычных промптов; версия 0.3.0.

## 0.2.0

- Встроенный агент `oc-pilot` теперь работает с read-only контекстом репозитория: `read`, `glob`, `grep`; изменение файлов, shell, web и внешние директории запрещены.
- Добавлен `--no-repo-context` для изолированного diff-only режима. В нём изменённые файлы передаются как `FULL_FILE_CONTEXT` с redaction.
- Добавлены структурированные `findings` в JSON и флаг `--fail-on critical|warning|style` для CI.
- Добавлены правила проекта `.oc-pilot/rules.md` (автопоиск вверх по дереву, `--rules`, `rules` в конфиге).
- Расширен сканер секретов: Hugging Face, Groq, Discord, SendGrid, DigitalOcean, PyPI, Azure Storage, `.env`-присваивания.
- Новые настройки: `repoContext`, `failOn`, `rules` и переменные `OC_PILOT_REPO_CONTEXT`, `OC_PILOT_FAIL_ON`, `OC_PILOT_RULES`.
- Обновлены README, промпт и конфигурация агента.

## 0.1.0

- Первый релиз: `review`, `test-fix`, `docgen`, `custom`, `scan`, `init`.
