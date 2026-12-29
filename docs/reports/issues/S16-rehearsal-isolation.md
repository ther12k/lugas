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

## Astra final review fixes

Astra final review scored the initial S16 **87 / FAIL**. The fix round
started with a clean `agent/s16-rehearsal-isolation` at
`f9101b0486d980368050c0c11398858cb3a16636`:

- **P1:** An outside destination with an attested packet marker
  (`release-evidence.json` or `RELEASE_PACKET.md`) is refused even with
  `--overwrite-attested-packet`. The caller checks the resolved directory
  with `lstat` (including dangling symlink entries) and passes the marker
  to the pure guard before inspecting provenance. Tests model a sibling
  worktree with each marker, with or without same-version provenance,
  and with or without the override. No real sibling packet was used.
- **P2:** When provenance is present, both `packageVersion` and
  `sourceCommit` must be non-blank strings. Malformed JSON and missing,
  blank or wrong-type fields are refused in both modes. An explicit
  overwrite may bypass provenance checks only in the active checkout's
  exact attested directory. With valid provenance, attested mode still
  matches `sourceCommit` to HEAD and isolated mode matches `packageVersion`
  to the candidate version.
- **P3:** Provenance `publishCommandDryRunValidated` and `note` use
  the actual `publishDry.code === 0` result. A failed validation records
  `false` and says it failed; the rehearsal result and attested command
  annotation use the same outcome. No publish dry-run was executed in
  this fix round.

## Second review delta fixes

Astra delta scored **97 / PASS**; Dot delta scored **94 / FAIL**
(gate 95). Round 2 started with a clean `agent/s16-rehearsal-isolation`
at `c6a4b296196a5f18f58e955a8c53c991d39faa5c`.

- **Dot residual P2:** An interrupted rehearsal can write a tarball,
  inventory or SBOM before writing provenance. The caller now lists
  entries in the resolved output directory after checking its location
  and passes the names to the pure guard. Without `provenance.json`,
  any `lugas-*.tgz`, `inventory.json`, `sbom.json`,
  `package-rehearsal.json` or `SHA256SUMS` marks partial output.
  Isolated mode refuses regardless of the overwrite flag; the active
  attested destination may proceed only with the explicit overwrite,
  subject to the existing checks for unshared regular output files.
  Missing or empty directories and directories with only unrelated
  entries are still eligible: unrelated names are not packet evidence
  and the rehearsal does not write to them.
- **Astra non-blocking P3:** Three preflight integration cases spawn the
  actual CLI against synthetic temp directories, one for each marker
  and one for a prior-version tarball without provenance. Each passes
  the overwrite flag and asserts exit 2, empty stdout, the expected
  stderr reason, and unchanged fixture names and contents. A regular
  fixture file is the child's temp path, so a regression cannot reach
  staging or installs. No real sibling worktree is accessed.

## Third review delta fix

Dot R3 scored **100 / PASS**; Astra R3 scored **94 / FAIL** (P2).
Round 3 started clean on `agent/s16-rehearsal-isolation` at
`f64b5c75a1c75e50ac23370d5ba855f2894b48e6`.

- Mixed-case names such as `Inventory.json`, `sha256sums` and
  `LUGAS-0.1.0-beta.9.TGZ` can already occupy canonical write targets on
  case-insensitive filesystems. The guard now matches fixed output names,
  `lugas-*.tgz` and attested marker names case-insensitively on every
  filesystem. It reports the detected spelling without renaming files.
- The caller keeps canonical `lstat` hits as well as directory entry
  names and still checks that existing canonical write targets are
  unshared regular files. If the canonical `provenance.json` lookup
  resolves a case alias, the caller reads it and normal provenance
  validation applies. Otherwise, a provenance case variant counts
  as partial output, not a fresh directory. Isolated mode cannot
  override a marker or unproven partial output. Only an explicit
  overwrite in the active attested destination can allow partial output.
- Unit tests cover mixed-case names in both modes, with and without
  overwrite. The CLI refusal fixtures also cover mixed-case markers,
  inventory, tarball and provenance; the provenance fixture checks the
  appropriate refusal for the host lookup behavior. These tests ran
  locally on Linux with synthetic mixed-case names, not on Windows
  or macOS.

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [`scripts/release/rehearsal-guard.ts`](../../../scripts/release/rehearsal-guard.ts) | Owned | Pure parser and destination decision. Classify output and marker names case-insensitively; reject unsafe paths, invalid provenance, isolated packet markers, and partial output without provenance unless explicitly overriding the active attested destination. |
| [`scripts/release/package-beta.ts`](../../../scripts/release/package-beta.ts) | Owned | Read-only preflight passes listed and canonical filesystem entries before writes, staging and installs; archive the approved commit; report the actual dry-run result. |
| [`tests/release/rehearsal-guard.test.ts`](../../../tests/release/rehearsal-guard.test.ts) | Owned | Argument and path cases; provenance and mixed-case partial output in both modes; sibling worktree markers and overwrite scope; read-only CLI refusals using temp fixtures. |
| `docs/reports/issues/S16-rehearsal-isolation.md` | Owned | Scoped verification, refusal and handoff evidence. |

