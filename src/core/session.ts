/**
 * Opaque cookie sessions (ADR-0044, #572) — ready-to-use dogfood auth.
 *
 * The cookie carries a 256-bit random token; the store is keyed by the
 * token's SHA-256 hash, so a store leak does not leak usable tokens.
 * Absolute expiry plus idle timeout, rotation on privilege change, and
 * server-side invalidation on logout. No identity, no password, no
 * passkey ceremony here: the application verifies credentials (passkey
 * is #571) and calls `issue()`; `guard()` enriches `ctx.session`.
 * Pair cookie sessions with `csrfGuard` for state-changing routes.
 */
import { cookie, parseCookies } from "./cookies";
import { guard } from "./guard";
import { problem, type ProblemFields, type TypedResponse } from "./response";
import type { GuardDescriptor } from "./types";

export type SessionRecord<TData> = {
  readonly data: TData;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly lastSeenAt: number;
};

/** Application-owned persistence (memory, SQLite, Redis, …). Keys are token hashes. */
export type SessionStore<TData> = {
  get(key: string): Promise<SessionRecord<TData> | null> | SessionRecord<TData> | null;
  set(key: string, record: SessionRecord<TData>): Promise<void> | void;
  delete(key: string): Promise<void> | void;
  /**
   * Atomic get-and-delete. Required for `rotate()` so concurrent
   * rotations of one token cannot both succeed; without it rotate
   * fails closed. SQL: DELETE … RETURNING; Redis: GETDEL.
   */
  consume?(key: string): Promise<SessionRecord<TData> | null> | SessionRecord<TData> | null;
  /**
   * Conditional idle refresh: update `lastSeenAt` only if the record
   * still exists. Without it, authenticate skips refresh rather than
   * risk resurrecting a concurrently rotated/destroyed session via an
   * unconditional set. SQL: UPDATE … WHERE key=?; Redis: Lua/WATCH.
   */
  touch?(key: string, lastSeenAt: number): Promise<boolean> | boolean;
};

export type SessionConfig<TData> = {
  readonly store: SessionStore<TData>;
  /** Default `__Host-session` (requires secure). */
  readonly cookieName?: string | undefined;
  /** Absolute lifetime seconds. Default 7 days. */
  readonly maxAgeSeconds?: number | undefined;
  /** Idle timeout seconds. Default 24 hours; `0` disables. */
  readonly idleTimeoutSeconds?: number | undefined;
  /** Default true. `false` is for local http dev and forbids `__Host-` names. */
  readonly secure?: boolean | undefined;
  readonly sameSite?: "strict" | "lax" | "none" | undefined;
  /** Clock override for tests. */
  readonly now?: (() => number) | undefined;
};

export type IssuedSession<TData> = {
  readonly token: string;
  readonly setCookie: string;
  readonly record: SessionRecord<TData>;
};

export type AuthenticatedSession<TData> = {
  readonly data: TData;
  readonly record: SessionRecord<TData>;
};

export type SessionManager<TData> = {
  issue(data: TData): Promise<IssuedSession<TData>>;
  authenticate(request: Request): Promise<AuthenticatedSession<TData> | null>;
  rotate(request: Request, data?: TData): Promise<IssuedSession<TData> | null>;
  destroy(request: Request): Promise<{ readonly setCookie: string }>;
  guard(options?: {
    readonly name?: string | undefined;
    readonly optional?: boolean | undefined;
  }): GuardDescriptor<unknown, Promise<SessionGuardResult<TData>>>;
};

export type SessionGuardResult<TData> =
  | { readonly session: AuthenticatedSession<TData> | null }
  | TypedResponse<401, ProblemFields>;

const CONFIG_KEYS = new Set([
  "store", "cookieName", "maxAgeSeconds", "idleTimeoutSeconds", "secure", "sameSite", "now",
]);
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function fail(message: string): never {
  throw new Error(`LUGAS_SESSION_001: ${message}`);
}

