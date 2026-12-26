# #494 — Validated POST text fast path + fullstack real-browser qualification

## Baseline
- Base: `upstream/main` 0ebbc602 (#509 merged; #493 native body fast
  path, #499 single-chunk copy, and #508 typecheck split already landed).
- Issue #494 profile (2026-12-20): bounded reader 4.82us/op vs
  `req.json()` 1.59us/op; typecheck budget host-bound. Both original
  halves landed before this slice; remaining validated-POST cost was the
  `arrayBuffer()` + manual `TextDecoder` decode on the transport-framed
  JSON path.
- Re-profile 2026-12-26, shared VM (load ~4.4-5.6), Bun 1.4.4, 90B JSON
  payload, synthetic in-process Requests, interleaved median of 15
  rounds x 2000 iters (NOT qualification, host-bound, Request
  construction included in every arm): `req.json` 2.19us/op,
  `text()`+parse 2.42, `arrayBuffer()`+decode+parse 2.62,
  `parseJsonBody` transport-framed 5.29, bounded 6.11.
- Fullstack reference (#505) had loopback typed-flow proof only; the
  page itself had never run in a real browser (muse-anak gated slice
  4e1a9c85, blocker 79566186: no push/PR authorization proven for
  muse-anak, so B-bot is sole writer; coordination mailbox 40f52e92).

## Outcome
1. `src/internal/body-budget.ts` — new `readBodyText` for the JSON
   parser. Small transport-framed bodies (plain-decimal Content-Length,
   no Transfer-Encoding, declared length at most
   floor((budget - 3) / 3)) decode via the platform `request.text()`
   instead of `arrayBuffer()` + manual decode. Larger declared bodies
   keep the exact-byte `arrayBuffer()` path; chunked / no-CL /
   non-decimal CL / TE / synthetic requests keep the bounded counting
   reader. Multipart still reads exact bytes via `readBodyBytes`.
2. `src/internal/parse-json-body.ts` — uses `readBodyText`; empty,
   whitespace, malformed, BOM, and invalid-UTF-8 semantics unchanged.
3. `tests/browser/cdp.ts` — `inspectPage`: emulated viewport,
   screenshot capture, console/exception capture, network
   response/failure capture over the existing zero-dependency CDP
   driver. Network-source log entries are excluded from console
   errors (they duplicate `responseReceived`, including expected
   typed-error statuses); network is asserted separately.
4. `tests/browser/fullstack.test.ts` — repeatable real-browser
   qualification of `examples/fullstack`: desktop 1280x800 and mobile
   390x844, page form submit runs create -> fetch -> patch -> list ->
   typed 404/422 -> delete, `/assets/browser.js` 200, API status
   sequence [201, 200, 200, 200, 404, 422, 204], zero console errors,
   zero failed requests, screenshot PNG dimensions equal the viewport.
   Skips without a browser; `LUGAS_REQUIRE_BROWSER=1` fails instead.

## Files changed
- Owned: `src/internal/body-budget.ts`,
  `src/internal/parse-json-body.ts`,
  `tests/security/body-fastpath.test.ts`, `tests/browser/cdp.ts`,
  `tests/browser/fullstack.test.ts` (new), this report.
- Adjacent: none. No protected/shared files, no new dependencies,
  zero runtime deps unchanged.

## Assumptions
- Transport-framed means accepted by a Bun listener, so wire framing
  bounds the stream by the declared Content-Length (SEC-001 model,
  unchanged). The text threshold proof does not rely on that alone:
  each decoded UTF-16 code unit accounts for at most 3 received UTF-8
  bytes plus at most 3 BOM bytes, so a decode longer than
  floor((budget - 3) / 3) proves received bytes above budget and fails
  closed; a decode at or below it proves received bytes within budget.

## Acceptance mapping
- Micro after patch, same bench/host/method: `parseJsonBody`
  transport-framed median 3.93us/op (was 5.29), bounded 5.67 (was
  6.11, noise), `req.json` 2.02, `text()`+parse 2.11,
  `arrayBuffer()`+decode+parse 2.38. Directional only; shared VM,
  no qualification claim.
- HTTP validated benchmark (`BENCH_DURATION_MS=1000
  LUGAS_BENCH_NO_ARCHIVE=1 bun run scripts/benchmark-validated.ts`)
  before: raw median 17309 rps, lugas 10215; after: raw 22055,
  lugas 14805. Run-to-run spread on this host exceeds the delta;
  recorded as a smoke signal, not a perf claim.
- Real browser: Chrome for Testing 160.0.8195.19 headless via
  `LUGAS_BROWSER_EXECUTABLE`, `LUGAS_REQUIRE_BROWSER=1 bun test
  tests/browser/fullstack.test.ts` -> 1 pass, 35 expect() calls.
  Desktop and mobile screenshots captured and visually inspected
  (heading, form, completed flow output); local evidence
  `fullstack-desktop.png` sha256 4fe63aa3..., `fullstack-mobile.png`
  sha256 afaddfcb... (agent evidence dir, not committed).
- SEC-001 contract unchanged: see Security considerations and the
  body-fastpath/body-budgets suites below.

## Exact commands / results
- `bun test tests/security/body-fastpath.test.ts
  tests/security/body-budgets.test.ts tests/security/json-parser.test.ts
  tests/integration/json-parser.test.ts` -> 46 pass, 0 fail.
- `LUGAS_REQUIRE_BROWSER=1 LUGAS_BROWSER_EXECUTABLE=<chrome>
  bun test tests/browser/fullstack.test.ts` -> 1 pass, 0 fail.
- `LUGAS_REQUIRE_BROWSER=1 LUGAS_BROWSER_EXECUTABLE=<chrome>
  bun test tests/browser/stage-one.test.ts tests/browser/stage-two.test.ts`
  -> 2 pass, 0 fail (existing lane unbroken by the CDP extension).
- Full exact-head CI is the merge evidence.

## Security considerations
SEC-001 unchanged: Content-Length above budget refuses pre-read (413);
chunked/no-CL/TE/non-decimal/synthetic still counted while streaming
with cancel on exceed; synthetic Content-Length is never trusted; the
understated-Content-Length backstop still refuses (existing test, now
also covering the text path); per-listener ceiling and route override
fold into the same effective budget before either path. The text path
adds no new trust: it is reachable only under the same transport
framing proof as the arrayBuffer path, and its threshold makes the
budget backstop exact as proven above. Invalid UTF-8 still decodes to
U+FFFD and malformed JSON still returns the redacted 400 problem.

## Known limitations / deferred
- Bodies declared above floor((budget - 3) / 3) keep the
  arrayBuffer()+decode path; the bounded reader's per-chunk async hop
  remains for chunked/synthetic shapes.
- Browser qualification covers Chromium-family headless only; no
  Firefox/WebKit lane, matching the recorded compatibility boundary.
  CI runners without a browser skip the test unless
  `LUGAS_REQUIRE_BROWSER=1` is set for that lane.
- beta.9 remains NOT QUALIFIED; publish/tag/dist-tag/deploy HOLD.
  Typecheck budget value/scope unchanged (#508).

## Dependency / merge notes
Independent of parked #438. One writer (B-bot); muse-anak coordinated
read-only via mailbox 40f52e92, no parallel edit/push. Merge only on
Dot+Gemini >=95 exact head + green exact-head CI.

## Working-tree state
Branch `agent/494-validated-post-browser-qualification` from 0ebbc602;
only the files above.
