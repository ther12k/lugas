import { describe, expect, test } from "bun:test";
import { route } from "../../src/core/route";
import { defineApp } from "../../src/core/app";

describe("route idleTimeoutSeconds", () => {
  test("accepts the supported boundary values and freezes the setting", () => {
    for (const value of [0, 1, 255]) {
      const descriptor = route({ idleTimeoutSeconds: value, handler: () => new Response("ok") });
      expect(descriptor.idleTimeoutSeconds).toBe(value);
      expect(Object.isFrozen(descriptor)).toBe(true);
    }
  });

  test("rejects values outside the integer 0..255 range with LUGAS_ROUTE_006", () => {
    for (const value of [-1, 256, 1.5, NaN, Infinity, "30", null]) {
      try {
        route({ idleTimeoutSeconds: value, handler: () => new Response("ok") } as never);
        throw new Error(`accepted ${String(value)}`);
      } catch (error) {
        expect((error as { code?: string }).code).toBe("LUGAS_ROUTE_006");
      }
    }
  });

  test("rejects malformed idle timeouts in untyped composed descriptors at app construction", () => {
    for (const value of [-1, 256, 1.5]) {
      expect(() => defineApp({ routes: {
        "/bad": { GET: { handler: () => new Response("ok"), before: [], idleTimeoutSeconds: value } },
      } } as never)).toThrow(expect.objectContaining({ code: "LUGAS_ROUTE_006" }));
    }
  });

  test("route override beats listener reset on two listeners and sibling resets", async () => {
    const sleepRoute = async (): Promise<Response> => {
      await Bun.sleep(6_500);
      return new Response("ok");
    };
    const app = defineApp({ routes: {
      "/slow0": { GET: route({ idleTimeoutSeconds: 0, handler: sleepRoute }) },
      "/sibling": { GET: route({ handler: sleepRoute }) },
    } });
    const first = app.serve({ port: 0, idleTimeout: 1, development: false });
    const second = app.serve({ port: 0, idleTimeout: 1, development: false });
    try {
      const results = await Promise.allSettled([
        fetch(`${first.url.origin}/slow0`),
        fetch(`${second.url.origin}/slow0`),
        fetch(`${first.url.origin}/sibling`),
      ]);
      expect(results[0]?.status).toBe("fulfilled");
      expect(results[1]?.status).toBe("fulfilled");
      expect(results[2]?.status).toBe("rejected");
      if (results[0]?.status === "fulfilled" && results[1]?.status === "fulfilled") {
        expect([results[0].value.status, results[1].value.status]).toEqual([200, 200]);
        expect(await Promise.all([results[0].value.text(), results[1].value.text()])).toEqual(["ok", "ok"]);
      }
    } finally {
      // shutdown() stops listeners and drains lifecycle services; route handlers
      // are not awaited by the lifecycle drain, so the reset sibling can finish.
      await Promise.all([first.lugasLifecycle.shutdown("test"), second.lugasLifecycle.shutdown("test")]);
    }
  }, 20_000);

  test("applies timeout before handler exactly once, including body routes; no-listener dispatch is inert", async () => {
    const calls: unknown[][] = [];
    let hit = 0;
    const app = defineApp({ routes: {
      "/fast": { GET: route({ idleTimeoutSeconds: 12, handler: () => { hit++; return new Response("fast"); } }) },
      "/body": { POST: route({ idleTimeoutSeconds: 12, body: { "~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) } } as never, handler: () => { hit++; return new Response("body"); } }) },
      "/plain": { GET: route({ handler: () => { hit++; return new Response("plain"); } }) },
    } });
    const server = { timeout: (...args: unknown[]) => { calls.push(args); } } as never;
    const fastRequest = new Request("http://example.test/fast");
    const bodyRequest = new Request("http://example.test/body", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const fast = (app.prepared.bunRoutes["/fast"] as { GET: (request: Request, server?: Bun.Server<unknown>) => Response | Promise<Response> }).GET;
    const body = (app.prepared.bunRoutes["/body"] as { POST: (request: Request, server?: Bun.Server<unknown>) => Response | Promise<Response> }).POST;
    const plain = (app.prepared.bunRoutes["/plain"] as { GET: (request: Request, server?: Bun.Server<unknown>) => Response | Promise<Response> }).GET;
    await fast(fastRequest, server);
    expect(calls).toEqual([[fastRequest, 12]]);
    calls.length = 0;
    await body(bodyRequest, server);
    expect(calls).toEqual([[bodyRequest, 12]]);
    expect(hit).toBe(2);
    calls.length = 0;
    await fast(fastRequest);
    await plain(new Request("http://example.test/plain"));
    expect(calls).toEqual([]);
    expect(hit).toBe(4);
  });
});
