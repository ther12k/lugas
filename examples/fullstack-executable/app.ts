/**
 * Fullstack single-executable proof (#518): one Lugas app serving the
 * typed JSON API (`/api/notes`, SQLite-persisted), the SPA shell (`/`,
 * `/app/*`, ADR-0037), and one content-hashed browser bundle
 * (`/assets/browser-<hash>.js`, immutable caching) — the exact shape
 * `scripts/build-aot-example.ts fullstack-executable` embeds into a
 * single Bun 1.5 AOT binary.
 *
 * Production posture exercised here, all framework opt-ins:
 * - `secureHeaders` with an explicit same-origin CSP (no inline script,
 *   no external origin) on shell, asset, API, health, and errors alike.
 * - `health: true` — GET /health (liveness) and GET /ready (readiness,
 *   200 only after the store service init ping settles). A store that
 *   cannot even open (bad DB_PATH, permissions) is a fatal startup
 *   error before listen — the process exits instead of serving; the
 *   503 readiness state covers an opened store whose ping fails.
 * - `logging` access entries + request ids: scalar-only fields by
 *   construction, so Authorization/Cookie/body/query values can never
 *   reach the sink (redaction proof in the tests and the AOT smoke).
 * - Redacted `onError`/`notFound` Problem Details: API misses are JSON
 *   404, never the SPA shell; unexpected throws are a fixed 500 shape
 *   with no message, stack, or input echo.
 *
 * DEMO ONLY: notes are unauthenticated. Loopback bind by default.
 */
import { z } from "zod";
import { defineApp, empty, json, problem, route, service } from "../../src/index";
import type { LogSink } from "../../src/index";
import { NoteStore, type ExecutableNote } from "./store";

export type { ExecutableNote };

const createNoteBody = z.object({
  title: z.string().trim().min(1, "Title is required").max(120),
});
const updateNoteBody = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    done: z.boolean().optional(),
  })
  .refine((v) => v.title !== undefined || v.done !== undefined, {
    message: "Provide title and/or done",
  });
const noteParams = z.object({ id: z.string().regex(/^note_[0-9a-f-]{36}$/i) });
const listQuery = z.object({
  done: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

/** Same-origin only: the shell loads exactly one hashed module script. */
export const EXECUTABLE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; connect-src 'self'; object-src 'none'; " +
  "base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

export type ExecutableAppOptions = {
  /** SQLite file path (relative to CWD) or ":memory:". */
  readonly dbPath: string;
  /** Filesystem/embedded path of the built SPA shell (`index.html`). */
  readonly shellPath: string;
  /** Public URL of the hashed bundle, e.g. `/assets/browser-a1b2c3.js`. */
  readonly assetUrlPath: string;
  /** Filesystem/embedded path of the hashed bundle file. */
  readonly assetPath: string;
  /** Access-log sink; defaults to one JSON line per entry on stdout. */
  readonly logSink?: LogSink;
};

function noteNotFound() {
  return problem(404, {
    type: "urn:lugas:fullstack-executable:note-not-found",
    title: "Not Found",
    status: 404,
    detail: "Note not found.",
    code: "NOTE_NOT_FOUND",
  });
}

export function createExecutableApp(options: ExecutableAppOptions) {
  const store = new NoteStore(options.dbPath);

  const app = defineApp({
    secureHeaders: { contentSecurityPolicy: EXECUTABLE_CSP },
    health: true,
    bodyBudget: 16 * 1024,
    logging: {
      access: true,
      requestIds: true,
      ...(options.logSink !== undefined ? { sink: options.logSink } : {}),
    },
    services: {
      // Lifecycle-owned store: init proves the database answers before
      // readiness flips to 200; dispose closes it after drain so WAL
      // checkpoints cleanly on SIGTERM.
      store: service({
        name: "notes-store",
        value: store,
        init: (value) => {
          if (!value.ping()) throw new Error("notes store failed readiness ping");
        },
        dispose: (value) => value.close(),
      }),
    },
    assets: {
      files: {
        [options.assetUrlPath]: {
          path: options.assetPath,
          // Content-hashed URL: the bytes at this URL never change.
          cacheControl: "public, max-age=31536000, immutable",
        },
      },
    },
    spa: { shell: options.shellPath, navigations: ["/", "/app/*"] },
    routes: {
      "/api/notes": {
        GET: route({
          query: listQuery,
          handler: (ctx) => {
            const notes = store.list(ctx.query.done);
            return json(200, { notes, total: notes.length });
          },
        }),
        POST: route({
          body: createNoteBody,
          handler: (ctx) => json(201, { note: store.create(ctx.body.title) }),
        }),
      },
      "/api/notes/:id": {
        GET: route({
          params: noteParams,
          handler: (ctx) => {
            const note = store.get(ctx.params.id);
            return note === undefined ? noteNotFound() : json(200, { note });
          },
        }),
        PATCH: route({
          params: noteParams,
          body: updateNoteBody,
          handler: (ctx) => {
            const note = store.update(ctx.params.id, ctx.body);
            return note === undefined ? noteNotFound() : json(200, { note });
          },
        }),
        DELETE: route({
          params: noteParams,
          handler: (ctx) => (store.delete(ctx.params.id) ? empty(204) : noteNotFound()),
        }),
      },
    },
    // Every non-navigation miss — including /api/* with an HTML Accept
    // header — is JSON Problem Details, never the SPA shell.
    notFound: () =>
      problem(404, {
        type: "urn:lugas:fullstack-executable:not-found",
        title: "Not Found",
        status: 404,
        detail: "The requested endpoint does not exist.",
        code: "NOT_FOUND",
      }),
    // Fixed redacted shape: no error message, stack, or input echo.
    onError: () =>
      problem(500, {
        type: "urn:lugas:fullstack-executable:internal-error",
        title: "Internal Server Error",
        status: 500,
        detail: "An unexpected internal error occurred.",
        code: "INTERNAL_ERROR",
      }),
  });

  return { app, store };
}

export type ExecutableApp = ReturnType<typeof createExecutableApp>["app"];
