---
type: Issue Evidence Report
title: S19 Reviewed-Main Baseline Soak and Compatibility Matrix
status: complete
tags:
- s19
- release
- operations
- compatibility
- evidence
---

# S19 reviewed-main Baseline soak and compatibility matrix

## Baseline and outcome

`git rev-parse HEAD main` and `git rev-parse origin/main` returned
`7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0` in the clean `lugas-s19`
checkout. `git show -s --format='%H %P %s' HEAD` confirmed it is the
[#542 merge](https://github.com/ther12k/lugas/pull/542), with first parent
`1602b1a5dea2d76612683c07ef8a66f72e607d82` and PR head
`48c011f926d1613d1faf4fc60d728b986ae870e7`. `git switch -c agent/s19-baseline-soak-matrix main`
exited 0. The dispatcher reported only parked, design-only PR #438 open
and no competing writer for S19; PR #438 was left alone.

The dispatcher supplied the laptop soak records and GitHub Actions results
below. At reviewed `main`, Smoke passed and the 10 min run met all
Baseline measurement thresholds. Competing lanes were active, so the
Baseline entry criteria were not fully met and the tier did not qualify.
Compatibility passed 6/6 source cells at that same merge SHA.
No soak, workflow, packaging rehearsal or remote check was rerun for
this docs-only slice. The [S18 isolated rehearsal](./S18-beta10-rc-refresh.md)
ran at `1602b1a`, not at the reviewed SHA below.

## Exact-main laptop soak

Host: `kiranitrore`, checkout `~/Workspace/lugas-codex/repo`, reported
clean at `7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0`. Runtime: Bun `1.4.0`,
Linux x86-64 (`x64` in stdout), kernel `6.8.0-149-generic`, 12 CPUs,
15 GiB RAM. This was not a quiet host: other lanes were running and the
recorded load averages were roughly 4–12. The Baseline entry criteria
require enough time to run without competing jobs. The active lanes
mean those criteria were not fully met. RC separately requires quiet
conditions on the intended host. The Linux/Bun version here identifies
the dispatcher run, not the local docs verification runtime.

### Smoke (60 s)

Started `2026-12-29T16:19:13+07:00`; exit 0. Load averages (1/5/15 min):
`4.07/10.58/12.30` before, `4.31/9.42/11.79` after.

```sh
bun run scripts/soak-baseline.ts --duration-seconds 60 --concurrency 8 --max-error-rate 0 --p99-budget-ms 100
```

Unmodified stdout:

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T09:19:13.514Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":60,"concurrency":8,"p99BudgetMs":100,"maxErrorRate":0},"durationMs":60000.119082,"uptimeSeconds":60.047328611,"requests":{"attempted":3231165,"expected":3231165,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":2908048,"404":323117},"attemptsByPath":{"/health":646233,"/ready":646233,"/json":1292466,"/missing":323117,"/echo":323116}},"throughputRps":53852.6431186592,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":3231165,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.25,"p95Ms":0.5,"p99Ms":0.5,"maxMs":12.696851999999126},"rss":{"startBytes":35782656,"endBytes":73551872,"peakBytes":73580544,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":9.24745900000562,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

### Baseline-duration measurement (10 min)

Started `2026-12-29T16:20:20+07:00`; exit 0. Load averages (1/5/15 min):
`4.17/9.22/11.70` before, `4.94/6.21/8.85` after. Tree clean before
and after.

```sh
bun run scripts/soak-baseline.ts --duration-seconds 600 --concurrency 8 --max-error-rate 0 --p99-budget-ms 50
```

Unmodified stdout:

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T09:20:20.273Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":600,"concurrency":8,"p99BudgetMs":50,"maxErrorRate":0},"durationMs":600000.1063290001,"uptimeSeconds":600.0254647539999,"requests":{"attempted":25902658,"expected":25902658,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":23312392,"404":2590266},"attemptsByPath":{"/health":5180532,"/ready":5180531,"/json":10361063,"/missing":2590266,"/echo":2590266}},"throughputRps":43171.08901610212,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":25902658,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.25,"p95Ms":0.5,"p99Ms":1,"maxMs":18.48228900000686},"rss":{"startBytes":34209792,"endBytes":68722688,"peakBytes":72355840,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":0.8081460000248626,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

### Tier verdicts

