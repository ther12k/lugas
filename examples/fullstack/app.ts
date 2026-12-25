/**
 * Fullstack reference: one Lugas app serving a typed JSON API, the SPA
 * shell (ADR-0037), and the browser bundle built from `browser.ts`.
 * The browser calls the API through `routeTree` over `AppContract` of
 * this exact app type — Eden-like ease, explicit descriptor, no Proxy,
 * no code generation, validator stays bring-your-own (Zod here).
 *
 * DEMO ONLY: notes are in-memory and unauthenticated.
 */
import { join } from "node:path";
import { z } from "zod";
import { defineApp, empty, json, problem, route } from "../../src/index";

export type FullstackNote = {
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
};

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

function noteNotFound() {
  return problem(404, {
    type: "urn:lugas:fullstack:note-not-found",
    title: "Not Found",
    status: 404,
    detail: "Note not found.",
    code: "NOTE_NOT_FOUND",
  });
}

/**
 * `distDir` holds the built frontend: `index.html` (SPA shell) and
 * `browser.js` (bundle of `browser.ts`). Run `build.ts` to produce it;
 * tests build into a temp dir so the repo stays free of build output.
 */
export function createFullstackApp(distDir: string = join(import.meta.dir, "dist")) {
  const notes = new Map<string, FullstackNote>();

  return defineApp({
    secureHeaders: true,
    bodyBudget: 16 * 1024,
    assets: {
      files: {
        "/assets/browser.js": {
          path: join(distDir, "browser.js"),
          cacheControl: "no-cache",
        },
      },
    },
    spa: { shell: join(distDir, "index.html"), navigations: ["/", "/app/*"] },
    routes: {
      "/api/notes": {
        GET: route({
          query: listQuery,
          handler: (ctx) => {
            const all = [...notes.values()];
            const filtered =
              ctx.query.done === undefined ? all : all.filter((n) => n.done === ctx.query.done);
            return json(200, { notes: filtered, total: filtered.length });
          },
        }),
        POST: route({
          body: createNoteBody,
          handler: (ctx) => {
            const note: FullstackNote = {
              id: `note_${crypto.randomUUID()}`,
              title: ctx.body.title,
              done: false,
            };
            notes.set(note.id, note);
            return json(201, { note });
          },
        }),
      },
      "/api/notes/:id": {
        GET: route({
          params: noteParams,
          handler: (ctx) => {
            const note = notes.get(ctx.params.id);
            return note === undefined ? noteNotFound() : json(200, { note });
          },
        }),
        PATCH: route({
          params: noteParams,
          body: updateNoteBody,
          handler: (ctx) => {
            const note = notes.get(ctx.params.id);
            if (note === undefined) return noteNotFound();
            const updated: FullstackNote = {
              ...note,
              ...(ctx.body.title !== undefined ? { title: ctx.body.title } : {}),
              ...(ctx.body.done !== undefined ? { done: ctx.body.done } : {}),
            };
            notes.set(note.id, updated);
            return json(200, { note: updated });
          },
        }),
        DELETE: route({
          params: noteParams,
          handler: (ctx) => {
            return notes.delete(ctx.params.id) ? empty(204) : noteNotFound();
          },
        }),
      },
    },
    notFound: () =>
      problem(404, {
        type: "urn:lugas:fullstack:not-found",
        title: "Not Found",
        status: 404,
        detail: "The requested endpoint does not exist.",
        code: "NOT_FOUND",
      }),
  });
}

export type FullstackApp = ReturnType<typeof createFullstackApp>;
