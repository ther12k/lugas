/**
 * Fullstack-executable proof (#518), local half: the same app the AOT
 * binary embeds, exercised over loopback with Bun 1.4.4 — hashed
 * asset + shell serving, API-miss JSON, health/readiness, secure
 * headers, log/error redaction, and SQLite persistence across a full
 * app restart (new store instance on the same file). The compiled
 * binary half is `aot-smoke.ts`, run in CI on Bun 1.5.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestServer, type TestServer } from "../../src/testing/index";
import type { LugasLogEntry } from "../../src/index";
import { createExecutableApp } from "./app";
import { buildExecutableFrontend, type BuiltFrontend } from "./build";
import { createExecutableTree, runExecutableFlow } from "./browser";
import { parseDbPath } from "./server-core";
import { NoteStore } from "./store";

const SECRET = "unit-secret-518-do-not-log";

/** Full secure-header matrix, asserted on every surface (not a subset). */
function expectSecureHeaders(res: Response): void {
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-frame-options")).toBe("deny");
  expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  const csp = res.headers.get("content-security-policy") ?? "";
  expect(csp).toContain("default-src 'self'");
  expect(csp).not.toContain("unsafe-eval");
}

let workDir = "";
let built: BuiltFrontend;
let dbPath = "";
let server: TestServer | undefined;
let origin = "";
let logEntries: LugasLogEntry[] = [];
let closeStore: (() => void) | undefined;

function startApp(): void {
  logEntries = [];
  const { app, store } = createExecutableApp({
    dbPath,
    shellPath: built.shellPath,
    assetUrlPath: built.assetUrlPath,
    assetPath: built.assetPath,
    logSink: (entry) => logEntries.push(entry),
  });
  closeStore = () => store.close();
  server = createTestServer(app, { hostname: "127.0.0.1" });
  origin = server.url;
}

async function stopApp(): Promise<void> {
  await server?.stop();
  server = undefined;
  closeStore?.();
  closeStore = undefined;
}

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "lugas-executable-"));
  built = await buildExecutableFrontend(join(workDir, "frontend"));
  dbPath = join(workDir, "data", "notes.db");
  startApp();
});

afterAll(async () => {
  await stopApp();
  if (workDir !== "") await rm(workDir, { recursive: true, force: true });
});

