---
type: Release Dossier
title: Stable 0.1.0 Readiness and Issue 451 Disposition
status: draft
tags:
- release
- stabilization
- evidence
---

# Stable 0.1.0 dossier

**HOLD.** This is the disposition packet for [#451](https://github.com/ther12k/lugas/issues/451),
not a release decision. #451 stays open. No stable candidate is selected,
no waiver is granted, and no tag, publication, dist-tag change, deployment,
or post-stable dispatch is authorized by this packet.

**Owner sign-off (GO/HOLD, exact artifact or reason for HOLD, date, and any
approved exceptions): unsigned.** Only the owner can sign or close the gate.
The existing HOLD and [ODR-0018 stop-rule](./owner-decisions/m9-gate-closure.md)
remain in effect.

## Candidate identity

| Line | Identity and evidence |
| --- | --- |
| Published | As recorded in the [roadmap](./roadmap.md#release-status), npm `beta` is `0.1.0-beta.8`, published 2026-12-13 from tag `v0.1.0-beta.8` (source and attestation `1e96d14`). `latest` stays `0.1.0-beta.4`. |
| Unpublished prerelease packet | [`lugas-0.1.0-beta.9.tgz`](./releases/beta/lugas-0.1.0-beta.9.tgz), source and attestation `684344648b79e4656b507936343e288bb6486779`, SHA-256 `57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c`. See the [checklist](./releases/beta/CHECKLIST.md), [packet](./releases/beta/RELEASE_PACKET.md) and [provenance](./releases/beta/provenance.json) generated 2026-12-25. The [assembly report](./reports/issues/beta9-qualify-2026-12-25.md) records zero blocking failures and zero alerts on attempt 2 after two alerts on attempt 1; the pass is specific to those bytes and that run. Owner checks remain pending. |
| Reviewed `main` | The latest soak, [S26](#s26-beta10-soak), ran at the #549 merge `9894bc6`. [S24 soak preflight](#s24-soak-preflight) ran at the S23 merge `15c2ab391141b18c2656e66d20d74ae0db1e94f1`. The [S23 workflow evidence](./reports/issues/S23-exact-main-binding.md#exact-main-workflow-binding) remains bound to the earlier S22 merge `56044517dd7e6f913ddd8819d9004150041847ab`, where [CI](https://github.com/ther12k/lugas/actions/runs/52511305444), [Compatibility](https://github.com/ther12k/lugas/actions/runs/52511305288) (6/6 cells) and [Docs site](https://github.com/ther12k/lugas/actions/runs/52511305153) succeeded. None of this selects or qualifies a stable candidate. |

Beta.9 predates these integrated slices. Neither their evidence nor the
source changes since beta.9 are covered by its packet.

| Slice | Merge | Change class and evidence on `main` |
| --- | --- | --- |
| S9 | [#534](https://github.com/ther12k/lugas/pull/534), `0d273d9` | [RC integrity](../tests/release/rc-integrity.test.ts): checks identities agree across packet artifacts. |
| S10 | [#535](https://github.com/ther12k/lugas/pull/535), `35e44bc` | Benchmark tooling, tests and evidence only. [Protocol v3](./reports/issues/519-repeatability-s10.md) covers CRUD persistence and SSE; no counting session. |
| S12 | [#536](https://github.com/ther12k/lugas/pull/536), `e246bf4` | Docs and fixtures, including the **shipped README text**; no runtime API change. [DX clean-room](./reports/issues/457.md) covers source onboarding with live and registry limitations. |
| S13 | [#537](https://github.com/ther12k/lugas/pull/537), `04ab969` | Docs and tests only. [API freeze guard](./reports/issues/S13-api-freeze.md) inventories the surface; it does not change or qualify it. |
| S14 | [#538](https://github.com/ther12k/lugas/pull/538), `c5cb786` | Ops docs, soak tooling and tests only. [Operational baseline](./reports/issues/S14-operational-baseline.md) records a 5 s/c2 check, not a soak tier. |
| S15 | [#539](https://github.com/ther12k/lugas/pull/539), `b37dfbd` | Governance docs, evidence and inventory tooling only. [Dossier and Smoke](./reports/issues/S15-stable-dossier.md); no packaged artifact. |
| S16 | [#540](https://github.com/ther12k/lugas/pull/540), `3e604d7` | Release tooling, tests and evidence only. [Output guard](./reports/issues/S16-rehearsal-isolation.md) protects the attested directory and isolates rehearsal writes. |
| S17 | [#541](https://github.com/ther12k/lugas/pull/541), `1602b1a` | Release tooling, tests and evidence only. [npm capture and pack verification](./reports/issues/S17-isolated-rehearsal.md) unblock the [S18 rehearsal at the merge SHA](./reports/issues/S18-beta10-rc-refresh.md). |
| S18 | [#542](https://github.com/ther12k/lugas/pull/542), `7d91b25e` | Docs and evidence only. The [S18 rehearsal](./reports/issues/S18-beta10-rc-refresh.md) ran at `1602b1a`, not at the S18 merge SHA. |
| S19 | [#543](https://github.com/ther12k/lugas/pull/543), `ab7833f` | Docs and evidence only. The [S19 soak](./reports/issues/S19-baseline-soak-matrix.md) ran at `7d91b25e`, not at the S19 merge SHA. |
| S20 | [#544](https://github.com/ther12k/lugas/pull/544), `c5d03a7` | Docs and evidence only. [S20](./reports/issues/S20-exact-main-evidence.md) bound the previous reviewed `main` evidence to `ab7833f`. |
| S21 | [#545](https://github.com/ther12k/lugas/pull/545), `bf19d6d` | Docs and evidence only. The [S21 upgrade and rollback rehearsal](./reports/issues/S21-upgrade-rollback.md) used `c5d03a7` source, not the S21 merge SHA. |
| S22 | [#546](https://github.com/ther12k/lugas/pull/546), `5604451` | Docs and evidence only. [S22](./reports/issues/S22-exact-main-binding.md) bound the previous reviewed `main` evidence to `bf19d6d`. |
| S23 | [#547](https://github.com/ther12k/lugas/pull/547), `15c2ab3` | Docs and evidence only. [S23](./reports/issues/S23-exact-main-binding.md) records the exact source workflows at `5604451`. |

**Staleness:** beta.9 covers none of #535-#547. These merges changed no
runtime source or package exports, but #536 changed content that ships in
the tarball. The larger packet-source-to-reviewed-main diff also includes
earlier runtime changes, such as opt-in Brotli and `lugas/client/bun`; see
[version alignment](./version-alignment.md#feature-availability).

- **Option A: qualify the existing beta.9 for a separate prerelease.** Reuses
  attested bytes and can gather feedback on the older surface, but needs its
  remaining exact-artifact consumer, matrix and owner checks. It cannot
  become stable `0.1.0` by moving `latest`; a dist-tag does not change the
  version in the tarball. Cutting stable from that older source would still
  need a new artifact, attestation and qualification, and would omit the
  subsequent stabilization work.
- **Option B (recommended): cut a fresh stable candidate from an
  owner-approved `main` SHA.** Includes the integrated stabilization work,
  at the cost of qualifying a new artifact from scratch. Requires fresh
  attestation, clean-consumer and matrix evidence, release performance and
  soak qualification. Preserve beta.9 unchanged and recommend superseding
  it unpublished if the owner chooses this path. No selection is made here.

## S18 beta.10 RC refresh

**Historical S18 status:** `0.1.0-beta.10` was a proposed name only.
No candidate was cut or selected in S18, and `CANDIDATE_VERSION` was
`0.1.0-beta.9`. A standalone bump would have broken the then-current
[S9 identity binding](../tests/release/rc-integrity.test.ts).
[S25](./reports/issues/S25-beta10-cut.md) later recorded the owner-approved
GO-1 cut, with the attested beta.9 packet preserved.

The [S18 offline rehearsal](./reports/issues/S18-beta10-rc-refresh.md)
exited 0, with 34/34 checks passed from clean source
`1602b1a5dea2d76612683c07ef8a66f72e607d82`. Its provenance and rehearsal
result identify that SHA. The 237-entry `lugas-0.1.0-beta.9.tgz` had
SHA-256 `84a52f1659a178e896c776411c15ae2444f29604a7c2ed583aaa5f8ccdded3ce`.
These were **isolated, unattested rehearsal bytes** with the unchanged
beta.9 version stamp. The differing digest is expected for a different
source and build; it is not a replacement for the attested beta.9
tarball or a beta.10 digest. All 20 attested packet files were unchanged.

**S18 cut checklist (historical, not authorization):**

1. Obtain owner approval of the exact source SHA and `0.1.0-beta.10`.
   With that approval, commit the `CANDIDATE_VERSION` change and confirm
   the exact resulting candidate SHA before building.
2. Rehearse from that clean commit into a fresh external directory; verify
   tarball, version, source/tree, checksums, inventory and SBOM. Preserve
   the historical beta.9 packet.
3. Run candidate-bound strict release performance on the baseline host
   and attest a complete new packet with zero blocking failures, zero
   alerts and no deferral.
4. Reverify the exact tarball in clean consumers and collect the
   [supported matrix](./compatibility.md) for that candidate. Require
   independent gate95 review of the exact evidence.
5. Keep publication on HOLD pending separate owner GO. This prerequisite
   does not close #451, count toward #519 (0/3), or replace Baseline/RC soak
   on the selected candidate.

**Consumer, upgrade and rollback.** [S21](./reports/issues/S21-upgrade-rollback.md#upgrade-and-rollback-consumers)
passed offline upgrades from the recorded `beta` (`0.1.0-beta.8`) and
`latest` (`0.1.0-beta.4`) tarballs to isolated rehearsal bytes from
`c5d03a7`. Both rollbacks restored baseline smoke behavior and byte-identical
lockfiles. The rehearsal rejects a formerly accepted literal-colon route
([#523](https://github.com/ther12k/lugas/issues/523)). These are unattested
bytes stamped `0.1.0-beta.9`, not beta.10 or a selected candidate. The
fixtures used local tarball paths, not registry pins. For a future
published beta.10, reverify the registry bytes and repeat upgrade and
rollback from both exact registry pins in fresh consumers.
Review the [migration notes](./version-alignment.md#migration-notes)
for body limits, cookie parsing, serve defaults and opt-in origin guards.
Only after publication and registry-byte verification, exact-pin the
approved version and commit the tested lockfile; do not float on a tag.
Plan only: leave `latest` unchanged on a prerelease rollout. If `beta`
is separately approved to move and rollout fails, the owner repoints
`beta` to the verified previous target. Consumers restore their own
previous exact pin, lockfile and compatible configuration. A yank is
a separate owner decision per the [rollback plan](#draft-dist-tag-and-rollback-plan).

## S19 reviewed-main soak and compatibility

The [S19 evidence report](./reports/issues/S19-baseline-soak-matrix.md)
records a Smoke (60 s) pass and a Baseline-duration (10 min) run at
`7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0` on a Linux x86-64 laptop
with Bun 1.4.0. Both runs met their measurement thresholds, but competing
lanes were active, so the Baseline entry criteria were not fully met. The
10 min run is a measurement pass, not a Baseline tier qualification.
The [S15 Smoke](./reports/issues/S15-stable-dossier.md#soak-smoke)
at `c5cb78698eb3edd14ccb2abe23fc0ec37f5f9ebd` and the S18 rehearsal at
`1602b1a` remain separate historical evidence.

The [S19-recorded Compatibility run](https://github.com/ther12k/lugas/actions/runs/52488900723)
passed all six source cells at `7d91b25e` (Linux x86-64, Linux arm64 and
Windows x64, each with Bun 1.4.0 and 1.5.0). The source matrix does not
replace the chosen-artifact matrix. The laptop runs are not RC soak or
release performance evidence and do not count toward #519 (still 0/3).
No candidate was selected. #451 stays unsigned; publish, tag and dist-tag
remain on HOLD. S19 merged via #543 at `ab7833f` and Pages deployed in
[Docs site run `52494802170`](https://github.com/ther12k/lugas/actions/runs/52494802170).
S20 merged via #544 at `c5d03a7` and Pages deployed in
[Docs site run `52500037480`](https://github.com/ther12k/lugas/actions/runs/52500037480).
S21 merged via #545 at `bf19d6d` and Pages deployed in
[Docs site run `52505102078`](https://github.com/ther12k/lugas/actions/runs/52505102078).
S22 merged via #546 at `5604451` and Pages deployed in
[Docs site run `52511305153`](https://github.com/ther12k/lugas/actions/runs/52511305153).

## S24 soak preflight

The [S24 evidence report](./reports/issues/S24-soak-preflight.md) records
two laptop attempts at clean `15c2ab3` (the S23 merge, #547) on Bun 1.4.0.
The first 1 h run was interrupted by shutdown and has no harness verdict.
Across both attempts, the five completed Smoke, Baseline-duration and
RC-duration runs met measurement thresholds. The host was not quiet, so
neither Baseline nor RC qualified. This is preflight, not beta.10 or stable
candidate qualification. S19 remains historical evidence at `7d91b25e`.

## S26 beta.10 soak

The [S26 evidence report](./reports/issues/S26-beta10-quiet-soak.md) records
Smoke60, Baseline600 and RC3600 measurement passes at clean
`9894bc6e2422300f9db80d18b3e44c714c4347d4` (the [#549 merge](https://github.com/ther12k/lugas/pull/549))
on the laptop with Bun 1.4.0. This is distinct from [S25's GO-1 source](./reports/issues/S25-beta10-cut.md)
`1b124feb62504152d10b43a8ec0814e79330f3af`, and does not qualify a packaged
artifact or select a stable candidate. Smoke passed its local tier;
Baseline did not qualify because competing activity was observed, and
RC did not qualify because there was no qualified Baseline and a quiet
hour was not established. Still need a Baseline without competing jobs
and a quiet RC on the intended host, on the same selected SHA and Bun
version.

#519 remains **0/3**; #451 remains **unsigned**. Adapters and observability
remain design-only. Publish, tag and dist-tag remain on **HOLD** pending
separate owner GO-2 and GO-3 decisions.

## #451 acceptance mapping

Prerequisites [#442](https://github.com/ther12k/lugas/issues/442) through
[#450](https://github.com/ther12k/lugas/issues/450) are closed. That does not
establish readiness for an unselected artifact.

| Issue acceptance criterion | Status | Evidence and exact gap |
| --- | --- | --- |
| No unresolved critical security or correctness issue; required gates green. | not-met | The green CI and Compatibility runs recorded in S23 verify source at `56044517dd7e6f913ddd8819d9004150041847ab`, not a selected stable artifact. The [beta.9 checklist](./releases/beta/CHECKLIST.md#owner-checks-not-provable-offline-by-the-builder--verify-before-publishing) leaves tracker and matrix checks to the owner. No candidate-specific critical-defect triage or complete stable gate record exists. Need a fresh security/correctness and beta-feedback review plus exact-candidate full verify, matrix, strict release performance and operational results. |
| A clean consumer verifies the chosen artifact and version metadata; release provenance matches. | not-met | [#447 consumer procedure](./reports/issues/447.md) and [#516 identity binding](./reports/issues/516.md) are inputs. The [beta.9 provenance](./releases/beta/provenance.json) binds the attested beta.9 only; [S21 at `c5d03a7`](./reports/issues/S21-upgrade-rollback.md) tested distinct, unattested rehearsal bytes. Need a selected tarball installed outside the checkout, with source/dist resolution, version and runtime metadata, and source, attestation and digest matches for that artifact. |
| Owner signs a GO/HOLD decision; publication only through the authorized process. | owner-only | The [existing HOLD](./roadmap.md#release-status) is unchanged. The stable packet is unsigned; there is no GO for an exact artifact or separate approval for tag, publish or dist-tag execution. |
| Post-0.1.0 feature work stays blocked until stabilization closure and explicit dispatch. | met | [ODR-0018](./owner-decisions/m9-gate-closure.md) and [ODR-0019](./owner-decisions/post-010-program-adoption.md) preserve the block. #452 through #463 are open and blocked on #451 closure and explicit owner dispatch; individual prerequisites still apply. |

## Open dispositions

These are recommendations. A **waive-candidate** is eligible for owner
consideration only; it is not a waiver. Any waiver must name the criterion,
severity, user impact, owner, expiry, correction issue and safety rationale
per the [waiver rules](./okf/delivery/release-gates.md#waivers). Critical
security or correctness failures are not waiver candidates.

| Item | Recommendation | Rationale and evidence needed to close |
| --- | --- | --- |
| [#451](https://github.com/ther12k/lugas/issues/451), open | must-complete | Keep HOLD until the exact stable artifact has a complete gate record and the owner records a decision. Closure is owner-only; a signed GO does not by itself execute publication. |
| [#519 repeatability](./reports/issues/519-repeatability-s10.md), 0/3 | waive-candidate | Prefer completion. If the owner considers an exception, scope it only to the three separate-day repeatability sessions, never the candidate-bound strict release perf gate. Close #519 with three validated v3 baseline-host sessions across distinct days, each with equivalent raw control and 0 blocking failures/0 alerts. An explicit owner waiver could satisfy only the stable decision's repeatability requirement; the count and unfinished #519 work remain unchanged. Smoke does not count. |
| [Baseline and RC soak](./operational-baseline.md#soak-plan) | must-complete | [S26](#s26-beta10-soak) met the 10 min and 1 h measurement thresholds at `9894bc6`, but neither tier qualified; [S24](#s24-soak-preflight) remains separate historical preflight. Still need a 10 min Baseline pass without competing jobs and a 1 h RC pass on the same selected SHA and Bun version, with recorded host conditions, full records, all five paths, zero errors, p99 <= 50 ms, RSS within bounds and clean drain. RC requires quiet conditions on the intended host. |
| [#459 Bun SQL](https://github.com/ther12k/lugas/issues/459), design-only | defer | [ADR-0043](./okf/decisions/0043-structural-service-adapter-contract.md) is proposed. After stable closure, #457/#458 and owner dispatch, require accepted contract and Bun SQL conformance and lifecycle evidence. |
| [#460 Redis/S3](https://github.com/ther12k/lugas/issues/460), design-only | defer | After stable closure, #459 and dispatch, require separately accepted Redis and S3 evidence against the [structural contract](./okf/decisions/0043-structural-service-adapter-contract.md), including ownership and disposal behavior. |
| [#461 observability](https://github.com/ther12k/lugas/issues/461), design-only | defer | After stable closure, #460 and dispatch, require accepted [ADR-0042](./okf/decisions/0042-observability-level2.md) with redaction, exporter isolation, lifecycle and measured overhead evidence. |
| #452 through #463 program block | defer | This work is outside stable stabilization. Unblock only with recorded #451 closure, per-issue prerequisites and explicit owner dispatch under [ODR-0019](./owner-decisions/post-010-program-adoption.md). |
| Beta.9 publish or supersede | defer | Keep the packet unpublished and immutable now. Close the disposition with an owner record superseding it and preserving history, or separate prerelease approval after its [remaining checks](./releases/beta/CHECKLIST.md), followed by registry verification. Neither route qualifies stable. |
| [Current matrix](./compatibility.md) | must-complete | [S23](./reports/issues/S23-exact-main-binding.md#exact-main-workflow-binding) binds 6/6 green cells to source `main` at `56044517dd7e6f913ddd8819d9004150041847ab`: Linux x86-64, Linux arm64 and Windows x64, each on Bun 1.4.0 and 1.5.0. Still need all six cells bound to the chosen artifact's exact source. Keep macOS untested and unclaimed per [#482](./reports/issues/482.md); don't inherit historical macOS results or substitute a main-only run for candidate evidence. |

## Ordered path to GO

Steps 1 through 7 make the packet signable. Steps 8 through 10 are
owner-gated follow-through, not authorization to act now.

1. **Owner, candidate scope:** Select a path and approve an exact source SHA
   and release version. Pin the supported Bun and OS combinations. Cut from
   a clean tree; record what is in and out of the artifact.
2. **Release engineering, attestation and critical defects:** Recheck
   critical security/correctness and beta feedback; run the full verification
   and exact-source packaging rehearsal. Bind the tarball digest,
   provenance, SBOM, source and attestation commits; finalize the strict
   packet only after the candidate-bound release performance run in step 5.
3. **Independent consumer, exact-artifact verification:** Install the actual
   tarball in a clean project outside the checkout. Record source/dist
   resolution, runtime and type checks, package, CLI and manifest versions,
   and digest/provenance matches. Do not substitute source-only onboarding.
4. **CI and release reviewer, compatibility:** Record all six required
   candidate-source cells with exact OS/arch/Bun, full verify, and any
   applicable feature floors. Reconcile the shipped support statement with
   those runs before signing.
5. **Performance lane and owner, repeatability and strict release gate:**
   Obtain fresh candidate-bound v4 evidence on the quiet Oracle baseline
   host with Bun 1.4.0 and finalize the release packet with zero blocking
   failures, zero alerts and no deferral. Separately obtain #519's 3/3
   counting sessions or an explicit owner waiver limited to repeatability;
   do not record waived sessions as passes.
6. **Operations lane, soak:** Run Smoke on the selected revision, then
   Baseline without competing jobs and RC on a quiet intended host, using
   the same candidate SHA and Bun for the longer tiers. Preserve failures
   and record host conditions. Do not overlap with benchmark qualification
   or substitute these laptop results for candidate soak evidence.
7. **Release editor and reviewers, release notes and packet:** Bind the
   notes to the exact artifact. Summarize stabilization changes and supported
   versions, migration and rollback, outstanding risks and any proposed
   exceptions; collect independent review on the exact packet. Use the
   [changelog](../CHANGELOG.md) and [migration notes](./version-alignment.md#migration-notes),
   especially for body limits, cookie parsing, serving defaults and opt-in
   origin guards. Do not list unreleased `main` features as shipped without
   checking the chosen artifact.
8. **Owner, #451 sign-off:** Record signed GO/HOLD, exact artifact identity
   and any explicit exception. On HOLD, leave #451 open. On GO, require
   separate owner approval for each of tag, publish and dist-tag changes.
9. **Owner, authorized registry execution:** Run fail-closed namespace,
   identity and checksum preflights, then execute the approved tag and
   exact-tarball publish/promotion plan below.
10. **Release verifier and owner, post-publish verification:** Compare the
    registry bytes and integrity metadata to the attestation, run the
    exact-version install smoke, and verify both npm tags after promotion.
    Record the outcome and any rollback. #451 closure and subsequent
    dispatch remain explicit owner actions.

## Draft dist-tag and rollback plan

**Plan only.** Keep `latest` at `0.1.0-beta.4` and `beta` at
`0.1.0-beta.8` now. On separately authorized stable publication, snapshot
both current tags, hold `latest` until the registry artifact verifies
(publish under an owner-approved non-default staging tag), then repoint
`latest` to the verified `lugas@0.1.0`. Leave `beta` alone. Adapt the
[existing checklist](./releases/beta/CHECKLIST.md#post-approval-execution-owner-only--follow-this-exact-order)
for the chosen artifact; do not run its beta.9 commands for stable.

If bytes, metadata, install behavior or a critical regression invalidate
the promotion, stop rollout. If `latest` moved, the owner's first
registry rollback is to repoint it to the verified preflight target
(`0.1.0-beta.4` on the recorded state), then verify both tags. This does
not repair lockfiles or exact pins. Use the [consumer rollback guidance](./version-alignment.md#migration-notes)
for exact pins, lockfiles and app configuration. For a bad published
version, notify consumers and prefer a version-specific deprecation and
replacement guidance; a yank (unpublish) is a separate owner decision
under [npm's unpublish policy](https://docs.npmjs.com/policies/unpublish),
not automatic rollback. Report security issues privately via
[SECURITY.md](../SECURITY.md).

## Risks and outstanding evidence

- Green source CI and a historical attestation cannot be combined into
  artifact-specific qualification. Beta.9's thin repeat-run margins and
  zero counting days for #519 leave cross-day stability unproven.
- The S19, S24, S25 and S26 laptop loopback runs do not qualify Baseline or
  RC and are not production SLOs or release performance results. RSS is
  sampled for client and server together; drain starts after requests settle.
- No selected artifact means no final support matrix, exact-consumer
  proof, signed approval, or verified registry bytes for stable. macOS
  remains outside the support claim.
