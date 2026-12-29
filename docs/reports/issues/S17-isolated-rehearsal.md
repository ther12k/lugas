---
type: Issue Evidence Report
title: S17 Isolated Rehearsal Evidence
status: draft
tags:
- s17
- release
- evidence
---

# S17 isolated rehearsal evidence

The initial attempt is preserved below. The follow-up fixed npm capture
and verified both pack paths. Full isolated provenance remains pending
the dispatcher's clean commit.

## Baseline and outcome

On 2026-12-29, `git rev-parse HEAD main origin/main` returned
`3e604d76c87f410b76978f48aebec3deb0dc826f` for all three refs.
`git status --short --branch --untracked-files=all` showed only
`## main...origin/main`. `git switch -c agent/s17-isolated-rehearsal-evidence main`
exited 128: `.git/index.lock` could not be created on the read-only
filesystem. Both escalation requests failed (`Rejected("approval request
failed")`); evidence was collected at the verified SHA on `main`. Branch
creation and the local commit remain blocked by the read-only Git metadata.

**Partial proof:** S16 accepted a fresh external directory and let the
committed tree reach `npm pack`. It refused a second external directory
with an attested marker before staging or writing. The full run stopped
before consumer checks and output generation. The existing attested
beta.9 packet was unchanged.

Reviewed [the CLI](../../../scripts/release/package-beta.ts),
[the output guard](../../../scripts/release/rehearsal-guard.ts),
[S16](./S16-rehearsal-isolation.md), and
[stable dossier step 2](../../stable-dossier.md#ordered-path-to-go).
The CLI resolves the output boundary and inspects markers, existing
provenance, and shared output entries before staging the committed tree.
This work covers only the isolated packaging portion of step 2, not
exact-artifact qualification or strict attestation.

## Commands and results

`df -h . /tmp` reported 9.0 GiB available on the shared filesystem (97%
used); the tracked tree was 8,524,406 bytes. Bun was 1.5.0, Node was
v24.14.0 and npm was 11.9.0 on Linux x64. The initially missing local
compiler was restored by `bun install --frozen-lockfile --offline --ignore-scripts`
(exit 0, 16 cached packages, no downloads). Git status remained clean.

```bash
mktemp -d /tmp/lugas-s17.XXXXXXXX
mkdir /tmp/lugas-s17.w2IM0Jfl/out /tmp/lugas-s17.w2IM0Jfl/stage
TMPDIR=/tmp/lugas-s17.w2IM0Jfl/stage npm_config_cache=/tmp/lugas-s17.w2IM0Jfl/npm-cache npm_config_offline=true BUN_INSTALL_CACHE_DIR=/tmp/lugas-s17.w2IM0Jfl/bun-cache bun run release:package:rehearse --out-dir /tmp/lugas-s17.w2IM0Jfl/out
```

`mktemp` returned `/tmp/lugas-s17.w2IM0Jfl`. The rehearsal exited **1**.
The clean-tree and `git archive` checks passed, the staging version was
`0.1.0-beta.9`, and the build emitted 70 JS files, 70 declaration files
and a browser artifact. `npm pack --json` returned exit 0, but
`package-beta.ts:301` threw `SyntaxError: JSON Parse error: Unexpected EOF`
while parsing its stdout. The following diagnostic, run under Bun 1.5.0
and again with `PATH=/home/rizky/.bun/bin:$PATH` (Bun 1.4.0), returned exit
0 with `bytes:0` for both npm commands on both versions:

```bash
TMPDIR=/tmp/lugas-s17.w2IM0Jfl/stage npm_config_cache=/tmp/lugas-s17.w2IM0Jfl/npm-cache npm_config_offline=true bun -e 'import {execSync} from "node:child_process"; const cwd = "/tmp/lugas-s17.w2IM0Jfl/stage/lugas-beta-stage-xrKNEV/package"; for (const cmd of ["npm --version", "npm pack --json --dry-run"]) { const stdout = execSync(cmd, {cwd, encoding:"utf8", maxBuffer:64*1024*1024}); console.log(JSON.stringify({cmd, bytes:stdout.length, prefix:stdout.slice(0, 120)})); }'
```

By contrast, `npm_config_cache=/tmp/lugas-s17.w2IM0Jfl/npm-cache npm_config_offline=true npm pack --json --dry-run`
run directly from the staged package directory exited 0 with JSON reporting
237 entries. No full rehearsal retry, script edits, or publication dry-run
was made.

`/tmp/lugas-s17.w2IM0Jfl/out` was empty. No isolated provenance, SBOM,
inventory, checksum manifest or rehearsal result was emitted, so
`provenance.sourceCommit == HEAD` could **not** be checked. The successful
`git archive` stage is evidence of the input SHA, not a substitute for
output provenance. The useful intermediate files under
`/tmp/lugas-s17.w2IM0Jfl/stage/lugas-beta-stage-xrKNEV/package` were
hashed with `sha256sum` (exit 0):

| Relative to staged package | Bytes | SHA-256 |
| --- | ---: | --- |
| `lugas-0.1.0-beta.9.tgz` | 247,895 | `eb86656e546b2079c07ffbff49e1fa244fef05b3f4fc5de5b22192df2a114a11` |
| `build/lugas-client.esm.js` | 21,437 | `166ae3eb2e77ae5e85a479681ffeea02956e3c81369c9cf7740a86e5e562c0f8` |

`tar -tzf /tmp/lugas-s17.w2IM0Jfl/stage/lugas-beta-stage-xrKNEV/package/lugas-0.1.0-beta.9.tgz | wc -l`
independently counted 237 entries. This staged tarball has a different
digest from the attested beta.9 tarball and must not be substituted for it.

```bash
mkdir /tmp/lugas-s17.w2IM0Jfl/marked
touch /tmp/lugas-s17.w2IM0Jfl/marked/RELEASE_PACKET.md
bun run release:package:rehearse --out-dir /tmp/lugas-s17.w2IM0Jfl/marked
find /tmp/lugas-s17.w2IM0Jfl/out /tmp/lugas-s17.w2IM0Jfl/marked -mindepth 1 -printf '%y %s %p\n'
```

The marked run exited **2** with `Rehearsal refused: Isolated output
directory /tmp/lugas-s17.w2IM0Jfl/marked contains attested packet marker
RELEASE_PACKET.md`. `find` listed only the zero-byte synthetic marker;
there were no new files in either destination.

## Packet integrity and verification

```bash
# Before either rehearsal:
find docs/releases/beta -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | tee /tmp/lugas-s17.w2IM0Jfl/attested-before.sha256
# After both rehearsals and the release tests:
find docs/releases/beta -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > /tmp/lugas-s17.w2IM0Jfl/attested-after.sha256
cmp /tmp/lugas-s17.w2IM0Jfl/attested-before.sha256 /tmp/lugas-s17.w2IM0Jfl/attested-after.sha256
sha256sum /tmp/lugas-s17.w2IM0Jfl/attested-before.sha256 /tmp/lugas-s17.w2IM0Jfl/attested-after.sha256
```

`cmp` exited 0 with no differences across all 20 regular-file paths and
digests under `docs/releases/beta`. Both manifests had SHA-256
`16bc9e1626694d351e7d69fed32c705d173dc0f6b81c89979e9b540b679f0bae`.
The attested `lugas-0.1.0-beta.9.tgz` retained SHA-256
`57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c`
and its packet remained bound to source
`684344648b79e4656b507936343e288bb6486779`. Neither CLI invocation targeted
the attested directory or passed the overwrite flag.

| Command | Result |
| --- | --- |
| `bun test --test-name-pattern '^(?!.*package-beta CLI preflight).*' tests/release/rehearsal-guard.test.ts tests/release/rc-integrity.test.ts tests/release/candidate-artifact.test.ts` | Exit 0: 58 passed, 0 failed, 826 assertions. Eight fixture cases would invoke the overwrite flag and were filtered out; the override-free CLI refusal above supplies direct read-only preflight evidence. |
| `bun run verify:docs` | Exit 0: 0 errors, 0 warnings. |
| `rm -r -- /tmp/lugas-s17.w2IM0Jfl node_modules` | Exit 0: removed the 16 MiB scratch directory and the dependencies installed for this run. |

Git status after the rehearsals and release tests was still clean on
`main`. After writing the report and cleaning up, `git status --short
--branch --untracked-files=all` listed only this untracked report on
`main`; no adjacent or protected files, release outputs, or attested
artifacts changed.

## Limitations and merge notes

- This proves the guard's fresh-external path through staging and its
  refusal path for a marked destination. Completing step 2 requires
  resolving the npm stdout capture blocker in the rehearsal environment,
  rerunning from a clean approved SHA into a fresh directory, and
  checking provenance and artifact binding. Consumer checks, the
  compatibility matrix and strict release attestation remain separate.
- [#519 repeatability](./519-repeatability-s10.md) remains **0/3**.
  [#451](https://github.com/ther12k/lugas/issues/451) remains unsigned.
  No candidate selection, waiver, or release qualification is implied.
- **Pages GO is separate; publish HOLD.** The dispatcher owns downstream
  gates. No push, PR, merge, publish, tag, or deploy was performed.

## Follow-up: npm capture fix

Started on `main` at `3e604d76c87f410b76978f48aebec3deb0dc826f` with
only this report untracked. The checkout had no `node_modules`, `dist`,
or `build`. On Bun 1.5.0, `node:child_process` `execSync` and Bun's native
`Bun.spawnSync` with pipes both got exit 0 and empty output from
`npm --version`. Giving `Bun.spawnSync` separate regular file descriptors
returned `11.9.0\n` on stdout and empty stderr. Node consumer commands
are affected by the same pipe behavior.

| Owned path | Acceptance |
| --- | --- |
| [package-beta.ts](../../../scripts/release/package-beta.ts) | Uses separate file-backed streams for archive, pack, and consumers; preserves the clean-tree and output guards; reports pack/install/version failure before writing evidence and removes the stage even on failure. The publication validation command still requires `--dry-run`. |
| [rehearsal-pack.ts](../../../scripts/release/rehearsal-pack.ts) | Only a successful `npm pack` can supply the sole expected nonempty, unshared regular tarball in a fresh private directory. Lists the archive and checks its embedded package name and version. Uses that inventory when stdout cannot be parsed; rejects a parseable report that disagrees with the filename or inventory. Stderr is never parsed as JSON. |
| [rehearsal-pack.test.ts](../../../tests/release/rehearsal-pack.test.ts) | Covers real offline npm, separate streams and nonzero status, empty/truncated/noisy stdout, and refusal of stale, ambiguous, linked, corrupt, wrong-version, or conflicting pack results. |
| `docs/reports/issues/S17-isolated-rehearsal.md` | Records the retry, its exact blocker, packet integrity, and dispatcher handoff. |

No adjacent or protected files, dependencies, candidate version, or
attested inputs changed. The fallback does not extract tarball contents
to disk or trust paths named in npm stdout. This is packaging validation
for a trusted archived source tree, not a general-purpose validator for
untrusted archives or a substitute for exact-artifact attestation.

### Isolated retry

```bash
mktemp -d /tmp/lugas-s17-followup.XXXXXXXX
mkdir /tmp/lugas-s17-followup.cz3MUIWu/stage
TMPDIR=/tmp/lugas-s17-followup.cz3MUIWu/stage npm_config_cache=/tmp/lugas-s17-followup.cz3MUIWu/npm-cache npm_config_offline=true BUN_INSTALL_CACHE_DIR=/tmp/lugas-s17-followup.cz3MUIWu/bun-cache bun run release:package:rehearse --out-dir /tmp/lugas-s17-followup.cz3MUIWu/out
```

The external destination was accepted, then the CLI exited **1** before
creating it. Exact blocker:

```text
✗ candidate worktree is clean: M scripts/release/package-beta.ts | ?? docs/reports/issues/S17-isolated-rehearsal.md | ?? scripts/release/rehearsal-pack.ts | ?? tests/release/rehearsal-pack.test.ts
```

No isolated `provenance.json` was emitted, so `sourceCommit == HEAD`
remains unverified. Branching and committing were left to the dispatcher.
Separately, a direct `bun run scripts/release/package-beta.ts --out-dir
/tmp/lugas-s17-followup.cz3MUIWu/marked` invocation against a synthetic
`RELEASE_PACKET.md` exited **2** with empty stdout and the expected
marker refusal on stderr. Only the marker remained in that directory.
Neither invocation passed the overwrite flag.

### Pack and verification evidence

A separate offline `bun -e` probe used `git archive --output=<scratch>/source.tar
3e604d76c87f410b76978f48aebec3deb0dc826f`, `tar -xf`, and the release
`buildDist` and `buildBrowserClient` helpers. The staged beta.9 build had
70 JS files and 70 declarations. The probe called `packRehearsalTarball`
twice against it; both invocations ran real `npm pack --json
--pack-destination <fresh>`, but the second discarded only npm's captured
stdout to exercise the fallback. Exit **0**: the normal report and the
fallback agreed on all **237** files, with npm version `11.9.0`. The probe
did not run the rehearsal CLI or generate provenance.

| Command | Result |
| --- | --- |
| `bun install --frozen-lockfile --offline --ignore-scripts` | Exit 0: installed 16 cached packages temporarily. |
| `bun test tests/release/rehearsal-pack.test.ts` | Bun 1.5.0 and 1.4.0: exit 0 on both, 13 passed, 0 failed, 59 assertions each. |
| `bun test --test-name-pattern '^(?!.*package-beta CLI preflight).*' tests/release` (offline, scratch cache and temp paths) | Exit 0: 71 passed, 0 failed, 885 assertions. Eight CLI fixtures that pass the overwrite flag were filtered out. Ten existing consumer tests self-skipped because their own npm probe still uses pipe stdout. |
| `bun run build`, then `bun run typecheck` | Both exit 0. The initial typecheck before the build lacked the ignored `dist` declarations used by package self-imports. |
| `bun run verify:docs`, `git diff --check` | Exit 0: 0 documentation errors or warnings, no diff-check output. |
| `find docs/releases/beta -type f -print0 \| LC_ALL=C sort -z \| xargs -0 sha256sum` before and after, then `cmp` | Exit 0: 20 file paths and digests match; manifest SHA-256 `16bc9e1626694d351e7d69fed32c705d173dc0f6b81c89979e9b540b679f0bae`. Beta.9 tarball and provenance retained `57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c` and `a272ff32e7cabe7522a77887ebec3ba413cfad639a4899bd92faca1d8c732d84`, respectively. |

Scratch output, `node_modules`, and generated `dist` and `build` were
removed. Only the four owned paths above remain modified or untracked.
The dispatcher still needs to rerun the full CLI from a clean commit
into a fresh external directory, verify `provenance.sourceCommit` equals
that checkout's `HEAD`, and verify the emitted checksums. The pack probe
does not qualify the new or attested tarball. #519 remains 0/3 and #451
unsigned. No branch, commit, push, PR, merge, publication, tag, deploy,
or desktop browser action was performed in the follow-up.

## Dispatcher clean-commit rerun (2026-12-29 15:33 WIB)
After committing S17 as ebcf382644fb280a45a3d99a5f1ffa76b56ace30 and
`bun install --frozen-lockfile`, isolated rehearsal to fresh external
out-dir exited 0: **34/34 checks passed**, provenance
sourceCommit == HEAD ebcf382, 237-entry inventory, consumers OK,
attested beta.9 packet hashes unchanged, temp outputs removed.
