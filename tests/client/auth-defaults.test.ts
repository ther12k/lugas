/** #573 typed client auth defaults: headers provider + credentials. */
import { describe, expect, test } from "bun:test";
import { createClient, type ClientConfig } from "../../src/client/create-client";
import type { MatrixAPI } from "./fixtures";

function recording(config: Omit<ClientConfig, "baseUrl" | "fetch">) {
  const captured: Array<{ url: string; init: RequestInit }> = [];
  const client = createClient<MatrixAPI>({
    baseUrl: "https://matrix.test/api",
    ...config,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      captured.push({ url: String(input), init: init ?? {} });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch,
  });
  return { client, captured };
}
const header = (init: RequestInit, name: string) => new Headers(init.headers).get(name);

describe("client auth defaults (#573)", () => {
  test("static default headers apply to every call", async () => {
    const { client, captured } = recording({ headers: { authorization: "Bearer a" } });
    await client.get("/plain");
    await client.get("/plain");
    expect(captured.map((c) => header(c.init, "authorization"))).toEqual(["Bearer a", "Bearer a"]);
  });

  test("per-call header wins; explicit undefined keeps the default", async () => {
    const { client, captured } = recording({ headers: { authorization: "Bearer a" } });
    await client.post("/m/:id", { params: { id: "1" }, headers: { authorization: "Bearer b" }, body: {} });
    await client.post("/m/:id", {
      params: { id: "1" },
      headers: { authorization: undefined as unknown as string },
      body: {},
    });
    expect(header(captured[0]!.init, "authorization")).toBe("Bearer b");
    expect(header(captured[1]!.init, "authorization")).toBe("Bearer a");
  });

  test("sync and async providers resolve per request (token rotation)", async () => {
    let token = "t1";
    const sync = recording({ headers: () => ({ authorization: `Bearer ${token}` }) });
    await sync.client.get("/plain");
    token = "t2";
    await sync.client.get("/plain");
    expect(sync.captured.map((c) => header(c.init, "authorization"))).toEqual([
      "Bearer t1",
      "Bearer t2",
    ]);
    const asyncClient = recording({
      headers: async () => ({ authorization: "Bearer async" }),
    });
    await asyncClient.client.get("/plain");
    expect(header(asyncClient.captured[0]!.init, "authorization")).toBe("Bearer async");
  });

  test("provider rejection rejects before dispatch", async () => {
    const { client, captured } = recording({
      headers: async () => { throw new Error("refresh failed"); },
    });
    await expect(client.get("/plain")).rejects.toThrow("refresh failed");
    expect(captured.length).toBe(0);
  });

  test("credentials default applies; per-call platform credentials win", async () => {
    const { client, captured } = recording({ credentials: "include" });
    await client.get("/plain");
    await client.get("/plain", { init: { credentials: "omit" } } as never);
    expect(captured[0]!.init.credentials).toBe("include");
    expect(captured[1]!.init.credentials).toBe("omit");
  });

  test("escape hatch carries the same defaults (same base origin)", async () => {
    const { client, captured } = recording({
      headers: { authorization: "Bearer a" },
      credentials: "include",
    });
    await client.request("GET", "/raw");
    expect(captured[0]!.url).toBe("https://matrix.test/api/raw");
    expect(header(captured[0]!.init, "authorization")).toBe("Bearer a");
    expect(captured[0]!.init.credentials).toBe("include");
  });

  test("invalid credentials and non-object provider fail closed", () => {
    expect(() => recording({ credentials: "sometimes" as never })).toThrow("credentials must be");
    const { client } = recording({ headers: (() => null) as never });
    expect(() => client.get("/plain")).toThrow("headers provider must return an object");
  });

  test("default header values never leak into diagnostics", () => {
    const { client } = recording({ headers: { authorization: "Bearer secret\r\nx" } });
    let message = "";
    try { client.get("/plain"); } catch (error) { message = String(error); }
    expect(message).toContain("LUGAS_CLIENT_009");
    expect(message).not.toContain("secret");
  });
});

describe("client auth defaults hardening", () => {
  test("header merge is case-insensitive, per-call wins", async () => {
    const { client, captured } = recording({ headers: { authorization: "Bearer a" } });
    await client.post("/m/:id", {
      params: { id: "1" },
      headers: { Authorization: "Bearer b" } as never,
      body: {},
    });
    expect(header(captured[0]!.init, "authorization")).toBe("Bearer b");
    const keys = [...new Headers(captured[0]!.init.headers).keys()];
    expect(keys.filter((k) => k === "authorization").length).toBe(1);
  });

  test("thenable (non-Promise) provider is awaited", async () => {
    const thenable = {
      then: (resolve: (v: Record<string, string>) => void) =>
        resolve({ authorization: "Bearer thenable" }),
    };
    const { client, captured } = recording({ headers: (() => thenable) as never });
    await client.get("/plain");
    expect(header(captured[0]!.init, "authorization")).toBe("Bearer thenable");
  });
});
