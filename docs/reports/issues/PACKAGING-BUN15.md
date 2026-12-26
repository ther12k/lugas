---
type: Evidence
title: Bun 1.5 bun build --library/--dts packaging vs build-dist
status: current
tags:
  - packaging
  - bun
  - release
---

# Bun 1.5 `bun build --library`/`--dts` packaging evidence — 2026-12-26

Question: can Bun 1.5 `bun build --library` (implies `--dts`: typecheck,
bundled JS per entry, `.d.ts` per reachable file, generated
`package.json`) replace or supplement the authoritative
`scripts/release/build-dist.ts` pipeline (`bun build --no-bundle`
module-preserving JS + `tsc -p tsconfig.dist.json` declarations)?

Answer: **not yet as a replacement; declaration parity is proven, the
package shape is not.** `build-dist` stays authoritative and the
beta.9 packet is untouched. This slice adds the comparison as a
repeatable evidence script plus an optional CI job, and closes the
Dot P3 wording item from #506 (FetchSession validation split).

## Method

`scripts/packaging-bun15-evidence.ts` (Bun >= 1.5, `BUN15_BIN` override;
repo baseline stays 1.4.x) builds the six public entries
(`src/index.ts`, `src/client/index.ts`, `src/client/bun.ts`,
`src/drizzle/index.ts`, `src/testing/index.ts`, `src/cli/main.ts`)
with `bun build --library --target=bun` into a temp staging dir —
`dist/` is never touched, nothing is published — then asserts entry
completeness, declaration parity against a fresh `bun run build`
`dist/`, generated export targets exactly (relative path + existing
file per subpath), and consumer runtime + `tsc` smokes that resolve
the staging output as an installed package (`node_modules/lugas`
symlink, package-name/subpath imports — not absolute paths, so a
wrong `exports` target cannot false-pass; Dot R1 P2 on #507). The
unsupported `./client/browser` export and `lugas` bin are excluded
explicitly as pinned gaps. Known gaps are pinned as EXPECTED-GAP
lines: if Bun or the repo changes them, the script fails and this
doc must be revisited instead of the comparison drifting silently.

Local run: Bun 1.5.0 portable, interpreter Bun 1.4.4, base commit
`b540c8b` (merge #506). CI runs the same script in the new optional
`packaging-bun15-optional` job (Bun 1.5.0, continue-on-error, same
pattern as `typecheck-bun15-optional`).

## Result: declaration parity PASS, package shape gaps pinned

- Inventory: library 77 files (6 bundled JS, 68 `.d.ts`, 0 `.aot.ts`,
  plus generated `package.json`, `LICENSE`, `README.md` assets),
  443,688 bytes. Build-dist: 136 files (68 module-preserving JS,
  68 `.d.ts`), 378,442 bytes. Library output is larger despite fewer
  files: each entry bundle duplicates shared internals, and the
  README/LICENSE assets ride along.
- **Declaration parity: 68/68 `.d.ts` identical** to build-dist modulo
  Bun rewriting relative imports to `.js` specifiers
  (`from "./core/app.js"` vs `from "./core/app"` — nodenext-friendlier,
  semantically the same). No external type imports in either arm.
- Consumer runtime smoke PASS: all six entry bundles import under
  Bun 1.5, exports are functions, `bunFetchSession({keepAlive:false})`
  opens and closes. Bundles import only node builtins (`fs`, `path`,
  `zlib`, unprefixed) — zero runtime dependencies preserved.
- Consumer `tsc` smoke PASS (strict, bundler resolution,
  `skipLibCheck` matching repo tsconfig): generated declarations type
  real usage and reject a wrong `keepAlive` shape via
  `@ts-expect-error`, so they are not `any` in disguise.
- Build wall time ~5.5s local including the `--dts` typecheck;
  host-labelled, not a performance claim.

Pinned gaps (why this cannot replace build-dist today):

1. **No `.aot.ts` files.** Bun drops them with a warning: the dts
   typecheck rejects `import.meta.main` in `src/cli/main.ts`
   (TS2339 `Property 'main' does not exist on type 'ImportMeta'`).
   The AOT-typed package story (`bun compile` loading `.aot.ts`)
   therefore does not work for Lugas yet. Fixing it means an
   `ImportMeta` augmentation or restructuring the CLI entry — a
   separate decision, not smuggled into this evidence slice.
2. **Generated exports lose conditions.** Each subpath keeps only
   `types` + `default`; the `lugas-dist`, `bun`, and `import`
   conditions that current consumers and the beta packet rely on are
   dropped, so source-condition resolution would change silently.
3. **No `./client/browser` export, no `lugas` bin.** The browser ESM
   artifact and CLI executable wiring still come from the existing
   pipeline (`build-browser-client.ts`, build-dist shebang/chmod).
   The generated map also invents a `./cli/main` export we do not
   ship today.
4. **Bundled, not module-preserving.** 6 JS files vs 68: deep imports,
   per-module tree-shaking granularity, and stack-trace file identity
   all change. That may be acceptable one day; it is a product
   decision with consumer evidence, not a build-flag swap.

## Also in this slice: FetchSession validation wording (Dot P3, #506)

Wording only, no behavior change. `src/client/bun.ts` header,
`docs/client.md`, and the #506 evidence doc now state the split
explicitly: Lugas validates the options shape it owns (`options`
object, `keepAlive` bounds, `proxy` URL, non-empty `unix`) with
`bunFetchSession():` diagnostics; `tls` fields, unknown top-level
keys, and extra keys inside `proxy`/`keepAlive` pass through to the
native `Bun.FetchSession` constructor, whose validation is Bun's.

## Files changed

- Owned: `scripts/packaging-bun15-evidence.ts` (new),
  `docs/reports/issues/PACKAGING-BUN15.md` (this file).
- Adjacent/protected, edited as the owning slice: `package.json`
  (one script entry `packaging:evidence:bun15`),
  `.github/workflows/ci.yml` (one optional job).
- Wording: `src/client/bun.ts` header comment, `docs/client.md`,
  `docs/reports/issues/client-bun-session-2026-12-25.md`.

## Acceptance mapping

- Staging-separated `--library` build vs build-dist comparison:
  script + inventory above. Consumer smoke: runtime + `tsc` arms in
  the script. CI Bun 1.5: `packaging-bun15-optional` job.
- P3 wording in all three named places: done, behavior unchanged.
- Publish/tag/dist-tag: HOLD, nothing published; beta.9 packet
  unchanged (this slice is additive after the packet).

## Commands / results

- `bun run build` then
  `BUN15_BIN=<bun-1.5.0> bun run packaging:evidence:bun15` — PASS,
  3 EXPECTED-GAP lines pinned, exit 0.
- Full local verification recorded in the PR (typecheck, tests, docs).

## Limitations / deferred

- Evidence is one Bun version (1.5.0) on linux x64; macOS/Windows
  packaging behavior unverified, same as the rest of the matrix.
- `--dts` without `--library` was not separately measured; `--library`
  implies `--dts`, so declaration evidence covers both.
- Deferred decisions: `ImportMeta.main` augmentation for `.aot.ts`,
  export-condition preservation upstream in Bun, bundled-vs-module
  product call. Each needs its own slice and owner-visible evidence
  before any pipeline swap.

## Addendum 2026-12-26: gap 1 closed — ImportMeta.main augmentation

Base `0c7f9c4` (#508 merged). `src/cli/main.ts` now carries a global
`ImportMeta { main: boolean }` augmentation — identical shape to
bun-types, so interface merging is conflict-free where bun-types is
present, and the entry stays typed where Bun 1.5's `--dts` typecheck
runs without it. The CLI is the package bin, not an exported subpath,
so the augmentation does not leak into consumer types (pinned by
`tests/cli/importmeta-augmentation.test.ts`).

Measured with Bun 1.5.0 portable, interpreter 1.4.4, after
`bun run build`: library inventory 83 files (6 JS, 68 `.d.ts`,
**6 `.aot.ts`** — one per entry incl. `cli/main.aot.ts`), 851,412
bytes; build-dist unchanged 136 files / 378,517 bytes / 0 `.aot.ts`
(build-dist stays authoritative; it does not emit `.aot.ts`).
Generated exports now carry an exact `aot` target per subpath
(asserted on disk by the evidence script); gaps 2–4 above remain
pinned EXPECTED-GAP. Evidence script: PASS, consumer runtime + `tsc`
smokes PASS. CLI runtime unchanged: `bun src/cli/main.ts --version`
and `bun dist/cli/main.js --version` print the version; importing the
module does not execute `main`. Publish/tag/dist-tag HOLD; beta.9
NOT QUALIFIED. Merge only Dot+Gemini >=95 exact head + green CI.
