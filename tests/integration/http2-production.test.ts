/**
 * Bun 1.5 HTTP/2 + production-default audit.
 *
 * The transport case uses cleartext h2c prior knowledge (node:http2) so CI
 * needs no certificate fixture. It proves the ordinary Lugas pipeline over
 * HTTP/2: CSRF origin + cookie auth, body budget, Set-Cookie, and redacted
 * errors. WebSocket origin is checked on the HTTP/1.1 fallback of the same
 * listener because Bun does not support WebSocket upgrade over HTTP/2.
 * On the Bun 1.4.0 compatibility floor the test checks pre-bind rejection
 * instead of h2c; validation and production-default cases still run.
 */
import { describe, expect, test } from "bun:test";
import { connect, constants, type ClientHttp2Session } from "node:http2";
import {
  cookie,
  csrfGuard,
  defineApp,
  guard,
  json,
  parseCookies,
  route,
  websocket,
  websocketOriginGuard,
} from "../../src/index";

const TRUSTED = "https://app.example.test";
const FOREIGN = "https://other.example.test";
const SESSION = "__Host-session=test-session";
const SECRET = "http2-secret-must-not-leak";

const bunSupportsHttp2 = (() => {
  const [major = 0, minor = 0, patch = 0] = Bun.version.split(".").map((part) => Number.parseInt(part, 10));
  return major > 1 || (major === 1 && (minor > 4 || (minor === 4 && patch >= 1)));
})();

const auth = guard({
  name: "auth",
  handler: ({ request }) => parseCookies(request)["__Host-session"] === "test-session"
    ? { user: "test-user" }
    : json(401, { error: "unauthorized" }),
});

const acceptingBody = {
  "~standard": {
    version: 1 as const,
    vendor: "lugas.test",
    validate: (value: unknown) => ({ value }),
  },
};

function diagnosticCode(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code ?? "no-code";
  }
  return "no-throw";
}

describe("serve protocol validation and production default", () => {
  test.skipIf(bunSupportsHttp2)("http2:true on the compatibility floor fails before native bind", () => {
    const app = defineApp({ routes: { "/": route({ handler: () => json(200, { ok: true }) }) } });
    const code = diagnosticCode(() => {
      const server = app.serve({ port: 0, hostname: "127.0.0.1", http2: true });
      server.stop(true);
    });
    expect(code).toBe("LUGAS_SERVE_005");
  });

  test("non-boolean development/http2 and orphaned http1:false fail closed", () => {
    const app = defineApp({ routes: { "/": route({ handler: () => json(200, { ok: true }) }) } });
    expect(diagnosticCode(() => app.serve({ port: 0, development: "yes" as never }))).toBe("LUGAS_SERVE_001");
    expect(diagnosticCode(() => app.serve({ port: 0, http2: "yes" as never }))).toBe("LUGAS_SERVE_001");
    expect(diagnosticCode(() => app.serve({ port: 0, http1: false }))).toBe("LUGAS_SERVE_003");
  });

  test("websocket routes reject http1:false even when http2 is enabled", () => {
    const app = defineApp({
      routes: { "/ws": { GET: websocket({ message: () => {} }) } },
    });
    expect(diagnosticCode(() => app.serve({ port: 0, http1: false, http2: true }))).toBe("LUGAS_SERVE_004");
  });

  test("omitted development does not expose a custom fallback error", async () => {
    const app = defineApp({ routes: { "/known": route({ handler: () => json(200, { ok: true }) }) } });
    const server = app.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => { throw new Error(SECRET); },
    });
    try {
      // Direct listener assertion: this isolates the development:false
      // default from the safeUserFetch redaction asserted below.
      expect(server.development).toBe(false);
      const response = await fetch(new URL("/missing", server.url));
      const body = await response.text();
      expect(response.status).toBeGreaterThanOrEqual(500);
      expect(body).not.toContain(SECRET);
      expect(body.toLowerCase()).not.toContain("stack");
    } finally {
      server.stop(true);
    }
    const devServer = app.serve({ port: 0, hostname: "127.0.0.1", development: true });
    try {
      expect(devServer.development).toBe(true);
    } finally {
      devServer.stop(true);
    }
  });
});

type H2Result = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

function h2Request(
  session: ClientHttp2Session,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
): Promise<H2Result> {
  return new Promise((resolve, reject) => {
    const req = session.request({
      [constants.HTTP2_HEADER_METHOD]: method,
      [constants.HTTP2_HEADER_PATH]: path,
      ...headers,
    });
    const timer = setTimeout(() => {
      req.close();
      reject(new Error(`HTTP/2 ${method} ${path} timed out`));
    }, 5000);
    let status = 0;
    let responseHeaders: H2Result["headers"] = {};
    const chunks: Buffer[] = [];
    req.on("response", (received) => {
      status = Number(received[constants.HTTP2_HEADER_STATUS] ?? 0);
      responseHeaders = received as H2Result["headers"];
    });
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.on("end", () => {
      clearTimeout(timer);
      resolve({ status, headers: responseHeaders, body: Buffer.concat(chunks).toString("utf8") });
    });
    if (body === undefined) req.end();
    else req.end(body);
  });
}

