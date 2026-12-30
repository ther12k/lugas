import { createClient, routeTree, type ClientCallResult, type RouteTree } from "../../src/client/index";
import { defineApp } from "../../src/core/app";
import type { AppContract } from "../../src/core/contract";
import type { LugasApp } from "../../src/core/types";
import type { TypedResponse } from "../../src/core/response";
import type { MatrixAPI } from "./fixtures";

type API = MatrixAPI & {
  "/": { ALL: { responses: TypedResponse<200, { root: true }> } };
  "/m/recent": { GET: { responses: TypedResponse<200, { recent: true }> } };
  "/m/:id/notes/:noteId": { GET: { responses: TypedResponse<200, { content: string }> } };
  "/m/:id/notes/:noteId/history": { GET: { responses: TypedResponse<200, { changes: number }> } };
  "/hidden": MatrixAPI["/plain"];
};

declare const client: ReturnType<typeof createClient<API>>;
const descriptor = {
  "/": ["head"],
  "/plain": ["get"],
  "/m/:id": ["get", "post"],
  "/m/recent": ["get"],
  "/m/:id/notes/:noteId": ["get"],
  "/m/:id/notes/:noteId/history": ["get"],
} as const;
const api: RouteTree<API, typeof descriptor> = routeTree(client, descriptor);

