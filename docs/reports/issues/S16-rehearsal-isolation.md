---
type: Issue Evidence Report
title: S16 Release Rehearsal Isolation
status: complete
tags:
- s16
- release
- evidence
---

# S16 release rehearsal isolation

## Baseline and outcome

- Repository `ther12k/lugas`, checkout `~/Workspace/lugas-codex/repo`.
  `git rev-parse HEAD main origin/main` returned
  `b37dfbd05bc896440f9933d3914e560f68c72661` for all three (S15, PR #539).
  `git status --short --branch` went from clean `## main...origin/main`
  to clean `## agent/s16-rehearsal-isolation` after
  `git switch -c agent/s16-rehearsal-isolation b37dfbd05bc896440f9933d3914e560f68c72661`.
- `gh api 'repos/ther12k/lugas/actions/runs?head_sha=b37dfbd05bc896440f9933d3914e560f68c72661'`
  confirmed Docs site, CI and Compatibility success (`52472481555`,
  `52472481446`, `52472481533`). `gh pr list --repo ther12k/lugas --state open --json number,title`
  returned only parked #438; it was not touched.
- The attested packet is `0.1.0-beta.9`, bound to source
  `684344648b79e4656b507936343e288bb6486779` in its
  [provenance](../../releases/beta/provenance.json). S16 adds a read-only
  preflight before any write, staging or consumer install. A refusal
  exits 2 on stderr. All outputs, including `package-rehearsal.json`,
  use the approved directory. An isolated run does not print a command
  for publication.

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [`scripts/release/rehearsal-guard.ts`](../../../scripts/release/rehearsal-guard.ts) | Owned | Pure parser and destination decision. Reject invalid arguments and unsafe paths; protect attested source and isolated version boundaries. |
| [`scripts/release/package-beta.ts`](../../../scripts/release/package-beta.ts) | Owned | Read-only preflight before mkdir, staging and installs; archive the approved commit; route all writes and output logs consistently. |
| [`tests/release/rehearsal-guard.test.ts`](../../../tests/release/rehearsal-guard.test.ts) | Owned | Valid and rejected arguments; attested missing, matching, conflicting and invalid provenance; isolated version collision; segment-aware, normalized paths. Synthetic fixtures only. |
| `docs/reports/issues/S16-rehearsal-isolation.md` | Owned | Scoped verification, refusal and handoff evidence. |

No adjacent files, protected files, public exports, dependencies,
packet files or candidate version changed. RC integrity checks the
existing packet alongside the new guard tests. The refusal proof checks
default CLI behavior on the committed implementation.

## Verification

Commands used `PATH="$HOME/.bun/bin:$PATH"` and Bun `1.4.0`
(`34cbb9a40`). `df -h .` reported 9.7G available, 97% used.

| Command | Result |
| --- | --- |
| `bun test tests/release/rehearsal-guard.test.ts tests/release/rc-integrity.test.ts` | Exit 0: 32 pass, 0 fail, 651 `expect()` calls across 2 files (26 guard tests and 6 RC integrity tests). |
| `bun test tests/docs` | Exit 0: 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0: `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Skipped: only a nested evidence file was added under `docs/reports/issues/`; the generator inventories root `docs/*.md` only, and no guide or generator changed. |
| `git diff --check` / `git diff --cached --check` | Exit 0, no output. |
| `git status --short --branch` / `git diff --stat` / `git diff --cached --stat` | Only the four owned paths in the implementation delta. |
| `bun run typecheck` | Not attempted: `node_modules` and `node_modules/.bin/tsc` are absent, `tsc` is not on the selected `PATH`, and no `@types/bun` or `dist` is present. No install; CI is the full gate. |

## Committed refusal proof

Tested implementation commit `b9f1b7fd68e2e5d74532af0600064894debceef5`
on `agent/s16-rehearsal-isolation`. `git status --short` was empty before
and after. The only rehearsal command was `bun run release:package:rehearse`
with no flags. A `Bun.spawnSync` wrapper captured separate stdout/stderr
with a 5-second timeout and set `TMPDIR="$PWD/AGENTS.md"`, a regular
file, as a staging interlock. The wrapper verified `os.tmpdir()` used
that value: if preflight unexpectedly fell through, `mkdtempSync`
could not create a child directory there. No staging was attempted.

Exit **2**; stdout **0 bytes**. Exact stderr:

```text
$ bun run scripts/release/package-beta.ts
Rehearsal refused: Existing 0.1.0-beta.9 provenance is bound to sourceCommit 684344648b79e4656b507936343e288bb6486779, not HEAD b9f1b7fd68e2e5d74532af0600064894debceef5. Use --out-dir <outside> for an isolated rehearsal, or --overwrite-attested-packet only for an owner-directed candidate re-cut.
```

`sha256sum docs/releases/beta/lugas-0.1.0-beta.9.tgz docs/releases/beta/provenance.json`
returned identical output before and after:

```text
57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c  docs/releases/beta/lugas-0.1.0-beta.9.tgz
a272ff32e7cabe7522a77887ebec3ba413cfad639a4899bd92faca1d8c732d84  docs/releases/beta/provenance.json
```

`git diff --exit-code b37dfbd HEAD -- docs/releases/beta scripts/release/candidate-version.ts`
exited 0 with no output. This follow-up evidence commit does not change
the tested code.

## Assumptions, security and limits

- `--out-dir` resolves relative to the invoking process. Path containment
  is segment-aware; the caller checks both requested and filesystem
  paths so a symlink cannot silently cross into the attested destination
  or bypass repository containment. Known output entries must be
  unshared regular files if present. Unreadable paths fail closed.
- Attested decisions check the existing `sourceCommit`; isolated
  decisions check `packageVersion`. These are routing checks, not release
  provenance or checksum verification. `--overwrite-attested-packet`
  is the caller's explicit opt-in for an owner-directed re-cut, not an
  authorization check. It cannot override isolated version checks.
- Preflight is not a filesystem lock; use a dedicated output directory
  and do not change it concurrently. It is not a transactional packet
  update. No full default, override or isolated rehearsal was run
  because of disk and load constraints. The guard decisions are
  unit-tested and CLI evidence is limited to the one refused invocation.

## Handoff

- No dependency or protected-file prerequisite. There is no soak or perf
  qualification: Baseline/RC remain pending, #519 stays 0/3, and #451
  stays open and unsigned. Adapters and observability remain design-only.
- Merge includes a `docs/**` delta and triggers Pages deployment; this
  needs separate owner GO. Publish, tag and dist-tag remain HOLD. No
  push, PR, merge, release, deployment or package publication in S16.
- Worktree was clean at baseline. Only the four owned files are included;
  no local build, stage or rehearsal outputs are part of the handoff.
