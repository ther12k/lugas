/**
 * Browser entry for the fullstack-executable proof. Bundled by
 * `build.ts` (Bun.build, target "browser", content-hashed filename),
 * embedded into the single executable, and served at
 * `/assets/browser-<hash>.js`. The same module is imported by the test
 * suite, so the flow proven in tests is the code the page runs.
 *
 * `routeTree` over `AppContract<ExecutableApp>`: params, query, body,
 * response, and error results are typed from the server definition.
 * Unlike the in-memory fullstack reference, notes created here persist
 * in SQLite across executable restarts — the page lists what survived.
 */
import { createClient, routeTree, type ClientFetch } from "../../src/client/index";
import type { AppContract } from "../../src/index";
import type { ExecutableApp, ExecutableNote } from "./app";

export type ExecutableApi = AppContract<ExecutableApp>;

export function createExecutableTree(origin: string, customFetch?: ClientFetch) {
  const client = createClient<ExecutableApi>(
    customFetch !== undefined ? { baseUrl: origin, fetch: customFetch } : { baseUrl: origin },
  );
  return routeTree(client, {
    "/api/notes": ["get", "post"],
    "/api/notes/:id": ["get", "patch", "delete"],
  } as const);
}

export type ExecutableTree = ReturnType<typeof createExecutableTree>;

function assertOk(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Executable flow assertion failed: ${message}`);
}

/**
 * Create -> fetch by id -> patch done -> list. Deliberately does NOT
 * delete: the note must still be there after the executable restarts,
 * which is the persistence claim the AOT smoke verifies.
 */
export async function runExecutableFlow(
  tree: ExecutableTree,
  title: string,
): Promise<{ readonly created: ExecutableNote; readonly total: number }> {
  const created = await tree.api.notes.post({ body: { title } });
  assertOk(created.ok && created.status === 201, "POST /api/notes should return 201");
  const note = created.data.note;

  const fetched = await tree.api.notes({ id: note.id }).get();
  assertOk(fetched.ok && fetched.data.note.title === title, "GET by id should return the note");

  const updated = await tree.api.notes({ id: note.id }).patch({ body: { done: true } });
  assertOk(updated.ok && updated.data.note.done, "PATCH should mark the note done");

  const listed = await tree.api.notes.get({ query: { done: "true" } });
  assertOk(listed.ok, "GET /api/notes?done=true should succeed");

  return { created: updated.data.note, total: listed.data.total ?? 0 };
}

// Page wiring — only in a real browser. Minimal structural DOM types so
// this file typechecks under the repo's non-DOM lib; user text is
// rendered with textContent, never innerHTML.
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
  const list = pageDocument.querySelector("#note-list");
  if (form !== null && input !== null && output !== null && list !== null) {
    const tree = createExecutableTree(pageLocation.origin);

    // Generation guard: a slow earlier GET must never overwrite a
    // newer render (e.g. the initial list landing after a submit).
    let renderGeneration = 0;
    const renderList = async (): Promise<void> => {
      const generation = ++renderGeneration;
      const result = await tree.api.notes.get({ query: {} });
      if (generation !== renderGeneration) return;
      if (!result.ok) {
        list.textContent = `Could not load notes (status ${result.status}).`;
        return;
      }
      list.textContent =
        result.data.notes.length === 0
          ? "No notes yet. Notes persist in SQLite across restarts."
          : result.data.notes
              .map((note) => `${note.done ? "[done]" : "[open]"} ${note.title}`)
              .join("\n");
    };

    void renderList();
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const title = input.value.trim();
      if (title === "") return;
      output.textContent = "Saving note…";
      runExecutableFlow(tree, title)
        .then(async (summary) => {
          output.textContent =
            `Saved "${summary.created.title}" (${summary.created.id}), ` +
            `done=${summary.created.done}. Restart the executable — it stays.`;
          await renderList();
        })
        .catch((error: unknown) => {
          output.textContent = `Flow failed: ${error instanceof Error ? error.message : String(error)}`;
        });
    });
  }
}
