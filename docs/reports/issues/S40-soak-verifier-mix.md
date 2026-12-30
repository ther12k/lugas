---
type: Report
title: S40 soak verifier workload-mix binding
status: current
tags:
- report
- operations
- evidence
---

# S40 — soak qualification verifier workload-mix binding

Baseline: `main` at `de6e6529` (PR #588 merged; only open PR #438
parked design-only, untouched). Baseline600/RC3600 remain NOT
qualified: they still need a reserved quiet window on the intended
host (host/owner blocker, not faked here). The S36 Smoke qualification
at `1710e380` does not carry to this SHA. Publish/tag/dist-tag HOLD.

## Why this slice

The quiet-host run itself is host-blocked (ambient Chrome/ZCode
activity, S36), so the weakest closable gap is in the verifier that
will judge that run. Auditing
`scripts/verify-soak-qualification.ts` against the harness
(`scripts/soak-baseline.ts`) found three fail-open seams:

1. **Workload mix was a chosen proportion.** The verifier checked
   that totals agree (samples = attempted = expected = sum of
   statuses = sum of per-path attempts) and that every path was
   exercised at least once, but not the mix itself. The harness
   dispatches a fixed ten-request cycle (20% `/health`, 20% `/ready`,
   40% `/json`, 10% `/missing`, 10% `POST /echo`), so per-path counts
   are a deterministic function of the attempted total. A record
   could keep every total consistent while skewing work away from
   the POST `/echo` and `/json` paths (e.g. `/echo` = 1 of 1000)
   and still qualify — a workload the tier never ran.
2. **Timestamps were `Date.parse`-lenient.** Offset-less or locale
   timestamps were accepted; their meaning depends on the auditing
   host's timezone, so chronology checks (reservation before run,
   go/no-go freshness, prerequisite completion) could pass or fail
   depending on where the audit runs.
3. **Go/no-go could name zero processes.** `goNoGo.processes: []`
   passed, although the protocol requires recording the processes
   already running as the baseline condition.

## Change

- `scripts/verify-soak-qualification.ts`: per-path attempt counts
  must equal the deterministic dispatch-cycle counts for the
  attempted total (`workload-mix-inconsistent`); every record
  timestamp must be ISO-8601 with an explicit offset (`Z` or
  `+hh:mm`); `goNoGo.processes` must be non-empty. No threshold,
  tier duration, concurrency, or load cutoff changes, and no new
  numeric bound is invented — the mix check is exact arithmetic
  from the harness cycle. The real S36 Smoke record's counts match
  the formula exactly (3,803,236 attempted), so tightening breaks
  no existing evidence.
- `tests/unit/soak-qualification.test.ts`: skewed-mix rejection with
  totals/statuses/receipt kept consistent, exact cycle-remainder
  acceptance at 1001 attempted, offset-less and locale timestamp
  rejection, empty go/no-go process rejection, and an explicit
  `+07:00` offset acceptance at the same instant.
- `docs/operational-baseline.md`: evidence-record paragraph names
  the deterministic mix, the ISO-8601-with-offset requirement, and
  the non-empty go/no-go process list.
- `CHANGELOG.md`: Unreleased/Fixed entry.

## Verification

- Exact-head CI is the authority for typecheck/docs/full suite
  (API-authored, zero local checkout of the measured tree).
- Visual: NOT REVIEWED (no UI; docs text only).

## Known limitations / deferred

- Baseline600 and RC3600 still require a genuinely quiet window on
  the intended host with a fresh reservation and go/no-go; this
  slice only makes the eventual record harder to fake.
- Attributing recorded activity as competing or ambient remains the
  reviewer's judgement (`disturbances`/`unexplainedActivity`); the
  verifier still defines no load-average cutoff.
