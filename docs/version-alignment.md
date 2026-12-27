---
type: Guide
title: Version Alignment
status: current
tags:
- guide
- compatibility
- release
---

# Version alignment

## Which version do these docs describe?

The docs on `main` describe `main`, including APIs that aren't in an npm release. As of 2026-12-27, npm's `beta` tag points to `0.1.0-beta.8` and `latest` points to `0.1.0-beta.4`. The `0.1.0-beta.9` candidate is unpublished and on **publish HOLD**. Neither npm tag installs it.

For production, pin the exact published version you qualified and commit your lockfile. Don't use floating `lugas@beta` or `lugas@latest` dependencies. Check [npm](https://www.npmjs.com/package/lugas) for current tag assignments.

## Version matrix

| Version | `0.1.0-beta.4` | `0.1.0-beta.8` | `0.1.0-beta.9` candidate | `main` |
|---|---|---|---|---|
| Status | Published (`latest`) | Published 2026-12-13 (`beta`) | Unpublished; publish HOLD | Unreleased; newer than the candidate |
| Install (exact pin) | `bun add --exact lugas@0.1.0-beta.4` | `bun add --exact lugas@0.1.0-beta.8` | Local evaluation only: `bun add ./docs/releases/beta/lugas-0.1.0-beta.9.tgz` | No npm install; in a repo clone, `git checkout --detach 2cb205e7627c7bea9354ff6c83e5fe58cca7d32e` |
| Source commit | `373418fffe3ebb42bbe39f56e0c3c95e4f06dd00` | `1e96d146fafd7ed830b0596ce8c393052d2b729f` | `684344648b79e4656b507936343e288bb6486779` | `2cb205e7627c7bea9354ff6c83e5fe58cca7d32e` (comparison snapshot) |

For local candidate evaluation, check the SHA-256 of [`lugas-0.1.0-beta.9.tgz`](./releases/beta/lugas-0.1.0-beta.9.tgz): `57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c`. Adjust the tarball path in the install command to point to that file from your consumer project. The artifact is not a production release.

## Feature availability

| Feature | beta.4 (`latest`) | beta.8 (`beta`) | beta.9 candidate | `main` |
|---|---|---|---|---|
| Core typed routes, explicit `createClient()`, `createTestServer()` | Yes | Yes | Yes | Yes |
| M8/M9 batteries (e.g. SSE, cookies, WebSockets, multipart, telemetry, gzip/deflate, ETag, rate limiting) | Yes | Yes | Yes | Yes |
| `csrfGuard()` and `websocketOriginGuard()` | No | No | Yes (opt-in) | Yes (opt-in) |
| 1 MiB default budget for framework-parsed bodies | No | No | Yes | Yes |
| `serve()` defaults to `development: false` | No | No | Yes | Yes |
| `routeTree()` in `lugas/client` | No | No | Yes | Yes |
| Typed `tls`, `http1`, `http2`, `http3` options on `serve()` | No | No | Yes | Yes |
| Brotli (`"br"` in `compression.encodings`) | No | No | No | Yes (opt-in) |
| `bunFetchSession()` in `lugas/client/bun` | No | No | No | Yes (Bun ≥ 1.4.3) |

## Security defaults and opt-in policies

These defaults cover specific framework behavior, not the security of an entire application. Configure policies explicitly where your app needs them.

| Behavior | Default or opt-in? | Availability |
|---|---|---|
| 1 MiB parser budget | Default for declared JSON and multipart bodies unless overridden. Does not cover bodies read directly by handlers. | beta.9 candidate and `main`; not beta.8 or beta.4 |
| `development: false` | Default for `app.serve()`; explicitly set `development: true` only for local development. | beta.9 candidate and `main`; not beta.8 or beta.4 |
| `secureHeaders`, `cors`, `health` | Opt-in app configuration. | All four versions above |
| `rateLimit()` | Opt-in guard. | All four versions above |
| `compression` | Opt-in app configuration; when enabled, gzip/deflate are the default encodings. Brotli requires an explicit `"br"` entry. | gzip/deflate in all four versions; Brotli on `main` only |
| `csrfGuard()`, `websocketOriginGuard()` | Opt-in guards; configure trusted origins and attach the guards to the relevant routes. Neither replaces authentication. | beta.9 candidate and `main`; not beta.8 or beta.4 |

