# Lugas Reference App (Notes API)

A self-contained, realistic reference application built directly on this repository's Lugas framework (`src/`), demonstrating:

- Modular route organization (`defineApp`, `defineModule`, `bindServices`)
- Request validation across `params`, `query`, `headers`, and JSON `body` using Zod (Standard Schema v1)
- Named bearer-token auth guard (`requireAuth`) with typed context enrichment
- Per-user scoped Notes CRUD
- Built-in OpenAPI 3.1 generation (`GET /openapi.json`) and Scalar API Reference UI (`GET /docs`)
- Consistent RFC 9457 Problem Details JSON errors (`application/problem+json`)
- End-to-end typed client (`client.ts`) using Lugas's `createClient` and `routeTree` from `src/client/index`

> **Demo-only notice:** User accounts, bearer sessions, and notes are stored strictly **in memory** and reset whenever the server restarts. Passwords are hashed with Node/Bun `crypto.scryptSync` + per-user random salt and verified with `crypto.timingSafeEqual`, and tokens are random 256-bit strings, but this implementation is for local demonstration only—not production auth or persistence.

## Files

| File | Purpose |
| --- | --- |
| `app.ts` | `createReferenceApp()` factory and default `app` instance (routes, guard, OpenAPI, error policies) |
| `store.ts` | In-memory users, sessions, notes store, and `scrypt` password helpers |
| `schemas.ts` | Zod Standard Schema v1 validators for all route inputs |
| `server.ts` | Bun server entrypoint (`app.serve(...)`) |
| `client.ts` | Typed client helpers (`createReferenceClient`, `createReferenceTree`) + runnable end-to-end demo |
| `reference-app.test.ts` | `bun test` suite covering store logic, health, auth, CRUD, validation, OpenAPI, errors, and client |

## Running

From the repository root, install dependencies and start the server (defaults to port `3000`, override with `PORT`).

```bash
bun install --frozen-lockfile
bun run examples/reference-app/server.ts
```

In a second terminal, run the typed client walkthrough against the running server:

```bash
bun run examples/reference-app/client.ts
```

Run the reference app test suite:

```bash
bun test examples/reference-app/reference-app.test.ts
```

## Single binary (Bun 1.5 `--compile --aot --trim`)

