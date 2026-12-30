# #524 residual — ALL expansion + websocket transport fact

Baseline: main `83a95775` (merge #581). Publish/tag/dist-tag HOLD.

## Problem

ADR-0041 generation skipped every any-method (`*`) row and generated
HTTP leaves for explicit websocket routes, because the manifest could not
distinguish a bare `route()` descriptor (contract `ALL`) from a bare
native value or a websocket upgrade. In fact `kind` already separated
lugas from native; only websocket rows were indistinguishable. A bare
descriptor therefore still had to be declared twice (server + hand
descriptor), and `GET: websocket(...)` generated `get`/`head` leaves
that only return the 426 upgrade rejection.

## Fix

- Manifest v1 additive field `transport: "websocket"`, present only on
  websocket descriptor rows (explicit-method; bare websocket descriptors
  are not a supported declaration shape today). Recorded in
  `docs/manifest-v1.md` with its runtime source, per the v1 additive
  policy; absent means ordinary HTTP, key order canonical
  (kind → transport → validates), omitted entirely when absent so
  existing manifests stay byte-identical.
- `lugas client-tree` generation:
  - `*` + `kind: "lugas"` + no transport expands to all seven verbs
    (contract `ALL` truth, `--no-derived-head` does not shrink it).
  - Websocket rows (any method) skip with a precise reason; no more
    manufactured 426 leaves.
  - Native any-method and legacy kind-less rows skip with precise
    reasons; unknown `kind`/`transport` values fail closed.

## Files

- `src/internal/route-fact.ts`, `src/internal/prepared-app.ts` —
  transport fact capture, canonical fact key order.
- `src/cli/client-tree.ts` — parse kind/transport, ALL expansion,
  websocket/native/legacy skips.
- `tests/cli/client-tree.test.ts`, `tests/unit/manifest-routes.test.ts`.
- `docs/manifest-v1.md`, `docs/client.md` + website mirrors,
  ADR-0041 dated amendment, this report. llms/agent-docs regenerated.

No public export, dependency, workflow, or protected-file change.
Manifest format literal stays `lugas-manifest-v1` (additive policy).

## Acceptance mapping (#524)

- Route declared once propagates: bare descriptor now generates the
  full verb set; `--check` drift gate unchanged.
- No Proxy/runtime discovery; enumerable nodes; wildcard/reserved rules
  unchanged (unrepresentable ALL paths still skip with reason).
- Type cost: ALL paths carry seven verbs; `--only` subset guidance in
  ADR-0041 unchanged.

## Known limitations

- Type-level `never`/optional entries beside `ALL` are not manifest
  facts; descriptor validation at the call site remains the backstop
  (compile error, not a silent wrong leaf).
- Native any-method rows still skip: bare native values have no single
  contract verb set the generator may assert.
- Bare `websocket(...)` path-level declaration is unsupported by
  `defineApp` today (diagnostic at composition); only explicit-method
  websocket rows exist, and they now skip generation.

## Verification

- `bun test tests/cli/client-tree.test.ts tests/unit/manifest-routes.test.ts`
  plus manifest truth/capabilities/integration suites.
- Full `bun run verify` + exact-head CI: see PR checks.
- Visual: NOT REVIEWED (no UI surface; docs text only).

## Merge notes

Refs #524 (issue stays open pending owner close decision, as with #523).
Merge only on Luna + Dot final ≥95 at exact head + exact-head CI green.
Publish/tag/dist-tag HOLD.