describe.skipIf(!bunSupportsHttp2)("Bun HTTP/2 pipeline (evidence job: Bun 1.5.0)", () => {
  test("body budget, CSRF, cookie, redacted error, and WS origin compose", async () => {
    let writes = 0;
    let opened = 0;
    const app = defineApp({
      secureHeaders: true,
      routes: {
        "/account": {
          POST: route({
            before: [csrfGuard({ trustedOrigins: [TRUSTED] }), auth],
            budget: 32,
            body: acceptingBody,
            handler: () => json(200, { writes: ++writes }, {
              headers: [["set-cookie", cookie("__Host-session", "rotated", {
                path: "/", secure: true, httpOnly: true, sameSite: "lax",
              })]],
            }),
          }),
        },
        "/boom": route({ handler: () => { throw new Error(SECRET); } }),
        "/ws": {
          GET: websocket({
            before: [websocketOriginGuard({ trustedOrigins: [TRUSTED] }), auth],
            open: () => { opened++; },
            message: (socket, message, { user }) => socket.send(`${user}: ${message}`),
          }),
        },
      },
    });
    const server = app.serve({ port: 0, hostname: "127.0.0.1", http2: true });
    const session = connect(`http://127.0.0.1:${server.port}`);
    try {
      const foreign = await h2Request(session, "POST", "/account", {
        "content-type": "application/json", origin: FOREIGN, cookie: SESSION,
      }, JSON.stringify({ ok: true }));
      expect(foreign.status).toBe(403);
      expect(writes).toBe(0);

      const accepted = await h2Request(session, "POST", "/account", {
        "content-type": "application/json", origin: TRUSTED, cookie: SESSION,
      }, JSON.stringify({ ok: true }));
      expect(accepted.status).toBe(200);
      expect(JSON.parse(accepted.body)).toEqual({ writes: 1 });
      expect(String(accepted.headers["set-cookie"])).toContain("__Host-session=rotated");
      expect(accepted.headers["x-content-type-options"]).toBe("nosniff");

      const oversized = await h2Request(session, "POST", "/account", {
        "content-type": "application/json", origin: TRUSTED, cookie: SESSION,
      }, JSON.stringify({ value: "x".repeat(64) }));
      expect(oversized.status).toBe(413);
      expect(JSON.parse(oversized.body)).toMatchObject({ code: "BODY_BUDGET_EXCEEDED" });
      expect(writes).toBe(1);

      const boom = await h2Request(session, "GET", "/boom", {});
      expect(boom.status).toBe(500);
      expect(boom.body).not.toContain(SECRET);
      expect(boom.body.toLowerCase()).not.toContain("stack");

      // Same listener, HTTP/1.1 fallback: foreign WS origin never opens,
      // trusted origin + cookie echoes. This does not claim WS over h2.
      const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
      const foreignSocket = new WebSocket(wsUrl, { headers: { origin: FOREIGN, cookie: SESSION } as never });
      const rejected = Promise.withResolvers<void>();
      const rejectTimer = setTimeout(() => rejected.reject(new Error("foreign WS rejection timed out")), 3000);
      foreignSocket.onopen = () => rejected.reject(new Error("foreign WS opened"));
      foreignSocket.onerror = () => rejected.resolve();
      foreignSocket.onclose = () => rejected.resolve();
      try {
        await rejected.promise;
        expect(opened).toBe(0);
      } finally {
        clearTimeout(rejectTimer);
        foreignSocket.close();
      }

      const socket = new WebSocket(wsUrl, { headers: { origin: TRUSTED, cookie: SESSION } as never });
      const echo = Promise.withResolvers<unknown>();
      const echoTimer = setTimeout(() => echo.reject(new Error("trusted WS echo timed out")), 3000);
      socket.onopen = () => socket.send("hello");
      socket.onmessage = (event) => echo.resolve(event.data);
      socket.onerror = () => echo.reject(new Error("trusted WS errored"));
      socket.onclose = (event) => echo.reject(new Error(`trusted WS closed: ${event.code}`));
      try {
        expect(await echo.promise).toBe("test-user: hello");
        expect(opened).toBe(1);
      } finally {
        clearTimeout(echoTimer);
        socket.close();
      }
    } finally {
      session.close();
      server.stop(true);
    }
  });
});
