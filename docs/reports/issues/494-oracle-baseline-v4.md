# Oracle 2-vCPU performance baseline v4 — 2026-12-23

The owner approved recalibration on Oracle on 2026-12-23. This records the host move and the proposed budgets; **beta.9 is NOT QUALIFIED**. No package source, tarball, attestation, or npm/tag state is changed by the baseline PR.

## Setup and acceptance

- Anchor `44de4d1b006767c15ae9cb3614ca5e5849024f0c` (also used for v3); comparison `34c911533ac87db7a9c3c964234cd39899b7ef24` (upstream #493 merge). The siblings share the Bun pin, lockfile, full `tsconfig`, throughput scripts, and scenario fixtures. They do **not** share all implementation or type fixtures. This A/B does not isolate #493 itself or establish that the fast path caused any delta.
- Existing shared Oracle Linux guest: 2 vCPU, `Neoverse-N1`, `linux/arm64`, 10,898 MiB visible RAM; Bun **1.4.0** explicitly selected (not the default path); installed TypeScript **7.0.2**. Both clean detached worktrees used `bun install --frozen-lockfile` then `bun run build` before measurement. Both builds produced the 15,987 B browser artifact; that is a build diagnostic, not a release-bound client benchmark or tarball.
- Serial `bun run scripts/benchmark-plain.ts` and `bun run scripts/benchmark-validated.ts`: unmodified harness, 5 × 2,000 ms per framework/scenario at concurrency 8, real HTTP on isolated loopback; no other benchmark or build running alongside. For each script R1 was anchor→candidate and R2 candidate→anchor. The harness itself always runs Raw Bun first; Raw is a control, not a threshold input or divisor. The validated Raw route does manual checks, not the same schema/guard or budget pipeline. No sample discarded and no RPS normalization.
- Before R1/R2/full-typecheck retry, load1 0.35/0.68/0.51; available RAM 6,043/6,043/6,189 MiB respectively (rounded by `free -m`; see screen logs). Prescreen required load1 ≤0.75, available RAM ≥2 GiB, average idle ≥85%, max steal ≤2%, and no swap activity over five 2 s intervals. Waited for load1 to settle between blocks. Oracle was shared, not dedicated: benchmark telemetry shows steal ≤2%, I/O wait ≤1%, and isolated swap in/out of at most 16/348 KiB/s. Benchmark-generated runnable load after a block is not host-idle evidence. This checks the guest's visible load; it does not bound physical-host drift or establish cross-day variance.

## Paired throughput (RPS medians, all samples below)

| Scenario | Anchor R1 / R2 | Candidate R1 / R2 | Candidate vs anchor R1 / R2 | Raw anchor R1 / R2 | Raw candidate R1 / R2 |
|---|---:|---:|---:|---:|---:|
| plain-static | 30,044 / 31,397 | 28,610 / 32,107 | −4.8% / +2.3% | 25,104 / 27,406 | 24,675 / 25,529 |
| plain-json | 20,771 / 20,491 | 20,710 / 21,230 | −0.3% / +3.6% | 21,349 / 22,560 | 21,506 / 22,656 |
| validated-post | 13,313 / 11,530 | 11,398 / 11,303 | −14.4% / −2.0% | 14,657 / 14,841 | 15,170 / 16,207 |

Validated POST is lower on the comparison SHA in both rounds while Raw POST is +3.5%/+9.2%. There is also 13.4% drift between the two anchor medians, and the sample ranges overlap. Treat the candidate gap as an open investigation (compare `e5f72e2` immediately before #493 to `34c9115` on the same host before attributing it). Do not claim a POST speedup or resolve #494 with this PR. Both anchor rounds already miss at least two v3 release floors, and all v3 zero-alert targets; the comparison SHA was not used to lower its own target.

## Full typecheck calibration and source-only diagnostic

Five alternating pairs after building both trees. `node_modules/.bin/tsc --noEmit` is the full gate command (includes tests, benchmarks, examples, scripts and spikes); a scratch config inside ignored `.worktrees/` inheriting the checkout `tsconfig` includes only `src/**/*.ts`, excluding colocated tests. Source-only is diagnostic, not a proposed config split or a proxy for the full gate. All 20 commands in the complete retry exited 0.

| SHA role | Scope | All wall times in pair order (ms) | Median (ms) |
|---|---|---|---:|
| anchor | full | 5,282, 4,835, 4,497, 4,489, 4,786 | 4,786 |
| anchor | src-only | 484, 470, 454, 468, 441 | 468 |
| candidate | full | 4,758, 4,761, 4,811, 4,698, 4,590 | 4,758 |
| candidate | src-only | 501, 503, 479, 475, 467 | 479 |

The first diagnostic attempt stopped on TS2688 because the scratch config outside the checkout could not resolve `@types/bun`; its two full observations (5,300/4,569 ms) were not substituted into the complete retry. The first attempt also saw swap-out up to 34,074 KiB/s and steal up to 7%. In the complete retry steal was ≤2% and I/O wait 0% at 1 s resolution; there were short swap writes (max 4,500 KiB/s) during the first full anchor check. The budget keeps the slowest observation of the completed series, rather than dropping its first pair. Full medians are about 10× source-only on both trees; this measures two scopes, not a percentage attribution to a particular fixture. The v3 2,500 ms budget misses **all ten** full timings on this host, while the candidate full median is 0.6% faster than anchor.

## Derivation and release boundary

The following rule was recorded after R1 and before seeing R2/typecheck. For each scenario, use the lower of the two **anchor Lugas** medians. Take 90% (an explicit 10% operational margin, not a confidence interval), round down to 1,000 RPS and cap at v3 target. Apply v3 alert/target and release-block/target ratios to the new target, rounded down to 500 RPS. The former thresholds therefore remain useful as tier *ratios*, but are not portable absolute thresholds across hosts. The new target — not the release floor or the alert threshold — is the minimum throughput for zero alerts. Investigate if a future quiet-host confirmation misses it instead of lowering it against the candidate.

| Scenario | Lower anchor median | v3 block / alert / target | v4 block / alert / zero-alert target |
|---|---:|---:|---:|
| plain-static | 30,044 | 30,000 / 40,000 / 60,000 | 13,500 / 18,000 / 27,000 |
| plain-json | 20,491 | 25,000 / 35,000 / 50,000 | 9,000 / 12,500 / 18,000 |
| validated-post | 11,530 | 15,000 / 20,000 / 30,000 | 5,000 / 6,500 / 10,000 |

Both measured comparison rounds exceed all three v4 targets. This is a threshold replay, not a strict release verdict. The 6,250 ms full typecheck budget is `ceil(5,282 × 1.15 / 250) × 250`, using the slowest of the ten successful full timings; 15% approximates v2's headroom for the single-shot gate. The 25,000 B cap is unchanged. No runtime, validation, CI, or benchmark changes. Checker binding was tightened during #495 review: release evidence must match the baseline platform/arch, absent/blank `cpuModel` alerts (strict packet refuses), and an incomplete baseline environment fails closed; the test changes keep below-floor and alert-only fixtures tied to real boundaries.

Qualification remains a separate check on the approved final source and quiet Oracle host: fresh unmodified throughput and bound client archives → clean tarball rehearsal/consumer matrix → `LUGAS_PERF_RELEASE=1 bun run verify` → strict beta packet builder with zero failures, zero alerts, no deferral, and exact identities. CI tests the PR, not that release procedure. Publish/tag/dist-tag HOLD until separately authorized.

### Raw per-run readings

Each row reports the five original RPS observations in run order. Latency columns are the medians of the per-run p50 and p99 values (µs), not pooled percentiles.

| Round | SHA role | Scenario | Framework | RPS (all five, run order) | Median RPS | Median p50/p99 µs |
|---|---|---|---|---|---:|---:|
| R1 | anchor | plain-static | raw-bun | 25,104, 22,514, 25,556, 28,251, 25,080 | 25,104 | 241/1080 |
| R1 | anchor | plain-static | lugas | 30,181, 30,759, 30,044, 28,930, 27,951 | 30,044 | 200/897 |
| R1 | anchor | plain-json | raw-bun | 21,349, 20,504, 22,084, 21,782, 19,876 | 21,349 | 286/1335 |
| R1 | anchor | plain-json | lugas | 20,771, 18,804, 20,801, 21,400, 17,689 | 20,771 | 299/1321 |
| R1 | anchor | validated-post | raw-bun | 14,657, 13,927, 15,070, 16,397, 13,206 | 14,657 | 463/1764 |
| R1 | anchor | validated-post | lugas | 11,675, 13,313, 13,474, 13,455, 11,974 | 13,313 | 526/1728 |
| R1 | candidate | plain-static | raw-bun | 18,474, 24,102, 25,090, 25,425, 24,675 | 24,675 | 266/1116 |
| R1 | candidate | plain-static | lugas | 29,801, 28,530, 25,900, 28,610, 33,088 | 28,610 | 213/1017 |
| R1 | candidate | plain-json | raw-bun | 22,366, 21,844, 21,421, 21,012, 21,506 | 21,506 | 306/1171 |
| R1 | candidate | plain-json | lugas | 20,710, 21,294, 19,803, 21,208, 18,979 | 20,710 | 311/1421 |
| R1 | candidate | validated-post | raw-bun | 14,893, 13,407, 15,170, 16,174, 16,208 | 15,170 | 446/1504 |
| R1 | candidate | validated-post | lugas | 10,169, 11,391, 11,452, 12,005, 11,398 | 11,398 | 600/2139 |
| R2 | anchor | plain-static | raw-bun | 25,038, 25,174, 29,136, 29,380, 27,406 | 27,406 | 232/913 |
| R2 | anchor | plain-static | lugas | 30,270, 26,156, 31,397, 32,339, 34,253 | 31,397 | 203/796 |
| R2 | anchor | plain-json | raw-bun | 24,384, 20,347, 22,560, 22,773, 21,906 | 22,560 | 278/1070 |
| R2 | anchor | plain-json | lugas | 21,174, 18,279, 19,489, 20,491, 21,183 | 20,491 | 299/1339 |
| R2 | anchor | validated-post | raw-bun | 14,554, 14,841, 16,348, 13,404, 15,312 | 14,841 | 449/1490 |
| R2 | anchor | validated-post | lugas | 11,530, 11,331, 12,498, 10,950, 11,997 | 11,530 | 571/2119 |
| R2 | candidate | plain-static | raw-bun | 25,529, 25,226, 23,945, 25,941, 29,029 | 25,529 | 241/1130 |
| R2 | candidate | plain-static | lugas | 31,382, 31,260, 33,519, 34,053, 32,107 | 32,107 | 190/801 |
| R2 | candidate | plain-json | raw-bun | 22,136, 22,203, 22,885, 22,964, 22,656 | 22,656 | 280/1112 |
| R2 | candidate | plain-json | lugas | 21,072, 20,429, 21,879, 22,354, 21,230 | 21,230 | 292/1112 |
| R2 | candidate | validated-post | raw-bun | 15,896, 16,207, 14,717, 16,428, 16,472 | 16,207 | 432/1295 |
| R2 | candidate | validated-post | lugas | 10,159, 11,560, 12,132, 11,266, 11,303 | 11,303 | 620/2044 |
