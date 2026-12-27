/**
 * Shared serve entrypoint for the fullstack-executable proof, used by
 * both the dev server (`server.ts`, frontend built on disk) and the
 * AOT binary (frontend embedded via `with { type: "file" }` imports in
 * the generated entry). One code path, so the binary smoke exercises
 * exactly what a developer runs.
 *
 * Environment:
 *   PORT     listen port, default 3000 (0 = ephemeral, used by smoke)
 *   HOST     bind host, default 127.0.0.1 (loopback; opt in explicitly)
 *   DB_PATH  SQLite file, default ./lugas-notes.db relative to CWD
 */
import { createExecutableApp } from "./app";

export type ExecutableServerOptions = {
  readonly shellPath: string;
  readonly assetUrlPath: string;
  readonly assetPath: string;
};

/**
 * The executable must never silently run on volatile storage: an empty
 * or whitespace `DB_PATH` (or an explicit `:memory:`) would make SQLite
 * open an in-memory database that answers /ready 200, accepts notes,
 * and loses them all on restart. Reject it at startup instead.
 * (`:memory:` stays available to unit tests via NoteStore directly.)
 */
export function parseDbPath(raw: string | undefined): string {
  if (raw === undefined) return "./lugas-notes.db";
  if (raw.trim() === "" || raw.trim() === ":memory:") {
    throw new Error(
      "DB_PATH must be a persistent SQLite file path; empty and :memory: are refused " +
        "so notes cannot be silently lost on restart",
    );
  }
  return raw;
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return 3000;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`PORT must be an integer in 0..65535, got ${JSON.stringify(raw)}`);
  }
  return port;
}

export function startExecutableServer(options: ExecutableServerOptions) {
  const port = parsePort(process.env.PORT);
  const hostname = process.env.HOST ?? "127.0.0.1";
  const dbPath = parseDbPath(process.env.DB_PATH);

  const { app } = createExecutableApp({
    dbPath,
    shellPath: options.shellPath,
    assetUrlPath: options.assetUrlPath,
    assetPath: options.assetPath,
  });
  const server = app.serve({ port, hostname, shutdown: { signals: true } });

  console.log(`Lugas fullstack executable listening on ${server.url}`);
  console.log(`  Page:   ${server.url} (SPA shell, hashed routeTree bundle ${options.assetUrlPath})`);
  console.log(`  API:    ${server.url}api/notes (SQLite at ${dbPath})`);
  console.log(`  Health: ${server.url}health  Ready: ${server.url}ready`);
  console.log("  Note: demo notes are unauthenticated; keep HOST loopback or put auth in front.");
  return server;
}
