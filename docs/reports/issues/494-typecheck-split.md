# #494 — Typecheck scope split: fixtures out of the budget-measured root scope

## Baseline
- Base: `upstream/main` c3ca868e (#507 merged; body-reader halves of #494
  already landed in #493 native fast path + #499 single-chunk copy).
- Remaining #494 item: typecheck budget host-bound. Root `tsconfig.json`
  included `tests` + `benchmarks`, pulling the type-performance fixtures
  (app-25/100/500/1000) and their benchmark entries into every
  `tsc --noEmit` — the exact command the budget checker measures
  (`scripts/check-performance-budget.ts`, budget 6250ms in
  `benchmarks/baselines/m5-accepted.json` v4). Issue options were: split
  fixtures into their own tsconfig, or accept budget as baseline-host-only.

## Outcome
Split, with coverage preserved — no checking strength change:
1. `tsconfig.json` excludes `tests/type-performance` and
   `benchmarks/typecheck`. Root scope = src + rest of tests/benchmarks/
   examples/scripts/spikes; this is now the budget-measured scope.
2. New `tsconfig.type-performance.json` extends the root config (identical
   strict compiler options) and includes exactly
   `tests/type-performance` + `benchmarks/typecheck/entries`.
3. `bun run verify` runs both scopes as separate fail-closed checks
   (`typecheck`, `typecheck:type-performance`); `bun run typecheck` runs
   both; new `typecheck:root` is the budget scope alone.
4. **Budget scope binding preserved (Dot R1 P1):** the accepted 6250ms
   baseline is bound to the FULL-TREE scope, so `--release` budget
   measurement runs preserved `tsconfig.full.json` (fixtures included,
   identical include/exclude to the pre-split root) and release evidence
   records `typecheckScope: "full-tree"`. The packet builder fails closed
   on any non-full-tree scope in both its initial and regenerated evidence
   reads, so a narrower measurement can never yield a qualifying packet.
   Dev-mode budget runs measure the root scope as a non-qualifying signal
   and write no release evidence. **Budget value 6250ms unchanged.**
5. `tests/unit/typecheck-scope-split.test.ts` pins the partition and the
   verify/package/budget wiring so fixtures cannot silently creep back
   into the root scope or fall out of every gate.

## Files changed
- Owned: `tsconfig.json`, `tsconfig.type-performance.json` (new),
  `tsconfig.full.json` (new), `scripts/verify.ts`,
  `scripts/check-performance-budget.ts`, `scripts/release/build-beta-packet.ts`,
  `package.json` (typecheck scripts), `tests/unit/typecheck-scope-split.test.ts`
  (new), this report.
- Adjacent: none. No src/runtime code touched; no baseline numbers changed.

## Acceptance mapping
- Measured on this shared VM, Bun 1.4.4, after `bun install --frozen-lockfile`
  + `bun run build` (NOT qualification, host-bound, single runs):
  - Before (root incl. fixtures): 1758 files, 2,489,700 instantiations,
    Check 10.30s, Total 11.49s.
  - After root scope: 1751 files, 827,349 instantiations, Check 5.11s,
    Total 6.98s.
  - Split scope alone: 382 files, 1,134,947 instantiations, Check 2.74s,
    Total 3.22s, exit 0 — fixture coverage proven, not assumed.
- `bun test tests/unit/typecheck-scope-split.test.ts
  tests/unit/verify-consumer-gate.test.ts` -> 16 pass, 0 fail.
- Full exact-head CI is the merge evidence (verify job runs both scopes).

## Security considerations
None: no runtime, auth, or body-handling change. SEC-001 contract untouched.

## Known limitations / deferred
- Budget 6250ms remains calibrated for the full-tree scope and release
  measurement still uses exactly that scope. A future root-only budget
  would need baseline-host recalibration + a new scope ID (owner decision);
  until then dev root numbers are non-qualifying only.
- File-set proof: `tsc --listFilesOnly` fixture count root=0, full=4,
  split=4.
- Bun 1.5 parity/bench evidence (`typecheck-bun15-optional`, non-blocking)
  still compares arms on `tsconfig.json` — now the root scope; both arms
  remain identical-scope, so parity validity is unchanged, but its
  "full-tree" label now means root scope.
- beta.9 remains NOT QUALIFIED; publish/tag/dist-tag HOLD.

## Dependency / merge notes
Independent of parked #438. Merge only on Dot+Gemini >=95 exact head +
green exact-head CI. Publish/tag/deploy remain owner HOLD.

## Working-tree state
Branch `agent/494-typecheck-split` from c3ca868e; only the files above.