describe("fullstack-executable: embedded-shape shell + hashed asset", () => {
  test("bundle filename is content-hashed and the shell points at it", () => {
    expect(built.assetUrlPath).toMatch(/^\/assets\/browser-[A-Za-z0-9_-]+\.js$/);
    expect(built.assetBytes).toBeGreaterThan(0);
  });

  test("shell at / and deep navigation: HTML, no-cache, secure headers, viewport", async () => {
    for (const path of ["/", "/app/notes/42"]) {
      const res = await fetch(`${origin}${path}`, { headers: { accept: "text/html" } });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type") ?? "").toContain("text/html");
      expect(res.headers.get("cache-control") ?? "").toContain("no-cache");
      expectSecureHeaders(res);
      const html = await res.text();
      expect(html).toContain('id="note-form"');
      expect(html).toContain('id="note-title"');
      expect(html).toContain('id="note-output"');
      expect(html).toContain('id="note-list"');
      expect(html).toContain('name="viewport"');
      expect(html).toContain("@media (max-width: 40rem)");
      expect(html).toContain(`src="${built.assetUrlPath}"`);
      expect(html).not.toContain("__LUGAS_ASSET_PATH__");
    }
  });

  test("hashed bundle: immutable caching, real routeTree client bytes", async () => {
    const res = await fetch(`${origin}${built.assetUrlPath}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("javascript");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expectSecureHeaders(res);
    const js = await res.text();
    expect(js).toContain("/api/notes");
    expect(js).toContain("note-form");
    expect(js).toContain("note-title");
    expect(js).toContain("note-output");
    expect(js).toContain("note-list");
  });

  test("API misses stay JSON 404, never the shell (even with HTML Accept)", async () => {
    const res = await fetch(`${origin}/api/missing`, { headers: { accept: "text/html" } });
    expect(res.status).toBe(404);
    expectSecureHeaders(res);
    expect(res.headers.get("content-type") ?? "").toContain("application/problem+json");
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("NOT_FOUND");
  });

  test("health and readiness answer with secure headers", async () => {
    const health = await fetch(`${origin}/health`);
    expect(health.status).toBe(200);
    expectSecureHeaders(health);
    expect(((await health.json()) as { status: string }).status).toBe("ok");
    const ready = await fetch(`${origin}/ready`);
    expect(ready.status).toBe(200);
    expect(((await ready.json()) as { status: string }).status).toBe("ready");
    expectSecureHeaders(ready);
    const api = await fetch(`${origin}/api/notes`);
    expect(api.status).toBe(200);
    expectSecureHeaders(api);
    await api.text();
  });
});

describe("fullstack-executable: SQLite persistence across restart", () => {
  test("typed flow note survives a full app restart byte-identical", async () => {
    const tree = createExecutableTree(origin);
    const summary = await runExecutableFlow(tree, "Restart-proof note");
    expect(summary.created.done).toBe(true);

    await stopApp();
    startApp(); // new store instance, same SQLite file

    const treeAfter = createExecutableTree(origin);
    const fetched = await treeAfter.api.notes({ id: summary.created.id }).get();
    expect(fetched.ok).toBe(true);
    if (fetched.ok) expect(fetched.data.note).toEqual(summary.created);

    const deleted = await treeAfter.api.notes({ id: summary.created.id }).delete();
    expect(deleted.ok && deleted.status).toBe(204);
  });

  test("store is WAL, migration idempotent across reopen", () => {
    const path = join(workDir, "wal.db");
    const first = new NoteStore(path);
    expect(first.journalMode()).toBe("wal");
    const note = first.create("wal note");
    first.close();
    first.close(); // idempotent
    const second = new NoteStore(path);
    expect(second.get(note.id)).toEqual(note);
    expect(second.ping()).toBe(true);
    second.close();
  });

  test("empty/whitespace/:memory: DB_PATH is refused, never silent in-memory", () => {
    expect(parseDbPath(undefined)).toBe("./lugas-notes.db");
    expect(parseDbPath("./data/notes.db")).toBe("./data/notes.db");
    for (const bad of ["", "   ", ":memory:", " :memory: "]) {
      expect(() => parseDbPath(bad)).toThrow(/DB_PATH/);
    }
    expect(() => new NoteStore("")).toThrow(/must not be empty/);
    expect(() => new NoteStore("  ")).toThrow(/must not be empty/);
  });
});

describe("fullstack-executable: redaction", () => {
  test("secret in headers/body/query reaches neither responses nor access logs", async () => {
    const invalid = await fetch(`${origin}/api/notes?token=${SECRET}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${SECRET}`,
        cookie: `session=${SECRET}`,
      },
      body: JSON.stringify({ title: SECRET.repeat(10) }),
    });
    expect(invalid.status).toBe(422);
    expect(await invalid.text()).not.toContain(SECRET);

    const miss = await fetch(`${origin}/api/missing?token=${SECRET}`, {
      headers: { authorization: `Bearer ${SECRET}` },
    });
    expect(miss.status).toBe(404);
    expect(await miss.text()).not.toContain(SECRET);

    expect(JSON.stringify(logEntries)).not.toContain(SECRET);
    expect(logEntries.length).toBeGreaterThan(0);
  });

  test("unexpected throw is a fixed redacted 500 (closed store)", async () => {
    const isolatedDb = join(workDir, "closed.db");
    const { app, store } = createExecutableApp({
      dbPath: isolatedDb,
      shellPath: built.shellPath,
      assetUrlPath: built.assetUrlPath,
      assetPath: built.assetPath,
      logSink: () => undefined,
    });
    const isolated = createTestServer(app, { hostname: "127.0.0.1" });
    try {
      store.close();
      const res = await fetch(`${isolated.url}/api/notes`, {
        headers: { authorization: `Bearer ${SECRET}` },
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as { code?: string; detail?: string };
      expect(body.code).toBe("INTERNAL_ERROR");
      expect(JSON.stringify(body)).not.toContain(SECRET);
      expect(JSON.stringify(body)).not.toContain("closed");
    } finally {
      await isolated.stop();
    }
  });
});
