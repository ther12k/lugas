---
type: Guide
title: Typed Client
status: current
tags:
- guide
- client
- end-to-end-types
---

# Typed client

`lugas/client` turns your **application type** into a browser-safe HTTP client without a runtime `Proxy`. Explicit method calls with path strings are the canonical API and need no code generation. For dot autocomplete, an opt-in `routeTree()` façade binds selected path/verb pairs to that same client; its descriptor can be written by hand or generated from the app manifest (unreleased, below).

> **Availability:** `routeTree()` is in the unpublished beta.9 candidate and `main`, not in beta.8. `bunFetchSession()` is unreleased (`main` only). See [version alignment](./version-alignment.md).

## From app type to client

```ts
// shared-contract.ts (or anywhere both sides can import)
import type { AppContract } from "lugas";
import type app from "./app";

export type API = AppContract<typeof app>;
```

```ts
// frontend.ts
import { createClient } from "lugas/client";
import type { API } from "./shared-contract";

const api = createClient<API>({ baseUrl: "https://api.example.com" });
```

`createClient` takes `baseUrl` (string or `URL`; trailing slashes normalized), an optional `fetch` transport override (defaults to the global `fetch` captured at creation time), and auth defaults: `headers` (a static map or a sync/async provider resolved per request, merged under per-call headers — per-call strings win, explicit `undefined` keeps the default) and `credentials` (default fetch credentials mode; cookie-session apps use `"include"`, a per-call platform `credentials` option wins). Set auth once instead of repeating it on every call:

```ts
const api = createClient<API>({
  baseUrl: "https://api.example.com",
  headers: () => ({ authorization: `Bearer ${currentToken()}` }),
  credentials: "include",
});
await api.get("/me"); // auth header + cookies, no per-call repetition
```

## Calling routes

Each HTTP method is an explicit call. Inputs and outputs are checked against the contract:

```ts
// Path params — keys and types come from the route's declared params schema
const r1 = await api.get("/users/:id", { params: { id: "usr_123" } });

// Query — checked against the route's query schema output
const r2 = await api.get("/search", { query: { q: "lugas", page: 2 } });

// Body — checked against the route's body schema output
const r3 = await api.post("/invoices", {
  body: { amount: 125, currency: "USD" },
  headers: { authorization: "Bearer token" },
});
```

Path params are segment-exact: a whole `:name` segment is a param (name starts with a letter or `_`), and a final `/*` segment requires the wildcard key — `api.get("/files/*", { params: { "*": ["a", "b"] } })` (string or string array). A colon inside a segment (`/a/b:c`, `/time/12:30`) is not a literal: Bun's router treats it as a param start and captures garbage params (and throws at serve time for digit names), so Lugas rejects such paths at `defineApp()`/`defineModule()`, in the client template, and at compile time. Rename the segment instead of escaping it.

