/**
 * Agent documentation generator (M4-015).
 *
 * Generates `llms-full.txt` (complete public API reference) and
 * `skills/lugas/SKILL.md` (task recipes for coding agents).
 *
 * Usage: bun run scripts/generate-agent-docs.ts [--check]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const check = process.argv.includes("--check");

const FRAMEWORK_VERSION = JSON.parse(
  readFileSync(resolve(ROOT, "package.json"), "utf8"),
).version as string;

const LLM_FULL = `# Lugas — Full Agent Reference

Version: ${FRAMEWORK_VERSION}

## Purpose

Lugas is a Bun-native HTTP framework with derived types, Standard Schema
validation, ordered guards, and a typed client. Shipped feature surface also
includes cookies, WebSockets, secure headers/health, multipart uploads,
telemetry hooks, compression/ETag, rate limiting, CORS, SSE, structured
logging, OpenAPI 3.1 generation, and a Drizzle adapter.

## Non-negotiable constraints

- No custom router — uses Bun's native route matching.
- No Eden or Elysia dependency.
- Runtime facts and compile-time contract are separate systems.
- Public API is small, explicit, object-based, and statically searchable.

## Server API: defineApp + route

\`\`\`ts
import { defineApp, guard, json, route } from "lugas";
import { z } from "zod";

const authGuard = guard({
  name: "auth",
  handler: ({ request }) => (request.headers.get("authorization") ? {} : json(401, { error: "unauthorized" })),
});

const app = defineApp({
  routes: {
    "/users/:id": {
      GET: route({
        params: z.object({ id: z.string() }),
        query: z.object({ verbose: z.boolean().optional() }),
        handler: ({ params }) => json(200, { id: params.id }),
      }),
    },
    "/users": {
      POST: route({
        body: z.object({ name: z.string() }),
        before: [authGuard],
        handler: ({ body }) => json(201, { created: true, name: body.name }),
      }),
    },
  },
});

export default app;
\`\`\`

## Validation (Standard Schema v1)

Use zod or valibot on any of the four slots:

\`\`\`ts
import { json, route } from "lugas";
import { z } from "zod";

export const validated = route({
  params: z.object({ id: z.coerce.number() }), // transformed output
  query: z.object({ q: z.string().optional() }),
  headers: z.object({ authorization: z.string() }),
  body: z.object({ name: z.string(), tags: z.array(z.string()).optional() }),
  // params.id is number; query.q is string | undefined
  handler: ({ params }) => json(200, { id: params.id }),
});
\`\`\`

## Guards

Ordered guards short-circuit with a Response or pass enrichment objects:

\`\`\`ts
import { guard, json } from "lugas";

export const auth = guard({
  name: "auth",
  handler: () => json(401, { error: "unauthorized" }), // short-circuit
});

export const enrich = guard({
  name: "enrich",
  handler: () => ({ user: { id: "u1" } }), // merged into ctx
});
\`\`\`

Guards run in declaration order. Later guards cannot silently shadow earlier
keys with different types (compile-time never).

Route idle policy: \`idleTimeoutSeconds\` (0–255); 0 disables.

## Feature surface (one-paragraph index; each has a docs page)

- Cookies: \`parseCookies(request)\` returns a null-prototype dictionary, even when empty.
  \`cookie(name, value, attrs)\` serializes Set-Cookie entries with strict attribute validation
  (LUGAS_COOKIE_001/002). Host-only session recipe: docs/cookies.md.
- WebSockets: \`websocket({ before?, params?, query?, headers?, message, open?, close?, drain? })\`
  route kind; guards short-circuit the upgrade; shutdown closes with 1001. docs/websockets.md.
  Unreleased: \`app.serve({ websocket: { idleTimeout, maxPayloadLength } })\` sets listener limits
  (\`WebSocketServeOptions\`); callbacks stay on routes.
- Browser origin guards (Unreleased, not in published beta): \`csrfGuard({ trustedOrigins })\` checks unsafe requests and accepts a
  single absolute HTTP(S) \`Referer\` with an exact serialized origin only when \`Origin\` is
  absent. \`websocketOriginGuard({ trustedOrigins })\` always requires an exact \`Origin\` before
  upgrade. Both snapshot unique serialized HTTP(S) origins without wildcards (LUGAS_ORIGIN_001
  on invalid config), reject with 403 Problem Details, and are independent of auth and CORS.
  docs/cookies.md, docs/websockets.md.
- Production: \`defineApp({ secureHeaders })\` (nosniff, X-Frame-Options DENY, CSP opt-in)
  and \`defineApp({ health })\` (/health liveness, /ready readiness over the init gate). docs/production.md.
- Uploads: \`form({ maxFields?, maxFiles?, maxFileSize? })\` body descriptor; native FormData
  values; over-budget → 413, malformed → 400. docs/uploads.md.
- Telemetry: \`defineApp({ telemetry: { onRequestStart, onRequestEnd } })\` scalar-only events;
  OpenTelemetry recipe in docs/telemetry.md.
- Compression/ETag: \`defineApp({ compression })\` gzip/deflate negotiation; brotli (\`br\`) explicit opt-in via encodings is Unreleased (not in published beta);
  \`defineApp({ etag })\` SHA-1 validators with If-None-Match → 304. docs/compression.md.
- Rate limiting: \`rateLimit({ limit, windowMs, store, key?, keyPrefix?, message? })\` guard;
  under limit enriches \`ctx.rateLimit\`; over limit short-circuits 429 with Retry-After and
  RateLimit-* headers; storage is application-owned (\`get\`/\`increment\`), reference store
  \`createMemoryRateLimitStore()\`. docs/rate-limit.md.
- CORS: \`defineApp({ cors })\` fail-closed origin policy. docs/cors.md.
- SSE: \`sse({ start(writer) {...} })\` route helper with deterministic cleanup. docs/sse.md.
- Logging: \`defineApp({ logging })\` sink contract, x-request-id, access log. docs/logging.md.
- OpenAPI: \`defineApp({ openapi })\` generated OpenAPI 3.1 at /openapi.json + opt-in Scalar UI. docs/openapi.md.
- Drizzle: \`drizzleService({ db })\` from lugas/drizzle. docs/drizzle.md.
- Passkeys: \`createPasskeyManager({ rpId, rpName, origins, challengeStore })\`
  verifies WebAuthn registration/authentication (ES256/EdDSA/RS256,
  single-use server-bound challenges, counter clone detection;
  LUGAS_PASSKEY_001). Browser conversion helpers
  \`passkeyRegistrationOptions\`/\`passkeyAuthenticationOptions\` (server
  options JSON base64url -> navigator.credentials ArrayBuffers) and
  \`passkeyRegistrationResponse\`/\`passkeyAuthenticationResponse\`
  (credential -> verify wire JSON) ship in lugas/client, fail-closed
  LUGAS_PASSKEY_CLIENT_001. docs/cookies.md, docs/client.md.

## Responses

\`\`\`ts
import { empty, json, problem, redirect, text } from "lugas";

export const responses = [
  json(200, { data: "..." }), // application/json
  text(200, "hello"), // text/plain
  empty(204), // no content
  problem(404, { title: "Not found", code: "NOT_FOUND" }),
  redirect("/other"), // 302
];
\`\`\`

## Typed client

Client, testing, and manifest fences below import \`./app\` — the server
fence above saved as \`app.ts\` (\`export default app\`).

\`\`\`ts
import { createClient } from "lugas/client";
import type { AppContract } from "lugas";
import type app from "./app";

type API = AppContract<typeof app>;
const client = createClient<API>({ baseUrl: "https://api.example.com" });

// Path restrictions are compile-time enforced:
const res = await client.get("/users/:id", { params: { id: "42" }, query: { verbose: true } });
if (res.ok) console.log(res.data.id);
else console.log(res.status, res.error);
\`\`\`

Opt-in (Unreleased, not in published beta) \`routeTree(client, {...})\` from \`lugas/client\` binds selected path/verb pairs for dot autocomplete over the same client; \`lugas client-tree <entry> --only <path> --out <file>\` generates that descriptor from the manifest (declare routes once; \`--check <file>\` is the CI drift gate, ADR-0041). Bun-only \`bunFetchSession()\` from \`lugas/client/bun\` opts into keep-alive/TLS session options (throws rather than silently falling back).

## Test server helper

\`\`\`ts
import { createTestServer } from "lugas/testing";
import app from "./app";

const ts = createTestServer(app); // ephemeral port, typed .client included
const res = await ts.client.get("/users/:id", { params: { id: "42" } });
console.log(res.status);
await ts.stop(); // deterministic cleanup
\`\`\`

## Manifest inspection

\`\`\`ts
import app from "./app";

const manifest = app.manifest; // readonly lugas-manifest-v1 object
console.log(manifest.routes.length, manifest.modules);
\`\`\`

## CLI

\`\`\`bash
bun run src/cli/main.ts routes ./src/app.ts       # human-readable table
bun run src/cli/main.ts inspect ./src/app.ts      # JSON manifest to stdout
bun run src/cli/main.ts client-tree ./src/app.ts --out ./route-tree.generated.ts  # generated routeTree descriptor
\`\`\`

## Worktree workflow

\`\`\`bash
git worktree add .worktrees/<ISSUE-ID> -b agent/<ISSUE-ID>-<slug> main
# work in .worktrees/<ISSUE-ID>
git add -A && git commit && git push -u origin agent/<ISSUE-ID>-<slug>
gh pr create && gh pr merge --merge
git worktree remove .worktrees/<ISSUE-ID>
\`\`\`

## Diagnostic codes

| Code | Raised by | Meaning |
|---|---|---|
| LUGAS_CLIENT_001–005 | path | missing/extra/invalid/ambiguous/template |
| LUGAS_CLIENT_006 | query | query value policy violation |
| LUGAS_CLIENT_007–009 | request | ownership/content-type/header validation |
| LUGAS_CLIENT_010 | decode | malformed declared JSON |
| LUGAS_APP_001–006 | defineApp | config validation |
| LUGAS_MODULE_001–005 | defineModule | module validation |
| LUGAS_ROUTE_001–005 | route() | descriptor validation |
| LUGAS_GUARD_001–004 | guard() | guard validation |
| LUGAS_ROUTES_001–004 | compose/serve | duplicate/unsupported/invalid paths |
| LUGAS_CORS_001–004 | defineApp | cors config/pipeline-bypass conflicts |
| LUGAS_SSE_001–002 | sse() | config / event input validation |
| LUGAS_LOG_001 | defineApp | logging config validation |
| LUGAS_OPENAPI_001–002 | defineApp | openapi config / path collisions |
| LUGAS_DRIZZLE_001–002 | drizzleService() | instance shape / closable client |
| LUGAS_COOKIE_001–002 | cookie() | name/value token / attribute combination |
| LUGAS_WS_001–003 | websocket()/serve | route config / option conflict / invalid limits |
| LUGAS_HEADERS_001 | defineApp | secureHeaders config |
| LUGAS_HEALTH_001–002 | defineApp | health config / path collision |
| LUGAS_FORM_001 | form() | limits config |
| LUGAS_TELEMETRY_001 | defineApp | telemetry config |
| LUGAS_COMPRESSION_001 / LUGAS_ETAG_001 | defineApp | compression / etag config |
| LUGAS_RATE_LIMIT_001 | rateLimit() | config validation |
| LUGAS_PASSKEY_001 | createPasskeyManager | config / ceremony verification |
| LUGAS_PASSKEY_CLIENT_001 | passkey client helpers | malformed options JSON / credential |

## Prohibited patterns

- Do NOT use Proxy for routing or method dispatch.
- Do NOT import server modules in client code.
- Do NOT use \`any\` at public boundaries.
- Do NOT add features not assigned to an issue.
- Do NOT weaken tests to make them pass.

## Current limitations

- macOS untested and unclaimed (matrix covers Linux x86-64, Linux arm64, Windows x64).
- \`.d.ts\` declarations deferred to release tooling.
- Opaque browser redirects not exercised.
`;

const SKILL_MD = `---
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

\`\`\`ts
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
\`\`\`

Notes: schemas are Standard Schema (zod/valibot) on any of
\`params/query/headers/body\`; transformed outputs (e.g.
\`z.coerce.number()\`) arrive transformed on ctx. Guards run in
\`before\` order. Typed client: \`createClient\`/\`routeTree\` from
\`lugas/client\` (see llms.txt). Passkeys: convert server
options/credential with the \`passkey*\` helpers from \`lugas/client\`;
never hand-roll base64url.

### Inspect routes

1. Run \`bun run src/cli/main.ts routes ./src/app.ts\` for human-readable table.
2. Run \`bun run src/cli/main.ts inspect ./src/app.ts\` for JSON manifest.

### Run tests

\`\`\`bash
bun run verify          # full gate: typecheck + test + docs + diff
bun test                # all tests
bun test tests/unit/    # unit only
\`\`\`

## Prohibited patterns

- Never use \`Proxy\` for routing or dispatch.
- Never import server modules in client code.
- Never use \`any\` at public API boundaries.
- Never return non-Response values from handlers (use \`json()\`, \`text()\`, etc.).

## Error codes

All framework diagnostics carry stable codes starting with \`LUGAS_\`.
See \`docs/diagnostics.md\` for the complete catalog.

## Key files to reference

- \`llms.txt\` / \`llms-full.txt\` — canonical snippets + full API index
- \`docs/examples.md\`, \`docs/client-error-semantics.md\`, \`docs/diagnostics.md\`
- Per-feature: \`docs/{cookies,websockets,production,uploads,telemetry,compression,rate-limit,cors,sse,logging,openapi,drizzle}.md\`
- \`examples/{basic,validation,auth}/\`, \`tests/conformance/\`
`;

if (check) {
  // Read-compare only: --check must never write (mirror generate-llms.ts).
  let committedFull: string, committedSkill: string;
  try {
    committedFull = readFileSync(resolve(ROOT, "llms-full.txt"), "utf8");
    committedSkill = readFileSync(resolve(ROOT, "skills/lugas/SKILL.md"), "utf8");
  } catch {
    console.error("agent docs missing — rerun without --check to generate");
    process.exit(1);
  }
  if (committedFull !== LLM_FULL || committedSkill !== SKILL_MD) {
    console.error("agent docs are STALE — rerun without --check to regenerate");
    process.exit(1);
  }
  console.log("agent docs up to date");
} else {
  writeFileSync(resolve(ROOT, "llms-full.txt"), LLM_FULL);
  mkdirSync(resolve(ROOT, "skills", "lugas"), { recursive: true });
  writeFileSync(resolve(ROOT, "skills", "lugas", "SKILL.md"), SKILL_MD);
  console.log(`generated llms-full.txt (${LLM_FULL.length} bytes)`);
  console.log(`generated skills/lugas/SKILL.md (${SKILL_MD.length} bytes)`);
}
