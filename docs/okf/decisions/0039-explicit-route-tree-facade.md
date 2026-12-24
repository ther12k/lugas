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

- Export `routeTree(client, descriptor)` from `lugas/client`. The descriptor explicitly maps selected concrete literal paths to non-empty readonly tuples of unique lowercase verbs (inline literals infer as readonly). The typed tree exposes only concrete, required paths with a possible verb list. Mutable tuples and open index signatures that allow verb lists are rejected. TypeScript checks the pairs against the same validator-agnostic `AppContract`, but the tree requires concrete declared keys: a contract index signature or open template-literal pattern does not prove a route or verb is registered. Use the explicit client for pattern-only contracts; it accepts matches to the contract pattern without proving concrete registration. Runtime validates shape and path syntax, not the erased contract. There is no discovery, Proxy, or new dependency.
- Require support in every contract variant. Within a union method map, canonical lookup uses common keys: a specific verb needs a required entry in every variant, and `ALL` fills only keys absent in every variant. An optional or variant-specific override cannot be hidden behind the fallback, nor can a matching index signature that the canonical lookup would treat as a specific key.
- Materialize ordinary objects and callable nodes with enumerable route and verb properties. Static and parameter siblings can coexist; two differently named parameter siblings at one node cannot. Each callable binds one string path parameter and passes accumulated params to the canonical client. Registered root verbs live directly on the root.
- Leaves take the canonical query, headers, body and platform options without a `params` slot. URL construction, request/response handling and the status-discriminated result still belong to the explicit client. No server or router behavior changes.

## Alternatives considered

- **Copy Eden Treaty's Proxy tree:** rejected. Deriving all path/verb properties from an Elysia app type gives shorter setup, but cannot supply the enumerable runtime shape we want without additional runtime metadata.
- **Code generation:** rejected for this slice. It would add a build step to an otherwise opt-in client helper.
- **A path binder only:** simpler, but repeats full path literals at call sites and loses segment-by-segment autocomplete. Keep explicit calls for patterns outside the façade instead.

## Consequences

- Setup lists both paths and verbs; call sites are short, and unlisted pairs are absent at runtime. An optional path supplied at runtime can be materialized but is not exposed in the typed tree. A duplicate path key cannot survive in a JavaScript object; combine verbs in one entry. No claim is made that JavaScript construction verifies server capabilities.
- The verb tuples must remain immutable; use fresh inline or `as const` tuples and leave them unchanged, or freeze shared tuples. TypeScript's `readonly` alone cannot detect edits via a mutable alias. Mutation before construction is unsupported and can leave a typed leaf absent. The builder snapshots the verb lists without freezing caller arrays, so later mutation does not affect existing trees.
- The seven lowercase verb names are reserved static segments. Wildcards, empty segments, trailing slashes other than root, and ambiguous parameter siblings are excluded. A static `then` directly followed by a param is also rejected at any depth: a callable `then` would make its parent thenable. Non-callable `then` nodes are allowed. The canonical client remains available for valid routes outside this shape.

## Type cost

Concrete contract paths are filtered once per descriptor; allowed verbs are derived from one indexed entry per path in each contract variant. The tree filters to guaranteed paths, groups suffixes by their next segment once per level, and recurses into each group. A terminal suffix marks a leaf in the group: an optional parent path does not acquire methods just because a required child exists. Static siblings do not rescan the whole path union, and routes sharing a param still produce a single callable.

Run `bun run scripts/benchmark-route-tree-types.ts` (or `--smoke` for 25 routes, `--subset` for the selected-subset matrix below). The probe makes a cold `tsc --extendedDiagnostics` invocation per mode/size using the committed M3-005 app fixtures and forces the return type for the same verb on every path. It measures compiler work, not runtime, editor latency, or type cost for every possible route topology. Single runs on a shared Linux x64 VM (4 vCPUs, AMD EPYC 9D25; Bun 1.4.4, TypeScript 7.0.2); wall-clock timings are sensitive to contention. Each cell gives instantiations / compiler check seconds.

| Routes | Explicit at `c6609778` | Tree at `c6609778` | Explicit after round 4 | Tree after round 4 |
|---:|---:|---:|---:|---:|
| 100 | 322,316 / 0.526 | 859,170 / 0.984 | 322,598 / 4.244 | 384,121 / 1.080 |
| 500 | 2,541,528 / 2.148 | 15,019,420 / 15.553 | 2,541,810 / 5.543 | 3,641,071 / 3.931 |
| 1,000 | 8,014,724 / 9.453 | 57,470,182 / 46.158 | 8,015,006 / 8.505 | 12,213,023 / 42.159 |

At 1,000 routes the current tree cuts instantiations by about 79% from the original tree, but still costs 1.52× explicit calls. The façade stays opt-in for selected subsets; prefer explicit calls for large APIs. Before recommending or publishing the façade as a full-tree default, require at most **1.25× explicit-client instantiations** at both 500 and 1,000 routes in this probe. That limits the additional compiler work to 25% for a syntax-only convenience and uses the more reproducible metric than timing on a shared host. The present results do not meet that budget.

### Selected subsets (job 5723ae0d)

`--subset` keeps the full contract fixture but selects a deterministic evenly spaced 10/25/50/100% of its routes (floor, at least one). Both modes force the return type for exactly the selected path/verb pairs, so the ratio compares selected-route call-site cost on a common contract import; it does not measure an application that also forces explicit types for the unselected remainder. Single cold run, same toolchain/host as above; instantiation counts are the reproducible metric, check times on the shared host are not used for the guidance. The 100% cells reproduce the full-tree counts in the table above exactly (25: 117,879/127,038; 100: 322,598/384,121; 500: 2,541,810/3,641,071; 1,000: 8,015,006/12,213,023), which anchors the subset cells to the earlier probe.

| Contract routes | Selected (10% / 25% / 50% / 100%) | Tree ÷ explicit instantiations (10% / 25% / 50% / 100%) |
|---:|---|---|
| 25 | 2 / 6 / 12 / 25 | 0.97× / 0.98× / 1.01× / 1.08× |
| 100 | 10 / 25 / 50 / 100 | 0.78× / 0.90× / 1.03× / 1.19× |
| 500 | 50 / 125 / 250 / 500 | 0.86× / 1.10× / 1.29× / 1.43× |
| 1,000 | 100 / 250 / 500 / 1,000 | 1.00× / 1.26× / 1.42× / 1.52× |

Guidance from this probe: selecting at most about a tenth of a large contract stays at or below explicit cost for the same pairs at every measured size, and a quarter stays within the 1.25× budget except at 1,000 routes (1.26×, marginal). Half or full coverage of a 500–1,000 route contract exceeds the budget, so the full-tree default recommendation and publish positioning remain blocked by the 1.25× rule above; the supported positioning is a selected-subset façade (roughly ≤10% unconditionally in this probe, ≤25% for contracts up to 500 routes) with explicit calls elsewhere. Route topology differs in real APIs (shared prefixes, deeper nesting, more verbs per path), so treat the shares as probe guidance, not a guarantee.

## Validation

Runtime and type tests cover descriptor selection, inputs and status narrowing, callable and static siblings, nested params, and invalid descriptors. The reference app exercises the façade with injected fetch, and the M3-014 browser tests cover the same module in a Bun-free bundle. See `docs/reports/issues/266bc62b.md` for exact verification commands and outcomes.
