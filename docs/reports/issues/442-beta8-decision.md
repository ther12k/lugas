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

## Gates beta.8 still needs (not executed)

1. Quiet-host benchmarks bound to the beta.8 source commit.
2. `LUGAS_PERF_RELEASE=1` release gate.
3. `release:package:rehearse` from a clean tree.
4. Packet builder → commit the beta.8 attestation set.
5. #451 GO/HOLD.

Host was at load 13.08 (692% Chrome) when this was decided, so the measurement steps were deliberately **not** run. The `candidate-version.ts` bump is committed first because the rehearsal stages from `git archive HEAD` and would otherwise pack the wrong version.

## Changes in this branch

- `scripts/release/candidate-version.ts` — `0.1.0-beta.8` with the rationale in its doc comment.
- `docs/releases/superseded/beta7/` — moved artifacts + `POST-FREEZE-NOTES.md`.
- `CHANGELOG.md` — beta.8 section; beta.7 marked "attested, superseded unpublished".
- `tests/release/package-consumers/installed-consumers.test.ts` — exact-artifact lane points at the preserved beta.7 tarball until beta.8 is rehearsed (skips when absent).

## Verification

Full gate: build PASS, typecheck PASS, **1045 pass / 18 skip / 0 fail**, docs 0/0, diff clean. Exact-artifact qualification still verifies the preserved beta.7 bytes (4/4 in the consumer suite).
