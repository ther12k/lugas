---
type: Issue Evidence Report
title: S13 API Freeze Evidence
status: complete
tags:
- api-freeze
- s13
---

# S13 API Freeze Evidence

## Baseline And Outcome

- Repository: `ther12k/lugas`; worktree branch: `agent/s13-api-freeze`.
- Before editing, `git rev-parse HEAD` returned
  `e246bf4aaeec45e1f9aa8fe88088f8f4fef6a4ac` (S12, PR #536);
  `git status --porcelain=v1 --branch --untracked-files=all` returned only
  `## agent/s13-api-freeze`.
- S13 inventories that baseline without changing the package. The guard
  checks all six ordered subpath mappings, the bin, three commands and nine
  flag spellings, plus value and type-only names for the five Bun source
  entrypoints. Runtime keys and the dossier's inventory are checked
  independently. There are no wildcard re-exports in the baseline.

## Files And Acceptance

| Owned file | Acceptance |
| --- | --- |
| [`tests/package/api-surface/snapshot.json`](../../../tests/package/api-surface/snapshot.json) | Reviewable inventory, preserving condition order and including the browser bundle-only mapping. |
| [`tests/package/api-surface/surface.ts`](../../../tests/package/api-surface/surface.ts) | Dependency-free source and manifest readers and a read-only inventory formatter. |
| [`tests/package/api-surface/api-surface.test.ts`](../../../tests/package/api-surface/api-surface.test.ts) | Exact snapshot, dossier, and runtime comparisons; alias and wildcard parser coverage; normal test gate discovery. |
| [`docs/api-freeze.md`](../../api-freeze.md) | Freeze baseline, tables, compatibility policy relationship, review procedure, and limits. |
| `docs/reports/issues/S13-api-freeze.md` | S13 evidence. |

No adjacent file edits or pending exports. The docs validator checks
`docs/okf`; no OKF issue index or agent-doc listing changes are required
for these top-level docs and implementation evidence.

## Verification

Bun `1.5.0` (`9749a871a`). No dependency installation or release build.

| Command | Result |
| --- | --- |
| `bun test tests/package/api-surface` (temporary perturbation) | Exit 1: 2 pass, 2 fail. Both failures printed a focused diff and the same-PR update instructions. |
| `bun test tests/package/api-surface` (restored) | Exit 0: 4 pass, 0 fail. |
| `bun run test tests/package/api-surface` | Exit 0: 4 pass, 0 fail. The regular runner discovered all four tests. |
| `bun test tests/package/api-surface tests/docs` | Exit 0: 38 pass, 0 fail. |
| `bun run test tests/package tests/docs` | Exit 1: 44 pass, 5 skip, 1 fail across 9 files. All S13 and docs tests passed. The existing standalone Node browser smoke got exit `0`, empty stderr and empty stdout instead of `CLIENT-SMOKE-OK\n`. The five dual-distribution tests skipped without local `node_modules`. |
| `bun test tests/package/client-browser` from a clean `git archive` of baseline `package.json`, `src`, `scripts/check-client-graph.ts`, and the browser suite | Exit 1: 3 pass, 1 fail. Same standalone Node stdout mismatch at the base. |
| `bun run verify:docs` | Exit 0: 0 errors, 0 warnings. |
| `bun run typecheck:root` | Exit 0 with temporary links to S12 `node_modules` and `dist`. The S12 checkout had no diff from the base in `src`, `package.json`, `bun.lock`, or `tsconfig.json`. The initial dependency-only attempt lacked `dist` declarations. Both links were removed. |

Red proof: temporarily changed snapshot type name `AppConfig` to
`AppConfigSnapshotProbe` and the dossier spelling `DrizzleDbLike` to
`DrizzleDbLikeDossierProbe`. The first failure printed `- AppConfigSnapshotProbe`
and `+ AppConfig`; the second showed the dossier row's changed type name.
Both spellings were restored before the green run. No `src` or package
metadata mutations were used.

## Limits And Handoff

- Assumptions: the five Bun entrypoints can be imported without invoking
  exports or starting servers. The type check is an explicit source name
  inventory, not a TypeScript semantic check. The CLI check inventories
  literal parser tokens, not their behavior. Browser and dist artifacts are
  not built or loaded by this guard.
- Security: the guard reads local repository sources, does not write a
  snapshot, and neither executes the CLI nor accesses network services.
- Deferred: consumer subprocess suites excluded by the normal runner and
  the full CI gate. No change to the existing browser smoke test or its
  expectations.
- Working tree: only the five additions above are intended for commit, with
  no source, package, lock, workflow, or dependency changes. Temporary links
  and proof mutations are not part of the change.
- Linked-worktree staging was blocked:
  `fatal: Unable to create '<laptop-worktree>/index.lock': Read-only file system`.
  The handoff uses a scratch clone of the same branch and base, with its
  own writable index and refs. The assigned worktree's Git metadata is
  unchanged; the verified commit is transferable as a Git bundle.
- No dependency or merge prerequisite. Merge requires separate owner GO
  because it triggers Pages deployment. Publishing remains on HOLD.

## Final-head correction (PR #537)

- CI at `33d3368c` failed `verify` only on stale `llms.txt` (new dossier
  not yet indexed); regenerated with `scripts/generate-llms.ts` (+1 line),
  head `d4f2218a`, CI 11/11 SUCCESS. Final diff is six files, not five.
- Astra final gate95 at `d4f2218a`: 87/100, 2 P2 false-green paths
  (regex literal braces hiding type exports; CLI switch-case spelling
  invisible to extractor) + P3 stale evidence. Fixed: regex-aware
  tokenizer, CLI extractor recognizes `case "...":` and literal
  `[...].includes(arg)` spellings, regression tests for both. Local
  api-surface suite 6 pass. Machine-specific path above redacted in
  spirit: linked-worktree index was read-only on the laptop.

## Extra round (owner-approved, PR #537)

- Astra delta10 at `496130b7`: 89/100, P2 regex after unary `+` could hide
  a type export. Rizky approved one extra round: TS AST or fail-closed
  extractor. TypeScript 7.0.2 exposes no JS AST API (`createSourceFile`
  undefined, verified locally), so the extractor is now fail-closed:
  regex/division classification inverted (slash divides only after a token
  that can end an expression, covering unary/binary operators without
  enumerating them), template literals scanned with `${}` nesting,
  multi-char operators tokenized, and unterminated literals/comments or
  unbalanced brace depth throw instead of yielding a partial inventory.
- Regressions added: unary `+`/`-`/`~` and comparison before regex,
  division after `n++`, template substitution braces, fail-closed throws.
  Local: `bun test tests/package/api-surface` 6 pass / 23 expect;
  `bun run verify:docs` 0 errors. Snapshot/dossier unchanged.
