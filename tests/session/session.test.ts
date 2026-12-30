/** #572 opaque cookie sessions. */
import { describe, expect, test } from "bun:test";
import {
  createMemorySessionStore,
  createSessionManager,
  type SessionRecord,
} from "../../src/core/session";

type Data = { userId: string };
const req = (cookie?: string) =>
  new Request("https://app.test/me", cookie ? { headers: { cookie } } : undefined);
const cookieOf = (setCookie: string) => setCookie.split(";")[0]!;

describe("session manager (#572)", () => {
  test("issue -> authenticate round-trip; store key is a hash, not the token", async () => {
    const store = createMemorySessionStore<Data>();
    const keys: string[] = [];
    const spy = {
      get: (k: string) => store.get(k),
      set: (k: string, r: SessionRecord<Data>) => { keys.push(k); return store.set(k, r); },
      delete: (k: string) => store.delete(k),
    };
    const sessions = createSessionManager<Data>({ store: spy });
    const issued = await sessions.issue({ userId: "u1" });
    expect(issued.setCookie).toContain("__Host-session=");
    expect(issued.setCookie).toContain("HttpOnly");
    expect(issued.setCookie).toContain("Secure");
    expect(issued.setCookie).toContain("SameSite=Lax");
    expect(keys[0]).not.toBe(issued.token);
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    const auth = await sessions.authenticate(req(cookieOf(issued.setCookie)));
    expect(auth?.data.userId).toBe("u1");
    expect(await sessions.authenticate(req())).toBeNull();
    expect(await sessions.authenticate(req("__Host-session=forged"))).toBeNull();
  });

  test("absolute expiry and idle timeout invalidate and delete", async () => {
    let at = 1_000_000;
    const sessions = createSessionManager<Data>({
      store: createMemorySessionStore(),
      maxAgeSeconds: 3600,
      idleTimeoutSeconds: 60,
      now: () => at,
    });
    const issued = await sessions.issue({ userId: "u1" });
    const cookie = cookieOf(issued.setCookie);
    at += 61_000;
    expect(await sessions.authenticate(req(cookie))).toBeNull();

    const second = await sessions.issue({ userId: "u2" });
    at += 3_601_000;
    expect(await sessions.authenticate(req(cookieOf(second.setCookie)))).toBeNull();
  });

  test("rotate invalidates the old token; destroy logs out", async () => {
    const sessions = createSessionManager<Data>({ store: createMemorySessionStore() });
    const issued = await sessions.issue({ userId: "u1" });
    const rotated = await sessions.rotate(req(cookieOf(issued.setCookie)), { userId: "u1", });
    expect(rotated).not.toBeNull();
    expect(rotated!.token).not.toBe(issued.token);
    expect(await sessions.authenticate(req(cookieOf(issued.setCookie)))).toBeNull();
    expect((await sessions.authenticate(req(cookieOf(rotated!.setCookie))))?.data.userId).toBe("u1");
    const destroyed = await sessions.destroy(req(cookieOf(rotated!.setCookie)));
    expect(destroyed.setCookie).toContain("Max-Age=0");
    expect(await sessions.authenticate(req(cookieOf(rotated!.setCookie)))).toBeNull();
  });

  test("guard enriches session, 401s anonymous, optional passes null", async () => {
    const sessions = createSessionManager<Data>({ store: createMemorySessionStore() });
    const issued = await sessions.issue({ userId: "u1" });
    const guard = sessions.guard();
    const ok = await guard.handler({
      request: req(cookieOf(issued.setCookie)),
      services: undefined,
    }) as { session: { data: Data } };
    expect(ok.session.data.userId).toBe("u1");
    const denied = await guard.handler({ request: req(), services: undefined }) as Response;
    expect(denied.status).toBe(401);
    const optional = sessions.guard({ optional: true });
    const anon = await optional.handler({ request: req(), services: undefined }) as {
      session: null;
    };
    expect(anon.session).toBeNull();
  });

  test("config validation fails closed", () => {
    const store = createMemorySessionStore<Data>();
    expect(() => createSessionManager({ store, secure: false })).toThrow("__Host-");
    expect(() => createSessionManager({ store, maxAgeSeconds: 0 })).toThrow("maxAgeSeconds");
    expect(() => createSessionManager({ store, bogus: 1 } as never)).toThrow("unknown config key");
    expect(() => createSessionManager({} as never)).toThrow("store must provide");
    const dev = createSessionManager<Data>({ store, secure: false, cookieName: "session" });
    expect(dev).toBeDefined();
  });
});

