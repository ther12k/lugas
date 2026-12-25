# AOT-REF — Reference app single binary (Bun 1.5 `--compile --aot --trim`)

## Baseline

- `main` @ `702dddb` (merge PR #499). Repo baseline Bun 1.4.x
  (`.bun-version` 1.4.0, `scripts/check-bun-version.ts` enforces 1.4.x in
  `verify`). No `bun build --compile` path existed for any example.
- ADR-0013: no Lugas AOT application compiler in 0.x. This slice is Bun
  runtime packaging of the existing reference app; Lugas still generates
  no handler source and needs no build step.

## Outcome

- `bun run example:reference:aot` builds
  `dist-aot/lugas-reference` via
  `bun build --compile --aot --trim --no-compile-autoload-dotenv
  --no-compile-autoload-bunfig examples/reference-app/server.ts`
  (Bun 1.5.0; `--aot`/`--trim` are experimental Bun flags).
- `bun run example:reference:aot:smoke`
  (`examples/reference-app/aot-smoke.ts`) spawns the binary on
  `PORT=0` with no `HOST` override and asserts: loopback bind default,
  `GET /` typed JSON, `GET /preview` HTML + `nosniff`, OpenAPI 3.1
  document, typed `routeTree` health/register/notes create/read/patch
  over a real socket, `413` on a >1 MiB JSON body (framework body
  budget inside the binary), clean `SIGTERM` exit 0.
- `bun run example:reference:aot:bench`
  (`scripts/bench-aot-reference.ts`) measures size, startup
  (spawn → first `GET /health` 200) and RSS (Linux `VmRSS`) for JIT and
  each compiled variant present, interleaved round-robin, printing the
  host label with the table.
- CI: new parallel `aot-smoke` job (ubuntu, Bun 1.5.0 pinned) running
  install → build → smoke; the `verify` job and its 1.4.x baseline are
  untouched, so the main gate is not slowed.
- `dist-aot/` gitignored. Reference README + CHANGELOG document the
  path, security defaults, measured table, and the plain `--compile`
  fallback.

## Files changed

Owned: `examples/reference-app/aot-smoke.ts` (new),
`scripts/bench-aot-reference.ts` (new),
`examples/reference-app/README.md`, `CHANGELOG.md`, `.gitignore`,
`docs/reports/issues/AOT-REF.md` (this file).
Adjacent/shared (owning-issue edits, per AGENTS.md shared-file
discipline): `package.json` (three `example:reference:aot*` scripts),
`.github/workflows/ci.yml` (new `aot-smoke` job).
No `src/` changes.

## Acceptance mapping

| Brief item | Evidence |
| --- | --- |
| reference-app `bun compile` (Bun 1.5) single binary | `example:reference:aot`, binary 62.5 MB built locally with Bun 1.5.0 |
| explicit script | `example:reference:aot` / `:smoke` / `:bench` in `package.json` |
| smoke serve+fetch incl `/preview` + typed route | smoke PASS: `/`, typed `/health`, `/preview`, `/openapi.json`, typed register/notes CRUD |
| size/startup/memory vs JIT, honest host label | bench table below + README, host-labelled, interleaved |
| trim variant if safe | `--trim` default after smoke passes on trimmed binary; plain `--compile` documented fallback |
| security defaults (loopback, body budget) | smoke asserts 127.0.0.1 default + 413 oversized; build disables dotenv/bunfig autoload |
| CI AOT smoke ubuntu without slowing verify | separate parallel `aot-smoke` job, Bun 1.5.0 |
| publish/tag HOLD | no publish/tag; beta.9 NOT QUALIFIED unchanged |

## Exact commands / results (local, 2026-12-25)

Host: shared VM, linux 7.0.0-58-generic x64, AMD EPYC 9D25, 4 logical
CPUs. Bun 1.5.0 portable for AOT; Bun 1.4.4 for build/typecheck/tests.

```text
$ bun run example:reference:aot        # Bun 1.5.0
  bundle 133 modules; compile dist-aot/lugas-reference 62.5 MB (14.8 MB trimmed)
  note: 8 regular expressions in zod are compiled at run time
  trim kept APIs: eval/new Function (zod), dynamic code path (src/internal/serve.ts:208)
$ bun run example:reference:aot:smoke
  binary listening on http://127.0.0.1:<ephemeral>/ (loopback default OK)
  routes OK: /, /health (typed), /preview, /openapi.json, register/notes CRUD (typed), 413 body budget
  SIGTERM clean exit OK
  AOT smoke PASS (dist-aot/lugas-reference)
$ bun run example:reference:aot:bench --rounds 7
  | jit (bun run server.ts) | — | 139 ms (125 ms) | 56.5 MiB |
  | compile (plain) | 161.5 MB | 117 ms (99 ms) | 34.3 MiB |
  | compile --aot | 80.2 MB | 82 ms (72 ms) | 36.4 MiB |
  | compile --aot --trim | 62.5 MB | 81 ms (73 ms) | 30.9 MiB |
$ bun run build && bun x tsc --noEmit   # Bun 1.4.4
  TYPECHECK-OK
$ bun test examples/reference-app/reference-app.test.ts
  20 pass, 0 fail, 189 expect() calls
```

All four variants (plain / aot / aot+trim / aot+minify) also passed an
ad-hoc probe (health, preview, register, note create, oversized 413,
loopback) before `--trim` was chosen as default; `--minify` saved only
~0.05 MB over `--aot` and is not used.

## Security considerations

- Loopback default preserved and asserted by smoke; `HOST=0.0.0.0`
  remains explicit opt-in (demo auth, in-memory store).
- Body budget unchanged: >1 MiB JSON → `413` inside the binary.
- `--no-compile-autoload-dotenv --no-compile-autoload-bunfig`: the
  executable does not load `.env`/`bunfig.toml` from the caller's
  working directory (plain `--compile` defaults autoload on).
- No secrets, persistence, or new network surface; demo-only notice in
  the reference README still applies to the binary.

## Known limitations / deferred

- `--aot`/`--trim` are experimental Bun 1.5 flags; Zod regexes still
  compile at runtime and trim keeps `eval`-reachable APIs. If a trim
  regression appears, drop `--trim`/`--aot` from the script — plain
  `--compile` (161.5 MB) is the no-code-change fallback.
- Numbers are one shared-VM host, 7 rounds; not a release performance
  claim. CI smoke proves function, not performance.
- Observed pre-existing behaviour (identical under JIT, not
  AOT-specific, out of scope here): after a `413` on a keep-alive
  socket whose rejected body was not drained, graceful `SIGTERM`
  shutdown waits on that socket. Smoke sends `connection: close` for
  the oversized request and documents why.
- Cross-platform binaries (`--target`) not covered; CI is ubuntu x64.
- Bun 1.5 baseline adoption for the repo is a separate owner decision;
  this slice pins 1.5.0 only inside the `aot-smoke` job.

## Review fix round (Dot 89 HOLD, P2 bounded failure)

Dot `1b52ea30` scored the first head 89/100 (raw 94, P2 cap): smoke
raced stdout vs 15 s but then awaited stderr EOF while the child was
still alive, and every fetch was unbounded; bench `reader.read()` had
the same unbounded wait. Fixed in the follow-up commit:

- Smoke drains stderr concurrently into an 8 KiB capped buffer and
  never awaits EOF before the caller kills the child; stdout reader is
  cancelled on timeout.
- All smoke requests (raw + typed `routeTree` via injected fetch) go
  through `boundedFetch` (`AbortSignal.timeout`, 10 s).
- Bench races `reader.read()` against its 15 s deadline and bounds the
  health fetch at 10 s.
- CI `aot-smoke` gains `timeout-minutes: 10` as backstop.
- README claim narrowed to the enumerated smoke routes.
- `examples/reference-app/aot-smoke.test.ts` adds deterministic stubs:
  silent child → bounded startup failure, stalled HTTP → bounded fetch
  abort (2 pass, ~1 s, no compiled binary needed, runs in main suite).

## Dependency / merge notes

- No new dependencies; `bun.lock` untouched.
- Review gate: Dot + Gemini ≥95 exact head + exact-head CI green
  (verify + aot-smoke) before auto-merge. Publish/tag HOLD.

## Working-tree state

Branch `agent/bun15-aot-reference` from `main` @ `702dddb`; changes as
listed above; `dist-aot/` binaries and `dist/`/`build/` output are
gitignored build artifacts, not committed.
