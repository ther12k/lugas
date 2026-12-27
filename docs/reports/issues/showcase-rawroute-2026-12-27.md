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

PR #515 follow-up baseline: clean head `7726ea65b13889548c81bc4eef5362a31fb15ee7`
with 16 showcase tests passing on Bun 1.4.4. Astra High scored it **52/100 HOLD**:
unreadable upstream bodies leaked reservations, error envelopes could bill,
pre-content disconnects did not abort upstream, SSE accounting was line-based,
and the bench attributed differences in gateway work to framework overhead.

Fix round 2 baseline: `b9afb62e51011e2b15d156ea1b1eb5791f358b78`,
Astra delta **70/100 HOLD**. The new loopback tests reproduced an HTTP 200
for the JSON choice error, forwarded post-`[DONE]` usage, the 9-token
fallback on the open SSE transport, and continuing JSON pulls after 502.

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
  actual usage after (estimated observed content on stream disconnect),
  refund on pre-commit failure or disconnect before content; insufficient
  budget → 429 `insufficient_quota` before upstream work.
- Typed `routeTree` client over `AppContract<ShowcaseApp>`
  (`client.ts`); SSE deliberately plain `fetch`.
- Security defaults: `secureHeaders: true`, 64 KiB body budget,
  strict Zod body (unknown fields 422), no CORS policy, `/health`,
  loopback bind default in `server.ts`.
- AOT single binary: `aot-smoke.ts` + two steps added to CI's existing
  Bun 1.5 `aot-smoke` job (direct `bun build --compile --aot --trim`,
  no package.json change).
- Paired bench vs raw `Bun.serve` (`bench.ts`), host-labelled,
  AB/BA alternating, median req/s + p50/p95. Both arms now share
  chat validation, deadline, mock `Response` creation and consumption,
  completion/usage checks, and ledger logic. HTTP framing, auth and
  security handling still differ; this is an end-to-end implementation
  comparison, not isolated framework overhead.

## Files changed

Owned: `examples/showcase-rawroute/{app,client,server,smoke,showcase.test,aot-smoke,bench}.ts`,
`examples/showcase-rawroute/README.md`, this report.
Adjacent (wiring only): `examples/README.md` (catalog row + smoke
count), `tests/integration/examples/smoke-all.test.ts` (gate entry),
`.github/workflows/ci.yml` (two steps in the existing `aot-smoke` job;
protected-file edit owned by this slice, no new job/permissions).
No `src/`, `package.json`, `bun.lock`, tsconfig, or PR #514 files.

The #515 follow-up changes only `examples/showcase-rawroute/{app,bench,showcase.test,upstream}.ts`,
`examples/showcase-rawroute/README.md`, and this report. `upstream.ts` is
new and contains cancellation, upstream validation and SSE relay helpers.
No new dependencies or CI wiring changes. Fix round 2 touches only
`examples/showcase-rawroute/{app,upstream,showcase.test}.ts`, the showcase
README, and this report.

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
| Bench paired vs raw, host-labelled | Both arms use one deadline and the same upstream JSON reader once per benchmark chat; completion and budget header match |
| Unreadable stream initialization | Consumed and locked bodies each return a redacted 502 on a 72-token key, restore the full budget, and allow a successful retry |
| Provider errors / invalid completions | Empty and invalid JSON, JSON errors (even with plausible choices), SSE error event/envelope and invalid finish all return redacted 502s with no debit before commit |
| Disconnect / deadline | Loopback disconnect during acquisition refunds before a noncooperative adapter returns; a late body is cancelled. Disconnect and deadline during a role-only prefix cancel the reader and refund. Post-commit disconnect charges 10 tokens for the observed partial content |
| SSE event accounting | Multiline content charges 10, multiline usage charges 13, CR and mixed line endings work, split UTF-8 and line endings preserve bytes. Malformed multiline SSE cannot commit |
| Safe cumulative counts | Three reports of `Number.MAX_SAFE_INTEGER` saturate both counters without exceeding any reservation |
| JSON choice-level provider error | HTTP 200 upstream envelope with `error`, null assistant content and `finish_reason: "stop"` becomes a redacted 502; zero tokens charged, 72 remaining |
| SSE `[DONE]` finality | The 8+1 report settles at 9 tokens (63 remaining); the trailing 8+64 report is not forwarded or counted, including in the same chunk. An 8+5 report settles at 13 (59 remaining) when the transport stays open, without aborting on the deadline |
| JSON cancellation | At a 50 ms deadline the gateway cancels its owned reader and returns the redacted 502 with all 72 tokens restored without waiting for adapter cleanup. Pull count is unchanged after 150 ms; split UTF-8 still decodes correctly |
| Truncated SSE EOF | Content + 8+64 usage report then EOF without `[DONE]` settles partial content at 10 tokens, not the reported 72; EOF is not a clean terminal |

