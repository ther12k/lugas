---
type: Issue Evidence Report
title: S24 Exact-Main Soak Preflight
status: complete
tags:
- s24
- release
- operations
- evidence
---

# S24 exact-main soak preflight

## Baseline and outcome

Both attempts ran from the clean laptop checkout at
`~/Workspace/lugas-codex/repo` on `main` at
`15c2ab391141b18c2656e66d20d74ae0db1e94f1`, the S23
[#547 merge](https://github.com/ther12k/lugas/pull/547). The first parent
is `56044517dd7e6f913ddd8819d9004150041847ab` and the second parent is
`fb0be0df6dbb9f527f7146a3d541087643b63e3e`. The runner metadata records
the clean tree before both attempts and after attempt 2. Before editing,
`git status --porcelain=v1 --branch` showed only
`## agent/s24-soak-preflight`, and `git show -s --format='%H %P %s' HEAD main`
confirmed both refs at that merge with those parents.

**Measurement PASS for all five completed runs; no tier qualification
claimed.** The Smoke PASS labels are measurements too. Baseline and RC
qualification remain outstanding because the host did not meet the quiet
conditions for those tiers. The first RC attempt was disturbed by a laptop
shutdown and has no harness verdict. This is measured preflight, not a
CI/compatibility/Pages binding refresh or beta.10 qualification. No
candidate was selected or built.

## Method and cleanup

The laptop was `kiranitrore`, Linux x86-64, with 12 logical CPUs and
15,696 MiB total memory in both `meta-before.txt` files. The runners
used `~/.bun/bin/bun` (Bun 1.4.0) and the unchanged
[`scripts/soak-baseline.ts`](../../../scripts/soak-baseline.ts). Each
run used concurrency 8 and `--max-error-rate 0`, with the tier-specific
p99 budget below. The runners advanced to each longer tier on exit 0;
that check alone does not establish the tier entry criteria.

```sh
~/.bun/bin/bun run scripts/soak-baseline.ts --duration-seconds 60 --concurrency 8 --max-error-rate 0 --p99-budget-ms 100
~/.bun/bin/bun run scripts/soak-baseline.ts --duration-seconds 600 --concurrency 8 --max-error-rate 0 --p99-budget-ms 50
~/.bun/bin/bun run scripts/soak-baseline.ts --duration-seconds 3600 --concurrency 8 --max-error-rate 0 --p99-budget-ms 50
```

Sources: `~/Workspace/lugas-soak-preflight-20261229/` for attempt 1
and its `attempt2/` subdirectory for attempt 2. The commands, times,
endpoint load averages, exit codes and runtime facts come from the
local `run.sh`, `status.txt`, `meta-*.txt`, `*.exit` and stdout JSON
files. Cleanup, the shutdown/reboot timing and untimestamped load
samples are dispatcher observations.

Before attempt 1, the dispatcher removed stale `/tmp/pip-unpack-ufsx9teu`
(2.6G, Dec 27) and `shot*.xwd` files older than two days. Free disk space
went from 6.5G to 9.2G; post-reboot metadata shows 15G free at the start
of attempt 2.

## Attempt 1: kernel 6.8.0-149-generic

Times below are on 2026-12-29 WIB (UTC+07:00). Start and end loads are
1-minute averages from the corresponding `status.txt`.

| Run | Start (WIB) | Exit and measurement | Requests | Errors | p99 / budget (ms) | Max (ms) | Load start to end |
| --- | --- | --- | ---: | ---: | --- | ---: | --- |
| Smoke60 | 19:18:12 | 0, PASS | 3,303,942 | 0 | 0.5 / 100 | 5.34 | 2.91 to 2.78 |
| Baseline600 | 19:19:12 | 0, PASS; tier not qualified | 31,766,823 | 0 | 0.5 / 50 | 9.97 | 2.78 to 3.31 |
| RC3600 | 19:29:12 | Disturbed; no exit record or harness verdict | N/A | N/A | N/A | N/A | 3.31 to unrecorded |

The laptop shut down around 20:02, killing RC3600, and rebooted around
20:10 into kernel `6.8.0-163-generic`. Attempt 1 `rc3600.json` is
empty (0 bytes); there is no JSON result or completion record. This is
neither a pass nor a failure of the harness.

## Attempt 2: kernel 6.8.0-163-generic

The runner started at 20:16:18 WIB and recorded completion at 21:27:18 WIB.

| Run | Start (WIB) | Exit and measurement | Requests | Errors | p99 / budget (ms) | Max (ms) | Load start to end |
| --- | --- | --- | ---: | ---: | --- | ---: | --- |
| Smoke60 | 20:16:18 | 0, PASS | 1,367,938 | 0 | 1.5 / 100 | 18.93 | 1.56 to 2.92 |
| Baseline600 | 20:17:18 | 0, PASS; tier not qualified | 8,781,717 | 0 | 2 / 50 | 83.84 | 2.92 to 6.46 |
| RC3600 | 20:27:18 | 0, PASS; tier not qualified | 65,955,151 | 0 | 2 / 50 | 50.13 | 6.46 to 3.61 |

Competing lanes resumed after reboot and the 12-CPU host was not quiet.
The dispatcher observed the 1-minute load reach 7.34 during
Baseline600. Dispatcher-observed 1-minute load samples during RC3600
were 6.82, 5.95, 9.98, 2.90 and 4.77, without recorded timestamps.
These observations are separate from the start/end samples in
`status.txt`. The 50 ms budget applies to p99, not the maximum.

## RSS, workload and drain

All five completed runs reported `thresholds.passed=true`, zero network
errors and zero unexpected statuses, and exercised all five paths
(`/health`, `/ready`, `/json`, `/missing` with expected 404, and `/echo`).
End and sampled peak RSS stayed within the [soak plan](../../operational-baseline.md#soak-plan)
bounds of +128 MiB and +192 MiB respectively. The deltas are relative to
start RSS (1 MiB = 1,048,576 bytes).

| Attempt and run | End RSS growth (MiB) | Sampled peak RSS growth (MiB) | Shutdown (ms) |
| --- | ---: | ---: | ---: |
| 1 / Smoke60 | +35.32 | +36.44 | 10.12 |
| 1 / Baseline600 | +35.15 | +36.32 | 0.97 |
| 2 / Smoke60 | +30.95 | +32.30 | 1.60 |
| 2 / Baseline600 | +27.21 | +32.01 | 3.21 |
| 2 / RC3600 | +32.54 | +34.02 | 1.62 |

Attempt 1 Smoke60 RSS started at 34,471,936 bytes and ended at
71,503,872 bytes. Attempt 2 RC3600 RSS started at 34,078,720 bytes,
ended at 68,194,304 bytes and peaked at 69,754,880 bytes. All completed
runs closed connections, completed tracked work and disposal, and
reported cooperative shutdown with no deadline expiry or disposal failures.

## Unmodified stdout JSON

### Attempt 1: Smoke60

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T12:18:12.629Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":60,"concurrency":8,"p99BudgetMs":100,"maxErrorRate":0},"durationMs":60000.17566,"uptimeSeconds":60.054198942,"requests":{"attempted":3303942,"expected":3303942,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":2973548,"404":330394},"attemptsByPath":{"/health":660789,"/ready":660788,"/json":1321577,"/missing":330394,"/echo":330394}},"throughputRps":55065.53878645761,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":3303942,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.25,"p95Ms":0.5,"p99Ms":0.5,"maxMs":5.335823999999995},"rss":{"startBytes":34471936,"endBytes":71503872,"peakBytes":72683520,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":10.11878599999909,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

