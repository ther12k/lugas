# 451 — beta.9 re-qualification attempt, 2026-12-18 round

**Candidate status declaration:** `draft; not qualified; not attested; not published; no dist-tag applied`

Verdict of this round: **INCONCLUSIVE / NOT QUALIFIED**. No publish, tag,
dist-tag move, or upstream merge was performed or is authorized by this
document. Checker PASS is not qualification PASS.

## Identity rebound

- Fork: `zulcoding/lugas`, main
  `9a9ece9d3d9a5ab9ce851760a382b72f66967f7b` (merge PR #12).
- Candidate: `lugas@0.1.0-beta.9` draft packet in `docs/releases/beta/`.
- Packet provenance (`docs/releases/beta/provenance.json`) still binds the
  tarball to package source `79feaea0970d027f325de45e309ca2fdbca80c3a`,
  generated 2026-12-14, `publishedToRegistry: false`.
- Drift since package source: 25 commits ahead to current main, including
  `src/` changes (SEC-001 body budget, SEC-002 cookie/session, SEC-003
  CSRF/WebSocket origin guards, reference app). Therefore the packaged
  beta.9 tarball does **not** represent current main, and the S6.3
  qualification evidence (2026-12-15) does not transfer to `9a9ece9`.
  Re-qualification requires a repackaged candidate bound to a current
  source commit, not a re-read of the old packet.

## Exact-head CI evidence (GitHub Actions, head `9a9ece9`)

| Workflow | Run | Conclusion |
|---|---|---|
| CI (`verify`: build, typecheck, test, consumers, evidence checker, docs, diff, agent-docs) | https://github.com/zulcoding/lugas/actions/runs/49520222707 | success |
| Compatibility (ubuntu x64, ubuntu arm, windows; Bun 1.4.x/1.4.0) | https://github.com/zulcoding/lugas/actions/runs/49520222689 | success |
| Docs site | https://github.com/zulcoding/lugas/actions/runs/49520222701 | failure — `build` job success, `deploy` (actions/deploy-pages) failure only |

The CI `verify` job includes `verify:consumers` (consumer smoke suites)
and `scripts/release/check-evidence-consistency.ts`, so consumer smoke
and the evidence checker are green at the exact head on the CI host.
That proves source-tree consistency at `9a9ece9`; it does not qualify
the stale beta.9 tarball and does not replace the release perf gate.

## Host conditions (this round)

- Muse VM: 4 vCPU, cpuModel `AMD EPYC 9D25 126-Core Processor`,
  MemAvailable 530–637 MiB, load average ~2.2–3.0, swap in use
  (sampled 2026-12-18T07:20–07:22Z). Baseline cpuModel is exactly
  `AMD EPYC`, so this host yields structural cpuModel alerts by
  construction; a zero-alert executed perf record is impossible here.
  No heavy benchmark was run on this VM in this round.
- rizevarza (second host): qualification request sent via mailbox
  2026-12-18 (message `0001379e`), gated on RAM available > 2 GiB and,
  for the perf gate, cpuModel exactly matching the baseline. Prior
  rizevarza attempt was inconclusive (RAM available ~373 MiB). Result
  pending at document time; any reply must be recorded as its own
  host-bound record, never merged across hosts.

## Gate state

| Gate | State |
|---|---|
| Exact-head CI verify + Compatibility | PASS at `9a9ece9` |
| Consumer smoke + evidence checker (inside CI verify) | PASS at `9a9ece9` |
| Docs site deploy | FAIL (Pages deploy step only; build PASS) |
| Perf gate `--release` 0 blocking / 0 alert | NOT RUN this round — no baseline-compatible quiet host; prior S6.3 record 4 blocking / 3 alerts on mismatched host |
| Tarball bound to current source | FAIL — packet bound to `79feaea`, main is `9a9ece9` with `src/` drift |
| Publish / tag / dist-tag / upstream | HOLD — not performed |

## What qualification still needs

1. Repackage a candidate from a current source commit (new packet
   provenance, digests, evidence bound to that commit).
2. Quiet, baseline-compatible host (cpuModel exactly `AMD EPYC`,
   Bun 1.4.0) running benchmark plain/validated + perf gate
   `--release` to 0 blocking / 0 alert, or an owner rebaseline
   decision recorded as such.
3. Consumer smoke against the newly packaged tarball, evidence
   checker green, strict packet builder green.
4. Independent review (Sol Max CCS + Dot strict gate >= 90) on the
   exact head carrying that evidence, then owner publish decision.

Until then beta.9 remains draft, not qualified, not attested, not
published, with no dist-tag applied.
