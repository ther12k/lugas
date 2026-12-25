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
- `tests/compression/compression.test.ts` — 6 new tests: br never selected by
  default config; br wire round-trip via `decompress:false` +
  `brotliDecompressSync`, smaller than gzip, declared length matches wire;
  q-beats-order / tie-by-order / wildcard / `*;q=0`; stale Content-Length;
  incompressible passthrough; identity-refused (`identity;q=0` and
  `*;q=0, gzip`) still owes the negotiated coding. Invalid-config `["zstd"]`.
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

## Bench (paired interleaved, rotating codec order, elapsed-time median of 15 rounds)

Host: AMD EPYC 9D25 x4, bun 1.4.4 (local; CI runs the pinned baseline).
`bun run scripts/bench-compression.ts`:

| payload | identity | gzip | br-q5 | br-q11 |
|---|---|---|---|---|
| json-100rows | 12570 B | 1874 B / 0.166 ms | 1543 B / 0.645 ms | 1322 B / 25.3 ms |
| json-1000rows | 128572 B | 18401 B / 1.456 ms | 13963 B / 3.023 ms | 9988 B / 599 ms |
| html-table | 17552 B | 2058 B / 0.230 ms | 1057 B / 0.395 ms | 1057 B / 61.0 ms |

br-q5: 18–49% smaller than gzip at ~1.7–3.9× elapsed encode time on this
shared host (wall-clock medians, not CPU accounting; small-payload ratios
are noise-sensitive). q11 rejected for dynamic responses (40–200× q5 elapsed). No cross-host or Bun-1.5 speedup claim made.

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

- `bun test tests/compression/compression.test.ts` — 33 pass.
- Full `bun run verify` + exact-head CI recorded on the PR.
- Publish/tag/dist-tag: HOLD (owner gate, unchanged).
