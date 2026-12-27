/** Native Bun server assembly for `app.serve()` (M1-015, M4R1-001, M7-004). */
import { markTransportRequest, registerServerCeiling } from "./body-budget";
import { defaultNotFound, withErrorPolicy } from "./error-policy";
import { diagnostic } from "./diagnostics";
import { corsWrapFallback } from "./cors";
import { wrapLogFallback } from "./logging";
import { startLifecycle, type LugasLifecycle, type ShutdownOptions } from "./lifecycle";
import { applySecureHeaders } from "./production";
import { telemetryTrackTask, wrapTelemetryFallback } from "./telemetry";
import type { PreparedApp, SafeServeOptions } from "./prepared-app";

export type { SafeServeOptions } from "./prepared-app";
export type { LugasLifecycle, ShutdownOutcome, ShutdownOptions } from "./lifecycle";

/** Bun server augmented with the ADR-0020 lifecycle handle. */
export type LugasServer = Bun.Server<unknown> & { readonly lugasLifecycle: LugasLifecycle };

type RouteHandler = (request: Request, server: Bun.Server<unknown>) => Response | Promise<Response>;

/** Mark provenance only in the callbacks installed on the native router. */
function listenerRoutes(prepared: PreparedApp): Readonly<Record<string, unknown>> {
  const framed = (handler: RouteHandler): RouteHandler => (request, server) => {
    markTransportRequest(request);
    return handler(request, server);
  };
  let routes: Record<string, unknown> | undefined;
  const methodMaps = new Map<string, Record<string, unknown>>();
  for (const { path, method, validates } of prepared.facts) {
    if (!validates.includes("body")) continue;
    routes ??= { ...prepared.bunRoutes };
    if (method === "*") {
      routes[path] = framed(routes[path] as RouteHandler);
    } else {
      let methods = methodMaps.get(path);
      if (methods === undefined) {
        methods = { ...(routes[path] as Record<string, unknown>) };
        methodMaps.set(path, methods);
        routes[path] = methods;
      }
      methods[method] = framed(methods[method] as RouteHandler);
    }
  }
  return routes ?? prepared.bunRoutes;
}

/**
 * Second-line fallback for a failing CUSTOM notFound policy (M6R2 #288),
 * mirroring the onError redaction contract from M6R1-008: throw, rejection,
 * or non-Response falls back to the default redacted 404 problem — never
 * Bun's development error page.
 */
function safeNotFound(
  policy: (request: Request) => Response | Promise<Response>,
): (request: Request) => Response | Promise<Response> {
  return (request: Request) => {
    if (policy === defaultNotFound) return defaultNotFound(request);
    try {
      const result = policy(request);
      if (!(result instanceof Response) && result != null && typeof (result as PromiseLike<unknown>).then === "function") {
        return Promise.resolve(result)
          .then((resolved) => (resolved instanceof Response ? resolved : defaultNotFound(request)))
          .catch(() => defaultNotFound(request));
      }
      return result instanceof Response ? result : defaultNotFound(request);
    } catch {
      return defaultNotFound(request);
    }
  };
}

function hasTlsPair(entry: unknown): boolean {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
  // Read on the caller's object so getter receivers (incl. private fields)
  // stay intact; the same entry object is forwarded to Bun unchanged.
  const { key, cert } = entry as Bun.TLSOptions;
  const present = (value: unknown) => value != null && !(Array.isArray(value) && value.length === 0);
  return present(key) && present(cert);
}

/**
 * Starts a Bun server from the canonical prepared graph. Never reads user
 * configuration: routing structure was snapshotted, classified, and compiled
 * exactly once inside `defineApp()` (see prepareApp).
 *
 * Lifecycle (M7-004, ADR-0020): service `init` hooks start once the bind
 * succeeds (a failed bind runs no init) and Lugas handlers are gated on
 * their completion (see prepareApp), so no Lugas
 * handler executes before the services it uses are ready. The server handle
 * gains `lugasLifecycle`: `ready`, idempotent `shutdown()` (stop accepting →
 * drain under deadline → reverse-order disposal → distinct outcomes),
 * `track()` for application work the drain must wait for, and opt-in
 * SIGINT/SIGTERM handling via `options.shutdown.signals`.
 */
