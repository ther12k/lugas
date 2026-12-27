# #519 — benchmark-plain equivalence protocol

Baseline: upstream main 2cb205e. ChatGPT review P0: raw comparison non-equivalent, async/param unmeasured.

## Outcome
- `scripts/benchmark-plain.ts`: raw control is now a `Bun.serve` routes table
  (same paths/bodies/headers/status as Lugas app; native routing both sides;
  404 fallback only for unmatched). Previously raw was catch-all `fetch`
  answering any path with no routing.
- Scenarios measured both sides: plain-static, plain-json, plain-async,
  plain-params (`/params/42`). Async/params handlers existed in Lugas app but
  were never measured; no raw equivalents existed.
- Exact-body contracts (`bodyEquals`) replace substring markers in scenarios;
  `bodyIncludes` kept for existing contract tests.
- `assertRoutingEquivalence()` probe before measurement: unknown path must
  404 on both sides (old raw control answered 200).
- Archive env records `protocol: equivalent-routes-v2 (#519)...`.
- Prior plain-static/plain-json overhead numbers from the old protocol are
  non-equivalent and superseded; do not cite them. Repeatability sessions
  (#519) must use this protocol. No new perf claim is made here: the short
  smoke run below is protocol validation only, host-noisy, not archived.

## Files changed (owned)
- scripts/benchmark-plain.ts
- tests/unit/benchmark-validity.test.ts (equivalence tests; sabotage literal
  updated to bodyEquals + replacement asserted)
- docs/reports/issues/519-benchmark-equivalence.md (this file)
Disjoint from PR #514/#515/#520/#521 files.

## Acceptance mapping (#519 added acceptance 2026-12-27)
- [x] Raw routes-table equivalent handlers static/json/async/params
- [x] Async + param measured both sides, summary + archive
- [x] Exact body assertion; wrong body/status aborts
- [x] Old numbers marked superseded (here + script header); repeatability pending >=3 sessions
- [ ] Bun version = declared baseline per run (env.bunVersion recorded; baseline decision is #522)

## Commands/results
- `BENCH_DURATION_MS=120 LUGAS_BENCH_NO_ARCHIVE=1 bun run scripts/benchmark-plain.ts` — 4 scenarios x 2 frameworks x 5 runs, summary printed, archive skipped. Bun 1.4.4 local.
- `bun test tests/unit/benchmark-validity.test.ts -t equivalence...` — 6 pass.
- `bun run build && bun run typecheck` — pass.
- Full verify/CI: exact-head CI on PR.

## Limitations / deferred
- Short smoke numbers are not evidence; >=3-session repeatability still open in #519.
- Validated-POST/streaming/CRUD scenarios remain #519/#494 scope.
- Publish HOLD. Merge only Dot+Gemini/Astra >=95 exact head + CI green.

## Astra R1 (82/100 FAIL, 3 P2) fix round
- Raw server now development:false + GET-only /static (POST /static 404 both sides, probed).
- /json vs /async bodies distinct (kind field) so wrong-route samples fail exact contract.
- Overhead summary archived in results.json `summary[]`, not only printed.
