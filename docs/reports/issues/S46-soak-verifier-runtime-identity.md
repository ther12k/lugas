---
type: Report
title: S46 soak verifier runtime identity binding
status: current
tags:
- report
- operations
- evidence
---

# S46 — soak qualification verifier runtime identity binding

Baseline: `main` at `b8c95176` (PR #595 / S45 merged; only open PR
#438 parked design-only, untouched). Baseline600/RC3600 remain NOT
qualified: they still need a reserved quiet window on the intended
host. Publish/tag/dist-tag HOLD.

## Why this slice

Next-weakest candidates after S45 were the Dot P3 comma-joined
exact-key comparison (diagnostic evasion only; mandatory value checks
still reject qualification), the attempted/throughput density floor
(a policy threshold), `bunVersion` format binding, and exact-key shape
for the operator-authored envelope. Runtime identity was the smallest
seam with a proven false qualification: the verifier required only
non-empty strings for `runtime.bunVersion`/`platform`/`arch` and the
envelope `bunVersion`. Reproduced before the fix: a Smoke record with
`bunVersion: "banana"` repeated consistently in the envelope and the
soak object, `platform: "banana-os"`, `arch: "banana-arch"`, and the
run-receipt stdout/SHA-256 recomputed over the mutated object still
verified `qualified: true`. The harness emits `Bun.version`,
`process.platform` and `process.arch`
(`scripts/soak-baseline.ts`); a placeholder repeated consistently is
not evidence of any Bun run.

## Change

- `scripts/verify-soak-qualification.ts`: `runtime.bunVersion` and the
  envelope `bunVersion` must be a semver string of the shape
  `Bun.version` emits within the supported `>=1.4.0 <1.6.0` range
  (canary prerelease/build suffixes allowed);
  `runtime.platform`/`runtime.arch` must be a native target Bun
  ships for that range (Linux/macOS/Windows/FreeBSD/experimental
  Android on x64/arm64; FreeBSD since 1.3.14, Windows arm64 since
  1.3.10, so the full matrix holds across 1.4/1.5). Node-style
  identities Bun never emits (`aix`, `s390x`, `ia32`) and
  unsupported combinations fail closed. Failures reuse
  `runtime-identity-missing` (measurement) and
  `bun-version-not-pinned` (tier). No tier duration, concurrency,
  p99 budget, RSS bound, drain bound, or load-average cutoff changes.
- `tests/unit/soak-qualification.test.ts`: placeholder, `v`-prefixed,
  truncated and out-of-supported-range versions, and non-emittable
  platform/arch values (`windows`, `x86_64`, `aix`, `s390x`,
  darwin/ia32) each fail closed with the receipt recomputed; stable
  and canary versions on linux/darwin/win32/freebsd/android still
  qualify.
- `docs/operational-baseline.md`: evidence-record paragraph states
  the runtime-identity binding.
- `CHANGELOG.md`: Unreleased/Fixed entry.

## Verification

- Reproduction before the fix: the `banana` record qualified; after
  the fix it fails `runtime-identity-missing` +
  `bun-version-not-pinned`, and genuine shapes still qualify.
- Exact-head CI is the authority for typecheck/docs/full suite
  (API-authored, zero local checkout of the measured tree).
- Visual: NOT REVIEWED (no UI; docs text only).

## Known limitations / deferred

- Baseline600 and RC3600 still require a genuinely quiet window on
  the intended host with a fresh reservation and go/no-go; this
  slice only makes the eventual record harder to fake.
- Next weakest candidates, not touched: Dot P3 exact-set membership
  via cardinality + own-key check (comma-joined comparison in
  `hasExactKeys` and the statuses/attemptsByPath checks),
  attempted/throughput density floor (a policy threshold, needs
  care), exact-key shape for the operator-authored record envelope
  objects.
