# Showcase: mini AI gateway (RawRoute-style)

A small OpenAI-compatible AI gateway built only from public Lugas
exports — API-key auth, a model catalog, chat completions proxied to a
**mock upstream** (JSON and SSE), per-key token budgets with
reserve/settle accounting, a typed `routeTree` client, secure-by-default
framing, a single-binary AOT build, and a paired bench against raw
`Bun.serve`.

> **Showcase, not production.** This is not the RawRoute production
> service and not a framework feature. State is in-memory, the upstream
> is an in-process mock (no provider is contacted, no provider key
> exists here), and the demo API key below is public by design. A real
> gateway needs durable storage, hashed-at-rest keys, rate limiting,
> and provider credentials managed outside the process.

## Run

```bash
bun install --frozen-lockfile          # repo root, once
bun run examples/showcase-rawroute/server.ts
# Lugas showcase gateway listening on http://127.0.0.1:3000/
```

Loopback by default. Overrides: `PORT`, `HOST` (only set `0.0.0.0` when
external access is explicitly wanted), `SHOWCASE_API_KEY`,
`SHOWCASE_BUDGET_TOKENS`.

Demo key: `sk-showcase-demo` (budget 10,000 tokens). Present it as
`Authorization: Bearer <key>` or `x-api-key: <key>` (both at once must
agree, or the request is 401). Keys are compared in constant time over
SHA-256 digests and are never echoed or logged.

```bash
KEY=sk-showcase-demo
curl -s localhost:3000/v1/models -H "authorization: Bearer $KEY"

curl -s localhost:3000/v1/chat/completions \
  -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"model":"lugas-mock-1","messages":[{"role":"user","content":"halo"}],"max_tokens":64}'

# Streaming (SSE chunks, final usage chunk, then [DONE]):
curl -sN localhost:3000/v1/chat/completions \
  -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"model":"lugas-mock-1","messages":[{"role":"user","content":"halo"}],"stream":true}'

curl -s localhost:3000/v1/usage -H "authorization: Bearer $KEY"
```

## How it works

| Piece | Where | Notes |
|---|---|---|
| Auth guard | `app.ts` `requireApiKey` | Bearer or `x-api-key`; conflicting pair → 401; `WWW-Authenticate: Bearer` |
| `GET /v1/models` | `app.ts` | `lugas-mock-1` (×1) and `lugas-mock-1-mini` (×0.5 completion weighting) |
| `POST /v1/chat/completions` | `app.ts` | Strict Zod body (unknown fields → 422); unknown model → 404 `model_not_found` |
| Mock upstream | `app.ts` `mockUpstream` | Injectable `ShowcaseUpstream` port; swap in a real provider `fetch` proxy in a real deployment |
| Budget/usage | `app.ts` ledger | Reserve `prompt + ceil(max_tokens×multiplier)` before upstream; settle without exceeding the reservation; insufficient → 429 `insufficient_quota` before any upstream work |
| Typed client | `client.ts` | `routeTree` over `AppContract<ShowcaseApp>`; SSE stays plain `fetch` (a byte stream is not a typed JSON response) |
| Security defaults | `app.ts` | `secureHeaders: true`, 64 KiB body budget (413), no CORS policy (no `Access-Control-Allow-Origin`), `/health`, redacted errors |

Responses carry `x-budget-limit-tokens` / `x-budget-remaining-tokens`;
`GET /v1/usage` returns the full per-key ledger (cumulative prompt and
completion counts saturate at `Number.MAX_SAFE_INTEGER`).

The client signal and upstream deadline are combined from the start of
upstream work. Before committing a response, an unreadable body, provider
error, or invalid completion returns a generic 502 and refunds the
reservation. A disconnect before content also refunds, even if an
adapter returns late. JSON rejects provider errors at the root or inside
choices and cancels its body reader on abort. If usage is absent from a
valid completion, the reservation is charged. SSE waits for a complete
content or terminal event; accounting joins `data:` fields across LF,
CRLF, or CR without re-encoding forwarded bytes. A complete `[DONE]`
ends the relay and settles accounting without waiting for upstream EOF;
trailing bytes are ignored. On a clean end, valid reported usage wins;
on disconnect or failure after commitment, only observed
complete content is estimated (or the reservation is refunded if there
was no content). An already-started SSE response cannot become a 502.

## Verify

```bash
bun examples/showcase-rawroute/smoke.ts        # → showcase-rawroute-SMOKE-OK
bun test examples/showcase-rawroute/showcase.test.ts
bun run examples/showcase-rawroute/client.ts   # typed walkthrough vs a running server
```

The smoke also runs in the examples gate
(`bun test tests/integration/examples/`).

## Single binary (Bun 1.5 `--compile --aot --trim`)

`--aot`/`--trim` are Bun 1.5 flags (absent in the 1.4.x baseline), so
this build runs in CI's `aot-smoke` job; locally it needs Bun 1.5.

```bash
bun build --compile --aot --trim \
  --no-compile-autoload-dotenv --no-compile-autoload-bunfig \
  --outfile dist-aot/lugas-showcase-rawroute \
  examples/showcase-rawroute/server.ts
bun run examples/showcase-rawroute/aot-smoke.ts   # spawn, check routes/SSE/413, SIGTERM
./dist-aot/lugas-showcase-rawroute                # serves on 127.0.0.1:3000
```

The autoload opt-outs keep a stray `.env`/`bunfig.toml` next to the
binary from changing its behavior.

## Bench vs raw `Bun.serve`

```bash
bun run examples/showcase-rawroute/bench.ts   # [--rounds 5] [--requests 1000]
```

Paired, same-process loopback bench: the showcase vs a hand-written
raw `Bun.serve` handler, with alternating AB/BA round order, median
req/s + p50/p95, and host labels (hostname/platform/arch/CPU/Bun version).
For JSON chat, both use the same body schema, upstream deadline, mock
`Response` construction and consumption, completion/usage checks, and
ledger. The raw arm handles routing, bearer auth, and HTTP framing
separately (for example, it omits the showcase's body budget and dual
credential checks). This compares the two implementations end to end
under a sequential loopback workload. It **does not isolate framework
overhead** and is not a publishable performance claim.