## Migration notes

### beta.4 → beta.8

- **Compatibility claim:** arm64 Linux replaced the macOS arm64 cell. The beta.8 support statement covers Linux x86-64, Linux arm64, and Windows x64; macOS is no longer claimed as supported. See [compatibility](./compatibility.md).
- **Source and package surface:** compared with beta.4, beta.8 carries `bindServices()` at the root, `formBody()` in `lugas/client`, and opt-in `spa` configuration. Bun still resolves to the TypeScript sources by default; the package also ships transpiled ESM and declarations. The macOS claim correction in the beta.8 re-cut did not itself change `src/` compared with the superseded beta.7 candidate.

### beta.8 → beta.9 candidate (local evaluation)

- **Body size:** declared JSON and multipart bodies over the new 1 MiB default may now get `413`. Pick an explicit byte limit with `route({ budget })` for a specific route or `defineApp({ bodyBudget })` for the app default. Stay within any explicit `serve({ maxRequestBodySize })` transport ceiling. See [body limits](./body-limits.md).
- **Cookies:** `cookie()` rejects invalid attributes and enforces prefix rules more strictly. `parseCookies()` now returns a null-prototype object; use `Object.hasOwn(cookies, name)`, not `cookies.hasOwnProperty(name)`. See [cookies](./cookies.md).
- **Serving:** `serve()` validates configuration and binds before starting service `init` (CA-22); framework-managed traffic waits for initialization. `development` now defaults to `false`; set `development: true` only for local development. Typed `tls` and HTTP version options are available, subject to Bun's runtime requirements.
- **Origin guards:** add `csrfGuard({ trustedOrigins })` to unsafe browser-facing HTTP routes and `websocketOriginGuard({ trustedOrigins })` to cookie-authenticated WebSocket routes as appropriate. Neither is installed automatically. See [guards](./guards.md).
- **Client and tooling:** `routeTree()` is an opt-in façade over `createClient()`. The reference app and Bun 1.5 AOT / `bun check` tooling are repository examples and scripts, not package APIs or an expanded runtime support claim.

### beta.9 candidate → `main` (source checkout)

- **Compression:** opt into Brotli with `compression: { encodings: ["br"] }`, or include `"br"` alongside other encodings. `compression: true` still uses gzip/deflate. See [compression](./compression.md).
- **Bun client:** the new `lugas/client/bun` subpath offers `bunFetchSession()` on Bun 1.4.3 or newer. It throws when `Bun.FetchSession` is unavailable rather than falling back to global `fetch`. See [typed client](./client.md#bun-server-side-sessions-lugasclientbun).
- No new root exports. `main` also adds a fullstack browser `routeTree()` example and packaging, typecheck, performance, and test infrastructure changes.

**Rollback:** reinstall the previous exact published version from the matrix and restore its lockfile and compatible app configuration. Lugas requires no framework data migration for this rollback; any application-owned data changes are separate. This guide does not change npm dist-tags.

## API surface snippets

These examples illustrate API availability; they aren't a cross-version execution report.

### Basic app — all four versions

```ts
// app.ts
import { defineApp, json, route } from "lugas";

export const app = defineApp({
  routes: {
    "/hello": {
      GET: route({ handler: () => json(200, { message: "Hello" }) }),
    },
  },
});
```

### `routeTree()` — beta.9 candidate and `main` only

```ts
import type { AppContract } from "lugas";
import { createClient, routeTree } from "lugas/client";
import type { app } from "./app";

const client = createClient<AppContract<typeof app>>({ baseUrl: "http://localhost:3000" });
const api = routeTree(client, { "/hello": ["get"] } as const);
await api.hello.get();
```

### `bunFetchSession()` — `main` only (Bun ≥ 1.4.3)

```ts
import type { AppContract } from "lugas";
import { createClient } from "lugas/client";
import { bunFetchSession } from "lugas/client/bun";
import type { app } from "./app";

const session = bunFetchSession();
const client = createClient<AppContract<typeof app>>({
  baseUrl: "http://localhost:3000",
  fetch: session.fetch,
});
try {
  await client.get("/hello");
} finally {
  session.close();
}
```
