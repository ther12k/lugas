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

## Follow-up slice: CDP lifecycle + non-blank screenshot (post-#510)

Baseline main b1499a3 (#510 merged). Gap audit weakest-first: the
browser-lane driver leaked on failure paths and the screenshot
assertion could not distinguish a painted page from a blank viewport.

Outcome (test-only, no package runtime change):
- `tests/browser/cdp.ts`: launch fails fast when the browser exits
  before reporting DevTools (was: full 60s wait), spawn/connect
  failures kill the process and remove the profile dir, socket
  error/close rejects every pending command (was: hang), sends after
  close reject immediately, `evaluateInNewPage`/`inspectPage` close
  their target on every path including attach failure, `close()` is
  idempotent with bounded waits and always removes the profile.
- `tests/browser/png.ts` (new): zero-dependency PNG decoder
  (8-bit non-interlaced gray/RGB/gray+alpha/RGBA, all five scanline
  filters) reporting distinct colours and non-background fraction;
  unsupported shapes fail closed.
- `tests/browser/fullstack.test.ts`: screenshot assertion now decodes
  pixels (dimensions = viewport, >=8 distinct colours,
  non-background > 0.05%) instead of signature+IHDR only; build /
  server / browser allocations are all inside the cleanup try.
- `tests/browser/png.test.ts`, `tests/browser/cdp-lifecycle.test.ts`
  (new): blank vs painted vs Sub/Up-filtered PNGs, truncated input;
  fake-executable/fake-DevTools lifecycle regressions (early exit,
  connect failure, socket drop, attach failure) with process/profile
  leak assertions. No real browser required for the new tests.

Acceptance mapping: Dot #510 P3 lifecycle (connect-fail leak,
early-exit wait, target leak, pending hang, close idempotency) and
P3 blank-render overclaim both closed with regression tests.

Commands/results (local, Bun 1.4.4):
- `bun test tests/browser/png.test.ts tests/browser/cdp-lifecycle.test.ts`
  10 pass / 0 fail (R2 adds connect/command deadline regressions).
- `bun test tests/browser/fullstack.test.ts tests/browser/stage-one.test.ts
  tests/browser/stage-two.test.ts` 3 skip (no local browser), 0 fail;
  real-browser proof is the exact-head CI lane.
- `tsc --noEmit`: 42 pre-existing errors from unbuilt dist types,
  none in tests/browser; CI builds first.

Known limitations: PNG decoder intentionally rejects interlaced /
palette / 16-bit screenshots (Chromium captureScreenshot emits
8-bit non-interlaced); beta.9 NOT QUALIFIED, publish/tag HOLD.

Working-tree state: branch `agent/494-cdp-lifecycle2` from b1499a3;
only the files above. Merge only on Dot+Gemini >=95 exact head +
green exact-head CI.

R2 (Dot R1 98/100 PASS, one P3): finite connect deadline (10s) and
per-command deadline (60s default; create/attach bounded by caller
timeout, target close 5s) so an open-but-silent socket disconnects
and rejects pending instead of hanging; fullstack cleanup is
all-settled + nested finally so server/distDir cleanup is attempted
even if browser.close() fails. Regression tests: hang with no
external close, never-opening socket.

Follow-up (Dot #511 P3s): total page-operation deadline +
cleanup-rejection reporting.
- `timeoutMs` in evaluateInNewPage/inspectPage now bounds the whole
  operation: every CDP command (create/attach/enable/navigate/load
  poll/evaluate/screenshot) receives only the remaining budget, so
  individually-fast commands cannot stretch past the deadline.
  Target close keeps its separate 5s bound so cleanup is attempted
  after expiry. Fullstack inspect passes explicit 45s total.
- Fullstack cleanup uses tests/browser/cleanup.ts settleCleanup:
  all tasks attempted (sync throws settle as rejections), rejections
  reported by name in an AggregateError; a primary test failure is
  rethrown unmasked, or combined with cleanup errors when both occur.
  Previously Promise.allSettled silently dropped cleanup rejections.
- Regression tests: delayed-command fake DevTools (200ms/command vs
  500ms total: fails at deadline, navigate never attempted);
  settleCleanup naming/order/all-attempted.
Commands (local, Bun 1.4.4): cdp-lifecycle+png 12 pass/0 fail;
fullstack 1 skip (no local browser; CI lane is real-browser proof);
typecheck errors only pre-existing unbuilt-dist, none in
tests/browser. Publish/tag/beta.9 HOLD.