async function calls() {
  const root = await api.head();
  const rootStatus: 200 = root.status;
  const recent = await api.m.recent.get();
  const recentBody: true = recent.data.recent;
  const item = api.m({ id: "1" });
  const boundNote = item.notes({ noteId: "2" });
  const note = await boundNote.get();
  const content: string = note.data.content;
  const history: number = (await boundNote.history.get()).data.changes;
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
  void [rootStatus, recentBody, content, history];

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
  // S33: all-optional query schema — leaf callable with no argument
  item.get();
  item.get({});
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
routeTree(client, { "/": ["head"] }).head;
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

// A template-literal index signature describes possible paths, not own keys.
// The assigned object really only has /health; no assertion hides that fact.
type Health = { GET: TypedResponse<200, { status: "ok" }>; POST: TypedResponse<201, { created: true }> };
type PatternRoutes = Record<`/feature/${string}`, Health> & { "/health": Health };
type PatternAPI = AppContract<LugasApp<unknown, PatternRoutes>>;
declare const patternClient: ReturnType<typeof createClient<PatternAPI>>;
const patternDescriptor: Record<`/feature/${string}`, readonly ["get"]> & { "/health": readonly ["get"] } = {
  "/health": ["get"],
};
// @ts-expect-error open key pattern admits absent runtime branches
routeTree(patternClient, patternDescriptor);
routeTree(patternClient, { "/health": ["get"] }).health.get;

const patternPaths: Record<`/feature/${string}`, { GET: () => Response }> = {
  "/feature/a": { GET: () => new Response("ok") },
};
const patternPathApp = defineApp({ routes: patternPaths });
const patternPathClient = createClient<AppContract<typeof patternPathApp>>({ baseUrl: "https://tree.test" });
void (() => patternPathClient.get("/feature/b"));
// @ts-expect-error the contract's pattern does not prove /feature/b is registered
routeTree(patternPathClient, { "/feature/b": ["get"] });

declare const explicitPatternPathClient: ReturnType<typeof createClient<PatternAPI & { "/feature/a": Health }>>;
routeTree(explicitPatternPathClient, { "/feature/a": ["get"] }).feature.a.get;

declare const indexedPathClient: ReturnType<typeof createClient<Record<string, Health> & { "/health": Health }>>;
routeTree(indexedPathClient, { "/health": ["get"] }).health.get;
// @ts-expect-error a broad string index is not a concrete path key
routeTree(indexedPathClient, { "/other": ["get"] });

declare const mixedPatternPathClient: ReturnType<typeof createClient<PatternAPI | { "/feature/a": Health }>>;
// @ts-expect-error a concrete path in one variant does not prove registration in a pattern-only variant
routeTree(mixedPatternPathClient, { "/feature/a": ["get"] });

const impossiblePattern: { "/health": readonly ["get"] } & Record<`/feature/${string}`, never> = {
  "/health": ["get"],
};
const treeWithPattern = routeTree(patternClient, impossiblePattern);
treeWithPattern.health.get;
// @ts-expect-error never-valued index cannot promise a runtime branch
Object.keys(treeWithPattern.feature);

const optionalNever: { "/health": readonly ["get"]; "/thing"?: never } = { "/health": ["get"] };
const treeWithOptionalNever = routeTree(patternClient, optionalNever);
treeWithOptionalNever.health.get;
// @ts-expect-error optional never cannot promise a runtime branch
Object.keys(treeWithOptionalNever.thing);

const optionalRoutes: {
  "/plain": readonly ["get"];
  "/m/:id/notes/:noteId": readonly ["get"];
  "/m/:id"?: readonly ["post"];
  "/hidden"?: readonly ["get"];
  "/"?: readonly ["head"];
} = { "/plain": ["get"], "/m/:id/notes/:noteId": ["get"], "/m/:id": ["post"] };
const optionalTree = routeTree(client, optionalRoutes);
optionalTree.plain.get;
optionalTree.m({ id: "a" }).notes({ noteId: "b" }).get;
// @ts-expect-error optional literal path cannot promise a runtime branch
optionalTree.hidden.get;
// @ts-expect-error optional root cannot promise a leaf at the existing root node
optionalTree.head;

// @ts-expect-error a required descendant does not make the prefix's optional verb required
optionalTree.m({ id: "a" }).post;

const verbs = ["get", "post"] satisfies ["get", "post"];
verbs.pop();
// @ts-expect-error mutable tuple can lose a verb while retaining its original type
routeTree(patternClient, { "/health": verbs });
const readonlyVerbs = ["get", "post"] as const;
routeTree(patternClient, { "/health": readonlyVerbs }).health.post;
routeTree(patternClient, { "/health": ["get", "post"] }).health.post;

type Entry = MatrixAPI["/plain"]["GET"];
declare const allClient: ReturnType<typeof createClient<{
  "/all": { ALL: Entry; POST: never };
  "/variant": { GET: Entry } | { POST: Entry };
}>>;
routeTree(allClient, { "/all": ["get", "options"] }).all.options;
// @ts-expect-error an explicit unusable entry overrides ALL
routeTree(allClient, { "/all": ["post"] });
// @ts-expect-error a verb must exist on every variant of the path entry
routeTree(allClient, { "/variant": ["get"] });

declare const neverVariantClient: ReturnType<typeof createClient<{
  "/variant": { ALL: Entry; POST: never } | { ALL: Entry; POST: Entry };
}>>;
// @ts-expect-error the never entry cannot be hidden by a usable POST in another variant
routeTree(neverVariantClient, { "/variant": ["post"] });
routeTree(neverVariantClient, { "/variant": ["get"] }).variant.get;

const patternMethods: Record<`P${string}`, () => Response> = { PUT: () => new Response("ok") };
const app = defineApp({ routes: { "/pattern": patternMethods } });
const methodClient = createClient<AppContract<typeof app>>({ baseUrl: "https://tree.test" });
void (() => methodClient.post("/pattern"));
// @ts-expect-error the P* pattern is not a concrete POST key (only PUT is registered)
routeTree(methodClient, { "/pattern": ["post"] });
// @ts-expect-error even PUT isn't known to exist from the pattern contract alone
routeTree(methodClient, { "/pattern": ["put"] });
// @ts-expect-error GET does not match the P* key pattern
routeTree(methodClient, { "/pattern": ["get"] });

declare const explicitPatternMethodClient: ReturnType<typeof createClient<{
  "/pattern": Record<`P${string}`, Entry> & { POST: Entry };
}>>;
routeTree(explicitPatternMethodClient, { "/pattern": ["post"] }).pattern.post;

declare const indexedMethodClient: ReturnType<typeof createClient<{
  "/indexed": Record<string, Entry> & { GET: Entry };
}>>;
routeTree(indexedMethodClient, { "/indexed": ["get"] }).indexed.get;
// @ts-expect-error a broad method index does not prove POST is registered
routeTree(indexedMethodClient, { "/indexed": ["post"] });

declare const mixedPatternMethodClient: ReturnType<typeof createClient<{
  "/pattern": ({ GET: Entry } & Record<`P${string}`, Entry>) | { GET: Entry; POST: Entry };
}>>;
routeTree(mixedPatternMethodClient, { "/pattern": ["get"] }).pattern.get;
// @ts-expect-error POST is indexable in both variants but only one declares it
routeTree(mixedPatternMethodClient, { "/pattern": ["post"] });

declare const neverPatternClient: ReturnType<typeof createClient<{
  "/pattern": { ALL: Entry } & Record<`P${string}`, never>;
}>>;
routeTree(neverPatternClient, { "/pattern": ["get"] }).pattern.get;
// @ts-expect-error a never-valued matching pattern still overrides ALL
routeTree(neverPatternClient, { "/pattern": ["post"] });

declare const openAllClient: ReturnType<typeof createClient<{ "/pattern": Record<`A${string}`, Entry> }>>;
// @ts-expect-error ALL itself must be declared; an A* pattern does not prove a fallback
routeTree(openAllClient, { "/pattern": ["get"] });

type OptionalNeverVariant = { GET: Entry; POST?: never } | { POST: Entry; GET?: never };
declare const optionalNeverClient: ReturnType<typeof createClient<{ "/variant": OptionalNeverVariant }>>;
// @ts-expect-error GET is not available in the POST-only variant
routeTree(optionalNeverClient, { "/variant": ["get"] });
// @ts-expect-error POST is not available in the GET-only variant
routeTree(optionalNeverClient, { "/variant": ["post"] });

type SharedGet = { GET: Entry; POST: Entry } | { GET: Entry; PUT: Entry };
declare const sharedEntryClient: ReturnType<typeof createClient<{ "/variant": SharedGet }>>;
routeTree(sharedEntryClient, { "/variant": ["get"] }).variant.get;
// @ts-expect-error POST is absent in one method-map variant
routeTree(sharedEntryClient, { "/variant": ["post"] });

type OuterVariant =
  | { "/variant": { GET: Entry; POST: Entry }; "/only-one": { GET: Entry } }
  | { "/variant": { GET: Entry; PUT: Entry } };
declare const outerVariantClient: ReturnType<typeof createClient<OuterVariant>>;
routeTree(outerVariantClient, { "/variant": ["get"] }).variant.get;
// @ts-expect-error the path is shared, but POST is not
routeTree(outerVariantClient, { "/variant": ["post"] });
// @ts-expect-error every contract variant must support the selected verb, even with explicit generics
routeTree<OuterVariant, { "/variant": readonly ["post"] }>(outerVariantClient, { "/variant": ["post"] });
// @ts-expect-error the entire path is absent from one contract variant
routeTree(outerVariantClient, { "/only-one": ["get"] });

declare const optionalMethodClient: ReturnType<typeof createClient<{
  "/optional": { GET?: Entry };
  "/optional-all": { ALL?: Entry };
  "/fallback": { ALL: Entry; GET?: Entry };
}>>;
// @ts-expect-error a possibly absent method does not promise a leaf
routeTree(optionalMethodClient, { "/optional": ["get"] });
// @ts-expect-error a possibly absent ALL does not promise a leaf either
routeTree(optionalMethodClient, { "/optional-all": ["get"] });
// @ts-expect-error canonical result lookup selects the optional GET and misses ALL
routeTree(optionalMethodClient, { "/fallback": ["get"] });
routeTree(optionalMethodClient, { "/fallback": ["post"] }).fallback.post;

type Base = { responses: TypedResponse<200, { base: { value: string } }> };
type Override = {
  input: { headers: { authorization: string } };
  responses: TypedResponse<201, { created: true }>;
};
// The variants are mutually assignable, but canonical lookup sees only ALL.
type OptionalOverride = { ALL: Base } | { ALL: Base; POST?: Override };
const optionalOverrideClient = createClient<{ "/variant": OptionalOverride; "/all": { ALL: Base } }>({
  baseUrl: "https://tree.test",
  fetch: Object.assign(async () => Response.json({ created: true }, { status: 201 }), { preconnect: fetch.preconnect }),
});
// @ts-expect-error would allow variant.post() with no header and type its 201 response as 200
routeTree(optionalOverrideClient, { "/variant": ["post"] });
routeTree(optionalOverrideClient, { "/variant": ["get"] }).variant.get;
routeTree(optionalOverrideClient, { "/all": ["post"] }).all.post;

declare const outerOptionalOverrideClient: ReturnType<typeof createClient<
  { "/variant": { ALL: Base } } | { "/variant": { ALL: Base; POST?: Override } }
>>;
// @ts-expect-error an optional override in one outer variant is no guarantee either
routeTree(outerOptionalOverrideClient, { "/variant": ["post"] });
routeTree(outerOptionalOverrideClient, { "/variant": ["get"] }).variant.get;

declare const requiredOverrideClient: ReturnType<typeof createClient<{
  "/variant": { ALL: Base; POST: Override } | { ALL: Base; POST: Override; PUT: Entry };
}>>;
const requiredOverride = routeTree(requiredOverrideClient, { "/variant": ["get", "post"] }).variant;
// @ts-expect-error required specific override still requires headers
requiredOverride.post();
const requiredOverrideResult = requiredOverride.post({ headers: { authorization: "Bearer token" } });
type RequiredOverrideStatus = Awaited<typeof requiredOverrideResult>["status"];
const requiredOverrideStatus: RequiredOverrideStatus = 201;
// @ts-expect-error canonical lookup does not use ALL for a guaranteed POST override
const wrongOverrideStatus: RequiredOverrideStatus = 200;
void [requiredOverrideStatus, wrongOverrideStatus];

type Specific = { responses: TypedResponse<201, { created: true }> };
type MixedEntry = { ALL: Entry; POST: Specific } | { ALL: Entry };
declare const mixedEntryClient: ReturnType<typeof createClient<{ "/mixed": MixedEntry }>>;
routeTree(mixedEntryClient, { "/mixed": ["get"] }).mixed.get;
// @ts-expect-error canonical lookup uses the common ALL and drops the variant's explicit POST result
routeTree(mixedEntryClient, { "/mixed": ["post"] });

type OuterFallback = { "/mixed": { ALL: Entry } } | { "/mixed": { POST: Specific } };
declare const outerFallbackClient: ReturnType<typeof createClient<OuterFallback>>;
const sharedPost = routeTree(outerFallbackClient, { "/mixed": ["post"] }).mixed.post;
type SharedPostStatus = Awaited<ReturnType<typeof sharedPost>>["status"];
const explicitStatus: SharedPostStatus = 201;
const fallbackStatus: SharedPostStatus = 503;
void [explicitStatus, fallbackStatus];

// #523: GET-only entry offers `head` in the tree; HEAD data is undefined.
declare const headFallbackClient: ReturnType<typeof createClient<{
  "/plain": { GET: { responses: TypedResponse<200, { ok: boolean }> } };
  "/blocked": { GET: { responses: TypedResponse<200, { ok: boolean }> }; HEAD: never };
}>>;
const headTree = routeTree(headFallbackClient, { "/plain": ["get", "head"] });
async function headCalls() {
  const r = await headTree.plain.head();
  if (r.ok) {
    const data: undefined = r.data;
    void data;
  }
}
// @ts-expect-error explicit unusable HEAD overrides the GET fallback
routeTree(headFallbackClient, { "/blocked": ["head"] });
void headCalls;

// Sibling param/wildcard conflicts are type errors, not just runtime
// construction throws (#523).
type ConflictAPI = {
  "/a/*": { GET: { responses: TypedResponse<200, { ok: true }> } };
  "/a/:id": { GET: { responses: TypedResponse<200, { ok: true }> } };
  "/b/:id": { GET: { responses: TypedResponse<200, { ok: true }> } };
  "/b/:slug": { GET: { responses: TypedResponse<200, { ok: true }> } };
};
declare const conflictClient: ReturnType<typeof createClient<ConflictAPI>>;
// @ts-expect-error wildcard beside :param sibling conflicts
routeTree(conflictClient, { "/a/*": ["get"], "/a/:id": ["get"] });
// @ts-expect-error differently named param siblings conflict
routeTree(conflictClient, { "/b/:id": ["get"], "/b/:slug": ["get"] });
// Static siblings beside a param are not conflicts, and the same param
// name shared across branches stays valid; only a deeper differently
// named param under a shared prefix conflicts.
type MixedAPI = {
  "/a/static": { GET: { responses: TypedResponse<200, { ok: true }> } };
  "/a/:id": { GET: { responses: TypedResponse<200, { ok: true }> } };
  "/a/:id/deep/:sub": { GET: { responses: TypedResponse<200, { ok: true }> } };
  "/a/:id/deep/:other": { GET: { responses: TypedResponse<200, { ok: true }> } };
};
declare const mixedClient: ReturnType<typeof createClient<MixedAPI>>;
routeTree(mixedClient, { "/a/static": ["get"], "/a/:id": ["get"] });
// @ts-expect-error deeper param siblings under a shared prefix conflict
routeTree(mixedClient, { "/a/:id/deep/:sub": ["get"], "/a/:id/deep/:other": ["get"] });
const wildcardApi = routeTree(conflictClient, { "/a/*": ["get"] });
async function wildcardCall() {
  const byString = await wildcardApi.a({ "*": "x/y" }).get();
  const byArray = await wildcardApi.a({ "*": ["x", "y"] }).get();
  void [byString, byArray];
  // @ts-expect-error wildcard binding requires the "*" key
  wildcardApi.a({});
}
void wildcardCall;
