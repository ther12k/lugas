---
type: Issue Evidence Report
title: CA-26 — Verify gate portability and consumer test split
issue: CA-26
status: complete
date: 2026-12-13
base-commit: 9e8a61e
branch: fix/verify-bunx-and-consumer-gate
---

# CA-26 — Verify gate portability and consumer test split

## Baseline

At `9e8a61e` (fork `zulcoding/lugas` main), `bun run verify` had two
portability defects, both observed 2026-12-13:

1. The typecheck step spawned `bunx tsc --noEmit`. Some Bun installs ship
   only the `bun` binary (no `bunx` on PATH), so the gate failed before
   checking anything; a local `~/.local/bin/bunx` shim was needed.
   `scripts/benchmark-client-types.ts` had the same assumption.
2. Eleven subprocess-heavy consumer tests (M7-005 checkJs ×2, client-export
   npm pack ×1, README tarball compile ×2, M6R1-006 beta consumers ×6)
   spawn `npm pack` / `tsc` / `node` and exceeded Bun's default 5000ms
   per-test timeout under CPU contention (load ~23 on 4 cores): 1029 pass /
   23 skip / 11 fail, all 11 being 5000ms timeouts. That false-negative
   noise can hide real regressions on core PRs.

## Outcome

- **No `bunx` invocation in the gate.** `scripts/verify.ts` typechecks via
  `bun x tsc --noEmit`; `scripts/benchmark-client-types.ts` uses
  `bun x tsc`. Remaining `bunx` strings in `scripts/` are user-facing
  template text for external consumers (`bunx lugas inspect` in the
  generated llms surface, `bunx lugas --version` in the release packet
  owner checklist) — instructions for end users on standard Bun installs,
  not executed by any gate, intentionally unchanged.
- **Consumer suites split into a dedicated gate.** Single source of truth
  `scripts/consumer-gate.ts` lists the four consumer files
  (`tests/browser/type-independence.test.ts`,
  `tests/package/client-export/client-export.test.ts`,
  `tests/package/consumer-types/consumer-types.test.ts`,
  `tests/release/package-consumers/consumers.test.ts` — 15 tests total,
  including the 11 that timed out) and `CONSUMER_TIMEOUT_MS = 60_000`.
  - `bun run test` (`scripts/run-tests.ts`) runs everything else via
    `--path-ignore-patterns`, keeping the inner loop fast.
  - `bun run verify:consumers` (`scripts/verify-consumers.ts`) runs only
    the consumer suites with `--timeout 60000` and fails closed if a
    listed suite file is missing.
  - `bun run verify` runs BOTH gates as named checks (`test`,
    `consumers`); the `consumers` check routes through
    `bun run verify:consumers` so the missing-suite `existsSync` guard
    applies there too. CI (`.github/workflows/ci.yml`) runs
    `bun run verify`, so the consumer gate is fail-closed in CI with no
    workflow edit.
  - No test is skipped or dropped; the split only changes which
    invocation owns the suites and their timeout budget.
- **Pins:** `tests/unit/verify-consumer-gate.test.ts` (12 tests) pins file
  existence, timeout ≥ 30s, full-path exclusion from the main run,
  both-gates wiring in `verify.ts` (consumers routed through
  `verify:consumers`), the `existsSync` fail-closed guard, zero `bunx`
  across all package.json scripts, package.json script routing, and CI
  running the full verify gate.

## Files changed

Owned: `scripts/consumer-gate.ts` (new), `scripts/verify-consumers.ts`
(new), `scripts/run-tests.ts` (new), `scripts/verify.ts`,
`scripts/benchmark-client-types.ts`,
`tests/unit/verify-consumer-gate.test.ts` (new), this evidence doc.
Adjacent/protected: `package.json` (protected shared file — this issue is
the owning issue; only `test` routing changed and `verify:consumers`
added). No `src/` runtime/API edits. No workflow edits.

## Assumptions

- Bare `bun test` (not via `bun run test`) still collects the consumer
  suites with the 5000ms default; the supported inner-loop entry is
  `bun run test`, and the full gate is `bun run verify`.
- 60s per-test timeout is generous headroom (slowest observed consumer
  test 3.8s at load ~5.5) without masking a hung subprocess indefinitely.

## Acceptance mapping

1. Zero executed `bunx` in `scripts/`/`package.json`; typecheck verified
   with `bunx` absent from PATH — PASS (below).