No adjacent files, protected files, public exports, dependencies,
packet files or candidate version changed. RC integrity checks the
existing packet alongside the new guard tests. The refusal proof checks
default CLI behavior on the committed implementation.

## Verification (Astra fix round)

Commands used `PATH="$HOME/.bun/bin:$PATH"` and Bun `1.4.0` (`34cbb9a40`).

| Command | Result |
| --- | --- |
| `bun test tests/release/rehearsal-guard.test.ts tests/release/rc-integrity.test.ts` | Exit 0: 36 pass, 0 fail, 699 `expect()` calls across 2 files (30 guard tests and 6 RC integrity tests). |
| `bun test tests/docs` | Exit 0: 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0: `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Skipped: only a nested evidence file changed under `docs/reports/issues/`; the generator inventories root `docs/*.md` only, and no guide or generator changed. |
| `git diff --check` / `git diff --cached --check` | Exit 0, no output. |
| `git status --short --branch` / `git diff --stat` / `git diff --cached --stat` | Only the four owned paths in the fix delta. |
| `bun run typecheck` | Not attempted: `node_modules/.bin/tsc` is absent and `tsc` is not on the selected `PATH`. No install; CI is the full gate. |

## Verification (round 2)

Commands used `PATH="$HOME/.bun/bin:$PATH"` and Bun `1.4.0` (`34cbb9a40`).

| Command | Result |
| --- | --- |
| `bun test tests/release/rehearsal-guard.test.ts tests/release/rc-integrity.test.ts` | Exit 0: 45 pass, 0 fail, 753 `expect()` calls across 2 files (36 guard/parser unit tests, 3 CLI preflight tests, 6 RC integrity tests). |
| `bun test tests/docs` | Exit 0: 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0: `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `git diff --check` / `git diff --cached --check` | Exit 0, no output. |
| `git status --short --branch` / `git diff --stat` / `git diff --cached --stat` | Only the four owned paths in the implementation delta. |
| `bun run scripts/generate-llms.ts --check` | Skipped: the nested evidence file does not change the guide inventory. |
| `bun run typecheck` | Not attempted: `node_modules/.bin/tsc` is absent and `tsc` is not on the selected `PATH`. No install; CI is the full gate. |

## Verification (round 3)

Commands used `PATH="$HOME/.bun/bin:$PATH"` and Bun `1.4.0` (`34cbb9a40`).

| Command | Result |
| --- | --- |
| `bun test tests/release/rehearsal-guard.test.ts tests/release/rc-integrity.test.ts` | Exit 0: 61 pass, 0 fail, 859 `expect()` calls across 2 files (47 guard/parser unit tests, 8 CLI preflight tests, 6 RC integrity tests). |
| `bun test tests/docs` | Exit 0: 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0: `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `git diff --check` / `git diff --cached --check` | Exit 0, no output. |
| `git status --short --branch` / `git diff --stat` / `git diff --cached --stat` | Only the four owned paths in the implementation delta. |
| `bun run scripts/generate-llms.ts --check` | Skipped: the nested evidence file does not change the guide inventory. |
| `bun run typecheck` | Not attempted: `node_modules/.bin/tsc` is absent and `tsc` is not on the selected `PATH`. No install; CI is the full gate. |

## Initial committed refusal proof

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
exited 0 with no output at the time of the initial proof.

## Astra fix committed refusal proof

Tested `bcf6bcc98ae451e81d1064c5af2435eadce01f6c` on
`agent/s16-rehearsal-isolation` using the same `Bun.spawnSync` wrapper
with separate streams, a 5-second timeout, and `TMPDIR="$PWD/AGENTS.md"`
verified by `os.tmpdir()`. The only rehearsal invocation in the fix
round was `bun run release:package:rehearse` with no flags. It exited
**2** before staging; stdout was **0 bytes**. Exact stderr:

```text
$ bun run scripts/release/package-beta.ts
Rehearsal refused: Existing 0.1.0-beta.9 provenance is bound to sourceCommit 684344648b79e4656b507936343e288bb6486779, not HEAD bcf6bcc98ae451e81d1064c5af2435eadce01f6c. Use --out-dir <outside> for an isolated rehearsal, or --overwrite-attested-packet only for an owner-directed candidate re-cut.
```

`git status --short` was empty both before and after.
`sha256sum docs/releases/beta/lugas-0.1.0-beta.9.tgz docs/releases/beta/provenance.json`
returned the same two hashes shown in the initial proof, byte-identical
before and after this run. The packet/candidate `git diff --exit-code`
against `b37dfbd` again exited 0 with no output. This evidence-only
follow-up does not change the tested code.

## Round 2 committed refusal proof

Tested `799cad8fc669269513fdaae07ddea92dcc85bc1c` on
`agent/s16-rehearsal-isolation`. The 45 guard/CLI/RC tests were rerun
from the clean commit with the same result. For the real beta.9
destination, ran only `bun run release:package:rehearse` without flags
using the same 5-second `Bun.spawnSync` wrapper and staging interlock
(`TMPDIR="$PWD/AGENTS.md"`, verified by `os.tmpdir()`). Exit **2**;
stdout **0 bytes**. Exact stderr:

```text
$ bun run scripts/release/package-beta.ts
Rehearsal refused: Existing 0.1.0-beta.9 provenance is bound to sourceCommit 684344648b79e4656b507936343e288bb6486779, not HEAD 799cad8fc669269513fdaae07ddea92dcc85bc1c. Use --out-dir <outside> for an isolated rehearsal, or --overwrite-attested-packet only for an owner-directed candidate re-cut.
```

`git status --short` was empty before and after. The beta.9 tarball and
`provenance.json` returned the same two SHA-256 values shown in the
initial proof, byte-identical before and after this run.
`git diff --exit-code b37dfbd HEAD -- docs/releases/beta scripts/release/candidate-version.ts`
exited 0 with no output. The evidence-only follow-up does not change
the tested code.

## Round 3 committed refusal proof

Tested `fb6bcd2a7412f57018a5a032aa2e364e0881dc11` on
`agent/s16-rehearsal-isolation`. The 61 guard/CLI/RC tests were rerun
from the clean commit with the same result. For the real beta.9
destination, ran only `bun run release:package:rehearse` without flags
using the same 5-second `Bun.spawnSync` wrapper and staging interlock
(`TMPDIR="$PWD/AGENTS.md"`, verified by `os.tmpdir()`). Exit **2** before
staging; stdout **0 bytes**. Exact stderr:

```text
$ bun run scripts/release/package-beta.ts
Rehearsal refused: Existing 0.1.0-beta.9 provenance is bound to sourceCommit 684344648b79e4656b507936343e288bb6486779, not HEAD fb6bcd2a7412f57018a5a032aa2e364e0881dc11. Use --out-dir <outside> for an isolated rehearsal, or --overwrite-attested-packet only for an owner-directed candidate re-cut.
```

`git status --short` was empty before and after. The two SHA-256 values
for the beta.9 tarball and `provenance.json` matched the initial proof
and were byte-identical before and after this run.
`git diff --exit-code b37dfbd HEAD -- docs/releases/beta scripts/release/candidate-version.ts`
exited 0 with no output. The evidence-only follow-up does not change
the tested code.

## Assumptions, security and limits

- `--out-dir` resolves relative to the invoking process. Path containment
  is segment-aware; the caller checks both requested and filesystem
  paths so a symlink cannot silently cross into the attested destination
  or bypass repository containment. Known output entries must be
  unshared regular files if present. Unreadable paths fail closed.
- Both modes validate the shape of existing provenance; attested mode
  compares `sourceCommit` and isolated mode compares `packageVersion`.
  These are routing checks, not release provenance or checksum
  verification. `--overwrite-attested-packet` is the caller's explicit
  opt-in for an owner-directed re-cut, not an authorization check.
  It cannot override an isolated marker, partial output or provenance
  refusal.
- Preflight is not a filesystem lock; use a dedicated output directory
  and do not change it concurrently. It is not a transactional packet
  update. No full default, override or isolated rehearsal was run
  because of disk and load constraints. CLI evidence covers refusals
  only: the default attested path and synthetic isolated destinations.

## Handoff

- No dependency or protected-file prerequisite. There is no soak or perf
  qualification: Baseline/RC remain pending, #519 stays 0/3, and #451
  stays open and unsigned. Adapters and observability remain design-only.
- Stable remains HOLD. Merge includes a `docs/**` delta and triggers
  Pages deployment, which needs separate owner GO. Publish, tag and
  dist-tag remain HOLD. No push, PR, merge, release, deployment or
  package publication in S16.
- Worktree was clean at baseline. Only the four owned files are included;
  no local build, stage or rehearsal outputs are part of the handoff.
