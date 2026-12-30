---
type: Report
title: S29 soak verifier protocol completeness
status: current
tags:
- report
- operations
- evidence
---

# S29 — soak qualification verifier protocol completeness

Baseline: `main` at `6b1a8014` (PR #554 merged, CI green; only open PR
#438 parked design-only, untouched). Baseline600/RC3600 remain NOT
qualified: they still need a reserved quiet window on the intended host
(host/owner blocker, not faked here). #519 remains 0/3, #451 unsigned,
publish/tag/dist-tag HOLD.

## Why this slice

The S27 quiet-host protocol (this guide) requires, before Baseline and
again before RC: a reservation recorded before starting, a go/no-go
"immediately before" the tier with competing lanes **and scheduled jobs**
paused, gated on the previous tier's recorded verdict. The S28 verifier
(`scripts/verify-soak-qualification.ts`) machine-checked most of the
protocol but not that order: it accepted a record with no
scheduled-jobs pause, a reservation first recorded after the run, and a
go/no-go ambient snapshot from any earlier time (including while the
previous tier was still running). A future evidence PR could therefore
qualify on a stale baseline condition. No qualification record exists
in the repo yet, so tightening the record shape now breaks nothing.

## Change

- `scripts/verify-soak-qualification.ts`: Baseline/RC records must carry
  `reservation.recordedAt` at or before the run start
  (`reservation-not-recorded-before-run`), `goNoGo.scheduledJobsPaused:
  true` (`scheduled-jobs-not-paused`), and a go/no-go recorded after the
  reservation and after the previous tier's latest recorded finish, no
  more than 30 minutes before the tier start (`go-no-go-stale`). The
  previous-tier finish computation is factored into `embeddedActualEnd`
  and shared with the existing prerequisite chronology check; no
  threshold, tier duration, or load cutoff changes.
- `tests/unit/soak-qualification.test.ts`: fixtures carry the new fields;
  one protocol-order test covers unpaused/missing scheduled jobs, stale
  and boundary-fresh (exactly 30 minutes, after an early Smoke) go/no-go,
  backfilled/unrecorded reservation, go/no-go during the previous tier,
  and reservation recorded after the go/no-go.
- `docs/operational-baseline.md`: evidence-record paragraph names the
  recorded reservation, fresh go/no-go order, and both pauses.

## Verification

- Standalone (Bun 1.4.4, API-authored, zero local checkout):
  `bun test tests/unit/soak-qualification.test.ts` — 13 pass / 0 fail.
- Exact-head CI is the authority for typecheck/docs/full suite.
- Visual: NOT REVIEWED (no UI; docs text only).

## Known limitations / deferred

- The 30-minute go/no-go allowance is a verifier policy reading of
  "immediately before", documented in code; it is not a load cutoff and
  does not relax any measurement threshold.
- Attributing recorded process activity as competing vs ambient remains
  the reviewer's judgement (`disturbances`/`unexplainedActivity`), as
  before. The next Baseline/RC attempt still needs the reserved quiet
  window on the intended host; this slice only makes its record
  auditable in protocol order.
