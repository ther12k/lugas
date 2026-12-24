# 21b27ff7 — Fullstack reference: serve options and loopback `routeTree`

## Baseline and release status

- Starting point: `ther12k/lugas` `main` at `f63e233`. Sol review follow-up (P2/P3, 89/100) is local on PR #498 head `eb45e4e`, branch `agent/fullstack-tls-routetree-21b27ff7`.
- **beta.9 qualification is BLOCKED.** It requires fresh evidence from a quiet Oracle run against performance baseline v4 on pinned Bun **1.4.0**, plus owner approval. This slice neither ran nor replaced qualification. Publish/tag/dist-tag remain **HOLD**. See [Oracle baseline v4](494-oracle-baseline-v4.md).
- Repository and Bun types remain pinned to **1.4.0**; the local commands below ran on **1.4.4**. Compatibility scope remains **1.4.0 / 1.4.x** only; no Bun 1.5 support is claimed.

## Outcome and acceptance

| Files | Outcome / acceptance evidence |
| --- | --- |
| `src/internal/prepared-app.ts`, `tests/types/serve-options.test-d.ts` | `app.serve()` exposes Bun-derived types for `tls`, top-level `key`/`cert`, and `http1`/`http3` while retaining the general passthrough index signature. Compile-time assertions pin these types. The HTTP flags remain experimental. |
| `src/internal/serve.ts`, `src/internal/diagnostics.ts`, `docs/diagnostics.md`, `tests/unit/ca22-serve-lifecycle-route-guards.test.ts` | CA-22 pre-bind/pre-init diagnostics for non-boolean flags (`LUGAS_SERVE_001`), HTTP/3 without a complete TLS pair (`LUGAS_SERVE_002`), and disabling HTTP/1.1 without explicitly enabling HTTP/3 (`LUGAS_SERVE_003`). The P2 regression checks top-level shorthand reaches Bun; the P3 regressions verify empty, partial, split, and non-object TLS configurations reject before bind or init when no pair is present. A class TLS entry with a private-field `serverName` getter is forwarded as the identical object so getter receivers stay intact; empty credential arrays reject pre-bind. Catalog, hint, and golden describe the pair rule. |
| `examples/reference-app/reference-app.test.ts`, `examples/reference-app/README.md` | `createReferenceTree(server.url)` uses default global `fetch` to an ephemeral `127.0.0.1` listener. The test covers health, registration, note creation, PATCH/GET, and missing-token `401`. The misleading injected-fetch comment was removed. |
| `docs/reports/issues/21b27ff7-fullstack-reference.md` | Records local evidence and release limits. |

Omitted flags retain Bun's defaults. For `http3: true`, Lugas checks that both `key` and `cert` are present together at the top level or in one nested TLS entry. TLS entries are forwarded as the identical objects, preserving getter receivers (including private fields); empty credential arrays do not count as a pair. Bun still validates the credential contents and the TLS configuration itself. Diagnostics include only option names, not TLS material or rejected values.

**HTTP/2:** The pinned Bun serve types have no `http2` option. Where supported, `h2` is negotiated via ALPN over TLS; this slice did not run a self-signed `curl --http2` probe and makes no HTTP/2 support claim. The socket test uses plain HTTP. TLS and QUIC handshakes were not tested; the HTTP/3 unit tests cover validation and option forwarding only.

## Local verification

| Command | Result |
| --- | --- |
| `bun test examples/reference-app/reference-app.test.ts` | PASS — 20 passed, 0 failed. |
| `bun test tests/unit/ca22-serve-lifecycle-route-guards.test.ts tests/integration/app-serve.test.ts tests/unit/diagnostics.test.ts tests/unit/test-server.test.ts tests/golden/golden.test.ts` | PASS — 58 passed, 0 failed, including the unchanged diagnostics golden. |
| `bun run build` | PASS — local ignored `dist/` and `build/` outputs only. |
| `bun run typecheck` | PASS after build (`tsc --noEmit`, TypeScript 7.0.2). |
| `bun check` | PASS after build — no type errors in 407 files. |
| `bun run verify:docs` | PASS — 0 errors, 0 warnings. |
| `git diff --check` | PASS. |

Before the build, both typecheck commands already failed on the clean baseline because bare `lugas` example/test imports resolve their types through the unbuilt `dist/` declarations. Both pass after the normal build prerequisite, with no `tsconfig` or dependency changes.

The review follow-up remains in the working tree only; no follow-up commit, push, merge, publish, tag, or deployment. No release artifacts or Oracle evidence were generated.
