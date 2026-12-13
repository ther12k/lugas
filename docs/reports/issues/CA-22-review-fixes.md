---
type: Issue Evidence Report
title: CA-22 — Salvage stranded review fixes (serve/lifecycle/route guards)
issue: CA-22
status: complete
date: 2026-12-13
base-commit: f9f74ae
branch: fix/ca22-serve-lifecycle-route-guards
---

# CA-22 — Salvage stranded review fixes

## Baseline

The original CA-22 fixes (`3b8e1e7`, on `release/beta5-packet-assembly`,
89 commits behind) never merged to `main`; beta.5–beta.8 shipped without
them. This branch re-implements the four stranded fixes adapted to current
`main` (`f9f74ae`, post-PR-#1) — no cherry-pick/rebase of `3b8e1e7`.
Real paths on current main are `src/internal/{serve,lifecycle,prepared-app}.ts`.

**ETag excluded:** the ETag portion of `3b8e1e7` already landed on main and
evolved further (SSE skip, RFC 9110 weak comparison, 304 cache headers in
`src/internal/compression.ts`). It is not re-applied; existing compression
tests (incl. ETag) pass unchanged.

## Outcome (4 atomic fix commits)

1. **serve() validation order + rollback** (`1697f84`): `LUGAS_BODY_003`
   (body-budget ceiling) and `LUGAS_WS_002` (websocket conflict) now run
   before `startLifecycle()`, so a rejected serve() never runs service
   init; the ceiling slot is only set after both validations pass. A
   `Bun.serve()` failure rolls initialized services back through lifecycle
   shutdown (reverse-order disposal of only init-succeeded services) before
   rethrowing the primary error. Also fixed: a synchronous `dispose` throw
   during shutdown previously aborted remaining disposals
   (`Promise.resolve(svc.dispose())` evaluates the call eagerly); disposal
   is now deferred so it maps to a recorded disposal failure.
2. **Traffic gate settling** (`a6b4a3b`): gate starts unsettled iff
   lifecycle services exist (`settled: lifecycleServices.length === 0`);
   `serveApp` only (re-)arms an unsettled gate, so a second `serve()` of an
   already-ready app never resets `settled` to false and re-holds traffic.
   Retry after startup failure still re-arms (gate remains unsettled).
3. **Lifecycle slot keying** (`c4ae8be`): internal `LifecycleService` gains
   `slot` (the services-map key); resolved values fill `slots[svc.slot]`
   via `Object.defineProperty` (a `__proto__` key becomes an own entry,
   never mutates the prototype). Descriptor `name` is retained for
   diagnostics/disposal outcomes. `LifecycleService` is internal-only
   (no `src/index.ts` export, no other readers in src/tests/testing), so
   no public type changes.
4. **Health/OpenAPI generated-path ownership** (`89c453f`): generated
   endpoints (OpenAPI doc/UI, health liveness/readiness) cross-validate
   against user routes, static assets, and each other at prepare time,
   with trailing-slash normalization, failing closed
   (`LUGAS_OPENAPI_002` for OpenAPI-involved collisions,
   `LUGAS_HEALTH_002` otherwise) instead of health silently overwriting
   `compiled[path]`. SPA shell paths already validate against
   health/OpenAPI in `compileSpa`; no other generated endpoints
   (metrics/docs) exist on current main.

## Files changed

Owned: `src/internal/serve.ts`, `src/internal/lifecycle.ts`,
`src/internal/prepared-app.ts`,
`tests/unit/ca22-serve-lifecycle-route-guards.test.ts` (18 regression
tests covering the 10 required cases plus review-round cases 7b/7c/9b/10e/10f),
this evidence doc, `CHANGELOG.md` `[Unreleased]`.
No protected shared files touched; no public API changes.

## Verification (exact, local VM load 11–18 on 4 cores — NOT quiet host)

- `bun test tests/unit/ca22-serve-lifecycle-route-guards.test.ts` —
  13 pass / 0 fail (cases 1–10d).
- Related suites: CA-22 + lifecycle-gate-fast-path + production +
  body-budgets + websockets + compression (ETag) — 82 pass / 0 fail.
- `bun x tsc --noEmit` — exit 0.
- Full `bun run verify` locally not run to green under current load;
  fork CI (clean runner, incl. `verify:consumers`) is the full-gate proof
  for this PR, per the CA-26 gate design.

## Assumptions / limitations

- Multi-serve apps share one traffic gate (pre-existing): shutting down
  one listener does not unsettle the gate for a sibling, and re-serving
  after full shutdown does not re-gate on the new init. Unchanged from
  main; noted for a future ADR if multi-serve lifecycle semantics tighten.
- A bind failure runs no init (bind-first, Dot round below), so no
  rollback exists to race a retry. Rollback on *init* failure remains
  asynchronous inside `ready` (disposal of already-initialized services
  completes before `ready` rejects, so retrying after observing the
  rejection is safe; re-serving the same app while a previous shutdown
  disposal is still in flight without awaiting it remains the
  multi-serve limitation above).
- Trailing-slash normalization applies to generated-path ownership only;
  user route paths remain exact Bun router keys.

## Deferred

- Delete `release/beta5-packet-assembly` on the fork after this PR merges
  (archive-tag first); upstream PR + beta.9 are separate steps.

## Gemini pre-push review round (82 + 86, CHANGES REQUESTED)

Two independent Gemini reviews found the same P1 interaction bug, fixed
in this round:

- **P1 (blocking):** traffic-gate arming (`lifecycle.ready.then(settled)`)
  ran before `Bun.serve()`; a `Bun.serve()` failure (EADDRINUSE) after
  successful init still settled the gate via the rolled-back lifecycle,
  so a retry `serve()` skipped re-arming and traffic bypassed pending
  init. Arming moved to after `Bun.serve()` succeeds (beside
  `serverRef.current = server`; race-free since `serveApp` returns
  synchronously). Regression test 7b reproduces it (pre-fix `/ready`
  200 on retry, post-fix 503 + `/work` held until retry init resolves).
- **P2:** `ceilingRef.current` assignment likewise moved after
  `Bun.serve()` succeeds, so a failed serve's ceiling cannot leak onto
  a retry that omits `maxRequestBodySize`.
- **P3:** `normalizePath("//")` returned `""`; now
  `path.replace(/\/+$/, "") || "/"` (test 10f).
- **P3 test tightening:** Test 5 no-op `waitFor(() => true)` replaced by
  held-`/work` assertion; Tests 10a–10c pin `error.code`
  `LUGAS_OPENAPI_002`, new 10e pins `LUGAS_HEALTH_002`; new 9b pins
  `__proto__` slot key (own property, no prototype mutation).

### Verification (review round, VM load ~4.4–7.5 on 4 cores)

- `bun test tests/unit/ca22-serve-lifecycle-route-guards.test.ts` —
  17 pass / 0 fail (was 13; +7b, +9b, +10e, +10f).
- Related suites (CA-22 + lifecycle-gate-fast-path + lifecycle +
  production + body-budgets + body-limits + websockets) — 83 pass /
  3 skip / 0 fail; compression + openapi — 34 pass / 0 fail.
- `bun x tsc --noEmit` — exit 0. `git diff --check` — clean.

## Dot review round (87/100 REVISI, gate 90) — async shutdown race on bind failure

Dot's P1: with init-before-bind, a bind failure fired
`void lifecycle.shutdown(...)` and rethrew synchronously. An immediate
retry of the same app re-ran `init` on the same service objects; the
first attempt's async rollback disposal then landed *after* the retry
settled the traffic gate — `/ready` 200 while the service was already
disposed (`db.open === false`). Test 7b missed it because it awaited
disposal before retrying. Reproduced first as new test 7c (retry
directly in the catch, async dispose, `/work` must still see
`db.open === true`): pre-fix `/ready` 200 + `open: false`, exactly
Dot's sequence.

**Chosen fix: bind-first.** `serveApp` now validates, builds the fetch
handler, and calls `Bun.serve()` *before* `startLifecycle()`. A bind
failure therefore runs no init at all — there is no rollback disposal
that could race a retry, and a rejected/unbindable `serve()` has zero
service side effects. The traffic gate stays closed until init
settles: gate arming and lifecycle start happen synchronously in the
same tick as the bind, so no request handler can interleave and
observe the pre-arming gate (same single-thread argument as the
previous arming placement). Observable behavior otherwise unchanged:
the socket already listened while async init was pending before this
change; handlers remain gated on `ready` (ADR-0020 "before the server
accepts traffic" is enforced by the gate, `/ready` 503 until settled).

**Rejected alternative: serialize init behind a pending-rollback
promise** stored on the prepared app. It preserves init-then-rollback
semantics on bind failure, but adds cross-serve chain state
(pending promise + shutdown recording incl. the signal path) and still
leaves a window where a settled gate (multi-serve) admits traffic
while the retry's init waits behind the old disposal. Bind-first
removes the race at the root with no new state; the only semantic
change is that a bind failure no longer runs init/dispose at all
(strictly fewer side effects — tests 3 and 7b updated to pin this,
not weakened: they now assert zero init/dispose events).

### Verification (Dot round, VM load ~4.5–5.0 on 4 cores)

- Test 7c pre-fix: FAIL (`open: false` under settled gate); post-fix PASS.
- `bun test tests/unit/ca22-serve-lifecycle-route-guards.test.ts` —
  18 pass / 0 fail.
- Related suites (CA-22 + lifecycle-gate-fast-path + lifecycle +
  production + body-budgets + body-limits + websockets + compression +
  openapi) — 116 pass / 3 skip / 0 fail, 11 files.
- `bun x tsc --noEmit` — exit 0. `git diff --check` — clean.
- Full `bun run verify` not run locally; fork CI on PR #2 after push is
  the full-gate proof (CA-26 design).
