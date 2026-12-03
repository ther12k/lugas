---
type: Release Blocker Note
title: "beta.7 publication — platform claim vs current matrix (post-#482)"
status: open
tags:
- release
- compatibility
- owner-decision
---

# beta.7 publication blocker — platform claim

Recorded 2026-12-03 after #482. **This file is not part of the attested
artifact set**: `docs/releases/beta/SHA256SUMS` covers the packet files, and
editing any of them would invalidate the attested tarball hash
`2b1fe8f6d5a4781b4380d94626b35d27ff6fe40761e9e99a3db0e71c7e7c5fbd`. So the
conflict is recorded here rather than patched into `CHECKLIST.md`.

## The conflict

| Artifact | Says |
|---|---|
| `RELEASE_PACKET.md` line 8 (attested, immutable) | `Bun 1.4.0 · TypeScript 7.0.2 · Linux x86-64 / macOS arm64 / Windows x64` |
| `RELEASE_PACKET.md` line 91 | `Supported Platforms: Linux x86-64, macOS arm64, Windows x64` |
| `docs/compatibility.md` on `main` (#482) | matrix is `ubuntu-latest`, `ubuntu-24.04-arm`, `windows-latest`; **macOS not verified, not claimed** |
| `.github/workflows/compatibility.yml` on `main` | no macOS cell |

The packet's claim was **true at attestation**: the macOS cells passed on the
artifact source `3d902b3`. It became unsupported only when the matrix changed
afterwards. Nothing about the shipped code changed — `src/` at `3d902b3` is
byte-identical to `main` (`git diff --stat 3d902b3 HEAD -- src/` is empty).

## Why it blocks

Publishing beta.7 as attested ships a platform claim that the current matrix
does not back. A consumer reading the packet would reasonably believe macOS is
supported by a currently-verified matrix.

## Options (owner decision, none chosen)

1. **Publish as attested; state the change in the announcement** — the packet
   describes the attestation-time matrix, and `CHANGELOG.md` (`16c173b`) plus
   `docs/compatibility.md` already carry the post-attestation change.
   *Recommended*: cheapest, honest, and does not invalidate an attested
   artifact over a documentation-only delta.
2. **Cut beta.8 from current `main`** so packet and matrix agree. Costs a full
   re-attestation cycle for a documentation-only difference in `src/`.
3. **Amend the publication checklist** (outside the attested set) to require
   the note during the sequence.

Do not edit `RELEASE_PACKET.md`, `CHECKLIST.md`, `README.md`, `SHA256SUMS`,
`provenance.json`, or `release-evidence.json` to "fix" this — the hashes are
the attestation.

## Related

- [#442](https://github.com/ther12k/lugas/issues/442) — qualification gate
  (comment recording this blocker)
- [#482](https://github.com/ther12k/lugas/pull/482) — matrix change
