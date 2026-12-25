/**
 * Smoke test for the AOT-compiled reference-app binary.
 *
 * Build first (Bun 1.5):
 *   bun run example:reference:aot
 * Then:
 *   bun run example:reference:aot:smoke [path-to-binary]
 *
 * Spawns the standalone binary on an ephemeral loopback port (PORT=0, no
 * HOST override, so the loopback default is what gets exercised), then
 * checks the JSON overview, /health, the /preview HTML landing, the typed
 * routeTree client (health -> register -> create -> read -> patch), the
 * OpenAPI document, and that the framework body budget still rejects an
 * oversized JSON body with 413 inside the compiled binary. Finally sends
 * SIGTERM and requires a clean exit. Exits non-zero on the first failure.
 */
import { bearerHeaders, createReferenceTree } from "./client";

const binary = Bun.argv[2] ?? "dist-aot/lugas-reference";
const STARTUP_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;
const EXIT_TIMEOUT_MS = 10_000;
const STDERR_CAP_BYTES = 8_192;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`AOT smoke assertion failed: ${message}`);
  }
}

/** fetch with a hard deadline, so a stalled server fails instead of hanging CI. */
export function boundedFetch(timeoutMs: number = REQUEST_TIMEOUT_MS): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })) as typeof fetch;
}

/**
 * Drain stderr concurrently into a capped buffer. Never await EOF here:
 * a child stuck before ready keeps stderr open, and awaiting EOF would
 * hang past the startup deadline (the caller kills the child).
 */
function drainStderrCapped(proc: Bun.Subprocess<"ignore", "pipe", "pipe">): () => string {
  let collected = "";
  void (async () => {
    const reader = proc.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (collected.length < STDERR_CAP_BYTES) {
          collected = (collected + decoder.decode(chunk.value, { stream: true })).slice(
            0,
            STDERR_CAP_BYTES,
          );
        }
      }
    } catch {
      // Stream torn down with the child; collected prefix is enough.
    } finally {
      reader.releaseLock();
    }
  })();
  return () => collected;
}

export async function waitForListeningUrl(
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">,
  timeoutMs: number = STARTUP_TIMEOUT_MS,
): Promise<string> {
  const stderrSoFar = drainStderrCapped(proc);
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      const chunk = await Promise.race([
        reader.read(),
        Bun.sleep(remaining).then(() => null),
      ]);
      if (chunk === null) break;
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const match = /listening on (http:\/\/\S+)/.exec(buffer);
      if (match?.[1] !== undefined) {
        return match[1].replace(/\/?$/, "/");
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  throw new Error(
    `Binary did not announce a listening URL within ${timeoutMs}ms. ` +
      `stdout so far: ${JSON.stringify(buffer)} stderr so far: ${JSON.stringify(stderrSoFar())}`,
  );
}

async function main(): Promise<void> {
  if (!(await Bun.file(binary).exists())) {
    throw new Error(`Binary not found at ${binary}. Build it first: bun run example:reference:aot`);
  }

  const proc = Bun.spawn([binary], {
    env: { ...process.env, PORT: "0", HOST: undefined },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });

  try {
    const baseUrl = await waitForListeningUrl(proc);
    const parsed = new URL(baseUrl);
    assert(
      parsed.hostname === "127.0.0.1",
      `default bind must stay loopback, got ${parsed.hostname}`,
    );
    console.log(`binary listening on ${baseUrl} (loopback default OK)`);

    const root = await boundedFetch()(baseUrl);
    assert(root.status === 200, `GET / expected 200, got ${root.status}`);
    assert(
      (root.headers.get("content-type") ?? "").includes("application/json"),
      "GET / must stay typed JSON",
    );
    await root.text();

    const preview = await boundedFetch()(`${baseUrl}preview`);
    assert(preview.status === 200, `GET /preview expected 200, got ${preview.status}`);
    assert(
      (preview.headers.get("content-type") ?? "").includes("text/html"),
      "GET /preview must return HTML",
    );
    assert(preview.headers.get("x-content-type-options") === "nosniff", "/preview nosniff header");
    const previewHtml = await preview.text();
    assert(previewHtml.includes("/docs"), "/preview links to /docs");

    const openapi = await boundedFetch()(`${baseUrl}openapi.json`);
    assert(openapi.status === 200, `GET /openapi.json expected 200, got ${openapi.status}`);
    const openapiDoc = (await openapi.json()) as { openapi?: string };
    assert(
      typeof openapiDoc.openapi === "string" && openapiDoc.openapi.startsWith("3.1"),
      "OpenAPI document must be 3.1",
    );

    // Typed routeTree against the compiled binary (no injected fetch).
    const tree = createReferenceTree(baseUrl.replace(/\/$/, ""), boundedFetch());
    const health = await tree.health.get();
    assert(health.ok && health.data.status === "ok", "typed GET /health should return ok");

    const registered = await tree.auth.register.post({
      body: { email: "aot@example.com", name: "AOT Smoke", password: "demo-password-123" },
    });
    assert(registered.ok && registered.status === 201, "typed POST /auth/register should return 201");
    if (!registered.ok) return;
    const headers = bearerHeaders(registered.data.token);

    const created = await tree.notes.post({ headers, body: { title: "Compiled note" } });
    assert(created.ok && created.status === 201, "typed POST /notes should return 201");
    if (!created.ok) return;
    const noteId = created.data.note.id;

    const fetched = await tree.notes({ id: noteId }).get({ headers });
    assert(
      fetched.ok && fetched.data.note.title === "Compiled note",
      "typed GET /notes/:id should return the created note",
    );

    const patched = await tree.notes({ id: noteId }).patch({
      headers,
      body: { title: "Compiled note (patched)" },
    });
    assert(
      patched.ok && patched.data.note.title === "Compiled note (patched)",
      "typed PATCH /notes/:id should update the note",
    );

    // Body budget: a >1 MiB JSON body must still be rejected with 413 by
    // the framework inside the compiled binary (default 1 MiB budget).
    const oversized = await boundedFetch()(`${baseUrl}auth/login`, {
      method: "POST",
      // connection: close — the rejected body is not drained, and a
      // keep-alive socket in that state blocks graceful shutdown
      // (observed identically under JIT and the compiled binary).
      headers: { "content-type": "application/json", connection: "close" },
      body: JSON.stringify({ email: "aot@example.com", password: "x".repeat(2_000_000) }),
    });
    assert(oversized.status === 413, `oversized body expected 413, got ${oversized.status}`);
    await oversized.text();

    console.log("routes OK: /, /health (typed), /preview, /openapi.json, register/notes CRUD (typed), 413 body budget");
  } finally {
    proc.kill("SIGTERM");
    const exit = await Promise.race([
      proc.exited,
      Bun.sleep(EXIT_TIMEOUT_MS).then(() => null),
    ]);
    if (exit === null) {
      proc.kill("SIGKILL");
      throw new Error(`Binary did not exit within ${EXIT_TIMEOUT_MS}ms after SIGTERM`);
    }
    assert(exit === 0, `binary should exit 0 on SIGTERM, got ${exit}`);
    console.log("SIGTERM clean exit OK");
  }

  console.log(`AOT smoke PASS (${binary})`);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