`api.head(path)` is available for explicit `HEAD` routes, bare any-method routes, and `GET`-only routes — Bun answers HEAD from the GET handler (the GET entry's query/headers schemas still apply). A HEAD exchange carries headers only, so every HEAD outcome types its payload as `undefined` (`result.data`/`result.error`), whatever body the handler declares; status discrimination is unchanged. The reverse does not hold: a `HEAD`-only route does not answer GET. In `routeTree()`, a GET-only path may list `"head"` in its descriptor verbs unless an explicit `HEAD`/`ALL` entry overrides it.

A `never`-valued or optional method entry in the contract does not prove the route answers that verb: the canonical client excludes it in every variant of a union method map, and an explicit unusable entry in any variant blocks the `ALL` / HEAD-from-GET fallbacks rather than widening to them (the same rule `routeTree()` applies). A required opaque shorthand entry (`GET: unknown`) stays callable; an optional one (`GET?: unknown`) does not. Usable sibling entries stay callable.

Unsupported paths and methods are **compile errors** — `api.get("/nope")` does not type-check. For genuinely dynamic calls there is a typed escape hatch, `api.request(method, path)`, which returns the raw `Response` and never weakens the canonical methods.

## Optional route tree

**Availability:** beta.9 candidate and `main` only. On beta.8, use the explicit `createClient()` methods above.

```ts
import { createClient, routeTree } from "lugas/client";
import type { API } from "./shared-contract";

const client = createClient<API>({ baseUrl: "https://api.example.com" });
const api = routeTree(client, {
  "/health": ["get"],
  "/notes": ["post"],
  "/notes/:id": ["get", "patch"],
} as const);

const headers = { authorization: "Bearer token" };
await api.health.get();
const created = await api.notes.post({ headers, body: { title: "My note" } });
if (created.status === 201) {
  const note = api.notes({ id: created.data.note.id });
  await note.get({ headers });
  await note.patch({ headers, body: { title: "Updated note" } });
}
```

The descriptor maps concrete literal paths to non-empty readonly tuples of unique lowercase verbs. The typed tree exposes only concrete, required descriptor paths with a possible verb list. Each pair also needs a concrete path and a concrete verb (or `ALL`) in `API`. A contract index signature or open template-literal pattern, such as `/feature/${string}` for paths or `P${string}` for method keys, does not prove a particular route or method is registered. Use the explicit client for pattern-only contracts: its types accept matches to the contract's pattern, but that is not proof that a given match is registered.

If the contract or a path's method map is a union, a verb must be available in every variant. `ALL` covers only absent method keys: an optional override, a `never`-valued override, or an index signature matching the requested verb blocks the fallback. Within a union method map, a specific override must be required in every variant; otherwise the canonical lookup can miss the override or the fallback.

JavaScript callers get construction-time validation of the descriptor's shape and syntax, but the server contract is erased at runtime and cannot be checked there. A path key has only one value in an object: TypeScript rejects duplicate literal keys, but JavaScript overwrites them before `routeTree()` can see them. Put all selected verbs for a path in one list.

Keep the verb lists immutable: pass fresh inline or `as const` tuples and don't mutate them, or freeze them if shared. TypeScript's `readonly` is not a runtime freeze. Mutating a tuple through a mutable alias before construction is unsupported and can leave a typed leaf absent. `routeTree()` snapshots the lists at construction without freezing caller-owned arrays; later mutation cannot change an existing tree.

A static segment is an enumerable property. A `:param` makes its parent callable; that node can also have static children and verb properties. Each call binds one string param, so `/orgs/:orgId/notes/:id` becomes `api.orgs({ orgId }).notes({ id })`. Pass `query`, `headers`, `body`, and `init` at the leaf as usual, but not `params`. The canonical client still handles URL encoding, transport, and the same discriminated result. Register `"/"` to install verb properties directly on the root.

A final `/*` segment is a callable wildcard node: `api.files({ "*": "a/b" }).get()` (string or string array, same encoding as the canonical client). Construction throws a `routeTree():` error for malformed descriptors, including non-final or embedded wildcards, empty segments, trailing slashes (except `"/"`), and conflicting parameter siblings (such as `/a/:id` and `/a/:slug`, or `/a/*` beside `/a/:id`). The seven lowercase verbs (`get`, `post`, `put`, `patch`, `delete`, `head`, `options`) are reserved as method names and cannot be static segments. A static `then` segment is allowed unless it becomes callable (e.g. `/then/:id`), which would make its parent look like a Promise. Use the explicit client for routes the façade cannot represent.

### Generate the descriptor instead of declaring routes twice

**Availability:** unreleased (`main` only, ADR-0041); not in the beta.9 candidate or beta.8.

The descriptor does not have to be authored by hand. `lugas client-tree` derives it from the app manifest. Run the source CLI from the repository root after `bun install --frozen-lockfile`. This example uses the checked-in reference app.

```bash
# Select a subset by exact path (repeatable); each path gets every
# explicit-method verb declared for it.
bun run src/cli/main.ts client-tree examples/reference-app/app.ts \
  --only /health --only /auth/register --only /notes --only /notes/:id \
  --out examples/reference-app/route-tree.generated.ts

# CI drift gate: same flags, --check instead of --out. Drift is
# selection-scoped: a verb added to a selected path fails this until
# regeneration; routes outside the selection intentionally do not.
bun run src/cli/main.ts client-tree examples/reference-app/app.ts \
  --only /health --only /auth/register --only /notes --only /notes/:id \
  --check examples/reference-app/route-tree.generated.ts
```

Use your own app entry, selected paths, and output file when generating a descriptor for another app. Import the descriptor from your client file.

```ts
import { generatedRouteTreeDescriptor } from "./route-tree.generated";

const api = routeTree(client, generatedRouteTreeDescriptor);
```

Without `--only`, every representable explicit-method route is emitted — measure type cost before adopting that for a large API (below). Explicit method rows are generated, plus one derived verb: a path with an explicit `GET` row also gets a `head` leaf, mirroring the HEAD-from-GET rule above (Bun answers HEAD from the GET handler, and a hand-written descriptor may list `"head"` for a GET-only path), so the generated tree does not under-represent the contract. If your contract declares `never`-valued or optional `HEAD`/`ALL` entries beside a usable `GET` — where descriptor validation conservatively blocks that fallback and the manifest cannot see the distinction — generate with `--no-derived-head` for explicit rows only; the mode is recorded in the generated file header, so `--check` must pass the same flag. A bare `route()` descriptor is the contract `ALL` entry, and the manifest proves it (`kind: "lugas"` any-method row), so generation expands it to all seven verbs — declared once, no guessing. Native any-method rows (bare `Response`/handler/`{dir}`) and websocket rows (`transport: "websocket"` in the manifest) are reported as skipped instead of manufacturing HTTP leaves; connect to websocket routes with a websocket client. Non-final/embedded wildcard, reserved-segment, and other unrepresentable paths skip the same way; final-wildcard rows generate like explicit rows; `--strict` turns any skip into a failure. The generated file is ordinary checked-in code: the descriptor is still type-checked against `API` at the call site, so a stale file naming a removed route is a compile error even before `--check` runs. See `examples/reference-app/` for a committed generated descriptor.

Eden Treaty builds a Proxy tree from Elysia's app type without requiring a route list. Lugas offers similarly short call sites with plain, enumerable nodes and no Proxy or runtime discovery; the path/verb list it needs is generated from the manifest instead of declared twice. Both Lugas client styles use the same validator-agnostic Standard Schema contract and return the same status-discriminated results. Use the tree for selected groups of routes, not as a default for large APIs. With a hand-written inline descriptor, registering all routes in the 1,000-route fixture took 1.52× as many TypeScript instantiations as explicit calls for the same pairs, while measured stratified subsets of about a tenth of the contract were near or below explicit cost (0.79–1.00× across 25–1,000-route fixtures, one sample per cell) ([ADR-0039 measurements](./okf/decisions/0039-explicit-route-tree-facade.md#type-cost)). Importing a generated descriptor costs more: measured 1.23× at 100 of 1,000 routes selected, 1.39× at 250, 1.55× for all 896 representable routes ([ADR-0041](./okf/decisions/0041-generated-route-tree-descriptor.md)). Coverage share alone does not bound the cost — selection composition matters — so measure a large descriptor before adopting it. Prefer the explicit client for broad coverage.

## Headers: the declared schema is the only channel

Two consequences of that design bite real code (dogfood findings RF-4/RF-5):

**A route that declares a `headers` schema makes the options argument required.** The headers map is the only way to send headers, so the compiler insists you acknowledge it — even when every declared header is optional and you have nothing to send, the call needs an explicit empty object:

```ts
// Route declares headers: z.object({ cookie: z.string().optional() })
const r = await api.get("/me", { headers: {} }); // nothing to send — idiom, not noise
```

**The typed call has no input for undeclared headers.** This constraint applies to caller-supplied options, not headers the transport adds. The typed call owns `method`, `body`, and `headers`; passing those through platform options (`init`) throws `LUGAS_CLIENT_007` at the call site rather than silently contradicting the contract. This is deliberate strictness — an undeclared header is invisible to the route's contract and to every consumer of its types.

### Sending cookies

To forward a session cookie explicitly from server-side code, declare `cookie` in the route's header schema. A browser-managed cookie does not need a schema slot to travel on the wire.

```ts
// Route side
const cookieHeader = z.object({ cookie: z.string().optional() });
route({ headers: cookieHeader, before: [session], /* … */ });

// Client side (server runtimes) — forward the session cookie as a declared header
const me = await api.get("/me", { headers: { cookie: "session=…" } });
```

The client has **no built-in cookie jar**. The Bun example (`examples/realworld/client.ts`) reads the single session cookie from the login response and forwards only its `name=value` pair to the same API, not the `Set-Cookie` attributes.

In a browser, [`Cookie` is a forbidden request header](https://fetch.spec.whatwg.org/#forbidden-header-name). Let the browser attach eligible cookies. For the route above, a cross-origin call uses `api.get("/me", { headers: {}, init: { credentials: "include" } })`; the empty map does not clear the browser's jar. Cookie rules still apply, and the API must allow credentialed CORS for the caller to read the response. For browser WebSocket authentication, see [`websockets.md`](./websockets.md).

## The result type

Every call resolves to a **discriminated union per status** — the ok/error split carries the payload types your handler actually returns:

```ts
const result = await api.post("/invoices", { body: { amount: 125, currency: "USD" } });

if (result.ok) {
  result.status;  // 201 (the literal)
  result.data;    // the Jsonify'd success body — exactly what the wire carries
  result.response; // the native Response (headers, etc.)
} else {
  result.status;  // the literal error status (422, 401, …)
  result.error;   // the error body — e.g. the Problem Details fields
  result.response;
}
```

What `result.data` says is **wire truth**, derived from the server handler's `json()` body type: `Date` fields are `string`, non-finite numbers are `number | null`, possibly-dropped members are optional. See [`wire-honest-types.md`](./wire-honest-types.md) for the full model.

### Framework-generated failures in the union

The 1 MiB default parser budget and the JSON-schema `413` branch described here apply to the beta.9 candidate and `main`, not beta.8.

The union is not only handler and guard outcomes. Routes that **declare schemas** can be rejected by the framework before any handler runs, and those outcomes are part of the contract:

| Route declares… | Added to the union |
|---|---|
| any schema slot (`params`, `query`, `headers`, `body`) | `422` `VALIDATION_FAILED` |
| a `body` schema (JSON) | `415` `UNSUPPORTED_MEDIA_TYPE`, `400` `MALFORMED_JSON`, `413` `BODY_BUDGET_EXCEEDED` |
| a [`form()`](./uploads.md) body | `415` `UNSUPPORTED_MEDIA_TYPE`, `400` `MALFORMED_MULTIPART`, `413` `FORM_LIMIT_EXCEEDED`/`BODY_BUDGET_EXCEEDED` (Problem body) |

Each failure branch carries the Problem Details document the framework emits (`code` is the literal failure kind, `issues` the normalized validation issues). Routes that declare no schemas gain nothing.

Two honest boundaries:

- **413 is in the union for JSON-schema routes.** A framework-parsed body always has an effective [parser budget](./body-limits.md) (route `budget`, app `bodyBudget`, or the 1 MiB default), so budget rejection is a declared-capability outcome; only the budget value is runtime configuration. As with multipart, the payload is absentable because Bun's transport ceiling can bare-413 first.
- **The transport ceiling can bare-413 `form()` routes too.** Lugas-level 413s (`FORM_LIMIT_EXCEEDED`, `BODY_BUDGET_EXCEEDED`) always carry a Problem body, but Bun's `maxRequestBodySize` can reject the same request before the framework sees it — empty body, no Problem document. The multipart `413` branch therefore types its payload as **absentable** (`…ProblemBody | undefined`): narrow before reading Problem fields, and never assume `status: 413` alone identifies the rejection's origin. The decoder never manufactures a body. That rejection is Bun's alone, so it carries no CORS headers either — a cross-origin browser caller cannot read it and gets a failed request rather than a `413`.

### Multipart uploads through the typed client

Routes whose body is [`form()`](./uploads.md) take a `formBody()` wrapper — the explicit runtime discriminator that selects the multipart encoder (the contract is erased at dispatch, so generics alone cannot pick the encoder):

```ts
import { formBody } from "lugas/client";

const res = await api.post("/upload", {
  body: formBody({
    note: "quarterly report",
    attachments: [new File([bytes], "q3.pdf", { type: "application/pdf" }), new File([bytes], "q4.pdf")],
  }),
});
if (res.ok) res.data;          // the handler's typed json() body
if (!res.ok) res.error?.code;  // undefined for a bare transport 413
```

- Native `File`/`Blob` values are preserved as parts; scalars stringify; a flat array sends one part per element under the same field name (nested arrays are rejected).
- The **platform generates the boundary**: the client never sets `content-type`, and a caller-supplied content type is a conflict (`LUGAS_CLIENT_008`).
- Cancellation and every other platform option behave exactly as on JSON calls.

## Passkey ceremonies in the browser

The server passkey manager (see [cookies](./cookies.md#passkey-login-adr-0045))
speaks JSON with base64url strings; `navigator.credentials.create/get`
speaks `ArrayBuffer`s. Four helpers from `lugas/client` convert both
directions, so the ceremony needs no hand-rolled base64url code:

```ts
import {
  passkeyAuthenticationOptions,
  passkeyAuthenticationResponse,
  passkeyRegistrationOptions,
  passkeyRegistrationResponse,
} from "lugas/client";

// optionsJson is the `options` object the server returned as JSON.
const created = await navigator.credentials.create({
  publicKey: passkeyRegistrationOptions(optionsJson),
});
const registration = passkeyRegistrationResponse(created); // POST to verify

const asserted = await navigator.credentials.get({
  publicKey: passkeyAuthenticationOptions(optionsJson),
});
const authentication = passkeyAuthenticationResponse(asserted); // POST to verify
```

Conversion is fail-closed (`LUGAS_PASSKEY_CLIENT_001`): malformed or
non-canonical base64url, a challenge under 16 bytes, a user id over
64 bytes, unknown option keys, and credential objects whose `id` does
not match `rawId` all throw instead of producing a half-converted
ceremony. Unknown keys are rejected rather than dropped, so a future
server field (for example WebAuthn `extensions`) fails loudly until the
helper learns it. Transports come from `response.getTransports()` when
the browser provides it; a null `userHandle` is preserved as null.
The helpers are browser-safe with no Bun APIs and no runtime import of
the server passkey manager.

## Error classes

The client's own failures are typed classes, distinct from HTTP failures:

| Class | Raised when |
|---|---|
| `ClientPathError` | A path template is malformed or params are missing/mismatched at call time. |
| `ClientQueryError` | Query serialization fails (bad values). |
| `ClientRequestError` | The transport itself fails (network error, invalid request). |
| `ClientDecodeError` | The response body cannot be parsed per the media-type policy. |

These cover *client-side* faults. An HTTP error response (`4xx`/`5xx`) is **not** an exception — it is the `ok: false` branch. Redaction and parsing rules for error bodies are specified in [`client-error-semantics.md`](./client-error-semantics.md).

## Bun server-side sessions (`lugas/client/bun`)

**Availability:** `main` only (unreleased); the subpath is absent from the beta.9 candidate and beta.8.

`lugas/client` itself is platform-neutral. When the caller runs on Bun and
needs an isolated connection pool, a proxy, or per-session TLS settings, opt
in explicitly with `bunFetchSession()` from `lugas/client/bun` (minimum Bun
**1.4.3** within the [supported range](./compatibility.md#feature-floors);
primary Bun **1.5.0**)
and hand its `fetch` to `createClient`:

```ts
import { createClient } from "lugas/client";
import { bunFetchSession } from "lugas/client/bun";

const session = bunFetchSession({
  keepAlive: { idleTimeout: 30, maxIdleSockets: 16 },
  // proxy: { url: "http://127.0.0.1:3128" },
  // tls: { ca: caPem },
});
const client = createClient({ baseUrl: "https://api.example.com", fetch: session.fetch });
// On shutdown: session.close(); — drops idle sockets, session stays usable.
```

Sessions never share connections with plain `fetch` or each other. If
`Bun.FetchSession` is unavailable (older Bun, non-Bun runtime),
`bunFetchSession()` throws instead of silently falling back to the global
fetch, so pool/proxy/TLS isolation is never quietly lost. The browser
artifact (`lugas/client/browser`) does not include this subpath.

Validation is split, deliberately: Lugas checks the options shape it
owns (`keepAlive` bounds, `proxy` URL, non-empty `unix`) and throws a
`bunFetchSession():` diagnostic for those before any request. `tls`
fields and any other keys are passed through to the native
`Bun.FetchSession` constructor — their validation is Bun's, so
malformed values there surface as native errors, not Lugas
diagnostics.

## Bundling a git dependency

For a [git pin](./getting-started.md#git-dependency-unreleased-main) containing
the #607 fix, use the same `import { createClient } from "lugas/client"` as
above. Run `vite build` with Vite 8's default client settings. Vite selects
the `browser` export and transpiles `src/client/index.ts` from the dependency.
No alias, `bun` resolver condition or install-time build is needed. Keep
server contracts as `import type` and `lugas/client/bun` out of browser code.

For `tsc`, use the [Bun condition](./getting-started.md#type-checking).
That setting affects type checking, not Vite's resolver. A bundler that
doesn't select `browser` or can't transpile TypeScript dependencies should
use a release package for compiled JavaScript. Git pins do not include the
standalone `lugas/client/browser` asset.

## Running in the browser without a bundler

The package ships a prebuilt browser ESM artifact under `lugas/client/browser` (`build/lugas-client.esm.js`). The `.ts` sources remain the only type source of truth. Three arrangements are documented in [getting started](./getting-started.md#using-the-client-without-a-build-step): same-origin asset serving, an import map, or your existing bundler.

## SSE and streaming

The client's typed methods cover request/response routes. Server-Sent Events endpoints ([`sse.md`](./sse.md)) are consumed with the platform's `EventSource` — Lugas does not wrap streams into the typed-result union.

## Where next

- [Client error semantics](./client-error-semantics.md) — media-type policy, body parsing, redaction.
- [Testing](./testing.md) — the test server exposes this same real client against your app.
- [Responses](./responses.md) — how handler status/body pairs shape the union you consume.
