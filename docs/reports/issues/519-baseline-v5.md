# #519 Baseline v5 recalibration under canonical protocol v4 — 2026-12-30

Owner decision (Rizky, 2026-12-30): recalibrate baseline v5 under
protocol v4. Publish/tag/dist-tag HOLD. This is not beta.10 qualification.

## Why

Baseline-v4 targets (static 27,000 / json 18,000 / validated 10,000) were
calibrated 2026-12-23 under the pre-#519 serial protocol. Under canonical
protocol v4 (fresh child process per sample + 1,000 ms warmup, 5x2,000 ms,
concurrency 8, seven scenarios interleaved) the static target proved
unreachable on anchor `44de4d1b` and main alike
(`519-fresh-process.md`): no code regression (A/B paired +0.01%,
`519-ab-anchor-static.md`), protocol/calibration mismatch.

## Calibration sessions (anchor, Oracle ther12k, Bun 1.4.0)

Anchor `44de4d1b` with only the measurement harness overlaid
(`scripts/bench-repeatability.ts`, `scripts/benchmark-plain.ts`,
baseline file); anchor `src/` untouched, `worktreeClean=false`, so these
sessions can never count — calibration controls only. Prescreen before
session-8: load1 0.06, vmstat idle 96-98%, steal 0%, available RAM
5,910 MiB. Session-9 load-before 1.31 decaying from session-8. Errors 0.

| session | static raw | static lugas | json lugas | validated lugas | v4 alerts |
|---|---:|---:|---:|---:|---:|
| 20261230-7 (prior) | 23,754 | 24,050 | 17,850 | 12,266 | 2 |
| 20261230-8 | 24,703 | 25,459 | 18,837 | 11,265 | 1 |
| 20261230-9 | 25,148 | 26,005 | 18,917 | 11,705 | 1 |

## Derivation (same rule as v4, all three anchor sessions)

Lower of the anchor Lugas medians, minus 10%, rounded down to 1,000 RPS,
capped at the v4 target. Using all three protocol-v4 anchor sessions
(not only today's two) is the conservative choice: session-7 was the
slowest static/json observation. Lower tiers keep v4 tier ratios,
rounded down to 500 RPS. Typecheck budget 6,250 ms and bundle cap
25,000 B unchanged (not recalibrated here).

| Scenario | Lower anchor median | x0.9 | v5 block / alert / target | v4 target |
|---|---:|---:|---|---:|
| plain-static | 24,050 | 21,645 | 10,500 / 14,000 / **21,000** | 27,000 |
| plain-json | 17,850 | 16,065 | 8,000 / 11,000 / **16,000** | 18,000 |
| validated-post | 11,265 | 10,138 | 5,000 / 6,500 / **10,000** | 10,000 |

Sanity vs measured main session-20261230-6 (`cc1274aa`): static 24,701
(+17.6% vs v5 target), json 18,779 (+17.4%), validated 10,627 (+6.3%) —
all pass with margin, none trivially. That session was measured under
v4 verdicts and does not count retroactively.

## Consequences

- `benchmarks/baselines/m5-accepted.json` version 5; runner mirror
  `BASELINE_V5`; verdict labels say baseline-v5.
- Archived sessions carry `baselineVersion: 4` verdicts; validation
  recomputes against v5, so they never count. Counting restarts: **0/3**
  until three canonical, host-matching, clean-tree, 0-blocking/0-alert
  sessions on distinct days at the same commit under v5.
- Historical beta.9 packet (`docs/releases/beta/RELEASE_PACKET.md`,
  SHA-bound) is unchanged; its test now pins the v4 thresholds it was
  assembled with. Future packets cite baseline-v5.
- CRUD/streaming still have no invented thresholds.

## Acceptance mapping (#519)

- [x] Owner-approved v5 recalibration under protocol v4, anchor-derived,
      same rule as v4, all anchor sessions included.
- [ ] >=3 counting sessions distinct days, same commit, 0/0 — **2/3**:
      session-20261230-10 (2026-12-30) and session-20261231-1
      (2026-12-31) at measured commit `1710e380`, clean tree,
      hostMatch, all thresholded tiers pass, 0 blocking / 0 alerts;
      session-20261230-10 static 23,391 / json 18,513 / validated
      10,180, all thresholded tiers
      pass, 0 blocking / 0 alert, `countsTowardRepeatability=true`.
      Remaining: one more distinct UTC day at the same commit
      `1710e380` (any new merge restarts the same-commit chain).
- [ ] CRUD/streaming thresholds — still uncalibrated, not invented.


## Counting session 2/3 — 2026-12-31 UTC

`session-20261231-1` on measured commit `1710e3809d9f327392c63ce1164f0aefc93c3ca2`
(Oracle arm64 Neoverse-N1 2 vCPU, Bun 1.4.0, protocol v4, clean worktree,
load before 0.50): plain-static 24,224 / plain-json 18,350 / validated-post
10,721 median rps, all thresholded tiers pass, 0 blocking / 0 alerts,
`hostMatch=true`, `countsTowardRepeatability=true`. Repeatability now 2/3;
one more session on a distinct UTC day at the same measured commit remains.
No threshold changed. Publish/tag/dist-tag HOLD.
