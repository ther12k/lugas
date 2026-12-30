# #523 residual — wildcard representable in routeTree + generator

Baseline: main `f15dbf1` (merge #582). Publish/tag/dist-tag HOLD.

## Problem

#523 aligned wildcard in the canonical client (`params: { "*": ... }`),
but `routeTree()` rejected every wildcard path and `lugas client-tree`
skipped wildcard rows — a wildcard route still had to be declared twice
or dropped from the tree.

## Fix

- `src/client/route-tree.ts`: final `/*` is a callable node binding
  `{ "*": string | readonly string[] }`; encoding/validation of the
  value stays in the canonical client (`LUGAS_CLIENT_003` for bad array
  elements). Static siblings coexist as enumerable properties.
  Non-final/embedded wildcards, callable `then` before `*`, and `*`
  beside a `:param` sibling fail construction with the same rules as
  params.
- `src/cli/client-tree.ts`: final-wildcard rows generate (incl. derived
  HEAD); non-final/embedded skip with reason; `*` vs `:param` sibling
  conflict fails naming both paths.
- Docs `docs/client.md` + website mirror, ADR-0039 dated amendment.

No public export, dependency, workflow, or protected-file change.

## Verification

- `bun test tests/client/route-tree.test.ts tests/cli/client-tree.test.ts`
  — wildcard dispatch (string/array encoding, static sibling, binding
  errors), construction rejects, generator emit/skip.
- `bun run build && bun run typecheck:root` clean (wildcard call site
  is typed in the dispatch test).
- Full `bun run verify` + exact-head CI: see PR checks.
- Visual: NOT REVIEWED (no UI surface; docs text only).

## Merge notes

Refs #523 (issue stays open pending owner close decision).
Merge only on Luna + Dot final ≥95 at exact head + exact-head CI green.
Publish/tag/dist-tag HOLD.
