---
type: Report
title: S42 soak verifier duration overrun bound
status: current
tags:
- report
- operations
- evidence
---

# S42 — soak qualification verifier duration overrun bound

Baseline: `main` at `d32782dc` (PR #590 / S41 merged; only open PR
#438 parked design-only, untouched). Baseline600/RC3600 remain NOT
qualified: they still need a reserved quiet window on the intended
host. Publish/tag/dist-tag HOLD.

## Why this slice

The verifier bounded the measured load window only from below
(`actual-duration-short`). `durationMs` had no upper bound, and
throughput is recomputed from `durationMs`, so a record could spread
the same attempted total over an arbitrarily long window and still
qualify: a Smoke record (60 s tier) with `durationMs` of 600,005 ms —
or 6,000,005 ms — and consistently recomputed throughput passed both
verdicts. That is not the tier workload sustained for the tier
duration; it dilutes the load the tier exists to prove.

Workers dispatch only while `performance.now() < deadline`, and each
request is aborted at the 2 s request timeout
(`REQUEST_TIMEOUT_MS` in `scripts/soak-baseline.ts`); shutdown is
recorded and bounded separately. The timeout is not a hard
wall-clock bound — OS/JS scheduling can delay settlement or the
`durationMs` measurement past it — so the bound below is an explicit
fail-closed qualification policy, not a claimed harness invariant:
a scheduling-delayed genuine run past the bound fails closed by
design, because its window is not clean tier evidence.

## Change

- `scripts/verify-soak-qualification.ts`: new failure code
  `actual-duration-overrun` when `durationMs` exceeds the tier
  duration plus the exported `MAX_LOAD_OVERRUN_MS` policy bound
  (2,000 ms, the harness request timeout).
- `scripts/soak-baseline.ts`: `evaluateThresholds` applies the same
  imported bound, so the harness's own reported verdict classifies
  overrun (including scheduling-delayed settlement) exactly as the
  verifier does and never reports pass for a diluted window. No tier
  duration, concurrency, p99 budget, RSS bound, drain bound, or
  load-average cutoff changes.
- `tests/unit/soak-qualification.test.ts`: boundary window ending
  exactly at tier + 2,000 ms accepted, tier + 2,001 ms rejected, and
  a ten-window diluted Smoke record rejected, each with receipt and
  throughput recomputed consistently.
  `tests/unit/soak-baseline.test.ts`: harness thresholds accept the
  same boundary and report `actual-duration-overrun` past it.
- `docs/operational-baseline.md`: evidence-record paragraph states
  the upper bound and its harness derivation.
- `CHANGELOG.md`: Unreleased/Fixed entry.

## Verification

- Exact-head CI is the authority for typecheck/docs/full suite
  (API-authored, zero local checkout of the measured tree).
- Visual: NOT REVIEWED (no UI; docs text only).

## Known limitations / deferred

- Baseline600 and RC3600 still require a genuinely quiet window on
  the intended host with a fresh reservation and go/no-go; this
  slice only makes the eventual record harder to fake.
- A record whose last in-flight request settles after the deadline
  is accepted up to the policy bound; past it — including a genuine
  run delayed only by scheduling — it fails closed and must be rerun
  in the quiet window. That is the stated policy, not an invariant
  claim.
