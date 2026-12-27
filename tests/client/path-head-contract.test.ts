/**
 * #523 differential contract: typed client vs real Bun server for wildcard,
 * literal-colon rejection, and HEAD (GET fallback, HEAD-only, bare ALL).
 */
import { describe, expect, test } from "bun:test";
import { defineApp } from "../../src/core/app";
import { route } from "../../src/core/route";
import { json } from "../../src/core/response";
import type { AppContract } from "../../src/core/contract";
import { createClient } from "../../src/client/create-client";

const app = defineApp({
  routes: {
    "/get-only": { GET: route({ handler: () => json(200, { via: "get" }) }) },
    "/head-only": { HEAD: route({ handler: () => json(200, { via: "head" }) }) },
    "/any": route({ handler: () => json(200, { via: "any" }) }),
    "/files/*": { GET: route({ handler: () => json(200, { via: "wild" }) }) },
    "/raw": { GET: route({ handler: () => new Response("hello") }) },
  },
});
type API = AppContract<typeof app>;

describe("#523 client/server path + HEAD contract", () => {
  test("HEAD: GET-only, HEAD-only and bare routes answer; data is undefined", async () => {
    const server = app.serve({ port: 0, hostname: "127.0.0.1", development: false });
    try {
      const api = createClient<API>({ baseUrl: `http://127.0.0.1:${server.port}` });
      for (const path of ["/get-only", "/head-only", "/any"] as const) {
        const r = await api.head(path);
        expect(r.ok).toBe(true);
        expect(r.status).toBe(200);
        if (r.ok) expect(r.data).toBeUndefined();
      }
      const rawHead = await api.head("/raw");
      if (rawHead.ok) {
        const rawData: undefined = rawHead.data; // #523 raw HEAD payload
        expect(rawData).toBeUndefined();
      }
      const wild = await api.get("/files/*", { params: { "*": ["a", "b c"] } });
      expect(wild.ok).toBe(true);
      if (wild.ok) expect(wild.data.via).toBe("wild");
      // GET on HEAD-only stays a server 404 (no GET fallback in reverse).
      const raw = await fetch(`http://127.0.0.1:${server.port}/head-only`);
      expect(raw.status).toBe(404);
      await raw.text();
    } finally {
      await server.stop(true);
    }
  });

  test("literal-colon and digit-param route paths fail closed at defineApp", () => {
    for (const path of ["/a/b:c", "/time/12:30", "/files:batchGet/:id", "/x/:1abc"]) {
      expect(() =>
        defineApp({ routes: { [path]: { GET: route({ handler: () => json(200, {}) }) } } }),
      ).toThrow(expect.objectContaining({ code: "LUGAS_ROUTES_004" }));
    }
  });
});

// #523 type-level: union path keeps wildcard requirement correlation.
declare const typedApi: ReturnType<typeof createClient<API>>;
function unionNegatives(path: "/files/*" | "/get-only") {
  // @ts-expect-error wildcard branch requires params
  typedApi.get(path);
  // @ts-expect-error wildcard branch requires params for HEAD too
  typedApi.head(path);
}
void unionNegatives;
