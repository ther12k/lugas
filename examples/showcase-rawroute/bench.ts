/**
 * Paired bench: showcase gateway (Lugas) vs a hand-written raw
 * `Bun.serve` handler for two routes: authenticated `GET /v1/models`
 * and JSON `POST /v1/chat/completions`.
 *
 * Honesty rules (repo AGENTS.md: no performance claims without
 * reproducible evidence):
 * - Both servers run in THIS process on loopback, same host, same
 *   client, alternating round order (AB/BA) to cancel drift.
 * - Output is host-labelled (hostname, platform, arch, CPU, Bun
 *   version) and reports medians across rounds.
 * - Chat shares the schema, mock `Response`, deadline, response
 *   consumption/validation, and ledger pipeline. The raw server still
 *   has simpler request framing, auth, and security handling.
 * - Compare these two local implementations end to end. The delta
 *   does not isolate framework overhead and is not a performance claim.
 *
 *   bun run examples/showcase-rawroute/bench.ts [--rounds 5] [--requests 1000]
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { cpus, hostname, platform, arch } from "node:os";
import { budgetHeaders, chatBodySchema, createChatHandler, createLedger, createShowcaseApp, DEMO_KEY, MODELS } from "./app";

const argv = Bun.argv.slice(2);
function flag(name: string, fallback: number): number {
  const i = argv.indexOf(name);
  const value = i >= 0 ? Number(argv[i + 1]) : Number.NaN;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}
const ROUNDS = flag("--rounds", 5);
const REQUESTS = flag("--requests", 1000);
const AUTH = { authorization: `Bearer ${DEMO_KEY.key}` };
const BENCH_BUDGET = Number.MAX_SAFE_INTEGER;
const CHAT_BODY = JSON.stringify({
  model: "lugas-mock-1",
  messages: [{ role: "user", content: "halo showcase" }],
  max_tokens: 64,
});

/** Raw Bun.serve arm with shared showcase chat work and manual HTTP handling. */
export function startRaw() {
  const ledger = createLedger(BENCH_BUDGET);
  const chat = createChatHandler();
  const keyHash = createHash("sha256").update(DEMO_KEY.key, "utf8").digest();
  const secure = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
  };

  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      const authHeader = request.headers.get("authorization") ?? "";
      if (authHeader.length > 512) {
        return Response.json({ error: "validation failed" }, { status: 422, headers: secure });
      }
      const presented = /^Bearer\s+(\S+)$/i.exec(authHeader)?.[1];
      const presentedHash = createHash("sha256").update(presented ?? "", "utf8").digest();
      if (presented === undefined || !timingSafeEqual(presentedHash, keyHash)) {
        return Response.json(
          { error: { message: "Invalid API key.", type: "auth_error", code: "invalid_api_key" } },
          { status: 401, headers: { ...secure, "www-authenticate": "Bearer" } },
        );
      }
      if (url.pathname === "/v1/models" && request.method === "GET") {
        return Response.json(
          { object: "list", data: MODELS.map(({ id, object, owned_by }) => ({ id, object, owned_by })) },
          { headers: { ...secure, ...budgetHeaders(ledger) } },
        );
      }
      if (url.pathname === "/v1/chat/completions" && request.method === "POST") {
        const parsed = chatBodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
          return Response.json({ error: "validation failed" }, { status: 422, headers: secure });
        }
        const response = await chat(parsed.data, ledger, request.signal);
        for (const [key, value] of Object.entries(secure)) response.headers.set(key, value);
        return response;
      }
      return Response.json({ error: "not found" }, { status: 404, headers: secure });
    },
  });
}

type Sample = { rps: number; p50Ms: number; p95Ms: number };

async function measure(base: string, route: "models" | "chat", requests: number): Promise<Sample> {
  const latencies: number[] = [];
  const started = performance.now();
  for (let i = 0; i < requests; i++) {
    const t0 = performance.now();
    const res =
      route === "models"
        ? await fetch(`${base}v1/models`, { headers: AUTH })
        : await fetch(`${base}v1/chat/completions`, {
            method: "POST",
            headers: { ...AUTH, "content-type": "application/json" },
            body: CHAT_BODY,
          });
    if (res.status !== 200) throw new Error(`bench ${route}: expected 200, got ${res.status}`);
    await res.text();
    latencies.push(performance.now() - t0);
  }
  const elapsedMs = performance.now() - started;
  latencies.sort((a, b) => a - b);
  const at = (q: number) => latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))] ?? 0;
  return { rps: (requests / elapsedMs) * 1000, p50Ms: at(0.5), p95Ms: at(0.95) };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

if (import.meta.main) {
const lugasServer = createShowcaseApp({
  keys: [{ ...DEMO_KEY, budgetTokens: BENCH_BUDGET }],
}).serve({ port: 0, hostname: "127.0.0.1", development: false });
const rawServer = startRaw();
const lugasBase = String(lugasServer.url);
const rawBase = String(rawServer.url);

try {
  // Warmup both paths (JIT, connection pools) before any timing.
  for (const base of [lugasBase, rawBase]) {
    await measure(base, "models", 30);
    await measure(base, "chat", 30);
  }

  const cpu = cpus()[0];
  console.log(
    `host=${hostname()} platform=${platform()} arch=${arch()} cpu=${cpu?.model ?? "unknown"} x${cpus().length} bun=${Bun.version}`,
  );
  console.log(`paired rounds=${ROUNDS} requests/round=${REQUESTS} sequential loopback, AB/BA alternating`);

  for (const route of ["models", "chat"] as const) {
    const lugas: Sample[] = [];
    const raw: Sample[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const order =
        round % 2 === 0
          ? [
              ["lugas", lugasBase, lugas],
              ["raw", rawBase, raw],
            ]
          : [
              ["raw", rawBase, raw],
              ["lugas", lugasBase, lugas],
            ];
      for (const [, base, sink] of order as Array<[string, string, Sample[]]>) {
        sink.push(await measure(base, route, REQUESTS));
      }
    }
    const fmt = (samples: Sample[]) =>
      `median ${median(samples.map((s) => s.rps)).toFixed(0)} req/s, p50 ${median(samples.map((s) => s.p50Ms)).toFixed(3)}ms, p95 ${median(samples.map((s) => s.p95Ms)).toFixed(3)}ms`;
    const lugasRps = median(lugas.map((s) => s.rps));
    const rawRps = median(raw.map((s) => s.rps));
    console.log(`${route === "models" ? "GET  /v1/models" : "POST /v1/chat/completions"}`);
    console.log(`  lugas showcase : ${fmt(lugas)}`);
    console.log(`  raw Bun.serve  : ${fmt(raw)}`);
    console.log(
      `  ratio lugas/raw median req/s: ${(lugasRps / rawRps).toFixed(3)} (local end-to-end, not isolated framework overhead)`,
    );
  }
  console.log("BENCH-OK");
} finally {
  lugasServer.stop(true);
  rawServer.stop(true);
}
}
