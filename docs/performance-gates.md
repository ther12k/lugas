# Performance Regression Gates

## Three-level threshold model

| Level | Meaning | Action |
|---|---|---|
| **Release-blocking** | Below the release floor | Performance checker fails |
| **Alert** | Above the release floor but below target | Checker warns; strict beta packet refuses any alert |
| **Target** | Minimum median for zero throughput alerts on the baseline host | No throughput alert |

The alert threshold distinguishes two warning bands; it is not a substitute
for meeting the target. Ordinary CI with no archives skips the performance
checker in development mode. Green CI is not release qualification.

## Baseline updates

Baseline thresholds are stored in `benchmarks/baselines/m5-accepted.json`.
Updates require a PR with justification referencing new evidence. The
primary development and CI pin (Bun **1.5.0**) is not the performance
calibration pin (Bun **1.4.0**). Until #519, retain the 1.4.0 archives and
thresholds as labeled; do not use measurements from 1.5.0 to qualify against them.

## Baseline host history

| Baseline | Host | Bun | Recorded |
|---|---|---|---|
| v1–v2 | 13th Gen Intel Core i5-13420H (maintainer laptop, 15 GiB) | 1.4.0 | thresholds derived at M5 (`d4e87c3`); typecheck budget recalibrated 2026-09-11 |
| v3 | 4 vCPU `AMD EPYC` KVM guest (dedicated sandbox, 8 GiB) | 1.4.0 | 2026-12-04, host move; thresholds **unchanged** |
| v4 | Oracle Linux ARM64, `Neoverse-N1`, 2 vCPU, 10,898 MiB visible RAM | 1.4.0 | [2026-12-23 paired calibration](reports/issues/494-oracle-baseline-v4.md); thresholds re-derived; bundle cap unchanged |
| v5 | same Oracle host | 1.4.0 | [2026-12-30 canonical protocol-v4 recalibration](reports/issues/519-baseline-v5.md); v4 targets unreachable under canonical protocol even on anchor; typecheck/bundle caps unchanged |

v5 is the host-relative baseline on Bun **1.4.0**, not a qualification
of beta.10. Its plain-static, plain-json and validated-post target medians
are 21,000, 16,000 and 10,000 req/s; its typecheck budget is 6,250 ms and
its client bundle cap is 25,000 B. These are thresholds, not observations
on primary Bun 1.5.0. Capture fresh evidence on the same quiet Oracle host with the
approved package source SHA. Do not reuse the paired archives as evidence
for a different SHA or substitute a permissive checker exit code for a
strict zero-alert packet-builder pass. Core count and RAM are inventory, not
fields that the checker authenticates; matching one CPU model string is not
proof of the exact host or of quiet conditions.

The v3 move was made because the laptop stopped being an idle measurement
host, and release mode reports a differing `cpuModel` as an alert that the
packet builder refuses — so evidence is acceptable only from the recorded
host. The thresholds were **confirmed** on the new host, not re-derived: two
independent 5-run rounds at `44de4d1` on Bun 1.4.0 (steal 0.01%) measured plain-static
140,975 / 140,779 rps, plain-json 104,455 / 103,795 rps and validated-post
59,633 / 58,470 rps — every sample above target — and 7 standalone
`tsc --noEmit` runs took 1372–1591 ms (median 1497 ms) against the 2500 ms
budget.

Two limits of the v3 anchor:

- The guest reports the generic model string `AMD EPYC` — no SKU, no
  frequency. A different EPYC host passes the `cpuModel` comparison; only the
  throughput targets and the typecheck budget can catch a slower one.
- The unchanged targets are well below what this host measures (about
  43–50% at its best). Raising them is an owner decision and is not part of
  the host move.
- Throughput on this guest drifts across sessions with nothing visible from
  inside it — steal ≈ 0, load ≈ 0, uptime continuous — so the drift is
  attributed to the physical host by elimination, not by measurement. Three
  sessions on 2026-12-03/04 on Bun 1.4.0 measured these medians of 5 runs:

  | Scenario | Calibration | Attestation | Probe (two rounds) | Target |
  |---|---|---|---|---|
  | plain-static | 140,975 | 96,536 | 127,276 / 139,160 | 60,000 |
  | plain-json | 104,455 | 94,276 | 97,705 / 98,324 | 50,000 |
  | validated-post | 59,633 | 51,299 | 39,414 / 37,998 | 30,000 |

  Every session stayed above target — the lowest median was 27% above — but
  session medians moved by up to 36% (validated-post), 32% (plain-static) and
  10% (plain-json). A single-session delta smaller than those swings is not
  evidence about the code.

## Measurement conditions

Budgets are **host-relative**: they are calibrated on the baseline host
recorded in the baselines file (CPU model, memory, and Bun version are
pinned there) and are not meaningful on other hardware or under other
conditions.

- **Enforced bindings.** Release mode fails on an archive whose commit,
  platform/arch, or **Bun version** disagrees with the requirement — Bun and
  platform/arch are compared against `baselines.environment`, not only
  against whichever host/runtime invokes the gate (#478, #495), so a faster
  foreign-architecture host cannot clear the baseline floors as zero-alert
  evidence; second-host diagnostics belong in dev mode. Release mode also
  fails closed if the baseline environment itself is missing/blank
  `bunVersion`, `platform`, `arch`, or `cpuModel`, so an incomplete
  recalibration cannot silently disable a binding. A differing or
  absent/blank `cpuModel` in a throughput archive (producers emit `""` when
  `lscpu` is unavailable or localized) is reported as an alert, which the
  strict packet builder refuses; the client bundle archive carries no
  `cpuModel` and is bound by commit, platform/arch, and Bun only: the numbers remain comparable only if you accept the hardware
  difference, which is a policy call, and failing on it outright would forbid
  legitimate second-host corroboration. Evidence from a different Bun is
  rejected rather than merely noted, because that is a different compiler
  and runtime generating the samples — in particular Bun 1.5 archives do
  not qualify against the Bun 1.4.0-calibrated v5 baseline.

- **Quiet host required.** Throughput and typecheck-budget evidence must be
  captured on an idle machine — no concurrent builds, tests, soak jobs, or
  other significant load. The typecheck budget is a single-shot measurement
  and is the most load-sensitive number in the gate.
- **Calibration vs check.** `typecheckBudgetMs` is calibrated from ≥5
  standalone `tsc --noEmit` runs on the idle baseline host (v2 evidence:
  median 2.19 s, 2026-09-11; v4 uses the slowest of ten paired full-tree
  observations plus 15%, rounded up to 250 ms — see the v4 report). The
  gate's in-`verify` measurement is a single-shot *check* against that
  calibration — it is not itself calibration evidence.
- **Loaded-machine failures are environmental.** A gate failure measured
  under load is not evidence about the budget. Re-run on a quiet host; never
  re-baseline from loaded-machine numbers.

Incident record (2026-09-11): with unrelated jobs driving load average to
~37 (12 threads), the gate measured `typecheck` at 3088/3713 ms and
standalone runs at 8–12 s — on the same host and commit range where the
idle-host calibration that same day measured a 2.19 s median. Threshold
unchanged (2500 ms): the budget was not stale, the measurement condition was
violated.

## Running

```bash
bun run scripts/check-performance-budget.ts          # check archived results
bun run scripts/benchmark.ts --smoke                 # quick smoke benchmark
bun run scripts/benchmark-plain.ts                   # full plain-route measurement
```
