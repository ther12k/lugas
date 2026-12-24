# 21b27ff7 — Fullstack reference: serve options and loopback `routeTree`

## Baseline and release status

- Starting point: `ther12k/lugas` `main` at `f63e233`, clean worktree on `agent/fullstack-tls-routetree-21b27ff7`.
- **beta.9 qualification is BLOCKED.** It requires fresh evidence from a quiet Oracle run against performance baseline v4 on pinned Bun **1.4.0**, plus owner approval. This slice neither ran nor replaced qualification. Publish/tag/dist-tag remain **HOLD**. See [Oracle baseline v4](494-oracle-baseline-v4.md).
- Repository and Bun types remain pinned to **1.4.0**; the local commands below ran on **1.4.4**. Compatibility scope remains **1.4.0 / 1.4.x** only; no Bun 1.5 support is claimed.

## Outcome and acceptance

| Files | Outcome / acceptance evidence |
| --- | --- |
| `src/internal/prepared-app.ts`, `tests/types/serve-options.test-d.ts` | `app.serve()` now exposes Bun-derived types for `tls`, `http1`, and `http3` while retaining the general passthrough index signature. Compile-time assertions pin the three types. The HTTP flags are documented as experimental. |
| `src/internal/serve.ts`, `src/internal/diagnostics.ts`, `docs/diagnostics.md`, `tests/unit/ca22-serve-lifecycle-route-guards.test.ts` | CA-22 pre-bind/pre-init diagnostics for non-boolean flags (`LUGAS_SERVE_001`), HTTP/3 without TLS (`LUGAS_SERVE_002`), and disabling HTTP/1.1 without explicitly enabling HTTP/3 (`LUGAS_SERVE_003`). Tests assert no native bind or service init on rejection and unchanged forwarding for an accepted combination. |
| `examples/reference-app/reference-app.test.ts`, `examples/reference-app/README.md` | `createReferenceTree(server.url)` uses default global `fetch` to an ephemeral `127.0.0.1` listener. The test covers health, registration, note creation, PATCH/GET, and missing-token `401`. The misleading injected-fetch comment was removed. |
| `docs/reports/issues/21b27ff7-fullstack-reference.md` | Records local evidence and release limits. |

Omitted flags retain Bun's defaults. Lugas checks for missing TLS configuration, including an empty TLS array, but leaves TLS material validation to Bun. The new diagnostics include only option names, not TLS material or rejected values. No router, lifecycle, or TLS-policy changes were made beyond the requested checks.

**HTTP/2:** The pinned Bun serve types have no `http2` option. Where supported, `h2` is negotiated via ALPN over TLS; this slice did not run a self-signed `curl --http2` probe and makes no HTTP/2 support claim. The socket test uses plain HTTP. TLS and QUIC handshakes were not tested; the HTTP/3 unit tests cover validation and option forwarding only.

## Local verification

| Command | Result |
| --- | --- |
| `bun test examples/reference-app/reference-app.test.ts` | PASS — 20 passed, 0 failed. |
| `bun test tests/unit/ca22-serve-lifecycle-route-guards.test.ts tests/integration/app-serve.test.ts tests/unit/diagnostics.test.ts tests/unit/test-server.test.ts` | PASS — 47 passed, 0 failed. |
| `bun run build` | PASS — local ignored `dist/` and `build/` outputs only. |
| `bun run typecheck` | PASS after build (`tsc --noEmit`, TypeScript 7.0.2). |
| `bun check` | PASS after build — no type errors in 407 files. |
| `bun run verify:docs` | PASS — 0 errors, 0 warnings. |
| `git diff --check` | PASS. |

Before the build, both typecheck commands already failed on the clean baseline because bare `lugas` example/test imports resolve their types through the unbuilt `dist/` declarations. Both pass after the normal build prerequisite, with no `tsconfig` or dependency changes.

Working-tree changes only; nothing committed, pushed, merged, published, tagged, or deployed. No release artifacts or Oracle evidence were generated.
