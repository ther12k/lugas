# Lugas Fullstack Reference (typed routeTree in the browser)

One Lugas app serves everything: the typed JSON API (`/api/notes`), the
SPA shell (`/` and `/app/*`, ADR-0037), and the browser bundle
(`/assets/browser.js`). The page calls the API through `routeTree` over
`AppContract<FullstackApp>` — Eden-like ease with an explicit descriptor:
no Proxy, no code generation, no validator lock-in (Zod here, any
Standard Schema works). Rename a route or a response field on the server
and `browser.ts` stops typechecking.

> **Demo-only notice:** notes are in-memory and unauthenticated. For the
> authenticated CRUD + OpenAPI reference, see `examples/reference-app/`.

## Files

| File | Purpose |
| --- | --- |
| `app.ts` | `createFullstackApp(distDir)` — notes API + SPA shell + bundle asset, secure headers, 16 KiB body budget |
| `browser.ts` | Browser entry: `createFullstackTree(origin)`, `runFullstackFlow(...)`, page wiring (textContent only) |
| `index.html` | SPA shell with the note form; loads `/assets/browser.js` |
| `build.ts` | `Bun.build` browser bundle + shell copy into `dist/` (gitignored) |
| `server.ts` | Builds the frontend, then serves page + API (loopback by default) |
| `fullstack.test.ts` | Builds into a temp dir; proves shell/bundle serving and the typed flow over loopback |

## Running

```bash
bun run examples/fullstack/server.ts   # http://127.0.0.1:3000
bun test examples/fullstack/fullstack.test.ts
```

Open the page, enter a title, submit. The flow creates a note (typed
body), fetches it by id (typed params), patches it done (params + body),
lists open notes (typed query), then shows typed error results — a
missing note is a `404` value and an empty title a `422` value, not
throws — and deletes the note (`204`).

## The typed client

```ts
import { createClient, routeTree } from "../../src/client/index";
import type { AppContract } from "../../src/index";
import type { FullstackApp } from "./app";

const tree = routeTree(createClient<AppContract<FullstackApp>>({ baseUrl: origin }), {
  "/api/notes": ["get", "post"],
  "/api/notes/:id": ["get", "patch", "delete"],
} as const);

const created = await tree.api.notes.post({ body: { title: "Hello" } });
if (created.ok) {
  const note = created.data.note; // typed response
  await tree.api.notes({ id: note.id }).patch({ body: { done: true } });
}
```

Only the routes in the descriptor are in the tree, so a large app can
ship a small selected subset to the browser (see the routeTree
type-cost matrix, #497). The descriptor is checked against the contract:
unknown paths and verbs are compile errors.
