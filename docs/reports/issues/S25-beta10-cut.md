---
type: Issue Evidence Report
title: S25 Beta.10 Candidate Cut (GO-1)
status: complete
tags:
- s25
- release
- evidence
---

# S25 beta.10 candidate cut (GO-1)

## Decision and identity

Owner GO-1 (2026-12-29) approved cutting `0.1.0-beta.10` from clean
`main` at `1d66515b5c74dcba5de2c3fda7dd7ed5da641862` (S24 soak-preflight
merge #548; GitHub `main` verified identical before the cut, only open PR
besides this slice was parked design-only #438). The candidate commit is
`1b124feb62504152d10b43a8ec0814e79330f3af` on `agent/beta10-cut`
(PR #549). This evidence commit is docs-only on top of the candidate
commit; all rehearsal/soak evidence below is bound to the candidate
commit, not to this evidence commit.

Changes in the candidate commit:

- `scripts/release/candidate-version.ts`: `CANDIDATE_VERSION`
  `0.1.0-beta.9` -> `0.1.0-beta.10`, with the GO-1 provenance note.
  Consumers (`package-beta.ts`, `build-beta-packet.ts`,
  `check-performance-budget.ts`, package/consumer tests) read the
  constant, so they move together; no other literal needed changing.
- `scripts/release/verify-candidate-artifact.ts`: comment only.
  `EXPECTED` deliberately still pins the **attested historical beta.9**
  packet (source `684344648b79e4656b507936343e288bb6486779`, tarball
  SHA-256 `57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c`).
  Bumping the candidate must not rewrite or re-attest preserved beta.9
  bytes; the beta.9 packet does not attest beta.10.
- `tests/release/rc-integrity.test.ts`: packet identity binding decoupled
  from candidate identity. Every packet copy (provenance, inventory,
  SBOM, rehearsal, evidence, SHA256SUMS, checklist, packet README,
  release packet) must still bind exactly to `EXPECTED` (beta.9), and
  the candidate must be a strictly later beta than the attested packet. Drift within
  the packet still fails closed; a future coherent re-cut that
  regenerates the packet for the candidate must update this fence in
  that same reviewed change.
- `docs/releases/beta/` is byte-unchanged (empty diff; 20-file manifest
  SHA-256 `16bc9e1626694d351e7d69fed32c705d173dc0f6b81c89979e9b540b679f0bae`
  before and after rehearsal, identical to the S18 manifest).

Selecting beta.10 is not qualification and not publication.
**Publish/tag/dist-tag remain HOLD**; GO-2 (preflight -> tag -> staging
publish) and GO-3 (dist-tag promotion) are separate owner decisions.
Perf repeatability #519 remains **0/3** and #451 remains **unsigned**;
neither is closed or waived by this cut. Adapter (#459/#460) and
observability (#461) remain design-only and unclaimed.

## Isolated rehearsal and clean consumer (candidate commit)

Host: laptop `kiranitrore` (Linux x86-64, kernel 6.8.0-163-generic),
Bun **1.4.0**, npm 10.8.2, clean detached checkout at the candidate
commit (laptop checkout was clean on `main` `1d66515` before sync).
Rehearsal ran to a fresh external directory
(`/tmp/lugas-beta10.myyeXiM0/out`) with offline npm/Bun caches; the
attested packet directory was never targeted and no overwrite flag was
used. No registry publication, tag, or dist-tag action occurred
(`publishedToRegistry: false`, publish dry-run validated offline).

Result: exit **0**, **34/34 checks passed**, 237 tarball entries,
`sha256sum -c SHA256SUMS` all OK.

| Output | Bytes | SHA-256 |
| --- | ---: | --- |
| `lugas-0.1.0-beta.10.tgz` | 247898 | `df2e14294bf4581ded0af12c188a619861c2ab9ec7fe919b27b096b568865114` |
| `inventory.json` | 8502 | `5ebfb367a8bda66ca4fd6d32fec07ba78928967c5b6a99a9657be1b15aedebc9` |
| `sbom.json` | 1211 | `c60cbec565f6627de96aa66a376ec89faa9491167d5d54f0a6690dd4fef47fe6` |
| `provenance.json` | 771 | `bca83842f0feba5f47a61701af11913a701c78f785b3e0efa01f9a1987fff6cd` |
| `package-rehearsal.json` | 392 | `63eaa0f155b03c78689f967fe6d6e6b3c0a60c2b2e081603464e143cafa99ee9` |
| `SHA256SUMS` | 329 | `94c971ebe89c120885080dcd78f67b459e9fe3cfe8ce8cd55979ae6dd43e1a96` |

Provenance records `packageVersion: 0.1.0-beta.10`,
`sourceCommit: 1b124feb62504152d10b43a8ec0814e79330f3af`,
`gitTreeHash: 2896c11a9c306472592685ee8953a715bae4d0ff`,
`bunVersion: 1.4.0`, generated `2026-12-29T15:48:14.814Z`.
These are **unattested rehearsal bytes**: not a release packet, not
retained in the repo, and not a substitute for the GO-2 packet.

Clean consumer: fresh external project, offline install of the exact
rehearsal tarball, exit 0:

```json
{"packageVersion":"0.1.0-beta.10","frameworkVersion":"0.1.0-beta.10","manifest":"lugas-manifest-v1","clientGet":"function","bun":"1.4.0"}
```

No registry-pin upgrade/rollback was run in this slice (GO-2/GO-3
steps); S21 local-fixture evidence remains bound to its own bytes.

## Soak Smoke60 + Baseline600 (candidate commit)

Same laptop host and Bun 1.4.0, clean detached candidate commit,
concurrency 8, `--max-error-rate 0`, tier p99 budgets (Smoke 100 ms,
Baseline 50 ms), unchanged `scripts/soak-baseline.ts`. Load average
(1 min) was 1.18 at start (22:36:41 WIB), 2.67 after Smoke, and 5.20
at Baseline end (22:47:42 WIB): competing lanes resumed during the run,
so the host was **not quiet for the full Baseline window**.

| Run | Exit | Requests | Errors | p99 / budget (ms) | Max (ms) | RSS end / peak growth (MiB) | Shutdown (ms) |
| --- | ---: | ---: | ---: | --- | ---: | --- | ---: |
| Smoke60 | 0, PASS | 1,576,798 | 0 | 0.75 / 100 | 11.93 | +34.11 / +36.77 | 1.61 |
| Baseline600 | 0, PASS | 15,987,667 | 0 | 1 / 50 | 30.60 | +30.09 / +33.68 | 1.30 |

Both runs exercised all five paths, reported
`thresholds.passed=true`, zero network errors and zero unexpected
statuses, RSS within the +128/+192 MiB bounds, and clean cooperative
shutdown. **Measurement PASS for both; Baseline tier NOT qualified**
(quiet entry criteria not sustained), and Smoke is recorded as a
measurement on the candidate SHA. **RC3600 was not run** in this slice:
no truly quiet 1 h window was available (load rising through Baseline);
the S24 exact-main RC remains measurement PASS, not qualified.
Tier qualification (quiet Baseline + RC on the selected SHA) is still
outstanding before any GO-2 claim that depends on it.

Unmodified stdout JSON:

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T15:36:41.943Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":60,"concurrency":8,"p99BudgetMs":100,"maxErrorRate":0},"durationMs":60000.285821000005,"uptimeSeconds":60.064092397,"requests":{"attempted":1576798,"expected":1576798,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":1419118,"404":157680},"attemptsByPath":{"/health":315360,"/ready":315359,"/json":630719,"/missing":157680,"/echo":157680}},"throughputRps":26279.841477823815,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":1576798,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.5,"p95Ms":0.75,"p99Ms":0.75,"maxMs":11.925718000000415},"rss":{"startBytes":35782656,"endBytes":71553024,"peakBytes":74338304,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":1.613137000000279,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T15:37:42.014Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":600,"concurrency":8,"p99BudgetMs":50,"maxErrorRate":0},"durationMs":600000.237359,"uptimeSeconds":600.053593181,"requests":{"attempted":15987667,"expected":15987667,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":14388900,"404":1598767},"attemptsByPath":{"/health":3197534,"/ready":3197533,"/json":6395067,"/missing":1598767,"/echo":1598766}},"throughputRps":26646.10112551347,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":15987667,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.25,"p95Ms":0.75,"p99Ms":1,"maxMs":30.604248000017833},"rss":{"startBytes":39059456,"endBytes":70606848,"peakBytes":74371072,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":1.3016920000081882,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

