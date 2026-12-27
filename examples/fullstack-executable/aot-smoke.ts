/**
 * Binary-only smoke for the fullstack-executable AOT binary (#518).
 *
 * Build first (Bun 1.5):
 *   bun run scripts/build-aot-example.ts fullstack-executable
 * Then:
 *   bun run examples/fullstack-executable/aot-smoke.ts [path-to-binary]
 *
 * Copies ONLY the binary into a fresh clean directory and runs it from
 * there with a minimal environment (PORT + DB_PATH; loopback HOST
 * default exercised). Proves, against the compiled artifact alone:
 * embedded SPA shell + content-hashed bundle (immutable caching), API
 * misses as JSON (never HTML), health/readiness, secure headers, log
 * and error redaction, SQLite persistence across SIGTERM restart, and
 * the deploy/rollback file-swap procedure from the runbook (replace
 * binary -> data intact -> restore previous binary -> data intact).
 * Prints one JSON metrics line (binary size, startup ms per start).
 * Exits non-zero on the first failure.
 */
import { chmod, copyFile, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const sourceBinary = resolve(Bun.argv[2] ?? "dist-aot/lugas-fullstack-executable");
const STARTUP_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;
const EXIT_TIMEOUT_MS = 10_000;
const LOG_CAP_BYTES = 65_536;
const SECRET = "smoke-secret-518-do-not-log";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Executable AOT smoke assertion failed: ${message}`);
}

function boundedFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(input, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

function assertSecureHeaders(res: Response, label: string): void {
  assert(res.headers.get("x-content-type-options") === "nosniff", `${label} nosniff`);
  assert(res.headers.get("x-frame-options") === "deny", `${label} frame deny`);
  assert(
    res.headers.get("referrer-policy") === "strict-origin-when-cross-origin",
    `${label} referrer policy`,
  );
  const csp = res.headers.get("content-security-policy") ?? "";
  assert(csp.includes("default-src 'self'"), `${label} CSP default-src self`);
  assert(!csp.includes("unsafe-eval"), `${label} CSP must not allow unsafe-eval`);
}

type RunningBinary = {
  readonly baseUrl: string;
  readonly startupMs: number;
  readonly logs: () => string;
  readonly stop: () => Promise<void>;
  /** Cleanup-path kill: never asserts exit 0, safe to call twice. */
  readonly forceStop: () => Promise<void>;
};

async function startBinary(cwd: string, binaryName: string): Promise<RunningBinary> {
  const startedAt = performance.now();
  const proc = Bun.spawn([join(cwd, binaryName)], {
    cwd,
    // Minimal environment: no inherited secrets, no HOST override.
    env: { PORT: "0", DB_PATH: "./data/notes.db" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  let logBuffer = "";
  const drain = (stream: ReadableStream<Uint8Array>): void => {
    void (async () => {
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (logBuffer.length < LOG_CAP_BYTES) {
            logBuffer = (logBuffer + decoder.decode(chunk.value, { stream: true })).slice(
              0,
              LOG_CAP_BYTES,
            );
          }
        }
      } catch {
        // Stream torn down with the child; collected prefix is enough.
      } finally {
        reader.releaseLock();
      }
    })();
  };
  drain(proc.stdout);
  drain(proc.stderr);

  // Wait for the listening announcement, then for readiness: startup
  // is only "done" when /ready answers 200 (store init settled).
  let baseUrl = "";
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const match = /listening on (http:\/\/\S+)/.exec(logBuffer);
    if (match?.[1] !== undefined) {
      baseUrl = match[1].replace(/\/?$/, "/");
      break;
    }
    if (proc.exitCode !== null) break;
    await Bun.sleep(10);
  }
  try {
    assert(
      baseUrl !== "",
      `binary did not announce a listening URL within ${STARTUP_TIMEOUT_MS}ms; logs: ${JSON.stringify(logBuffer)}`,
    );
    assert(new URL(baseUrl).hostname === "127.0.0.1", "default bind must stay loopback");
  } catch (error) {
    // Startup failure must not leak the child (it may still be alive
    // holding the DB file / port after this process exits).
    proc.kill("SIGKILL");
    await proc.exited.catch(() => undefined);
    throw error;
  }

  let ready = false;
  while (Date.now() < deadline) {
    try {
      const res = await boundedFetch(`${baseUrl}ready`);
      await res.text();
      if (res.status === 200) {
        ready = true;
        break;
      }
    } catch {
      // Not accepting yet; keep polling until the deadline.
    }
    await Bun.sleep(10);
  }
  if (!ready) {
    proc.kill("SIGKILL");
    await proc.exited.catch(() => undefined);
    assert(ready, `binary did not become ready within ${STARTUP_TIMEOUT_MS}ms`);
  }
  const startupMs = Math.round(performance.now() - startedAt);

  let stopped = false;
  return {
    baseUrl,
    startupMs,
    logs: () => logBuffer,
    forceStop: async () => {
      if (stopped) return;
      stopped = true;
      if (proc.exitCode === null) proc.kill("SIGKILL");
      await Promise.race([proc.exited, Bun.sleep(EXIT_TIMEOUT_MS)]).catch(() => undefined);
    },
    stop: async () => {
      if (stopped) return;
      stopped = true;
      proc.kill("SIGTERM");
      const exit = await Promise.race([proc.exited, Bun.sleep(EXIT_TIMEOUT_MS).then(() => null)]);
      if (exit === null) {
        proc.kill("SIGKILL");
        throw new Error(`Binary did not exit within ${EXIT_TIMEOUT_MS}ms after SIGTERM`);
      }
      assert(exit === 0, `binary should exit 0 on SIGTERM, got ${exit}`);
      // Let the log drains observe EOF before redaction assertions.
      await Bun.sleep(50);
    },
  };
}

type Note = { id: string; title: string; done: boolean; createdAt: string };

async function fetchNote(baseUrl: string, id: string): Promise<Note> {
  const res = await boundedFetch(`${baseUrl}api/notes/${id}`);
  assert(res.status === 200, `GET /api/notes/:id expected 200, got ${res.status}`);
  const body = (await res.json()) as { note: Note };
  return body.note;
}

/** Post-swap runbook verification: shell + hashed asset + list endpoint. */
async function verifyNoteListed(baseUrl: string, note: Note): Promise<void> {
  const res = await boundedFetch(`${baseUrl}api/notes`);
  assert(res.status === 200, `post-swap GET /api/notes expected 200, got ${res.status}`);
  assertSecureHeaders(res, "post-swap list");
  const body = (await res.json()) as { notes: Note[]; total: number };
  assert(body.total === 1, `post-swap list total expected 1, got ${body.total}`);
  assert(
    JSON.stringify(body.notes[0]) === JSON.stringify(note),
    `post-swap list must contain the pre-swap note byte-identical, got ${JSON.stringify(body.notes[0])}`,
  );
}
async function verifyShellAndAsset(baseUrl: string, expectedAssetUrlPath: string): Promise<void> {
  const shell = await boundedFetch(baseUrl, { headers: { accept: "text/html" } });
  assert(shell.status === 200, `post-swap GET / expected 200, got ${shell.status}`);
  assertSecureHeaders(shell, "post-swap shell");
  const html = await shell.text();
  assert(html.includes('id="note-form"'), "post-swap shell contains the note form");
  const match = /src="(\/assets\/browser-[A-Za-z0-9_-]+\.js)"/.exec(html);
  assert(match?.[1] !== undefined, "post-swap shell references a content-hashed bundle");
  assert(
    match[1] === expectedAssetUrlPath,
    `post-swap asset ${match[1]} must equal pre-swap ${expectedAssetUrlPath} (same bytes)`,
  );
  const asset = await boundedFetch(`${baseUrl}${match[1].slice(1)}`);
  assert(asset.status === 200, `post-swap GET ${match[1]} expected 200, got ${asset.status}`);
  assertSecureHeaders(asset, "post-swap asset");
  assert((await asset.text()).includes("/api/notes"), "post-swap bundle contains the API routes");
}

/** Runbook install: stage as `.next`, chmod, then atomic rename into place. */
async function installStaged(cleanDir: string, binaryName: string, source: string): Promise<void> {
  await copyFile(source, join(cleanDir, `${binaryName}.next`));
  await chmod(join(cleanDir, `${binaryName}.next`), 0o755);
  await rename(join(cleanDir, `${binaryName}.next`), join(cleanDir, binaryName));
}

async function main(): Promise<void> {
  assert(
    await Bun.file(sourceBinary).exists(),
    `Binary not found at ${sourceBinary}. Build it first: bun run scripts/build-aot-example.ts fullstack-executable`,
  );
  const binaryBytes = Bun.file(sourceBinary).size;

  const cleanDir = await mkdtemp(join(tmpdir(), "lugas-executable-clean-"));
  const binaryName = "lugas-fullstack-executable";
  const startupMs: number[] = [];
  let assetUrlPath = "";
  let assetBytes = 0;
  let activeRun: RunningBinary | undefined;

  try {
    // Binary-only: the clean directory starts with exactly one file.
    await copyFile(sourceBinary, join(cleanDir, binaryName));
    await chmod(join(cleanDir, binaryName), 0o755);
    const initialEntries = await readdir(cleanDir);
    assert(
      initialEntries.length === 1 && initialEntries[0] === binaryName,
      `clean dir must contain only the binary, got ${JSON.stringify(initialEntries)}`,
    );
    console.log(`clean dir OK: only ${binaryName} (${binaryBytes} bytes)`);

    // --- Phase 1: first boot, full surface checks, create a note. ---
    let run = await startBinary(cleanDir, binaryName);
    activeRun = run;
    startupMs.push(run.startupMs);
    const base = run.baseUrl;
    console.log(`binary listening on ${base} (ready in ${run.startupMs}ms)`);

    const shell = await boundedFetch(base, { headers: { accept: "text/html" } });
    assert(shell.status === 200, `GET / expected 200, got ${shell.status}`);
    assert((shell.headers.get("content-type") ?? "").includes("text/html"), "GET / is HTML");
    assert((shell.headers.get("cache-control") ?? "").includes("no-cache"), "shell revalidates");
    assertSecureHeaders(shell, "shell");
    const shellHtml = await shell.text();
    assert(shellHtml.includes('id="note-form"'), "shell contains the note form");
    assert(shellHtml.includes('name="viewport"'), "shell carries the mobile viewport");
    const assetMatch = /src="(\/assets\/browser-[A-Za-z0-9_-]+\.js)"/.exec(shellHtml);
    assert(assetMatch?.[1] !== undefined, "shell references a content-hashed bundle");
    assetUrlPath = assetMatch[1];

    const deep = await boundedFetch(`${base}app/notes/42`, { headers: { accept: "text/html" } });
    assert(deep.status === 200 && (await deep.text()).includes('id="note-form"'), "deep navigation serves shell");

    const asset = await boundedFetch(`${base}${assetUrlPath.slice(1)}`);
    assert(asset.status === 200, `GET ${assetUrlPath} expected 200, got ${asset.status}`);
    assert((asset.headers.get("content-type") ?? "").includes("javascript"), "bundle is JS");
    assert(
      (asset.headers.get("cache-control") ?? "").includes("immutable"),
      "hashed bundle is immutable-cached",
    );
    assertSecureHeaders(asset, "asset");
    const assetJs = await asset.text();
    assetBytes = new TextEncoder().encode(assetJs).length;
    assert(assetJs.includes("/api/notes"), "bundle contains the typed API routes");
    assert(assetJs.includes("note-form"), "bundle contains the page wiring");

    const health = await boundedFetch(`${base}health`);
    assert(health.status === 200, `GET /health expected 200, got ${health.status}`);
    assertSecureHeaders(health, "health");
    assert(((await health.json()) as { status: string }).status === "ok", "health status ok");

    // API miss with an HTML Accept header: JSON problem, never shell.
    const miss = await boundedFetch(`${base}api/missing?token=${SECRET}`, {
      headers: { accept: "text/html", authorization: `Bearer ${SECRET}` },
    });
    assert(miss.status === 404, `GET /api/missing expected 404, got ${miss.status}`);
    assert(
      (miss.headers.get("content-type") ?? "").includes("application/problem+json"),
      "API miss is JSON",
    );
    assertSecureHeaders(miss, "api-miss");
    const missBody = await miss.text();
    assert(!missBody.includes("note-form"), "API miss must not be the SPA shell");
    assert(!missBody.includes(SECRET), "API miss must not echo the secret");

    // Validation error carrying the secret: 422 without echo.
    const invalid = await boundedFetch(`${base}api/notes`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${SECRET}`,
        cookie: `session=${SECRET}`,
      },
      body: JSON.stringify({ title: SECRET.repeat(10) }),
    });
    assert(invalid.status === 422, `oversized title expected 422, got ${invalid.status}`);
    assert(!(await invalid.text()).includes(SECRET), "422 must not echo the secret");

    const created = await boundedFetch(`${base}api/notes`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ title: "Persist across restart" }),
    });
    assert(created.status === 201, `POST /api/notes expected 201, got ${created.status}`);
    assert(created.headers.get("x-request-id") !== null, "API response carries x-request-id");
    assertSecureHeaders(created, "api-create");
    const note = ((await created.json()) as { note: Note }).note;

    const patched = await boundedFetch(`${base}api/notes/${note.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ done: true }),
    });
    assert(patched.status === 200, `PATCH expected 200, got ${patched.status}`);
    const patchedNote = ((await patched.json()) as { note: Note }).note;
    assert(patchedNote.done === true, "PATCH marks the note done");

    await run.stop();
    assert(!run.logs().includes(SECRET), "access logs must never contain the secret");
    console.log("phase 1 OK: shell/asset/health/api-miss/redaction/create+patch, SIGTERM exit 0");

    // --- Phase 2: deploy swap (fresh binary copy), data intact. ---
    // Rename, not copy, for the previous binary: peak disk is two
    // binaries, and this is exactly the runbook procedure.
    await rename(join(cleanDir, binaryName), join(cleanDir, `${binaryName}.prev`));
    await installStaged(cleanDir, binaryName, sourceBinary);

    run = await startBinary(cleanDir, binaryName);
    activeRun = run;
    startupMs.push(run.startupMs);
    await verifyShellAndAsset(run.baseUrl, assetUrlPath);
    await verifyNoteListed(run.baseUrl, patchedNote);
    const afterDeploy = await fetchNote(run.baseUrl, note.id);
    assert(
      JSON.stringify(afterDeploy) === JSON.stringify(patchedNote),
      `note must survive deploy swap byte-identical, got ${JSON.stringify(afterDeploy)}`,
    );
    await run.stop();
    console.log(`phase 2 OK: deploy swap, note intact after restart (ready in ${run.startupMs}ms)`);

    // --- Phase 3: rollback to the previous binary, data intact. ---
    // Rollback staging is a rename, not a copy: peak disk stays two
    // binaries (.prev becomes .next, then atomic rename into place).
    await rename(join(cleanDir, `${binaryName}.prev`), join(cleanDir, `${binaryName}.next`));
    await rename(join(cleanDir, `${binaryName}.next`), join(cleanDir, binaryName));
    run = await startBinary(cleanDir, binaryName);
    activeRun = run;
    startupMs.push(run.startupMs);
    await verifyShellAndAsset(run.baseUrl, assetUrlPath);
    await verifyNoteListed(run.baseUrl, patchedNote);
    const afterRollback = await fetchNote(run.baseUrl, note.id);
    assert(
      JSON.stringify(afterRollback) === JSON.stringify(patchedNote),
      "note must survive rollback byte-identical",
    );
    const deleted = await boundedFetch(`${run.baseUrl}api/notes/${note.id}`, { method: "DELETE" });
    assert(deleted.status === 204, `DELETE expected 204, got ${deleted.status}`);
    await deleted.text();
    await run.stop();
    assert(!run.logs().includes(SECRET), "rollback-run logs must not contain the secret");
    console.log(`phase 3 OK: rollback swap, note intact, delete 204 (ready in ${run.startupMs}ms)`);
  } finally {
    // A failed assertion must not leak a running binary holding the
    // temp dir / DB file after this process exits.
    await activeRun?.forceStop().catch(() => undefined);
    await rm(cleanDir, { recursive: true, force: true });
  }

  console.log(
    `METRICS ${JSON.stringify({
      binaryBytes,
      binaryMiB: Number((binaryBytes / 1024 / 1024).toFixed(2)),
      startupMs,
      assetUrlPath,
      assetBytes,
    })}`,
  );
  console.log(`Executable AOT smoke PASS (${sourceBinary})`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
