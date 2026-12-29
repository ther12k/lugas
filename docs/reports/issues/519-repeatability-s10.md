# #519 S10 — CRUD persistence + streaming scenarios (protocol v3)

Baseline: main `0d273d9a1eb533b397067214cea0e643d4ec3904` (PR #534 S9 RC
integrity merged). Deferred dari PR #529: CRUD persistence + streaming.
Sesi >=3 baseline-host lintas hari tetap belum (lihat bawah). Publish/tag/
deploy HOLD.

## Outcome

- `scripts/bench-repeatability.ts`: dua skenario baru, raw Bun.serve control
  setara vs Lugas, interleaved alternating order yang sama, exact contract,
  abort pada pelanggaran pertama:
  - `crud-persistence`: satu unit = create -> read -> update -> read-back
    -> delete -> read-404 terhadap `bun:sqlite` in-memory store segar per
    run, SQL dan
    routes table identik kedua sisi (`POST /items`, `GET|PUT|DELETE
    /items/:id`). Raw validasi `name` manual, Lugas zod body schema (pola
    sama dengan validated POST; invalid name 422 kedua sisi, bentuk body
    error beda dan tidak diukur). Setiap langkah assert exact status+body
    untuk id dari create; read-back sesudah PUT membuktikan update benar
    ter-persist (PUT yang hanya echo nilai baru tanpa menulis gagal di
    read-back — temuan P2 Sol final gate 87 @cc84399e). rps = unit
    selesai/detik (6 request per unit), bukan request/detik.
  - `streaming-sse`: `GET /stream`, 10 frame SSE. Lugas memakai helper
    `sse()`, raw enqueue frame identik di `ReadableStream`; unit assert
    exact full body BYTES (arrayBuffer vs TextEncoder, bukan teks
    ter-decode — BOM UTF-8 ekstra yang lolos `Response.text()` kini gagal,
    temuan P3 Sol final gate) + `content-type: text/event-stream;
    charset=utf-8` + `cache-control: no-cache`, jadi drift framing `sse()`
    menggagalkan kontrak.
  - Equivalence probe baru `assertScenarioEquivalence()`: unknown path dan
    wrong method wajib 404 di kedua server S10 kedua sisi.
- Protokol naik ke `equivalent-routes-v3 ...` + `schemaVersion: 2`.
  Validator/agregasi tidak dilemahkan: tetap bind canonical protocol persis,
  measured build identity (full 40-hex commit + worktreeClean), pair-set
  scenario/framework lengkap (sekarang 7x2), runOrder canonical (35 entri),
  summary/verdict recompute. Konsekuensi fail-closed yang disengaja: arsip
  sesi-1 2026-12-27 (protokol v2 tanpa CRUD/streaming, memang sudah
  host-mismatch non-counting) sekarang invalid di bawah validator v3 dan
  di-exclude agregasi dengan alasan eksplisit — sesi protokol tidak lengkap
  tidak bisa counting ke acceptance #519 yang sudah lengkap.
- Tidak ada threshold baseline baru yang diinvent: `crud-persistence` dan
  `streaming-sse` tier `no-baseline-threshold` (seperti plain-async/params).
  Kalibrasi threshold butuh host baseline-v4.
- Regression tests: skenario/protocol binding (termasuk
  `create/read/update/read-back/delete/read-404` + `exact bytes` di string
  protokol), sesi v2/schemaVersion-1 tidak pernah validate/count walau host
  baseline, pair CRUD/streaming hilang (satu sisi pun) invalid walau
  summary/verdict di-recompute, unit CRUD persisten antar-request kedua
  sisi + invalid/missing exact, PUT echo-tanpa-persist ditolak read-back,
  body+header streaming byte-identik raw vs `sse()` (arrayBuffer), BOM
  ekstra ditolak, equivalence probes.

## Sesi arsip baru — 2026-12-28 (host mismatch, BUKAN kualifikasi, tidak counting)

`benchmarks/results/repeatability/session-20261228-1.json`, timestamp
`2026-12-28T13:12:05.953Z`, config canonical 5x2000ms concurrency 8,
measured commit `ecb361e4ed0428a10daac8f0fe9673b788261c12`,
`worktreeClean: true`. Host linux/x64 AMD EPYC 9D25, 4 vCPU, Bun 1.4.4,
load before [3.06, 4.28, 3.88] / after [4.61, 4.44, 3.99] (VM shared/noisy).
`hostMatch=false` (arch, cpuModel, bunVersion, vcpus beda dari baseline-v4
Oracle arm64 Neoverse-N1 2 vCPU Bun 1.4.0), `countsTowardRepeatability:
false`. Tier 0 blocking / 0 alert di bawah hanya replay threshold untuk
info di host ini, bukan bukti kualifikasi dan bukan klaim performa
(overhead negatif plain-async/static = noise host shared).

