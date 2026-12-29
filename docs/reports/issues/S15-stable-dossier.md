---
type: Issue Evidence Report
title: S15 Stable Dossier and Smoke Evidence
status: complete
tags:
- s15
- release
- soak
---

# S15 stable dossier and Smoke evidence

## Baseline and outcome

- Repository: `ther12k/lugas`, checkout `~/Workspace/lugas-codex/repo`.
  `HEAD`, `main` and `origin/main` each resolved to
  `c5cb78698eb3edd14ccb2abe23fc0ec37f5f9ebd` (S14, PR #538), with
  clean initial status `## main...origin/main`. Branch
  `agent/s15-stable-dossier` was created there; status before and after
  Smoke was only `## agent/s15-stable-dossier`. No document was edited
  before Smoke or during it.
- S15 delivered the [stable dossier](../../stable-dossier.md), including
  #451 dispositions and a draft release plan. **Stable HOLD, #451 open,
  owner sign-off unsigned.** Recommendation: prefer a fresh, qualified
  candidate from an owner-approved `main` SHA over reusing the older
  beta.9 packet for stable. No stable candidate was selected.
- One laptop **Smoke PASS**; no rerun. This is not the 10 min Baseline or
  the 1 h release-candidate tier. #519 is still **0/3** counting sessions.
- The docs-gate follow-up started from clean `f504f3a` on the same branch.
  The dispatcher classified the dossier as a governance record, not an
  agent-facing guide. Scoped docs verification now passes.

## Files and acceptance

| File | Ownership | Acceptance |
| --- | --- | --- |
| [`docs/stable-dossier.md`](../../stable-dossier.md) | Owned | Candidate identities and options, all four #451 criteria, recommendations and evidence to close, ordered owner-gated plan, rollback and risks. |
| [`docs/operational-baseline.md`](../../operational-baseline.md#open-gaps) | Adjacent | Updates only the tier status and evidence link; thresholds, #519 and design holds are unchanged. |
| `docs/reports/issues/S15-stable-dossier.md` | Owned | Exact Smoke command and stdout, independent tier checks, scoped verification and handoff. |
| [`scripts/generate-llms.ts`](../../../scripts/generate-llms.ts) | Adjacent | Classifies `stable-dossier.md` in the existing `NON_GUIDE_PAGES` set. |
| [`llms.txt`](../../../llms.txt) | Adjacent, generated | Regeneration removes only the dossier entry added in `f504f3a`; the output is identical to the S15 baseline. |

There are no source, test, workflow, dependency, protected-file or
release-artifact edits and no pending exports.

## Soak Smoke

The run used the existing Bun 1.4.0 (`34cbb9a40`) selected with
`PATH="$HOME/.bun/bin:$PATH"`. Host: laptop `kiranitrore`, Ubuntu 22.04.5
LTS, Linux `6.8.0-149-generic`, `x86_64`, Intel Core i5-13420H
(8 physical cores, 12 logical CPUs), 15,696 MiB visible RAM.
`hostname`, `/etc/os-release`, `uname -srmo`, `lscpu`, and `free -h` /
`free -m` supplied the inventory.

| Sample (`date --iso-8601=seconds`) | `/proc/loadavg` (unmodified) |
| --- | --- |
| Before, `2026-12-29T14:01:19+07:00` | `4.56 6.84 6.93 4/3607 1133219` |
| After, `2026-12-29T14:02:19+07:00` | `6.23 6.86 6.93 24/3709 1134739` |

The laptop was **not quiet**: five-minute load was around 6.8, and
one-minute load rose from 4.56 to 6.23. Only lightweight read-only evidence
checks ran for S15 during the window; there was no concurrent S15 build,
test or benchmark. The Smoke entry criteria require a local intended
revision and supported Bun, not a quiet host. The load is disclosed and
the run is not usable as quiet-host evidence.

```sh
bun run scripts/soak-baseline.ts --duration-seconds 60 --concurrency 8 --max-error-rate 0 --p99-budget-ms 100
```

Exit **0**. Stderr: `Soak PASS: 909994 attempts, 0 errors, 15166.3 rps, p99 2.000 ms, drain 5.1 ms`.
Full unmodified stdout JSON:

```json
{"schemaVersion":1,"kind":"lugas-soak-baseline","startedAt":"2026-12-29T07:01:19.679Z","runtime":{"bunVersion":"1.4.0","platform":"linux","arch":"x64"},"config":{"durationSeconds":60,"concurrency":8,"p99BudgetMs":100,"maxErrorRate":0},"durationMs":60001.200906000005,"uptimeSeconds":60.093195241000004,"requests":{"attempted":909994,"expected":909994,"errors":0,"errorRate":0,"networkErrors":0,"unexpectedStatuses":0,"statuses":{"200":818995,"404":90999},"attemptsByPath":{"/health":181999,"/ready":181999,"/json":363998,"/missing":90999,"/echo":90999}},"throughputRps":15166.263112393844,"latency":{"method":"nearest-rank-histogram-upper-bound","samples":909994,"bucketWidthMs":0.25,"overflowAtMs":1000,"overflowSamples":0,"p50Ms":0.5,"p95Ms":1.25,"p99Ms":2,"maxMs":16.195164000004297},"rss":{"startBytes":42598400,"endBytes":70352896,"peakBytes":73068544,"intervalMs":1000},"shutdown":{"deadlineMs":10000,"durationMs":5.055468999998993,"outcome":{"connectionsClosed":true,"trackedWorkCompleted":true,"disposalCompleted":true,"cooperated":true,"deadlineExpired":false,"disposalFailures":[]}},"thresholds":{"passed":true,"failures":[]}}
```

| [Smoke criterion](../../operational-baseline.md#soak-plan) | Observed and checked |
| --- | --- |
| Clean intended checkout, supported Bun, 60 s at concurrency 8 | `c5cb786`, Bun 1.4.0; configured 60 s/c8 and measured 60,001.200906 ms. |
| Error rate 0 | 909,994 of 909,994 expected responses; zero network errors and zero unexpected statuses. The 90,999 `404` responses match `/missing` attempts and are expected. |
| All five paths exercised | `/health` 181,999; `/ready` 181,999; `/json` 363,998; `/missing` 90,999; `/echo` 90,999. Counts sum to 909,994 and match the configured mix to the final partial cycle. |
| p99 <= 100 ms | 2.000 ms across 909,994 samples. |
| End RSS <= start +128 MiB; peak <= start +192 MiB | Start 42,598,400 B; end 70,352,896 B, delta +27,754,496 B (+26.469 MiB); peak 73,068,544 B, delta +30,470,144 B (+29.059 MiB), using 1,048,576 B per MiB. |
| Clean drain <= 10 s | 5.055469 ms; connections closed, tracked work and disposal completed, cooperation true, no deadline expiry or disposal failures. |

**Verdict: PASS, laptop Smoke only.** All Smoke row bounds and the
five-path check passed without altering any threshold. Neither this nor
the previous 5 s/c2 S14 check qualifies a performance session. The earlier
workspace-write attempt reported a read-only `.git` and `EPERM` at listen
per dispatcher; its draft was not used and it never produced a tier result.

## Verification

No build or dependency installation was performed. Disk at baseline
(`df -h .`): 10G available, 97% used. Scoped Bun commands use the same
explicit Bun 1.4.0 path as the Smoke run.

| Command | Result |
| --- | --- |
| `bun run scripts/generate-llms.ts` | Exit 0: `generated .../repo/llms.txt`; only `- docs/stable-dossier.md` removed relative to `f504f3a`. |
| `bun test tests/docs` | Exit 0: 34 pass, 0 fail, 97 expect() calls, across 4 files. `is under 5KB for bounded context consumption` passed. |
| `bun run verify:docs` | Exit 0: `verify:docs passed: 0 error(s), 0 warning(s)`. |
| `bun run scripts/generate-llms.ts --check` | Exit 0: `llms.txt is up to date`. |
| `git diff --check` / `git diff --cached --check` | Exit 0, no output. |
| `git diff c5cb786 --exit-code -- llms.txt` | Exit 0, no output; the restored inventory matches the S15 baseline. |
| `git status --short --branch` / `git diff --stat` / `git diff --cached --stat` | Only the generator, its output and this report changed in the follow-up. |
| `bun run typecheck` | Not attempted: `node_modules` and `node_modules/.bin/tsc` are absent; `tsc` is not on the selected `PATH`. No `@types/bun` or `dist` either. CI remains the full gate. |

**Docs gate resolution.** At `c5cb786`, `llms.txt` was 4,984 characters.
The dossier entry in `f504f3a` added 25 including its newline, for 5,009.
The initial `bun test tests/docs` exited 1 (33 pass, 1 fail, 97 expect()
calls across 4 files) because the inventory length test requires
`< 5000`. The approved follow-up puts the governance dossier in
`NON_GUIDE_PAGES`, alongside records such as `open-decisions.md` and
`security-test-matrix.md`. Regeneration restores 4,984 characters.
Lengths use `.length`, measured via `git show <sha>:llms.txt` piped to
`Bun.stdin.text()` for the commits and `Bun.file("llms.txt").text()` for
the regenerated file. No test or threshold was changed.

Candidate and citation checks:

- `git rev-parse HEAD main origin/main` and `git log --first-parent -25 --format='%h %s'`
  established the baseline and the five named merges; `git log --format='%h %s' 0d273d9^1..0d273d9`
  and `git log --format='%h %s' 35e44bc^1..35e44bc` confirmed slice scope.
- `git show -s --format='%H %s' 684344648b79e4656b507936343e288bb6486779 1e96d14 v0.1.0-beta.8^{} 0d273d9 35e44bc e246bf4 04ab969 c5cb786`
  verified the cited commits, including `v0.1.0-beta.8` peeling to
  `1e96d14`. `git merge-base --is-ancestor 684344648b79e4656b507936343e288bb6486779 c5cb786`
  exited 0; `git diff --stat 684344648b79e4656b507936343e288bb6486779 c5cb786 -- src/`
  showed 15 changed source files. `sha256sum docs/releases/beta/lugas-0.1.0-beta.9.tgz`
  matched the packet's `57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c`.
  Published versions were cross-checked against the roadmap and
  [version alignment](../../version-alignment.md); no live npm claim is made.
- `gh issue view 451 --repo ther12k/lugas --json number,title,state,body,url`
  confirmed OPEN and the four acceptance criteria.
  `gh issue list --repo ther12k/lugas --state all --search 'repo:ther12k/lugas is:issue sort:created-desc' --limit 110 --json number,state,title`
  (filtered to #442 through #463 and #519) returned CLOSED for #442 through
  #450 and OPEN for #451 through #463 and #519. The block and design-only
  limits were cross-checked against the roadmap and decision records.
- `gh api 'repos/ther12k/lugas/actions/runs?head_sha=c5cb78698eb3edd14ccb2abe23fc0ec37f5f9ebd'`
  returned Docs site, CI and Compatibility success (`52467336567`,
  `52467336508`, `52467336643`) for that SHA. This read-only check replaced
  `gh run list --repo ther12k/lugas --commit c5cb78698eb3edd14ccb2abe23fc0ec37f5f9ebd --json workflowName,headSha,conclusion,url`,
  rejected by the installed CLI (`unknown flag: --commit`).
  `gh pr list --repo ther12k/lugas --state open --json number,title`
  returned only parked PR #438, untouched.

## Assumptions, limits and handoff

- The fixed synthetic workload used an ephemeral IPv4 loopback listener,
  no external service and no credentials. The evidence records no request
  bodies or headers. It is not a security audit or evidence for proxies,
  TLS, response-body correctness, sustained streams or production traffic.
  RSS is sampled in the shared client/server process; a brief peak could
  be missed. Workers settle before drain; the outcome does not demonstrate
  shutdown with traffic still in flight.
- Deferred: owner candidate selection, exact-artifact consumer and
  security/correctness review, full CI, candidate qualification,
  Baseline and RC soak, #519 repeatability and any owner exception.
  #459/#460/#461 remain design-only; #452 through #463 remain blocked
  until stabilization closure and explicit owner dispatch.
- No dependency or shared-file merge prerequisite. Merging the `docs/**`
  delta to `main` triggers the [Docs site workflow](../../../.github/workflows/docs-site.yml)
  and Pages deployment, which needs a separate owner GO. Publish, tag,
  dist-tag and release remain HOLD. No push, PR, merge or deploy in S15.
- Working-tree scope: the follow-up changes only the generator, its output
  and this report. `llms.txt` has no net change against the S15 baseline.
  No unrelated changes or temporary soak artifacts are included.
