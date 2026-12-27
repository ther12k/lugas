# #519 — repeatability session runner + sesi-1 (host-mismatch, tidak counting)

Baseline: main `b7934e81234b2bb4f51cabe3bd0cdf7e1881840c` (PR #528 merged).
Equivalence protocol plain routes-table exact-body sudah merged (#525,
`scripts/benchmark-plain.ts`). Baseline-v4 =
`benchmarks/baselines/m5-accepted.json`: Oracle linux/arm64 Neoverse-N1
2 vCPU, Bun 1.4.0; target plain-static 27,000 / plain-json 18,000 /
validated-post 10,000 rps (zero-alert = target; blocking di bawah
releaseBlockMinRps).

## Outcome

- `scripts/bench-repeatability.ts`: satu sesi = plain static/json/async/params
  + validated POST, raw Bun vs Lugas interleaved dengan urutan bergantian
  (order flip tiap run+scenario, tercatat di `runOrder`), 5 runs x 2 s,
  concurrency 8. Setiap response wajib exact status+body; pelanggaran
  pertama abort sesi, tidak ada arsip.
- Env tercatat: bun, commit, cpuModel, platform, arch, vcpus, load
  before/after, RSS before/after. Per sample: rps, p50/p95/p99 µs, total,
  errors, RSS, CPU user/system µs (client+server satu proses).
- Summary median rps + median p50/p95/p99 + overhead % per scenario.
  Verdict vs baseline thresholds dengan `hostMatch` boolean fail-closed
  (platform/arch/cpuModel/bunVersion/vcpus harus persis baseline; blank
  tidak pernah match). `countsTowardRepeatability` hanya true bila
  hostMatch + config canonical (5x2000ms c8) + 0 blocking + 0 alert +
  0 errors.
- Arsip `benchmarks/results/repeatability/session-YYYYMMDD-<index>.json`,
  menolak overwrite. Override env `BENCH_DURATION_MS`/`BENCH_RUNS`/
  `BENCH_CONCURRENCY`/`BENCH_SESSION_INDEX`/`LUGAS_BENCH_NO_ARCHIVE=1`
  untuk smoke test; config non-canonical dilabeli tidak counting.
- `validateSession()`: schema + summary/verdict harus recompute persis dari
  samples/env. `aggregateSessions()`: >=3 sesi counting di hari UTC
  berbeda; invalid/host-mismatch/duplicate-day excluded dengan alasan.
- Sesi-1 nyata dijalankan dan diarsipkan (lihat bawah). Arsip di-commit
  dengan `git add -f` (path `benchmarks/**/results/` di-gitignore) supaya
  sesi lintas hari bisa diaudit/diaagregasi dari repo.

## Sesi-1 — 2026-12-27 (host mismatch, BUKAN kualifikasi baseline-v4)

Host: linux/x64 AMD EPYC 9D25, 4 vCPU, Bun 1.4.4, commit `b7934e8`,
load before [3.14, 4.83, 3.96] / after [2.30, 3.92, 3.71] (VM shared,
noisy — varians antar-run besar, lihat arsip). `hostMatch=false`
(arch, cpuModel, bunVersion, vcpus beda), verdict:
`host-mismatch: not baseline-v4 qualification, does not count toward
#519 repeatability`. Tier di bawah hanya replay threshold untuk info;
3 alert di host ini bukan alert baseline-v4 dan sesi ini tidak menambah
hitungan >=3 sesi.

| scenario | raw median rps | lugas median rps | overhead % | lugas p50/p95/p99 µs | raw p50/p95/p99 µs | tier (info) |
|---|---:|---:|---:|---|---|---|
| plain-static | 18,643 | 20,739 | -11.2 | 154/545/1,726 | 177/585/1,968 | alert |
| plain-json | 10,141 | 16,531 | -63.0 | 243/787/3,068 | 291/1,172/4,864 | alert |
| plain-async | 18,564 | 12,282 | 33.8 | 261/939/3,082 | 171/486/1,433 | no-baseline-threshold |
| plain-params | 17,728 | 15,641 | 11.8 | 205/755/3,081 | 196/764/2,003 | no-baseline-threshold |
| validated-post | 13,104 | 9,510 | 27.4 | 368/1,200/4,617 | 276/923/3,242 | alert |

Errors 0 semua scenario/framework. Median RSS ~58-61 MB kedua sisi.
Angka overhead negatif (Lugas lebih cepat dari raw) di static/json adalah
noise host shared (raw plain-json run range 8,644-31,989 rps), bukan klaim
performa. Tidak ada klaim perf baru dari sesi ini.

Arsip: `benchmarks/results/repeatability/session-20261227-1.json`
(sessionId `session-20261227-1`, timestamp 2026-12-27T12:12:34Z).

## Files changed (owned)

- `scripts/bench-repeatability.ts` (baru)
- `tests/unit/bench-repeatability.test.ts` (baru, 13 test)
- `benchmarks/results/repeatability/session-20261227-1.json` (arsip sesi-1)
- `docs/reports/issues/519-repeatability-s1.md` (file ini)

Tidak mengubah src/, package.json, baseline, atau harness lama.

## Acceptance mapping (#519)

- [x] Runner satu sesi: plain 4 + validated POST, raw control setara
  (routes-table #525; validated pakai fixture existing raw manual-check vs
  Lugas guard+schema, exact body `{"ok":true,"name":"Ada"}` 201),
  interleaved alternating, p50/p95/p99 + RSS + CPU + errors per sample.
- [x] Validator schema + agregasi >=3 sesi lintas hari; host mismatch
  tidak counting (unit test).
- [x] Sesi-1 nyata terarsip dengan label host-mismatch jujur.
- [ ] >=3 sesi baseline-v4 (Oracle arm64 Neoverse-N1 Bun 1.4.0) lintas
  hari 0 blocking/0 alert — belum; butuh host baseline, sesi x64 ini
  tidak counting.
- [ ] CRUD persistence + streaming scenario — belum di sesi ini, tetap
  scope #519 berikutnya.

## Commands/results

- `bun install --frozen-lockfile` — ok.
- `BENCH_DURATION_MS=150 LUGAS_BENCH_NO_ARCHIVE=1 bun run scripts/bench-repeatability.ts`
  — smoke ok, hostMatch=false, arsip dilewati.
- `bun run scripts/bench-repeatability.ts` — sesi-1 canonical 5x2s c8,
  terarsip `session-20261227-1.json`, angka di tabel atas.
- `bun test tests/unit/bench-repeatability.test.ts tests/unit/benchmark-validity.test.ts tests/unit/perf-gate-integrity.test.ts`
  — 41 pass, 0 fail.
- `bun run build && bun run typecheck` — pass (typecheck butuh dist).
- Full verify/CI: exact-head CI di PR.

## Limitations / deferred

- Host sesi-1 shared/noisy; median tetap goyang, jangan kutip sebagai
  bukti performa. Sesi counting harus di Oracle baseline-v4, host tenang.
- Validated raw control adalah manual header/JSON/field check (fixture
  existing yang dipakai kalibrasi baseline), bukan schema/guard yang sama;
  overhead validated bukan perbandingan identik.
- plain-async/plain-params tidak punya threshold baseline-v4
  (`no-baseline-threshold`), hanya overhead info.
- Publish HOLD. Merge hanya setelah Dot+Gemini >=95 exact head + CI hijau
  (parent), PR ini tidak di-merge oleh sesi ini.
