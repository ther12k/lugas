---
type: Report
title: S44 soak verifier latency histogram shape
status: current
tags:
- report
- operations
- evidence
---

# S44 — soak qualification verifier latency histogram shape

Baseline: `main` at `fde54d63` (PR #593 / S43 merged; only open PR
#438 parked design-only, untouched). Baseline600/RC3600 remain NOT
qualified: they still need a reserved quiet window on the intended
host. Publish/tag/dist-tag HOLD.

## Why this slice

The verifier recomputed counters, mix, duration, throughput, RSS
bounds and drain, but ignored the harness-emitted measurement shape
around them: `latency.method`, `latency.bucketWidthMs`,
`latency.overflowAtMs`, `latency.overflowSamples`, `rss.intervalMs`,
`shutdown.deadlineMs` and `uptimeSeconds` were never read. A record
could claim `overflowSamples: 500` of 1,000 samples (half the run at
or above the 1,000 ms overflow bucket) beside `maxMs: 1` and
`p99Ms: 0.5`, or keep a small p99 while its own overflow count puts
the p99 nearest rank in overflow, and still qualify. The test
fixture itself omitted these fields, so the accepted shape had
already drifted from what `scripts/soak-baseline.ts` emits.

Every bound added here is a harness invariant, not a new threshold:
the histogram constants are fixed in the harness, a sample lands in
overflow exactly at 1,000 ms and up, `percentile()` returns the
exact max for an overflow rank and a 0.25 ms bucket upper bound
(capped by the exact max) otherwise, RSS is sampled every second,
the drain deadline is 10 s, and process uptime at evidence time
covers the load window the process measured.

## Change

- `scripts/verify-soak-qualification.ts`: new failure codes
  `latency-shape-inconsistent` (method/bucket/overflow constants,
  overflow count a safe integer within the attempted total,
  overflow-present exactly when `maxMs >= 1000`, percentile shape
  and overflow-rank reporting) and `harness-shape-inconsistent`
  (`rss.intervalMs` 1,000, `shutdown.deadlineMs` 10,000,
  `uptimeSeconds` covering the actual `durationMs` plus the
  recorded shutdown duration; Dot R1 94/100 caught the first cut
  binding uptime to configured tier seconds only, which a valid
  62 s Smoke boundary window with 61 s uptime exposed). No tier duration,
  concurrency, p99 budget, RSS bound, drain bound, or load-average
  cutoff changes.
- `tests/unit/soak-qualification.test.ts`: fixture now carries the
  genuine harness fields; new tests reject phantom overflow, a
  hidden overflow tail behind a small p99, tampered
  method/bucket/overflow constants, a non-bucket percentile, and
  tampered RSS interval / drain deadline / uptime, each with the
  receipt recomputed consistently; the boundary shape (one sample
  exactly at 1,000 ms, p99 rank still in regular buckets) still
  qualifies.
- `docs/operational-baseline.md`: evidence-record paragraph states
  the shape binding.
- `CHANGELOG.md`: Unreleased/Fixed entry.

## Verification

- Exact-head CI is the authority for typecheck/docs/full suite
  (API-authored, zero local checkout of the measured tree).
- Visual: NOT REVIEWED (no UI; docs text only).

## Known limitations / deferred

- Baseline600 and RC3600 still require a genuinely quiet window on
  the intended host with a fresh reservation and go/no-go; this
  slice only makes the eventual record harder to fake.
- Records produced before this slice that omit the shape fields
  (none are archived as qualified tier evidence) now fail closed
  instead of qualifying on partial shape.
