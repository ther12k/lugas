/**
 * Browser entry for the fullstack reference. This file is bundled by
 * `build.ts` (Bun.build, target "browser") and served at
 * `/assets/browser.js`; the same module is imported by the test suite,
 * so the flow proven in tests is the code the page actually runs.
 *
 * `routeTree` over `AppContract<FullstackApp>`: path params, query,
 * body, response, and error results are all typed from the server
 * definition — rename a route or field on the server and this file
 * stops typechecking. Explicit descriptor, no Proxy, no codegen.
 */
import { createClient, routeTree, type ClientFetch } from "../../src/client/index";
import type { AppContract } from "../../src/index";
import type { FullstackApp, FullstackNote } from "./app";

export type FullstackApi = AppContract<FullstackApp>;

export function createFullstackTree(origin: string, customFetch?: ClientFetch) {
  const client = createClient<FullstackApi>(
    customFetch !== undefined ? { baseUrl: origin, fetch: customFetch } : { baseUrl: origin },
  );
  return routeTree(client, {
    "/api/notes": ["get", "post"],
    "/api/notes/:id": ["get", "patch", "delete"],
  } as const);
}

export type FullstackTree = ReturnType<typeof createFullstackTree>;

export type FullstackFlowSummary = {
  readonly created: FullstackNote;
  readonly fetchedTitle: string;
  readonly updatedDone: boolean;
  readonly openTotal: number;
  readonly missingStatus: number;
  readonly invalidStatus: number;
  readonly deletedStatus: number;
};

function assertOk(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Fullstack flow assertion failed: ${message}`);
}

/**
 * The exact flow the page runs on submit: create (body) -> fetch by id
 * (params) -> patch (params+body) -> list open notes (query) -> typed
 * error results for a missing note (404) and an invalid body (422,
 * cast past the compiler the way a stale deployed bundle would) ->
 * delete (204). Error branches are values, not throws.
 */
export async function runFullstackFlow(
  tree: FullstackTree,
  title: string,
): Promise<FullstackFlowSummary> {
  const created = await tree.api.notes.post({ body: { title } });
  assertOk(created.ok && created.status === 201, "POST /api/notes should return 201");
  const note = created.data.note;

  const fetched = await tree.api.notes({ id: note.id }).get();
  assertOk(fetched.ok, "GET /api/notes/:id should succeed");

  const updated = await tree.api.notes({ id: note.id }).patch({ body: { done: true } });
  assertOk(updated.ok && updated.data.note.done, "PATCH should mark the note done");

  const open = await tree.api.notes.get({ query: { done: "false" } });
  assertOk(open.ok, "GET /api/notes?done=false should succeed");

  const missing = await tree.api.notes({ id: `note_${crypto.randomUUID()}` }).get();
  assertOk(!missing.ok && missing.status === 404, "missing note should be a typed 404 result");

  const invalid = await tree.api.notes.post({
    body: { title: "" } as { title: string },
  });
  assertOk(!invalid.ok && invalid.status === 422, "empty title should be a typed 422 result");

  const deleted = await tree.api.notes({ id: note.id }).delete();
  assertOk(deleted.ok && deleted.status === 204, "DELETE should return 204");

  return {
    created: note,
    fetchedTitle: fetched.data.note.title,
    updatedDone: updated.data.note.done,
    openTotal: open.data.total ?? 0,
    missingStatus: missing.status ?? 0,
    invalidStatus: invalid.status ?? 0,
    deletedStatus: deleted.status ?? 0,
  };
}

// Page wiring — only in a real browser. Minimal structural DOM types so
// this file typechecks under the repo's non-DOM lib; user text is rendered
// with textContent, never innerHTML.
type PageElement = { textContent: string };
type PageInput = PageElement & { value: string };
type PageForm = PageElement & {
  addEventListener: (type: "submit", listener: (event: { preventDefault: () => void }) => void) => void;
};
type PageDocument = {
  querySelector: (selector: string) => PageElement | PageInput | PageForm | null;
};

const pageDocument = (globalThis as { document?: PageDocument }).document;
const pageLocation = (globalThis as { location?: { origin: string } }).location;
if (pageDocument !== undefined && pageLocation !== undefined) {
  const form = pageDocument.querySelector("#note-form") as PageForm | null;
  const input = pageDocument.querySelector("#note-title") as PageInput | null;
  const output = pageDocument.querySelector("#note-output");
  if (form !== null && input !== null && output !== null) {
    const tree = createFullstackTree(pageLocation.origin);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const title = input.value.trim();
      if (title === "") return;
      output.textContent = "Running typed flow…";
      runFullstackFlow(tree, title)
        .then((summary) => {
          output.textContent =
            `Created "${summary.fetchedTitle}" (${summary.created.id}), ` +
            `done=${summary.updatedDone}, open=${summary.openTotal}, ` +
            `missing=${summary.missingStatus}, invalid=${summary.invalidStatus}, ` +
            `deleted=${summary.deletedStatus}.`;
        })
        .catch((error: unknown) => {
          output.textContent = `Flow failed: ${error instanceof Error ? error.message : String(error)}`;
        });
    });
  }
}
