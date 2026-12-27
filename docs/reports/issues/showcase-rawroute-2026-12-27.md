# Showcase: mini AI gateway (`examples/showcase-rawroute`)

Date: 2026-12-27. Branch: `agent/showcase-rawroute` from `upstream/main`
`2cb205e` (ther12k/lugas). Owner approval: Rizky 2026-12-26 "Go, proses
checkout Lugas untuk slice ini" + 2026-12-27 "I think we need to use as
rawroute bun for showcase". Publish: HOLD (example only, no release).

## Baseline

No AI-gateway-shaped example existed; the catalog covered basic,
validation, auth, client, production, realworld, reference-app, etc.
RawRoute (the production gateway) is a separate service; this slice is
a showcase of that shape on Lugas, explicitly not RawRoute production
and not a framework feature. PR #514 files (root README, CHANGELOG,
llms\*, generate scripts, tests/docs/llms) were not touched.

## Outcome

`examples/showcase-rawroute/` composing only public exports:

- API-key auth guard: `Authorization: Bearer` or `x-api-key`,
  conflicting pair → 401, constant-time SHA-256 digest comparison,
  keys never echoed/logged.
- `GET /v1/models`, `POST /v1/chat/completions` proxied to an
  injectable upstream port; default is a deterministic in-process mock
  (JSON, or SSE chunks + usage chunk + `[DONE]` with `stream: true`).
  No real provider is contacted.
- `GET /v1/usage` per-key ledger; budget reserve
  (`prompt + max_tokens × model multiplier`) before upstream, settle to
  actual usage after (partial on stream disconnect), refund on upstream
  failure; insufficient budget → 429 `insufficient_quota` before any
  upstream work.
- Typed `routeTree` client over `AppContract<ShowcaseApp>`
  (`client.ts`); SSE deliberately plain `fetch`.
- Security defaults: `secureHeaders: true`, 64 KiB body budget,
  strict Zod body (unknown fields 422), no CORS policy, `/health`,
  loopback bind default in `server.ts`.
- AOT single binary: `aot-smoke.ts` + two steps added to CI's existing
  Bun 1.5 `aot-smoke` job (direct `bun build --compile --aot --trim`,
  no package.json change).
- Paired bench vs raw `Bun.serve` (`bench.ts`), host-labelled,
  AB/BA alternating, median req/s + p50/p95; local indication only.

## Files changed

Owned: `examples/showcase-rawroute/{app,client,server,smoke,showcase.test,aot-smoke,bench}.ts`,
`examples/showcase-rawroute/README.md`, this report.
Adjacent (wiring only): `examples/README.md` (catalog row + smoke
count), `tests/integration/examples/smoke-all.test.ts` (gate entry),
`.github/workflows/ci.yml` (two steps in the existing `aot-smoke` job;
protected-file edit owned by this slice, no new job/permissions).
No `src/`, `package.json`, `bun.lock`, tsconfig, or PR #514 files.

## Acceptance mapping

| Requirement | Evidence |
|---|---|
| Auth key | test: missing/wrong/conflicting 401, `x-api-key` 200, key not echoed |
| `/v1/models` | test + smoke catalog + budget headers |
| Chat proxy mock upstream SSE | test: frames, content, usage chunk, `[DONE]`, settle; JSON path too |
| Budget/usage | test: settle-to-actual, 429 before upstream (0 upstream calls), refund on 502, mini ×0.5 |
| routeTree typed client | `client.ts` + test walkthrough; typecheck green |
| Security defaults test | test: nosniff/DENY/referrer, no ACAO, strict 422, 413, 404 no leak, health |
| AOT compile smoke | local plain `--compile` binary smoke PASS; `--aot --trim` gated in CI Bun 1.5 job |
| Bench paired vs raw, host-labelled | `bench.ts` output below |

## Exact commands / results (local, Bun 1.4.4, host htch-runtime)

