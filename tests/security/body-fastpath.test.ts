/**
 * SEC-001 native body fast path: transport-framed requests with a declared
 * Content-Length within the effective budget read via the platform
 * arrayBuffer(); every other shape (chunked, no/invalid/duplicate
 * Content-Length, Transfer-Encoding present, synthetic direct-pipeline
 * requests) keeps the bounded counting reader. The 413 / ceiling / override
 * contract is identical on both paths.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { defineApp, form, json, route } from "../../src";
import { parseJsonBody } from "../../src/internal/parse-json-body";

const schema = {
  "~standard": { version: 1, vendor: "lugas.test", validate: (v: unknown) => ({ value: v }) },
} as never;

const jsonBody = (size: number) =>
  JSON.stringify({ v: "x".repeat(size - JSON.stringify({ v: "" }).length) });

function endlessStream(chunk: Uint8Array, state: { pulls: number; cancelled: boolean }) {
  return new ReadableStream(
    {
      pull(controller) {
        state.pulls += 1;
        controller.enqueue(chunk);
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
}

describe("SEC-001 body native fast path", () => {
  test("transport-framed Content-Length within budget parses; above budget refuses 413", async () => {
    const ok = await parseJsonBody(
      new Request("http://localhost/u", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "7" },
        body: '{"a":1}',
      }),
      16,
      true,
    );
    expect(ok).toEqual({ ok: true, data: { a: 1 } });

    const over = await parseJsonBody(
      new Request("http://localhost/u", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "17" },
        body: jsonBody(17),
      }),
      16,
      true,
    );
    if (over.ok) throw new Error("accepted Content-Length above budget");
    expect(over.error).toBe("body_budget_exceeded");
    expect(over.response.status).toBe(413);
  });

  test("live framed JSON and multipart bodies take the native fast path", async () => {
    const app = defineApp({
      routes: {
        "/json": { POST: route({ body: schema, handler: ({ body }) => json(200, body) }) },
        "/form": route({ body: form(), handler: ({ body }) => json(200, body.fields) }),
      },
    });
    const server = app.serve({ port: 0, development: false });
    const arrayBuffer = spyOn(Request.prototype, "arrayBuffer");
    try {
      const jsonResponse = await fetch(new URL("/json", server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"a":1}',
      });
      expect(jsonResponse.status).toBe(200);
      expect(await jsonResponse.json()).toEqual({ a: 1 });
      expect(arrayBuffer).toHaveBeenCalledTimes(1);

      const fields = new FormData();
      fields.set("field", "value");
      const formResponse = await fetch(new URL("/form", server.url), { method: "POST", body: fields });
      expect(formResponse.status).toBe(200);
      expect(await formResponse.json()).toEqual({ field: "value" });
      expect(arrayBuffer).toHaveBeenCalledTimes(2);
    } finally {
      arrayBuffer.mockRestore();
      server.stop(true);
    }
  });

  test("fast-path backstop: received bytes above budget refuse even when Content-Length understates", async () => {
    const result = await parseJsonBody(
      new Request("http://localhost/u", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "1" },
        body: jsonBody(64),
      }),
      16,
      true,
    );
    if (result.ok) throw new Error("trusted understated Content-Length");
    expect(result.error).toBe("body_budget_exceeded");
  });

  test("Transfer-Encoding present forces the bounded reader (stops pulling, cancels)", async () => {
    const state = { pulls: 0, cancelled: false };
    const result = await parseJsonBody(
      new Request("http://localhost/u", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": "1",
          "transfer-encoding": "chunked",
        },
        body: endlessStream(new TextEncoder().encode(jsonBody(64)), state),
      }),
      16,
      true,
    );
    if (result.ok) throw new Error("accepted chunked body above budget");
    expect(result.error).toBe("body_budget_exceeded");
    expect(state.cancelled).toBe(true);
    expect(state.pulls).toBe(1);
  });

  test("non-decimal Content-Length forces the bounded reader", async () => {
    const state = { pulls: 0, cancelled: false };
    const result = await parseJsonBody(
      new Request("http://localhost/u", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "1, 1" },
        body: endlessStream(new TextEncoder().encode(jsonBody(64)), state),
      }),
      16,
      true,
    );
    if (result.ok) throw new Error("accepted duplicate Content-Length body above budget");
    expect(result.error).toBe("body_budget_exceeded");
    expect(state.cancelled).toBe(true);
    expect(state.pulls).toBe(1);
  });

  test("synthetic request (not transport-framed) never trusts Content-Length", async () => {
    const state = { pulls: 0, cancelled: false };
    const result = await parseJsonBody(
      new Request("http://localhost/u", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "1" },
        body: endlessStream(new TextEncoder().encode(jsonBody(64)), state),
      }),
      16,
      false,
    );
    if (result.ok) throw new Error("trusted synthetic Content-Length");
    expect(result.error).toBe("body_budget_exceeded");
    expect(state.cancelled).toBe(true);
    expect(state.pulls).toBe(1);
  });

  test("a real server argument clamps the budget but does not frame a synthetic request", async () => {
    const app = defineApp({
      routes: { "/echo": { POST: route({ body: schema, handler: () => json(200, {}) }) } },
    });
    const server = app.serve({ port: 0, development: false, maxRequestBodySize: 16 });
    try {
      let pulls = 0;
      let cancelled = false;
      const chunk = new TextEncoder().encode(jsonBody(17));
      const body = new ReadableStream({
        pull(controller) {
          pulls += 1;
          controller.enqueue(chunk);
          if (pulls === 3) controller.close();
        },
        cancel() {
          cancelled = true;
        },
      }, { highWaterMark: 0 });
      const request = new Request(new URL("/echo", server.url).href, {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "1" },
        body,
      });
      const { POST } = app.prepared.bunRoutes["/echo"] as {
        POST: (request: Request, server: Bun.Server<unknown>) => Response | Promise<Response>;
      };
      const arrayBuffer = spyOn(request, "arrayBuffer");
      const response = await POST(request, server);
      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({ code: "BODY_BUDGET_EXCEEDED" });
      expect(pulls).toBe(1);
      expect(cancelled).toBe(true);
      expect(arrayBuffer).not.toHaveBeenCalled();
    } finally {
      server.stop(true);
    }
  });

  test.each(["Uint8Array", "Buffer"])("bounded reader snapshots chunks from a reused %s", async (kind) => {
    const chunk = kind === "Buffer" ? Buffer.alloc(4) : new Uint8Array(4);
    const encoder = new TextEncoder();
    let pulls = 0;
    const body = new ReadableStream({
      pull(controller) {
        switch (pulls++) {
          case 0:
            chunk.set(encoder.encode('{"a"'));
            controller.enqueue(chunk);
            break;
          case 1:
            controller.enqueue(new Uint8Array(0));
            break;
          case 2:
            chunk.set(encoder.encode(":1} "));
            controller.enqueue(chunk);
            controller.close();
            break;
        }
      },
    }, { highWaterMark: 0 });
    const request = new Request("http://localhost/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    expect(await parseJsonBody(request, 8)).toEqual({ ok: true, data: { a: 1 } });
  });

  test("live server: Content-Length, chunked, route override and ceiling keep the 413 contract", async () => {
    let handlerRuns = 0;
    const app = defineApp({
      routes: {
        "/echo": {
          POST: route({
            body: schema,
            budget: 32,
            handler: () => {
              handlerRuns += 1;
              return json(200, {});
            },
          }),
        },
      },
    });
    const server = app.serve({ port: 0, development: false, maxRequestBodySize: 64 });
    try {
      const url = new URL("/echo", server.url).href;
      const post = (body: string | ReadableStream, headers: Record<string, string> = {}) =>
        fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

      // Content-Length within the route override: fast path, accepted.
      expect((await post(jsonBody(32))).status).toBe(200);
      // Content-Length above the route override (below ceiling): 413 problem.
      const overOverride = await post(jsonBody(33));
      expect(overOverride.status).toBe(413);
      expect(await overOverride.json()).toMatchObject({ code: "BODY_BUDGET_EXCEEDED" });
      // Chunked (no Content-Length) above the override: bounded reader, 413.
      const chunked = (text: string) =>
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(text));
            controller.close();
          },
        });
      expect((await post(chunked(jsonBody(33)))).status).toBe(413);
      // Chunked within the override: accepted.
      expect((await post(chunked(jsonBody(32)))).status).toBe(200);
      expect(handlerRuns).toBe(2);
    } finally {
      server.stop(true);
    }
  });
});
