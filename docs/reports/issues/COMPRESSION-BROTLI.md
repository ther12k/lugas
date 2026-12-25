---
type: Report
title: Compression brotli (ADR-0033 amendment)
status: current
tags:
- report
- compression
---

# Compression brotli — evidence

Baseline: `main` 7c3ae47 (beta.9 packet merged; publish HOLD by owner).
Outcome: `compression.encodings` accepts `"br"` via the runtime's built-in
`node:zlib` brotli — zero dependencies, ADR-0033 revisit trigger. Default
remains `["gzip", "deflate"]`; brotli is explicit opt-in
(`encodings: ["br", "gzip"]`), quality 5 for dynamic responses.

## Files changed

- `src/internal/compression.ts` (owned) — br codec, negotiation rewrite
  (q-values, `q=0` exclusion, `*` wildcard for unlisted encodings, q ties by
  configured server order, duplicate encodings deduped), identity passthrough
  when encoding would not shrink the body, stale handler `Content-Length`
  dropped on encoded responses.
- `src/core/app.ts` (adjacent comment only).
- `tests/compression/compression.test.ts` — 5 new tests: br never selected by
  default config; br wire round-trip via `decompress:false` +
  `brotliDecompressSync`, smaller than gzip, declared length matches wire;
  q-beats-order / tie-by-order / wildcard / `*;q=0`; stale Content-Length;
  incompressible passthrough. Invalid-config case now `["zstd"]`.
- `scripts/bench-compression.ts` — paired interleaved bench, median, host-labelled.
- `docs/compression.md`, `docs/api-reference.md`,
  `docs/okf/decisions/0033-compression-etag.md` (amendment),
  `examples/compression/app.ts` (br opt-in demo).

## Acceptance mapping

- Explicit opt-in: default config test proves `br, gzip` request still gets gzip.
- Threshold/content-type allowlist/Vary/SSE/already-encoded/small skips:
  unchanged ADR-0033 behavior, existing tests green.
- Negotiation correctness: q, wildcard, tie-break tests above.
- No double-encode, no SSE buffering: existing structural tests green.

## Bench (paired, median of 15 interleaved rounds)

Host: AMD EPYC 9D25 x4, bun 1.4.4 (local; CI runs the pinned baseline).
`bun run scripts/bench-compression.ts`:

| payload | identity | gzip | br-q5 | br-q11 |
|---|---|---|---|---|
| json-100rows | 12570 B | 1874 B / 0.077 ms | 1543 B / 0.212 ms | 1322 B / 24.0 ms |
| json-1000rows | 128572 B | 18401 B / 1.500 ms | 13963 B / 2.212 ms | 9988 B / 318 ms |
| html-table | 17552 B | 2058 B / 0.209 ms | 1057 B / 0.344 ms | 1057 B / 26.3 ms |

br-q5: 18–49% smaller than gzip at ~1.5–2.8× encode CPU. q11 rejected for
dynamic responses (~100× CPU). No cross-host or Bun-1.5 speedup claim made.

## Security considerations

Compression of responses reflecting secrets alongside attacker-controlled
input is a BREACH-class risk; it stays explicit opt-in per app (and brotli
additionally opt-in per encoding list). SSE/pre-encoded/ranged skips
unchanged. Encode is synchronous and bounded by the already-buffered body;
minSize + compressible-type allowlist unchanged.

## Limitations / deferred

- Zstd not wired. Streaming compression still non-goal (SSE excluded).
- `identity;q=0` with no acceptable encoding still passes through identity
  (pre-existing; a 406 contract needs its own decision).
- HEAD responses follow the same pipeline as GET (pre-existing).

## Verification

- `bun test tests/compression/compression.test.ts` — 32 pass.
- Full `bun run verify` + exact-head CI recorded on the PR.
- Publish/tag/dist-tag: HOLD (owner gate, unchanged).
