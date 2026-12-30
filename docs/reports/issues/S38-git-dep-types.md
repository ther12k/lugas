# S38 — Git dependency types (#583)

Base: main `868eee48`. Publish/tag/dist-tag HOLD.

Dogfood Simpul pinned Lugas via git dependency: runtime resolved the
`bun` condition to `src/`, but `tsc` followed `types: ./dist/*.d.ts`,
and `dist/` is not committed — TS2307 without a `paths` workaround.

Fix: each subpath's `bun` condition is now nested
`{ types: ./src/..., default: ./src/... }` declared after `lugas-dist` (so `--conditions=lugas-dist` still wins) and before `types`, so a
consumer with `customConditions: ["bun"]` (now in the getting-started
tsconfig recipe) resolves types from the same source Bun runs.
Consumers without the condition keep the published `dist/` declarations
unchanged; runtime resolution is unchanged for Bun and Node.
`lugas/client/browser` remains bundle-only and is documented as such.

API-surface snapshot/flattening and `docs/api-freeze.md` inventory pin
the nested `bun[types]`/`bun[default]` conditions in declared order.
Exact-head CI is the authority (API-authored; clone not processed).