function positiveInt(value: number | undefined, fallback: number, name: string, allowZero = false): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < (allowZero ? 0 : 1)) {
    fail(`${name} must be a ${allowZero ? "non-negative" : "positive"} integer`);
  }
  return resolved;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function tokenKey(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** In-process store for dev/single-instance apps; not shared across replicas. */
export function createMemorySessionStore<TData>(): SessionStore<TData> {
  const records = new Map<string, SessionRecord<TData>>();
  return {
    get: (key) => records.get(key) ?? null,
    set: (key, record) => { records.set(key, record); },
    delete: (key) => { records.delete(key); },
    consume: (key) => {
      const record = records.get(key) ?? null;
      records.delete(key);
      return record;
    },
    touch: (key, lastSeenAt) => {
      const record = records.get(key);
      if (record === undefined) return false;
      records.set(key, { ...record, lastSeenAt });
      return true;
    },
  };
}

export function createSessionManager<TData>(config: SessionConfig<TData>): SessionManager<TData> {
  if (typeof config !== "object" || config === null) fail("config must be an object");
  for (const key of Object.keys(config)) {
    if (!CONFIG_KEYS.has(key)) fail(`unknown config key '${key}'`);
  }
  const store = config.store;
  if (!store || typeof store.get !== "function" || typeof store.set !== "function"
    || typeof store.delete !== "function") {
    fail("store must provide get/set/delete");
  }
  const cookieName = config.cookieName ?? "__Host-session";
  if (typeof cookieName !== "string" || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(cookieName)) {
    fail("cookieName must be a valid cookie-name token");
  }
  if (config.secure !== undefined && typeof config.secure !== "boolean") {
    fail("secure must be a boolean");
  }
  if (config.sameSite !== undefined
    && config.sameSite !== "strict" && config.sameSite !== "lax" && config.sameSite !== "none") {
    fail('sameSite must be "strict", "lax", or "none"');
  }
  if (config.now !== undefined && typeof config.now !== "function") {
    fail("now must be a function");
  }
  const secure = config.secure ?? true;
  if (!secure && cookieName.toLowerCase().startsWith("__host-")) {
    fail("__Host- cookie names require secure: true; rename the cookie for local http dev");
  }
  const sameSite = config.sameSite ?? "lax";
  if (sameSite === "none" && !secure) fail('sameSite "none" requires secure: true');
  const maxAgeSeconds = positiveInt(config.maxAgeSeconds, 7 * 24 * 3600, "maxAgeSeconds");
  const idleTimeoutSeconds = positiveInt(config.idleTimeoutSeconds, 24 * 3600, "idleTimeoutSeconds", true);
  const now = config.now ?? Date.now;
  const attrs = { httpOnly: true, secure, sameSite, path: "/" } as const;
  const setCookieFor = (token: string, maxAge: number) =>
    cookie(cookieName, token, { ...attrs, maxAge });

  const issue = async (data: TData): Promise<IssuedSession<TData>> => {
    const token = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const issuedAt = now();
    const record: SessionRecord<TData> = {
      data,
      createdAt: issuedAt,
      expiresAt: issuedAt + maxAgeSeconds * 1000,
      lastSeenAt: issuedAt,
    };
    await store.set(await tokenKey(token), record);
    return { token, setCookie: setCookieFor(token, maxAgeSeconds), record };
  };

  const tokenFrom = (request: Request): string | null => {
    const token = parseCookies(request)[cookieName];
    return token !== undefined && TOKEN_RE.test(token) ? token : null;
  };

  // A corrupted/tampered store record must fail closed, never evade the
  // expiry comparisons through NaN or non-numeric timestamps.
  const validRecord = (record: unknown, at: number): record is SessionRecord<TData> => {
    if (typeof record !== "object" || record === null) return false;
    const r = record as Record<string, unknown>;
    return Object.hasOwn(r, "data")
      && Number.isFinite(r["createdAt"]) && Number.isFinite(r["expiresAt"])
      && Number.isFinite(r["lastSeenAt"])
      && (r["createdAt"] as number) <= (r["lastSeenAt"] as number)
      // Future timestamps fail closed (60 s explicit clock-skew allowance).
      && (r["createdAt"] as number) <= at + 60_000
      && (r["lastSeenAt"] as number) <= at + 60_000
      && (r["lastSeenAt"] as number) < (r["expiresAt"] as number)
      && at < (r["expiresAt"] as number)
      && (idleTimeoutSeconds === 0
        || at - (r["lastSeenAt"] as number) < idleTimeoutSeconds * 1000);
  };

  const authenticate = async (request: Request): Promise<AuthenticatedSession<TData> | null> => {
    const token = tokenFrom(request);
    if (token === null) return null;
    const key = await tokenKey(token);
    const record = await store.get(key);
    if (record === null) return null;
    const at = now();
    if (!validRecord(record, at)) {
      await store.delete(key);
      return null;
    }
    if (at - record.lastSeenAt >= 60_000 && typeof store.touch === "function") {
      await store.touch(key, at);
    }
    return { data: record.data, record };
  };

  return {
    issue,
    authenticate,
    rotate: async (request, data) => {
      if (typeof store.consume !== "function") {
        fail("rotate requires an atomic store.consume (get-and-delete)");
      }
      const token = tokenFrom(request);
      if (token === null) return null;
      const record = await store.consume(await tokenKey(token));
      if (record === null || !validRecord(record, now())) return null;
      return issue(data ?? record.data);
    },
    destroy: async (request) => {
      const token = tokenFrom(request);
      if (token !== null) await store.delete(await tokenKey(token));
      return { setCookie: setCookieFor("", 0) };
    },
    guard: (options) => guard({
      name: options?.name ?? "session",
      handler: async ({ request }): Promise<SessionGuardResult<TData>> => {
        const session = await authenticate(request);
        if (session === null && options?.optional !== true) {
          return problem(401, {
            title: "Unauthorized",
            status: 401,
            detail: "Authentication required.",
          });
        }
        return { session };
      },
    }),
  };
}