### Attempt 1: Baseline600

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T12:19:12.698Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":600,"concurrency":8,"p99BudgetMs":50,"maxErrorRate":0},"durationMs":600000.19947,"uptimeSeconds":600.039822878,"requests":{"attempted":31766823,"expected":31766823,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":28590141,"404":3176682},"attemptsByPath":{"/health":6353365,"/ready":6353365,"/json":12706729,"/missing":3176682,"/echo":3176682}},"throughputRps":52944.68739853868,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":31766823,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.25,"p95Ms":0.5,"p99Ms":0.5,"maxMs":9.974994999996852},"rss":{"startBytes":35258368,"endBytes":72118272,"peakBytes":73338880,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":0.966744999983348,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

### Attempt 2: Smoke60

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T13:16:18.649Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":60,"concurrency":8,"p99BudgetMs":100,"maxErrorRate":0},"durationMs":60000.228139,"uptimeSeconds":60.241177446,"requests":{"attempted":1367938,"expected":1367938,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":1231144,"404":136794},"attemptsByPath":{"/health":273588,"/ready":273587,"/json":547175,"/missing":136794,"/echo":136794}},"throughputRps":22798.879978105346,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":1367938,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.5,"p95Ms":0.75,"p99Ms":1.5,"maxMs":18.934765999999996},"rss":{"startBytes":38363136,"endBytes":70811648,"peakBytes":72228864,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":1.5973709999962011,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

