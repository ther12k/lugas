---
type: Issue Evidence Report
title: S14 Operational Baseline Evidence
status: complete
tags:
- operations
- soak
- s14
---

# S14 Operational Baseline Evidence

## Baseline And Outcome

- Repository: `ther12k/lugas`; worktree branch: `agent/s14-operational-baseline`.
  Base `main` / `HEAD` before edits:
  `04ab9693ca4c9b2c90c8af8a5e3cec90fb459a6e` (S13, PR #537).
  `git status --short --branch` returned only `## agent/s14-operational-baseline`.
- Added a source-only loopback harness and the operational evidence inventory
  and tier plan. The recorded run is a local check of the harness. No
  operational tier, performance repeatability session, or release gate is
  discharged by it. #519 remains at 0/3.

## Files And Acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [`scripts/soak-baseline.ts`](../../../scripts/soak-baseline.ts) | Owned | Capped duration/concurrency, fail-closed flags and environment, fixed HTTP mix, bounded latency histogram, RSS, error/p99 gates, explicit lifecycle shutdown outcome, one stdout JSON record and human stderr. |
| [`tests/unit/soak-baseline.test.ts`](../../../tests/unit/soak-baseline.test.ts) | Owned | Validation, histogram nearest rank, threshold pass/fail, CLI rejection, and a one-second loopback run at concurrency 2. |
| [`docs/operational-baseline.md`](../../operational-baseline.md) | Owned | Links to existing evidence, gaps and design holds, 60 s / 10 min / 1 h tier plan, exit criteria, and record format. |
| `docs/reports/issues/S14-operational-baseline.md` | Owned | Actual local results, red proof and limitations. |
| [`llms.txt`](../../../llms.txt) | Adjacent, generated | Only the new dossier line added. |

There are no `src/`, protected-file, package, dependency, or workflow
edits; no pending exports. No installation, builds or release artifacts.

## Verification

Commands below used `PATH="$HOME/.bun/bin:$PATH"` and Bun
`1.4.0` (`34cbb9a40`). Each soak ran separately from the test commands.

| Command | Result |
| --- | --- |
| `bun test tests/unit/soak-baseline.test.ts -t 'thresholds accept equality'` (temporary perturbation) | Exit 1: 0 pass, 5 filtered out, 1 fail, 1 expect() call. Expected `[]`, received `["error-rate"]`. |
| `bun test tests/unit/soak-baseline.test.ts` (restored) | Exit 0: 6 pass, 0 fail, 60 expect() calls. Ran 6 tests across 1 file. |
| `bun test tests/docs` | Exit 0: 34 pass, 0 fail, 97 expect() calls. Ran 34 tests across 4 files. |
| `bun run verify:docs` | Exit 0: `verify:docs passed: 0 error(s), 0 warning(s)` (OKF bundle). |
| `bun run scripts/generate-llms.ts` / `bun run scripts/generate-llms.ts --check` | Exit 0 for both; exactly one new inventory line, `llms.txt is up to date`. |
| `bun run scripts/soak-baseline.ts --duration-seconds 5 --concurrency 2 --max-error-rate 0 --p99-budget-ms 100` | Exit 0: `Soak PASS: 29026 attempts, 0 errors, 5805.0 rps, p99 1.250 ms, drain 3.5 ms` |
| `bun run scripts/soak-baseline.ts --duration-seconds 1 --concurrency 1 --p99-budget-ms 0.000001` | Exit 1: `Soak FAIL: 2789 attempts, 0 errors, 2783.4 rps, p99 1.250 ms, drain 3.2 ms (p99-budget)`. JSON had `thresholds.passed: false` and `failures: ["p99-budget"]`; drain was clean. |
| `bun run typecheck` | Not attempted per scope: `node_modules/.bin/tsc: missing`, `node_modules/@types/bun: missing`, `dist: missing`, `tsc: not on PATH`. `package.json` invokes `tsc --noEmit` and `tsconfig.json` requires `@types/bun`. |
| `git diff --check` / `git diff --cached --check` / `git diff --cached --stat` | Reviewed for whitespace and scope: five files listed above, no source or stray files. |

Red proof: temporarily changed the error-rate comparison from `>` to
`>=`. With the observed rate exactly equal to the configured limit,
the focused test rejected the unintended failure. The original operator
was restored before the full targeted run and the CLI smoke. The test
expectations were unchanged.

## Local Smoke

**Local laptop, not qualification.** Acer Nitro ANV15-51, Ubuntu 22.04.5
LTS / Linux `6.8.0-149-generic`, x64 Intel Core i5-13420H (12 logical
CPUs, 15,696 MiB visible RAM), Bun 1.4.0. Source was the base SHA above
with the uncommitted S14 edits, no `src/` edits. Quiet-host conditions
were not established. This 5 s / concurrency 2 sanity check is not the
60 s / concurrency 8 tier.

```json
{
  "schemaVersion": 1,
  "kind": "lugas-soak-baseline",
  "startedAt": "2026-12-29T06:33:44.302Z",
  "runtime": { "bunVersion": "1.4.0", "platform": "linux", "arch": "x64" },
  "config": { "durationSeconds": 5, "concurrency": 2, "p99BudgetMs": 100, "maxErrorRate": 0 },
  "durationMs": 5000.134801,
  "uptimeSeconds": 5.133439006,
  "requests": {
    "attempted": 29026, "expected": 29026, "errors": 0, "errorRate": 0,
    "networkErrors": 0, "unexpectedStatuses": 0, "statuses": { "200": 26123, "404": 2903 },
    "attemptsByPath": { "/health": 5805, "/ready": 5805, "/json": 11611, "/missing": 2903, "/echo": 2902 }
  },
  "throughputRps": 5805.04349486637,
  "latency": {
    "method": "nearest-rank-histogram-upper-bound", "samples": 29026,
    "bucketWidthMs": 0.25, "overflowAtMs": 1000, "overflowSamples": 0,
    "p50Ms": 0.5, "p95Ms": 0.75, "p99Ms": 1.25, "maxMs": 10.623716000000059
  },
  "rss": { "startBytes": 37076992, "endBytes": 66625536, "peakBytes": 66625536, "intervalMs": 1000 },
  "shutdown": {
    "deadlineMs": 10000, "durationMs": 3.528849999999693,
    "outcome": {
      "connectionsClosed": true, "trackedWorkCompleted": true, "disposalCompleted": true,
      "cooperated": true, "deadlineExpired": false, "disposalFailures": []
    }
  },
  "thresholds": { "passed": true, "failures": [] }
}
```

## Limits And Handoff

- Assumptions and security: the default target is a synthetic, same-process
  HTTP listener on `127.0.0.1` with an ephemeral port, not a shared
  deployment. The CLI excludes loopback from Bun's environment proxy and
  disables redirect following. The echo sends synthetic text and accepts
  at most 1 KiB at the transport; evidence includes no bodies or request
  headers. Run locally without unrelated loopback traffic.
- All counted latency is client wall time, and RSS is sampled across both
  client and server. Workers finish before the explicit shutdown call:
  a clean outcome is not evidence for SIGTERM with active requests or
  stream cleanup. The dossier links existing tests for those cases.
- Deferred: all three planned tiers, full repo gate, candidate
  qualification and #519 repeatability evidence. Adapter and
  observability expansion remain design-only.
- Working tree at handoff: only the five listed files are intended for
  commit; mutations used for red proof and local output are not artifacts.
- No dependency or shared-file merge prerequisite. **HOLD:** merge and
  the resulting Pages deployment need separate owner GO. Publishing and
  tagging remain on HOLD.
