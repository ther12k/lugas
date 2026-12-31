import { expect, test } from "bun:test";
import { createTestServer, type TestServer } from "lugas/testing";
import { tasks } from "./tasks.v1";

const task = tasks.find(({ id }) => id === Bun.env.BENCH_TASK);
if (!task) throw new Error("Expected a v1 BENCH_TASK id");
const submission = `${import.meta.dir}/submission.ts`;
const { default: submit } = await import(submission);

function withApp(check: (server: TestServer) => Promise<void>, ...args: unknown[]) {
  return async () => {
    const server = createTestServer(submit(...args));
    try {
      await check(server);
    } finally {
      await server.stop();
    }
  };
}

function json(body: unknown, method = "POST") {
  return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

async function expectJson(response: Response, status: number, body: unknown) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual(body);
}

switch (task.id) {
  case "crud-resource": {
    const note = { id: "a", title: "first" };
    test("positive", withApp(async ({ fetch }) => {
      await expectJson(await fetch("/notes", json(note)), 201, note);
      await expectJson(await fetch("/notes/a"), 200, note);
      const updated = { ...note, title: "second" };
      await expectJson(await fetch("/notes/a", json({ title: updated.title }, "PATCH")), 200, updated);
      await expectJson(await fetch("/notes/a"), 200, updated);
      expect((await fetch("/notes/a", { method: "DELETE" })).status).toBe(204);
    }));
    test("negative", withApp(async ({ fetch }) => {
      await expectJson(await fetch("/notes", json(note)), 201, note);
      expect((await fetch("/notes/a", { method: "DELETE" })).status).toBe(204);
      expect((await fetch("/notes/a")).status).toBe(404);
      expect((await fetch("/notes/a", json({ title: "lost" }, "PATCH"))).status).toBe(404);
      expect((await fetch("/notes/a", { method: "DELETE" })).status).toBe(404);
    }));
    break;
  }
  case "validation-errors":
    test("positive", withApp(async ({ fetch }) => {
      await expectJson(await fetch("/orders", json({ quantity: 2 })), 201, { quantity: 2 });
    }));
    test("negative", withApp(async ({ fetch }) => {
      for (const body of ['{"quantity":0}', '{"quantity":1.5}', '{"quantity":"2"}', "{"]) {
        const response = await fetch("/orders", { ...json(null), body });
        expect(response.status).toBe(body === "{" ? 400 : 422);
        expect(response.headers.get("content-type")).toContain("application/problem+json");
        expect(await response.json()).toMatchObject({ code: body === "{" ? "MALFORMED_JSON" : "VALIDATION_FAILED" });
      }
    }));
    break;
  case "guarded-mutation": {
    const recorded: string[] = [];
    const denied: string[] = [];
    test("positive", withApp(async ({ fetch }) => {
      expect((await fetch("/publish", { method: "POST", headers: { authorization: "Bearer demo" } })).status).toBe(204);
      expect(recorded).toEqual(["editor"]);
    }, (user: string) => recorded.push(user)));
    test("negative", withApp(async ({ fetch }) => {
      expect((await fetch("/publish", { method: "POST" })).status).toBe(401);
      expect((await fetch("/publish", { method: "POST", headers: { authorization: "Bearer other" } })).status).toBe(401);
      expect(denied).toEqual([]);
    }, (user: string) => denied.push(user)));
    break;
  }
  case "service-injection":
    for (const name of ["lamp", null]) {
      const calls: string[] = [];
      test(name ? "positive" : "negative", withApp(async ({ fetch }) => {
        const response = await fetch("/items/42");
        expect(calls).toEqual(["42"]);
        if (name) await expectJson(response, 200, { name });
        else expect(response.status).toBe(404);
      }, (id: string) => { calls.push(id); return name; }));
    }
    break;
  case "browser-typed-client":
    await Bun.build({ entrypoints: [submission], target: "browser" });
    for (const status of [200, 404]) {
      test(status === 200 ? "positive" : "negative", async () => {
        const requests: string[] = [];
        const result = await submit("a b", (input: string | Request | URL, init?: RequestInit) => {
          const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
          requests.push(`${request.method} ${request.url}`);
          return Promise.resolve(Response.json({ id: "returned" }, { status }));
        });
        expect(requests).toEqual(["GET https://api.example.test/users/a%20b"]);
        expect(result).toBe(status === 200 ? "returned" : null);
      });
    }
    break;
  case "streaming-cleanup":
    for (const cancel of [false, true]) {
      test(cancel ? "negative" : "positive", async () => {
        let cleanups = 0;
        const { response, close } = submit(() => { cleanups++; });
        expect(response.headers.get("content-type")).toContain("text/event-stream");
        const reader = response.body.getReader();
        expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: ready\n\n");
        expect(cleanups).toBe(0);
        if (cancel) await reader.cancel();
        else close();
        expect(cleanups).toBe(1);
        close();
        expect((await reader.read()).done).toBe(true);
        expect(cleanups).toBe(1);
      });
    }
    break;
}