| scenario | raw median rps | lugas median rps | overhead % | lugas p50/p95/p99 µs | raw p50/p95/p99 µs | tier (info) |
|---|---:|---:|---:|---|---|---|
| plain-static | 33,258 | 35,312 | -6.2 | 129/294/665 | 135/357/935 | pass |
| plain-json | 28,241 | 24,609 | 12.9 | 159/555/1,573 | 159/445/1,211 | pass |
| plain-async | 20,079 | 31,648 | -57.6 | 152/345/800 | 176/721/2,106 | no-baseline-threshold |
| plain-params | 17,841 | 21,601 | -21.1 | 184/469/2,176 | 202/730/2,891 | no-baseline-threshold |
| validated-post | 27,930 | 20,761 | 25.7 | 210/610/2,318 | 166/420/963 | pass |
| crud-persistence | 5,387 | 4,904 | 9.0 | 1,110/2,813/17,769 | 858/1,898/20,952 | no-baseline-threshold |
| streaming-sse | 20,559 | 19,455 | 5.4 | 221/595/1,637 | 232/731/3,411 | no-baseline-threshold |

Errors 0 semua scenario/framework. Saat diukur, arsip lolos
`validateSession()` di protokol saat itu; sesudah fix Sol final gate
(read-back CRUD + byte-exact SSE, string protokol kanonis berubah), arsip
ini diukur dengan unit lama (5 request, tanpa read-back) sehingga kini
INVALID di bawah validator protokol baru — fail-closed disengaja, sama
seperti sesi-1 protokol v2. Angka tabel di atas bukti historis host-mismatch
saja, bukan bukti kualifikasi dan tidak sebanding rps CRUD-nya dengan unit
6-request baru. `aggregateSessions([sesi-20261227-1, sesi-20261228-1])`
tetap `repeatabilityMet: false`, `countingDays: []`. Progress #519 tetap
0/3 sesi counting; sesi counting pertama harus diukur ulang dengan unit
baru di host baseline.

## Files changed (owned)

- `scripts/bench-repeatability.ts`
- `tests/unit/bench-repeatability.test.ts` (35 test)
- `benchmarks/results/repeatability/session-20261228-1.json` (arsip, `git add -f`)
- `docs/reports/issues/519-repeatability-s10.md` (file ini)
- `docs/reports/issues/519-repeatability-s1.md` (pointer update S10)

Tidak mengubah src/, package.json, baseline, atau harness lama.

## Acceptance mapping (#519)

- [x] Validated POST + CRUD persistence + streaming dalam satu sesi
  canonical, raw control setara, exact contract, interleaved.
- [x] Validator/agregasi tetap bind canonical protocol + measured build
  identity; sesi protokol lama tidak counting (fail-closed).
- [x] Sesi arsip baru host-label jujur, non-counting.
- [ ] >=3 sesi baseline-v4 (Oracle arm64 Neoverse-N1 Bun 1.4.0) lintas hari
  0 blocking/0 alert — belum; butuh host baseline. S10 menutup kelengkapan
  skenario supaya sesi counting berikutnya mengukur acceptance penuh.
- [ ] Threshold CRUD/streaming — belum; kalibrasi di host baseline, jangan
  invent dari host x64 noisy.

## Commands/results

- `bun install --frozen-lockfile` — ok.
- `bun test tests/unit/bench-repeatability.test.ts` — 35 pass, 0 fail (exact-head CI).
- `BENCH_DURATION_MS=150 BENCH_RUNS=2 LUGAS_BENCH_NO_ARCHIVE=1 bun run scripts/bench-repeatability.ts`
  — smoke ok, hostMatch=false, arsip dilewati.
- `bun run build && bun run typecheck` — pass.
- `bun test tests/unit/bench-repeatability.test.ts tests/unit/benchmark-validity.test.ts tests/unit/perf-gate-integrity.test.ts`
  — 63 pass, 0 fail (exact-head CI).
- `bun run scripts/bench-repeatability.ts` — sesi canonical terarsip
  `session-20261228-1.json`, angka tabel di atas.
- Full verify/CI: exact-head CI di PR.

## Limitations / deferred

- Host arsip shared/noisy; angka jangan dikutip sebagai bukti performa.
- CRUD raw vs Lugas beda mekanisme validasi (manual vs zod), sama seperti
  validated POST; SQL/store/routes identik.
- Streaming diukur sebagai full-body completion 10 frame, bukan
  time-to-first-byte / long-lived stream soak (itu scope S11 soak).
- Publish/tag/deploy HOLD. Merge hanya setelah Neon High final >=95 exact
  head + Dot verdict + CI hijau (parent).
