---
type: Architecture Decision Record
title: 'ADR-0039 — Explicit Route Tree Façade'
status: accepted
tags:
- adr
- architecture
- client
- '0039'
generated:
  by: ccs/gpt-6.2-sol
  at: '2026-12-24T02:40:18+00:00'
---

# ADR-0039 — Explicit Route Tree Façade

## Status

Accepted for the opt-in façade in job `266bc62b`. Explicit methods on `createClient()` remain canonical.

## Context

[ADR-0009](0009-own-explicit-typed-client.md) excluded tree syntax in v0.1, left room for a façade over the same contract, and requires a separate ADR and benchmarks when revisiting a tree client. Consumers want Eden-like autocomplete at call sites without coupling to Elysia or inferring runtime facts from erased types. A path list alone cannot determine which verbs to install: every canonical client has the same method functions at runtime.

## Decision

- Export `routeTree(client, descriptor)` from `lugas/client`. The descriptor explicitly maps selected literal paths to non-empty lists of unique lowercase verbs. TypeScript checks the pairs against the same validator-agnostic `AppContract`; runtime validates shape and path syntax, not the erased contract. There is no discovery, Proxy, or new dependency.
- Materialize ordinary objects and callable nodes with enumerable route and verb properties. Static and parameter siblings can coexist; two differently named parameter siblings at one node cannot. Each callable binds one string path parameter and passes accumulated params to the canonical client. Registered root verbs live directly on the root.
- Leaves take the canonical query, headers, body and platform options without a `params` slot. URL construction, request/response handling and the status-discriminated result still belong to the explicit client. No server or router behavior changes.

## Alternatives considered

- **Copy Eden Treaty's Proxy tree:** rejected. Deriving all path/verb properties from an Elysia app type gives shorter setup, but cannot supply the enumerable runtime shape we want without additional runtime metadata.
- **Code generation:** rejected for this slice. It would add a build step to an otherwise opt-in client helper.
- **A path binder only:** simpler, but repeats full path literals at call sites and loses segment-by-segment autocomplete. Keep explicit calls for patterns outside the façade instead.

## Consequences

- Setup lists both paths and verbs; call sites are short, and unlisted pairs are absent in the types and at runtime. A duplicate path key cannot survive in a JavaScript object; combine verbs in one entry. No claim is made that JavaScript construction verifies server capabilities.
- The seven lowercase verb names are reserved static segments. Wildcards, empty segments, trailing slashes other than root, and ambiguous parameter siblings are excluded. The canonical client remains available for valid routes outside this shape.
- Type recursion consumes one path segment at a time and looks up methods at the exact terminal path. The façade's type cost at 1,000 routes has **not** been benchmarked; the existing explicit-client benchmarks do not cover it. Benchmark 25–1,000 routes before making scale claims or recommending the façade as a default.

## Validation

Runtime and type tests cover descriptor selection, inputs and status narrowing, callable and static siblings, nested params, and invalid descriptors. The reference app exercises the façade with injected fetch, and the M3-014 browser tests cover the same module in a Bun-free bundle. See `docs/reports/issues/266bc62b.md` for exact verification commands and outcomes.
