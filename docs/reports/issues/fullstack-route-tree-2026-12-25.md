# Fullstack reference: routeTree typed client in the browser — 2026-12-25

Baseline: `main` at `f4028e4` (merge of #504). Publish/tag/dist-tag/deploy:
**HOLD**, not performed. Beta.9 packet state unchanged by this slice.

## Outcome

New `examples/fullstack/`: one app serving a typed notes API, the SPA
shell (ADR-0037 navigations `/`, `/app/*`), and the browser bundle built
from `browser.ts` at `/assets/browser.js`. The page uses `routeTree` over
`AppContract<FullstackApp>` with an explicit descriptor — Eden-like ease,
no Proxy, no code generation, Standard Schema validator freedom kept.
This closes the remaining fullstack-DX gap from #496/#497: the typed
client was proven server-side and in type-cost, not yet as a served
browser page.

## Files changed (all new, example-scoped)

- `examples/fullstack/app.ts` — notes API (params/query/body schemas),
  secure headers, 16 KiB body budget, SPA shell + bundle asset.
- `examples/fullstack/browser.ts` — `createFullstackTree`,
  `runFullstackFlow`, DOM wiring via structural types (repo lib is
  non-DOM), textContent-only rendering.
- `examples/fullstack/index.html`, `build.ts`, `server.ts`, `README.md`.
- `examples/fullstack/fullstack.test.ts` — 5 tests.
- This evidence file. No `src/`, `package.json`, or workflow changes;
  `dist/` output is already gitignored and tests build into a temp dir.

## Acceptance mapping

- Typed client in browser page + server: shell and bundle served by the
  app itself; bundle content asserted (route path, form id, flow strings)
  so a placeholder cannot pass.
- Params/body/query/response/error proven: one flow over a real loopback
  socket with default fetch — create 201, get by id, patch done, list
  `done=false`, typed 404 (missing) and 422 (empty title) error values,
  delete 204, post-delete 404. Query filter test separates open/done.
- API misses stay JSON 404, never the shell; shell carries security
  headers at `/` and deep navigations.

## Commands / results (local, Bun 1.4.4)

- `bun test examples/fullstack/fullstack.test.ts` — 5 pass, 0 fail,
  30 expect() calls.
- `bun run typecheck` — zero errors in `examples/fullstack/`; the repo
  has 42 pre-existing errors on clean main in this checkout (unbuilt
  `dist/` consumer fixtures), unchanged by this slice (57 with the first
  draft, back to the pre-existing set after fixes; exact-head CI is the
  authority).

## Security considerations

Demo notes are in-memory and unauthenticated, labeled as such in README
and server banner; loopback bind by default, `HOST` opt-in. User text
rendered via `textContent` only. Body budget and secure headers on.
No new dependencies; bundle is same-origin, no inline script.

## Known limitations / deferred

- No auth/session in this example (reference-app covers bearer auth);
  cookie-session fullstack variant is a possible follow-up.
- Bundle is unhashed with `no-cache`; hashed-asset caching is covered by
  `tests/static/spa.test.ts`, not repeated here.
- Browser proof is bundle-content + same-module flow over loopback, not
  a real browser engine run; no DOM emulation dependency added.

## Working-tree state

Branch `agent/fullstack-route-tree`, example + evidence only.
