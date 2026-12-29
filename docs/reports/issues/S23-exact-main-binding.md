---
type: Issue Evidence Report
title: S23 Exact-Main Binding After S22
status: complete
tags:
- s23
- release
- operations
- compatibility
- evidence
---

# S23 exact-main binding after S22

## Baseline and outcome

The shared laptop checkout at `~/Workspace/lugas-codex/repo` started
clean on `main` at `56044517dd7e6f913ddd8819d9004150041847ab`.
`git status --short --branch` showed only `## main...origin/main`.
`git log -1 --format='%H%n%P%n%s'` identified the
[#546 merge](https://github.com/ther12k/lugas/pull/546), with first parent
`bf19d6d3a0553ddc51818fd74521057bd7ffda52` (S21 on `main`) and second parent
`ece4118a2628e29ffbaad18bf32a2b0b8d3bb0c5` (the S22 PR head).
The coordinator independently confirmed via the GitHub API that #546's
title carried `[hold-merge]`, it merged at `2026-12-29T11:30:57Z` with
that head and merge SHA, remote `main` still pointed to `5604451`, and
[#438](https://github.com/ther12k/lugas/pull/438) was the only open PR
before S23. #438 remains parked and design-only.

The dispatcher verified HEAD and clean status after the laptop
fast-forward sync to `5604451`. S23 was branched from that exact `main`
and updates the dossier to the #546 source evidence. A clean sync is
not a soak or candidate check.

## Exact-main workflow binding

The dispatcher verified via `gh` that all three runs had `event: push`,
`conclusion: success`, and `headSha: 56044517dd7e6f913ddd8819d9004150041847ab`.
The coordinator independently confirmed those fields and all 13 job
names, SHAs and conclusions via the GitHub API. The runs apply to the
#546 merge on `main`, not the #546 PR head or the S23 branch.

| Workflow run | Result and jobs |
| --- | --- |
| [CI `52511305444`](https://github.com/ther12k/lugas/actions/runs/52511305444) | Success (5/5): `packaging-bun15-optional`, `aot-smoke`, `typecheck-bun15-optional`, `verify`, `http2-bun15`. |
| [Compatibility `52511305288`](https://github.com/ther12k/lugas/actions/runs/52511305288) | Success (6/6): all six `test` cells below. |
| [Docs site `52511305153`](https://github.com/ther12k/lugas/actions/runs/52511305153) | Success (2/2): `build`, `deploy`. Pages went live for #546, not S23. |

| Runner | OS / architecture | Bun | `test` conclusion |
| --- | --- | --- | --- |
| `ubuntu-latest` | Linux x86-64 | 1.4.0 | success |
| `ubuntu-latest` | Linux x86-64 | 1.5.0 | success |
| `windows-latest` | Windows x64 | 1.4.0 | success |
| `windows-latest` | Windows x64 | 1.5.0 | success |
| `ubuntu-24.04-arm` | Linux arm64 | 1.4.0 | success |
| `ubuntu-24.04-arm` | Linux arm64 | 1.5.0 | success |

The dispatcher freshly fetched [the live Pages site](https://ther12k.github.io/lugas/)
and confirmed the hero, `bun add lugas` install command, and code example
were correct. This is content-fetch evidence, not screenshot or visual
verification.

These are source-main results only. The six cells still need to be
bound to the chosen artifact's exact source. This run did not test macOS
and does not extend the [support statement](../../compatibility.md).

## Landed work and tracker state

The [S22 report](./S22-exact-main-binding.md#landed-work-and-tracker-state)
records what landed; the coordinator independently confirmed that both
issues are still open:

| Issue | Implementation already on `main` | Tracker state |
| --- | --- | --- |
| [#523](https://github.com/ther12k/lugas/issues/523) | [#531](https://github.com/ther12k/lugas/pull/531), `d983c35`: [wildcard, literal-colon and HEAD type/runtime alignment](./523.md). | Still open. |
| [#524](https://github.com/ther12k/lugas/issues/524) | [#530](https://github.com/ther12k/lugas/pull/530), `1dc2fd0`: [manifest-derived `lugas client-tree` descriptor](./524.md) under accepted [ADR-0041](../../okf/decisions/0041-generated-route-tree-descriptor.md). | Still open. |

Neither issue is new S23 implementation. S23 does not close either issue
or treat landed source changes as published.

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [S23 evidence](./S23-exact-main-binding.md) | Owned | Records #546 merge and parent identities, exact source workflows and cells, reported Pages content and laptop sync, and landed work versus open tracker state. |
| [Stable dossier](../../stable-dossier.md) | Adjacent | Updates reviewed `main`, #451 and matrix references; adds the S22 slice and Pages outcome; extends beta.9 staleness through #546; preserves historical evidence, exact-artifact gaps and the S23 merge hold. |

The [operational baseline](../../operational-baseline.md#open-gaps)
already records the historical soak and its limits accurately, so it
is unchanged. The dossier is excluded from the `llms.txt` inventory
and nested reports are outside it. No source, API, dependency, script
or release packet changes. No security controls changed, and the source
checks do not substitute for candidate-specific security review.

## Verification

Local doc checks used Bun `1.5.0` (`9749a871a` in the test output),
separate from dispatcher workflows, soak and rehearsal. No installs or
local builds were run.

| Command | Result |
| --- | --- |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0; `llms.txt is up to date`; no regeneration. |
| `git diff --check` | Exit 0; no output. |
| `git diff --cached --check` | Exit 0; no output; covers the staged new report. |

The precommit index contained only the dossier and this report on
`agent/s23-exact-main-binding`.

## Limits and handoff

- Soak was not rerun at `5604451`. [S19](./S19-baseline-soak-matrix.md)
  remains bound to `7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0` on Bun
  1.4.0. Smoke passed and the Baseline-duration run met the measurement
  thresholds, but active competing lanes meant Baseline did not qualify.
  RC was not run.
- The [S21 upgrade and rollback proof](./S21-upgrade-rollback.md) remains
  bound to unattested rehearsal bytes from
  `c5d03a7f25445d31b87b63f9210f931f4a0514f5`, not `5604451`. It does
  not replace exact chosen-artifact consumer or registry verification.
- No stable candidate was selected, built or qualified, and no waiver
  was granted. `0.1.0-beta.10` was not cut or published. Green source runs
  do not establish artifact qualification, critical-defect sign-off or
  strict release performance. #519 remains at **0/3** and #451 remains
  open and unsigned. Adapters #459/#460 and observability #461 remain
  design-only and blocked pending stabilization closure, prerequisites
  and owner dispatch.
- Publish, tag and dist-tag stay on **HOLD**. Merging S23 would trigger
  Pages and requires separate Rizky GO. The S23 PR title must carry
  `[hold-merge]`. This report does not authorize merge or deployment.
