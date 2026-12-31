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

The harness itself bounds the genuine window: workers dispatch only
while `performance.now() < deadline`, and every dispatched request
settles or aborts within the 2 s request timeout
(`REQUEST_TIMEOUT_MS` in `scripts/soak-baseline.ts`). Shutdown is
recorded and bounded separately. A load window ending more than the
request timeout after the tier deadline therefore cannot be genuine
harness evidence.

## Change

- `scripts/verify-soak-qualification.ts`: new failure code
  `actual-duration-overrun` when `durationMs` exceeds the tier
  duration plus `MAX_LOAD_OVERRUN_MS` (2,000 ms, the harness request
  timeout). No threshold, tier duration, concurrency, p99 budget, RSS
  bound, drain bound, or load-average cutoff changes.
- `tests/unit/soak-qualification.test.ts`: boundary window ending
  exactly at tier + 2,000 ms accepted, tier + 2,001 ms rejected, and
  a ten-window diluted Smoke record rejected, each with receipt and
  throughput recomputed consistently.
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
- A passing record whose last in-flight request settles after the
  deadline is still accepted up to the request-timeout bound, exactly
  as the harness can genuinely produce.
