---
type: Architecture Decision Record
title: 'ADR-0041 — Generated Route Tree Descriptor From the Manifest'
status: accepted
tags:
- adr
- architecture
- client
- cli
- '0041'
---

# ADR-0041 — Generated Route Tree Descriptor From the Manifest

## Status

Accepted for issue [#524](https://github.com/ther12k/lugas/issues/524).
Amends [ADR-0039](0039-explicit-route-tree-facade.md): the descriptor stays
explicit, enumerable, and Proxy-free, but it no longer has to be authored by
hand. Explicit `createClient()` methods remain canonical. Publication remains
on hold; this is an unreleased `main` CLI command.

## Context

ADR-0039 requires a path/verb descriptor because TypeScript types are erased:
nothing at runtime can enumerate which verbs to install from `AppContract`
alone. That made every tree route declared twice — once in the server
`defineApp` routes, once in the client descriptor — which is the main setup
gap against Eden Treaty, where the app type alone builds the tree.

The missing runtime fact already exists. `app.manifest`
(`lugas-manifest-v1`, ADR-0014/0017) is frozen runtime truth captured at
`prepareApp()` time: one row per declared method/path, readable without
starting a server, and already exposed through `lugas inspect`. Deriving the
descriptor from the manifest declares each route once, on the server, and
keeps compile-time and runtime facts in their separate systems.

## Options evaluated

Type cost below is from `scripts/benchmark-route-tree-types.ts --subset`
re-run on this branch (Bun 1.4.4, TypeScript 7.0.2, shared Linux x64,
AMD EPYC 9D25; one cold sample per cell, instantiations are the metric).
Hand-written ratios reproduce ADR-0039: ~10% selected 0.79–1.00× explicit,
25% 0.90–1.26×, 50% 1.01–1.42×, 100% 1.08–1.52×. The generated-module
import was then measured separately (`--subset --generated`, descriptor
rendered by the real generator and imported as user code imports it):
importing the descriptor adds instantiations over the inline form.
Selection is restricted to explicit-method routes the CLI can emit (bare
native `Response` fixture routes are manifest `*` rows): 1,000-route
contract at 100 selected 1.23× explicit (inline 1.00×), 250 selected
1.39× (inline 1.26×), all 896 representable routes 1.55×; 100-route
contract at 10 selected 1.15×. The bounded subset story for generated
descriptors is therefore ~10% of a large contract within the 1.25× budget;
larger shares must be measured on the actual descriptor. The 1.25×
full-tree budget from ADR-0039 is still not met at 500–1,000 routes, so
the tree stays a selected-subset façade under every option.

- **(a) Type-only descriptor + generated runtime verb list.** Split the
  descriptor into a type the compiler derives and a verb list codegen emits.
  Rejected: two artifacts must agree, and the type half still needs the
  contract-to-descriptor derivation ADR-0039 could not bound. Type cost is
  the tree column above at best, with a new mismatch class between halves.
- **(b) Server exports a serializable manifest the client imports at
  runtime.** Rejected as the default: importing the app module in a browser
  bundle pulls server code (validators, services, secrets-adjacent config)
  into the client graph; importing a JSON snapshot instead widens literal
  types unless it is `as const`, at which point it is a generated descriptor
  with worse ergonomics. Fetching a manifest endpoint adds async setup,
  runtime discovery, and a route-enumeration surface to secure. Type cost
  for the same selection is again the tree column; the cost is paid in
  bundle and trust boundary, not instantiations.
- **(c) Keep the explicit descriptor, generate it from the manifest.**
  Chosen. The generated module is the same `as const` literal shape a human
  would write; measured generated-import instantiation counts are higher
  than inline (above) but bounded for subset selection. No Proxy, no
  runtime discovery, enumerable nodes,
  wildcard/reserved-verb rules unchanged (ADR-0039). The only new step is a
  CLI generation the developer runs when routes change, with a `--check`
  drift gate for CI.
- **(d) Status quo.** Rejected: double declaration is the reported DX gap;
  type-checking catches drift but authoring cost doubles and large APIs are
  discouraged from the tree for setup reasons unrelated to type cost.

A Proxy tree derived from the app type (Eden's mechanism) remains rejected
for the ADR-0039 reasons: no enumerable runtime shape without runtime
metadata, and it would supersede the explicit-API rule. This ADR does not
supersede that rule; it removes the duplicate declaration inside it.

## Decision

- Add `lugas client-tree <entry>` to the existing CLI. It loads the app in
  the same bounded subprocess as `routes`/`inspect` and emits a TypeScript
  module exporting `generatedRouteTreeDescriptor` (`as const`) plus its
  type. Output goes to stdout, or atomically to `--out <file>`.
- `--only <path>` (repeatable) selects exact paths for the subset story;
  each selected path gets every explicit-method verb the manifest declares
  for it. Unknown or unrepresentable selected paths fail closed. Without
  `--only`, every representable explicit-method row is emitted — measure
  before adopting that for a large API (type cost above).
- `--check <file>` regenerates in memory and fails if the committed file
  differs. Drift is selection-scoped: with `--only`, adding a verb to a
  selected path (or an unrepresentable row in scope — skipped identity is
  embedded in the generated bytes) fails CI until regeneration, while a
  route outside the selection intentionally does not. Unrestricted
  generation (no `--only`) makes every representable route addition drift.
- Only explicit method rows are emitted. Any-method (`*`) rows are never
  expanded: manifest v1 cannot distinguish a bare `route()` descriptor
  (contract `ALL`) from a bare native `Response` (contract `GET`) or a
  websocket upgrade, and guessing verbs would manufacture leaves the
  contract rejects or the HTTP client must not call. Wildcard, reserved
  verb-segment, callable-`then`, and invalid-param paths follow the
  `routeTree()` construction rules. Unrepresentable rows in scope are
  reported as skipped; `--strict` makes any skip a failure. Conflicting
  param siblings (`/a/:id` vs `/a/:slug`) fail naming both paths instead of
  silently dropping one.
- Generation is deterministic: paths sorted by code unit, verbs in
  canonical client order, duplicates deduped, no entry path or timestamp in
  the output. The descriptor is still checked against `AppContract` at the
  `routeTree()` call site, so a stale generated file that names a removed
  route is a compile error even before `--check` runs.
- `create-lugas` and starter templates (#457) stay blocked until stable
  0.1.0 closure and owner dispatch, including package/name approval. This
  slice ships no new package; when templates land they should generate this
  descriptor rather than hand-write one.

## Migration example

Before — descriptor declared a second time by hand:

```ts
const tree = routeTree(createReferenceClient(baseUrl, customFetch), {
  "/health": ["get"],
  "/auth/register": ["post"],
  "/notes": ["post"],
  "/notes/:id": ["get", "patch"],
} as const);
```

After — routes declared once on the server; the descriptor is generated
(`examples/reference-app/route-tree.generated.ts`, committed):

```bash
lugas client-tree examples/reference-app/app.ts \
  --only /health --only /auth/register --only /notes --only /notes/:id \
  --out examples/reference-app/route-tree.generated.ts
# CI drift gate, same flags:
lugas client-tree examples/reference-app/app.ts \
  --only /health --only /auth/register --only /notes --only /notes/:id \
  --check examples/reference-app/route-tree.generated.ts
```

```ts
import { generatedRouteTreeDescriptor } from "./route-tree.generated";

const tree = routeTree(
  createReferenceClient(baseUrl, customFetch),
  generatedRouteTreeDescriptor,
);
```

Selection is by path, so `/notes` now also exposes its declared `get` leaf.
Verb-level subsetting is not generated: keep a hand-written descriptor for
that case, or select fewer paths.

## Consequences

- Setup is Eden-like in the dimension that mattered (declare once) without
  Eden's mechanism: call sites, enumerable shape, and status-discriminated
  results are unchanged from ADR-0039.
- A generated file is checked-in code. Reviewers see route-surface changes
  as diffs; `--check` in CI is the enforcement, and the contract type-check
  is the backstop.
- Bare-descriptor (`ALL`) rows do not appear in generated trees until
  manifest v1 can distinguish them; `--strict` surfaces that instead of
  hiding it. An explicit-method websocket route (`GET: websocket(...)`) is
  indistinguishable from an HTTP route in manifest v1 and does generate a
  leaf; calling it over HTTP returns the upgrade rejection (426), the same
  as the explicit client today. Exclude such paths with `--only` selection
  until the manifest carries transport kind.
- Client correctness mismatches in #523 (wildcard, literal colon, HEAD)
  are orthogonal: generation mirrors today's `routeTree()` rules and must
  be updated with them, not ahead of them.

## Amendment (2026-12-30): derived HEAD-from-GET leaf

#523 landed the HEAD-from-GET rule in the canonical client and in
`routeTree()` descriptor validation, but the generator still emitted only
explicit manifest rows, so a generated descriptor under-represented every
GET path (no `head` leaf where a hand descriptor may list one). Per the
consequence above — generation mirrors `routeTree()` rules and is updated
with them — the generator now derives `head` for each representable
explicit GET row. This is not verb guessing: the derivation is the
documented server behavior, an explicit HEAD row dedupes, and any-method
rows remain unexpanded. Known boundary: manifest v1 cannot see type-level
`never`/optional `HEAD`/`ALL` entries beside a usable GET, where descriptor
validation conservatively blocks the fallback, so `--no-derived-head`
preserves explicit-only generation for those contracts (mode recorded in
the generated header; `--check` must use the same flag), keeping the
previously valid generated `get` leaf instead of forcing a hand descriptor.
Evidence:
`docs/reports/issues/524-head-fallback.md`.

## Amendment (2026-12-31): ALL expansion + websocket transport fact

The manifest already distinguished a bare lugas descriptor
(`kind: "lugas"`, method `"*"`) from native any-method rows; only the
websocket case was indistinguishable. The manifest therefore gains one
additive v1 field, `transport: "websocket"`, present only on websocket
descriptor rows (docs/manifest-v1.md records its runtime source).
Generation now expands a proven bare-descriptor row to all seven verbs
(the contract `ALL` entry, not a guess), and skips native any-method and
websocket rows with a precise reason — an explicit `GET: websocket(...)`
route no longer generates `get`/`head` leaves that would only return the
426 upgrade rejection. Legacy manifests without `kind` still skip
any-method rows; unknown `kind`/`transport` values fail closed. Known
boundary unchanged: type-level `never`/optional entries beside `ALL` are
not manifest facts, so a contract that blocks a verb at the type level
still surfaces as a descriptor compile error at the call site.
Evidence: `docs/reports/issues/524-transport.md`.