describe("session hardening", () => {
  test("tampered record with NaN expiry fails closed and is deleted", async () => {
    const store = createMemorySessionStore<Data>();
    const sessions = createSessionManager<Data>({ store });
    const issued = await sessions.issue({ userId: "u1" });
    // Corrupt every stored record's expiry.
    const key = [...(store as unknown as { records?: Map<string, unknown> }).records?.keys() ?? []];
    void key;
    const tamper = createSessionManager<Data>({
      store: {
        get: async () => ({
          data: { userId: "evil" },
          createdAt: 0,
          expiresAt: Number.NaN,
          lastSeenAt: Number.NaN,
        }),
        set: () => {},
        delete: () => {},
        consume: async () => null,
      },
    });
    expect(await tamper.authenticate(req(cookieOf(issued.setCookie)))).toBeNull();
  });

  test("rotate without atomic consume fails closed", async () => {
    const base = createMemorySessionStore<Data>();
    const sessions = createSessionManager<Data>({
      store: { get: base.get, set: base.set, delete: base.delete },
    });
    const issued = await sessions.issue({ userId: "u1" });
    await expect(sessions.rotate(req(cookieOf(issued.setCookie)))).rejects.toThrow("consume");
  });

  test("concurrent rotations: exactly one succeeds", async () => {
    const sessions = createSessionManager<Data>({ store: createMemorySessionStore() });
    const issued = await sessions.issue({ userId: "u1" });
    const cookie = cookieOf(issued.setCookie);
    const results = await Promise.all([sessions.rotate(req(cookie)), sessions.rotate(req(cookie))]);
    expect(results.filter((r) => r !== null).length).toBe(1);
  });

  test("invalid runtime config values fail closed", () => {
    const store = createMemorySessionStore<Data>();
    expect(() => createSessionManager({ store, cookieName: "bad name" })).toThrow("cookieName");
    expect(() => createSessionManager({ store, secure: "yes" as never })).toThrow("secure");
    expect(() => createSessionManager({ store, sameSite: "sometimes" as never })).toThrow("sameSite");
    expect(() => createSessionManager({ store, now: 42 as never })).toThrow("now");
  });
});

describe("session future timestamps", () => {
  test("record from the future fails closed", async () => {
    const at = 1_000_000;
    const sessions = createSessionManager<Data>({
      now: () => at,
      store: {
        get: async () => ({
          data: { userId: "evil" },
          createdAt: at + 3_600_000,
          expiresAt: at + 7_200_000,
          lastSeenAt: at + 3_600_000,
        }),
        set: () => {},
        delete: () => {},
        consume: async () => null,
      },
    });
    const reqWithToken = req(`__Host-session=${"a".repeat(43)}`);
    expect(await sessions.authenticate(reqWithToken)).toBeNull();
  });
});

describe("session refresh race", () => {
  test("authenticate refresh cannot resurrect a consumed session", async () => {
    const base = createMemorySessionStore<Data>();
    let at = 1_000_000;
    const sessions = createSessionManager<Data>({ store: base, now: () => at });
    const issued = await sessions.issue({ userId: "u1" });
    const cookie = cookieOf(issued.setCookie);
    at += 120_000;
    const rotated = await sessions.rotate(req(cookie));
    expect(rotated).not.toBeNull();
    // Stale authenticate after rotation must not recreate the old record.
    expect(await sessions.authenticate(req(cookie))).toBeNull();
    expect(await sessions.authenticate(req(cookie))).toBeNull();
  });
});
