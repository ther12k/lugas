---
type: Report
title: S32 llms-full.txt snippets compile-tested
status: current
tags:
- report
- agents
- docs
---

# S32 — AI easier + fewer tokens: llms-full.txt snippets compile-tested

Baseline: `main` at `5909668a` (S31). S31 made the three `llms.txt`
fences compile-tested and disclosed `llms-full.txt` as the deferred
follow-up. This slice closes it.

## Finding

None of the seven `llms-full.txt` TypeScript fences was standalone:
the server fence referenced an undefined `authGuard` and never
exported `app`; validation/guards/responses fences used
`route`/`z`/`guard`/`json`/helpers without imports (validation handler
returned nothing); the client fence used an undefined `app` and called
`client.get("/users/42", ...)` — a literal path the typed client
rejects, teaching agents a call that does not compile; testing and
manifest fences used an undefined `app`.

## Change

- `scripts/generate-agent-docs.ts` + regenerated `llms-full.txt`: all
  seven fences compile as written, with the `./app` prerequisite
  (server fence saved as `app.ts`) stated in the text — merged imports, `authGuard` defined and
  used, `export default app;`, validation handler returns a typed
  `json(...)`, responses exported as one array, client/testing call
  `"/users/:id"` with `params`, `./app` imports resolve to the server
  fence. Net +579 chars (8,939 -> 9,518; ~110 estimated tokens at
  chars/4) — correctness over brevity for the full reference; the lean
  `llms.txt` stays ~1,000 estimated tokens.
- `tests/docs/fixtures/llms-full/{app,validation,guards,responses,
  client,testing,manifest}.ts`: fences verbatim; root typecheck
  compiles them against the real public API.
- `tests/docs/llms.test.ts`: fence/fixture verbatim drift guard with
  unclosed-fence assertion, same as S31.

Compile-testing immediately caught a real DX friction: a route with an
optional query schema still requires the `query` key in client call
input (exact-optional input type), so the testing fence passes
`query: {}`. Whether optional slots should make the key itself
optional is a client-typing question for a later slice, recorded here
rather than silently worked around.

## Verification

API-authored slice (clone execution-risk check). Exact-head CI is the
authority for typecheck, docs tests, generate-agent-docs `--check`
inside verify, and the full suite. Fence/fixture equality checked
textually before push (7/7). Visual: NOT REVIEWED (no UI).

## Limitations / HOLD

`skills/lugas/SKILL.md` fences are not yet compile-tested; next
AI-surface slice, not claimed here. No API change. Token figures are
chars/4 estimates. Publish/tag/dist-tag HOLD. Perf #519 0/3, #451
unsigned, Baseline/RC soak not qualified.
