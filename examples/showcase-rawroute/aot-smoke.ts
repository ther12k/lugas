/**
 * Smoke test for the AOT-compiled showcase binary.
 *
 * Build first (Bun 1.5; --aot/--trim do not exist in Bun 1.4.x):
 *   bun build --compile --aot --trim \
 *     --no-compile-autoload-dotenv --no-compile-autoload-bunfig \
 *     --outfile dist-aot/lugas-showcase-rawroute \
 *     examples/showcase-rawroute/server.ts
 * Then:
 *   bun run examples/showcase-rawroute/aot-smoke.ts [path-to-binary]
 *
 * Spawns the standalone binary on an ephemeral loopback port (PORT=0,
 * no HOST override, so the loopback default is what gets exercised),
 * then checks: root JSON, /health, auth 401, /v1/models, JSON chat,
 * SSE chat ending in [DONE], /v1/usage debit, secure headers, and the
 * 64 KiB body budget (413) inside the compiled binary. Finally sends
 * SIGTERM and requires a clean exit. Exits non-zero on first failure.
 */
import { DEMO_KEY } from "./app";

const binary = Bun.argv[2] ?? "dist-aot/lugas-showcase-rawroute";
const STARTUP_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;
const EXIT_TIMEOUT_MS = 10_000;
const AUTH = { authorization: `Bearer ${DEMO_KEY.key}` };
const CHAT = {
  model: "lugas-mock-1",
  messages: [{ role: "user", content: "halo aot" }],
  max_tokens: 64,
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`AOT smoke assertion failed: ${message}`);
}

function boundedFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(input, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function waitForListeningUrl(
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">,
): Promise<string> {
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  try {
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      const chunk = await Promise.race([
        reader.read(),
        Bun.sleep(remaining).then(() => null),
      ]);
      if (chunk === null || chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const match = /listening on (http:\/\/\S+)/.exec(buffer);
      if (match?.[1] !== undefined) return match[1].replace(/\/?$/, "/");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  throw new Error(
    `Binary did not announce a listening URL within ${STARTUP_TIMEOUT_MS}ms. stdout so far: ${JSON.stringify(buffer)}`,
  );
}

async function main(): Promise<void> {
  if (!(await Bun.file(binary).exists())) {
    throw new Error(
      `Binary not found at ${binary}. Build it first (Bun 1.5): bun build --compile --aot --trim --no-compile-autoload-dotenv --no-compile-autoload-bunfig --outfile ${binary} examples/showcase-rawroute/server.ts`,
    );
  }

  const proc = Bun.spawn([binary], {
    env: { ...process.env, PORT: "0", HOST: undefined, SHOWCASE_API_KEY: undefined, SHOWCASE_BUDGET_TOKENS: undefined },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  // Drain stderr so a chatty child cannot block on a full pipe.
  void new Response(proc.stderr).text().catch(() => undefined);

  try {
    const base = await waitForListeningUrl(proc);
    assert(new URL(base).hostname === "127.0.0.1", `default bind must stay loopback, got ${base}`);
    console.log(`binary listening on ${base} (loopback default OK)`);

    const root = await boundedFetch(base);
    assert(root.status === 200, `GET / expected 200, got ${root.status}`);
    assert(root.headers.get("x-content-type-options") === "nosniff", "secure headers in binary");
    await root.text();

    const health = await boundedFetch(`${base}health`);
    assert(health.status === 200, `GET /health expected 200, got ${health.status}`);
    await health.text();

    const anon = await boundedFetch(`${base}v1/models`);
    assert(anon.status === 401, `anonymous /v1/models expected 401, got ${anon.status}`);
    await anon.text();

    const models = await boundedFetch(`${base}v1/models`, { headers: AUTH });
    assert(models.status === 200, `GET /v1/models expected 200, got ${models.status}`);
    await models.text();

    const chat = await boundedFetch(`${base}v1/chat/completions`, {
      method: "POST",
      headers: { ...AUTH, "content-type": "application/json" },
      body: JSON.stringify(CHAT),
    });
    assert(chat.status === 200, `JSON chat expected 200, got ${chat.status}`);
    const chatBody = (await chat.json()) as { choices?: Array<{ message?: { content?: string } }> };
    assert(
      String(chatBody.choices?.[0]?.message?.content ?? "").includes("halo aot"),
      "JSON chat reply echoes prompt",
    );

    const stream = await boundedFetch(`${base}v1/chat/completions`, {
      method: "POST",
      headers: { ...AUTH, "content-type": "application/json" },
      body: JSON.stringify({ ...CHAT, stream: true }),
    });
    assert(stream.status === 200, `SSE chat expected 200, got ${stream.status}`);
    const sseText = await stream.text();
    assert(sseText.trimEnd().endsWith("data: [DONE]"), "SSE terminates with [DONE]");

    const usage = await boundedFetch(`${base}v1/usage`, { headers: AUTH });
    assert(usage.status === 200, `GET /v1/usage expected 200, got ${usage.status}`);
    const usageBody = (await usage.json()) as { requests?: number; used_tokens?: number };
    assert(usageBody.requests === 2, `usage requests=2, got ${usageBody.requests}`);
    assert((usageBody.used_tokens ?? 0) > 0, "usage debited in binary");

    // 64 KiB body budget still enforced inside the compiled binary.
    const oversized = await boundedFetch(`${base}v1/chat/completions`, {
      method: "POST",
      headers: { ...AUTH, "content-type": "application/json", connection: "close" },
      body: JSON.stringify({
        ...CHAT,
        messages: [{ role: "user", content: "x".repeat(100_000) }],
      }),
    });
    assert(oversized.status === 413, `oversized body expected 413, got ${oversized.status}`);
    await oversized.text();

    console.log("routes OK: /, /health, 401, /v1/models, JSON+SSE chat, /v1/usage, 413 body budget");
  } finally {
    proc.kill("SIGTERM");
    const exit = await Promise.race([proc.exited, Bun.sleep(EXIT_TIMEOUT_MS).then(() => null)]);
    if (exit === null) {
      proc.kill("SIGKILL");
      throw new Error(`Binary did not exit within ${EXIT_TIMEOUT_MS}ms after SIGTERM`);
    }
    assert(exit === 0, `binary should exit 0 on SIGTERM, got ${exit}`);
    console.log("SIGTERM clean exit OK");
  }

  console.log(`showcase-rawroute AOT smoke PASS (${binary})`);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
