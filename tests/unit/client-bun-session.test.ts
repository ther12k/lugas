import { describe, expect, test } from "bun:test";
import { createClient } from "../../src/client/create-client";
import { bunFetchSession } from "../../src/client/bun";
import { defineApp } from "../../src/core/app";
import { json } from "../../src/core/response";
import { route } from "../../src/core/route";
import type { AppContract } from "../../src/core/contract";

const app = defineApp({
  routes: { "/ping": { GET: route({ handler: () => json(200, { ok: true }) }) } },
});
type API = AppContract<typeof app>;

// Bun.FetchSession landed in Bun 1.4.3; the CI matrix also runs Bun 1.4.0,
// where the session tests skip and the fail-closed diagnostic is asserted.
const hasFetchSession =
  typeof (globalThis as { Bun?: { FetchSession?: unknown } }).Bun?.FetchSession === "function";

describe("bunFetchSession() (lugas/client/bun)", () => {
  test.skipIf(hasFetchSession)("unavailable native API fails closed instead of falling back", () => {
    expect(() => bunFetchSession()).toThrow("Bun.FetchSession is unavailable");
    expect(() => bunFetchSession()).toThrow("refusing to fall back to global fetch");
  });
  test.skipIf(!hasFetchSession)("session fetch drives createClient against a loopback server; close is idempotent and session stays usable", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => Response.json({ ok: true }),
    });
    try {
      const session = bunFetchSession({ keepAlive: { idleTimeout: 5, maxIdleSockets: 4 } });
      const client = createClient<API>({ baseUrl: `http://127.0.0.1:${server.port}`, fetch: session.fetch });
      const first = await client.get("/ping");
      expect(first).toMatchObject({ ok: true, status: 200, data: { ok: true } });

      session.close();
      session.close();

      // Bun semantics: close() drops idle sockets, the session remains usable.
      const second = await client.get("/ping");
      expect(second).toMatchObject({ ok: true, status: 200 });
      session[Symbol.dispose]();
    } finally {
      server.stop(true);
    }
  });

  test.skipIf(!hasFetchSession)("keepAlive: false session still fetches", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("pong"),
    });
    try {
      const session = bunFetchSession({ keepAlive: false });
      const response = await session.fetch(`http://127.0.0.1:${server.port}/`);
      expect(await response.text()).toBe("pong");
      session.close();
    } finally {
      server.stop(true);
    }
  });

  test.skipIf(!hasFetchSession)("returned session handle is frozen", () => {
    const session = bunFetchSession();
    expect(Object.isFrozen(session)).toBe(true);
    expect(typeof session.fetch).toBe("function");
    session.close();
  });

  test("invalid options fail closed with a diagnostic before any request", () => {
    expect(() => bunFetchSession(null as never)).toThrow("options must be an object");
    expect(() =>
      bunFetchSession({ keepAlive: { idleTimeout: -1, maxIdleSockets: 4 } }),
    ).toThrow("keepAlive.idleTimeout must be a positive number");
    expect(() =>
      bunFetchSession({ keepAlive: { idleTimeout: 5, maxIdleSockets: 0 } }),
    ).toThrow("keepAlive.maxIdleSockets must be a positive number");
    expect(() => bunFetchSession({ proxy: {} as never })).toThrow(
      "proxy must be a URL string or an object with a url",
    );
    expect(() => bunFetchSession({ proxy: "not a url" })).toThrow("proxy url is not a valid URL");
    expect(() => bunFetchSession({ unix: "" })).toThrow("unix must be a non-empty socket path");
  });

  test.skipIf(!hasFetchSession)("valid proxy option is accepted by the native constructor", () => {
    const session = bunFetchSession({ proxy: { url: "http://127.0.0.1:3128" } });
    expect(typeof session.fetch).toBe("function");
    session.close();
  });
});
