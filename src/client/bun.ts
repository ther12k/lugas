/**
 * Bun-only client transport: `lugas/client/bun`.
 *
 * `lugas/client` stays platform-neutral (browser-safe, no Bun globals).
 * Server-side Bun callers that need an isolated connection pool, proxy, or
 * TLS settings opt in explicitly here and hand the resulting `fetch` to
 * `createClient({ fetch })`. The session wraps Bun's native
 * `Bun.FetchSession` (Bun >= 1.4.3): connections are never shared with plain
 * `fetch` or with another session.
 *
 * Fail-closed: when `Bun.FetchSession` is unavailable (older Bun or a
 * non-Bun runtime) this throws instead of silently falling back to the
 * global fetch, so pool/TLS/proxy isolation is never quietly lost.
 *
 * Validation split: Lugas validates only the options shape it owns —
 * `options` object, `keepAlive` boolean or positive finite
 * `idleTimeout`/`maxIdleSockets`, `proxy` URL string or `{ url }`
 * with a parseable URL, non-empty `unix` path — and throws a
 * `bunFetchSession():` diagnostic for those. Everything else
 * (`tls` fields, unknown top-level keys, extra keys inside
 * `proxy`/`keepAlive`) is passed through to the native
 * `Bun.FetchSession` constructor, whose validation is Bun's, not
 * Lugas's; malformed values there surface as native errors, not
 * `bunFetchSession():` diagnostics.
 */
import type { ClientFetch } from "./create-client";

export type BunFetchSessionTls = {
  readonly ca?: string | readonly string[] | undefined;
  readonly cert?: string | undefined;
  readonly key?: string | undefined;
  readonly passphrase?: string | undefined;
  readonly serverName?: string | undefined;
  readonly rejectUnauthorized?: boolean | undefined;
  readonly checkServerIdentity?:
    | ((hostname: string, cert: unknown) => Error | undefined)
    | undefined;
};

export type BunFetchSessionOptions = {
  /**
   * Connection reuse. `false` closes every connection after its response.
   * Object limits do not apply to HTTP/3 connections (Bun semantics).
   */
  readonly keepAlive?:
    | boolean
    | { readonly idleTimeout: number; readonly maxIdleSockets: number }
    | undefined;
  /** Proxy for this session's requests: URL string or `{ url }` object. */
  readonly proxy?: string | { readonly url: string } | undefined;
  /** TLS settings for this session's connections. */
  readonly tls?: BunFetchSessionTls | undefined;
  /** Send this session's requests over a Unix socket path. */
  readonly unix?: string | undefined;
};

export type BunFetchSession = {
  /**
   * Bound session fetch, ready for `createClient({ fetch })`. It has no
   * `preconnect` (Bun semantics); a `session` in request init does not
   * replace this session.
   */
  readonly fetch: ClientFetch;
  /**
   * Closes idle pooled connections. In-flight requests finish and the
   * session stays usable (Bun semantics). Safe to call more than once.
   */
  readonly close: () => void;
  readonly [Symbol.dispose]: () => void;
};

type NativeFetchSession = {
  readonly fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly close: () => void;
};

type NativeFetchSessionCtor = new (options?: BunFetchSessionOptions) => NativeFetchSession;

const DIAGNOSTIC_PREFIX = "bunFetchSession():";

function nativeCtor(): NativeFetchSessionCtor {
  const bun = (globalThis as { Bun?: { FetchSession?: unknown; version?: string } }).Bun;
  if (typeof bun?.FetchSession !== "function") {
    throw new Error(
      `${DIAGNOSTIC_PREFIX} Bun.FetchSession is unavailable` +
        (bun?.version ? ` on Bun ${bun.version}` : " outside the Bun runtime") +
        "; requires Bun >= 1.4.3 — refusing to fall back to global fetch " +
        "because pool/proxy/TLS isolation would be silently lost",
    );
  }
  return bun.FetchSession as NativeFetchSessionCtor;
}

function validate(options: BunFetchSessionOptions): void {
  if (typeof options !== "object" || options === null) {
    throw new Error(`${DIAGNOSTIC_PREFIX} options must be an object`);
  }
  const { keepAlive, proxy, unix } = options;
  if (keepAlive !== undefined && typeof keepAlive !== "boolean") {
    if (typeof keepAlive !== "object" || keepAlive === null) {
      throw new Error(`${DIAGNOSTIC_PREFIX} keepAlive must be a boolean or an object`);
    }
    for (const key of ["idleTimeout", "maxIdleSockets"] as const) {
      const value = keepAlive[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        throw new Error(`${DIAGNOSTIC_PREFIX} keepAlive.${key} must be a positive number`);
      }
    }
  }
  if (proxy !== undefined) {
    const url = typeof proxy === "string" ? proxy : proxy?.url;
    if (typeof url !== "string" || url === "") {
      throw new Error(`${DIAGNOSTIC_PREFIX} proxy must be a URL string or an object with a url`);
    }
    try {
      new URL(url);
    } catch {
      throw new Error(`${DIAGNOSTIC_PREFIX} proxy url is not a valid URL`);
    }
  }
  if (unix !== undefined && (typeof unix !== "string" || unix === "")) {
    throw new Error(`${DIAGNOSTIC_PREFIX} unix must be a non-empty socket path`);
  }
}

/**
 * Creates an explicit Bun fetch session for `createClient({ fetch })`:
 *
 * ```ts
 * import { createClient } from "lugas/client";
 * import { bunFetchSession } from "lugas/client/bun";
 *
 * const session = bunFetchSession({ keepAlive: { idleTimeout: 30, maxIdleSockets: 16 } });
 * const client = createClient({ baseUrl, fetch: session.fetch });
 * // later: session.close();
 * ```
 */
export function bunFetchSession(options: BunFetchSessionOptions = {}): BunFetchSession {
  validate(options);
  const session = new (nativeCtor())(options);
  const close = () => session.close();
  return Object.freeze({
    fetch: session.fetch as ClientFetch,
    close,
    [Symbol.dispose]: close,
  });
}
