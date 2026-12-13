---
type: Issue Evidence Report
title: "442 — beta.7 superseded by re-cut beta.8 (README support claim)"
status: complete
tags:
- evidence
- release
- qualification
---

# beta.7 superseded — decision record

Extends [#442](https://github.com/ther12k/lugas/issues/442). Decision taken 2026-12-03 after #482 retired the macOS support claim.

## Decision

**Do not publish beta.7. Re-cut as beta.8 from `main`.**

## Why, and why this differs from my earlier recommendation

Earlier I recommended publishing beta.7 as attested and noting the platform change in the announcement. That reasoning assumed the stale claim lived in packet documents (`RELEASE_PACKET.md`, `CHECKLIST.md`). It does not:

```
$ tar -xzf lugas-0.1.0-beta.7.tgz -O package/README.md | grep -i macos
... Bun 1.4.x on Linux x86-64, macOS arm64, and Windows x64 ...
```

The claim is inside the tarball's `README.md` — the text npmjs.com renders as the package page. `package.json`'s `files` allowlist ships `README.md`; it does **not** ship `CHANGELOG.md` or `docs/compatibility.md`, so neither of the "note it after publication" paths reaches the reader.

Publishing is irreversible and a published README cannot be patched. The claim would be visible on the package page with no CI matrix behind it.

## Precedent

Same disposition the repo already applied to beta.1 (`docs/releases/superseded/2ed954d/POST-FREEZE-NOTES.md`): when the tarball's npm README is stale relative to the repository, do **not** rebuild under the existing attestation — cut a new candidate. Choosing re-cut here follows the repo's own rule rather than inventing one.

## What was preserved

`docs/releases/beta/*` for beta.7 moved to `docs/releases/superseded/beta7/` — tarball, `SHA256SUMS`, `release-evidence.json`, packet, provenance, SBOM, inventory, and the earlier `PUBLICATION-BLOCKER.md`. Verified after the move:

```
sha256sum --check --ignore-missing SHA256SUMS   → every present file OK
```

The attested bytes were not rebuilt or modified; only their location changed. This is the honest record of an attestation that happened but never shipped.

## Cost

None in source risk: `src/` at `3d902b3` is byte-identical to the beta.8 branch. beta.8 differs in documentation, evidence, and release tooling.

## Baseline host move (2026-12-04)

The attestation needs quiet-host benchmarks, and the laptop is no longer one
(load 13–37 from unrelated work). Three cloud hosts were measured before this
one and rejected — none could produce stable numbers:

| Host | Finding |
|---|---|
| `velqu-bench`, `linux-box` (4 vCPU EPYC, shared, another session's tests running) | plain-json swung 36k–46k rps between runs; validated-post measured 18,289 rps (below the 30,000 target) and typecheck 4,300 ms (over the 2,500 ms budget) |
| Oracle `opc` (1 vCPU Neoverse-N1) | raw-Bun comparator moved 5,645 → 10,141 rps on identical code: one vCPU collapses under 8 workers |

A dedicated sandbox (`lugas-bench`, spare account, nothing else on it) was
stable at `44de4d1` with Bun 1.4.0, steal 0.01%:

| Scenario (lugas median) | Round 1 | Round 2 | Target | Margin |
|---|---|---|---|---|
| plain-static | 140,975 | 140,779 | 60,000 | 2.35× |
| plain-json | 104,455 | 103,795 | 50,000 | 2.08× |
| validated-post | 59,633 | 58,470 | 30,000 | 1.95× |

Round-to-round agreement 0.1% / 0.6% / 2.0%. Seven standalone `tsc --noEmit`
runs: 1372–1591 ms, median 1497 ms (budget 2500). Client bundle 16,589 B.

**Decision (owner, 2026-12-03): re-anchor the baseline host to this box.**
`benchmarks/baselines/m5-accepted.json` v3 records it. Thresholds, the
typecheck budget and the bundle cap are **unchanged** — the new host met
every current target in every session observed (1.3–2.4× above target), so
nothing needed to be relaxed, and re-deriving tighter targets is a separate
decision (see `docs/performance-gates.md`, "Baseline host history").

## Gates executed (2026-12-04, `lugas-bench`, Bun 1.4.0)

Attestation commit = package source commit =
**`1e96d146fafd7ed830b0596ce8c393052d2b729f`** (the baseline-host move is part
of the attested tree). Order was the builder's contract: benchmarks →
rehearsal → release verify → builder.

| Gate | Result |
|---|---|
| Quiet-host benchmarks bound to `1e96d14` | plain-static 96,536 · plain-json 94,276 · validated-post 51,299 rps; every sample ≥ target (lowest 79,158 / 91,922 / 41,263) |
| `LUGAS_PERF_RELEASE=1 bun run verify` | exit 0 — 1042 pass / 21 skip / 0 fail; docs 0/0; perf gate 0 blocking failures, 0 alerts; typecheck 1,563 ms |
| `release:package:rehearse` from a clean tree | 34/34 checks; 222 entries; dry-run publish validated |
| Packet builder (re-ran verify: typecheck 1,613 ms) | exit 0; SHA256SUMS 18/18 OK |
| Tarball | `lugas-0.1.0-beta.8.tgz`, sha256 `8d678a5540467fabc672b82f33b4c60ee8ec9fa471eb359783a0606b442b0bf4`; its `README.md` claims Linux x86-64 / Linux arm64 / Windows x64 only |

Skip parity: CI on the same commit reports the identical 1042 / 21 / 0. The 21
skips are the 12 unbuilt spa-starter tests, the 3 deployment-smoke tests that
need a locally built container image, and 6 tests that only run off Linux or
pin an observed baseline.

**Host stability across sessions** (lugas medians of 5 runs, same box, same
source for the last two columns):

| Scenario | Calibration 22:49 UTC | Attestation 00:51 UTC | Probe 01:03 / 01:04 UTC |
|---|---|---|---|
| plain-static | 140,975 | 96,536 | 127,276 / 139,160 |
| plain-json | 104,455 | 94,276 | 97,705 / 98,324 |
| validated-post | 59,633 | 51,299 | 39,414 / 37,998 |

Every session passed; the lowest median is 27% above target. But the guest
gives no warning of a slow session — steal ≈ 0, load ≈ 0, uptime continuous —
so the variation is attributed to the physical host by elimination, not by
measurement. The attestation run was kept rather than repeated: a second run
would have produced worse validated-post numbers, and the verdict was never in
doubt. A single-session delta below roughly a third is not evidence about the
code on this host.

## Changes in this branch

- `scripts/release/candidate-version.ts` — `0.1.0-beta.8` with the rationale in its doc comment.
- `docs/releases/superseded/beta7/` — moved artifacts + `POST-FREEZE-NOTES.md`.
- `benchmarks/baselines/m5-accepted.json`, `docs/performance-gates.md` — baseline host moved to the EPYC sandbox (`1e96d14`); thresholds unchanged.
- `docs/releases/beta/` — the beta.8 attestation set: tarball, `SHA256SUMS`, `release-evidence.json`, `package-rehearsal.json`, `provenance.json`, `sbom.json`, `inventory.json`, `RELEASE_PACKET.md`, `CHECKLIST.md`, `README.md`.
- `CHANGELOG.md` — beta.8 section; beta.7 marked "attested, superseded unpublished".
- `tests/release/package-consumers/installed-consumers.test.ts` — exact-artifact lane points at the attested beta.8 tarball (beta.7 until it existed).

## Verification

Attestation run above (1042 / 21 / 0 on the baseline host, CI parity), plus CI on `1e96d14`: `verify` and all 6 compatibility cells green. Exact-artifact qualification now verifies the beta.8 bytes. At decision time, before any of this ran, the full gate on the laptop was 1045 / 18 / 0 — the three extra passes were the deployment-smoke tests, which need a locally built container image.

## Owner decisions (2026-12-13)

Each open decision was put to the owner directly and answered the same day:

1. **#451 — HOLD stable 0.1.0.** `latest` stays at `0.1.0-beta.4`; #452–#463 stay blocked until that gate closes and the owner dispatches them.
2. **Tag + publish — authorized and executed.** Scope as authorized: tag `v0.1.0-beta.8` at `1e96d14` and push; `npm publish` the attested tarball as dist-tag `beta`; verify the registry copy byte-for-byte; cut the GitHub prerelease with the attested artifacts. A `latest` move was not authorized and was not performed.
3. **Checklist step 5 — run it on another account, as one-shot sandboxes** (offered: resume a suspended box, another account, or skip). **#442 closes once the result is recorded.**

## Release record (2026-12-13)

| Step | Result |
|---|---|
| Checklist owner checks | Compatibility: [run 47222234638](https://github.com/ther12k/lugas/actions/runs/47222234638) green 6/6 on `1e96d14`, 14 steps in every cell. Open P0/P1 defects: none. The open `priority:p0` issues are gates (#442, #451), decided by the owner on 2026-12-13; the open `priority:p1` issues (#452–#456) are post-stable feature, integration and CI work blocked on #451, not defects. M8-GATE: `status: go`. |
| Preflight, clean clone of `main` at `bba1e73` | `sha256sum --check SHA256SUMS` 18/18; tag, GitHub release and registry version all absent |
| Tag | `v0.1.0-beta.8` (annotated, tag object `d29ceb4c`) → `1e96d14`, pushed |
| Publish | `npm publish` of the attested tarball with `--tag beta`; npm answered `PUT 202` ("Your package is being processed") and the version appeared on the registry at 13:05:36 UTC — the call is asynchronous |
| Registry copy | A fresh download is byte-identical to the attested tarball: 208,959 bytes, sha256 `8d678a55…`, sha1 `c54bd44a…`; `dist.integrity` is the sha512 `Pj4sPVmu…` |
| Dist-tags | `beta → 0.1.0-beta.8`; `latest → 0.1.0-beta.4` (unchanged) |
| GitHub | Prerelease [`v0.1.0-beta.8`](https://github.com/ther12k/lugas/releases/tag/v0.1.0-beta.8) with 4 assets (tarball, `SHA256SUMS`, `provenance.json`, `sbom.json`), each identical to the committed file |

**Checklist step 5 — registry acceptance, executed 2026-12-13.** The owner chose the host: one-shot Instabox sandboxes (created, used, deleted), not the laptop and not a resumed box. Linux x86-64, Bun 1.4.4, npm 10.9.9; a throwaway directory with private Bun and npm caches, so the package had to come from the registry.

| Check | Result |
|---|---|
| Registry tarball vs attested digest (`npm pack lugas@0.1.0-beta.8`) | sha256 `8d678a55…` OK |
| `bun add lugas@0.1.0-beta.8` from the registry | installed; resolves inside the consumer's `node_modules/lugas` |
| Installed tree vs the registry tarball (`diff -r`) | file-for-file identical, 222 of 222 files |
| Root and client exports | `defineApp` and `createClient` are functions |
| CLI | `bunx lugas --version` prints `lugas v0.1.0-beta.8` |
| Dist-tags | `beta → 0.1.0-beta.8`; `latest → 0.1.0-beta.4` |

**Finding: Bun installs a missing package by itself, at `latest`.** The first
run asked whether `lugas` was visible before anything was installed, and the
answer was a path inside Bun's cache: in a project with no `node_modules`,
Bun 1.4.4 downloads a bare package it cannot find when it is first imported
or resolved, at the `latest` tag — here `0.1.0-beta.4` — and reports nothing.
With `node_modules` present and `lugas` absent it fails with `Cannot find
package 'lugas'`; a dependency declared in `package.json` is honored. The
table above does not depend on this: the installed version is asserted, and
the installed tree is identical to the attested bytes. The repo's
exact-artifact tests assert that `lugas` resolves inside the consumer's
install, so Bun's cache cannot satisfy them. It does affect users — because
`latest` intentionally lags, importing `lugas` before installing it runs a
four-prerelease-old build — so `docs/getting-started.md` now says to install
first ([#488](https://github.com/ther12k/lugas/pull/488)).
