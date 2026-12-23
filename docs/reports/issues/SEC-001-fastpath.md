# SEC-001 body native fast path + schema assert cache

Baseline: fork main `091d5ed`. Profiling (2026-12-20): bounded reader
4.82µs/op vs native `req.json()` 1.59µs/op in-process; validated POST paid
the reader on every request.

## Outcome

- Shared `readBodyBytes` (body-budget.ts) used by JSON + multipart parsers.
- Native fast path (`request.arrayBuffer()` + received-length verification)
  only when ALL hold: the request is marked by an `app.serve()` route
  callback, the declared Content-Length is a plain decimal within the
  effective budget, and no Transfer-Encoding is present. The server
  argument selects the ceiling but is not proof of transport framing.
- Bounded counting reader otherwise: chunked / no Content-Length,
  non-decimal or duplicate Content-Length, Transfer-Encoding present, and
  synthetic/direct-pipeline requests (caller-asserted headers are never
  trusted — an understated Content-Length there still stops pulling and
  cancels at the cap).
- Contract unchanged: Content-Length above budget refuses before reading;
  413 Problem Details; route override / app default / 1 MiB default clamped
  per listener ceiling, all folded into the effective budget before either
  path runs.
- `executeStandardSchema` caches the asserted `~standard` validator per
  schema object (WeakMap). Binding semantics: replacing `~standard` or its
  `validate` after first execution has no effect. Invalid schemas are never
  cached and throw on every execution.

## Files changed

Owned: src/internal/body-budget.ts, parse-json-body.ts, parse-form-body.ts,
validate-body.ts, compile-pipeline.ts, standard-schema.ts.
Tests: tests/security/body-fastpath.test.ts (new),
tests/unit/standard-schema.test.ts (cache pins).

## Acceptance mapping / commands

- `bun test tests/security/ tests/forms/ tests/unit/
  tests/integration/json-parser.test.ts
  tests/integration/http-policy-composition.test.ts` — 595 pass, 1 skip, 0 fail.
- New pins: fast-path accept/refuse, understated-CL backstop, TE forces
  bounded (pulls=1, cancelled), duplicate CL forces bounded, synthetic
  request never trusts CL, live server CL/chunked × override/ceiling 413
  contract, schema cache mutation + invalid-not-cached.
- Micro-bench (shared machine, incl. Request construction, indicative only):
  bounded ~26–34µs/op vs fast ~5–7µs/op for a 45-byte JSON body.

## Security considerations

The fast path never trusts a caller-asserted Content-Length: it requires
transport framing proof (Bun listener) plus absence of Transfer-Encoding,
and verifies received bytes against the budget. Chunked and synthetic
streams keep byte counting with early cancel, preserving SEC-001
anti-smuggling / memory-bound guarantees.

## Known limitations / deferred

- Multipart shares the reader but keeps platform FormData parsing over
  buffered bytes (unchanged).
- Full typecheck/qualification on the recorded baseline host only; this
  shared VM is not a qualification host. Publish/tag HOLD, beta.9 NOT
  QUALIFIED unchanged.

## Round 2 (Dot R1 89/100 P2 fix)
- P2: assertion read `validate` once but the cache stored a second read; a transient non-function second read (getter) could poison the WeakMap cache. `assertStandard` now returns the exact `{standard, validate}` function object observed and checked; the cache stores that pair without re-reading. Invalid first reads remain uncached and re-asserted. Pins: transient-poison getter (validate read exactly once, both executions succeed), invalid-first-read re-assert.
- P3: positive path-selection assertion added — normal transport-framed JSON and multipart bodies observably take the native `arrayBuffer()` fast path (call counted once each); bounded-reader assertions unchanged.

## Astra Max follow-up

Baseline: clean `agent/upstream-body-fastpath` at `53697d6` (Bun 1.4.4).
The new regressions gave 20 pass / 4 fail before the fixes: the synthetic
request drained all three chunks, both reused buffers corrupted JSON, and
an own `call` property broke validator invocation.

- **P2, transport provenance** (`src/internal/serve.ts`,
  `src/internal/compile-pipeline.ts`, `src/internal/body-budget.ts`):
  `app.serve()` wraps only body-validating route entries registered with Bun.
  Those callbacks mark the original request in a `WeakSet` before any
  policy wrappers run; direct calls to the prepared routes do not mark it.
  Bun still dispatches the routes and supplies the server for ceiling selection.
  `tests/security/body-fastpath.test.ts` checks that direct invocation with
  a real listener and understated Content-Length cancels after one pull at
  the listener ceiling, without `arrayBuffer()`. Live JSON and multipart
  POSTs still take the native path (method map and bare descriptor).
- **P2, mutable chunks** (`src/internal/body-budget.ts`): the bounded reader
  copies each nonempty chunk after the budget check and before the next pull.
  Tests preserve exact JSON bytes with reused `Uint8Array` and Bun `Buffer`
  backing storage, including an empty chunk, at the inclusive byte cap.
- **P3, callable validator** (`src/internal/standard-schema.ts`):
  `Reflect.apply` invokes the cached function with its original receiver,
  independent of its `call` property. `tests/unit/standard-schema.test.ts`
  checks both the first and cached calls.

Verification:

- `bun test tests/security/body-fastpath.test.ts tests/unit/standard-schema.test.ts`
  — 24 pass, 0 fail after the fixes.
- `bun test tests/security/ tests/forms/ tests/unit/ tests/integration/ tests/conformance/ tests/m1/`
  — 771 pass, 1 existing skip, 0 fail.
- `bun run build:dist && bun run typecheck && bun run verify:docs && git diff --check`
  — passed. Typecheck uses the generated package declarations.

No dependency, export, or wire-contract changes. Out-of-band invocations
without listener provenance intentionally use the bounded reader. No
benchmark or release qualification was run for this follow-up. Changes
are left uncommitted; nothing was pushed.
