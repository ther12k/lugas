# HTTP/2 + production-default audit and beta.9 qualification state — 2026-12-25

Base audited: `main` at `2bf56b273583e803958f80d25995707af421efb6`
(merge of #501; #500 AOT and #501 Bun 1.5 `bun check` parity already merged).
Publish/tag/dist-tag/deploy: **HOLD**, not performed.

## Findings fixed by this slice

1. Bun 1.4.1 introduced experimental `http2: true` (Lugas transport evidence
   here is on Bun 1.5.0; `http2: true` on older Bun now fails closed with
   `LUGAS_SERVE_005`), but Lugas serve options did
   not type or validate it. It only worked accidentally through the index
   signature passthrough. `http2` is now a typed boolean serve option;
   non-boolean values fail with `LUGAS_SERVE_001` before bind/lifecycle.
2. `http1: false` validation still said HTTP/3 was the only alternative.
   Bun 1.5 also permits HTTP/2-only listeners, so validation now accepts
   `http2: true` or `http3: true` and otherwise throws `LUGAS_SERVE_003`.
3. WebSocket upgrade is HTTP/1.1-only in Bun; it is not supported over
   HTTP/2. Declared websocket routes with `http1: false` now fail closed at
   startup with `LUGAS_SERVE_004` instead of starting a listener whose
   sockets can never upgrade. Keeping HTTP/1.1 enabled (the default) gives
   the documented same-port fallback.
4. A custom `serve({ fetch })` fallback that threw was not inside the app
   error boundary at all (CI reproduced the thrown value escaping instead of
   a redacted 500). It now goes through the resolved app `onError` policy
   with the same redacted second-line fallback as pipeline routes.
5. Production default was runtime-dependent: Bun 1.4 enables development
   behavior when `NODE_ENV=production` is omitted, while Bun 1.5 defaults to
   production. Lugas now passes `development: false` unless the caller
   explicitly sets `development: true`. Pipeline errors were already
   redacted; this also keeps custom fallback/native failures off Bun's
   development error page on the supported 1.4 baseline.

## Transport evidence added

`tests/integration/http2-production.test.ts` runs in a required Bun 1.5.0 CI
job (`http2-bun15`; the transport case itself accepts Bun >= 1.4.1) and also runs its validation/production-default cases on
the Bun 1.4 verify baseline (only the h2c transport case skips there).

The Bun 1.5 case uses cleartext h2c prior knowledge via `node:http2` (no
certificate fixture, so this does not by itself prove TLS ALPN selection)
against one `http2: true` listener and asserts:

- foreign `Origin` on a cookie-authenticated unsafe route returns `403`
  before the handler (`csrfGuard`);
- trusted origin + `__Host-session` cookie succeeds, returns `Set-Cookie`,
  and carries secure headers;
- a JSON body above the route budget returns the Lugas `413`
  `BODY_BUDGET_EXCEEDED` problem and does not run the handler;
- a throwing handler returns a redacted `500` without the secret or stack;
- on the same listener's HTTP/1.1 fallback, a foreign-origin WebSocket
  never opens and a trusted-origin authenticated socket echoes
  (`websocketOriginGuard`). This explicitly does **not** claim WebSocket
  over HTTP/2.

Existing suites remain the authority for the detailed contracts: body
budgets (`tests/security/body-budgets.test.ts`), CSRF/WS origin guards
(`tests/security/origin-guards.test.ts`), cookie serialization
(`tests/cookies/cookies.test.ts`), and production headers/health
(`tests/production/production.test.ts`).

## beta.9: NOT QUALIFIED (honest state, no repackage claim)

This slice does **not** repackage or qualify beta.9:

- `scripts/release/candidate-version.ts` still identifies
  `0.1.0-beta.8`; `docs/releases/beta/` contains the beta.8 packet/tarball,
  not a beta.9 packet bound to current main.
- The 2026-12-18 beta.9 round already recorded draft / not qualified / not
  attested / not published, and its tarball did not represent later main.
- Baseline v4 (`docs/reports/issues/494-oracle-baseline-v4.md`) explicitly
  says beta.9 is NOT QUALIFIED and that qualification is a separate
  procedure on the approved final source and quiet Oracle host: fresh
  unmodified throughput and bound client archives, clean tarball
  rehearsal/consumer matrix, `LUGAS_PERF_RELEASE=1 bun run verify`, then the
  strict beta packet builder with zero failures, zero alerts, no deferral,
  and exact identities.

None of that release procedure was run for this slice, and shared CI timing
must not be substituted for the quiet-host baseline evidence. Therefore no
candidate bump, tarball, attestation, tag, dist-tag, or publish claim is
made here. The next beta.9 step remains that exact qualification sequence on
the approved final head, followed by independent Dot+Gemini review of the
packet head and a separate owner publish decision.
