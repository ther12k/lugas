---
type: Issue Evidence Report
title: S22 Exact-Main Binding After S21
status: complete
tags:
- s22
- release
- operations
- compatibility
- evidence
---

# S22 exact-main binding after S21

## Baseline and outcome

The local `agent/s22-exact-main-binding` checkout started clean at
`bf19d6d3a0553ddc51818fd74521057bd7ffda52`.
`git show -s --format='%H%n%P%n%s' HEAD` identified the
[#545 merge](https://github.com/ther12k/lugas/pull/545), with first parent
`c5d03a7f25445d31b87b63f9210f931f4a0514f5` (S20 on `main`) and second
parent `074a0da9dabf4adab90d889c9a7d49cdaba18418` (the S21 PR head).
The coordinator independently confirmed via the GitHub API that #545
merged at `2026-12-29T10:53:07Z`, `main` still pointed to `bf19d6d`, and
[#438](https://github.com/ther12k/lugas/pull/438) was the only open PR
before S22. #438 remains parked and design-only.

The dispatcher verified that the laptop checkout at
`~/Workspace/lugas-codex/repo` switched from `074a0da` to `main` at
`c5d03a7`, then `main` fast-forwarded from `c5d03a7` to `bf19d6d`.
The dispatcher confirmed HEAD at `bf19d6d` and a clean worktree after sync. S22
records that observation and updates the dossier to the #545 source
`main` evidence. A clean sync is not a soak or candidate check.

## Exact-main workflow binding

The dispatcher verified via `gh` that all three runs had `event: push`,
`conclusion: success`, and `headSha: bf19d6d3a0553ddc51818fd74521057bd7ffda52`.
The coordinator independently confirmed those fields and all 13 job
names and conclusions via the GitHub API. The runs apply to the #545
merge on `main`, not its PR head or the S22 branch.

| Workflow run | Result and jobs |
| --- | --- |
| [CI `52505102101`](https://github.com/ther12k/lugas/actions/runs/52505102101) | Success: `verify`, `packaging-bun15-optional`, `aot-smoke`, `http2-bun15`, `typecheck-bun15-optional`. |
| [Compatibility `52505102072`](https://github.com/ther12k/lugas/actions/runs/52505102072) | Success: all six `test` cells below. |
| [Docs site `52505102078`](https://github.com/ther12k/lugas/actions/runs/52505102078) | Success: `build`, `deploy`. Pages went live for #545, not S22. |

| Runner | OS / architecture | Bun | `test` conclusion |
| --- | --- | --- | --- |
| `ubuntu-latest` | Linux x86-64 | 1.4.0 | success |
| `ubuntu-latest` | Linux x86-64 | 1.5.0 | success |
| `windows-latest` | Windows x64 | 1.4.0 | success |
| `windows-latest` | Windows x64 | 1.5.0 | success |
| `ubuntu-24.04-arm` | Linux arm64 | 1.4.0 | success |
| `ubuntu-24.04-arm` | Linux arm64 | 1.5.0 | success |

These are source-main results only. The six cells still need to be
bound to the chosen artifact's exact source. This run did not test macOS
and does not extend the [support statement](../../compatibility.md).

## Landed work and tracker state

Local first-parent history and the issue reports establish what landed.
The coordinator independently confirmed both issues are open:

| Issue | Implementation already on `main` | Tracker state |
| --- | --- | --- |
| [#523](https://github.com/ther12k/lugas/issues/523) | [#531](https://github.com/ther12k/lugas/pull/531), `d983c35`: [wildcard, literal-colon and HEAD type/runtime alignment](./523.md). | Still open. |
| [#524](https://github.com/ther12k/lugas/issues/524) | [#530](https://github.com/ther12k/lugas/pull/530), `1dc2fd0`: [manifest-derived `lugas client-tree` descriptor](./524.md) under accepted [ADR-0041](../../okf/decisions/0041-generated-route-tree-descriptor.md). | Still open. |

Neither issue is new S22 implementation, and S22 does not close either
issue or treat landed source changes as published.

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [S22 evidence](./S22-exact-main-binding.md) | Owned | Records #545 merge identity, successful source workflows and cells, reported laptop sync, and landed work versus open issue state without changing historical evidence. |
| [Stable dossier](../../stable-dossier.md) | Adjacent | Updates reviewed `main` and the #451 and matrix references, adds S21 and its Pages outcome, extends the beta.9 staleness range through #545, and preserves the chosen-artifact gaps and merge hold. |

The [operational baseline](../../operational-baseline.md#open-gaps)
already records the historical soak and its limits accurately, so it
is unchanged. The dossier is excluded from the `llms.txt` inventory
and nested reports are outside it; no regeneration is needed.
No source, API, dependency, script or release packet changes.

## Verification

Local checks used Bun `1.5.0` (`9749a871a` in the test output), separate
from the dispatcher workflows, soak and rehearsal. No installs or
local builds were run.

| Command | Result |
| --- | --- |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0; `llms.txt is up to date`. |
| `git diff --check` | Exit 0; no output. |

Only the dossier and this report are staged on
`agent/s22-exact-main-binding` for precommit review.

## Limits and handoff

- Soak was not rerun at `bf19d6d`. [S19](./S19-baseline-soak-matrix.md)
  remains bound to `7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0` on Bun
  1.4.0. Smoke passed; the Baseline-duration run met the measurement
  thresholds, but active competing lanes meant Baseline did not qualify.
  RC was not run.
- The [S21 upgrade and rollback proof](./S21-upgrade-rollback.md) remains
  bound to unattested rehearsal bytes from
  `c5d03a7f25445d31b87b63f9210f931f4a0514f5`, not `bf19d6d`. It does
  not replace exact chosen-artifact consumer or registry verification.
- No candidate was selected or built, and no waiver was granted. Green
  source runs are not artifact qualification, critical-defect sign-off
  or strict release performance evidence. #519 remains at **0/3** and
  #451 remains open and unsigned. Adapters #459/#460 and observability
  #461 remain design-only and blocked pending stabilization closure,
  prerequisites and owner dispatch.
- Publish, tag and dist-tag stay on **HOLD**. Merging S22 would trigger
  Pages and requires separate Rizky GO. The S22 PR title must carry
  `[hold-merge]`. GitHub verification, push and PR creation are
  coordinator work; this evidence does not authorize merge or deployment.
