import { describe, expect, test } from "bun:test";
import { types } from "node:util";
import { createClient, routeTree } from "../../src/client/index";
import type { TypedResponse } from "../../src/core/response";
import { recordingClient, type MatrixAPI } from "./fixtures";

describe("routeTree() dispatch", () => {
  test("static, parameter, and method properties coexist without leaking other paths or verbs", async () => {
    const { client, captured } = recordingClient();
    const api = routeTree(client, { "/m/:id": ["get", "post"], "/plain": ["get"] });
    expect(Object.keys(api).sort()).toEqual(["m", "plain"]);
    expect(Object.keys(api.plain)).toEqual(["get"]);
    expect(typeof api.m).toBe("function");
    expect(types.isProxy(api)).toBe(false);
    expect(types.isProxy(api.m)).toBe(false);
    expect(Object.keys(api.m)).toEqual([]);
    const bound = api.m({ id: "x" });
    expect(Object.keys(bound).sort()).toEqual(["get", "post"]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.isFrozen(api.m)).toBe(true);
    expect(Object.isFrozen(bound)).toBe(true);
    expect(Reflect.get(api.plain, "post")).toBeUndefined();
    expect(Reflect.get(api.m, "get")).toBeUndefined();
    expect(captured).toEqual([]);

    await api.plain.get();
    const id = "a b/雪?#%";
    const signal = new AbortController().signal;
    const item = api.m({ id });
    class Search {
      get query() { return { q: "hello world", tag: ["a", "b"] }; }
      get init() { return { signal }; }
    }
    await item.get(new Search());
    await item.post({ headers: { authorization: "Bearer a" }, body: { name: "Typed note" } });
    const encoded = "https://matrix.test/api/m/a%20b%2F%E9%9B%AA%3F%23%25";
    expect(captured).toEqual([
      { url: "https://matrix.test/api/plain", method: "GET", headerEntries: [], bodyText: undefined, signal: null },
      { url: `${encoded}?q=hello+world&tag=a&tag=b`, method: "GET", headerEntries: [], bodyText: undefined, signal },
      { url: encoded, method: "POST", headerEntries: [["authorization", "Bearer a"], ["content-type", "application/json"]], bodyText: '{"name":"Typed note"}', signal: null },
    ]);
  });

  test("wildcard leaf binds string and array values like the canonical client (#523)", async () => {
    type API = {
      "/files/*": { GET: { responses: TypedResponse<200, { url: string }> } };
      "/files/recent": { GET: API["/files/*"]["GET"] };
    };
    const client = createClient<API>({
      baseUrl: "https://tree.test",
      fetch: (async (input) => Response.json({ url: String(input) })) as typeof fetch,
    });
    const api = routeTree(client, { "/files/*": ["get"], "/files/recent": ["get"] });
    expect(typeof api.files).toBe("function");
    expect(Object.keys(api.files)).toEqual(["recent"]);
    expect((await api.files({ "*": "a/b c" }).get()).data?.url).toBe("https://tree.test/files/a/b%20c");
    expect((await api.files({ "*": ["a", "b c"] }).get()).data?.url).toBe("https://tree.test/files/a/b%20c");
    expect((await api.files.recent.get()).data?.url).toBe("https://tree.test/files/recent");
    expect(() => Reflect.apply(api.files, undefined, [{}])).toThrow(
      "routeTree(): expected a string or string array for wildcard '*'",
    );
    expect(() => Reflect.apply(api.files, undefined, [{ "*": 42 }])).toThrow(
      "routeTree(): expected a string or string array for wildcard '*'",
    );
  });

  test("a supported but unlisted verb is absent from the terminal node", () => {
    const { client } = recordingClient();
    const api = routeTree(client, { "/m/:id": ["get"] });
    const item = api.m({ id: "x" });
    expect(Object.keys(item)).toEqual(["get"]);
    expect(Reflect.get(item, "post")).toBeUndefined();
  });

  test("snapshots verb lists without freezing caller-owned arrays", () => {
    const { client } = recordingClient();
    const mutable: ["get", "post"] = ["get", "post"];
    const readonlyAlias: readonly ["get", "post"] = mutable;
    const api = routeTree(client, { "/m/:id": readonlyAlias });
    expect(Object.isFrozen(mutable)).toBe(false);
    mutable.pop();
    // Bind after mutation to prove the snapshot belongs to construction,
    // not to the later call that materializes the bound subtree.
    expect(Object.keys(api.m({ id: "x" })).sort()).toEqual(["get", "post"]);
  });

  test("root leaf, static sibling and multi-level params stay independent", async () => {
    type API = {
      "/": { GET: { responses: TypedResponse<200, { url: string }> } };
      "/orgs": { POST: API["/"]["GET"] };
      "/orgs/current": { GET: API["/"]["GET"] };
      "/orgs/:orgId/notes/:id": { GET: API["/"]["GET"] };
      "/orgs/:orgId/notes/recent": { GET: API["/"]["GET"] };
    };
    const client = createClient<API>({
      baseUrl: "https://tree.test",
      fetch: (async (input) => Response.json({ url: String(input) })) as typeof fetch,
    });
    const api = routeTree(client, {
      "/": ["get"],
      "/orgs": ["post"],
      "/orgs/current": ["get"],
      "/orgs/:orgId/notes/:id": ["get"],
      "/orgs/:orgId/notes/recent": ["get"],
    });
    const binding = { orgId: "one" };
    const notes = api.orgs(binding).notes;
    binding.orgId = "changed";
    const otherNotes = api.orgs({ orgId: "two" }).notes;
    expect(Object.keys(api).sort()).toEqual(["get", "orgs"]);
    expect(Object.keys(api.orgs).sort()).toEqual(["current", "post"]);
    expect(Object.keys(notes)).toEqual(["recent"]);
    expect((await api.get()).data.url).toBe("https://tree.test/");
    expect((await api.orgs.post()).data.url).toBe("https://tree.test/orgs");
    expect((await api.orgs.current.get()).data.url).toBe("https://tree.test/orgs/current");
    expect((await notes({ id: "a/b" }).get()).data.url).toBe("https://tree.test/orgs/one/notes/a%2Fb");
    expect((await notes.recent.get()).data.url).toBe("https://tree.test/orgs/one/notes/recent");
    expect((await otherNotes({ id: "b" }).get()).data.url).toBe("https://tree.test/orgs/two/notes/b");
  });

  test("non-callable 'then' is an ordinary segment even under Promise resolution", async () => {
    type Entry = MatrixAPI["/plain"];
    const client = createClient<{ "/then": Entry; "/then/status": Entry; "/a/:id/then/status": Entry }>({
      baseUrl: "https://matrix.test/api",
      fetch: recordingClient().client.fetch,
    });
    const api = routeTree(client, { "/then": ["get"], "/then/status": ["get"], "/a/:id/then/status": ["get"] });
    expect(await Promise.resolve(api)).toBe(api);
    expect(Object.keys(api.then).sort()).toEqual(["get", "status"]);
    expect((await api.then.get()).status).toBe(200);
    const bound = api.a({ id: "x" });
    expect(await Promise.resolve(bound)).toBe(bound);
    expect((await bound.then.status.get()).status).toBe(200);
  });

  test("returns the canonical client's promise and result unchanged", async () => {
    for (const status of [200, 503] as const) {
      const response = Response.json(status === 200 ? { ok: true } : { nope: true }, { status });
      const client = createClient<MatrixAPI>({
        baseUrl: "https://tree.test",
        fetch: (async () => response) as unknown as typeof fetch,
      });
      const original = client.get("/plain");
      // This stub only serves the registered path; use the real parsed promise
      // as the identity witness for both success and HTTP failure.
      const get = (() => original) as unknown as typeof client.get;
      const api = routeTree({ ...client, get }, { "/plain": ["get"] });
      const actual = api.plain.get();
      expect(actual).toBe(original);
      const result = await actual;
      expect(result.response).toBe(response);
      expect(result.status).toBe(status);
      if (status === 200) expect(result).toMatchObject({ ok: true, data: { ok: true } });
      else expect(result).toMatchObject({ ok: false, error: { nope: true } });
    }
  });

  test("prototype and function keys are ordinary own segments on a plain callable", async () => {
    type Entry = MatrixAPI["/plain"];
    const client = createClient<{
      "/a/:__proto__": Entry; "/a/__proto__": Entry; "/a/name": Entry; "/a/length": Entry;
    }>({ baseUrl: "https://tree.test", fetch: (async (input) => Response.json({ path: String(input) })) as typeof fetch });
    const api = routeTree(client, { "/a/:__proto__": ["get"], "/a/__proto__": ["get"], "/a/name": ["get"], "/a/length": ["get"] });
    expect(Object.getPrototypeOf(api.a)).toBe(Function.prototype);
    expect(Object.keys(api.a).sort()).toEqual(["__proto__", "length", "name"]);
    expect((await api.a({ ["__proto__"]: "id" }).get())).toMatchObject({ data: { path: "https://tree.test/a/id" } });
    expect((await api.a.__proto__.get())).toMatchObject({ data: { path: "https://tree.test/a/__proto__" } });
    expect(() => Reflect.apply(api.a, undefined, [{}])).toThrow("routeTree(): expected a string for param ':__proto__'");
  });
});