[Operational thresholds](../../operational-baseline.md#soak-plan) evaluated
against stdout, with end and sampled peak RSS minus start RSS
(1 MiB = 1,048,576 bytes):

| Check | Smoke | Baseline-duration run |
| --- | --- | --- |
| Load window and concurrency | 60,000.119082 ms; 8 | 600,000.1063290001 ms; 8 |
| Error rate = 0 | 0 / 3,231,165 | 0 / 25,902,658 |
| p99 within tier budget | 0.5 ms <= 100 ms | 1 ms <= 50 ms |
| End RSS growth <= 128 MiB | +37,769,216 bytes (+36.02 MiB) | +34,512,896 bytes (+32.91 MiB) |
| Sampled peak RSS growth <= 192 MiB | +37,797,888 bytes (+36.05 MiB) | +38,146,048 bytes (+36.38 MiB) |
| Clean drain <= 10 s | Clean, 9.25 ms | Clean, 0.81 ms |
| All five paths exercised | 5/5 | 5/5 |
| Measurement thresholds at reviewed `main` | **Met** | **Met** |
| Tier verdict at reviewed `main` | **Pass** | **Not qualified**: entry criteria not fully met because competing lanes were active |

Both runs had zero network errors and zero unexpected statuses. The
404s were expected on `/missing`; `/health`, `/ready`, `/json` and
`/echo` were also exercised. In both runs connections closed, tracked
work and disposal completed, shutdown cooperated, the deadline did not
expire and no disposal failures were recorded. **RC (1 h): not run.**

## Exact-main workflow binding

The following successful runs are for the #542 **merge commit**
`7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0`, not PR head `48c011f`
or the earlier S17 merge used for the S18 rehearsal:

| Workflow run | Result and jobs |
| --- | --- |
| [CI `52488900675`](https://github.com/ther12k/lugas/actions/runs/52488900675) | Success: `packaging-bun15-optional`, `verify`, `http2-bun15`, `aot-smoke`, `typecheck-bun15-optional`. |
| [Compatibility `52488900723`](https://github.com/ther12k/lugas/actions/runs/52488900723) | Success: 6/6 `test` jobs, itemized below. |
| [Docs site `52488900696`](https://github.com/ther12k/lugas/actions/runs/52488900696) | Success: `build`, `deploy`. Historical result at #542; no S19 deployment. |

All six cells below are from Compatibility run `52488900723` at the
merge SHA above. Runner labels match the
[workflow](../../../.github/workflows/compatibility.yml); OS/architecture
pairs match the [support statement](../../compatibility.md).

| Runner | OS / architecture | Bun | `test` conclusion |
| --- | --- | --- | --- |
| `ubuntu-latest` | Linux x86-64 | 1.4.0 | success |
| `ubuntu-latest` | Linux x86-64 | 1.5.0 | success |
| `ubuntu-24.04-arm` | Linux arm64 | 1.4.0 | success |
| `ubuntu-24.04-arm` | Linux arm64 | 1.5.0 | success |
| `windows-latest` | Windows x64 | 1.4.0 | success |
| `windows-latest` | Windows x64 | 1.5.0 | success |

These are source workflow cells, not a matrix for a chosen artifact.
This run did not test macOS, and macOS support is not claimed.

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [S19 evidence](./S19-baseline-soak-matrix.md) | Owned | Records the exact dispatcher commands, JSON, thresholds, host limits and six workflow cells at the same SHA. |
| [Operational baseline](../../operational-baseline.md#open-gaps) | Adjacent | Records the exact-main Smoke pass and the Baseline-duration measurement pass without tier qualification; preserves the original Baseline entry criteria. |
| [Stable dossier](../../stable-dossier.md#s19-reviewed-main-soak-and-compatibility) | Adjacent | Refreshes reviewed `main`, preserves the S18 rehearsal's separate SHA and keeps candidate-bound matrix and soak as must-complete. |

`generate-llms.ts` inventories guide filenames, not their content. The
dossier is excluded and nested issue evidence is outside the inventory;
no generated file is changed.

## Verification

Ran locally with Bun `1.4.4`; this is separate from the Bun `1.4.0`
soak runtime.

| Command | Result |
| --- | --- |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0; `llms.txt is up to date`. |
| `git diff --check` and `git diff --cached --check` | Exit 0; no output. |

Parsed both JSON records locally to check workload totals, threshold
comparisons and the documented RSS deltas. No dependency install or build
was needed; `node_modules`, `dist` and `build` remained absent. Before
commit, `git status --short --branch --untracked-files=all` showed only
the three intended docs on `agent/s19-baseline-soak-matrix`. The full
CI gate for the S19 commit is outside this local verification.

## Limits and handoff

- The soak uses same-process client and server on IPv4 loopback. RSS is
  sampled for both together, and drain starts after requests settle. The
  results are not production SLOs, leak proof, security qualification or
  release performance claims. They do not count toward #519 (still 0/3).
- No candidate was selected or built. A Baseline run that meets the entry
  criteria and measurement thresholds is still required on the selected SHA
  without competing jobs, followed by a 1 h RC soak on the same SHA and Bun
  version in quiet conditions on the intended host. The six-cell matrix still needs to
  be bound to the chosen artifact's source. #451 remains open and
  unsigned; #459/#460 and #461 remain design-only and deferred.
- Publish, tag and dist-tag stay on HOLD. Merging these docs would
  trigger Pages and needs separate Rizky GO. Any future PR title must
  carry `[hold-merge]`. No push, PR, merge, publication, tag or deployment
  was performed.