2. 11 timed-out consumer tests in `verify:consumers` with 60s timeout,
   invoked fail-closed by `bun run verify` and CI, no silent skip/drop —
   PASS (15/15 consumer tests, pins).
3. Evidence doc per AGENTS.md — this file.
4. Targeted verification with load reported as-is — below. Full
   quiet-host `bun run verify` still owed; fork CI is the clean runner.

## Exact commands and results (2026-12-13, VM load ~5.5–13 on 4 cores — not quiet host)

- `bun test verify-consumer-gate` → 8 pass / 0 fail.
- `PATH=/opt/hatch-image/bin:/usr/local/bin:/usr/bin:/bin bun x tsc --noEmit`
  → exit 0, with `which bunx` confirming bunx absent from that PATH.
- `bun run verify:consumers` → 15 pass / 0 fail across 4 files in 28.6s
  (slowest test 3.79s), load average 5.53 at start.
- `bun run test tests/package/` → 12 pass / 0 fail across 4 files
  (client-export and consumer-types correctly excluded).
- `bun run scripts/verify.ts --help` → lists build/typecheck/test/consumers.
- `git diff --check` → clean.

## Review round (Gemini pre-push, CHANGES REQUESTED 78/100, 2026-12-13)

Two gate-integrity findings, both fixed before push:

1. **[HIGH] Basename-only ignore glob.** `mainTestCommand()` used
   `--path-ignore-patterns **/<basename>`; a future suite sharing a
   generic basename (e.g. another `consumers.test.ts`) would have been
   silently dropped from every gate. Now anchored to the full
   repo-relative path (`**/${file}`), pinned by exact-pattern assertion.
   Verified empirically: `bun run test tests/package/` still excludes
   client-export and consumer-types (12 pass / 4 files), and a temporary
   same-basename probe at `tests/unit/consumers.test.ts` ran and passed
   under `bun run test` (probe removed after).
2. **[HIGH] `verify.ts` bypassed the fail-closed guard.** The `consumers`
   check invoked `consumerTestCommand()` directly; since `bun test` ORs
   positional filters, a missing/renamed suite would still exit 0. It now
   routes through `["bun", "run", "verify:consumers"]`, so the
   `existsSync` guard applies in `bun run verify` and CI.

Also addressed: pin for zero `bunx` across all package.json scripts, pin
for the `existsSync`/`process.exit(1)` guard, `verify.ts` help
interpolates `${CONSUMER_TIMEOUT_MS}`, `scripts/run-tests.ts` spawns with
`cwd: root`. Pin suite grew 8 → 12 tests.

Review-round verification (VM load ~8.2–10.5 on 4 cores — not quiet host):

- `bun run test tests/package/` → 12 pass / 0 fail across 4 files in
  60.9s (client-export and consumer-types excluded by full-path glob).
- Same-basename probe `bun run test tests/unit/consumers.test.ts` →
  1 pass / 0 fail (not dropped), probe file removed.
- `bun test tests/unit/verify-consumer-gate.test.ts` → 12 pass / 0 fail.
- `bun run scripts/verify.ts --help` → consumers line shows
  `bun run verify:consumers (consumer suites, --timeout 60000)`.
- `bun run verify:consumers` → 15 pass / 0 fail across 4 files in 25.4s,
  load 10.41 at start.
- `git diff --check` → clean.

## Security considerations

None. No runtime, API, dependency, or workflow changes; the consumer gate
fails closed on a missing suite file so a rename cannot shrink coverage.

## Known limitations

- `tests/release/package-consumers/installed-consumers.test.ts` and
  `tests/package/dual-distribution/` are also subprocess-heavy but did not
  time out in the observed run and are out of this issue's scope; if they
  flake under load they should join `CONSUMER_TEST_FILES` (one-line change
  plus pin update).
- Quiet-host full `bun run verify` (load < 2.0) not yet run; fork CI run
  after push is the clean-runner confirmation.

## Deferred work

CA-22 salvage PR (serve/lifecycle/route guards) is the next PR after this
gate fix lands, per the Neon High execution order.

## Dependency / merge notes

Independent of other branches; based on `origin/main` `9e8a61e`.
`package.json` is a protected shared file — flagged for reviewer.
Merge-commit only, after CI green and review.

## Working-tree state

Clean after local commits on `fix/verify-bunx-and-consumer-gate`;
not pushed at evidence time.