describe("routeTree() construction validation", () => {
  // Untyped caller: syntax is validated, but the erased API cannot be checked.
  const build = (descriptor: unknown) => routeTree(recordingClient().client, descriptor as never);

  const cases: readonly (readonly [string, unknown, string])[] = [
    ["null", null, "descriptor must be a non-empty path-to-verbs object"],
    ["string", "/plain", "descriptor must be a non-empty path-to-verbs object"],
    ["array", [], "descriptor must be a non-empty path-to-verbs object"],
    ["empty object", {}, "descriptor must list at least one path"],
    ["inherited paths", Object.create({ "/plain": ["get"] }), "descriptor must be a plain path-to-verbs object"],
    ["symbol key", { [Symbol("path")]: ["get"] }, "path must start with '/'"],
    ["getter path", { get "/plain"() { throw new Error("must not run"); } }, 'path "/plain" must be an enumerable data property'],
    ["relative path", { plain: ["get"] }, `path must start with '/': "plain"`],
    ["non-final wildcard", { "/files/*/meta": ["get"] }, 'wildcard must be the final segment in path "/files/*/meta"'],
    ["embedded wildcard", { "/files/a*": ["get"] }, "malformed segment 'a*' in path \"/files/a*\""],
    ["callable then wildcard", { "/then/*": ["get"] }, `callable segment 'then' is not supported in path "/then/*"`],
    ["wildcard param conflict", { "/a/*": ["get"], "/a/:id": ["get"] }, `conflicting param siblings '*' and ':id' in path "/a/:id"`],
    ["empty segment", { "/a//b": ["get"] }, 'empty segment in path "/a//b"'],
    ["trailing slash", { "/a/": ["get"] }, 'trailing slash in path "/a/"'],
    ["reserved segment", { "/a/get": ["post"] }, `reserved segment 'get' in path "/a/get"`],
    ["callable then", { "/then/:id": ["get"] }, `callable segment 'then' is not supported in path "/then/:id"`],
    ["callable then below a binding", { "/a/:id/then/:slug/status": ["get"] }, `callable segment 'then' is not supported in path "/a/:id/then/:slug/status"`],
    ["conflicting param siblings", { "/a/:id": ["get"], "/a/:slug/posts": ["get"] }, `conflicting param siblings ':id' and ':slug' in path "/a/:slug/posts"`],
    ["empty param name", { "/a/:": ["get"] }, 'invalid param token ":" in path "/a/:"'],
    ["duplicate param", { "/a/:id/b/:id": ["get"] }, `duplicate param ':id' in path "/a/:id/b/:id"`],
    ["non-array verbs", { "/plain": "get" }, 'verbs for "/plain" must be a non-empty array'],
    ["no verbs", { "/plain": [] }, 'verbs for "/plain" must be a non-empty array'],
    ["unknown verb", { "/plain": ["trace"] }, 'unknown verb at index 0 for "/plain"'],
    ["sparse array", { "/plain": new Array(1) }, 'unknown verb at index 0 for "/plain"'],
    ["repeated verb", { "/plain": ["get", "get"] }, `duplicate verb 'get' for "/plain"`],
  ];
  for (const [label, descriptor, message] of cases) {
    test(`rejects ${label}`, () => expect(() => build(descriptor)).toThrow(`routeTree(): ${message}`));
  }
});
