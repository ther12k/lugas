# #519 A/B plain-static: anchor `44de4d1b` vs main `82bb16b8` — 2026-12-30

Baseline: main `82bb16b884ae286b2c0781ddaa67ecf49d214499` (#563 merged).
Host: Oracle `ther12k`, linux/arm64 Neoverse-N1, 2 vCPU, Bun 1.4.0
(`~/.bun/bin/bun`), clean detached worktrees of both commits,
`bun install --frozen-lockfile` each. Publish/tag/dist-tag HOLD.
Thresholds unchanged; no baseline edit in this slice.

## Question

Sessions 1–2 on 2026-12-30 archived plain-static Lugas medians
24,210 / 24,334 rps, below the zero-alert target 27,000, while raw was
equivalent (23,182 / 24,411). Either host throughput dropped since the
2026-12-23 calibration (anchor static 30,044 / 31,397) or the static
path regressed to raw parity. This A/B separates the two: anchor
`44de4d1b` (the baseline-v4 calibration commit itself) vs current main,
same quiet window, identical app shape (canonical 4-route `lugasApp`
table), identical measurement code (`scripts/bench-ab-static.ts`),
11 interleaved rounds x 2,000 ms at concurrency 8, order alternating,
raw-Bun control in every round, exact status+body contract per request,
unknown-path 404 probe on every side. Prescreen: load1 0.08–0.10,
vmstat idle 93–98%, steal 0–1%.

## Outcome: no anchor-to-main regression; absolute level is host/protocol-state

Archive: `benchmarks/results/repeatability/ab-anchor-44de4d1b-vs-main-82bb16b8-20261230.json`,
timestamp `2026-12-30T14:20:34.868Z`, load before [0.09, 0.40, 0.37].

| side | median rps | min | max | median p99 us |
|---|---:|---:|---:|---:|
| anchor `44de4d1b` | 27,497 | 23,832 | 28,649 | 729 |
| main `82bb16b8` | 27,578 | 25,319 | 28,492 | 733 |
| raw-bun | 27,369 | 25,378 | 28,500 | 728 |

Paired per-round main-vs-anchor median **+0.01%**; median-of-medians
+0.3%. Main is indistinguishable from the calibration anchor and from
raw in the same window. The static path did not regress between
`44de4d1b` and `82bb16b8`.

Both Lugas sides also clear the 27,000 target in this static-only
protocol (fresh server per sample, one Bun process), yet the
canonical session run immediately after in the same window (index 3,
below) again medians ~24.5k. This A/B does **not** establish why:
candidates include protocol/process-state (canonical sessions
interleave seven scenarios in one process, RSS 37 -> 84 MiB across
session-3, while this A/B measures static only), the different
load-before (A/B 0.09 vs session-3 1.12, decaying from the A/B
itself), and minute-scale shared-host drift. What is established is
only that the gap is not an anchor-to-main code change. Separately,
the 2026-12-23 calibration used the pre-#519 `benchmark-plain.ts`
serial protocol, not the canonical repeatability session, so the
27,000 target was never calibrated under the protocol that now has
to reach it.

## Canonical session-3 (same window, still not counting)

`benchmarks/results/repeatability/session-20261230-3.json` at main
`82bb16b8`, `hostMatch=true`, `worktreeClean=true`, blocking 0,
errors 0, **alerts=1**: plain-static Lugas median 24,475 (raw 24,834,
overhead 1.4%) < 27,000. plain-json 18,938 pass, validated-post
10,584 pass. `countsTowardRepeatability=false`; progress remains
**0/3**. Three canonical sessions now agree static ~24.2–24.5k while
anchor and main both do ~27.5k static-only.

## Decision needed (owner, not this slice)

Counting sessions have not passed the static target under the
current canonical protocol on this host (three attempts, main code);
no canonical-protocol run of anchor code exists, so whether anchor
code would pass canonically is untested — the A/B only proves
anchor/main parity under the static-only protocol.
Options, in recommended order:

1. **Test the protocol hypothesis**: fresh process per scenario in
   the repeatability runner (or a static-only canonical-order replay),
   then re-measure anchor + main; if static returns to ~27k+, the
   target stands and sessions restart under the fixed protocol. This
   is a hypothesis to test, not a proven fix.
2. **Recalibrate baseline v5 under the canonical protocol** from
   anchor medians (owner-approved rule, as v4 was), accepting that
   the target then reflects interleaved-process throughput.
3. Wait for a quieter/dedicated host window and retry; weakest
   option — three sessions across the day already agree at ~24.5k,
   though host drift remains a candidate cause the A/B did not
   exclude.

Until the owner picks, thresholds stay as-is and #519 stays 0/3.
No performance claim is made from this A/B beyond anchor/main parity
in one window.

## Files changed (owned)

- `scripts/bench-ab-static.ts` (new A/B harness, env-parameterized)
- `benchmarks/results/repeatability/ab-anchor-44de4d1b-vs-main-82bb16b8-20261230.json`
- `benchmarks/results/repeatability/session-20261230-3.json`
- `docs/reports/issues/519-ab-anchor-static.md` (this file)

No src/, package.json, baseline, or threshold changes.

## Acceptance mapping (#519)

- [x] A/B anchor vs main plain-static, one quiet Oracle window,
  interleaved with raw control, exact-contract requests.
- [x] Regression vs host/protocol separated: parity proven, alert
  cause narrowed to canonical-protocol absolute level (protocol /
  process-state vs host drift not yet separated).
- [ ] >=3 counting sessions distinct days, same commit, 0 blocking /
  0 alert — still 0/3; blocked on owner protocol/calibration decision
  above, not on code.
- [ ] CRUD/streaming thresholds — still uncalibrated, not invented.

## Limitations

- One A/B window (11 rounds); no cross-day variance claim.
- Shared Oracle guest; physical-host drift not bounded by guest load.
- A/B app shape matches canonical `lugasApp`; validated/CRUD/streaming
  paths were not A/B'd.
- Publish/tag/dist-tag HOLD. Merge only gate95 exact head + CI green.
