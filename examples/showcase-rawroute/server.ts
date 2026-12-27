/**
 * Serve entrypoint for the showcase gateway.
 *
 *   bun run examples/showcase-rawroute/server.ts
 *   PORT=4000 SHOWCASE_API_KEY=sk-... SHOWCASE_BUDGET_TOKENS=50000 \
 *     bun run examples/showcase-rawroute/server.ts
 *
 * Binds loopback by default; HOST=0.0.0.0 only when external access is
 * explicitly wanted (demo key, in-memory ledger, mock upstream).
 * Prints `listening on <url>` so the AOT smoke can discover the
 * ephemeral port when PORT=0.
 */
import { createShowcaseApp, DEMO_KEY } from "./app";

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "127.0.0.1";
const apiKey = process.env.SHOWCASE_API_KEY ?? DEMO_KEY.key;
const budgetTokens = Number(process.env.SHOWCASE_BUDGET_TOKENS ?? DEMO_KEY.budgetTokens);

const app = createShowcaseApp({
  keys: [{ key: apiKey, id: apiKey === DEMO_KEY.key ? DEMO_KEY.id : "env", budgetTokens }],
});
const server = app.serve({ port, hostname, shutdown: { signals: true } });

console.log(`Lugas showcase gateway listening on ${server.url}`);
console.log(`  Models:  ${server.url}v1/models`);
console.log(`  Chat:    POST ${server.url}v1/chat/completions (mock upstream, SSE with stream:true)`);
console.log(`  Usage:   ${server.url}v1/usage`);
console.log(
  apiKey === DEMO_KEY.key
    ? "  Note: built-in demo API key in use (see README); set SHOWCASE_API_KEY to override. Showcase only, not RawRoute production."
    : "  Note: API key from SHOWCASE_API_KEY; ledger is in-memory. Showcase only, not RawRoute production.",
);
