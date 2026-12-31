---
type: Guide
title: Operational Baseline
status: current
tags:
- guide
- operations
- lifecycle
- evidence
---

# Operational baseline

This is the minimum operational baseline for the Bun HTTP listener. It
records what the repository already exercises and defines the next soak
runs. It does not certify a production deployment.

## Evidence inventory

| Area | Existing evidence |
| --- | --- |
| Health, readiness and shutdown | The [deployment runbook](./production.md#deployment-runbook) lists the starting, ready, draining, stopped and failed-startup states, including why exit 0 can still mean disposal was withheld. The [lifecycle suite](../tests/lifecycle/lifecycle.test.ts) checks the init traffic gate, rollback, in-flight and tracked work, and deadline-limited disposal. |
| Deployment behavior | The opt-in [container deployment smoke suite](../tests/lifecycle/deployment-smoke.test.ts) drives SIGTERM for clean drain and for a held SSE stream, and checks failed startup exits non-zero and rolls back. The [deployment failure suite](../tests/lifecycle/deployment-failures.test.ts) checks connection refusal during shutdown, SSE cleanup and the limit of cancellation for uncooperative handlers. |
| Repeated lifecycle | The [production lifecycle qualification suite](../tests/lifecycle/production-lifecycle-qualification.test.ts) tests 100 serve/shutdown cycles, disposal and signal-listener counts, deadline edge cases, and connection behavior after rejected uploads. Repeated teardown is not sustained traffic. |
| Secure defaults | The [production guide](./production.md#secure-headers) documents the opt-in pipeline headers and native bypasses. The [production suite](../tests/production/production.test.ts) covers health and secure headers. |
| Performance | The [performance-gates guide](./performance-gates.md#baseline-host-history) and [v4 calibration report](./reports/issues/494-oracle-baseline-v4.md) identify the Oracle Linux ARM64 Neoverse-N1 baseline on Bun 1.4.0. [Measurement conditions](./performance-gates.md#measurement-conditions) require a quiet host: no concurrent builds, tests, soaks or other significant load during performance qualification. |
| Current observability | [Structured logging](./logging.md) documents the opt-in scalar entry contract, access logs and request IDs; [telemetry](./telemetry.md) documents the start/end hooks, tracked-work boundary and application-owned OpenTelemetry recipe. See the [logging](../tests/logging/logging.test.ts) and [telemetry](../tests/telemetry/telemetry.test.ts) suites. The soak uses neither integration. |

## Open gaps

- The [S19 laptop runs](./reports/issues/S19-baseline-soak-matrix.md)
  passed Smoke (60 s) and met the Baseline-duration (10 min) measurement
  thresholds at clean `7d91b25e` on Bun 1.4.0, both at concurrency 8.
  Competing lanes were active, so the Baseline entry criteria were not
  fully met. The measurement pass does not qualify the Baseline tier;
  an uncontended Baseline run on the selected SHA is still required.
  The later [S24 preflight](./reports/issues/S24-soak-preflight.md)
  met the 10 min and 1 h measurement thresholds at clean `15c2ab3`
  on Bun 1.4.0. The host was not quiet, so neither tier qualified.
  [S26](./reports/issues/S26-beta10-quiet-soak.md) passed local Smoke
  and met the measurement thresholds for all three runs at the beta.10
  integration merge `9894bc6` on Bun 1.4.0. Competing activity during Baseline
  prevented tier qualification; RC lacked a qualified Baseline and
  a documented quiet hour. Still need an uncontended Baseline and
  a quiet RC on the intended host, on the same selected SHA and Bun
  version. Publish, tag and dist-tag remain on HOLD (separate GO-2
  and GO-3 decisions); [#451](https://github.com/ther12k/lugas/issues/451)
  remains unsigned.
  The [S15 Smoke](./reports/issues/S15-stable-dossier.md#soak-smoke)
  at `c5cb786` is historical; the [S14 laptop check](./reports/issues/S14-operational-baseline.md#local-smoke)
  was an execution check, not a completed tier.
- Performance repeatability qualification is incomplete:
  [#519 is at 0/3 counting sessions](./reports/issues/519-repeatability-s10.md).
  The soak below cannot increment that count.
- [Observability Level 2](./okf/decisions/0042-observability-level2.md) and
  [structural service adapter expansion](./okf/decisions/0043-structural-service-adapter-contract.md)
  are design-only. Implementation is blocked until stable 0.1.0 closure,
  their respective prerequisites, and explicit owner dispatch.

## Soak plan

Run the [source harness](../scripts/soak-baseline.ts) at concurrency **8**
for all three tiers. It drives real HTTP against an ephemeral IPv4 loopback
listener with `health` and `secureHeaders` enabled. Each ten dispatched
requests are 20% `GET /health`, 20% `GET /ready`, 40% `GET /json`,
10% framework `GET /missing` (expected 404), and 10% `POST /echo`
(fixed synthetic text, 1 KiB listener body ceiling). All other expected
statuses are 200. Requests have a 2 s client timeout. No new requests are
started after the load window, and outstanding requests settle before the
explicit lifecycle shutdown call.

These are proposed operational tripwires, not measured baselines or service
SLOs. A pass requires all thresholds in the row and all five paths exercised.
RSS growth is measured relative to `rss.startBytes` (1 MiB = 1,048,576 bytes).

| Tier | Entry criteria | Duration | Error rate | p99 | RSS growth bound | Drain |
| --- | --- | ---: | ---: | ---: | --- | --- |
| Smoke | Local checkout of the intended revision and a supported Bun runtime | 60 s | 0 | <= 100 ms | end <= 128 MiB above start; peak <= 192 MiB above start | Clean outcome, <= 10 s |
| Baseline | Smoke passed; record a pinned commit, Bun version and host, with enough time to run without competing jobs | 10 min | 0 | <= 50 ms | end <= 128 MiB above start; peak <= 192 MiB above start | Clean outcome, <= 10 s |
| Release candidate | Baseline passed for the same candidate SHA and Bun version; reserve and record quiet conditions on the intended host | 1 h | 0 | <= 50 ms | end <= 128 MiB above start; peak <= 192 MiB above start | Clean outcome, <= 10 s |

For a release-candidate soak, apply the [quiet-host rules](./performance-gates.md#measurement-conditions)
before starting and do not overlap with benchmark qualification. Record and
rerun a disturbed measurement; do not relax thresholds to rescue it.

### Quiet-host qualification protocol

Three attempts met measurement thresholds without qualifying the Baseline or
RC tier. [S19](./reports/issues/S19-baseline-soak-matrix.md): the Baseline
duration met thresholds under competing lanes and no RC was run.
[S24](./reports/issues/S24-soak-preflight.md): the completed longer runs met
thresholds on a host that was not quiet, and the first RC attempt was
interrupted. [S26](./reports/issues/S26-beta10-quiet-soak.md): Baseline had
dispatcher-observed contention, RC bursts were unattributed and a quiet hour
was not established, and RC ran after an unqualified Baseline. A measurement
pass is therefore not a tier pass. The next Baseline/RC attempt must make the
quiet condition auditable before, during and after the run, without changing
any threshold above and without inventing a load-average cutoff, which the
[quiet-host rules](./performance-gates.md#measurement-conditions) do not
define:

1. **Freeze and reserve.** Pin one SHA and Bun version for the whole
   Smoke -> Baseline -> RC sequence, reserve a single window long enough for
   all three tiers plus rerun slack, and record the reservation (host, window,
   SHA, Bun version) before starting. No merge, build, test, benchmark or
   other soak runs on that host during the window; a docs-only evidence merge
   afterwards moves `main` but does not move the measured SHA, and the next
   sequence re-runs Smoke on its own pinned SHA instead of inheriting an
   earlier Smoke from a different SHA.
2. **Go/no-go before every tier.** Immediately before Baseline and again
   before RC, record a quiet-host go/no-go: competing lanes and scheduled
   jobs paused for the window, ambient load, and the processes already
   running. Already-running processes can disturb a tier by becoming active;
   idle desktop/browser processes recorded at go/no-go are part of the
   baseline condition only while they stay idle.
3. **Gate sequentially on a recorded verdict.** Launch the next tier only
   after a recorded **Qualified** verdict for the previous tier. A failed,
   interrupted, inconclusive or disturbed attempt stops the sequence
   regardless of harness exit status; preserve the record and rerun in a new
   reserved window with a fresh reservation and go/no-go. A prior qualified
   prerequisite carries into the retry only with the same pinned SHA, Bun
   version and intended host; otherwise restart at Smoke. Never spend the
   next tier's duration on a run that cannot qualify.
4. **Attribute load for the full window.** Alongside the roughly 30 s
   load-average samples, keep timestamped process-activity records covering
   the whole window, including short-lived jobs, distinguishing the soak and
   its monitor from competing CPU or I/O activity. Snapshots only at start,
   peak and exit are not enough: a burst between snapshots, unexplained
   significant activity, or a gap in monitoring leaves the tier **not
   qualified**, however good the measurement looks.
5. **Verdict separately.** The evidence record states two verdicts per tier:
   the measurement verdict (thresholds, errors, p99, RSS, drain) and the
   tier verdict (entry criteria met for the full window, with the
   reservation, go/no-go, process records and any disturbance named). Tier
   qualification requires both; a disturbed window is preserved and rerun,
   never rescued by relaxing thresholds or by arguing from a passing p99.

```sh
bun run scripts/soak-baseline.ts --duration-seconds 60 --concurrency 8 --max-error-rate 0 --p99-budget-ms 100
```

Use `600` or `3600` seconds and `--p99-budget-ms 50` for the longer
tiers. The matching environment keys are `SOAK_DURATION_SECONDS`,
`SOAK_CONCURRENCY`, `SOAK_MAX_ERROR_RATE`, and `SOAK_P99_BUDGET_MS`.
Flags override valid environment values. Duration and concurrency are
integers capped at 3600 and 64 respectively. Error rate is a fraction in
`[0, 1]`, defaulting to zero; p99 is optional, `> 0` and `<= 60000` ms.
Invalid input fails before the listener starts.

## Evidence record

Keep the unmodified stdout JSON (`kind: "lugas-soak-baseline"`,
`schemaVersion: 1`) alongside the command, exit code, tier, Git SHA and
worktree state, host identity, OS/kernel, architecture, CPU, memory, Bun
version, and before/after load and quiet-host notes. Include the RSS deltas
and the tier verdict. The harness enforces the error-rate, p99 (when set)
and drain checks; the reviewer checks the workload counts, RSS bounds and
host conditions. Preserve failed runs as well.

Audit each tier record before claiming qualification with
`bun run scripts/verify-soak-qualification.ts <record.json>`. The record
(`kind: "lugas-soak-qualification"`, `schemaVersion: 1`) embeds the
unmodified harness stdout object as `soak`, plus `tier`, pinned `gitSha`,
`bunVersion`, `host` and `worktreeClean`; Baseline and RC also carry the
`reservation`, pre-tier `goNoGo`, the previous tier's full embedded
qualification record as `previousTier.record`, and full-window
`processRecords` with timestamped `samples` from the protocol above, plus
the claimed `verdicts: { measurement, tier }` (both required). The verifier
recomputes both verdicts fail-closed: actual elapsed duration (at
least the tier duration and, by explicit fail-closed policy shared
with the harness thresholds, at most the 2 s request timeout beyond
it — workers dispatch only before the deadline, so a longer window
dilutes the workload instead of sustaining it, and a
scheduling-delayed settlement past the bound fails closed rather
than qualifying) and workload
counter consistency (samples, attempted, expected, statuses and per-path
counts must agree, and the per-path counts must equal the harness's
deterministic ten-request dispatch cycle for the attempted total — the
mix is not a proportion the record may choose), the exact harness key
shape (the soak object and its nested runtime, config, requests,
latency, RSS, shutdown, shutdown-outcome and thresholds objects carry
exactly the keys the harness emits; an extra key is not unmodified
stdout, however consistent the known fields are), runtime identity
(the soak `runtime.bunVersion` and the envelope `bunVersion` must be a
semver string of the shape `Bun.version` emits within the supported
`>=1.4.0 <1.6.0` range, and `runtime.platform`/`runtime.arch` must be
a native target Bun ships for that range (Linux/macOS/Windows/FreeBSD/
experimental Android on x64/arm64) — a consistently repeated
placeholder or a Node-style identity Bun never emits is not evidence
of a Bun run), latency histogram shape
(the emitted method, 0.25 ms bucket width and 1,000 ms overflow
threshold are fixed; overflow samples exist exactly when the max
reaches the overflow bucket, a percentile whose nearest rank lands in
overflow reports the exact max, and every other percentile is a bucket
upper bound or the exact max), the harness constants (1 s RSS sampling,
10 s drain deadline, process uptime covering the actual measured load
window plus the recorded shutdown), tier
concurrency/error/p99/RSS/drain bounds, all five
paths, reservation coverage (the reservation itself recorded before the run
started), a fresh pre-tier go/no-go recorded after the reservation and
after the previous tier's recorded finish, no more than 30 minutes
before the tier starts, with competing lanes and scheduled jobs both
recorded paused, process-sample gaps computed over the real run
interval including settling and drain, and the embedded previous record
re-verified recursively on the same SHA, Bun version and host, completed
before this tier started. Every record also carries a `runReceipt`
(command, exit code, SHA, host, actual start/finish, the original harness
stdout and its SHA-256, recomputed and payload-matched by the verifier)
binding the measurement to the executed checkout; the recorded capture end
is the authority for reservation coverage, declared coverage and
prerequisite non-overlap, and Baseline/RC process samples
carry per-process CPU activity plus short-lived exited processes through a
recorded `captureEnd` covering readiness, settling and drain. The verifier
checks that this evidence is complete and internally consistent. Every
record timestamp must be ISO-8601 with an explicit offset (`Z` or
`+hh:mm`): offset-less or locale timestamps are rejected, because their
meaning depends on the auditing host's timezone, and calendar fields
must exist (e.g. February 30 is rejected, not normalized to March 2). The go/no-go must name
at least one already-running process. Attributing
recorded activity as competing or ambient remains the reviewer's judgement,
recorded in `disturbances`/`unexplainedActivity`. It exits non-zero unless
the tier is qualified. It defines no load-average cutoff; ambient load is
recorded for the reviewer, and any recorded disturbance or unexplained
activity leaves the tier not qualified.

- Each attempt gets one latency sample through response-body consumption
  or failure. The 0.25 ms histogram uses 4,000 regular buckets and one
  overflow bucket (1,000 ms and up). Percentiles are nearest-rank upper
  bounds, capped by the exact max; a rank in overflow reports the max.
- Status counts are observed response headers. Fetch, timeout and body-read
  failures count as network errors; other completed responses with a
  mismatched status count as unexpected statuses. Throughput is expected
  completed responses per second over the load window including time to
  settle its last requests, excluding shutdown.
- RSS is for the single server and load-generator process together, sampled
  at start, once per second, and after shutdown. The sampled peak can miss
  brief spikes. Shutdown records elapsed time and the lifecycle outcome,
  not just the process exit code.

## What this does not prove

Loopback soak evidence cannot qualify performance, replace quiet baseline-host
archives or demonstrate adapter conformance. Laptop results are not
baseline-host numbers. This small, same-process workload does not model
real deployments, TLS or proxy behavior, active-stream drain, external
dependencies, response-content conformance, or telemetry exporters. Passing
the RSS bound does not prove the absence of leaks or authorize a release.