export function serveApp(prepared: PreparedApp, options: SafeServeOptions = {}): LugasServer {
  const userFetch = options.fetch;
  const wsHub = prepared.websocketHub;
  // Per-server socket view: shutting down one listener of a multiply-served
  // app must close only that listener's sockets (ADR-0028 close semantics),
  // never a sibling's.
  const serverSockets = new Set<Bun.ServerWebSocket<unknown>>();
  const serverRef: { current: Bun.Server<unknown> | undefined } = { current: undefined };
  // CA-22: every serve-time validation runs BEFORE startLifecycle, so a
  // rejected serve() never runs service init (and never needs rollback).
  // M7-003: the ceiling is the explicitly configured serve-time
  // `maxRequestBodySize`. Above-ceiling budgets are rejected at startup;
  // otherwise the ceiling is bound to this listener for clamping.
  const ceiling = options.maxRequestBodySize;
  // SEC-001: Bun accepts non-finite/non-integer ceilings without complaint;
  // a NaN/Infinity ceiling would silently disable clamping comparisons, so
  // the numeric domain is validated here, before bind and lifecycle init.
  if (ceiling !== undefined && (typeof ceiling !== "number" || !Number.isSafeInteger(ceiling) || ceiling <= 0)) {
    throw diagnostic("LUGAS_BODY_001", "serve(): 'maxRequestBodySize' must be a positive integer number of bytes", {
      hint: "the server ceiling clamps every body budget; omit it to use Bun's runtime default",
      context: { key: "maxRequestBodySize" },
    });
  }
  // #517: an invalid shutdown deadline must fail closed before bind/init.
  // NaN/Infinity would make every deadline comparison false (drain never
  // expires); a non-object `shutdown` or non-boolean `signals` would be
  // silently ignored. Same pre-bind discipline as the ceiling check above.
  const shutdownOptions: unknown = options.shutdown;
  // Snapshot the validated primitives: the coordinator must never re-read
  // the caller's mutable object (a getter/mutation after validation could
  // otherwise swap in a NaN deadline or leak signal listeners, #517).
  let shutdownSnapshot: ShutdownOptions | undefined;
  if (shutdownOptions !== undefined) {
    const invalid = (key: string): never => {
      throw diagnostic("LUGAS_SERVE_006", `serve(): 'shutdown.${key}' is invalid`, {
        hint: "shutdown is an object; drainDeadlineMs is a non-negative integer number of milliseconds and signals is a boolean",
        context: { key: `shutdown.${key}` },
      });
    };
    if (typeof shutdownOptions !== "object" || shutdownOptions === null || Array.isArray(shutdownOptions)) {
      throw diagnostic("LUGAS_SERVE_006", "serve(): 'shutdown' must be an object", {
        hint: "shutdown is an object; drainDeadlineMs is a non-negative integer number of milliseconds and signals is a boolean",
        context: { key: "shutdown" },
      });
    }
    for (const key of Object.keys(shutdownOptions)) {
      if (key !== "drainDeadlineMs" && key !== "signals") invalid(key);
    }
    const { drainDeadlineMs, signals } = shutdownOptions as ShutdownOptions;
    if (drainDeadlineMs !== undefined && (typeof drainDeadlineMs !== "number" || !Number.isSafeInteger(drainDeadlineMs) || drainDeadlineMs < 0)) {
      invalid("drainDeadlineMs");
    }
    if (signals !== undefined && typeof signals !== "boolean") {
      invalid("signals");
    }
    shutdownSnapshot = Object.freeze({
      ...(drainDeadlineMs !== undefined ? { drainDeadlineMs } : {}),
      ...(signals !== undefined ? { signals } : {}),
    });
  }
  if (typeof ceiling === "number") {
    const over: string[] = [];
    if (prepared.budgets.appDefault !== undefined && prepared.budgets.appDefault > ceiling) {
      over.push(`application default ${prepared.budgets.appDefault}`);
    }
    for (const routeBudget of prepared.budgets.routeBudgets) {
      if (routeBudget > ceiling) over.push(`route budget ${routeBudget}`);
    }
    if (over.length > 0) {
      throw diagnostic("LUGAS_BODY_003", `serve(): body budget above the server ceiling (${ceiling}): ${over[0]}`, {
        hint: "an override relaxes the default, never the ceiling; lower the budget or raise maxRequestBodySize",
        context: { ceiling, count: over.length },
      });
    }
  }
  // M9-003 (ADR-0028): one Bun websocket handler multiplexes every websocket
  // route through the upgrade data key. An application-supplied `websocket`
  // option would shadow the compiled routes, so the conflict fails closed.
  if (wsHub !== null && options.websocket !== undefined) {
    throw diagnostic("LUGAS_WS_002", "serve(): custom 'websocket' option conflicts with declared websocket() routes", {
      hint: "websocket routes are served by Lugas; handle sockets in the route's message/open/close/drain handlers",
      context: { routes: wsHub.routes.size },
    });
  }
  // M8-001 (ADR-0022): the CORS policy also covers the fetch fallback —
  // unmatched paths AND method-mismatched requests (including preflights on
  // paths without a declared OPTIONS entry) arrive here through Bun's own
  // routing. A user-supplied fetch is wrapped with the same policy.
  // M8-003 (ADR-0024): logging wraps inside CORS (outermost stays CORS so
  // preflights are not access-logged) and outside the fallback logic.
  // M9-004: the not-found fallback is a pipeline response, so the
  // secure-headers policy covers it (fill-if-absent, ADR-0029).
  const secureFallback = prepared.secureHeaders !== undefined && userFetch === undefined
    ? (request: Request): Response | Promise<Response> => {
        const out: Response | Promise<Response> = safeNotFound(prepared.notFound)(request);
        return out instanceof Response ? applySecureHeaders(prepared.secureHeaders!, out) : Promise.resolve(out).then((r) => applySecureHeaders(prepared.secureHeaders!, r));
      }
    : undefined;
  const plainFallback = secureFallback ?? ((request: Request) => safeNotFound(prepared.notFound)(request));
  // M9-006 (ADR-0032): the not-found fallback reports telemetry too
  // (route "-"); request ids reuse the logging pipeline's convention.
  // A custom fetch fallback is still inside the production error boundary:
  // sync throws and async rejections go through the app error policy (with
  // its redacted second-line fallback), never Bun's development page or a
  // dropped connection carrying the thrown value.
  const safeUserFetch = userFetch === undefined
    ? undefined
    : withErrorPolicy((request, server) => userFetch(request, server as Bun.Server<unknown>), prepared.onError, "serve fetch fallback");
  const baseFetchUnwrapped: (request: Request, server: Bun.Server<unknown>) => Response | Promise<Response> =
    safeUserFetch ?? plainFallback;
  const baseFetch =
    prepared.telemetry !== undefined && userFetch === undefined
      ? wrapTelemetryFallback(prepared.telemetry, prepared.telemetryRegistry, undefined, baseFetchUnwrapped)
      : baseFetchUnwrapped;
  const loggedFetch = prepared.logging !== undefined ? wrapLogFallback(prepared.logging, baseFetch) : baseFetch;
  const fetchHandler = prepared.cors !== undefined ? corsWrapFallback(prepared.cors, loggedFetch) : loggedFetch;

  // Validate the same snapshot Bun will receive, without reading accessors twice.
  const bunOptions = {
    ...options,
    // Production-safe across the supported Bun range: Bun 1.4 defaults to
    // development unless NODE_ENV=production, while Bun 1.5 defaults to
    // production. Only an explicit development:true opts back in.
    development: options.development ?? false,
    routes: listenerRoutes(prepared),
    fetch: fetchHandler,
    ...(wsHub !== null ? { websocket: wsHub.bunHandler(serverSockets) } : {}),
  };
  const { development, http1, http2, http3, tls } = bunOptions;
  for (const [key, value] of [["development", development], ["http1", http1], ["http2", http2], ["http3", http3]] as const) {
    if (value !== undefined && typeof value !== "boolean") {
      throw diagnostic("LUGAS_SERVE_001", `serve(): '${key}' must be a boolean`, {
        hint: "use true or false, or omit the option to use Bun's default",
        context: { key },
      });
    }
  }
  if (http3 === true) {
    const hasNestedPair = Array.isArray(tls) ? tls.some(hasTlsPair) : hasTlsPair(tls);
    if (!hasNestedPair && !hasTlsPair(bunOptions)) {
      throw diagnostic("LUGAS_SERVE_002", "serve(): 'http3: true' requires a TLS key and certificate pair", {
        hint: "set key and cert together in one tls entry or at the top level, or omit http3",
        context: { key: "http3" },
      });
    }
  }
  if (http1 === false && http2 !== true && http3 !== true) {
    throw diagnostic("LUGAS_SERVE_003", "serve(): 'http1: false' requires 'http2: true' or 'http3: true'", {
      hint: "leave HTTP/1.1 enabled, enable HTTP/2, or explicitly enable HTTP/3 with TLS",
      context: { key: "http1" },
    });
  }
  if (http1 === false && wsHub !== null) {
    throw diagnostic("LUGAS_SERVE_004", "serve(): websocket routes require HTTP/1.1 upgrade support", {
      hint: "leave http1 enabled for websocket routes; Bun does not support WebSocket upgrade over HTTP/2 or HTTP/3",
      context: { key: "http1", routes: wsHub.routes.size },
    });
  }
  if (http2 === true) {
    const [major = 0, minor = 0, patch = 0] = Bun.version.split(".").map((part) => Number.parseInt(part, 10));
    const supported = major > 1 || (major === 1 && (minor > 4 || (minor === 4 && patch >= 1)));
    if (!supported) {
      throw diagnostic("LUGAS_SERVE_005", "serve(): 'http2: true' requires Bun 1.4.1 or newer", {
        hint: "upgrade Bun to 1.4.1 or newer (Lugas HTTP/2 evidence is on Bun 1.5.0), or omit http2",
        context: { key: "http2", bunVersion: Bun.version },
      });
    }
  }

  // CA-22 (Dot review round): bind BEFORE starting the lifecycle. A
  // Bun.serve() failure (e.g. EADDRINUSE) then runs no service init at
  // all, so there is no asynchronous rollback disposal that could land
  // after an immediate retry in the caller's catch block and dispose
  // the retry's (same-object) services underneath a settled traffic
  // gate. The gate stays closed until init settles: serveApp arms it
  // synchronously below, in the same tick as the bind, so no request
  // handler can interleave (JS single thread) and observe the
  // pre-arming gate.
  const server = Bun.serve(bunOptions as Bun.Serve.Options<any>) as Bun.Server<unknown>;
  if (wsHub !== null) wsHub.serverRef.current = server;
  serverRef.current = server;
  const lifecycle = startLifecycle({
    serverRef,
    services: prepared.lifecycleServices,
    serviceSlots: prepared.serviceSlots,
    options: shutdownSnapshot,
    // ADR-0028: close open sockets before draining; they do not finish on
    // their own. Scoped to this server's connections, not the shared hub.
    onStopAccepting: wsHub === null
      ? undefined
      : () => {
          for (const ws of serverSockets) {
            try {
              ws.close(1001, "server shutting down");
            } catch {
              // Already closed by the peer — best-effort close-with-reason.
            }
          }
          serverSockets.clear();
          // This server must not outlive its role as the hub's fallback
          // upgrade target: a stopped target turns unrecorded handshakes
          // into failed upgrades for every other listener. Handshakes
          // recorded per request (see websocket-hub) never consult it;
          // only clear when this server owns the slot.
          if (wsHub.serverRef.current === server) wsHub.serverRef.current = undefined;
        },
    onStartupFailure: (error) => {
      let message: string;
      try {
        message = error instanceof Error ? error.message : String(error);
      } catch {
        message = "unprintable error value";
      }
      console.error(`[lugas] service initialization failed: ${message}`);
    },
  });
  // SEC-001 (Dot review): bind the ceiling to THIS listener only, after
  // Bun.serve() succeeds — a failed serve() registers nothing, and a
  // later listener with a different ceiling cannot change this one's
  // parser behavior. (JS is single-threaded and serveApp returns
  // synchronously, so no request handler can run before this arming.)
  registerServerCeiling(prepared.budgets, server, typeof ceiling === "number" ? ceiling : undefined);
  // Hold traffic until initialization settles; a startup failure answers
  // held requests with a redacted 503 problem (see prepareApp gateHandler).
  // When no lifecycle services are registered, the gate remains settled
  // immediately. A settled gate is never reset — a second serve() of an
  // already-ready app must not re-hold traffic. Only an unsettled gate
  // (first serve, or retry after startup failure) is (re-)armed.
  if (prepared.lifecycleServices.length > 0 && !prepared.trafficGate.settled) {
    prepared.trafficGate.gate = lifecycle.ready;
    void lifecycle.ready.then(
      () => {
        prepared.trafficGate.settled = true;
      },
      () => {
        prepared.trafficGate.settled = false; // startup failure: readiness stays 503
      },
    );
  }

  const lifecycleHandle: LugasLifecycle = {
    ready: lifecycle.ready,
    shutdown: lifecycle.shutdown,
    // M9-006 (ADR-0032): track(task, request?) correlates detached work
    // with the request's telemetry state — request.end waits for it. The
    // drain still waits for every tracked task either way (ADR-0020).
    track: (task: Promise<unknown>, request?: Request) => {
      if (request !== undefined && prepared.telemetry !== undefined) {
        telemetryTrackTask(prepared.telemetry, prepared.telemetryRegistry, request, task);
      }
      lifecycle.track(task);
    },
  };
  const lugasServer = server as LugasServer;
  Object.defineProperty(lugasServer, "lugasLifecycle", {
    value: Object.freeze(lifecycleHandle),
    enumerable: false,
    writable: false,
  });
  return lugasServer;
}
