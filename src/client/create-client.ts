/**
 * `createClient()` base configuration, fetch injection, explicit typed HTTP
 * methods, and path-parameter interpolation (M3-006–M3-008).
 *
 * Transport policy (M3-013): network, TLS, DNS, and abort failures from the
 * transport reject exactly as plain `fetch` rejects — never caught, wrapped,
 * converted into client results, or retried. Automatic retry is an
 * application-level responsibility; cancellation works through the native
 * AbortSignal passed via platform options.
 *
 * Runtime is platform-neutral: no Bun globals, no Proxy. The application type
 * parameter exists only at compile time and is fully erased — the client stores
 * just the normalized base URL, the transport function, and a small enumerable
 * set of method functions. Base URL normalization preserves origin and base
 * path; a base URL carrying a query or fragment is rejected instead of silently
 * dropping those parts.
 */
import type { HttpMethod } from "../core/types";
import type { ClientMethod, ClientRequestEscapeHatch } from "./types";
import { interpolatePath } from "./path";
import { appendQuery, serializeQuery } from "./query";
import { buildRequestInit } from "./request";
import type { ClientResult } from "./parse-response";
import { parseResponse } from "./parse-response";

/**
 * Transport callable accepted by `createClient` / `subscribeSse`.
 *
 * Deliberately the call signature only, not `typeof fetch`: when Bun's
 * types are in the graph (e.g. a shared server contract imported by a
 * browser client), `typeof fetch` also requires Bun's `preconnect`
 * property, so an ordinary browser-compatible wrapper
 * `(input, init) => globalThis.fetch(input, init)` fails to compile
 * even though the client only ever invokes the transport as a function
 * (#620). Deriving the parameters/return from `typeof fetch` keeps the
 * platform's exact input/init/response types — global `fetch` and Bun
 * session fetch remain assignable — without promising extra properties
 * an injected wrapper may not have. `LugasClient.fetch` therefore does
 * not expose `preconnect`; call `fetch.preconnect` on the global fetch
 * directly if needed.
 */
export type ClientFetch = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
) => ReturnType<typeof fetch>;

/** Default headers applied to every request; `undefined` values are skipped. */
export type ClientDefaultHeaders = Readonly<Record<string, string | undefined>>;

/**
 * Static default headers, or a provider resolved per request — the auth
 * channel: return the current bearer/session header and it is merged under
 * any per-call headers (per-call string values win). Providers may be async
 * (token refresh); a provider rejection rejects the call before dispatch.
 */
export type ClientHeadersProvider =
  | ClientDefaultHeaders
  | (() => ClientDefaultHeaders | Promise<ClientDefaultHeaders>);

/** Fetch credentials mode (own type: the DOM lib name is not in scope). */
export type ClientCredentials = "omit" | "same-origin" | "include";

export type ClientConfig = {
  /** Origin (+ optional base path). Trailing slashes are normalized. */
  readonly baseUrl: string | URL;
  /**
   * Transport override. Receives `(input, init)` exactly like the Fetch API.
   * Defaults to the global `fetch`, captured when the client is created.
   */
  readonly fetch?: ClientFetch | undefined;
  /** Default headers (auth) merged under per-call headers on every request. */
  readonly headers?: ClientHeadersProvider | undefined;
  /**
   * Default `credentials` mode (cookie-session apps use `"include"`).
   * A per-call platform `credentials` option wins.
   */
  readonly credentials?: ClientCredentials | undefined;
};

export type NormalizedBaseUrl = {
  readonly origin: string;
  readonly basePath: string;
};

const DIAGNOSTIC_PREFIX = "createClient():";

