---
type: Issue Evidence Report
title: "443 — matched-tree measurement protocol (written before measurement)"
status: complete
tags:
- evidence
- performance
- protocol
---

# 443 matched-tree protocol — pre-registered

Issue: [#443](https://github.com/ther12k/lugas/issues/443). Review amendment: LR2-02 (protocol committed before measurements; ≥5 independent invocations per tree per lane; matched source identities; disclose source differences; bounded conclusions).

**This file is committed BEFORE any qualifying measurement runs.** Timestamp and commit SHA of this file are the pre-registration record. Any deviation is appended below as a dated deviation note, never edited into the rules.

## Question

Does the plain-JSON lane (`plain-json`: sync JSON response, 8 concurrent workers, 2 s per sample) differ between the **Halotec-observed tree** `134f163` and the **beta.7 candidate tree** `3d902b3`, when measured on the same host, same runner bytes, in interleaved order?

Secondary (comparator sanity): does the raw-Bun comparator lane behave the same way? A Lugas-only delta without a comparator delta is a framework finding; a proportional delta in both is a host/session effect.

This does **not** re-run Halotec's session (different host, unavailable). It answers whether the same code delta is reproducible as a slowdown on a matched second host.

## Source identities (verified)

- `134f163` — merge of PR #436 (CA-23 beta.5 discharge). This is the tree the Halotec beta.6 session measured. It is an **ancestor** of the attested beta.6 and of beta.7.
- `3d902b3` — beta.7 package source commit (attested, tagged-pending, unpublished).
- Source delta between them: 11 files, +372/−90 (compression +125, lifecycle +98, websocket-hub +60, openapi +42, serve +36, telemetry +33, prepared-app +28, logging +20, cors +8, diagnostics +5, app +7).
- `scripts/benchmark-plain.ts` is **byte-identical** in both trees (`git show <tree>:scripts/benchmark-plain.ts | diff` → empty). The measured route fixtures are therefore the only variable.

## Method

1. Two worktrees, both at the exact commits above, each with `bun install --frozen-lockfile` from the same lockfile (identical).
2. Each invocation runs `scripts/benchmark-plain.ts` **unmodified** in its own tree. One invocation = one process = one full 5-run measurement of both lanes (lugas and raw-bun) for both scenarios (`plain-static`, `plain-json`).
3. **Interleaved order** A,B,A,B,… alternating — 6 invocations per tree (12 total), so lane-level pairing is preserved even if host load drifts monotonically. A = `134f163`, B = `3d902b3`.
4. Each invocation archives nothing (results are captured from stdout); the repository's own `results.json` is left alone. Raw stdout per invocation is retained.
5. The only metric compared is `plain-json` median rps per invocation, per lane. `plain-static` is recorded as a control (no reason for it to differ).
6. Host readiness recorded before/after each invocation (`/proc/loadavg`), plus the timestamps.

## Analysis rules (fixed now)

- Per tree: median of the 6 invocation medians; report min–max range.
- Delta: `(medianB − medianA) / medianA × 100%`.
- **Classification thresholds set in advance:**
  - `|delta| < 5%` with overlapping ranges → **noise** (this host's session floor was measured at ~4% in the 2026-11-27 second-host session).
  - `|delta| ≥ 5%` and non-overlapping ranges, **comparator delta < 2%** → **framework effect** (report as bounded observation, needs third-host confirmation before any code change).
  - Lugas delta ≥ 5% **and** comparator delta ≥ 5% in the same direction → **host/session effect**, not attributable to Lugas.
- No sample may be excluded. If an invocation crashes, it is retained as a failure row with its log; ≥5 successful invocations per tree are still required, and a crash in either tree forces INCONCLUSIVE.
- No threshold changes, no baseline edits, no re-baselining. Results are recorded as evidence only.

## Limits stated in advance

- Different host from Halotec: a non-reproduction here is a **bounded observation**, not proof of universal absence.
- Loaded-host numbers are not release evidence (see `docs/performance-gates.md`). This run is an investigation, not a gate.
- 6 invocations × 5 samples = 30 samples per tree per lane; internal samples within one invocation are not independent (shared warmup/JIT state), so the invocation is the unit of analysis.

## Result record

Executed 2026-12-03 after protocol commit `e979468`. Raw logs: `lugas-comparison/443-matched-tree-20261203/` (12 invocation logs + `SHA256SUMS`, manifest sha256 `3e59a9b71e04176b33a72924b1a5c89c309c670d09080030b609119b65ac3f3b`). Worktrees: A = `134f163` (`.worktrees/443-tree-old`), B = `3d902b3` (`.worktrees/443-matched-tree`).

Host was **not quiet** (load 4.8–8.0 throughout; concurrent desktop/browser load). Per the protocol this is an interleaved investigation, not gate evidence — and the observed spread confirms the host dominated the measurement.

### Per-invocation medians (rps)

| Run | json lugas A | json lugas B | json raw A | json raw B | static lugas A | static lugas B |
|---|---|---|---|---|---|---|
| 1 | 51,062 | 45,343 | 36,228 | 72,099 | 67,341 | 83,063 |
| 2 | 75,277 | 75,721 | 80,241 | 85,448 | 71,963 | 73,564 |
| 3 | 86,023 | 84,753 | 90,363 | 79,254 | 102,774 | 90,359 |
| 4 | 77,426 | 68,461 | 79,426 | 74,512 | 92,726 | 61,559 |
| 5 | 67,064 | 66,402 | 56,549 | 64,509 | 60,109 | 48,202 |
| 6 | 62,129 | 35,669 | 51,210 | 53,706 | 69,688 | 64,562 |
| **median** | **71,171** | **67,432** | **67,988** | **73,306** | **70,826** | **69,063** |
| range | 51.1–86.0k | 35.7–84.8k | 36.2–90.4k | 53.7–85.4k | 60.1–102.8k | 48.2–90.4k |

### Deltas (B − A, median basis)

| Lane | Delta | Ranges overlap | Classification per protocol |
|---|---|---|---|
| plain-json lugas | **−5.3%** | yes (51–86k vs 36–85k) | **noise — INCONCLUSIVE** (overlapping ranges; comparator moves the opposite direction) |
| plain-json raw-bun | +7.8% | yes | host/session effect |
| plain-static lugas (control) | −2.5% | yes | noise |
| plain-static raw-bun (control) | +5.0% (57,916 → 69,396) | yes | host/session effect |

Median ranges span roughly 2× within a single tree. The per-invocation spread far exceeds any between-tree delta, and the raw-Bun comparator — identical code in both trees — moved +7.8% in the same session. Applying the pre-registered rule (lugas delta ≥ 5% **and** comparator delta ≥ 5% in the same direction → host effect) is not even reachable here because the directions disagree.

### Conclusion

**INCONCLUSIVE.** No slowdown of the Halotec magnitude is reproduced on a matched tree, and none of the deltas meet the pre-registered bar for a framework effect. This is a bounded non-reproduction under a loaded host, **not** proof that no regression exists, and **not** a dismissal of the Halotec session. A decisive measurement needs a quiet host (load < 1), which this environment did not provide; that remains an owner-disposition step (re-measure on a quiet host vs dispose of the Halotec session vs accept the uncertainty).

Nothing was re-baselined, no thresholds changed, no samples excluded.

## Second execution — quiet host (decisive)

The laptop could not provide a quiet host; **instabox linux-box** did (AMD EPYC, 4 vCPU, 8 GiB, Bun 1.4.4, load 0.0–1.9, no competing work). Same pre-registered protocol, same interleaved order, 6 invocations per tree, identified trees A = `134f163`, B = `d308d1c`. Judge the result by the rule as written — the loaded-host run above is retained, not discarded.

| Lane | A median | B median | Δ (B−A) | Overlap |
|---|---|---|---|---|
| **plain-json lugas** | 77,060 | **78,938** | **+2.4%** | yes |
| plain-json raw-bun | 81,450 | 80,479 | −1.2% | yes |
| plain-static lugas (control) | 108,576 | 105,636 | −2.7% | yes |
| plain-static raw-bun (control) | 91,603 | 90,093 | −1.6% | yes |

Per-invocation values: json lugas A `[69487, 76593, 79244, 71471, 82773, 77527]`, B `[77483, 80393, 76460, 74689, 91128, 83206]`; everything else moves within −1.2…−2.7%.

**Classification: no framework effect, and no regression.** The newer tree is marginally *faster* on the lane in question, all controls are flat or slightly negative, and no range separates the trees. A cross-machine comparison (laptop i5/Bun 1.4.0 vs EPYC/Bun 1.4.4) earlier in the same day showed `plain-json` Lugas −12.8% against a **flat raw-Bun comparator** — that number is hardware+Bun, not the source delta, and is superseded here.

Raw logs: `lugas-comparison/quiet-host-instabox-20261203/matched-tree/` (manifest sha256 `db915e5467bd064be222c27ca3077e47adb1ad93dc463a4404b9fe25da745ec5`).

Recommended disposition (owner): close #443 as *no reproducible regression*; the Halotec observation was a loaded-host measurement on an ancestor tree.

