---
type: Report
title: S41 soak verifier strict calendar timestamps
status: current
tags:
- report
- operations
- evidence
---

# S41 — soak qualification verifier strict calendar timestamps

Baseline: `main` at `0374a5be` (PR #589 / S40 merged; only open PR
#438 parked design-only, untouched). Baseline600/RC3600 remain NOT
qualified: they still need a reserved quiet window on the intended
host. Publish/tag/dist-tag HOLD.

## Why this slice

S40 required ISO-8601 timestamps with an explicit offset, but the
shape check still delegated validity to `Date.parse`, which silently
normalizes impossible calendar fields: `2026-02-30T00:00:00Z` parses
as 2026-03-02. A record could therefore claim an instant that never
occurred and pass every chronology check (reservation before run,
go/no-go freshness, prerequisite completion) at the normalized
instant. Dot flagged this as the non-blocking P3 on PR #589
(final 98/100); this slice closes it.

## Change

- `scripts/verify-soak-qualification.ts`: `parseTime` captures each
  field and range-checks it engine-independently before `Date.parse`
  converts the validated string — month 1–12, day within the real
  month length (proleptic Gregorian leap years, incl. the
  divisible-by-100/400 rules), hour 0–23, minute/second 0–59, offset
  hour 0–23 and offset minute 0–59. Impossible timestamps fail
  closed through the existing failure codes (e.g.
  `started-at-missing`, `go-no-go-not-before-run`); no new failure
  code, threshold, tier duration, concurrency, or load cutoff
  changes. Valid timestamps, including explicit `+hh:mm` offsets and
  fractional seconds, behave exactly as in S40.
- `tests/unit/soak-qualification.test.ts`: thirteen impossible
  timestamps rejected (Feb 30, Feb 29 in non-leap and century years,
  Apr 31, month 00/13, day 00/32, hour 24, minute 60, second 60,
  offset +24:00 and +07:60), an impossible go/no-go timestamp
  rejected, and five real boundary instants accepted (leap-year and
  year-2000 Feb 29, Feb 28 23:59:59.999, Apr 30, Dec 31 with
  `+07:00`).
- `docs/operational-baseline.md`: evidence-record paragraph states
  calendar fields must exist.
- `CHANGELOG.md`: Unreleased/Fixed entry.

## Verification

- Exact-head CI is the authority for typecheck/docs/full suite
  (API-authored, zero local checkout of the measured tree).
- Visual: NOT REVIEWED (no UI; docs text only).

## Known limitations / deferred

- Baseline600 and RC3600 still require a genuinely quiet window on
  the intended host with a fresh reservation and go/no-go; this
  slice only makes the eventual record harder to fake.
- Second 60 (leap second) is rejected: the harness emits
  `Date.toISOString()`, which never produces it, so it cannot be
  genuine record evidence.
