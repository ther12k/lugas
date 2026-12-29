---
type: Issue Evidence Report
title: S26 Beta.10 Quiet-Host Soak Attempt
status: complete
tags:
- s26
- release
- operations
- evidence
---

# S26 beta.10 quiet-host soak attempt

## Baseline and outcome

The dispatcher ran all three durations from clean `main` in
`~/Workspace/lugas-codex/repo` at `9894bc6e2422300f9db80d18b3e44c714c4347d4`,
the [#549 integration merge](https://github.com/ther12k/lugas/pull/549).
The start and finish records show that exact SHA and only the
`## main...origin/main` status header. The measured merge is not
`1b124feb62504152d10b43a8ec0814e79330f3af`, the GO-1 source used for the
[S25 candidate rehearsal and soak](./S25-beta10-cut.md). These results
apply to the measured source revision, not to packaged bytes or a stable
candidate. Before branching for S26, `git status --porcelain=v2 --branch
--untracked-files=all` showed clean `main` at the same full SHA.

**Measurement PASS for all three runs. Smoke passed its local tier on the
measured revision; Baseline and RC tiers did NOT qualify.** The Baseline
window had competing activity. RC did not have a qualified Baseline as
its prerequisite, and quiet conditions were not established for the
full hour.

## Method and sources

The host was `kiranitrore`, Linux x86-64, kernel `6.8.0-163-generic`,
Intel Core i5-13420H (12 logical CPUs), with 15,696 MiB total RAM.
The runner used Bun 1.4.0 from `~/.bun/bin/bun` and the unchanged
[`scripts/soak-baseline.ts`](../../../scripts/soak-baseline.ts).
`run.sh` ran these commands sequentially; neither exit status nor tier
qualification gated the next command.

```sh
~/.bun/bin/bun run scripts/soak-baseline.ts --duration-seconds 60 --concurrency 8 --max-error-rate 0 --p99-budget-ms 100
~/.bun/bin/bun run scripts/soak-baseline.ts --duration-seconds 600 --concurrency 8 --max-error-rate 0 --p99-budget-ms 50
~/.bun/bin/bun run scripts/soak-baseline.ts --duration-seconds 3600 --concurrency 8 --max-error-rate 0 --p99-budget-ms 50
```

Sources: `~/Workspace/lugas-codex/soak-beta10-20261230/`. `meta.txt`
records host facts and the pre-run checkout and load; `progress.log`
records run boundaries, exit statuses and the final checkout; `load.log`
samples `/proc/loadavg` roughly every 30 s. `run.sh` records the commands,
and the three `*.json` and `*.stderr` pairs contain the harness outputs.

## Measurements

Times are on 2026-12-30 WIB (UTC+07:00). Rates are rounded to the
nearest request per second; maximum latency is descriptive, not the
p99 budget.

| Run | Start to end (WIB) | Exit and measurement | Requests | Errors | Requests/s | p99 / budget (ms) | Max (ms) | RSS end / sampled peak growth (MiB) | Drain (ms) |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | --- | ---: |
| Smoke60 | 04:47:55 to 04:48:55 | 0, PASS | 3,569,602 | 0 | 59,493 | 0.5 / 100 | 4.90 | +35.34 / +35.59 | 0.70 |
| Baseline600 | 04:48:55 to 04:58:55 | 0, PASS | 29,768,751 | 0 | 49,615 | 0.5 / 50 | 18.53 | +34.72 / +37.21 | 1.01 |
| RC3600 | 04:58:55 to 05:58:55 | 0, PASS | 170,831,706 | 0 | 47,453 | 0.5 / 50 | 19.84 | +32.82 / +35.99 | 0.91 |

All runs exercised `/health`, `/ready`, `/json`, `/missing` (expected
404) and `/echo`. Each reported `thresholds.passed=true`, zero network
errors and zero unexpected statuses. The sampled RSS deltas are relative
to start (1 MiB = 1,048,576 bytes) and within the +128 MiB end and
+192 MiB peak bounds. Connections closed, tracked work and disposal
completed, and all shutdowns were cooperative without deadline expiry
or disposal failures, within the 10 s drain bound.

## Host conditions and tier verdict

The pre-Smoke ambient load1 was 1.84 on the 12-logical-CPU host.
The following load1 summaries include every `load.log` sample from
the `progress.log` start through end timestamp, inclusive. Samples
on shared boundaries appear in both windows. The RC exit load is from
`progress.log`; the last RC sample in `load.log` was at 05:58:26 WIB.

| Run | Load1 at start to exit (`progress.log`) | Samples | Sampled min / median / max (`load.log`) |
| --- | --- | ---: | --- |
| Smoke60 | 1.84 to 2.70 | 3 | 1.84 / 2.37 / 2.70 |
| Baseline600 | 2.70 to 3.50 | 21 | 2.70 / 4.16 / 6.79 |
| RC3600 | 3.50 to 3.50 | 120 | 2.25 / 3.175 (~3.18) / 5.43 |

The sampled Baseline peak was at 04:54:25 WIB; the RC peak was at
05:01:55 WIB. The samples measure aggregate host load, including the
soak itself, and do not identify processes. Separately, the dispatcher
observed 86-92% CPU idle in pre-run samples, with no competing builds,
tests or soaks; desktop, Codex and Chrome processes were present and
mostly idle at that point. The dispatcher estimated the soak used about
1.9 cores, observed brief competing dotnet/Chrome activity around
04:54 WIB during Baseline, and noted brief bursts around 05:01 WIB during
RC without establishing which processes caused the latter.

- **Smoke qualified on `9894bc6`:** The clean intended checkout and
  supported Bun runtime met the local entry criteria, and the 60 s
  measurement passed.
- **Baseline not qualified:** The 10 min measurement passed, but the
  observed competing activity means the window did not meet the
  [soak plan's](../../operational-baseline.md#soak-plan) requirement to
  run without competing jobs.
- **RC not qualified:** The 1 h measurement passed without a qualified
  Baseline on the same SHA and Bun version, and the record does not
  establish a quiet hour on the intended host under the
  [quiet-host rules](../../performance-gates.md#measurement-conditions).
  These rules do not define a load1 cutoff; neither the recorded peaks
  nor the passing measurements can substitute for the entry criteria.

For context, [S24 attempt 2](./S24-soak-preflight.md#attempt-2-kernel-680-163-generic)
measured about 18,321 req/s in RC3600 with dispatcher-observed load1 up to
9.98. [S25](./S25-beta10-cut.md)
measured about 26,646 req/s in Baseline600 on the GO-1 source and did not
run RC3600. Neither historical run qualified its tier. These are
different runs and revisions, not a controlled comparison or evidence
of a performance change.

## Unmodified stdout JSON

### Smoke60

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T21:47:55.840Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":60,"concurrency":8,"p99BudgetMs":100,"maxErrorRate":0},"durationMs":60000.129764,"uptimeSeconds":60.072821644,"requests":{"attempted":3569602,"expected":3569602,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":3212642,"404":356960},"attemptsByPath":{"/health":713921,"/ready":713920,"/json":1427841,"/missing":356960,"/echo":356960}},"throughputRps":59493.23799865774,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":3569602,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.25,"p95Ms":0.25,"p99Ms":0.5,"maxMs":4.902306999999993},"rss":{"startBytes":34734080,"endBytes":71794688,"peakBytes":72056832,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":0.7006320000000414,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

### Baseline600

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T21:48:55.874Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":600,"concurrency":8,"p99BudgetMs":50,"maxErrorRate":0},"durationMs":600000.178489,"uptimeSeconds":600.02381737,"requests":{"attempted":29768751,"expected":29768751,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":26791876,"404":2976875},"attemptsByPath":{"/health":5953751,"/ready":5953750,"/json":11907500,"/missing":2976875,"/echo":2976875}},"throughputRps":49614.570240574954,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":29768751,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.25,"p95Ms":0.5,"p99Ms":0.5,"maxMs":18.528576000011526},"rss":{"startBytes":35389440,"endBytes":71794688,"peakBytes":74412032,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":1.0138039999874309,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

