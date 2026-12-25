/**
 * Fullstack reference proof: the browser bundle is built from the same
 * `browser.ts` imported here, the SPA shell + bundle are served by the
 * app itself, and the typed routeTree flow (params/body/query/response/
 * error) runs over a real loopback socket with the default fetch.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestServer, type TestServer } from "../../src/testing/index";
import type { LugasClient } from "../../src/client/index";
import type { AppContract } from "../../src/index";
import { createFullstackApp, type FullstackApp } from "./app";
import { buildFullstackFrontend } from "./build";
import { createFullstackTree, runFullstackFlow } from "./browser";

let distDir = "";
let server: TestServer<LugasClient<AppContract<FullstackApp>>> | undefined;
let origin = "";

beforeAll(async () => {
  distDir = await mkdtemp(join(tmpdir(), "lugas-fullstack-"));
  const built = await buildFullstackFrontend(distDir);
  expect(built.bundleBytes).toBeGreaterThan(0);
  server = createTestServer(createFullstackApp(distDir), { hostname: "127.0.0.1" });
  origin = String(server?.url).replace(/\/$/, "");
});

afterAll(async () => {
  await server?.stop();
  if (distDir !== "") await rm(distDir, { recursive: true, force: true });
});

describe("fullstack reference: page + bundle served by the app", () => {
  test("SPA shell at / and deep navigation, security headers, form present", async () => {
    for (const path of ["/", "/app/notes/42"]) {
      const res = await fetch(`${origin}${path}`, { headers: { accept: "text/html" } });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type") ?? "").toContain("text/html");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const html = await res.text();
      expect(html).toContain('id="note-form"');
      expect(html).toContain('src="/assets/browser.js"');
    }
  });

  test("browser bundle is the built routeTree client, not a placeholder", async () => {
    const res = await fetch(`${origin}/assets/browser.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("javascript");
    const js = await res.text();
    // Route paths and the flow's own strings survive bundling; the page
    // wiring is present, proving browser.ts (not a stub) was bundled.
    expect(js).toContain("/api/notes");
    expect(js).toContain("note-form");
    expect(js).toContain("Fullstack flow assertion failed");
  });

  test("API misses stay JSON 404, never the shell", async () => {
    const res = await fetch(`${origin}/api/missing`, { headers: { accept: "text/html" } });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type") ?? "").not.toContain("text/html");
  });
});

describe("fullstack reference: typed routeTree flow over loopback", () => {
  test("params/body/query/response/error all proven in one flow", async () => {
    const tree = createFullstackTree(origin);
    const summary = await runFullstackFlow(tree, "Ship fullstack reference");
    expect(summary.fetchedTitle).toBe("Ship fullstack reference");
    expect(summary.created.done).toBe(false);
    expect(summary.updatedDone).toBe(true);
    expect(summary.openTotal).toBe(0);
    expect(summary.missingStatus).toBe(404);
    expect(summary.invalidStatus).toBe(422);
    expect(summary.deletedStatus).toBe(204);

    // After delete the note is really gone through the same typed tree.
    const gone = await tree.api.notes({ id: summary.created.id }).get();
    expect(gone.ok).toBe(false);
    expect(gone.status).toBe(404);
  });

  test("query filter separates open and done notes", async () => {
    const tree = createFullstackTree(origin);
    const a = await tree.api.notes.post({ body: { title: "open one" } });
    const b = await tree.api.notes.post({ body: { title: "done one" } });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const patched = await tree.api.notes({ id: b.data.note.id }).patch({ body: { done: true } });
    expect(patched.ok).toBe(true);

    const open = await tree.api.notes.get({ query: { done: "false" } });
    const done = await tree.api.notes.get({ query: { done: "true" } });
    expect(open.ok && open.data.notes.map((n) => n.title)).toEqual(["open one"]);
    expect(done.ok && done.data.notes.map((n) => n.title)).toEqual(["done one"]);

    await tree.api.notes({ id: a.data.note.id }).delete();
    await tree.api.notes({ id: b.data.note.id }).delete();
  });
});
