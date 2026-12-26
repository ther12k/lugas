# Error redaction — standalone-process baseline un-skipped

## Baseline
- Base: `upstream/main` 36e5aa4 (#511 merged; Dot 100 / Gemini 98,
  exact-head CI 11/11). Only open PR is parked design-only #438.
- Gap audit weakest-first (2026-12-26): open issues #451–#463 are
  owner-decision / size-l lanes; #494's remaining cost is the bounded
  reader's per-chunk hop for chunked/synthetic shapes. The weakest
  autonomous slice was security-evidence integrity:
  `tests/security/error-redaction.test.ts` carried the suite's only
  unconditional `test.skip` — the raw-Bun-route dev-page leak baseline
  (M1-014) was asserted nowhere in CI because the leak only manifests
  in a standalone process, while under the bun:test in-process runner
  the throw propagates out of fetch. The historical disposition is
  recorded in `docs/reports/m6-compatibility.md` (snapshot at 605
  pass / 1 documented skip; left unchanged as history).

## Outcome (test-only, no package runtime change)
- `tests/security/fixtures/error-redaction-child.ts` (new): standalone
  fixture spawned once per mode (`raw` | `lugas`) with a fake sentinel
  marker. Both modes throw `Error(sentinel)` from `/boom` with
  development mode explicitly on, print `READY <port>`, and serve
  until killed.
- `tests/security/error-redaction.test.ts`:
  - Raw baseline un-skipped: standalone raw `Bun.serve` route returns
    500 `text/html` whose body contains the sentinel (dev error page
    embeds the thrown message). Asserted on purpose: if a future Bun
    stops embedding it, this fails loudly and this disposition gets
    revisited instead of the guarantee silently becoming unproven.
  - Standalone lugas route with `development: true` returns 500
    `application/problem+json` with the exact body
    `{"title":"Internal Server Error"}` and no sentinel — proving the
    error policy redacts even when Bun's dev page would render, not
    merely that lugas defaults `development` to false.
  - In-process `withErrorPolicy` case widened from one sync throw to
    sync / async / thrown-string / thrown-object, each asserting the
    exact problem body and sentinel absence.
  - Child lifecycle: readiness deadline (10s SIGKILL), fetch timeout
    (5s), stderr drained concurrently (tail kept for diagnostics),
    child always killed and awaited in `finally`.

## Acceptance mapping
- M1-014 redaction guarantee now has standalone-process proof in CI
  for both halves of the contract (raw leaks, lugas redacts), closing
  the documented skip.
- Mutation check: temporarily making `defaultOnError` serialize the
  thrown value into the problem title fails the standalone lugas case
  and the in-process case (raw baseline still passes); reverted.

## Exact commands / results (local, Bun 1.4.4)
- `bun test tests/security/error-redaction.test.ts` → 3 pass / 0 fail /
  0 skip, repeated 5x with no leaked child processes.
- `bun test tests/security/error-redaction.test.ts
  tests/security/custom-error-policy.test.ts
  tests/unit/error-policy.test.ts tests/unit/error-boundary-sync.test.ts`
  → 18 pass / 0 fail.
- `bun install --frozen-lockfile && bun run build &&
  ./node_modules/.bin/tsc --noEmit` → clean (before build, the known
  unbuilt-dist type errors appear, none in the touched files).
- Full exact-head CI is the merge evidence.

## Security considerations
No runtime change. The sentinel is a fake test marker passed to the
child as argv; no real secret is involved. Raw mode logs the thrown
sentinel to the child's stderr (server-side logging, drained by the
parent); the assertions cover only the client-visible response, which
is the redaction contract. The lugas default policy still logs only
method/path/route identity, never the thrown value.

## Known limitations / deferred
- The raw-baseline assertion binds to current Bun dev-page behavior
  (verified on 1.4.4; CI baseline is 1.4.0 per `.bun-version`, and
  the 1.5.0 evidence lanes run their own subsets). If Bun changes the
  dev page, the baseline test is the tripwire, by design.
- beta.9 remains NOT QUALIFIED; publish/tag/dist-tag/deploy HOLD.

## Dependency / merge notes
Independent of parked #438. One writer. Merge only on
Dot+Gemini >=95 exact head + green exact-head CI.

## Working-tree state
Branch `agent/error-redaction-standalone` from 36e5aa4; only the
files above.

R2 (Dot R1 100/100 PASS at 078ae3f, advisory only): stdout/stderr now
use independent streaming TextDecoders (a shared decoder would corrupt
split multibyte sequences interleaved across the concurrently decoded
streams), and the 10s watchdog is documented as bounding the whole
child exchange, not just startup.
