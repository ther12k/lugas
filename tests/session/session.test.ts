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
