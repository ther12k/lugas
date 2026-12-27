---
title: "Compatibility"
description: "Supported Bun, TypeScript, validator, and platform combinations."
---
This is the support policy for the unreleased `main` line. Published releases
and frozen candidates retain their own compatibility evidence; see
[version alignment](https://github.com/ther12k/lugas/blob/main/docs/version-alignment.md).

Lugas supports stable Bun `>=1.4.0 <1.6.0`. The primary toolchain is **Bun 1.5.0**
(`.bun-version`, required `verify` job); Bun 1.4 remains a temporary compatibility
line for core users. Prereleases and other Bun lines are not supported.

## Runtime (server core + CLI + testing helpers)

The CLI is verified per-platform in the same matrix (`tests/cli/` covers process spawning, signals, and timeouts — the areas where OSes differ).

The [Compatibility workflow](https://github.com/ther12k/lugas/actions/workflows/compatibility.yml)
records the exact Bun version, OS, and architecture for each cell. `CI` denotes
configured coverage, not a passing result; see the run for the commit in question.

| Server core / CLI | Declared selector | Role | Linux x86-64 | Linux arm64 | Windows x64 |
|---|---|---|---|---|---|
| Server core | **1.4.0** | compatibility floor | CI | CI | CI |
| Server core | **1.5.0** | primary | CI | CI | CI |

macOS is **not** part of the matrix and is not claimed as supported. It was
replaced by arm64 Linux (#482) after the macOS runner pool repeatedly
cancelled cells with zero steps — no macOS evidence was being produced, so
the previous ✅ could not be backed. Historical macOS results for beta.6
remain in the attested packet and in
[`reports/m6-compatibility.md`](https://github.com/ther12k/lugas/blob/main/docs/reports/m6-compatibility.md); they do not
apply to later candidates.

### Feature floors

Minimum versions below are within the supported range, not independent support claims.

| Feature | Minimum Bun | Below the floor |
|---|---|---|
| Core server / repository verification | 1.4.0 | `app.serve()` rejects an unsupported Bun before binding or starting services; `bun run verify` rejects it before running checks. |
| `bunFetchSession()` | 1.4.3 | Throws when the native constructor is missing, with no fallback to global `fetch`. The platform-neutral client does not require it. |
| Experimental HTTP/2 listener | 1.4.1 | `app.serve({ http2: true })` rejects Bun 1.4.0 before binding (`LUGAS_SERVE_005`). Transport tests run on Bun 1.5.0. |
| Experimental AOT + trim example builds | 1.5.0 | The example build helper exits nonzero before invoking Bun's compiler; it does not emit a plain `--compile` binary as a fallback. |

## Type checking

| Toolchain | Version | Status |
|---|---|---|
| TypeScript | **7.0.2** (pinned devDependency) | Typecheck + `.test-d.ts` suites |
| `@types/bun` | **1.5.0** (pinned devDependency) | Matches primary Bun; the matrix uses this same types pin and tests runtime behavior separately on 1.4.0 |

Other TypeScript versions are untested; strict-mode flags in use include
`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`.

## Validators (Standard Schema v1)

| Validator | Declared range | Exact version tested (lock-resolved) | Status |
|---|---|---|---|
| Zod | ^4.4.3 | 4.4.3 | ✅ unit/integration/fuzz suites (linux-x64) |
| Valibot | ^1.4.2 | 1.4.2 | ✅ unit/integration suites (linux-x64) |
| Any Standard Schema v1 implementation | spec ^1.1.0 | 1.1.0 | ✅ structural conformance suite (linux-x64) |

Validator coverage on arm64 and Windows follows the CI matrix (typecheck +
conformance + security only); validator-specific integration suites execute
on x86-64 Linux CI. macOS is not covered by the matrix and is not claimed.

## Browser client (`lugas/client`)

| Environment | Status |
|---|---|
| Prebuilt browser artifact (`lugas/client/browser` → `build/lugas-client.esm.js`) | ✅ shipped in the packed tarball; same-origin real-browser execution verified — see [`reports/issues/M7-005.md`](https://github.com/ther12k/lugas/blob/main/docs/reports/issues/M7-005.md) |
| Bun.build browser target → standalone Node execution with fetch stub | ✅ (linux-x64 CI; no Bun global references permitted by graph check) |
| Real browsers in the per-OS compatibility matrix | ⚠️ not part of the 6-cell matrix — the automation-driven same-origin lane (`tests/browser/`, zero-dependency CDP driver) executes in the Linux verify gate and skips cleanly where no browser binary exists |

## Explicit non-goals / unsupported

- Node.js running the server core or CLI (client bundles remain runtime-neutral).
- Bun outside the stable support range above.
- Windows path behaviors beyond what Bun itself normalizes.

## How this was verified

- Current matrix: `.github/workflows/compatibility.yml` — 3 runners × 2 Bun versions = 6 cells
  (ubuntu-latest, ubuntu-24.04-arm, windows-latest). See [#522 evidence](https://github.com/ther12k/lugas/blob/main/docs/reports/issues/522.md)
  for local qualification. The previous matrix (1.4.0 and latest 1.4 patch) was green on
  `bd656a5` and `1e96d14`
  ([run 47222234638](https://github.com/ther12k/lugas/actions/runs/47222234638)); those
  results are historical, not evidence for the current matrix.
  Historical M6 evidence (including the retired macOS cells) remains in
  [`docs/reports/m6-compatibility.md`](https://github.com/ther12k/lugas/blob/main/docs/reports/m6-compatibility.md).
  The later asset-security matrix run
  [34087764865](https://github.com/ther12k/lugas/actions/runs/34087764865)
  tested PR head `418aca29ce8984b7671795e68c9b9867cc543d89`; the landed merge
  baseline is separately `6d335bfa5ffd572dfca15fb14947127d88d57d21`.
  These are distinct provenance fields, and the asset run does not replace the
  historical M6 matrix result.
  Pre-PR M6 candidate evidence remains
  [33000006619](https://github.com/ther12k/lugas/actions/runs/33000006619) @ `5324aee`.
- Required CI `verify` on Linux x86-64 runs build, both TypeScript suites,
  tests (including integrations and consumer packages), and docs/agent checks.
  Development verification does not qualify a release against the
  [performance baseline](https://github.com/ther12k/lugas/blob/main/docs/performance-gates.md).
- Matrix cells install with the frozen lockfile, build, typecheck, and run unit,
  conformance, static, CLI and security suites. The Linux x86-64 floor cell also
  tests the HTTP/2 rejection; primary CI tests HTTP/2 and both AOT examples.