The reference app also builds as one standalone executable with Bun 1.5's
compile pipeline. This is Bun runtime packaging, not a Lugas AOT
application compiler (ADR-0013 still stands: Lugas generates no handler
source and needs no build step). `--aot` and `--trim` are experimental
Bun flags requiring at least 1.5.0 within the [supported range](../../docs/compatibility.md#feature-floors).
The example build refuses older Bun before invoking the compiler.

```bash
bun run example:reference:aot         # -> dist-aot/lugas-reference
bun run example:reference:aot:smoke   # spawn binary, check routes, SIGTERM
```

Stop the source server if it is still using port 3000, then start the binary.

```bash
./dist-aot/lugas-reference
```

In a second terminal, check health on the default loopback address:

```bash
curl -fsS http://127.0.0.1:3000/health
```

Set `PORT=4000` before the binary command to use another port, and use the same port in the URL.

Security defaults are unchanged in the binary: loopback bind unless
`HOST` is set, the framework 1 MiB JSON body budget still rejects
oversized bodies with `413`, and the build passes
`--no-compile-autoload-dotenv --no-compile-autoload-bunfig` so the
executable does not pick up `.env`/`bunfig.toml` from the working
directory. Auth and notes remain in-memory demo state.

The smoke script verifies the loopback default, `/`, typed `/health`,
`/preview`, `/openapi.json`, typed register/notes CRUD over a real
socket, the `413` body budget, and clean `SIGTERM` exit. CI runs it as
a separate `aot-smoke` job (primary Bun 1.5.0, ubuntu) in parallel with the
main verify gate.

Measured locally (shared VM, linux x64, AMD EPYC 9D25, 4 logical CPUs,
Bun 1.5.0, 7 interleaved rounds; startup = spawn → first `GET /health`
200, RSS right after that response; reproduce with
`bun run example:reference:aot:bench`):

| variant | binary size | startup median (min) | RSS median |
| --- | ---: | ---: | ---: |
| jit (`bun run server.ts`) | — | 139 ms (125 ms) | 56.5 MiB |
| compile (plain) | 161.5 MB | 117 ms (99 ms) | 34.3 MiB |
| compile `--aot` | 80.2 MB | 82 ms (72 ms) | 36.4 MiB |
| compile `--aot --trim` | 62.5 MB | 81 ms (73 ms) | 30.9 MiB |

Trim keeps APIs reachable through `eval`/`new Function` (Zod) and
dynamic code paths, per the build log; the smoke suite above is the
evidence that the trimmed binary still serves the enumerated smoke
routes (not an exhaustive auth/CRUD parity proof).
If a future Bun trim regression appears, build directly with `bun build
--compile` without `--trim` or `--aot`. This is a manual fallback, not behavior
of the guarded AOT script.

## Typed `routeTree` client

With the source server running, use a second terminal at the repository root to call a typed route through the tree.

```bash
bun -e '
  import { createReferenceTree } from "./examples/reference-app/client";
  const tree = createReferenceTree("http://127.0.0.1:3000");
  const result = await tree.health.get();
  if (!result.ok) throw new Error(`GET /health returned ${result.status}`);
  console.log(result.status, result.data.status);
'
```

Expect `200 ok`. The tree uses global `fetch` by default. For a parameterized route, use `tree.notes({ id }).patch({ headers, body })`. The reference test covers health, registration, note creation/update/read, and a missing-token `401` over loopback HTTP.

The app manifest supplies the committed `route-tree.generated.ts` descriptor. See the [source CLI commands](../../docs/client.md#generate-the-descriptor-instead-of-declaring-routes-twice) to regenerate it or check for drift.

## Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Health check (`{ status: "ok", service, uptimeMs }`) |
| `GET` | `/openapi.json` | Public | Generated OpenAPI 3.1 JSON document for all routes |
| `GET` | `/docs` | Public | Scalar interactive API documentation UI |
| `POST` | `/auth/register` | Public | Register user (`{ email, name, password }`) → `201` `{ user, token, tokenType }` |
| `POST` | `/auth/login` | Public | Sign in (`{ email, password }`) → `200` `{ user, token, tokenType }` |
| `GET` | `/auth/me` | Bearer | Return authenticated user profile |
| `POST` | `/auth/logout` | Bearer | Revoke current bearer token → `204` |
| `GET` | `/notes` | Bearer | List authenticated user's notes (`?search=&archived=true\|false&limit=20&offset=0`) |
| `POST` | `/notes` | Bearer | Create a note (`{ title, content?, tags? }`) → `201` `{ note }` |
| `GET` | `/notes/:id` | Bearer | Fetch one note owned by the authenticated user |
| `PATCH` | `/notes/:id` | Bearer | Update `title`, `content`, `tags`, or `archived` on an owned note |
| `DELETE` | `/notes/:id` | Bearer | Delete an owned note → `204` |

## Auth Flow (curl)

1. **Register** (returns a bearer token immediately):

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/auth/register \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada","password":"demo-password-123"}' \
  | bun -e 'console.log((await Bun.stdin.json()).token)')
```

2. **Log in** later to obtain a new bearer token:

```bash
curl -s -X POST http://localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","password":"demo-password-123"}'
```

3. **Call protected endpoints** with `Authorization: Bearer <token>`:

```bash
curl -s -X POST http://localhost:3000/notes \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"title":"Hello Lugas","content":"Scoped to Ada","tags":["intro"]}'

curl -s http://localhost:3000/notes \
  -H "authorization: Bearer $TOKEN"
```

4. **Log out** to revoke the token:

```bash
curl -i -X POST http://localhost:3000/auth/logout \
  -H "authorization: Bearer $TOKEN"
```

## Error Format

All application, authentication, not-found, and validation errors return RFC 9457 Problem Details JSON (`content-type: application/problem+json`), e.g.:

```json
{
  "type": "urn:lugas:reference:unauthorized",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Missing or malformed Authorization Bearer token.",
  "code": "UNAUTHORIZED"
}
```
