---
type: Report
title: S33 all-optional query/headers slot key optional
status: current
tags:
- report
- client
- dx
---

# S33 — AI easier: all-optional query/headers no longer force the slot key

Baseline: `main` at `656ba7c0` (S32). S32 compile-testing caught the
friction: a route whose query schema is entirely optional
(`z.object({ verbose: z.boolean().optional() })`) still forced every
client call to pass `query: {}` — a compile error an agent (or human)
only discovers by trial, costing repair turns.

## Change

- `src/client/types.ts`: `MethodQueryInput`/`MethodHeadersInput` make
  the slot key itself optional when `{}` is a valid slot input
  (all-optional schema). Required-field schemas keep the required key.
  `RequiresInput` detection becomes `{} extends SlotInput`, so a route
  with only all-optional query/headers is callable with no input
  object at all. Body is deliberately unchanged: omitting a declared
  JSON body is a runtime parse concern, not just a typing one.
  `routeTree()` leaves inherit via `MethodCallInput`.
- `tests/types/client-required-input.test-d.ts`: all-optional query
  and headers callable with no input / `{}` / slot present;
  required-field query still `@ts-expect-error` when omitted.
- `llms-full.txt` testing fence drops the `query: {}` workaround
  (generator + fixture in lockstep) — the compile-tested snippet now
  proves the fix.

## Verification

API-authored slice (clone execution-risk check). Exact-head CI is the
authority: typecheck (type tests + fixtures), full suite, docs
generators `--check`. Visual: NOT REVIEWED (no UI).

## Limitations / HOLD

Union query/headers inputs become key-optional only when every branch
accepts `{}` (Luna P2); a required branch keeps the key required,
covered by a union type test. No
runtime change. Publish/tag/dist-tag HOLD. Perf #519 0/3, #451
unsigned, Baseline/RC soak not qualified.
