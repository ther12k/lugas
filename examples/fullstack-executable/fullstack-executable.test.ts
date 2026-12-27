/**
 * Fullstack-executable proof (#518), local half: the same app the AOT
 * binary embeds, exercised over loopback with Bun 1.4.4 — hashed
 * asset + shell serving, API-miss JSON, health/readiness, secure
 * headers, log/error redaction, and SQLite persistence across a full
 * app restart (new store instance on the same file). The compiled
 * binary half is `aot-smoke.ts`, run in CI on Bun 1.5.
 */
import { Database } from "bun:sqlite";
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

  test("incompatible pre-existing notes table fails closed, never stamped migrated (Dot P2 #528)", () => {
    for (const stamped of [0, 1]) {
      const path = join(workDir, `incompatible-${stamped}.db`);
      const raw = new Database(path, { create: true });
      raw.run("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
      raw.run(`PRAGMA user_version = ${stamped}`);
      raw.close();
      // Constructor throws => app never starts => /ready can never
      // answer 200 over a schema whose API queries would 500.
      expect(() => new NoteStore(path)).toThrow(/incompatible notes schema/);
      const check = new Database(path);
      const row = check.query("PRAGMA user_version").get() as { user_version: number };
      // Unstamped stays unstamped; a false stamp is not "repaired" into
      // a silent destructive migration either.
      expect(row.user_version).toBe(stamped);
      check.close();
    }
    // Nullable title / missing column variants are equally incompatible.
    const nullable = join(workDir, "incompatible-nullable.db");
    const rawNullable = new Database(nullable, { create: true });
    rawNullable.run(
      "CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT, done INTEGER NOT NULL, created_at TEXT NOT NULL)",
    );
    rawNullable.close();
    expect(() => new NoteStore(nullable)).toThrow(/notes\.title must be NOT NULL/);

    // Astra variants: composite PK (id, revision) — one DELETE would
    // remove several rows sharing an id; extra NOT NULL DEFAULT NULL —
    // inserts violate NOT NULL despite a reported default.
    for (const [name, ddl, pattern] of [
      [
        "composite-pk",
        `CREATE TABLE notes (id TEXT, title TEXT NOT NULL, done INTEGER NOT NULL,
           created_at TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY (id, revision))`,
        /sole primary-key/,
      ],
      [
        "default-null",
        `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL,
           created_at TEXT NOT NULL, category TEXT NOT NULL DEFAULT NULL)`,
        /without a usable default/,
      ],
    ] as const) {
      for (const stamped of [0, 1]) {
        const path = join(workDir, `incompatible-${name}-${stamped}.db`);
        const raw = new Database(path, { create: true });
        raw.run(ddl);
        raw.run(`PRAGMA user_version = ${stamped}`);
        raw.close();
        expect(() => new NoteStore(path)).toThrow(pattern);
        const check = new Database(path);
        expect((check.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(stamped);
        check.close();
      }
    }
  });

  test("write-incompatible CHECK/default/trigger schema fails closed before readiness (Dot P2 residual #528)", () => {
    // Each schema passes the structural checks (names/types/NOT NULL/
    // sole PK/usable-looking default) yet an API write would fail:
    // done CHECK excludes the inserted 0, the extra default evaluates
    // to NULL, or a trigger aborts/ignores the write.
    const base = `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL,
      done INTEGER NOT NULL, created_at TEXT NOT NULL)`;
    for (const [name, setup] of [
      [
        "done-check-1-2",
        [
          `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL,
             done INTEGER NOT NULL CHECK (done IN (1, 2)), created_at TEXT NOT NULL)`,
          "INSERT INTO notes VALUES ('n1', 'kept', 1, '2026-12-27T00:00:00.000Z')",
        ],
      ],
      [
        "title-check-short",
        [
          `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL CHECK (length(title) <= 10),
             done INTEGER NOT NULL, created_at TEXT NOT NULL)`,
        ],
      ],
      [
        "default-evaluates-null",
        [
          `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL,
             done INTEGER NOT NULL, created_at TEXT NOT NULL,
             category TEXT NOT NULL DEFAULT (1 / 0))`,
        ],
      ],
      ["trigger-insert-abort", [base, "CREATE TRIGGER no_insert BEFORE INSERT ON notes BEGIN SELECT RAISE(ABORT, 'no inserts'); END"]],
      ["trigger-insert-ignore", [base, "CREATE TRIGGER skip_insert BEFORE INSERT ON notes BEGIN SELECT RAISE(IGNORE); END"]],
      ["trigger-update-abort", [base, "CREATE TRIGGER no_update BEFORE UPDATE ON notes BEGIN SELECT RAISE(ABORT, 'no updates'); END"]],
      ["trigger-delete-abort", [base, "CREATE TRIGGER no_delete BEFORE DELETE ON notes BEGIN SELECT RAISE(ABORT, 'no deletes'); END"]],
      // Astra delta variants: UNIQUE(title) conflict policies would
      // silently delete / fake-create / 500 on a duplicate title; a
      // deferred-FK default only fails at real commit; an AFTER UPDATE
      // trigger rewriting created_at makes PATCH responses lie.
      [
        "unique-title-replace",
        [
          `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL UNIQUE ON CONFLICT REPLACE,
             done INTEGER NOT NULL, created_at TEXT NOT NULL)`,
        ],
      ],
      [
        "unique-title-ignore",
        [
          `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL UNIQUE ON CONFLICT IGNORE,
             done INTEGER NOT NULL, created_at TEXT NOT NULL)`,
        ],
      ],
      [
        "unique-title-abort",
        [
          `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL UNIQUE,
             done INTEGER NOT NULL, created_at TEXT NOT NULL)`,
        ],
      ],
      [
        "deferred-fk-default",
        [
          "CREATE TABLE parents (id INTEGER PRIMARY KEY)",
          `CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL,
             done INTEGER NOT NULL, created_at TEXT NOT NULL,
             parent_id INTEGER NOT NULL DEFAULT 999
               REFERENCES parents(id) DEFERRABLE INITIALLY DEFERRED)`,
        ],
      ],
      [
        "deferred-fk-history-trigger",
        [
          base,
          "CREATE TABLE history (note_id TEXT REFERENCES notes(id) DEFERRABLE INITIALLY DEFERRED)",
          "CREATE TRIGGER log_insert AFTER INSERT ON notes BEGIN INSERT INTO history VALUES (NEW.id); END",
        ],
      ],
      [
        "deferred-fk-without-rowid-orphan",
        [
          base,
          `CREATE TABLE history (note_id TEXT PRIMARY KEY
             REFERENCES notes(id) DEFERRABLE INITIALLY DEFERRED) WITHOUT ROWID`,
          "INSERT INTO history VALUES ('ghost')",
          "CREATE TRIGGER log_insert AFTER INSERT ON notes BEGIN INSERT INTO history VALUES (NEW.id); END",
        ],
      ],
      [
        "trigger-title-only-ignore",
        [
          base,
          `CREATE TRIGGER skip_title_only BEFORE UPDATE OF done ON notes
             WHEN NEW.done = OLD.done BEGIN SELECT RAISE(IGNORE); END`,
        ],
      ],
      [
        "trigger-rewrite-created-at",
        [
          base,
          `CREATE TRIGGER rewrite_ts AFTER UPDATE ON notes
             BEGIN UPDATE notes SET created_at = '1999-01-01T00:00:00.000Z' WHERE id = NEW.id; END`,
        ],
      ],
    ] as const) {
      for (const stamped of [0, 1]) {
        const path = join(workDir, `write-incompatible-${name}-${stamped}.db`);
        const raw = new Database(path, { create: true });
        for (const sql of setup) raw.run(sql);
        raw.run(`PRAGMA user_version = ${stamped}`);
        raw.close();
        expect(() => new NoteStore(path)).toThrow(/not write-compatible/);
        const check = new Database(path);
        expect((check.query("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(stamped);
        // The rolled-back probe must leave no row behind.
        const rows = check.query("SELECT id FROM notes").all() as Array<{ id: string }>;
        expect(rows.every((row) => row.id === "n1")).toBe(true);
        check.close();
      }
    }
  });

  test("compatible CHECK/default/trigger schema adopted; probe leaves no row; ping re-probes on schema change", () => {
    const path = join(workDir, "write-compatible.db");
    const raw = new Database(path, { create: true });
    raw.run(
      `CREATE TABLE notes (
         id TEXT PRIMARY KEY, title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
         done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
         created_at TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general')`,
    );
    raw.run("INSERT INTO notes (id, title, done, created_at) VALUES ('n1', 'kept', 1, '2026-12-27T00:00:00.000Z')");
    raw.close();
    const store = new NoteStore(path);
    expect(store.ping()).toBe(true);
    expect(store.list(undefined).map((note) => note.id)).toEqual(["n1"]);
    expect(store.create("new note").done).toBe(false);
    // Schema mutated under the open store: readiness must re-probe
    // (schema_version cookie moved) and fail, then recover on drop.
    const external = new Database(path);
    external.run("CREATE TRIGGER no_insert BEFORE INSERT ON notes BEGIN SELECT RAISE(ABORT, 'no inserts'); END");
    expect(store.ping()).toBe(false);
    external.run("DROP TRIGGER no_insert");
    external.close();
    expect(store.ping()).toBe(true);
    store.close();
  });

  test("runtime write mismatch rolls back, never commits behind the error (Astra P2 #528)", () => {
    const path = join(workDir, "runtime-rollback.db");
    const store = new NoteStore(path);
    const kept = store.create("Kept Title");
    // Unpaired surrogate cannot round-trip through SQLite TEXT.
    expect(() => store.create("\uD800")).toThrow(/did not persist/);
    expect(store.list(undefined)).toEqual([kept]);
    // Schema mutated after startup: trigger rewrites titles lowercase.
    const external = new Database(path);
    external.run(
      `CREATE TRIGGER lower_title AFTER UPDATE ON notes
         BEGIN UPDATE notes SET title = lower(title) WHERE id = NEW.id; END`,
    );
    external.run(
      `CREATE TRIGGER lower_insert AFTER INSERT ON notes
         BEGIN UPDATE notes SET title = lower(title) WHERE id = NEW.id; END`,
    );
    external.close();
    expect(() => store.update(kept.id, { title: "SHOUT" })).toThrow(/did not persist/);
    expect(store.get(kept.id)).toEqual(kept);
    expect(() => store.create("LOUD")).toThrow(/did not persist/);
    expect(store.list(undefined)).toEqual([kept]);
    store.close();

    // Raw done=2 must not be masked as true by converted comparison;
    // an AFTER DELETE reinsert must not fake a successful delete.
    const path2 = join(workDir, "runtime-rollback-2.db");
    const raw2 = new Database(path2, { create: true });
    raw2.run(
      "CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, done INTEGER NOT NULL, created_at TEXT NOT NULL)",
    );
    raw2.close();
    const store2 = new NoteStore(path2);
    const flip = store2.create("flip");
    const external2 = new Database(path2);
    external2.run(
      `CREATE TRIGGER done_two AFTER UPDATE ON notes
         WHEN OLD.done = 0 AND NEW.done = 1
         BEGIN UPDATE notes SET done = 2 WHERE id = NEW.id; END`,
    );
    external2.run(
      `CREATE TRIGGER reinsert AFTER DELETE ON notes
         BEGIN INSERT INTO notes VALUES (OLD.id, OLD.title, OLD.done, OLD.created_at); END`,
    );
    external2.close();
    // CHECK-less schema: raw read-back comparison catches done=2 and
    // the transaction rolls back, note unchanged.
    expect(() => store2.update(flip.id, { done: true })).toThrow(/did not persist/);
    expect(store2.get(flip.id)).toEqual(flip);
    expect(() => store2.delete(flip.id)).toThrow(/did not persist/);
    expect(store2.get(flip.id)).toEqual(flip);
    store2.close();

    // Ignored DELETE with a preceding trigger mutation must roll
    // back, not commit behind a 404; absent id still returns false.
    const path3 = join(workDir, "runtime-rollback-3.db");
    const store3 = new NoteStore(path3);
    const protectedNote = store3.create("protected");
    const external3 = new Database(path3);
    external3.run(
      `CREATE TRIGGER guard_delete BEFORE DELETE ON notes
         WHEN OLD.title = 'protected'
         BEGIN
           UPDATE notes SET done = 1 WHERE id = OLD.id;
           SELECT RAISE(IGNORE);
         END`,
    );
    external3.close();
    expect(store3.delete("note_missing")).toBe(false);
    expect(() => store3.delete(protectedNote.id)).toThrow(/did not persist/);
    expect(store3.get(protectedNote.id)).toEqual(protectedNote);
    store3.close();
  });

  test("compatible pre-existing notes table with data is adopted, not recreated", () => {
    const path = join(workDir, "compatible.db");
    const raw = new Database(path, { create: true });
    raw.run(
      `CREATE TABLE notes (
         id TEXT PRIMARY KEY, title TEXT NOT NULL,
         done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
         created_at TEXT NOT NULL, extra TEXT)`,
    );
    raw.run("INSERT INTO notes (id, title, done, created_at) VALUES ('n1', 'kept', 1, '2026-12-27T00:00:00.000Z')");
    raw.close();
    const store = new NoteStore(path);
    expect(store.ping()).toBe(true);
    expect(store.get("n1")?.title).toBe("kept");
    expect(store.create("new note").title).toBe("new note");
    store.close();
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