## Verification

| Command | Result |
| --- | --- |
| `bun test tests/release/rc-integrity.test.ts tests/release/candidate-artifact.test.ts` (VM, Bun 1.4.4) | 11 pass, 0 fail, 625 expect() calls |
| PR #549 CI at candidate commit | 11/11 pass (verify, aot-smoke, http2-bun15, packaging-bun15-optional, typecheck-bun15-optional, compatibility 6/6) |
| `git diff --check` | exit 0 |
| `git diff main -- docs/releases/beta` | empty (attested beta.9 packet preserved) |

Final-head CI plus Astra + Dot gate95 review are required before merge;
verdicts are recorded in the PR #549 discussion and mailbox threads,
not in this document.
Merge under standing owner rule (gate95 Astra+Dot + CI exact head =
auto-merge + Pages) does not authorize publish/tag/dist-tag.

## Outstanding before GO-2

Quiet Baseline+RC tier qualification on the selected SHA; strict
candidate-bound release performance on the Oracle baseline host;
compatibility matrix bound to the candidate (CI matrix at the candidate
commit is recorded above); registry-pin upgrade/rollback; release
notes bound to the final packet; candidate-specific P0/P1 triage
(#523/#524 signoff state) and fresh security/correctness review;
#519 perf repeatability 0/3; #451 unsigned. None of these is claimed
done by this slice.
