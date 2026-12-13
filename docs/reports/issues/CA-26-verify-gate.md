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
    `consumers`); CI (`.github/workflows/ci.yml`) runs `bun run verify`,
    so the consumer gate is fail-closed in CI with no workflow edit.
  - No test is skipped or dropped; the split only changes which
    invocation owns the suites and their timeout budget.
- **Pins:** `tests/unit/verify-consumer-gate.test.ts` (8 tests) pins file
  existence, timeout ≥ 30s, exclusion from the main run, both-gates wiring
  in `verify.ts`, no `bunx` invocation, package.json scripts, and CI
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
