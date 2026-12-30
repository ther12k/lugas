# #519 Oracle counting session attempt — 2026-12-30 (S36)

Baseline: main `d63d3768be5e1afc519e70d3327b363f5453cbb7` (#561 merged).
Host: Oracle `ther12k`, linux/arm64 Neoverse-N1, 2 vCPU, Bun 1.4.0
(`~/.bun/bin/bun`), clean detached checkout of exact main,
`bun install --frozen-lockfile`. Publish/tag/dist-tag HOLD.

## Outcome: session archived, NOT counting (0/3 unchanged)

`benchmarks/results/repeatability/session-20261230-1.json`, canonical
5x2000ms concurrency 8, timestamp `2026-12-30T14:06:01.055Z`,
`worktreeClean: true`, load before [0.15, 0.06, 0.07], prescreen vmstat
idle 95-97%, steal 0%, available RAM ~6.0 GiB. Errors 0 all scenarios.

Two independent reasons it does not count:

1. **Runner bug (fixed in this PR):** `os.cpus()[0].model` is the literal
   `"unknown"` on linux/arm64 under Bun 1.4.0. It is truthy, so the lscpu
   fallback in `cpuModel()` never ran and `env.cpuModel` archived as
   `"unknown"` -> `hostMatch=false` on the real baseline host. A counting
   session was impossible on Oracle until this fix. `resolveCpuModel()`
   now treats blank/"unknown" as missing, parses lscpu `Model name:`,
   and returns `""` (fail-closed host mismatch) if both sources fail.
   The archived session is NOT edited retroactively; it stays
   host-mismatch evidence of the bug.
2. **plain-static alert:** Lugas median 24,210 rps < zero-alert target
   27,000 (alert floor 18,000, blocking floor 13,500). Even with correct
   cpuModel this session would not count. Raw control median was 23,182
   (Lugas -4.4% overhead, i.e. faster than raw), so this reads as host
   throughput below the Dec-23 calibration window (candidate static
   28,610/32,107, raw 24,675/25,529) rather than a Lugas-vs-raw
   regression. Baseline thresholds are NOT lowered; investigate/retry
   on a quieter window instead.

| scenario | raw median rps | lugas median rps | overhead % | lugas p50/p95/p99 us | tier |
|---|---:|---:|---:|---|---|
| plain-static | 23,182 | 24,210 | -4.4 | 260/560/942 | alert |
| plain-json | 18,181 | 18,850 | -3.7 | 336/707/1,065 | pass |
| plain-async | 18,728 | 17,631 | 5.9 | 354/780/1,287 | no-baseline-threshold |
| plain-params | 18,560 | 18,756 | -1.1 | 342/710/1,080 | no-baseline-threshold |
| validated-post | 14,128 | 10,491 | 25.7 | 646/1,257/2,586 | pass |
| crud-persistence | 1,958 | 1,676 | 14.4 | 4,324/7,051/8,913 | no-baseline-threshold |
| streaming-sse | 12,905 | 10,155 | 21.3 | 686/1,287/2,416 | no-baseline-threshold |

## Next counting attempt

After this fix merges, rerun the canonical session on Oracle at the new
merge commit (session index 2 if same UTC day). Counting sessions must
share one measured commit across >=3 distinct UTC days
(`aggregateSessions`), so days 2-3 must checkout that same SHA even if
main moves. plain-static must reach >=27,000 median with 0 blocking /
0 alert / 0 errors for a session to count; if static stays ~24k on a
quiet host, that is a calibration/regression investigation for the
owner, not a threshold edit in this slice.

## Files changed (owned)

- `scripts/bench-repeatability.ts` (`resolveCpuModel` + fallback)
- `tests/unit/bench-repeatability.test.ts` (2 regression tests)
- `benchmarks/results/repeatability/session-20261230-1.json` (archive)
- `docs/reports/issues/519-oracle-session-20261230.md` (this file)

No src/, package.json, baseline, or threshold changes.

## Acceptance mapping (#519)

- [x] Canonical session run on baseline-v4 host class, archived honestly.
- [x] Runner cpuModel bug found + fixed fail-closed, regression tests.
- [ ] >=3 counting sessions distinct days, same commit, 0 blocking/0
  alert — still 0/3; blocked on static alert + rerun after fix.
- [ ] CRUD/streaming thresholds — still uncalibrated, not invented.

## Limitations

- Shared Oracle guest; physical-host drift not bounded by guest load.
- One session; no cross-day variance claim.
- Publish/tag/dist-tag HOLD. Merge only gate95 exact head + CI green.

## Session-2 after fix merge (2026-12-30, same UTC day)

PR #562 merged main `862f73ffe23345f1a183e3307409528a8d8e121b`
(Luna `ccs/gpt-6-luna` high 96 PASS exact head, CI 11/11; Dot brief
`1fee2ff2` posted, pickup stale since 07:25Z, verdict not returned at
merge — labeled honestly, not a Dot pass).
Reran canonical session index 2 at that merge commit on Oracle:
`session-20261230-2.json`, load before [0.04, 0.34, 0.25], prescreen
idle 93-96% steal 0. **`hostMatch=true`** (cpuModel `Neoverse-N1`,
fix proven on baseline host), blocking 0, errors 0, but **alerts=1**:
plain-static Lugas median 24,334 < 27,000 target (raw 24,411, overhead
0.3%). plain-json 19,046 pass, validated-post 10,711 pass.
`countsTowardRepeatability=false`. Progress remains **0/3**.

Static ceiling is now raw-equivalent (~24.4k both sides, two sessions)
vs Dec-23 calibration lugas 28,610/32,107 raw 24,675/25,529. Either
host throughput dropped or the static path regressed to raw parity.
Next: A/B anchor `44de4d1b` vs current main plain-static on Oracle in
one quiet window to separate host drift from regression before any
owner calibration decision. Thresholds unchanged.
