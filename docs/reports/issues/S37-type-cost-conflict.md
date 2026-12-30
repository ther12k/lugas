# S37 — Large-descriptor sibling-conflict type cost

Base: main `d0e0e2a2` (after #584 wildcard routeTree). Publish/tag/dist-tag HOLD.

## Problem

`CheckDescriptor` rejected sibling param/wildcard conflicts by comparing
every descriptor path against every other path (`HasSiblingConflict`
distributing over all paths, `SegmentConflict` re-splitting both sides).
For a generated descriptor over a large contract that is quadratic in the
number of selected paths — the exact case ADR-0041's generated descriptor
targets. The earlier generated-import measurements (1,000-route contract,
100 selected 1.23x explicit, all 896 representable 1.55x) include this
pairwise rescan in every tree-mode instantiation.

## Change

`src/client/route-tree.ts` only, plus type tests:

- Entries carry `[originalPath, unconsumedSuffix]` and are grouped by
  segment once per node — the same trie shape `Groups` already uses for
  node construction — so conflict detection is linear in total segments.
- A node with two differently named param-like segments (`:name`, `*`)
  marks exactly the original paths under either param branch, matching
  the pairwise check's per-path `never` marking; a single param name and
  each static branch recurse for deeper conflicts.
- Runtime construction, descriptor shape, and public API unchanged.

## Semantics pinned by tests

Existing `tests/client/route-tree.test-d.ts` conflict cases (wildcard vs
`:param`, differently named params) still `@ts-expect-error`. Added:
static sibling beside a param is valid, shared param name across
branches is valid, and a deeper differently named param under a shared
prefix still conflicts.

## Verification

Exact-head CI is the authority for this slice (authored via GitHub API;
local clone hit the execution-risk check and was not processed).
Re-measure with `bun run scripts/benchmark-route-tree-types.ts --subset
--generated` on a quiet host before quoting a new ratio; no ratio is
claimed here.
