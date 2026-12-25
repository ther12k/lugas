# #494 — Bounded body reader: remove the second copy on the single-chunk path

## Baseline
- Base: `upstream/main` 65fb8d65b912 (PR #498 merged; #493 native fast path already merged).
- Issue #494 profile (2026-12-20): bounded reader 4.82us/op vs `req.json()` 1.59us/op; typecheck budget host-bound.
- Re-profile 2026-12-25, shared VM, Bun 1.4.4, 82B JSON payload, synthetic in-process
  Requests, median of 7 rounds x 3000 iters (NOT qualification, host-bound):
  `req.json` 2.09us/op; parseJsonBody fast path (CL+transport) 4.33;
  bounded synthetic-CL 5.37; bounded chunked 1-chunk 4.76; readBodyBytes chunked 3.43.

## Outcome
Smallest avoidable-copy fix; no contract change:
1. `src/internal/body-budget.ts` — bounded reader returns the already-snapshotted
   single chunk directly instead of allocating a concat buffer and copying again.
   The per-chunk snapshot copy stays (reused-buffer producers), multi-chunk concat
   unchanged, budget counting/cancel/413 semantics unchanged.
2. `src/internal/parse-json-body.ts` — module-level shared `TextDecoder`
   (`decode()` without `stream` is stateless) instead of allocating per request.

Rejected: switching the fast path to `request.text()`/`request.json()` would drop
the received-byte-length budget backstop and change empty/whitespace-body semantics.

## Files changed
- Owned: `src/internal/body-budget.ts`, `src/internal/parse-json-body.ts`, this report.
- Adjacent: none. No protected/shared files touched.

## Acceptance mapping
- Before/after numbers with host+method labeled: after patch, same bench/host:
  bounded chunked 1-chunk 4.44 / 4.31us/op (two runs, was 4.76);
  readBodyBytes chunked 3.14 / 2.99us/op (was 3.43). Fast-path and synthetic-CL
  medians were noise-dominated on this shared VM (4.63-5.39 / 5.46-7.41) — no
  improvement claimed there. No qualification claim from this VM.
- Body-limit / fail-closed behavior unchanged: existing suites pass (below),
  including reused-Uint8Array/Buffer snapshot tests and the live-server 413 contract.
- Typecheck budget: not changed; `bun run typecheck` clean after `bun run build`
  (without dist it fails identically on base — self-reference types missing).

## Exact commands / results
- `bun test tests/security/body-fastpath.test.ts tests/security/body-budgets.test.ts tests/security/json-parser.test.ts tests/integration/json-parser.test.ts`
  -> 45 pass, 0 fail, 206 expect() calls.
- `bun run build && bun run typecheck` -> exit 0.
- Bench receipt script + raw rounds kept in the agent evidence dir for this slice.

## Security considerations
SEC-001 contract unchanged: Content-Length above budget still refuses pre-read;
chunked/no-CL/TE/synthetic still counted while streaming with cancel on exceed;
snapshot copy retained so a producer reusing its backing buffer cannot mutate
already-counted bytes. Single-chunk return hands out that owned snapshot only.

## Known limitations / deferred
- Remaining bounded-path cost is the per-chunk async reader hop + snapshot copy;
  removing the snapshot would break the reused-buffer guarantee.
- beta.9 remains NOT QUALIFIED; publish/tag HOLD. Stable 0.1.0 HARD HOLD.
- Typecheck-budget split (fixtures tsconfig) remains an owner/baseline decision (#494).

## Dependency / merge notes
Independent of parked #438 and Proxy/Eden work. Merge only on Dot+Gemini >=95
exact head + green exact-head CI.

## Working-tree state
Clean after commit on `agent/494-bounded-reader-copy`.
