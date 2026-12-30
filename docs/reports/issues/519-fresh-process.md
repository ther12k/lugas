# #519 Fresh-process-per-scenario canonical anchor + main — 2026-12-30

Baseline: main `57dc2251` (#564 merged); measured main build `cc1274aa`
(this branch, protocol-v4 runner). Host: Oracle `ther12k`, linux/arm64
Neoverse-N1, 2 vCPU, Bun 1.4.0. Publish/tag/dist-tag HOLD. Thresholds
unchanged; no baseline edit in this slice.

## Question

Option 1 from `519-ab-anchor-static.md`: canonical v3 sessions measured
seven scenarios interleaved in one process and plain-static medians stuck
at ~24.2–24.5k (< 27,000 zero-alert target), while static-only A/B in a
warm process measured anchor/main ~27.5k. Hypothesis: process state
(RSS 37 -> 84 MiB across session-3, JIT/GC history) depresses canonical
samples. Test: fresh child process per scenario/framework/run sample,
canonical order/config/thresholds unchanged, anchor `44de4d1b` + main
back-to-back on Oracle.

## Change: protocol v4 / schemaVersion 3

- `scripts/bench-repeatability.ts`: parent orchestrates the canonical
  interleaved order; each sample runs in a fresh child process
  (`LUGAS_BENCH_CHILD` spec, `SAMPLE_JSON=` line, fail-closed
  `parseChildSample`: run/rps-total/percentile/error shape re-validated in
  the parent; child non-zero exit or malformed sample aborts the session).
- 1,000 ms unmeasured warmup inside each child (same unit/concurrency,
  exact contract asserted), then the canonical 2,000 ms timed window.
  First attempt without warmup (sessions 4/5 below) measured cold JIT in
  every sample and was superseded before merge; warmup is part of the v4
  protocol string, so cold-variant archives fail validation under v4.
- `CANONICAL_PROTOCOL` -> `equivalent-routes-v4 ... fresh child process
  per scenario/framework/run sample with 1000ms unmeasured warmup ...`;
  `schemaVersion` 2 -> 3. Earlier-protocol sessions (incl. v3
  session-20261230-3) never validate/count under v4; counting restarts
  (it was 0/3). Baseline-v4 thresholds untouched (static target 27,000).
- Tests: protocol-string assertions, `parseChildSample` accept/reject
  matrix, archived v3 session invalid + non-counting under v4.
  `bun test tests/unit/bench-repeatability.test.ts` 39 pass.

## Oracle runs (2026-12-30, one window)

Anchor side: clean detached `44de4d1b` checkout with only the measurement
harness overlaid from `cc1274aa` (`scripts/bench-repeatability.ts`,
`scripts/benchmark-plain.ts`, `benchmarks/baselines/m5-accepted.json`);
anchor `src/` untouched, so `worktreeClean=false` and the anchor session
can never count — it is a hypothesis control, not qualification.
Main side: clean detached `cc1274aa`, `worktreeClean=true`.
Prescreen before session-6: load1 0.73 decaying, vmstat idle 93–98%,
steal 0–1%. Errors 0 in all four sessions.

Cold fresh-process (no warmup, superseded protocol wording):

| session | side | static raw | static lugas | validated lugas | alerts |
|---|---|---:|---:|---:|---:|
| 20261230-4 | main `f2f0ba8` | 23,472 | 22,909 | 9,931 | 2 |
| 20261230-5 | anchor `44de4d1b` | 25,058 | 24,413 | 10,594 | 1 |

Fresh process + 1,000 ms warmup (protocol v4 as merged):

| session | side | static raw | static lugas | json lugas | validated lugas | alerts |
|---|---|---:|---:|---:|---:|---:|
| 20261230-6 | main `cc1274aa` | 24,094 | 24,701 | 18,779 pass | 10,627 pass | 1 (static) |
| 20261230-7 | anchor `44de4d1b` | 23,754 | 24,050 | 17,850 alert | 12,266 pass | 2 |

## Outcome: hypothesis rejected; target unreachable canonically even on anchor

Fresh process does not restore ~27k: main static 24,701 with warmup is
the same level as v3 session-3 (24,475), and anchor code under the same
canonical fresh-process protocol medians 24,050 — also alert. Raw control
moves with Lugas on both sides (static overhead -2.5% main / -1.2%
anchor), so this is not an anchor-to-main regression and not process-state
carryover. The 27,000 target was calibrated under the pre-#519 serial
protocol and has now failed under canonical v3 (one process), canonical
v4 cold, and canonical v4 fresh+warmup, on anchor and main alike.

Remaining explanations are the canonical scenario mix/measurement shape
vs the Dec-23 calibration shape, and/or shared-host absolute throughput
drift since calibration; this slice does not separate those two.
`countsTowardRepeatability=false` everywhere; progress stays **0/3**.

## Decision needed (owner, not this slice)

Option 1 is now tested and rejected. Remaining, in order:

1. **Recalibrate baseline v5 under the canonical v4 protocol** from
   anchor/main medians (owner-approved rule, as v4 was), thresholds then
   reflect canonical interleaved throughput. This slice does not change
   any threshold.
2. Dedicated/quiet host window and retry at 27,000 — weaker: the two
   warm v4 sessions (anchor included) plus three v3 sessions across the
   day all landed ~24–24.7k; cold sessions 4/5 are superseded attempts,
   not canonical evidence.

Until the owner picks, thresholds stay as-is and #519 stays 0/3. No
performance claim beyond the archived medians above.

## Files changed (owned)

- `scripts/bench-repeatability.ts` (protocol v4 fresh child + warmup)
- `tests/unit/bench-repeatability.test.ts`
- `benchmarks/results/repeatability/session-20261230-{4,5,6,7}.json`
- `docs/reports/issues/519-fresh-process.md` (this file)

No src/, package.json, baseline, or threshold changes.

## Acceptance mapping (#519)

- [x] Fresh-process-per-scenario canonical runner, fail-closed child
  sample validation, regression tests.
- [x] Anchor + main canonical sessions on Oracle, same window, thresholds
  unchanged: both alert on plain-static; hypothesis rejected with data.
- [ ] >=3 counting sessions distinct days, same commit, 0 blocking /
  0 alert — still 0/3; blocked on owner recalibration/host decision.
- [ ] CRUD/streaming thresholds — still uncalibrated, not invented.

## Limitations

- Sequential anchor/main sessions, not interleaved across sides; load
  before anchor (1.86) was decaying from the main session, yet anchor
  static was lower — drift direction does not explain the alert.
- Shared Oracle guest; physical-host drift not bounded by guest load.
- Cold sessions 4/5 use superseded pre-merge protocol wording and are
  archived as attempt evidence only; they fail v4 validation by design.
- Publish/tag/dist-tag HOLD. Merge only gate95 exact head + CI green.
