# Bun 1.5 `bun check` paired typecheck evidence

Question: can Bun 1.5 `bun check` (TS 7.1) replace or gate alongside the
repo-pinned `tsc --noEmit` (TypeScript 7.0.2) without losing diagnostics,
and does it meet a proposed 2500 ms median budget?

Method (scripts/typecheck-parity.ts, scripts/bench-typecheck-bun15.ts):

- Identical scopes both arms: full-tree `tsconfig.json` (src, tests,
  benchmarks, examples, scripts, spikes; needs `bun run build` first so
  the built `lugas` types resolve) and src-only `tsconfig.src.json`.
- Parity: clean tree must exit 0 in both arms/scopes; a temp overlay
  fixture injects five error classes (return-type mismatch, excess
  property, strict null check, `routeTree` descriptor mismatch, invalid
  import) and both arms must report exactly those five diagnostics,
  each bound to its fixture line with an allowed code, nothing extra.
  A mutation self-test fixes each class in turn and requires the
  checker to reject both arms every time, so no class can be masked
  by another class sharing its code (TS2322 covers two classes).
- Timing: 7 interleaved rounds, arm order alternates per round, cold
  (no `--incremental`, `.tsbuildinfo` removed before each run), raw
  samples with median/min/p95. Host: shared VM, linux 7.0.0-58-generic
  x64, 4 logical CPUs (AMD EPYC 9D25), other agents running — treat
  absolute numbers as this-host-only, ratios as indicative.
- Commit afc18cbf44ec4b9adc5f2fe7be2e901caab72af0, Bun 1.5.0 portable,
  tsc 7.0.2 from node_modules.

## Parity result: PASS

Clean full-tree and src-only exit 0 in both arms (410 files full-tree).
Injected fixture: both arms exit 1 with identical line-bound
diagnostics TS18048, TS2305, TS2322 (x2: return mismatch + routeTree
descriptor, distinct fixture lines), TS2353 — exactly 5 each arm, and
all 10 mutation runs (5 classes x 2 arms) are caught. No false positive from
`@ts-expect-error` sites in the suite, no include/exclude mismatch.

## Timing result (7 rounds, ms)

| Scope | Arm | Median | Min | p95 | Raw |
|---|---|---:|---:|---:|---|
| full-tree | tsc | 10992 | 8957 | 12795 | 12349, 12795, 10992, 8957, 10105, 11743, 10134 |
| full-tree | bun check | 3616 | 3259 | 4148 | 3259, 4014, 3319, 3616, 4148, 3654, 3276 |
| src-only | tsc | 1273 | 810 | 1762 | 1618, 1640, 1273, 1192, 1762, 904, 810 |
| src-only | bun check | 424 | 295 | 712 | 712, 663, 396, 424, 555, 366, 295 |

## Budget verdict (proposed 2500 ms median, bun check)

- full-tree: **FAIL** — median 3616 ms > 2500 ms on this shared host.
- src-only: **PASS** — median 424 ms.
- Speedup vs tsc ~3.0x in both scopes on this host; do not quote
  cross-host. Shared-host load inflates both arms (tsc full-tree probe
  on a quieter moment was ~8.2 s, bun check ~3.0 s).

## Decision

Evidence supports `bun check` as a fast src-only / editor-loop check
and as an optional non-blocking CI parity job
(`typecheck-bun15-optional`, Bun 1.5.0 pinned, `continue-on-error`,
timing log-only). It does **not** yet support replacing the required
full-tree `tsc` gate or adopting a 2500 ms full-tree budget: parity is
proven on five injected classes plus the clean suite, but full-tree
median misses the budget here and `bun check` is still experimental.
Revisit when Bun 1.5 is the baseline or a quieter-host full-tree median
lands under budget with parity still green. Publish/tag unchanged HOLD.
