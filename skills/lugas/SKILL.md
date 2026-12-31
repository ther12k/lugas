---
name: lugas
description: Bun-native HTTP framework with typed contract, Standard Schema validation, ordered guards, and discriminated client results.
---

# Lugas Framework Skill

## When to use this skill

Use when creating HTTP servers, REST APIs, or type-safe clients on Bun.
Lugas provides compile-time path restrictions, schema-derived context types,
and runtime manifest truth.

## Canonical recipe (compile-tested)

Route + validation + guard + test in one file. This fence is verified
verbatim against a fixture the root typecheck compiles — copy it as-is.

```ts
import { defineApp, guard, json, route } from "lugas";
import { createTestServer } from "lugas/testing";
import { z } from "zod";

// Guard: Response short-circuits, object enriches ctx. DEMO token
// check only — replace with real token verification in production.
const auth = guard({
  name: "auth",
  handler: ({ request }) =>
    request.headers.get("authorization") === "Bearer token" ? { userId: "u1" } : json(401, { error: "unauthorized" }),
});

const app = defineApp({
  routes: {
    "/users": {
      POST: route({
        headers: z.object({ authorization: z.string() }),
        body: z.object({ name: z.string() }),
        before: [auth],
        handler: ({ body, userId }) => json(201, { id: userId, name: body.name }),
      }),
    },
  },
});

// Test: ephemeral server, typed client, always stop in finally.
const ts = createTestServer(app);
try {
  const res = await ts.client.post("/users", {
    headers: { authorization: "Bearer token" },
    body: { name: "Ada" },
  });
  console.log(res.status); // 201
} finally {
  await ts.stop();
}
```

Notes: schemas are Standard Schema (zod/valibot) on any of
`params/query/headers/body`; transformed outputs (e.g.
`z.coerce.number()`) arrive transformed on ctx. Guards run in
`before` order. Typed client: `createClient`/`routeTree` from
`lugas/client` (see llms.txt). Passkey ceremonies: server
`createPasskeyManager` options JSON converts with
`passkeyRegistrationOptions`/`passkeyAuthenticationOptions` from
`lugas/client` before `navigator.credentials.create/get`, and the
credential converts back with
`passkeyRegistrationResponse`/`passkeyAuthenticationResponse` for the
verify call — never hand-roll base64url conversion.

### Inspect routes

1. Run `bun run src/cli/main.ts routes ./src/app.ts` for human-readable table.
2. Run `bun run src/cli/main.ts inspect ./src/app.ts` for JSON manifest.

### Run tests

```bash
bun run verify          # full gate: typecheck + test + docs + diff
bun test                # all tests
bun test tests/unit/    # unit only
```

## Prohibited patterns

- Never use `Proxy` for routing or dispatch.
- Never import server modules in client code.
- Never use `any` at public API boundaries.
- Never return non-Response values from handlers (use `json()`, `text()`, etc.).

## Error codes

All framework diagnostics carry stable codes starting with `LUGAS_`.
See `docs/diagnostics.md` for the complete catalog.

## Key files to reference

- `llms.txt` / `llms-full.txt` — canonical snippets + full API index
- `docs/examples.md`, `docs/client-error-semantics.md`, `docs/diagnostics.md`
- Per-feature: `docs/{cookies,websockets,production,uploads,telemetry,compression,rate-limit,cors,sse,logging,openapi,drizzle}.md`
- `examples/{basic,validation,auth}/`, `tests/conformance/`
