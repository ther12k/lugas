# beta.9 repackage + baseline-v4 Oracle qualification — 2026-12-25

Candidate: `lugas@0.1.0-beta.9`, selected in
`scripts/release/candidate-version.ts` on top of main
`0667e79c7e560ef667d7f1c26363c60c0c23bcc0` (#498–#502 merged).
Package source / attestation commit:
`684344648b79e4656b507936343e288bb6486779` (candidate-selection commit;
`src/` identical to main `0667e79`).

Publish / tag / dist-tag / deploy: **HOLD** — not performed, separate owner
decision after Dot+Gemini gate95 on the packet head.

## Host and procedure

Baseline v4 host class, verified before measuring: Oracle guest, linux/arm64,
2 vCPU, cpuModel `Neoverse-N1`, 10,898 MiB RAM, Bun **1.4.0** explicitly
selected. Prescreen attempt 1 (14:38 UTC): load1 0.10, available RAM
6,038 MiB, vmstat idle 92–96%, steal 0%. Fresh clone, clean tree at
`6843446`, `bun install --frozen-lockfile`, then the builder-mandated order:
benchmarks (plain, validated, client-types) →
`release:package:rehearse` → `LUGAS_PERF_RELEASE=1 bun run verify` →
strict packet builder `--package-source-sha 6843446…`.

## Attempt 1 — 2 alerts (recorded, not discarded)

| Scenario | Median RPS | v4 zero-alert target | Result |
|---|---:|---:|---|
| plain-static | 24,392 | 27,000 | alert |
| plain-json | 18,597 | 18,000 | pass |
| validated-post | 9,533 | 10,000 | alert |

Typecheck 3,837 ms (budget 6,250), client bundle 21,313 B (cap 25,000),
0 blocking failures, **2 alerts**. Rehearsal 34/34, consumers 15/15,
full test suite 1,340 tests. The release gate also refused to overwrite the
attested beta.8 `release-evidence.json` without
`LUGAS_PERF_REPLACE_ATTESTED=1` — correct fail-closed behaviour; the flag
was set deliberately for attempt 2's verify because minting a new attested
set is exactly this task.

Raw-Bun controls were also low this attempt (static 23,316), i.e. the guest
was slower than on baseline day for both frameworks; no target was lowered.

## Attempt 2 — confirmation rerun after 60 s settle

Prescreen (14:42 UTC): load1 0.53, available RAM 6,079 MiB, idle 93–98%.

| Scenario | Median RPS | v4 zero-alert target | Margin |
|---|---:|---:|---:|
| plain-static | 27,715 | 27,000 | +2.6% |
| plain-json | 19,318 | 18,000 | +7.3% |
| validated-post | 10,102 | 10,000 | +1.0% |

Typecheck 3,911 ms, client bundle 21,313 B (gzip 5,614 B), cpuModel
`Neoverse-N1` recorded in all archives, commit-bound to `6843446`.
Margins on static/validated are thin and cross-day host variance is real
(attempt 1 missed both) — recorded here so the packet is not read as a
comfortable pass.

## Packet

Strict builder result, exact tarball hash, rehearsal/evidence identities:
see `docs/releases/beta/CHECKLIST.md`, `RELEASE_PACKET.md`,
`release-evidence.json`, `package-rehearsal.json`, `SHA256SUMS` in this PR.
Qualification claim is exactly: fresh throughput archives + clean tarball
rehearsal/consumer matrix + release verify + strict packet builder with
0 blocking failures / 0 alerts / no deferral on attempt 2, with attempt 1's
2 alerts disclosed above. Anything beyond that (registry state, dist-tags,
consumer install from npm) is post-approval publication procedure, not
claimed here.