## Fix round 2 verification (local, Bun 1.4.4)

- `bun test examples/showcase-rawroute/showcase.test.ts` → 48 pass, 0 fail, 285 assertions.
- `bun examples/showcase-rawroute/smoke.ts` → `showcase-rawroute-SMOKE-OK`.
- `bun run typecheck` → exit 0 (root and type-performance).
- `bun run verify:docs` → 0 errors, 0 warnings; `git diff --check` → exit 0.
- `bun run examples/showcase-rawroute/bench.ts --rounds 2 --requests 100`
  → `BENCH-OK` (functional check only; end-to-end label preserved).

## Prior follow-up commands / results (`b9afb62`, Bun 1.4.4, host htch-runtime)

- `bun examples/showcase-rawroute/smoke.ts` → `showcase-rawroute-SMOKE-OK`
- `bun test examples/showcase-rawroute/showcase.test.ts` → 39 pass, 0 fail.
- `bun test tests/integration/examples/` → 15 pass, 0 fail.
- `bun run build && bun run typecheck` → exit 0 (root + type-performance).
- `bun run verify:docs` and `git diff --check` → exit 0.
- `bun build --compile --no-compile-autoload-dotenv --no-compile-autoload-bunfig --outfile /tmp/lugas-showcase-515.yYKLF1/lugas-showcase-rawroute examples/showcase-rawroute/server.ts`
  and `bun run examples/showcase-rawroute/aot-smoke.ts /tmp/lugas-showcase-515.yYKLF1/lugas-showcase-rawroute`
  → plain binary smoke PASS (loopback, routes, SSE, usage, 413, SIGTERM).
  Bun 1.5 `--aot --trim` was not run locally.
- `bun run examples/showcase-rawroute/bench.ts --rounds 5 --requests 1000`
  → `BENCH-OK`. Host `htch-runtime`, Linux x64, AMD EPYC 9D25 (4
  visible CPUs), Bun 1.4.4; sequential loopback, alternating AB/BA.
  New timings replace prior incomparable numbers:

  | Route | Lugas median req/s; p50 / p95 | Raw median req/s; p50 / p95 | Lugas/raw req/s |
  |---|---:|---:|---:|
  | `GET /v1/models` | 12,158; 0.064 / 0.155 ms | 15,593; 0.054 / 0.127 ms | 0.780 |
  | `POST /v1/chat/completions` | 6,596; 0.102 / 0.297 ms | 8,000; 0.079 / 0.247 ms | 0.825 |

The full `bun run verify` and 11 green CI jobs reported in earlier rounds
are historical, not verification of this follow-up.

## Security considerations

Demo key is public by design and labelled as such everywhere; env
override supported. No provider credentials exist in the example.
Before commitment, upstream failures produce a generic 502 with no
provider detail. After HTTP 200 starts, a parser or read failure closes
the stream and settles observed content once; the parser drops the chunk
that completes a detected error event, but cannot retract bytes already
sent. Streaming observes complete events; accepted bytes are forwarded
without re-encoding. A CR completes the terminal event even when no
following LF is ready; the relay does not wait for a delayed LF. The
client signal and upstream timeout cover acquisition and body reads.
Reservation prevents concurrent requests
from overdrawing a key's budget (single-process ledger).

## Known limitations / deferred

- In-memory ledger/keys; no persistence, rate limiting, or key
  management — showcase scope, stated in README/app header.
- Token counts are chars/4 estimates; mock usage is deterministic.
- No provider-specific compatibility beyond the showcase's chat envelopes;
  cancellation cannot stop work in an adapter that ignores its signal,
  but the gateway stops waiting and discards late responses.
- Bench is sequential loopback in one process; no concurrency sweep or
  isolated framework-overhead measurement.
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
- Astra High @ `7726ea6`: **52/100 HOLD**. This follow-up addresses
  all five findings plus counter saturation with local regressions.
- Astra delta @ `b9afb62`: **70/100 HOLD**. Fix round 2 covers the
  three findings above with loopback regressions. No new independent
  verdict or exact-head CI on this local revision.

## Working-tree state

Branch `agent/showcase-rawroute`; PR #515 targets ther12k/lugas `main`.
Follow-up is local only; no push, merge, publish, tag, or deploy.
Exact-head re-review and CI remain pending; publish/tag/deploy HOLD.
