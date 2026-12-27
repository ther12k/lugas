---
type: Architecture Decision Record
title: 'ADR-0043 — Structural Service Adapter Contract for Bun SQL/Redis/S3 (Proposed, design-only, #459/#460)'
status: proposed
tags:
- adr
- architecture
- adapters
- services
- '0043'
---

# ADR-0043 (PROPOSED, design-only) — Structural service adapter contract: Bun SQL first, Redis/S3 children (#459/#460)

Status: **Proposed — not accepted.** Issues #459 and #460 are BLOCKED for
implementation until stable 0.1.0 closure, their prerequisites (#457/#458
for #459; #459 for #460), and explicit owner dispatch. Their own text
allows design/evidence preparation only. This draft is that preparation.
Nothing here authorizes code, a public API, a subpath export, a dependency,
or a package boundary change. Owner acceptance is a separate decision.

Baseline: main `704578a53f713116a44b6e9a9f87cb2097d37349` (merge of #532).

## 1. Inventory — what exists today

Verified by reading the baseline tree (plain text inspection):

- **Service lifecycle (ADR-0020)** — `service({ name, value, init?, dispose? })`
  in `src/core/service.ts`: frozen descriptor, type-level identity (`T` in,
  `T` out), init at serve time in declaration order before traffic, dispose
  in reverse order after drain, exactly-once disposal outcome (#517/#526).
  Plain values are never initialized or disposed.
- **Drizzle precedent (ADR-0026)** — `lugas/drizzle` `drizzleService({ db,
  name, closeOnDispose? })` in `src/drizzle/index.ts`: structural CRUD
  validation at declaration (`LUGAS_DRIZZLE_001`), no `drizzle-orm` import,
  no implicit I/O (init never set), opt-in dispose through structural
  `$client.close()` failing closed (`LUGAS_DRIZZLE_002`), exact instance
  type into `ctx.services`, additive subpath export, devDependency only.
- **Rate-limit contract (ADR-0034)** — same structural no-import pattern for
  an application-owned store (`get`/`increment`), proving the pattern is
  not Drizzle-specific.
- **No SQL/Redis/S3 adapter exists.** No `lugas/sql`, `lugas/redis`, or
  `lugas/s3` subpath; `package.json` exports `.`, `./client`,
  `./client/browser`, `./client/bun`, `./drizzle`, `./testing`. An
  application can already pass a native Bun client as a plain service or
  via `service()` — with no declaration-time validation, no disposal
  wiring, and no documented composition.

Contract summary today: **the application owns the client; the framework
owns lifecycle composition and diagnostics.** Zero runtime dependencies.

## 2. Why an adapter at all (the ADR-0026 test)

A first-party adapter is justified only by what plain `service()`
composition cannot express. For native Bun clients that is exactly three
things, no more:

1. **Declaration-time structural validation with stable diagnostics** — a
   mistyped object (e.g. a Redis client passed where SQL is expected, or a
   plain config object) fails at startup, not at first request.
2. **Opt-in disposal wiring** — each native client disposes differently;
   the wiring through ADR-0020 is boilerplate every application rewrites,
   and getting exactly-once/reverse-order wrong leaks connections.
3. **A documented, tested composition** — instance-type survival into
   `ctx.services`, readiness honesty, and test substitution pinned by
   compile-time and integration tests instead of folklore.

Anything beyond these three (query helpers, cache helpers, object helpers,
retry/reconnect policy, pooling) is the native client's job. An adapter
that grows wrapper methods mimicking the native SDK has failed this test
(#460 acceptance: "no wrapper methods mimic native SDKs").

## 3. Shared structural contract (proposed)

Every adapter in this family follows one shape, extracted from ADR-0026
before any second adapter is written (#459: "extract a shared
specification before adding Redis/S3"):

1. **Application-created instance in, exact type out.**
   `xService({ client, name, closeOnDispose? })` returns a
   `service()`-compatible descriptor typed as the exact client type.
   The adapter never constructs, copies, wraps, proxies, or replaces the
   client. No hidden client construction, no per-route injection;
   handlers reach it only through `ctx.services.<key>`, where `<key>` is
   the services-map key — the adapter `name` is only the diagnostic /
   lifecycle-outcome identifier and may differ from the key
   (`services: { db: sqlService({ name: "primary", ... }) }` is reached
   as `ctx.services.db`). Certification includes a mismatched-name
   identity fixture pinning both.
2. **Structural validation, no import.** The adapter declares the minimal
   structural surface it actually touches (the methods it validates or
   calls for disposal) and checks them at declaration time. No
   `instanceof`, no brand check. For Bun-native clients there is nothing
   to import — the types come from `@types/bun` — but the runtime check
   stays structural so an honest test fake satisfies it.
3. **No implicit I/O.** `init` is never set by the adapter. No connect,
   ping, query, `SELECT 1`, bucket head, or migration runs at startup.
   A service that starts is not a service that connected; readiness must
   never claim otherwise (see §5).
4. **Opt-in, fail-closed disposal.** Default: no dispose — the
   application owns shutdown. `closeOnDispose: true` wires dispose to the
   client's structural close surface; if that surface is absent at
   declaration time, declaration fails with a stable diagnostic rather
   than disposing nothing silently (the `LUGAS_DRIZZLE_002` rule).
   Disposal itself inherits ADR-0020 semantics unchanged: reverse order,
   deadline-bounded, outcome reported. Exactly-once means exactly-once
   invocation **per eligible registration**, not per client and not
   unconditionally: when tracked work exceeds the drain deadline ADR-0020
   deliberately withholds disposal, and the outcome must say so truthfully
   (incomplete, not closed). One client gets **one disposal owner**: the
   same client registered under two opted-in slots would be closed twice,
   so certification must pin either a duplicate-registration diagnostic
   or documented single-owner responsibility with a negative test.
   Startup rollback follows the same rule: already-initialized services
   dispose in reverse order, withheld/failed disposal is reported, never
   silently upgraded to success.
5. **No semantic wrapping.** Transactions (SQL), pub/sub and reconnect
   (Redis), multipart/presigning (S3) stay native. The adapter exposes
   nothing that intercepts, annotates, retries, or caches.
6. **Credentials never touch the adapter.** Connection strings and keys
   are consumed by the application when it constructs the client, before
   the adapter sees it. Diagnostics and lifecycle outcomes carry the
   service `name` only — never a URL, host, bucket credential, or error
   string that could embed one. That promise needs a mechanism: a native
   close/connect rejection can embed a connection string, and lifecycle
   failure messages propagate to outcomes and startup-rollback stderr.
   Adapter disposal therefore **translates** native failures into a stable
   sanitized diagnostic (adapter code + service name + failure class)
   without swallowing the failure — outcome stays failed, cause text does
   not leak. Service `name` itself must be non-sensitive (documented;
   never a URL/host). Certification includes synthetic-secret negative
   tests: a fake client whose close rejects with a credential-bearing
   message, asserted absent from shutdown outcome, rollback log, and
   diagnostics.
7. **Packaging.** One additive subpath per adapter, owner-approved name
   (see §6 open questions). Root/client/testing import graphs unchanged;
   client bundle graph check confirms no server leakage. Zero new runtime
   dependencies; any test-only service client is a devDependency.
8. **Diagnostics.** One `LUGAS_<ADAPTER>_*` family per adapter:
   `001` invalid instance shape, `002` closeOnDispose without a closable
   surface — catalogued, goldens regenerated with reason recorded.

## 4. Per-adapter boundaries

Native surface facts below are from Bun 1.5-era documentation knowledge
and **must be re-verified against the pinned `@types/bun` at dispatch**;
this draft does not pin method names as contract.

### 4.1 Bun SQL (#459, first)

- Structural surface to validate: the callable/tagged-template or query
  entry the adapter can check without executing I/O. If the native SQL
  instance is a function object, validation must accept functions —
  `typeof client === "object"` (the Drizzle check) would wrongly reject
  it. This is the first design fact to pin with a type fixture.
- Disposal: native SQL exposes a close/end-style surface; wire only that,
  fail closed if absent. Pool draining semantics are Bun's, documented,
  not reimplemented.
- Certification: disposable real database in CI (Postgres and/or MySQL
  service container, bounded credentials, deterministic teardown);
  test substitute is a structural fake with the same validated surface.
  Readiness-failure proof is **application-owned**, because declaration
  failure happens before bind and cannot prove `/ready` behavior: the
  certifying example wires an explicit application `init` check against
  the disposable database (adapter still does zero implicit I/O), and
  evidence shows init rejection → `lifecycle.ready` rejects → `/ready`
  503 → rollback disposal outcome; a separate case shows successful
  startup and clean shutdown. The application's init check must itself
  translate native failures into sanitized errors before rejecting —
  lifecycle propagates init rejection messages to stderr, so an
  untranslated connection-string error would leak exactly what §3.6
  forbids. Synthetic-secret tests cover init failure with both
  successful and failed rollback, asserting secret absence from stderr,
  diagnostics, and the `lifecycle.ready` rejection. This needs no
  adapter implicit I/O and no core lifecycle change. Adapter-only composition (no app init)
  must be documented as making no readiness claim (§5).
- Out of scope: ORM, migrations, query builder, pool replacement,
  tenancy, per-route injection.

### 4.2 Bun Redis (#460 child A)

- Structural surface: command entry points the adapter validates;
  disposal via the client's close/disconnect surface if present.
- Failure honesty: reconnect/backoff is native behavior; docs state what
  happens on disconnect and that readiness does not probe Redis. No
  false readiness promise, no adapter-level retry.
- Certification: disposable Redis-compatible endpoint in CI; failure and
  reconnect documented from observed behavior, cleanup explicit.
- Out of scope: cache abstraction, queue, pub/sub wrapper, key-prefix
  policy.

### 4.3 Bun S3 (#460 child B)

- Structural surface: object operation entry points; S3 clients commonly
  have **no close surface** — then `closeOnDispose` must fail closed at
  declaration (or the option must not exist for this adapter; owner
  decision, §6). Silently accepting and disposing nothing is the one
  forbidden outcome.
- Failure honesty: object operation failure surfaces as the native error;
  the adapter adds no retry, no existence pre-check, no readiness probe
  against the bucket.
- Certification: S3-compatible disposable endpoint (e.g. MinIO) in CI,
  bounded credentials, deterministic bucket/object cleanup.
- Out of scope: storage backend product, presigning policy, multipart
  orchestration.

Redis and S3 are separate child work items with isolated code and
evidence (#460 is a planning parent, not one large PR); each passes its
checks independently and needs its **own owner-accepted contract**
before implementation — acceptance of this shared draft or of the SQL
child does not dispatch Redis or S3. ODR-0019 Phase 3 traceability: the
phase also names observability metadata for adapters (ADR-0042 owns the
instrumentation boundary; adapters emit nothing themselves unless that
ADR's successor says so) and the formal clarification that backend
*implementations* remain excluded while structural *adapters* over
application-owned clients are permitted — this draft is only the latter.

## 5. Readiness honesty

The recurring failure mode for adapters is claiming health they never
measured. Boundaries:

- Adapter declaration, `init` absence, and `/ready` 200 say nothing about
  the external service. Docs and examples must say so in those words.
- No silent reuse of `init` as a probe (ADR-0026 revisit trigger). If a
  future health battery wants per-dependency probes, that is its own ADR
  with timeout/threshold/cache vocabulary (ADR-0029 non-goal stands).
- Startup failure that *is* provable — invalid shape, missing close
  surface — fails at declaration, before bind. Connection failure is
  provable only by I/O the adapter refuses to do implicitly; it surfaces
  at first use as a native error, documented per adapter.

## 6. Open questions for owner acceptance

1. Subpath names: `lugas/sql` + `lugas/redis` + `lugas/s3`, or one
   `lugas/bun` namespace? (Precedent: `lugas/drizzle`, `lugas/client/bun`.)
2. Entry-point names: `sqlService` / `redisService` / `s3Service`
   (Drizzle precedent) vs a shared `bunService` discriminator — the
   shared form risks exactly the mistyped-client failure validation
   exists to catch.
3. S3 `closeOnDispose`: absent option vs present-but-fail-closed.
4. SQL certification matrix: Postgres only first, or Postgres+MySQL in
   the certifying PR? SQLite is already covered via Drizzle/Bun SQLite.
5. Whether Redis/S3 children dispatch together or sequentially after SQL
   certification evidence is reviewed.

## 7. Acceptance mapping

#459: native methods/types intact, no per-route injection or hidden
construction (§3.1); disposal explicit, exactly once, externally owned
respected (§3.4); integration startup/readiness failure + clean shutdown,
no credentials in logs (§4.1, §3.6); zero core runtime dependency,
approved subpath + docs (§3.7, §6.1).

#460: per-adapter contract/tests/example, no SDK-mimicking wrappers (§2,
§4); Redis failure/reconnect and S3 operation failure documented, no
false readiness (§4.2, §4.3, §5); cleanup and credentials explicit
(§3.6, §4); independent child checks, approved subpaths, zero new core
runtime dependencies (§3.7, §4).

## 8. Alternatives considered

- **No adapters; document plain `service()` recipes only.** Viable and
  cheapest; rejected as the *sole* answer only if owner wants
  declaration-time validation + disposal wiring as tested framework
  surface (the ADR-0026 justification). Recipes remain the fallback and
  must keep working regardless.
- **One generic `bunService({ client, kind })`.** Rejected in draft:
  weakens the mistyped-client check and couples three disposal semantics
  into one options bag. Owner may overrule (§6.2).
- **Wrapper client with Lugas-flavored methods.** Rejected: mimics native
  SDKs, breaks type identity, violates #460 acceptance.
- **Peer dependencies on client packages.** Rejected: Bun-native clients
  need no package; structural contract is dependency-free (ADR-0026
  precedent).
- **Built-in readiness probes per adapter.** Rejected for this family:
  ADR-0029 non-goal; probe vocabulary is a product surface (§5).

## 9. Evidence plan (at dispatch, not now)

Per adapter: behavior tests (validation diagnostics, lifecycle
integration, fake replaceability, and — only where a close surface
exists — opt-in dispose over a real disposable service; where none
exists, e.g. the S3 no-close branch, evidence is rejection of the
unsupported opt-in including untyped/JavaScript configuration, plus
independent bucket/object cleanup proof),
compile-time tests (instance-type survival into `ctx.services`, mistyped
client rejected), runnable example, docs page, evidence report
`docs/reports/issues/<dispatch-ID>.md`, `bun run verify` full gate.
Design-only preparation (this draft) runs the docs gate only.

## 10. Revisit triggers

- Stable 0.1.0 closure + #457/#458 disposition → #459 dispatch decision.
- SQL certification evidence reviewed → Redis/S3 child dispatch (#460).
- Health battery needs dependency probes → separate ADR (§5).
- Bun changes a native client surface (close semantics, callable shape)
  → re-verify §4 facts against pinned `@types/bun` before dispatch.
