/**
 * Paired bench: showcase gateway (Lugas) vs a hand-written raw
 * `Bun.serve` handler implementing the same surface for the benched
 * routes (API-key check + `GET /v1/models`, and JSON
 * `POST /v1/chat/completions` against the same mock reply logic).
 *
 * Honesty rules (repo AGENTS.md: no performance claims without
 * reproducible evidence):
 * - Both servers run in THIS process on loopback, same host, same
 *   client, alternating round order (AB/BA) to cancel drift.
 * - Output is host-labelled (hostname, platform, arch, CPU, Bun
 *   version) and reports medians across rounds. It is a local
 *   overhead indication, NOT a publishable benchmark claim: shared
 *   hosts, loopback, and a mock upstream bound what it can mean.
 * - The raw handler deliberately does the same work as the showcase
 *   for the benched routes: SHA-256 digest key comparison, strict
 *   body validation (unknown fields/types rejected), budget
 *   reservation + settle against the same budget, mock reply + id
 *   hashing, secure + budget headers, JSON parse/serialize. The delta
 *   is framework overhead, not missing features.
 *
 *   bun run examples/showcase-rawroute/bench.ts [--rounds 5] [--requests 1000]
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { cpus, hostname, platform, arch } from "node:os";
import { createShowcaseApp, DEMO_KEY, MODELS } from "./app";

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

/** Raw Bun.serve twin: same routes/work, no framework. */
export function startRaw() {
  let used = 0;
  const keyHash = createHash("sha256").update(DEMO_KEY.key, "utf8").digest();
  const secure = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
  };
  const budgetHeaders = () => ({
    ...secure,
    "x-budget-limit-tokens": String(BENCH_BUDGET),
    "x-budget-remaining-tokens": String(BENCH_BUDGET - used),
  });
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
          { headers: budgetHeaders() },
        );
      }
      if (url.pathname === "/v1/chat/completions" && request.method === "POST") {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        const allowed = new Set(["model", "messages", "stream", "max_tokens", "temperature"]);
        const messages = body?.messages as Array<{ role: string; content: string }> | undefined;
        const valid =
          body !== null &&
          Object.keys(body).every((k) => allowed.has(k)) &&
          typeof body.model === "string" &&
          body.model.length >= 1 &&
          body.model.length <= 128 &&
          (body.stream === undefined || typeof body.stream === "boolean") &&
          (body.temperature === undefined ||
            (typeof body.temperature === "number" && body.temperature >= 0 && body.temperature <= 2)) &&
          Array.isArray(messages) &&
          messages.length >= 1 &&
          messages.length <= 32 &&
          messages.every(
            (m) =>
              m !== null &&
              typeof m === "object" &&
              Object.keys(m).every((k) => k === "role" || k === "content") &&
              ["system", "user", "assistant"].includes(m.role) &&
              typeof m.content === "string" &&
              m.content.length >= 1 &&
              m.content.length <= 8_000,
          ) &&
          (body.max_tokens === undefined ||
            (Number.isInteger(body.max_tokens) && (body.max_tokens as number) >= 1 && (body.max_tokens as number) <= 1_024));
        if (!valid || messages === undefined) {
          return Response.json({ error: "validation failed" }, { status: 422, headers: secure });
        }
        const model = MODELS.find((m) => m.id === body.model);
        if (model === undefined) {
          return Response.json(
            { error: { message: "model not found", type: "invalid_request_error", code: "model_not_found" } },
            { status: 404, headers: budgetHeaders() },
          );
        }
        const maxTokens = (body.max_tokens as number | undefined) ?? 256;
        const prompt = messages.reduce(
          (sum, m) => sum + Math.max(1, Math.ceil(m.content.length / 4)) + 4,
          0,
        );
        const reserved = prompt + Math.ceil(maxTokens * model.multiplier);
        if (used + reserved > BENCH_BUDGET) {
          return Response.json(
            { error: { message: "insufficient quota", type: "insufficient_quota", code: "insufficient_quota" } },
            { status: 429, headers: budgetHeaders() },
          );
        }
        used += reserved;
        const lastUser = [...messages].reverse().find((m) => m.role === "user");
        const fullReply = `Mock reply from ${model.id}: ${(lastUser?.content ?? "").slice(0, 80)}`;
        const reply = fullReply.slice(0, Math.max(4, maxTokens * 4));
        const completion = Math.max(1, Math.ceil(reply.length / 4));
        const id = `chatcmpl-mock-${createHash("sha256").update(reply, "utf8").digest("hex").slice(0, 12)}`;
        const actual = Math.min(reserved, prompt + Math.ceil(completion * model.multiplier));
        used += actual - reserved;
        // Mirror the showcase path: mock upstream serializes JSON,
        // gateway parses it, then re-serializes the response.
        const upstreamWire = JSON.stringify({
            id,
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: model.id,
            choices: [
              { index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" },
            ],
            usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
        });
        return Response.json(JSON.parse(upstreamWire) as unknown, { headers: budgetHeaders() });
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
      `  ratio lugas/raw median req/s: ${(lugasRps / rawRps).toFixed(3)} (local indication only, not a claim)`,
    );
  }
  console.log("BENCH-OK");
} finally {
  lugasServer.stop(true);
  rawServer.stop(true);
}
}
