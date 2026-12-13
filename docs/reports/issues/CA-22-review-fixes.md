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
`tests/unit/ca22-serve-lifecycle-route-guards.test.ts` (13 regression
tests covering the 10 required cases; case 10 split a–d),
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
- Rollback on `Bun.serve()` failure is asynchronous (shutdown waits for
  init to settle, then disposes); `serve()` rethrows synchronously with
  the primary error. A hanging initializer bounds rollback by the drain
  deadline, same as shutdown.
- Trailing-slash normalization applies to generated-path ownership only;
  user route paths remain exact Bun router keys.

## Deferred

- Delete `release/beta5-packet-assembly` on the fork after this PR merges
  (archive-tag first); upstream PR + beta.9 are separate steps.
