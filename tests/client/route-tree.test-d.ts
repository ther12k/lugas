import { createClient, routeTree, type ClientCallResult, type RouteTree } from "../../src/client/index";
import type { TypedResponse } from "../../src/core/response";
import type { MatrixAPI } from "./fixtures";

type API = MatrixAPI & {
  "/": { ALL: { responses: TypedResponse<200, { root: true }> } };
  "/m/recent": { GET: { responses: TypedResponse<200, { recent: true }> } };
  "/m/:id/notes/:noteId": { GET: { responses: TypedResponse<200, { content: string }> } };
  "/hidden": MatrixAPI["/plain"];
};

declare const client: ReturnType<typeof createClient<API>>;
const descriptor = {
  "/": ["head"],
  "/plain": ["get"],
  "/m/:id": ["get", "post"],
  "/m/recent": ["get"],
  "/m/:id/notes/:noteId": ["get"],
} as const;
const api: RouteTree<API, typeof descriptor> = routeTree(client, descriptor);

async function calls() {
  const root = await api.head();
  const rootStatus: 200 = root.status;
  const recent = await api.m.recent.get();
  const recentBody: true = recent.data.recent;
  const item = api.m({ id: "1" });
  const note = await item.notes({ noteId: "2" }).get();
  const content: string = note.data.content;
  await item.get({ query: { q: "notes", tag: ["a", "b"] }, init: { cache: "no-store" } });
  const created = await item.post({ headers: { authorization: "Bearer token" }, body: { name: "note" } });
  if (created.ok) {
    const status: 201 = created.status;
    const value: boolean = created.data.created;
    void [status, value];
  }
  const result: ClientCallResult<API, "/plain", "GET"> = await api.plain.get();
  if (result.status === 503) {
    const nope: boolean = result.error.nope;
    const ok: false = result.ok;
    // @ts-expect-error failure has no data branch
    result.data;
    void [nope, ok];
  } else {
    const ok: boolean = result.data.ok;
    void ok;
  }
  void [rootStatus, recentBody, content];

  // @ts-expect-error unknown segment
  api.missing.get();
  // @ts-expect-error contract path omitted from descriptor
  api.hidden.get();
  // @ts-expect-error ALL supports GET, but the descriptor only lists HEAD at the root
  api.get();
  // @ts-expect-error health has no POST
  api.plain.post();
  // @ts-expect-error /m itself is not registered
  api.m.get();
  // @ts-expect-error /m/:id does not inherit the static sibling
  item.recent.get();
  // @ts-expect-error missing param object
  api.m();
  // @ts-expect-error missing required param key
  api.m({});
  // @ts-expect-error wrong param key
  api.m({ slug: "1" });
  // @ts-expect-error wrong param type
  api.m({ id: 1 });
  // @ts-expect-error wrong nested param key
  item.notes({ id: "2" });
  // @ts-expect-error required query argument
  item.get();
  // @ts-expect-error required headers
  item.post({ body: {} });
  // @ts-expect-error required body, even though each field is optional
  item.post({ headers: { authorization: "a" } });
  // @ts-expect-error wrong body shape
  item.post({ headers: { authorization: "a" }, body: { name: 42 } });
  const inputWithParams = { params: { id: "1" }, query: {} };
  // @ts-expect-error bound params cannot be overridden even via a variable
  item.get(inputWithParams);
}
void calls;

// Inline application descriptors infer literal keys/verbs without an assertion.
routeTree(client, { "/plain": ["get"] }).plain.get;
// @ts-expect-error dynamic descriptor type cannot prove which leaves exist
routeTree(client, {} as Record<string, readonly ["get"]>);
// @ts-expect-error a descriptor union cannot prove which leaves exist
routeTree(client, {} as { "/plain": readonly ["get"] } | { "/hidden": readonly ["get"] });
// @ts-expect-error a union in a verb slot is not a single known verb
routeTree(client, { "/": ["head" as "head" | "get"] });
// @ts-expect-error path not in API
routeTree(client, { "/invalid": ["get"] });
// @ts-expect-error PUT is not supported at /plain
routeTree(client, { "/plain": ["put"] });
// @ts-expect-error object literal cannot declare the same path twice
routeTree(client, { "/plain": ["get"], "/plain": ["get"] });
// @ts-expect-error repeated verb
routeTree(client, { "/plain": ["get", "get"] });
// @ts-expect-error verbs must be recognized lowercase HTTP methods
routeTree(client, { "/plain": ["trace"] });
// @ts-expect-error empty list
routeTree(client, { "/plain": [] });
// @ts-expect-error no paths
routeTree(client, {});
// @ts-expect-error optional paths cannot prove that a leaf exists
routeTree(client, {} as { "/plain"?: readonly ["get"] });
