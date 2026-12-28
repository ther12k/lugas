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

Host: linux/x64 AMD EPYC 9D25, 4 vCPU, Bun 1.4.4, commit terukur `8156ff4` (head sebelum fix-round Astra R1; measurement path sama),
load before [3.53, 4.24, 4.07] / after [1.45, 3.44, 3.81] (VM shared,
noisy — varians antar-run besar, lihat arsip). `hostMatch=false`
(arch, cpuModel, bunVersion, vcpus beda), verdict:
`host-mismatch: not baseline-v4 qualification, does not count toward
#519 repeatability`. Tier di bawah hanya replay threshold untuk info;
2 blocking + 1 alert di host ini bukan blocking/alert baseline-v4 dan sesi
ini tidak menambah hitungan >=3 sesi.

| scenario | raw median rps | lugas median rps | overhead % | lugas p50/p95/p99 µs | raw p50/p95/p99 µs | tier (info) |
|---|---:|---:|---:|---|---|---|
| plain-static | 11,346 | 12,703 | -12.0 | 210/1,057/4,462 | 262/830/4,284 | blocking |
| plain-json | 6,667 | 10,186 | -52.8 | 277/821/4,517 | 308/1,751/46,268 | alert |
| plain-async | 8,452 | 11,478 | -35.8 | 223/860/3,618 | 289/1,319/12,045 | no-baseline-threshold |
| plain-params | 7,402 | 10,760 | -45.4 | 243/920/5,392 | 310/1,781/39,131 | no-baseline-threshold |
| validated-post | 5,597 | 4,004 | 28.5 | 442/3,980/57,217 | 373/2,811/49,767 | blocking |

Errors 0 semua scenario/framework. Median RSS ~58-59 MB kedua sisi.
Angka overhead negatif (Lugas lebih cepat dari raw) di static/json adalah
noise host shared (run range lebar, mis. lugas plain-json 4,946-30,064 rps), bukan klaim
performa. Tidak ada klaim perf baru dari sesi ini.

Arsip: `benchmarks/results/repeatability/session-20261227-1.json`
(sessionId `session-20261227-1`, timestamp 2026-12-27T12:19:54Z).

## Files changed (owned)

- `scripts/bench-repeatability.ts` (baru)
- `tests/unit/bench-repeatability.test.ts` (baru, 23 test)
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
  — 51 pass, 0 fail.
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

## Astra R1 (56/100 FAIL) fix round

Review Pi ACP Astra High (ccs/gpt-6.3-astra, thought high, exact head
`8156ff4`): 2 P1 + 3 P2 + 1 P3, semua diperbaiki + regression test:
timestamp UTC day wajib == `date` (copy-relabel lintas hari tidak lagi
aggregate); `rps` wajib == round(total/duration); cpuModel equality
persis (bukan substring); isi `runOrder` wajib canonical alternating
(`expectedRunOrder()` dipakai runner+validator); summary/verdict malformed
di-exclude tanpa throw (verdict recompute dari summary hasil recompute);
median genap = rata-rata dua nilai tengah. Sesi-1 di-rerun dengan kode
final supaya arsip dihasilkan validator final (angka tabel di atas adalah
rerun 12:19:54Z; run pertama 12:12Z dibuang sebelum merge, bukan
cherry-pick — rerun justru lebih noisy).

Astra R2 delta (80/100 FAIL di `e3c20f9`, semua reproduksi R1 closed):
pair-set scenario/framework tidak lagi pakai delimiter-join (nama scenario
crafted tidak bisa menyembunyikan pair hilang), `env.timestamp` wajib
timezone eksplisit Z/offset (verdict tidak tergantung TZ mesin validator),
perbandingan summary/verdict/runOrder structural (urutan key JSON bebas).
Regression test per finding + test arsip sesi-1 tetap valid host-mismatch
di bawah validator final (arsip tidak di-rerun: timestamp Z, pair lengkap).

## Dot R1 (88/100 FAIL, P1) fix round

Dot direct laptop exact head `bf91846`: agregasi menerima protokol
nonempty apa pun dan menggabungkan commit berbeda, jadi 3 sesi bisa
false-qualify tanpa membuktikan repeatability build yang sama di bawah
protokol ekuivalen yang disyaratkan. Fix: `CANONICAL_PROTOCOL` diekspor
dan dipakai runner; validator menolak protokol != canonical persis;
`env.commit` wajib full 40-hex (unknown/short invalid); runner mencatat
`env.worktreeClean` (git status porcelain kosong) dan agregasi hanya
menghitung sesi worktree-clean; `aggregateSessions` grouping per measured
build — kualifikasi hanya di dalam satu commit, sesi build lain
di-exclude dengan alasan, hasil agregasi melaporkan `commit` counting.
Regression: 3 sesi protokol lain tidak count, 2+1 commit beda tidak met,
3 hari same-build met walau ada sesi build lain, commit unknown/short dan
worktree dirty/absent tidak count. Arsip sesi-1 tetap valid host-mismatch
(protokolnya memang canonical; worktreeClean absent = tidak count).
Astra delta `7a026d3` 89 FAIL P2: verdict sesi dirty/absent-worktreeClean
masih counts=true walau agregasi exclude — `evaluateVerdict` kini mensyaratkan
`worktreeClean === true` + label non-counting eksplisit; arsip sesi-1 tetap
valid (label host-mismatch precedence, counts sudah false).

## Update S10 (2026-12-28)

CRUD persistence + streaming selesai di `519-repeatability-s10.md`
(protokol v3, schemaVersion 2). Arsip sesi-1 di atas tetap bukti historis
host-mismatch, tetapi invalid/non-counting di bawah validator v3 karena
protokolnya tidak lengkap (tanpa CRUD/streaming) — fail-closed, disengaja.
