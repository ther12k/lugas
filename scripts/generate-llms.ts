/**
 * Deterministic llms.txt generator (M4-014; hardened M10-001).
 *
 * Produces a machine-oriented index of the framework: purpose, canonical
 * API, key constraints, and documentation links. The doc-page inventory is
 * derived from docs/*.md on disk at generation time — the inventory cannot
 * silently drift from the shipped pages, and `--check` fails the gate when
 * it would.
 *
 * Usage: bun run scripts/generate-llms.ts [--check]
 *   --check  exits 1 if llms.txt is stale (enforced by `bun run verify` via
 *            scripts/verify.ts)
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const OUTPUT = resolve(ROOT, "llms.txt");
const DOCS_DIR = resolve(ROOT, "docs");

/** Governance/internal records that are not agent-facing guide pages. */
const NON_GUIDE_PAGES = new Set([
  "SOURCE-BASELINE.md",
  "THIRD_PARTY_NOTICES.md",
  "open-decisions.md",
  "security-test-matrix.md",
  "stable-dossier.md",
]);

/** One-line summaries for guide pages (order follows docs listing). */
const PAGE_SUMMARIES: Record<string, string> = {
  "getting-started.md": "install, first app, core walkthrough",
  "routing.md": "paths, methods, modules",
  "validation.md": "Standard Schema validation slots",
  "guards.md": "ordered guards, enrichment, short-circuit",
  "responses.md": "response helpers, RFC 9457 errors",
  "services.md": "services, init gate, shutdown",
  "client.md": "typed client, per-status results",
  "testing.md": "createTestServer, bound client",
  "examples.md": "runnable examples",
  "cors.md": "fail-closed CORS policy",
  "sse.md": "sse() streaming helper",
  "websockets.md": "websocket() routes, close-1001",
  "cookies.md": "cookie primitives, auth interop",
  "logging.md": "logging sink, request IDs",
  "openapi.md": "OpenAPI 3.1 + Scalar",
  "drizzle.md": "Drizzle service adapter",
  "uploads.md": "form() multipart uploads",
  "telemetry.md": "telemetry hooks, OTel recipe",
  "compression.md": "gzip/deflate, ETag/304",
  "rate-limit.md": "rateLimit() guard, app-owned store",
  "wire-honest-types.md": "Jsonify wire truth",
  "design-principles.md": "design constraints",
  "choosing-lugas.md": "framework comparison",
  "api-reference.md": "public API reference",
  "diagnostics.md": "the LUGAS_* diagnostic code catalog",
  "manifest-v1.md": "frozen static route manifest schema",
  "client-error-semantics.md": "client error/redaction policy",
  "compatibility.md": "supported platforms",
  "roadmap.md": "shipped surface, stop-rule",
  "ai-agents.md": "agent surfaces, LLM recipes",
  "body-limits.md": "body budget and server ceiling semantics",
  "performance-gates.md": "perf budgets",
  "evidence-guide.md": "release evidence",
  "beta-compatibility-policy.md": "pre-1.0 compatibility promises",
  "toolchain.md": "verified toolchain versions",
  "repository-layout.md": "repository layout map",
  "migrate-from-elysia.md": "from Elysia",
  "migrate-from-raw-bun.md": "from raw Bun",
  "agent-workflow.md": "repository agent operating standard",
  "cli-security.md": "CLI security posture",
};

function pageInventory(): string {
  const pages = readdirSync(DOCS_DIR)
    .filter((f) => f.endsWith(".md") && !NON_GUIDE_PAGES.has(f))
    .sort();
  // Names only: summaries cost agent tokens on every read; the page
  // title/summary lives in the page itself. PAGE_SUMMARIES stays as the
  // curated guide-page registry checked below.
  for (const page of Object.keys(PAGE_SUMMARIES)) {
    if (!pages.includes(page)) throw new Error(`PAGE_SUMMARIES lists missing docs/${page}`);
  }
  const lines = pages.map((page) => `- docs/${page}`);
  return `## Documentation\n\n${lines.join("\n")}\n- examples/README.md`;
}

