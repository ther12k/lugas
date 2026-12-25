/**
 * Serve entrypoint for the fullstack reference.
 *
 * Run:
 *   bun run examples/fullstack/server.ts
 *   PORT=4000 bun run examples/fullstack/server.ts
 *   HOST=0.0.0.0 only when external access is explicitly wanted
 *   (demo notes are in-memory and unauthenticated).
 *
 * Builds the browser bundle first, then serves page + API from one app.
 */
import { createFullstackApp } from "./app";
import { buildFullstackFrontend } from "./build";

const built = await buildFullstackFrontend();
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "127.0.0.1";
const server = createFullstackApp().serve({
  port,
  hostname,
  shutdown: { signals: true },
});

console.log(`Lugas fullstack reference listening on ${server.url}`);
console.log(`  Page:   ${server.url} (SPA shell, typed routeTree client)`);
console.log(`  API:    ${server.url}api/notes`);
console.log(`  Bundle: ${built.bundle} (${built.bundleBytes} bytes)`);
console.log("  Note: notes are in-memory demo state, no auth.");