- `bun examples/showcase-rawroute/smoke.ts` → `showcase-rawroute-SMOKE-OK`
- `bun test examples/showcase-rawroute/showcase.test.ts` → 16 pass, 0 fail
- `bun run build && bun run typecheck` → exit 0 (root + type-performance)
- `bun build --compile --no-compile-autoload-dotenv --no-compile-autoload-bunfig
  --outfile /tmp/showcase-aot/lugas-showcase-rawroute examples/showcase-rawroute/server.ts`
  → 105 MB binary; `aot-smoke.ts` against it → PASS (loopback, routes,
  SSE, usage, 413, SIGTERM exit 0). `--aot/--trim` do not exist in
  Bun 1.4.4; the real AOT build is CI's Bun 1.5 `aot-smoke` job.
- `bun run examples/showcase-rawroute/bench.ts --rounds 5 --requests 1000`
  (host=htch-runtime, linux x64, AMD EPYC 9D25 x4, bun=1.4.4, sequential
  loopback, AB/BA; raw twin does the same digest auth, strict
  validation, reservation/settle, hashing, and headers):
  Current run (2026-12-27 13:20 WIB, host load 6.76/5.75/5.62 on
  4 CPUs): `GET /v1/models` lugas median 9205 req/s p50 0.062ms vs
  raw 11774 req/s p50 0.076ms (ratio 0.782);
  `POST /v1/chat/completions` lugas 6119 req/s p50 0.084ms vs raw
  12207 req/s p50 0.061ms (ratio 0.501). Historical runs under
  different load gave ratios 0.587–0.886; absolute req/s swings with
  shared-host load, p50 stays in the same band. Local overhead
  indication only — not a performance claim.
- `bun run verify` → exit 0 locally at round 1 (build, typecheck,
  typecheck:type-performance, test 1372 pass / 0 fail across 169 files,
  consumers 15 pass, docs, diff, agent-docs llms/full; perf-gate SKIP
  development mode). Exact-head CI at round 3 confirmed 1377 passing
  tests (showcase suite grew 10 → 16 across review rounds) with all
  11 jobs green; CI re-runs the full gate at every head.

## Security considerations

Demo key is public by design and labelled as such everywhere; env
override supported. No provider credentials exist in the example.
Upstream errors are redacted to a generic 502 (test asserts internal
detail absent). Stream accounting settles exactly once across
flush/cancel/error paths. Reservation prevents concurrent requests
from overdrawing a key's budget (single-process ledger).

## Known limitations / deferred

- In-memory ledger/keys; no persistence, rate limiting, or key
  management — showcase scope, stated in README/app header.
- Token counts are chars/4 estimates; mock usage is deterministic.
- Bench is sequential loopback in one process; no concurrency sweep.
- Real-provider upstream adapter is the documented swap point, not
  implemented (would need provider credentials — owner decision).

## Review rounds

- Round 1 Astra High (Pi ACP, verified ccs/gpt-6.3-astra high) @
  `a5f8af9`: **74/100 FAIL** — invalid upstream usage corrupting
  accounting, pre-content stream failure billed as success, bench
  workload inequivalence, typed-client claim overstated, aot-smoke env
  inheritance. All fixed with regression tests (12 pass) and bench
  rerun; delta re-review at the new head.
- Round 2 Astra High @ `abcc85c`: **82/100 FAIL** — `usage: null`
  leaked reservation, heartbeat/role-only frames committed the
  stream, bench validation parity incomplete. All fixed with
  regression + parity tests; delta re-review at new head.
- Round 3 Astra High @ `d68d10e`: **86/100 FAIL** — incomplete SSE
  events (no blank-line delimiter) still committed, bench evidence
  stale in report/artifact, raw bench `messages:[null]` 500. Fixed:
  event-delimited commitment, evidence refreshed (current vs
  historical), null-message guard + parity case (16 pass).
- Dot + Gemini mailbox briefs posted (full diff round 1, delta
  round 2); verdicts pending at last check — posted is not a verdict.

## Working-tree state

Branch `agent/showcase-rawroute`; PR to ther12k/lugas `main`.
Review gate: Dot + Gemini/Astra ≥95 at exact head + CI green before
auto-merge; publish HOLD.
