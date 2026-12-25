---
type: Evidence
title: Bun FetchSession client transport (lugas/client/bun)
status: current
tags:
  - client
  - bun
  - fetch-session
---

# Bun FetchSession client transport — 2026-12-25

## Slice

Weakest remaining Bun 1.5 adoption item after #498–#505 (TLS/HTTP3, body
fast-path, AOT, `bun check`, HTTP/2, beta.9 packet, Brotli compression,
fullstack reference): the typed client had no explicit way to use Bun's
native `Bun.FetchSession` (isolated keep-alive pool, proxy, per-session TLS;
available since Bun 1.4.3, part of the Bun 1.5 surface).

`bun build --dts/--library` was the alternative. It was deferred: the
existing `build-dist.ts` already emits module-preserving JS + tsc
declarations with provenance checks, and publish is on HOLD, so replacing
the packaging pipeline now would churn the qualified beta.9 packet for no
user-visible gain. FetchSession is additive and user-visible.

## Design

- New subpath `lugas/client/bun` exporting `bunFetchSession(options?)`.
  `lugas/client` and the browser artifact stay platform-neutral — the new
  module is not imported by `src/client/index.ts`.
- Returns a frozen `{ fetch, close, [Symbol.dispose] }`. `fetch` is the
  bound native session fetch, typed as `ClientFetch` for
  `createClient({ fetch })`. It has no `preconnect` (Bun semantics).
- Options are explicit and narrow: `keepAlive` (boolean or
  `{ idleTimeout, maxIdleSockets }`), `proxy` (URL string or `{ url }`),
  `tls` (ca/cert/key/passphrase/serverName/rejectUnauthorized/
  checkServerIdentity), `unix` socket path.
- Fail-closed, with a split validation contract (wording corrected
  2026-12-26, Dot P3 on #506): Lugas validates only the options shape
  it owns — `options` object, `keepAlive` boolean or positive finite
  `idleTimeout`/`maxIdleSockets`, `proxy` URL string or `{ url }` with
  a parseable URL, non-empty `unix` — and those throw a
  `bunFetchSession():` diagnostic before any request. `tls` fields,
  unknown top-level keys, and extra keys inside `proxy`/`keepAlive`
  are passed through to the native constructor; their validation is
  Bun's and malformed values surface as native errors. When
  `Bun.FetchSession` is unavailable (Bun < 1.4.3
  or non-Bun runtime) it throws instead of silently falling back to global
  fetch, so pool/proxy/TLS isolation is never quietly lost.
- `close()` follows Bun semantics: drops idle pooled connections,
  in-flight requests finish, session stays usable, safe to call twice.
- Package wiring: `./client/bun` export (types/lugas-dist/bun/import/
  default, same shape as `./client`), `build-dist.ts` required entries
  `client/bun.js` + `client/bun.d.ts`, export-map assertions in
  `package-beta.ts` and consumer tests updated.

## Evidence

- `tests/unit/client-bun-session.test.ts`: 6 tests (5 run + 1 skip on Bun >= 1.4.3; inverse on the CI Bun 1.4.0 cells, where the fail-closed diagnostic is asserted instead) — session fetch drives
  `createClient` against a loopback `Bun.serve`, close idempotent + session
  usable after close, `keepAlive: false`, frozen handle, invalid options
  fail closed (keepAlive bounds, proxy shape/URL, empty unix), valid proxy
  accepted by the native constructor.
- Local Bun 1.4.4: `bun test tests/unit/client-bun-session.test.ts` 5/5.
- No performance claim: pooling benefit is Bun's, not measured here.
- Publish/tag/dist-tag remain HOLD; beta.9 packet unchanged (this slice is
  additive after the packet, not part of it).
