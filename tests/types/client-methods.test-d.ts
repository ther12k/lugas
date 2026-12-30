import { defineApp } from "../../src/core/app";
import { json } from "../../src/core/response";
import { route } from "../../src/core/route";
import type { AppContract } from "../../src/core/contract";
import type { HttpMethod } from "../../src/core/types";
import type { LugasClient } from "../../src/client/create-client";
import { routeTree } from "../../src/client/route-tree";
import type { PathsForMethod, RouteEntryForMethod } from "../../src/client/types";

type Expect<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

const app = defineApp({
  routes: {
    "/ping": {
      GET: route({ handler: () => json(200, { ok: true }) }),
    },
    "/submit": {
      POST: route({ handler: () => json(201, { done: true }) }),
    },
    "/any": route({ handler: () => new Response("any") }),
  },
});

type API = AppContract<typeof app>;
type Client = LugasClient<API>;

// 1. Autocomplete/parameter sets offer only paths valid for each method.
type GetPaths = Parameters<Client["get"]>[0];
type _t1 = Expect<Equal<GetPaths, "/ping" | "/any">>;

type PostPaths = Parameters<Client["post"]>[0];
type _t2 = Expect<Equal<PostPaths, "/submit" | "/any">>;

type PutPaths = Parameters<Client["put"]>[0];
type _t3 = Expect<Equal<PutPaths, "/any">>;

type PatchPaths = Parameters<Client["patch"]>[0];
type _t4 = Expect<Equal<PatchPaths, "/any">>;

type DeletePaths = Parameters<Client["delete"]>[0];
type _t5 = Expect<Equal<DeletePaths, "/any">>;

type HeadPaths = Parameters<Client["head"]>[0];
type _t6 = Expect<Equal<HeadPaths, "/ping" | "/any">>; // #523 HEAD falls back to GET

type OptionsPaths = Parameters<Client["options"]>[0];
type _t7 = Expect<Equal<OptionsPaths, "/any">>;

// 2. Canonical methods resolve to status-discriminated results (M3-011).
//    Known 200 outcomes narrow to success with the declared payload; raw
//    handler Responses stay open as either branch over `unknown`.
type GetResult = Awaited<ReturnType<Client["get"]>>;
type _t8 = Expect<
  Equal<
    GetResult,
    | { readonly ok: true; readonly status: 200; readonly data: { ok: boolean }; readonly response: Response }
    | { readonly ok: true; readonly status: number; readonly data: unknown; readonly response: Response }
    | { readonly ok: false; readonly status: number; readonly error: unknown; readonly response: Response }
  >
>;

// 3. Escape hatch accepts any supported uppercase verb with any path.
type RequestParams = Parameters<Client["request"]>;
type _t9 = Expect<Equal<RequestParams, [method: HttpMethod, path: string]>>;

// 4. Unsupported method/path pairs are compile errors (negative assertions).
function negatives(client: Client) {
  // @ts-expect-error POST is not declared for /ping
  client.post("/ping");
  // @ts-expect-error /submit does not support GET
  client.get("/submit");
  // @ts-expect-error DELETE only supports ALL paths
  client.delete("/ping");
  // @ts-expect-error unknown paths are rejected
  client.get("/nope");
  // @ts-expect-error lowercase verbs are rejected on the escape hatch
  client.request("get", "/ping");
}

