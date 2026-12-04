# beta.7 — attested, never published, superseded

**Status: informational only — does not modify the attested artifact.**

The attested `v0.1.0-beta.7` candidate is frozen at
`packageSourceCommit` = `attestationCommit` = `3d902b3`. Everything in this
directory (tarball, `SHA256SUMS`, `release-evidence.json`, packet) belongs to
that artifact and must not be rebuilt under the existing attestation.

## Why it was superseded

beta.7 was attested with a full release-mode performance gate PASS and was
**never tagged and never published**. Its tarball's `README.md` — the text
npmjs.com renders as the package page — still claimed:

> Bun 1.4.x on Linux x86-64, **macOS arm64**, and Windows x64

[#482](https://github.com/ther12k/lugas/pull/482) retired that claim: the
macOS CI cells were being cancelled with zero steps across several runs
(including the beta.7 attestation push itself), so no macOS evidence was
being produced, and the matrix cell was replaced with `ubuntu-24.04-arm`.

Publishing beta.7 would therefore have shipped a support claim no current
matrix backs, on the most visible surface in the ecosystem. A published README
cannot be patched, so publishing was rejected **before** the irreversible step
rather than after.

This is the same disposition the repo already applied to beta.1
(`docs/releases/superseded/2ed954d/`): do not rebuild an attested tarball —
cut a new candidate.

## What carries forward

`src/` at `3d902b3` is **byte-identical** to the beta.8 source
(`git diff --stat 3d902b3 <beta.8-source> -- src/` is empty). beta.8 differs
only in documentation, evidence, and release tooling — including the
`--package-source-sha`/baseline-runtime gate fixes and the
attested-evidence overwrite guard added after this candidate was cut.

## Original blocker note

`PUBLICATION-BLOCKER.md` in this directory was written before the decision,
when publishing-as-attested was still an option. It is retained as part of the
record; the decision above supersedes its recommendation.