### RC3600

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T21:58:55.937Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":3600,"concurrency":8,"p99BudgetMs":50,"maxErrorRate":0},"durationMs":3600000.150428,"uptimeSeconds":3600.040355572,"requests":{"attempted":170831706,"expected":170831706,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":153748535,"404":17083171},"attemptsByPath":{"/health":34166341,"/ready":34166341,"/json":68332683,"/missing":17083171,"/echo":17083170}},"throughputRps":47453.249683806265,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":170831706,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.25,"p95Ms":0.5,"p99Ms":0.5,"maxMs":19.838457999750972},"rss":{"startBytes":35782656,"endBytes":70201344,"peakBytes":73519104,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":0.9094449998810887,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [S26 evidence](./S26-beta10-quiet-soak.md) | Owned | Records exact measured SHA, runtime, commands, host evidence, unmodified stdout and separate measurement and tier verdicts. |
| [Stable dossier](../../stable-dossier.md#s26-beta10-soak) | Adjacent | Records S26 against the #549 merge, preserves the earlier evidence, and keeps open obligations and HOLD visible. |
| [Operational baseline](../../operational-baseline.md#open-gaps) | Adjacent | Updates outstanding soak evidence and required reruns without changing thresholds or entry criteria. |

No source, API, dependencies, scripts, release packets or security
controls changed. No installs, builds or soak reruns were performed
for this documentation change.

## Verification

Local checks used Bun 1.4.0 with
`$HOME/.bun/bin:$HOME/.local/bin:$PATH` on `PATH`.

| Command | Result |
| --- | --- |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0; `llms.txt is up to date`; no regeneration. |
| `git diff --check` and `git diff --cached --check` | Both exit 0; no output. |

A Bun `Buffer.equals` comparison checked each fenced stdout payload
against its raw file, including the trailing newline: Smoke60 1,135
bytes, Baseline600 1,147 bytes, RC3600 1,160 bytes, all identical.
At review handoff, `agent/s26-beta10-quiet-soak` still points to
`9894bc6e2422300f9db80d18b3e44c714c4347d4`. Only the three listed docs
are staged; there are no unstaged or untracked changes.

## Limits and handoff

- This is a single-host IPv4 loopback workload with client and server
  in one process and combined, sampled RSS. Drain starts after requests
  settle. It does not establish leak freedom, security qualification,
  real deployment behavior, a production SLO, or release performance.
  See [operational baseline limits](../../operational-baseline.md#what-this-does-not-prove).
- For tier qualification, first establish Smoke on the selected revision
  (S26's pass is on `9894bc6` with Bun 1.4.0). Run the 10 min Baseline
  without competing jobs, then the 1 h RC on the same selected SHA and
  Bun version under reserved, recorded quiet conditions on the intended
  host. Do not overlap benchmark qualification. Preserve and rerun
  disturbed measurements without relaxing thresholds.
- [#519](https://github.com/ther12k/lugas/issues/519) remains at **0/3**;
  these laptop soaks do not count. [#451](https://github.com/ther12k/lugas/issues/451)
  remains open and **unsigned**. Adapters and Observability Level 2
  remain design-only. Publish, tag and dist-tag remain on **HOLD**;
  GO-2 (preflight, tag and staging publish) and GO-3 (dist-tag promotion)
  are separate owner decisions.
- This report does not authorize merge or deployment. Before the
  standing auto-merge and Pages rule applies, the dispatcher requires
  Astra final review, Dot review and CI at the exact PR head (gate95).
