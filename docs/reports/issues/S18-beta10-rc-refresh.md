---
type: Issue Evidence Report
title: S18 Beta.10 RC Refresh and Integrity
status: complete
tags:
- s18
- release
- evidence
---

# S18 beta.10 RC refresh and integrity

## Baseline and outcome

`git rev-parse HEAD main origin/main` returned
`1602b1a5dea2d76612683c07ef8a66f72e607d82` for all three refs in the
`ther12k/lugas` checkout. This is S17 merge #541; the dispatcher
reported Pages success and parked PR #438. Neither was probed remotely
or modified. `git switch -c agent/s18-beta10-rc-refresh main` exited 0.
`git status --short --branch --untracked-files=all` showed a clean tree
before the branch, before packaging, and after packaging. `df -h . /tmp`
showed 8.9 GiB available and 97% used on the same filesystem.

The clean-commit full isolated rehearsal that
[S17](./S17-isolated-rehearsal.md#dispatcher-clean-commit-rerun-2026-12-29-1533-wib)
had completed on its own commit now also passed at the merged main SHA:
exit **0**, **34/34** checks, verified output provenance and inventory,
and an independent clean consumer install. This is evidence for those
isolated bytes only, not beta.10 or a candidate selection.

## Staleness audit

`git log --first-parent --format='%H %s' 6843446..1602b1a` verified the
#535-#541 merge titles and SHAs. The wider
`git diff --stat --stat-count=15 6843446..1602b1a` returned **206 files
changed, 21,890 insertions, 770 deletions**. The `-- src` shortstat alone
returned **15 files changed, 1,090 insertions, 115 deletions**. That
includes earlier changes, not seven runtime changes in #535-#541:
`git diff --exit-code 0d273d9..1602b1a -- src package.json scripts/release/candidate-version.ts docs/releases/beta`
exited 0 with no differences.

First-parent diffs ran as `git diff --stat --stat-width=98 --stat-count=12 "$ref^1" "$ref"`:

| Merge | SHA | Files | Insertions | Deletions |
| --- | --- | ---: | ---: | ---: |
| #535 S10 bench | `35e44bc` | 5 | 2119 | 41 |
| #536 S12 DX | `e246bf4` | 12 | 257 | 38 |
| #537 S13 API freeze | `04ab969` | 6 | 999 | 0 |
| #538 S14 ops/soak (S15's original reviewed main) | `c5cb786` | 5 | 603 | 0 |
| #539 S15 dossier | `b37dfbd` | 4 | 346 | 1 |
| #540 S16 guard | `3e604d7` | 4 | 804 | 43 |
| #541 S17 rehearsal evidence and npm capture fix | `1602b1a` | 4 | 520 | 52 |

The [dossier table](../../stable-dossier.md#candidate-identity) classifies
each merge. The only shipped content change in these seven merges was
#536's `README.md` (included by [the package file list](../../../package.json)
and confirmed in the tarball); the other changes were docs, evidence,
tests or tooling. The attested packet covers none of those merges.
Its [provenance](../../releases/beta/provenance.json) identifies source
`684344648b79e4656b507936343e288bb6486779`, timestamp
`2026-12-25T14:39:24.711Z`, and `publishedToRegistry: false`. Its tarball
still hashes to
`57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c`.
The [roadmap](../../roadmap.md#release-status) records published `beta`
at `0.1.0-beta.8` and `latest` at `0.1.0-beta.4`; no live registry
query was made.

## Exact-source isolated rehearsal

Bun `1.4.0` (`34cbb9a40`), Node `v24.14.0`, npm `11.9.0`, Linux x64.
`mktemp -d /tmp/lugas-s18.XXXXXXXX` returned `/tmp/lugas-s18.L2Yno4b3`.
Setup and rehearsal ran inside `unshare -Urn` with `ip link set lo up`;
`ip -br addr` showed only loopback. Loopback is needed by the testing
consumer, but the namespace had no outbound route. No real publish,
registry mutation, tag or promotion was executed. The merged
[rehearsal CLI](../../../scripts/release/package-beta.ts) does validate
publish metadata via `npm publish ... --dry-run` offline; it did not
print a publish command for the isolated output directory.

```bash
export PATH="$HOME/.bun/bin:$PATH"
export S18_SCRATCH=/tmp/lugas-s18.L2Yno4b3
# Inside the loopback-only namespace, from the repo root:
mkdir -p "$S18_SCRATCH/stage" "$S18_SCRATCH/npm-cache" "$S18_SCRATCH/bun-cache"
export TMPDIR="$S18_SCRATCH/stage" npm_config_cache="$S18_SCRATCH/npm-cache" npm_config_offline=true
bun install --frozen-lockfile --offline --ignore-scripts
BUN_INSTALL_CACHE_DIR="$S18_SCRATCH/bun-cache" bun run release:package:rehearse --out-dir "$S18_SCRATCH/out"
```

Setup exited 0 and installed 16 packages from the existing Bun cache
for the declaration build; rehearsal used its own scratch cache.
The CLI staged the clean tracked tree via `git archive`. It built 70 JS
and 70 declaration files plus the browser artifact; npm JSON matched
the archive. Server (source and dist), browser bundle and prebuilt
artifact, testing, Drizzle, CLI and the offline publish dry-run all
passed. The exact summary was `=== Rehearsal summary: 34/34 checks passed ===`.
S16 allowed the absent external output path; the rehearsal neither
targeted the attested directory nor used the overwrite flag.

`provenance.json` (`lugas-provenance-v1`, generated
`2026-12-29T08:47:15.070Z`) records `packageName: lugas`,
`packageVersion: 0.1.0-beta.9`, `sourceCommit: 1602b1a5dea2d76612683c07ef8a66f72e607d82`,
`gitTreeHash: b358f06e789ed403690da37c4b7e20c9ec8fdfc0`,
`publishedToRegistry: false` and `publishCommandDryRunValidated: true`.
The source/tree were cross-checked against `git rev-parse HEAD` and
`git rev-parse 'HEAD^{tree}'`; `inventory.json` and `sbom.json` report
the same version, and the SBOM records no production dependencies.
`package-rehearsal.json` (`lugas-package-rehearsal-v1`, generated
`2026-12-29T08:47:15.075Z`) records the same `packageSourceCommit`,
`tarballSha256` as below, `checksPassed: 34`, `checksTotal: 34`,
`entryCount: 237`, `noticePresent: true`, `licensePresent: true` and
`dryRunPublishPassed: true`.

In `$S18_SCRATCH/out`, `find . -maxdepth 1 -type f -printf '%f %s bytes\n'`,
`sha256sum -- *` and `sha256sum -c SHA256SUMS` exited 0. All four
entries listed in the emitted checksum manifest verified.
`tar -tzf lugas-0.1.0-beta.9.tgz | wc -l` counted 237 entries; the full
sorted archive path list matched `inventory.json.files`.

| Output | Bytes | SHA-256 |
| --- | ---: | --- |
| `lugas-0.1.0-beta.9.tgz` | 247896 | `84a52f1659a178e896c776411c15ae2444f29604a7c2ed583aaa5f8ccdded3ce` |
| `inventory.json` | 8501 | `9ba99bb445468194a9f7509e5e6572c5df624a5420c0e0ce0ff5ca34530b9220` |
| `sbom.json` | 1210 | `33a28d6056ed185ae0a0306c667503688e80294349df2cb2d977689ed5bc7aa5` |
| `provenance.json` | 770 | `a8a42be2d92f852d3062e48ea2a2ca6671b3c5189d5c6e17179cf686e300087c` |
| `SHA256SUMS` | 328 | `c4a9711f23bf13c13d6a29be5103b1c688b75637310e72a07426e9999c0ca6a8` |
| `package-rehearsal.json` | 392 | `192d26aeef1fbd1f05229ed0d44041ebbff11d4fe373e537db5cf17ea1379076` |

`CANDIDATE_VERSION` still says `0.1.0-beta.9`. The isolated digest is
different from the attested beta.9 digest as expected for a different
source and build. These are **unattested rehearsal bytes**, not a
replacement packet or a beta.10 artifact. The tarball was not retained.

Before and after the rehearsal, ran:

```bash
find docs/releases/beta -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > "$S18_SCRATCH/attested-before.sha256"
# Run the isolated rehearsal shown above.
find docs/releases/beta -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > "$S18_SCRATCH/attested-after.sha256"
cmp "$S18_SCRATCH/attested-before.sha256" "$S18_SCRATCH/attested-after.sha256"
sha256sum "$S18_SCRATCH/attested-before.sha256" "$S18_SCRATCH/attested-after.sha256"
```

Both 20-file manifests had SHA-256
`16bc9e1626694d351e7d69fed32c705d173dc0f6b81c89979e9b540b679f0bae`.
`cmp` exited 0; a third hash comparison after the consumer check also
exited 0.

## Independent clean consumer

Used a fresh external project inside a new loopback-only namespace with
the same scratch environment and `BUN_INSTALL_CACHE_DIR` exported:

```bash
mkdir "$S18_SCRATCH/consumer"
cd "$S18_SCRATCH/consumer"
npm init -y
bun install --offline --no-save --ignore-scripts "$S18_SCRATCH/out/lugas-0.1.0-beta.9.tgz"
bun -e 'import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { defineApp } from "lugas"; import { createClient } from "lugas/client"; const { version } = JSON.parse(readFileSync("node_modules/lugas/package.json", "utf8")); const app = defineApp({ routes: {} }); const client = createClient({ baseUrl: "http://127.0.0.1" }); assert.equal(version, "0.1.0-beta.9"); assert.equal(app.manifest.frameworkVersion, version); assert.equal(app.manifest.format, "lugas-manifest-v1"); assert.equal(typeof client.get, "function"); console.log(JSON.stringify({ packageVersion: version, frameworkVersion: app.manifest.frameworkVersion, manifest: app.manifest.format, clientGet: typeof client.get, bun: Bun.version }));'
```

All exited 0; the install used the local tarball (one package, no
registry access). Probe stdout:

```json
{"packageVersion":"0.1.0-beta.9","frameworkVersion":"0.1.0-beta.9","manifest":"lugas-manifest-v1","clientGet":"function","bun":"1.4.0"}
```

No published-version upgrade or rollback was executed. The
[dossier's S18 section](../../stable-dossier.md#s18-beta10-rc-refresh)
records exact-pin, lockfile and owner-only dist-tag/rollback procedures.

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [S18 evidence](./S18-beta10-rc-refresh.md) | Owned | Verified baseline, staleness stats, exact rehearsal and consumer evidence, packet protection and verification. |
| [Stable dossier](../../stable-dossier.md) | Adjacent | Updates reviewed main and integrated slices; records the audit, exact-source evidence, conditional beta.10 checklist and consumer plan without changing dispositions. |

The dossier is the existing owner-facing governance record for the same
candidate and promotion decision, so extending it keeps the proposed
refresh separate from a new guide or competing decision record.
[`generate-llms.ts`](../../../scripts/generate-llms.ts) already excludes
the dossier; nested evidence is outside its inventory. No regeneration
or other adjacent change is needed.

## Verification and cleanup

| Command | Exact result |
| --- | --- |
| `bun test tests/release/rc-integrity.test.ts tests/release/rehearsal-guard.test.ts` | Exit 0 in a loopback-only namespace; 61 pass, 0 fail, 859 `expect()` calls across 2 files. |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0; `llms.txt is up to date`. Inventory unchanged; no write. |
| `bun run build` | Exit 0 with the cached dependencies installed for rehearsal. |
| `bun run typecheck` | Exit 0 with the same dependencies; no separate install. |
| `git diff --check` | Exit 0, no output. |
| `git diff --exit-code 1602b1a -- docs/releases/beta scripts/release/candidate-version.ts src package.json bun.lock 'tsconfig*.json' .github/workflows tests llms.txt` | Exit 0, empty protected-file diff. |

The attested manifest hash still matched after verification.
`rm -r -- /tmp/lugas-s18.L2Yno4b3 node_modules dist build` exited 0.
All four paths were absent before S18 and verified absent again
after cleanup; no rehearsal bytes or build output were retained.
`git status --short --branch --untracked-files=all` showed only the
two intended docs on `agent/s18-beta10-rc-refresh` before commit.
The full verification gate is deferred to dispatcher CI.

## PR #542 review follow-up

Astra final: **94/100 HOLD**; Dot final: **100/100 PASS**.

- **P2:** The dossier listed historical `c5cb786` workflow runs while
  the acceptance mapping attributed green CI and Compatibility to
  reviewed `main`. The dispatcher supplied the successful runs for
  `1602b1a5dea2d76612683c07ef8a66f72e607d82`: CI `52483800994`,
  Compatibility `52483800924`, Docs site `52483801068`. The dossier now
  links those runs and distinguishes source verification from stable
  artifact qualification. PR-head CI at `082539f` is not evidence
  for `main`. The criterion remains `not-met`.
- **P3:** The manifest recipe now shows separate redirects before and
  after the rehearsal, prior to `cmp`. This documents the existing
  comparison; no rehearsal was rerun or package changed in this round.

| Command | Review follow-up result |
| --- | --- |
| `bun test tests/docs` | Exit 0; 34 pass, 0 fail, 97 `expect()` calls across 4 files. |
| `bun run verify:docs` | Exit 0; `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `git diff --check` | Exit 0, no output. |

## Limits and handoff

- This is a Linux x64, Bun 1.4.0 rehearsal and install of temporary local
  bytes. It is not a candidate matrix, strict release performance
  result, exact-artifact attestation or authorization. The published
  version records are historical repo data. Preserve the attested packet.
- `0.1.0-beta.10` is proposed only. The owner must approve the exact
  source and version before a candidate-input change and a complete new
  packet. #451 is unsigned/open, #519 remains 0/3, Baseline and RC
  soak were not run, and stable remains HOLD.
- Docs-only merge triggers Pages and requires separate Rizky GO.
  Downstream CI and Astra/Dot review belong to the dispatcher.
  Publish, tag and dist-tag stay HOLD. No push, PR, merge, publication,
  tag or deployment was performed.