### Attempt 2: Baseline600

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T13:17:18.737Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":600,"concurrency":8,"p99BudgetMs":50,"maxErrorRate":0},"durationMs":600000.4130650001,"uptimeSeconds":600.0571365049999,"requests":{"attempted":8781717,"expected":8781717,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":7903545,"404":878172},"attemptsByPath":{"/health":1756344,"/ready":1756343,"/json":3512687,"/missing":878172,"/echo":878171}},"throughputRps":14636.184923840456,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":8781717,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.5,"p95Ms":1.25,"p99Ms":2,"maxMs":83.84172299999045},"rss":{"startBytes":38535168,"endBytes":67072000,"peakBytes":72101888,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":3.208368999999948,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

### Attempt 2: RC3600

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T13:27:18.890Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":3600,"concurrency":8,"p99BudgetMs":50,"maxErrorRate":0},"durationMs":3600000.183154,"uptimeSeconds":3600.10316946,"requests":{"attempted":65955151,"expected":65955151,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":59359636,"404":6595515},"attemptsByPath":{"/health":13191031,"/ready":13191030,"/json":26382060,"/missing":6595515,"/echo":6595515}},"throughputRps":18320.87434568294,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":65955151,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.5,"p95Ms":1,"p99Ms":2,"maxMs":50.131376000121236},"rss":{"startBytes":34078720,"endBytes":68194304,"peakBytes":69754880,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":1.6221369998529553,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [S24 evidence](./S24-soak-preflight.md) | Owned | Records both attempts, the interrupted 1 h run, all five completed stdout records, and the distinction between meeting the measurements and tier qualification. |
| [Stable dossier](../../stable-dossier.md#s24-soak-preflight) | Adjacent | Records S23 as merged and links the S24 preflight; quiet-host qualification remains outstanding. Historical workflow results remain at their original SHAs. |
| [Operational baseline](../../operational-baseline.md#open-gaps) | Adjacent | Replaces the stale statement that the 1 h duration had not been run; preserves the tier entry criteria. |

No source, API, dependencies, scripts, release packets or security
controls changed. No guide inventory entries changed: the dossier is
excluded and nested issue reports are outside the inventory.

## Verification

Local doc checks used Bun 1.4.0 with
`$HOME/.bun/bin:$HOME/.local/bin:$PATH` on `PATH`. No installs, builds
or soak reruns were needed.

| Command | Result |
| --- | --- |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0; `llms.txt is up to date`; no regeneration. |
| `git diff --check` and `git diff --cached --check` | Exit 0; no output. |

The five stdout payloads were inserted directly from the local files as
bytes. A Bun buffer comparison of each fenced payload against its source
file checked equality including the final newline. The precommit index
contained only the three listed docs on `agent/s24-soak-preflight`.

## Limits and handoff

- The [operational baseline](../../operational-baseline.md#what-this-does-not-prove)
  defines the limits: same-process client and server over IPv4 loopback,
  combined sampled RSS and shutdown after requests settle. This does not
  model TLS or proxies, active-stream drain, external dependencies,
  response-content conformance or telemetry exporters. It is not leak
  proof, a security qualification, a production SLO or release
  performance evidence.
- Only one host and Bun 1.4.0 were exercised. The kernel and competing
  workload changed across the reboot; the attempts are not a controlled
  pair. The host was not quiet. Run Baseline without competing jobs and
  RC in quiet conditions on the intended host, on the same selected SHA
  and Bun version, before claiming qualification.
- No candidate was selected and beta.10 remains on HOLD. [#519](https://github.com/ther12k/lugas/issues/519)
  remains at **0/3**; these runs do not count. [#451](https://github.com/ther12k/lugas/issues/451)
  remains open and unsigned. Publish, tag and dist-tag remain on **HOLD**.
- This docs-only evidence does not authorize a merge or deployment. The
  dispatcher gate95 requires Astra final review, Dot review and CI on
  the exact PR head before the standing auto-merge and Pages rule applies.
