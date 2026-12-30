---
type: Report
title: S31 llms.txt snippets compile-tested
status: current
tags:
- report
- agents
- docs
---

# S31 — AI easier + fewer tokens: llms.txt snippets are compile-tested

Baseline: `main` at `dd6ee92f` (S30). Owner direction (2026-12-30): make
AI development with Lugas easier and use fewer tokens. A canonical
snippet that does not compile costs an agent repair turns — the opposite
of both goals.

## Finding

S30 shipped `llms.txt` in the package and made the snippets look
self-contained, but nothing compiled them. Read plainly, two of the
three fences were not standalone: the guard fence used `guard`/`json`
without importing them, and the client fence imported
`type app from "./app"` while the server fence never exported `app`, so
the pair could not typecheck together.

## Change

- `scripts/generate-llms.ts` + regenerated `llms.txt`: server fence
  merges imports and ends `export default app;`; guard fence imports
  `{ guard, json }` and exports `authGuard`; client fence proves the
  narrowed result with `if (result.ok) console.log(result.data.id);`
  instead of a comment claim. Net +9 chars (3,992 -> 4,001; ~1,000
  estimated tokens at chars/4, estimate not a tokenizer measurement).
- `tests/docs/fixtures/llms/{app,client,guard}.ts`: the three fences
  verbatim. Root typecheck includes `tests/`, so the fixtures compile
  against the real public API (`lugas`, `lugas/client`, `zod`) exactly
  as an agent would copy them, including the `./app` type import
  resolving to the server fence's default export.
- `tests/docs/llms.test.ts`: fence/fixture verbatim drift guard (same
  pattern as README snippets, #328) — editing a snippet without its
  fixture, or vice versa, fails; a non-compiling snippet fails
  typecheck in verify/CI.

## Verification

API-authored slice (clone execution-risk check; no local checkout
execution). Exact-head CI is the authority for typecheck (fixtures),
docs tests (fence/fixture equality), generate-llms `--check` inside
verify, and the full suite. Fence/fixture equality also checked
textually before push (3/3). Visual: NOT REVIEWED (no UI).

## Limitations / HOLD

`llms-full.txt` fences are not yet compile-tested (its server fence
references an undefined `authGuard`); that is the next AI-surface
slice, not silently claimed here. No API change, no scaffold. Token
figures are chars/4 estimates. Publish/tag/dist-tag HOLD. Perf #519
0/3, #451 unsigned, Baseline/RC soak not qualified.
