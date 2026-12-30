/**
 * A/B plain-static between two checkouts (#519): identical app shape
 * (canonical lugasApp 4-route table), identical measurement code both
 * sides, interleaved rounds with a raw-Bun control to separate host
 * drift from a code regression. Exact status+body contract per request;
 * unknown-path 404 probe on every side before measuring.
 *
 * Usage (Oracle baseline host, Bun 1.4.0):
 *   ANCHOR_ROOT=<checkout> MAIN_ROOT=<checkout> \
 *   ANCHOR_COMMIT=<sha> MAIN_COMMIT=<sha> \
 *     bun run scripts/bench-ab-static.ts > ab-result.json
 */
import { loadavg } from "node:os";
import { resolve } from "node:path";

const ANCHOR = process.env.ANCHOR_ROOT!;
const MAIN = process.env.MAIN_ROOT!;
const ANCHOR_LABEL = `anchor-${(process.env.ANCHOR_COMMIT ?? "44de4d1b").slice(0, 8)}`;
const MAIN_LABEL = `main-${(process.env.MAIN_COMMIT ?? "82bb16b8").slice(0, 8)}`;
const ROUNDS = 11;
const DURATION_MS = 2_000;
const CONCURRENCY = 8;
const JSON_HEADERS = { "content-type": "application/json" } as const;
const okJson = (kind: string) =>
  new Response(JSON.stringify({ ok: true, kind }), { headers: JSON_HEADERS });

type BenchServer = { url: string; stop: () => void };

function lugasApp(root: string): BenchServer {
  const { defineApp } = require(resolve(root, "src/core/app")) as typeof import("../src/core/app");
  const { route } = require(resolve(root, "src/core/route")) as typeof import("../src/core/route");
  const app = defineApp({
    routes: {
      "/static": { GET: new Response("static") },
      "/json": { GET: route({ handler: () => okJson("json") }) },
      "/async": { GET: route({ handler: async () => okJson("async") }) },
      "/params/:id": {
        GET: route({
          handler: ({ params }: { params: Record<string, string> }) =>
            new Response(JSON.stringify({ id: params.id }), { headers: JSON_HEADERS }),
        }),
      },
    },
  });
  const server = app.serve({ port: 0, development: false });
  return { url: server.url.origin, stop: () => server.stop(true) };
}

function rawApp(): BenchServer {
  const server = Bun.serve({
    port: 0,
    development: false,
    routes: {
      "/static": { GET: new Response("static") },
      "/json": { GET: () => okJson("json") },
      "/async": { GET: async () => okJson("async") },
      "/params/:id": {
        GET: (req: { params: Record<string, string> }) =>
          new Response(JSON.stringify({ id: req.params.id }), { headers: JSON_HEADERS }),
      },
    },
    fetch: () => new Response("not found", { status: 404 }),
  });
  return { url: server.url.origin, stop: () => server.stop(true) };
}

async function assertStatic(res: Response) {
  const text = await res.text();
  if (res.status !== 200 || text !== "static") {
    throw new Error(`contract violated: ${res.status} ${JSON.stringify(text)}`);
  }
}

async function measure(create: () => BenchServer) {
  const { url, stop } = create();
  try {
    await assertStatic(await fetch(new URL("/static", url)));
    const deadline = Date.now() + DURATION_MS;
    const latencies: number[] = [];
    let total = 0;
    let firstError: Error | undefined;
    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (Date.now() < deadline) {
        const start = performance.now();
        try {
          await assertStatic(await fetch(new URL("/static", url)));
        } catch (e) {
          firstError ??= e as Error;
          break;
        }
        latencies.push(Math.round((performance.now() - start) * 1000));
        total++;
      }
    });
    await Promise.all(workers);
    if (firstError) throw firstError;
    latencies.sort((a, b) => a - b);
    const pct = (p: number) =>
      latencies[Math.min(Math.ceil((p / 100) * latencies.length) - 1, latencies.length - 1)] ?? 0;
    return {
      rps: Math.round(total / (DURATION_MS / 1000)),
      total,
      p50us: pct(50),
      p95us: pct(95),
      p99us: pct(99),
    };
  } finally {
    stop();
  }
}

const sides = [
  { label: ANCHOR_LABEL, create: () => lugasApp(ANCHOR) },
  { label: MAIN_LABEL, create: () => lugasApp(MAIN) },
  { label: "raw-bun", create: rawApp },
] as const;

// Routing probe both Lugas sides + raw.
for (const s of sides) {
  const { url, stop } = s.create();
  try {
    const res = await fetch(new URL("/__no_such_route__", url));
    await res.text();
    if (res.status !== 404) throw new Error(`${s.label} unknown path ${res.status} != 404`);
  } finally {
    stop();
  }
}

const loadBefore = loadavg();
const samples: Record<string, Awaited<ReturnType<typeof measure>>[]> = {
  [ANCHOR_LABEL]: [],
  [MAIN_LABEL]: [],
  "raw-bun": [],
};
const orderLog: string[][] = [];
for (let round = 0; round < ROUNDS; round++) {
  const order = round % 2 === 0 ? [...sides] : [...sides].reverse();
  orderLog.push(order.map((s) => s.label));
  for (const s of order) {
    const sample = await measure(s.create);
    samples[s.label]!.push(sample);
    console.error(`round ${round + 1} ${s.label}: ${sample.rps} rps`);
  }
}
const loadAfter = loadavg();
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
const summary = Object.fromEntries(
  Object.entries(samples).map(([label, ss]) => [
    label,
    {
      medianRps: median(ss.map((s) => s.rps)),
      minRps: Math.min(...ss.map((s) => s.rps)),
      maxRps: Math.max(...ss.map((s) => s.rps)),
      medianP99us: median(ss.map((s) => s.p99us)),
      samples: ss,
    },
  ]),
);
const paired = samples[ANCHOR_LABEL]!.map((a, i) => ({
  round: i + 1,
  anchorRps: a.rps,
  mainRps: samples[MAIN_LABEL]![i]!.rps,
  rawRps: samples["raw-bun"]![i]!.rps,
  mainVsAnchorPct: +(((samples[MAIN_LABEL]![i]!.rps - a.rps) / a.rps) * 100).toFixed(2),
}));
console.log(
  JSON.stringify(
    {
      scenario: "plain-static A/B anchor vs main",
      anchorCommit: process.env.ANCHOR_COMMIT ?? "44de4d1b006767c15ae9cb3614ca5e5849024f0c",
      mainCommit: process.env.MAIN_COMMIT ?? "82bb16b884ae286b2c0781ddaa67ecf49d214499",
      bunVersion: Bun.version,
      platform: process.platform,
      arch: process.arch,
      timestamp: new Date().toISOString(),
      config: { rounds: ROUNDS, durationMs: DURATION_MS, concurrency: CONCURRENCY },
      loadBefore,
      loadAfter,
      orderLog,
      summary,
      paired,
      medianMainVsAnchorPct: median(paired.map((p) => p.mainVsAnchorPct)),
    },
    null,
    2,
  ),
);