// 5. #523 residual: a `never`-valued or optional entry does not prove the
//    route answers that verb (mirrors routeTree's Usable check). An explicit
//    unusable entry blocks the ALL / HEAD-from-GET fallbacks instead of
//    widening to them; usable siblings stay callable.
type SyntheticEntry = { readonly responses: unknown };
type Synthetic = {
  "/ok": { GET: SyntheticEntry };
  "/head-never": { GET: SyntheticEntry; HEAD: never };
  "/head-optional": { GET: SyntheticEntry; HEAD?: SyntheticEntry };
  "/get-never": { GET: never };
  "/get-optional": { GET?: SyntheticEntry };
  "/all-never": { ALL: never };
  "/all-optional": { ALL?: SyntheticEntry; GET: SyntheticEntry };
  "/post-over-all": { ALL: SyntheticEntry; POST: never };
  "/open": { GET: unknown };
  "/open-optional": { GET?: unknown };
  "/union-head-never-one": { GET: SyntheticEntry; HEAD: never } | { GET: SyntheticEntry };
  "/union-head-mixed": { GET: SyntheticEntry; HEAD: SyntheticEntry } | { GET: SyntheticEntry; HEAD: never };
  "/union-head-one": { GET: SyntheticEntry; HEAD: SyntheticEntry } | { GET: SyntheticEntry };
  "/union-head-both": { GET: SyntheticEntry; HEAD: SyntheticEntry } | { GET: SyntheticEntry; HEAD: SyntheticEntry };
  "/union-post-never-one": { ALL: SyntheticEntry; POST: never } | { ALL: SyntheticEntry };
  "/dead": never;
};
type _t10 = Expect<
  Equal<
    PathsForMethod<Synthetic, "GET">,
    "/ok" | "/head-never" | "/head-optional" | "/all-optional" | "/post-over-all" | "/open" | "/union-head-never-one" | "/union-head-mixed" | "/union-head-one" | "/union-head-both" | "/union-post-never-one"
  >
>;
type _t11 = Expect<Equal<PathsForMethod<Synthetic, "HEAD">, "/ok" | "/post-over-all" | "/open" | "/union-head-both" | "/union-post-never-one">>;
type _t12 = Expect<Equal<PathsForMethod<Synthetic, "POST">, never>>;
type _t13 = Expect<Equal<RouteEntryForMethod<Synthetic, "/head-never", "HEAD">, never>>;
type _t14 = Expect<Equal<RouteEntryForMethod<Synthetic, "/post-over-all", "POST">, never>>;
type _t15 = Expect<Equal<RouteEntryForMethod<Synthetic, "/ok", "HEAD">, SyntheticEntry>>;
function syntheticNegatives(client: LugasClient<Synthetic>) {
  // @ts-expect-error explicit HEAD: never blocks the HEAD-from-GET fallback
  client.head("/head-never");
  // @ts-expect-error optional HEAD entry does not prove HEAD is answered
  client.head("/head-optional");
  // @ts-expect-error GET: never is not a callable GET route
  client.get("/get-never");
  // @ts-expect-error POST: never override blocks the ALL fallback
  client.post("/post-over-all");
  // @ts-expect-error optional opaque entry is not proof of a route
  client.get("/open-optional");
  // @ts-expect-error explicit HEAD: never in one union variant blocks HEAD-from-GET
  client.head("/union-head-never-one");
  // @ts-expect-error HEAD usable in only one union variant is not proof
  client.head("/union-head-one");
  // @ts-expect-error a never-valued path map proves no verb, HEAD included
  client.head("/dead");
  // @ts-expect-error a never-valued path map proves no verb
  client.get("/dead");
}

// 6. Generated-descriptor call site (#524 residual): derivation is the
//    default, but a contract whose type-level HEAD/ALL entries block the
//    fallback must keep a valid explicit-only descriptor — the shape
//    `lugas client-tree --no-derived-head` emits for the same manifest.
function generatedDescriptorCallSite(client: LugasClient<Synthetic>) {
  // Explicit rows only: valid beside never/optional HEAD and optional ALL.
  routeTree(client, {
    "/head-never": ["get"],
    "/head-optional": ["get"],
    "/all-optional": ["get"],
    "/ok": ["get", "head"],
  });
  // @ts-expect-error derived head is rejected where HEAD: never blocks the fallback
  routeTree(client, { "/head-never": ["get", "head"] });
  // @ts-expect-error derived head is rejected where optional ALL blocks the fallback
  routeTree(client, { "/all-optional": ["get", "head"] });
}
