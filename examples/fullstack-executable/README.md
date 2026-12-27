# Lugas Fullstack Executable (one binary: API + SPA + SQLite)

The #518 proof: a single Bun 1.5 AOT executable that serves everything —
the typed JSON API (`/api/notes`, persisted in SQLite), the SPA shell
(`/` and `/app/*`, ADR-0037), and one content-hashed browser bundle
(`/assets/browser-<hash>.js`, immutable caching) embedded into the
binary itself. No sibling files, no `node_modules`, no runtime build:
copy the binary into an empty directory and run it.

> **Demo-only notice:** notes are unauthenticated. The binary binds
> loopback by default; keep it that way or put real auth in front.

## Files

| File | Purpose |
| --- | --- |
| `app.ts` | `createExecutableApp(...)` — notes API, SPA shell, hashed asset, CSP + secure headers, health/readiness, access logging, redacted errors |
| `store.ts` | SQLite notes store (`bun:sqlite`, WAL + FULL sync, `user_version` migration) |
| `browser.ts` | Browser entry: `routeTree` over `AppContract<ExecutableApp>`, page wiring (textContent only) |
| `index.html` | Responsive SPA shell template; build stamps the hashed asset URL into it |
| `build.ts` | `Bun.build` browser bundle with `[hash]` naming + shell stamping |
| `server-core.ts` | Shared serve entry (env `PORT`/`HOST`/`DB_PATH`) for dev and binary |
| `server.ts` | Dev server: builds frontend to `dist/`, then serves |
| `aot-smoke.ts` | Binary-only clean-directory smoke: restart + deploy/rollback swap + metrics |
| `fullstack-executable.test.ts` | Local proof (shell/asset/API-miss/health/redaction/restart persistence) |

## Running

```bash
# Dev (frontend built on disk, same app code as the binary)
bun run examples/fullstack-executable/server.ts        # http://127.0.0.1:3000

# Single executable (Bun 1.5; --aot/--trim do not exist in 1.4.x)
bun run scripts/build-aot-example.ts fullstack-executable
# -> dist-aot/lugas-fullstack-executable (+ size report)

# Binary-only smoke: copies only the binary into a clean dir
bun run examples/fullstack-executable/aot-smoke.ts

# Local tests
bun test examples/fullstack-executable/fullstack-executable.test.ts
```

Environment: `PORT` (default `3000`, `0` = ephemeral), `HOST` (default
`127.0.0.1`), `DB_PATH` (default `./lugas-notes.db`, parent directory
created if needed). An empty/whitespace or `:memory:` `DB_PATH` is
refused at startup — the executable never silently runs on volatile
in-memory storage that would lose notes on restart. A `DB_PATH` that
cannot be opened (permissions, bad path) is a fatal startup error
before listen; `/ready` 503 covers an opened store failing its ping.

## What is proven where

- **Embedded hashed assets** — the build stamps `/assets/browser-<hash>.js`
  into the shell; the AOT entry embeds shell + bundle via
  `with { type: "file" }` imports. Shell revalidates (`no-cache`), the
  hashed bundle is `public, max-age=31536000, immutable`.
- **API misses are JSON, never HTML** — `/api/missing` with
  `Accept: text/html` answers `404 application/problem+json`.
- **SQLite persistence** — WAL + `synchronous=FULL`; a note created
  before SIGTERM is byte-identical after restart (unit test with a new
  store instance, and again against the compiled binary in the smoke).
- **Health/readiness** — `GET /health` (liveness) and `GET /ready`
  (200 only after the store service init ping settles).
- **Secure headers** — nosniff, frame-deny, referrer policy, and an
  explicit same-origin CSP on shell, asset, API, health, and errors.
- **Redaction** — access logs are scalar-only by construction; a secret
  sent in Authorization/Cookie/query/body appears in neither logs nor
  404/422/500 responses (asserted in tests and in the binary smoke).
- **Size/startup measured** — the build prints binary bytes; the smoke
  prints a `METRICS` JSON line (binary MiB, spawn-to-ready ms per
  start, asset URL/bytes). Numbers are runner-dependent; they are
  reported, not gated.

## Runbook: local deploy / rollback

State lives in exactly one place: the SQLite file at `DB_PATH`. The
binary is stateless, so deploy and rollback are file swaps. The AOT
smoke executes this exact procedure (phases 2–3) on every CI run.

```bash
# Layout (example): /srv/lugas/{lugas-fullstack-executable,data/notes.db}
cd /srv/lugas

# Deploy a new binary
mv lugas-fullstack-executable lugas-fullstack-executable.prev   # keep rollback copy
cp /path/to/new/lugas-fullstack-executable lugas-fullstack-executable.next
chmod +x lugas-fullstack-executable.next
mv lugas-fullstack-executable.next lugas-fullstack-executable   # atomic swap
PORT=3000 DB_PATH=./data/notes.db ./lugas-fullstack-executable &
curl -fsS http://127.0.0.1:3000/ready                            # expect {"status":"ready"}
curl -fsS http://127.0.0.1:3000/api/notes                        # data intact
curl -fsS http://127.0.0.1:3000/ | grep -o '/assets/browser-[^"]*\.js'  # shell + hashed asset
curl -fsS "http://127.0.0.1:3000$(curl -fsS http://127.0.0.1:3000/ | grep -o '/assets/browser-[^"]*\.js' | head -1)" >/dev/null  # asset serves

# Rollback (stop the new binary first: SIGTERM, wait for exit)
mv lugas-fullstack-executable.prev lugas-fullstack-executable.next
mv lugas-fullstack-executable.next lugas-fullstack-executable   # atomic swap
PORT=3000 DB_PATH=./data/notes.db ./lugas-fullstack-executable &
curl -fsS http://127.0.0.1:3000/ready
curl -fsS http://127.0.0.1:3000/api/notes                        # data intact
curl -fsS http://127.0.0.1:3000/ | grep -o '/assets/browser-[^"]*\.js'  # shell + hashed asset
curl -fsS "http://127.0.0.1:3000$(curl -fsS http://127.0.0.1:3000/ | grep -o '/assets/browser-[^"]*\.js' | head -1)" >/dev/null  # asset serves
```

Rules that keep this safe:

- **Stop before swap** when replacing a running binary on disk (the
  smoke stops, swaps, starts). SIGTERM drains and closes the store,
  but exit code 0 alone is **not** proof the WAL checkpointed (a
  shutdown deadline can expire with disposal incomplete): the proof
  is the post-swap verification below — `/ready` 200 and the pre-swap
  notes returned byte-identical after restart.
- **Never delete `DB_PATH` (or its `-wal`/`-shm` siblings) during a
  swap.** Back it up by copying all three files while stopped, or use
  SQLite's online backup; a lone `.db` copy taken mid-write can miss
  WAL-resident commits.
- **Schema moves forward only.** Migrations are `user_version`-gated
  and additive; an older binary reopening a newer file runs no
  destructive step. A future migration that drops/renames columns
  breaks rollback compatibility and must ship with its own note here.
- **Verify after every swap** (the smoke asserts exactly this in both
  phases): `/ready` 200, `/api/notes` returns the pre-swap data, `/`
  serves the shell referencing the hashed asset, and that asset URL
  itself serves 200. If the process exits before listening, the store
  could not open — check `DB_PATH`; if `/ready` stays 503, the opened
  store failed its init ping.
