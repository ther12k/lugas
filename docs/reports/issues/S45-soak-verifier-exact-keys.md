---
type: Report
title: S45 soak verifier exact harness key shape
status: current
tags:
- report
- operations
- evidence
---

# S45 — soak qualification verifier exact harness key shape

Baseline: `main` at `73ccf5b1` (PR #594 / S44 merged; only open PR
#438 parked design-only, untouched). Baseline600/RC3600 remain NOT
qualified: they still need a reserved quiet window on the intended
host. Publish/tag/dist-tag HOLD.

## Why this slice

The verifier already required exact key sets for `requests.statuses`
and `requests.attemptsByPath`, but every other harness-emitted object
accepted extra keys. Reproduced before the fix: a Smoke record whose
soak object carried eight keys `scripts/soak-baseline.ts` never emits
(`qualified: true` at top level, `thresholds.waivedBy: "operator"`,
`latency.p999Ms`, `requests.retries`, notes on runtime/RSS, `forced`
on the shutdown outcome, an extra config key) — with the run-receipt
stdout and SHA-256 recomputed consistently over the mutated object —
still verified `qualified: true`. The embedded soak claims to be
unmodified harness stdout (`schemaVersion: 1`); a key the harness
never wrote is not harness evidence, however consistent the known
fields are, and silently accepting shape drift is how a future
harness field (or a smuggled waiver) goes unaudited.

This binds schema shape only, not a new threshold: the key sets are
exactly what the harness emits today, verified against
`scripts/soak-baseline.ts` (top level, runtime, config, requests,
latency, rss, shutdown, thresholds) and the `ShutdownOutcome` type in
`src/internal/lifecycle.ts`. The one genuine non-object,
`shutdown.outcome: null` when shutdown threw, stays a drain failure
rather than shape drift.

## Change

- `scripts/verify-soak-qualification.ts`: new failure code
  `soak-shape-inconsistent` when the soak object or any nested
  runtime/config/requests/latency/rss/shutdown/outcome/thresholds
  object carries extra or missing keys. No tier duration,
  concurrency, p99 budget, RSS bound, drain bound, or load-average
  cutoff changes. The operator-authored record envelope around the
  soak object is deliberately not exact-keyed: notes there are not
  claimed harness stdout.
- `tests/unit/soak-qualification.test.ts`: extra key at each of the
  nine levels and a missing nested key each fail closed with the
  receipt recomputed; the genuine shape still qualifies and a null
  shutdown outcome remains `shutdown-drain` only.
- `docs/operational-baseline.md`: evidence-record paragraph states
  the exact-key binding.
- `CHANGELOG.md`: Unreleased/Fixed entry.

## Verification

- Reproduction before the fix: mutated record qualified; after the
  fix the same mutations fail `soak-shape-inconsistent`.
- Exact-head CI is the authority for typecheck/docs/full suite
  (API-authored, zero local checkout of the measured tree).
- Visual: NOT REVIEWED (no UI; docs text only).

## Known limitations / deferred

- Baseline600 and RC3600 still require a genuinely quiet window on
  the intended host with a fresh reservation and go/no-go; this
  slice only makes the eventual record harder to fake.
- Next weakest candidates, not touched: attempted/throughput
  density floor (a policy threshold, needs care), `bunVersion`
  format binding, exact-key shape for the operator-authored record
  envelope objects.
