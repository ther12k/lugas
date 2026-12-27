/**
 * SQLite persistence for the fullstack-executable proof (#518).
 *
 * Application-owned storage (no ORM, no framework dependency): Bun's
 * built-in `bun:sqlite`, WAL journaling with FULL synchronous commits so
 * a created note survives SIGTERM + process restart, and a
 * `user_version`-gated migration that is idempotent across restarts and
 * across binary rollback (an older binary reopening the same file runs
 * no destructive step).
 */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type ExecutableNote = {
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
  readonly createdAt: string;
};

type NoteRow = {
  readonly id: string;
  readonly title: string;
  readonly done: number;
  readonly created_at: string;
};

const SCHEMA_VERSION = 1;

function toNote(row: NoteRow): ExecutableNote {
  return { id: row.id, title: row.title, done: row.done !== 0, createdAt: row.created_at };
}

export class NoteStore {
  readonly #db: Database;
  #closed = false;

  /**
   * Opens (creating if needed) the database at `dbPath`. Relative paths
   * resolve against the process CWD — in the binary-only deployment that
   * is the clean directory the operator runs the executable from.
   * `":memory:"` stays available for unit tests.
   */
  constructor(dbPath: string) {
    // Empty/whitespace would silently open an in-memory database in
    // bun:sqlite; refuse it so persistence can never be faked by a
    // misconfigured path. Explicit ":memory:" remains for unit tests.
    if (dbPath.trim() === "") {
      throw new Error("NoteStore dbPath must not be empty (would silently open in-memory SQLite)");
    }
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(resolve(dbPath)), { recursive: true });
    }
    this.#db = new Database(dbPath, { create: true });
    // WAL + FULL: committed rows survive process death; readers never
    // block the single writer. foreign_keys is future-proofing for
    // later schema versions.
    this.#db.run("PRAGMA journal_mode = WAL");
    this.#db.run("PRAGMA synchronous = FULL");
    this.#db.run("PRAGMA foreign_keys = ON");
    this.#db.run("PRAGMA busy_timeout = 5000");
    this.#migrate();
  }

  #migrate(): void {
    const row = this.#db.query("PRAGMA user_version").get() as { user_version: number };
    if (row.user_version >= SCHEMA_VERSION) return;
    this.#db.transaction(() => {
      this.#db.run(
        `CREATE TABLE IF NOT EXISTS notes (
           id TEXT PRIMARY KEY,
           title TEXT NOT NULL,
           done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
           created_at TEXT NOT NULL
         )`,
      );
      this.#db.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    })();
  }

  /** Readiness probe: schema present and the file answers a real query. */
  ping(): boolean {
    const row = this.#db
      .query("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'notes'")
      .get() as { c: number };
    return row.c === 1;
  }

  journalMode(): string {
    const row = this.#db.query("PRAGMA journal_mode").get() as { journal_mode: string };
    return row.journal_mode;
  }

  list(done: boolean | undefined): ExecutableNote[] {
    const rows = (
      done === undefined
        ? this.#db.query("SELECT id, title, done, created_at FROM notes ORDER BY created_at, id").all()
        : this.#db
            .query("SELECT id, title, done, created_at FROM notes WHERE done = ? ORDER BY created_at, id")
            .all(done ? 1 : 0)
    ) as NoteRow[];
    return rows.map(toNote);
  }

  get(id: string): ExecutableNote | undefined {
    const row = this.#db
      .query("SELECT id, title, done, created_at FROM notes WHERE id = ?")
      .get(id) as NoteRow | null;
    return row === null ? undefined : toNote(row);
  }

  create(title: string): ExecutableNote {
    const note: ExecutableNote = {
      id: `note_${crypto.randomUUID()}`,
      title,
      done: false,
      createdAt: new Date().toISOString(),
    };
    this.#db.run("INSERT INTO notes (id, title, done, created_at) VALUES (?, ?, 0, ?)", [
      note.id,
      note.title,
      note.createdAt,
    ]);
    return note;
  }

  update(
    id: string,
    patch: { title?: string | undefined; done?: boolean | undefined },
  ): ExecutableNote | undefined {
    const existing = this.get(id);
    if (existing === undefined) return undefined;
    const next: ExecutableNote = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.done !== undefined ? { done: patch.done } : {}),
    };
    this.#db.run("UPDATE notes SET title = ?, done = ? WHERE id = ?", [
      next.title,
      next.done ? 1 : 0,
      id,
    ]);
    return next;
  }

  delete(id: string): boolean {
    const result = this.#db.run("DELETE FROM notes WHERE id = ?", [id]);
    return result.changes > 0;
  }

  /** Idempotent; safe from both lifecycle dispose and explicit test cleanup. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#db.close();
  }
}
