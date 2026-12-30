---
type: Issue Evidence Report
title: S36 Soak Smoke Qualified at 1710e380, Baseline No-Go
status: complete
tags:
  - s36
  - release
  - operations
  - evidence
---

# S36 soak Smoke qualified at `1710e380`, Baseline no-go

## Outcome

Smoke tier **qualified** on pinned SHA
`1710e3809d9f327392c63ce1164f0aefc93c3ca2` (the baseline-v5 merge,
[#566](https://github.com/ther12k/lugas/pull/566)), Bun 1.4.0, host
`kiranitrore` (Linux x86-64, 12 logical CPUs), clean detached worktree.
Baseline was **not run**: the pre-tier go/no-go failed on ambient host
activity, so per the quiet-host protocol the sequence stopped instead of
spending a tier duration on a run that cannot qualify. RC was not run.
Publish/tag/dist-tag remain HOLD (GO-2/GO-3 are owner decisions).

## Smoke measurement

Run 2026-12-30T17:41:57Z, concurrency 8, p99 budget 100 ms, max error
rate 0, unchanged `scripts/soak-baseline.ts`:

| Requests | Errors | Requests/s | p99 / budget (ms) | Max (ms) | RSS end / peak growth | Drain |
| ---: | ---: | ---: | --- | ---: | --- | ---: |
| 3,803,236 | 0 | 63,387 | 0.5 / 100 | 5.8 | +33.8 / +34.3 MiB | 0.8 ms |

The qualification record (embedded unmodified harness stdout, run
receipt with stdout SHA-256, pinned SHA/Bun/host, clean worktree) was
audited with `scripts/verify-soak-qualification.ts` at the pinned SHA:
`measurement.passed=true`, `tierVerdict.passed=true`, `qualified=true`,
exit 0. An earlier Smoke attempt the same night measured PASS
(3,289,116 requests, 0 errors, p99 0.5 ms) but its receipt timestamps
were second-truncated, so the verifier correctly rejected it
(`run-receipt-shorter-than-run`); it was preserved and rerun with
millisecond receipt timestamps rather than editing the record.

## Baseline go/no-go: NO-GO

Ambient process activity sampled by `/proc` CPU-time deltas (100% = one
core) around the Smoke window, load1 2.2-2.9 on 12 logical CPUs:

- Chrome aggregate 66-167% of one core across samples; 78% and 135% in
  two 20 s prescreens after Smoke.
- ZCode aggregate rose to 93% in the last prescreen, with dockerd 16%.
- No competing build/test/benchmark/soak lane of ours was running, but
  already-running desktop processes were materially active, not idle.

That is the same disturbance class that kept S26 Baseline/RC
unqualified. Claiming `competingLanesPaused`/`scheduledJobsPaused` and
empty disturbances for a Baseline window under this ambient load would
not be honest, so Baseline and RC remain unqualified. The qualified
Smoke record carries into a retry only on the same pinned SHA, Bun
version and host; the next attempt needs a fresh reservation and
go/no-go in a genuinely quiet window (Chrome/ZCode idle or closed by
the owner), then Baseline 600 s gated on its recorded verdict before
RC 3600 s.

## Perf counting state (#519)

Counting is 1/3: session-20261230-10 at `1710e380`, 0 blocking /
0 alert. Sessions 2 and 3 require distinct UTC days at the same
commit, so they cannot run before 2026-12-31 and 2027-01-01 UTC.
A waiter on the Oracle baseline host (Neoverse-N1, Bun 1.4.0 via
`~/.bun/bin/bun`, clean checkout pinned at `1710e380`) is armed to run
the canonical session on each of those UTC days after a load prescreen
(load1 < 1.0, retrying), archive the session JSON out of the worktree,
and restore a clean tree. Thresholds are unchanged; a session that
alerts does not count and is reported as-is.

## Acceptance mapping

- [x] Smoke qualified at pinned candidate SHA with machine-verified
      record.
- [ ] Baseline qualified — no-go on ambient activity, not run.
- [ ] RC qualified — gated on qualified Baseline, not run.
- [ ] Perf repeatability 3/3 — 1/3, sessions 2-3 armed for the next
      two UTC days.
- [ ] Publish/tag/dist-tag — HOLD, owner GO-2/GO-3.
