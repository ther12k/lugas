---
type: Issue Evidence Report
title: S20 Exact-Main Evidence Binding
status: complete
tags:
- s20
- release
- operations
- compatibility
- evidence
---

# S20 exact-main evidence binding

## Baseline and outcome

The local `agent/s20-exact-main-evidence` checkout started clean at
`ab7833f16142f409b40592ea69cdb68af5b1bce9`.
`git show -s --format='%H %P %s' HEAD` identified it as the
[#543 merge](https://github.com/ther12k/lugas/pull/543), with first parent
`7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0` and PR head
`71856044deafed33bd39383a1526be791d14fac1`.

The dossier now binds green CI, Compatibility and Docs site runs to the
S19 merge on source `main`. The dispatcher verified the Actions runs via
`gh` and verified that the laptop `kiranitrore` checkout at
`~/Workspace/lugas-codex/repo` was fast-forwarded, with a clean worktree
and HEAD at `ab7833f16142f409b40592ea69cdb68af5b1bce9`. S20 records those
observations without rechecking GitHub or the laptop. A clean sync is
not a soak result or candidate qualification.

## Exact-main workflow binding

The dispatcher confirmed `event: push`, `conclusion: success`, and
`headSha: ab7833f16142f409b40592ea69cdb68af5b1bce9` for all three runs.
They apply to the #543 merge, not the PR head or the S20 branch.

| Workflow run | Result and jobs |
| --- | --- |
| [Docs site `52494802170`](https://github.com/ther12k/lugas/actions/runs/52494802170) | Success: `build`, `deploy`. Pages went live for the #543 merge; this is not an S20 deployment. |
| [CI `52494802309`](https://github.com/ther12k/lugas/actions/runs/52494802309) | Success: `typecheck-bun15-optional`, `aot-smoke`, `verify`, `http2-bun15`, `packaging-bun15-optional`. |
| [Compatibility `52494802311`](https://github.com/ther12k/lugas/actions/runs/52494802311) | Success: all six `test` cells below. |

| Runner | OS / architecture | Bun | `test` conclusion |
| --- | --- | --- | --- |
| `ubuntu-latest` | Linux x86-64 | 1.4.0 | success |
| `ubuntu-latest` | Linux x86-64 | 1.5.0 | success |
| `ubuntu-24.04-arm` | Linux arm64 | 1.4.0 | success |
| `ubuntu-24.04-arm` | Linux arm64 | 1.5.0 | success |
| `windows-latest` | Windows x64 | 1.4.0 | success |
| `windows-latest` | Windows x64 | 1.5.0 | success |

These are source-main results only. The six cells still need to be bound
to the chosen artifact's exact source. This run did not test macOS and
does not extend the [support statement](../../compatibility.md).

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [S20 evidence](./S20-exact-main-evidence.md) | Owned | Records the #543 merge identity, exact workflow runs and cells, and reported laptop sync, with source and release limits. |
| [Stable dossier](../../stable-dossier.md) | Adjacent | Updates reviewed `main`, adds the S19 merge to the slice table and staleness range, records the Pages result, and binds the #451 green-run reference and matrix disposition without granting qualification or sign-off. |

The [operational baseline](../../operational-baseline.md#open-gaps) already
pins the historical soak to `7d91b25e` and makes no stale matrix claim, so
it is unchanged. The dossier is excluded from `llms.txt` and nested
issue evidence is outside the inventory; no regeneration was needed.

## Verification

Local verification used Bun `1.4.4`, separate from the matrix and laptop
soak runtimes. No dependency install or network access was needed.

| Command | Result |
| --- | --- |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0; `llms.txt is up to date`. |
| `git diff --check` and `git diff --cached --check` | Exit 0; no output. |
| `git status --short --branch --untracked-files=all` | Before commit, only the dossier and this report were changed on `agent/s20-exact-main-evidence`. |

## Limits and handoff

- No soak was rerun at `ab7833f`. The [S19 Smoke pass and Baseline-duration
  measurement pass](./S19-baseline-soak-matrix.md) remain bound to
  `7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0` on Bun 1.4.0. Competing
  lanes were active, so the Baseline tier is still not qualified. RC was
  not run. These results do not count toward #519, still at 0/3.
- No candidate was selected or built, and no waiver was granted. Green
  source runs are not artifact qualification, a critical-defect sign-off,
  or release performance evidence. #451 stays open and unsigned.
  Adapters #459/#460 and observability #461 stay design-only and deferred.
- Publish, tag and dist-tag remain on HOLD. Merging S20 would trigger
  Pages and needs separate Rizky GO. Any future S20 PR title must carry
  `[hold-merge]`. The develop lane stopped at a local commit. The dispatcher
  handles push and PR creation; merge and release actions remain owner-gated.
