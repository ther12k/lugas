---
type: Issue Evidence Report
title: S21 Upgrade and Rollback Proof
status: complete
tags:
- s21
- release
- compatibility
- evidence
---

# S21 upgrade and rollback proof

## Baseline and outcome

`git status --short --branch` showed a clean
`agent/s21-upgrade-rollback-proof` checkout. `git rev-parse HEAD` returned
`c5d03a7f25445d31b87b63f9210f931f4a0514f5`, the S20
[#544 merge](https://github.com/ther12k/lugas/pull/544) on `main`, with
first parent `ab7833f16142f409b40592ea69cdb68af5b1bce9`. The dispatcher
also reported a clean laptop checkout at that SHA in
`~/Workspace/lugas-codex/repo` on `kiranitrore`, checked via read-only
tailnet SSH, with disk 97% used and 8.2G free. The rehearsal and installs
ran in a separate VM worktree. The dispatcher reported [#438](https://github.com/ther12k/lugas/pull/438)
as the only open PR, parked and untouched by S21.

The [S18 consumer](./S18-beta10-rc-refresh.md#independent-clean-consumer)
proved a fresh offline install but not upgrades or rollback. S21 uses
the recorded `beta` and `latest` version bytes to exercise both migration
paths before any candidate is chosen. The dispatcher observed six passing
consumer stages and both baseline lockfiles restored byte for byte.
S21 records that evidence without rerunning the rehearsal, consumer
installs, remote checks or soak. Source-main workflow binding moves
forward to `c5d03a7`; candidate-specific gaps stay open.

## Exact-main workflow binding

The dispatcher verified via `gh` that each run had `event: push`,
`conclusion: success`, and `headSha: c5d03a7f25445d31b87b63f9210f931f4a0514f5`.
These runs apply to the S20 merge, not the S21 branch.

| Workflow run | Successful jobs |
| --- | --- |
| [CI `52500037520`](https://github.com/ther12k/lugas/actions/runs/52500037520) | `aot-smoke`, `typecheck-bun15-optional`, `packaging-bun15-optional`, `http2-bun15`, `verify` |
| [Docs site `52500037480`](https://github.com/ther12k/lugas/actions/runs/52500037480) | `build`, `deploy`; Pages live for #544 |
| [Compatibility `52500037585`](https://github.com/ther12k/lugas/actions/runs/52500037585) | 6/6 cells: `ubuntu-latest` (Linux x86-64), `windows-latest` (Windows x64), and `ubuntu-24.04-arm` (Linux arm64), each with Bun 1.4.0 and 1.5.0 |

These are source-main results. They do not cover macOS or replace the
matrix for the exact source of the chosen artifact.

## Exact-source isolated rehearsal

Dispatcher evidence: Linux x64 VM, Bun `1.4.4`, Node `v24.22.1`,
npm `10.9.4`, and clean source at `c5d03a7`. The offline rehearsal ran in
a loopback-only `unshare -Urn` network namespace. The command shape is
`bun run release:package:rehearse --out-dir "$SCRATCH/out"` from the clean
checkout, with an absent external output path; see the [S18 isolation
recipe](./S18-beta10-rc-refresh.md#exact-source-isolated-rehearsal) for
namespace and cache setup. The publish metadata check was a dry-run
only; no registry mutation or attested packet writes were performed.

Rehearsal exited **0**, with **34/34** checks passed and `entryCount: 237`.
The provenance records `sourceCommit: c5d03a7f25445d31b87b63f9210f931f4a0514f5`,
`gitTreeHash: 22438c5cab140c510c66f9de8e098990db85fdf4`,
`packageVersion: 0.1.0-beta.9`, `publishedToRegistry: false`, and
`generatedAt: 2026-12-29T10:27:02.899Z`. The rehearsal result records
`dryRunPublishPassed: true`.

| Output | Bytes | SHA-256 |
| --- | ---: | --- |
| `lugas-0.1.0-beta.9.tgz` | 247972 | `57fd8020487aee880b35ab7dde2c4c27dc848e67090f919a6a97d34fb7ad422a` |
| `inventory.json` | 8501 | `183090c16aa2b5a81c98490cd151937a2aa7d538b467722cfd3bb904b840c3ca` |
| `sbom.json` | 1210 | `3604b4fe2a9465141c47807e012d7647e2dd275bfb82e2b26796115901e73c73` |
| `provenance.json` | 770 | `92c8cd110c5db10459151cedb0d7d47dc740822085f0a32a5988167f4bbb32e1` |
| `SHA256SUMS` | 328 | `4c4b68778dc08e984369d171df0871c3c584f162c4ed06502bd2cd3eb27809b8` |
| `package-rehearsal.json` | 392 | `d684166ba23cb2438100b91083fbb1054c1c8c06b134b8bb3af3d60824b084a6` |

The 20-file `docs/releases/beta` checksum manifest was unchanged before
and after: SHA-256 `16bc9e1626694d351e7d69fed32c705d173dc0f6b81c89979e9b540b679f0bae`.
The attested beta.9 tarball has SHA-256
`57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c`.
The different digest is expected for different source and build.
S21's bytes are **unattested rehearsal bytes** with the unchanged beta.9
stamp, not a replacement packet, a beta.10 artifact or a candidate.

## Upgrade and rollback consumers

The dispatcher used one fresh external consumer project in a
loopback-only namespace, with VM Bun `1.4.4`, running both sequences
in that same fixture (stages 1-3, then 4-6). Historical tarball identities supplied
for the two starting points:

| Recorded line | Package version | Tarball SHA-256 |
| --- | --- | --- |
| npm `beta` | `0.1.0-beta.8` | `8d678a5540467fabc672b82f33b4c60ee8ec9fa471eb359783a0606b442b0bf4` |
| npm `latest` | `0.1.0-beta.4` | `6c31b49800b2a5e4be8dc273e89388b64cc90b15ba09f460746dd376a70b14d1` |

To reproduce the sequence, verify the input tarball digests, start a
fresh project outside the checkout, then for each historical version
install its tarball, the rehearsal tarball, and the same historical
tarball in that order. Keep the fixture and both tarball paths unchanged
within each sequence. After each install, run the same smoke and record
the lockfile hash; compare the baseline and rollback lockfiles:

```bash
# From each fresh fixture, inside the loopback-only namespace.
set -e
bun install --offline --ignore-scripts "$BASELINE_TGZ"
bun run smoke.ts
sha256sum bun.lock
cp bun.lock bun.lock.baseline

bun install --offline --ignore-scripts "$REHEARSAL_TGZ"
bun run smoke.ts
sha256sum bun.lock

bun install --offline --ignore-scripts "$BASELINE_TGZ"
bun run smoke.ts
sha256sum bun.lock
cmp bun.lock.baseline bun.lock
```

Smoke script shape (not a verbatim transcript): read the installed
`node_modules/lugas/package.json` version; import `defineApp`, `route`
and `json` from `lugas` and `createClient` from `lugas/client`.
Define GET `/health` with `json(200, { ok: true })` and GET `/users/:id` with
`json(200, { id: ctx.params.id })`. Read `app.manifest.frameworkVersion`
and `app.manifest.format`. Start `app.serve({ hostname: "127.0.0.1", port: 0 })`,
fetch `/health` (GET and HEAD) and `/users/42` (GET), check the statuses
and GET bodies below, then close the listener. Check
`typeof createClient === "function"`. In a separate `defineApp` call,
register a GET route at `/a/b:c` and record whether construction accepts
it or throws `LUGAS_ROUTES_004`; compare that result and both version
fields to the expected row. This probe tests registration, not HTTP
dispatch of the colon path.

All six stages exited **0** and reported `lugas-manifest-v1`,
GET `/health` **200** (`ok: true`), GET `/users/42` **200** (`id=42`),
HEAD `/health` **200**, and `createClient` as a function.

| Stage | Package / framework version | `/a/b:c` | `bun.lock` SHA-256 |
| --- | --- | --- | --- |
| 1. `beta8-baseline` | `0.1.0-beta.8` / `0.1.0-beta.8` | accepted | `9392efb6c2eec32893edcd429b27ae1c1e7e11ccdca8712358d1ba1643805fa3` |
| 2. `upgrade-rehearsal-c5d03` | `0.1.0-beta.9` / `0.1.0-beta.9` (rehearsal) | `LUGAS_ROUTES_004` | `54aa88ce2c4f67081636da5aa0b6d557417a34aeb1e32e2e38cc57d26a6c3024` |
| 3. `rollback-beta8` | `0.1.0-beta.8` / `0.1.0-beta.8` | accepted | `9392efb6c2eec32893edcd429b27ae1c1e7e11ccdca8712358d1ba1643805fa3` |
| 4. `beta4-baseline` | `0.1.0-beta.4` / `0.0.0` | accepted | `463b402fac5c82a0bd118641f102184377477fceee40500214d585f938780459` |
| 5. `upgrade-from-beta4` | `0.1.0-beta.9` / `0.1.0-beta.9` (rehearsal) | `LUGAS_ROUTES_004` | `54aa88ce2c4f67081636da5aa0b6d557417a34aeb1e32e2e38cc57d26a6c3024` |
| 6. `rollback-beta4` | `0.1.0-beta.4` / `0.0.0` | accepted | `463b402fac5c82a0bd118641f102184377477fceee40500214d585f938780459` |

The literal-colon rejection is the breaking behavior in
[#523](https://github.com/ther12k/lugas/issues/523): the older packages
accepted the segment by accident; current registration fails closed.
[Rename the segment](../../client.md) before upgrading rather than
trying to escape the colon. Beta.4's `frameworkVersion: 0.0.0` is a
historical stamp defect, not a package version mismatch introduced by
the rehearsal. Its return on rollback is expected. Each rollback
restored that baseline's smoke observations and byte-identical lockfile.

The dependency spec was a local tarball path, not a registry exact
pin. The recorded hashes describe these fixtures, not registry lockfiles.
Repeat the proof with the exact published artifact, registry-byte
verification and both registry pins after separately authorized
publication. The historical tarballs and workflow results are
dispatcher-supplied evidence, not fresh registry or GitHub observations
by the docs lane.

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [S21 evidence](./S21-upgrade-rollback.md) | Owned | Records exact-main workflows, laptop and VM context, isolated rehearsal identities and all six upgrade/rollback stages with their scope and limits. |
| [Stable dossier](../../stable-dossier.md) | Adjacent | Rebinds reviewed `main`, #451 and the matrix disposition, adds S20 and its Pages outcome, and records the rehearsal proof without closing the chosen-artifact or registry verification gaps. |

The [operational baseline](../../operational-baseline.md#open-gaps)
still accurately records the S19 soak and its limitations; no edit was
needed. No source, API, dependency, script or release packet changes.

## Verification

Local docs checks used laptop Bun `1.4.2` (`744846f84` in the test output),
as authorized by the dispatcher, not the VM's rehearsal Bun `1.4.4`.
The existing Bun 1.4.2 binary was selected on `PATH`; no dependencies or
tools were installed. `bun --version` exited 0 and printed `1.4.2`.

| Command | Result |
| --- | --- |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0; `llms.txt is up to date`. No regeneration. |
| `git diff --check` | Exit 0; no output. |
| `git status --short --branch --untracked-files=all` | Exit 0; before staging, only the dossier and this report were changed on `agent/s21-upgrade-rollback-proof`. |

## Limits and handoff

- Soak was not rerun. [S19](./S19-baseline-soak-matrix.md) remains
  bound to `7d91b25ebc6134bffd6d6e798e8cee6b3e3a4fa0`. Its
  Baseline-duration measurement pass did not qualify Baseline while
  competing jobs were active, and RC was not run.
- No stable candidate or waiver. The chosen-artifact consumer and
  compatibility matrix and strict release performance are still
  required. #519 remains at **0/3**; #451 is open and unsigned.
  Adapters #459/#460 and observability #461 remain design-only and
  deferred pending stabilization closure, prerequisites and owner dispatch.
- Publish, tag and dist-tag stay on **HOLD**. S21 is local-commit only:
  no push, PR, merge, publication, tag or deployment. A future S21 PR
  title must carry `[hold-merge]`; merging triggers Pages and requires
  separate Rizky GO.
