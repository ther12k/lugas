/**
 * Dev serve entrypoint (not the binary): builds the hashed frontend
 * into `dist/` (gitignored), then serves page + API + SQLite from one
 * app. For the single-executable AOT build see
 * `bun run scripts/build-aot-example.ts fullstack-executable`.
 *
 * Run:
 *   bun run examples/fullstack-executable/server.ts
 *   PORT=4000 DB_PATH=./data/notes.db bun run examples/fullstack-executable/server.ts
 */
import { join } from "node:path";
import { buildExecutableFrontend } from "./build";
import { startExecutableServer } from "./server-core";

const built = await buildExecutableFrontend(join(import.meta.dir, "dist"));
startExecutableServer({
  shellPath: built.shellPath,
  assetUrlPath: built.assetUrlPath,
  assetPath: built.assetPath,
});
