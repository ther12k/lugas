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

type ColumnInfo = {
  readonly name: string;
  readonly type: string;
  readonly notnull: number;
  readonly dflt_value: string | null;
  readonly pk: number;
};

/**
 * Required `notes` columns. Extra columns are tolerated only when an
 * INSERT naming just these four can still succeed (nullable or
 * defaulted), so a newer binary's additive schema stays readable by
 * this one on rollback — but a pre-existing incompatible table (wrong
 * names/types, nullable title, non-PK id, …) must fail closed here,
 * never be stamped migrated and reported ready while every API query
 * 500s (Dot P2, PR #528).
 */
const REQUIRED_COLUMNS: ReadonlyArray<{
  readonly name: string;
  readonly typeIncludes: string;
  readonly notNull: boolean;
  readonly primaryKey?: boolean;
}> = [
  { name: "id", typeIncludes: "TEXT", notNull: false, primaryKey: true },
  { name: "title", typeIncludes: "TEXT", notNull: true },
  { name: "done", typeIncludes: "INT", notNull: true },
  { name: "created_at", typeIncludes: "TEXT", notNull: true },
];

function toNote(row: NoteRow): ExecutableNote {
  return { id: row.id, title: row.title, done: row.done !== 0, createdAt: row.created_at };
}

export class NoteStore {
  readonly #db: Database;
  #closed = false;
  /** `schema_version` cookie the write probe last passed against. */
  #probedSchemaVersion: number | null = null;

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
    try {
      this.#migrate();
    } catch (error) {
      // Fail closed without leaking the open handle: an incompatible
      // pre-existing schema must never reach readiness.
      this.#closed = true;
      this.#db.close();
      throw error;
    }
  }

  /**
   * Validates the actual `notes` schema. Returns a problem description,
   * or null when every query this store issues can run against it.
   */
  #schemaProblem(): string | null {
    const master = this.#db
      .query("SELECT type FROM sqlite_master WHERE name = 'notes'")
      .get() as { type: string } | null;
    if (master === null) return "notes table is missing";
    if (master.type !== "table") return `notes is a ${master.type}, not a table`;
    const columns = this.#db.query("PRAGMA table_info(notes)").all() as ColumnInfo[];
    // table_info pk is the 1-based position inside the primary key, so
    // pk===1 alone also matches a composite PK (id, revision) where one
    // DELETE would remove several rows sharing an id (Astra P1 #528).
    const pkColumns = columns.filter((column) => column.pk > 0);
    if (pkColumns.length !== 1 || pkColumns[0]?.name !== "id") {
      return "notes.id must be the sole primary-key column";
    }
    const byName = new Map(columns.map((column) => [column.name, column]));
    for (const required of REQUIRED_COLUMNS) {
      const column = byName.get(required.name);
      if (column === undefined) return `notes.${required.name} column is missing`;
      if (!column.type.toUpperCase().includes(required.typeIncludes)) {
        return `notes.${required.name} has type ${column.type || "(none)"}, expected ${required.typeIncludes}`;
      }
      if (required.notNull && column.notnull !== 1) {
        return `notes.${required.name} must be NOT NULL`;
      }
      if (required.primaryKey === true && column.pk !== 1) {
        return `notes.${required.name} must be the primary key`;
      }
    }
    for (const column of columns) {
      const known = REQUIRED_COLUMNS.some((required) => required.name === column.name);
      if (!known && column.notnull === 1) {
        // `DEFAULT NULL` reports dflt_value "NULL" yet inserts still
        // violate NOT NULL (Astra P2 #528); parenthesized too.
        const dflt = column.dflt_value?.trim().replace(/^\((.*)\)$/, "$1").trim().toUpperCase();
        if (column.dflt_value === null || dflt === "NULL") {
          return `notes.${column.name} is NOT NULL without a usable default; inserts would fail`;
        }
      }
    }
    // Existing rows must satisfy the value contract too: SQLite allows
    // NULL in a TEXT PRIMARY KEY and done values outside (0,1) when the
    // CHECK is absent; either would make typed reads lie.
    const bad = this.#db
      .query("SELECT count(*) AS c FROM notes WHERE id IS NULL OR done NOT IN (0, 1)")
      .get() as { c: number };
    if (bad.c > 0) return "notes contains rows with NULL id or done outside (0, 1)";
    return this.#writeProbeProblem();
  }

  /**
   * Structural checks cannot see CHECK constraints, column defaults, or
   * triggers: `done INTEGER NOT NULL CHECK (done IN (1, 2))` passes
   * every check above yet the API's insert of done=0 fails (Dot P2
   * residual, PR #528), as would an aborting trigger or an extra
   * NOT NULL column whose default evaluates to NULL. So prove write
   * compatibility directly: run the exact insert/update/delete shapes
   * the API issues (boundary title lengths, done 0→1→0) inside a
   * savepoint and roll it back, leaving no row behind. RAISE(IGNORE)
   * triggers surface as zero changed rows; value-mutating triggers
   * surface as a read-back mismatch. The probe re-runs only when the
   * `schema_version` cookie moves, so readiness pings stay read-only
   * unless the schema changed under the open store.
   */
  #writeProbeProblem(): string | null {
    const cookie = this.#db.query("PRAGMA schema_version").get() as { schema_version: number };
    if (this.#probedSchemaVersion === cookie.schema_version) return null;
    const ids = [`note_${crypto.randomUUID()}`, `note_${crypto.randomUUID()}`];
    const createdAt = new Date().toISOString();
    const maxTitle = "x".repeat(120);
    let problem: string | null = null;
    const readBack = (id: string): NoteRow | null =>
      this.#db
        .query("SELECT id, title, done, created_at FROM notes WHERE id = ?")
        .get(id) as NoteRow | null;
    // Every persisted field must match what the API wrote: a trigger
    // rewriting created_at (or id) would make PATCH responses lie
    // about stored state (Astra P2 #528).
    const expectRow = (id: string, title: string, done: number): void => {
      if (problem !== null) return;
      const row = readBack(id);
      if (row?.id !== id || row.title !== title || row.done !== done || row.created_at !== createdAt) {
        problem = `probe row ${id} read-back mismatch`;
      }
    };
    // A DEFERRABLE FK only fails at commit: a default pointing at a
    // missing parent, or a history trigger referencing notes(id)
    // that breaks on DELETE. Surface pending violations after every
    // probe write, database-wide, beyond any pre-existing baseline
    // unrelated to this store (Astra P2 #528).
    // Counted, not a set: WITHOUT ROWID tables report rowid null for
    // every violating row, so identical records must still register
    // an increase over baseline (Astra P2 #528).
    const fkViolations = (): Map<string, number> => {
      const counts = new Map<string, number>();
      for (const row of this.#db.query("PRAGMA foreign_key_check").all() as Array<
        Record<string, unknown>
      >) {
        const key = JSON.stringify(row);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return counts;
    };
    const fkBaseline = fkViolations();
    const expectNoFkViolation = (): void => {
      if (problem !== null) return;
      for (const [violation, count] of fkViolations()) {
        if (count > (fkBaseline.get(violation) ?? 0)) {
          problem = "probe write leaves a deferred foreign-key violation";
          return;
        }
      }
    };
    const step = (sql: string, params: Array<string | number>): void => {
      if (problem !== null) return;
      const result = this.#db.run(sql, params);
      if (result.changes !== 1) problem = `probe write changed ${result.changes} rows: ${sql}`;
      expectNoFkViolation();
    };
    try {
      this.#db.run("SAVEPOINT lugas_write_probe");
      try {
        // Two identical notes: duplicate title/done/created_at must be
        // allowed, so UNIQUE(title) under REPLACE (silently deletes
        // the first), IGNORE (201 for a nonexistent note), or ABORT
        // (500) all surface here (Astra P1 #528).
        for (const id of ids) {
          step("INSERT INTO notes (id, title, done, created_at) VALUES (?, ?, 0, ?)", [
            id,
            maxTitle,
            createdAt,
          ]);
          expectRow(id, maxTitle, 0);
          expectNoFkViolation();
        }
        expectRow(ids[0] as string, maxTitle, 0);
        for (const id of ids) {
          step("UPDATE notes SET title = ?, done = ? WHERE id = ?", ["x", 1, id]);
          expectRow(id, "x", 1);
          expectNoFkViolation();
        }
        expectRow(ids[0] as string, "x", 1);
        // Title-only PATCH shape: done unchanged. A BEFORE UPDATE OF
        // done RAISE(IGNORE) trigger keyed on unchanged done would
        // fake a 200 while the title never persists (Astra P2 #528).
        step("UPDATE notes SET title = ?, done = ? WHERE id = ?", [maxTitle, 1, ids[0] as string]);
        expectRow(ids[0] as string, maxTitle, 1);
        // Done-only PATCH shape: title unchanged.
        step("UPDATE notes SET title = ?, done = ? WHERE id = ?", [maxTitle, 0, ids[0] as string]);
        expectRow(ids[0] as string, maxTitle, 0);
        step("DELETE FROM notes WHERE id = ?", [ids[0] as string]);
        if (problem === null && readBack(ids[0] as string) !== null) {
          problem = "probe delete did not take effect";
        }
        // Deleting one note must not take the other with it.
        expectRow(ids[1] as string, "x", 1);
        step("DELETE FROM notes WHERE id = ?", [ids[1] as string]);
        if (problem === null && readBack(ids[1] as string) !== null) {
          problem = "probe delete did not take effect";
        }
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      } finally {
        // Always undo the probe, pass or fail; a failed rollback is
        // itself incompatibility (the probe row might persist).
        try {
          this.#db.run("ROLLBACK TO lugas_write_probe");
          this.#db.run("RELEASE lugas_write_probe");
        } catch (error) {
          problem ??= `probe rollback failed: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    if (problem !== null) {
      return `notes schema is not write-compatible (CHECK/default/trigger/unique/FK): ${problem}`;
    }
    this.#probedSchemaVersion = cookie.schema_version;
    return null;
  }

  #assertSchema(): void {
    const problem = this.#schemaProblem();
    if (problem !== null) {
      throw new Error(`incompatible notes schema: ${problem}; refusing to mark migrated or ready`);
    }
  }

  #migrate(): void {
    const row = this.#db.query("PRAGMA user_version").get() as { user_version: number };
    if (row.user_version >= SCHEMA_VERSION) {
      // Already stamped migrated (possibly by another binary): the
      // stamp alone proves nothing — validate before readiness.
      this.#assertSchema();
      return;
    }
    this.#db.transaction(() => {
      this.#db.run(
        `CREATE TABLE IF NOT EXISTS notes (
           id TEXT PRIMARY KEY,
           title TEXT NOT NULL,
           done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
           created_at TEXT NOT NULL
         )`,
      );
      // CREATE IF NOT EXISTS is a no-op over a pre-existing incompatible
      // table; validate BEFORE stamping user_version so a bad schema is
      // never recorded as migrated.
      this.#assertSchema();
      this.#db.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    })();
  }

  /** Readiness probe: schema compatible and the file answers a real query. */
  ping(): boolean {
    try {
      if (this.#schemaProblem() !== null) return false;
      this.#db.query("SELECT id, title, done, created_at FROM notes LIMIT 0").all();
      return true;
    } catch {
      return false;
    }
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

  /** Raw persisted row must equal the note exactly, done as 0/1 —
   * converted comparison would mask done=2 as true (Astra P2 #528). */
  #assertPersisted(note: ExecutableNote): void {
    const row = this.#db
      .query("SELECT id, title, done, created_at FROM notes WHERE id = ?")
      .get(note.id) as NoteRow | null;
    if (
      row?.id !== note.id ||
      row.title !== note.title ||
      row.done !== (note.done ? 1 : 0) ||
      row.created_at !== note.createdAt
    ) {
      throw new Error("notes write did not persist as written");
    }
  }

  #count(): number {
    return (this.#db.query("SELECT count(*) AS c FROM notes").get() as { c: number }).c;
  }

  create(title: string): ExecutableNote {
    const note: ExecutableNote = {
      id: `note_${crypto.randomUUID()}`,
      title,
      done: false,
      createdAt: new Date().toISOString(),
    };
    // Mutation + read-back verification in one transaction: a schema
    // that silently ignores/rewrites the write (or a title SQLite
    // cannot store byte-identical, e.g. an unpaired surrogate) rolls
    // back instead of committing behind a 500 (Astra P2 #528).
    this.#db.transaction(() => {
      const before = this.#count();
      const inserted = this.#db.run(
        "INSERT INTO notes (id, title, done, created_at) VALUES (?, ?, 0, ?)",
        [note.id, note.title, note.createdAt],
      );
      if (inserted.changes !== 1 || this.#count() !== before + 1) {
        throw new Error("notes insert did not persist as written");
      }
      this.#assertPersisted(note);
    })();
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
    this.#db.transaction(() => {
      const before = this.#count();
      const updated = this.#db.run("UPDATE notes SET title = ?, done = ? WHERE id = ?", [
        next.title,
        next.done ? 1 : 0,
        id,
      ]);
      if (updated.changes !== 1 || this.#count() !== before) {
        throw new Error("notes update did not persist as written");
      }
      this.#assertPersisted(next);
    })();
    return next;
  }

  delete(id: string): boolean {
    return this.#db.transaction(() => {
      // Existence first: RAISE(IGNORE) does not undo preceding
      // trigger mutations, so an ignored DELETE of an existing note
      // must throw and roll back, never commit behind a 404
      // (Astra P2 #528). False only when initially absent.
      const existing = this.#db.query("SELECT id FROM notes WHERE id = ?").get(id);
      if (existing === null) return false;
      const before = this.#count();
      const result = this.#db.run("DELETE FROM notes WHERE id = ?", [id]);
      // An AFTER DELETE trigger reinserting the row must not fake a
      // 204; count guards other-row deletions.
      const row = this.#db.query("SELECT id FROM notes WHERE id = ?").get(id);
      if (result.changes !== 1 || row !== null || this.#count() !== before - 1) {
        throw new Error("notes delete did not persist as written");
      }
      return true;
    })();
  }

  /** Idempotent; safe from both lifecycle dispose and explicit test cleanup. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#db.close();
  }
}