function buildContent(): string {
  return `# Lugas

A Bun-native HTTP framework with derived types, Standard Schema validation,
ordered guards, wire-honest JSON response types, and a typed client.

## Non-negotiable constraints

- No custom router — uses Bun's native route matching.
- No Eden or Elysia dependency.
- Runtime facts and compile-time contract are separate systems.
- Public API is small, explicit, object-based, and statically searchable.
- Zero production dependencies.

## Canonical server API

\`\`\`ts
import { defineApp, json, route } from "lugas";
import { z } from "zod";

const app = defineApp({
  routes: {
    "/users/:id": {
      GET: route({ params: z.object({ id: z.string() }), handler: ({ params }) => json(200, { id: params.id }) }),
    },
  },
});

export default app;
\`\`\`

Route idle policy: \`route({ idleTimeoutSeconds: 0..255, handler })\` applies via the receiving listener; 0 disables it.

## Canonical client API

\`\`\`ts
import { createClient, routeTree } from "lugas/client";
import type { AppContract } from "lugas";
import type app from "./app";

const client = createClient<AppContract<typeof app>>({ baseUrl: "http://localhost:3000" });
const api = routeTree(client, { "/users/:id": ["get"] } as const);
const result = await api.users({ id: "42" }).get();
if (result.ok) console.log(result.data.id); // { id: string }
\`\`\`

## Guard pattern

\`\`\`ts
import { guard, json } from "lugas";

export const authGuard = guard({
  name: "auth",
  handler: ({ request }) => (request.headers.get("authorization") ? {} : json(401, { error: "unauthorized" })),
});
\`\`\`

## Feature surface (shipped)

Standard Schema validation (Zod/Valibot); ordered guards with typed
enrichment; cookies (parseCookies/cookie); WebSockets (websocket()); secure
headers + health/ready; multipart uploads (form()); telemetry hooks;
compression/ETag (gzip/deflate, 304); rate limiting (rateLimit(), 429 +
Retry-After, application-owned store); CORS; SSE; structured logging;
OpenAPI 3.1 + Scalar; Drizzle adapter. Typed client outcome unions include
guard short-circuits (401/403, 429).

## Unreleased (not in published beta)

brotli opt-in; csrfGuard/websocketOriginGuard; routeTree() (\`lugas/client\`) + lugas client-tree generated descriptor (ADR-0041);
bunFetchSession() (\`lugas/client/bun\`); passkey ceremony conversion
helpers (\`lugas/client\`, fail-closed LUGAS_PASSKEY_CLIENT_001).
WebSocket limits: \`app.serve({ websocket: { idleTimeout, maxPayloadLength } })\`
per listener; keep callbacks on \`websocket()\` routes.

## Agent surfaces

- Machine-readable route surface: \`bunx lugas inspect ./app.ts\` (lugas-manifest-v1) or \`app.manifest\`.
- Tool-schema surface: \`defineApp({ openapi })\` → \`GET /openapi.json\` (OpenAPI 3.1).
- LLM token streaming: \`sse()\` routes forward model deltas; recipe in docs/ai-agents.md.
- MCP adapter: proposed (ADR-0031), parked; use openapi.json.

## Diagnostic codes

Stable codes \`LUGAS_CLIENT_001\`–\`LUGAS_CLIENT_010\` for client errors,
\`LUGAS_APP_001\`–\`LUGAS_ROUTES_004\` for startup/config errors,
\`LUGAS_RESPONSE_001\`–\`LUGAS_RESPONSE_005\` for typed response helpers, plus
per-feature codes (\`LUGAS_CORS_001\`–\`004\`, \`LUGAS_COOKIE_001\`–\`002\`,
\`LUGAS_WS_001\`–\`003\`, \`LUGAS_FORM_001\`, \`LUGAS_TELEMETRY_001\`,
\`LUGAS_COMPRESSION_001\`, \`LUGAS_ETAG_001\`, \`LUGAS_RATE_LIMIT_001\`, ...).
See docs/diagnostics.md.

${pageInventory()}
`;
}

if (process.argv.includes("--check")) {
  let current: string;
  try {
    current = readFileSync(OUTPUT, "utf8");
  } catch {
    console.error("llms.txt does not exist — run without --check to generate");
    process.exit(1);
  }
  const next = buildContent();
  if (current !== next) {
    console.error("llms.txt is STALE — run 'bun run scripts/generate-llms.ts' to regenerate");
    process.exit(1);
  }
  console.log("llms.txt is up to date");
} else {
  writeFileSync(OUTPUT, buildContent());
  console.log(`generated ${OUTPUT}`);
}