/** Parses and validates the base URL, failing early with a client diagnostic. */
export function normalizeBaseUrl(baseUrl: string | URL): NormalizedBaseUrl {
  let parsed: URL;
  try {
    parsed = baseUrl instanceof URL ? baseUrl : new URL(baseUrl);
  } catch {
    throw new Error(`${DIAGNOSTIC_PREFIX} invalid baseUrl ${JSON.stringify(String(baseUrl))}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${DIAGNOSTIC_PREFIX} baseUrl must use http(s), got '${parsed.protocol}'`);
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    throw new Error(
      `${DIAGNOSTIC_PREFIX} baseUrl must not include a query or hash; pass query parameters per request`,
    );
  }
  const basePath = parsed.pathname.replace(/\/+$/, "");
  return { origin: parsed.origin, basePath };
}

/** Joins the normalized base with a request path, preserving both. */
export function joinUrl(base: NormalizedBaseUrl, path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${base.origin}${base.basePath}${normalizedPath}`;
}

/** The supported uppercase HTTP verbs, matching Bun's native route method set. */
export const CLIENT_HTTP_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const satisfies readonly HttpMethod[];

/**
 * The typed Lugas client handle. `API` names the application contract for
 * compile-time method typing; it is never represented at runtime.
 */
export type LugasClient<API = unknown> = {
  /** Resolved base URL parts (frozen snapshot of configuration). */
  readonly baseUrl: NormalizedBaseUrl;
  /** The transport used for requests (injected or global). */
  readonly fetch: ClientFetch;
  readonly get: ClientMethod<API, "GET">;
  readonly post: ClientMethod<API, "POST">;
  readonly put: ClientMethod<API, "PUT">;
  readonly patch: ClientMethod<API, "PATCH">;
  readonly delete: ClientMethod<API, "DELETE">;
  readonly head: ClientMethod<API, "HEAD">;
  readonly options: ClientMethod<API, "OPTIONS">;
  /** Generic escape hatch; see `ClientRequestEscapeHatch`. */
  readonly request: ClientRequestEscapeHatch;
};

/**
 * Reads one structured-input slot at the runtime boundary. Compile-time
 * safety is provided by the `MethodCallInput` signature; this helper exists
 * because generic deferred types cannot be property-accessed directly here.
 */
function slot<K extends string>(input: unknown, key: K): unknown {
  if (typeof input !== "object" || input === null) {
    return undefined;
  }
  return (input as Record<string, unknown>)[key];
}

function isThenable(value: unknown): value is PromiseLike<ClientDefaultHeaders> {
  return (
    (typeof value === "object" || typeof value === "function")
    && value !== null
    && typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * Creates a typed client bound to a base URL and transport.
 * The `API` type parameter is accepted for end-to-end typing and erased:
 * methods are plain functions built here, so no Proxy or runtime route tree
 * is involved in dispatching.
 */
export function createClient<API = unknown>(config: ClientConfig): LugasClient<API> {
  if (typeof config !== "object" || config === null) {
    throw new Error(`${DIAGNOSTIC_PREFIX} config must be an object`);
  }
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (
    config.credentials !== undefined
    && config.credentials !== "omit"
    && config.credentials !== "same-origin"
    && config.credentials !== "include"
  ) {
    throw new Error(`${DIAGNOSTIC_PREFIX} credentials must be "omit", "same-origin", or "include"`);
  }
  const transport: ClientFetch =
    config.fetch ?? globalThis.fetch.bind(globalThis);
  const resolveDefaults = (): ClientDefaultHeaders | Promise<ClientDefaultHeaders> => {
    const provider = config.headers;
    if (provider === undefined) return {};
    return typeof provider === "function" ? provider() : provider;
  };
  const mergeHeaders = (defaults: ClientDefaultHeaders, perCall: unknown): Record<string, unknown> => {
    if (typeof defaults !== "object" || defaults === null || Array.isArray(defaults)) {
      throw new Error(`${DIAGNOSTIC_PREFIX} headers provider must return an object`);
    }
    // Header names are case-insensitive: normalize by lower-cased name so
    // a per-call "Authorization" reliably replaces a default
    // "authorization" instead of surviving as a second key.
    const merged: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(defaults)) {
      for (const existing of Object.keys(merged)) {
        if (existing.toLowerCase() === key.toLowerCase()) delete merged[existing];
      }
      merged[key] = value;
    }
    if (typeof perCall === "object" && perCall !== null && !Array.isArray(perCall)) {
      for (const [key, value] of Object.entries(perCall)) {
        // Per-call strings win; an explicit undefined keeps the default so
        // optional typed header slots cannot silently drop auth.
        if (value !== undefined) {
          for (const existing of Object.keys(merged)) {
            if (existing.toLowerCase() === key.toLowerCase()) delete merged[existing];
          }
          merged[key] = value;
        }
      }
      return merged;
    }
    // Non-object per-call headers reach buildRequestInit, which rejects them.
    return perCall === undefined ? merged : (perCall as Record<string, unknown>);
  };
  const withCredentials = (init: unknown): unknown => {
    if (config.credentials === undefined) return init;
    if (init === undefined || init === null) return { credentials: config.credentials };
    if (typeof init === "object" && !Array.isArray(init)
      && (init as Record<string, unknown>)["credentials"] === undefined) {
      return { ...(init as Record<string, unknown>), credentials: config.credentials };
    }
    return init;
  };
  const send = <TResult>(method: HttpMethod, path: string, input?: unknown): Promise<TResult> => {
    const dispatch = (defaults: ClientDefaultHeaders): Promise<TResult> => {
      const target = appendQuery(
        joinUrl(baseUrl, interpolatePath(path, slot(input, "params"))),
        serializeQuery(slot(input, "query")),
      );
      const built = buildRequestInit({
        method,
        headers: mergeHeaders(defaults, slot(input, "headers")),
        body: slot(input, "body"),
        init: withCredentials(slot(input, "init")),
      });
      const parse = async () => {
        const response: Response = await transport(target, built.init);
        return parseResponse(response, { method });
      };
      return parse() as Promise<TResult>;
    };
    const defaults = resolveDefaults();
    // Preserve synchronous diagnostics unless the provider is async.
    return isThenable(defaults)
      ? Promise.resolve(defaults).then(dispatch)
      : dispatch(defaults);
  };
  /**
   * Builds one typed method function. The internal implementation accepts
   * `(path, input?)` loosely; the public `ClientMethod` conditional-tuple
   * signature cannot be satisfied by a concrete arrow without an assertion,
   * because generic deferred variadic tuples are not forwardable. This is a
   * single documented assertion point; all compile-time enforcement happens
   * in the declared `LugasClient` types.
   */
  const methodFn = <M extends HttpMethod>(httpMethod: M): ClientMethod<API, Extract<M, HttpMethod>> =>
    ((path: string, input?: unknown) =>
      send(httpMethod, path, input)) as unknown as ClientMethod<API, Extract<M, HttpMethod>>;

  return Object.freeze({
    baseUrl,
    fetch: transport,
    get: methodFn("GET"),
    post: methodFn("POST"),
    put: methodFn("PUT"),
    patch: methodFn("PATCH"),
    delete: methodFn("DELETE"),
    head: methodFn("HEAD"),
    options: methodFn("OPTIONS"),
    request: (method, path) => {
      if (!(CLIENT_HTTP_METHODS as readonly string[]).includes(method)) {
        throw new Error(
          `${DIAGNOSTIC_PREFIX} unsupported request method ${JSON.stringify(String(method))}; expected one of ${CLIENT_HTTP_METHODS.join(", ")}`,
        );
      }
      const dispatch = (defaults: ClientDefaultHeaders): Promise<Response> => {
        const built = buildRequestInit({
          method,
          headers: mergeHeaders(defaults, undefined),
          init: withCredentials(undefined),
        });
        return transport(joinUrl(baseUrl, path), built.init);
      };
      const defaults = resolveDefaults();
      return isThenable(defaults)
      ? Promise.resolve(defaults).then(dispatch)
      : dispatch(defaults);
    },
  });
}
