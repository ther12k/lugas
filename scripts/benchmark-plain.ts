/**
 * Plain-route overhead measurement (M5-002).
 *
 * Compares raw Bun vs Lugas for static, sync JSON, async JSON, and params
 * routes. Reports median/p95/p99 across 5 runs.
 *
 * Equivalence protocol (#519): the raw control is a Bun.serve routes table
 * with the same paths, handler bodies, headers, and status as the Lugas app,
 * so native routing cost is present on BOTH sides. (The pre-#519 raw side
 * was a catch-all fetch handler answering any path with no routing, and the
 * async/params Lugas handlers were defined but never measured; overhead
 * numbers from that protocol are non-equivalent and superseded.) Every
 * scenario asserts the exact response body, and a routing probe (unknown
 * path must 404 on both sides) runs before any measurement.
 *
 * Usage: bun run scripts/benchmark-plain.ts
 */
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const RESULTS_DIR = resolve(ROOT, "benchmarks", "results", "m5-plain");
const RUNS = 5;
const DURATION_MS = Number(process.env.BENCH_DURATION_MS ?? 2_000);
const CONCURRENCY = 8;

type Sample = { rps: number; p50us: number; p95us: number; p99us: number; total: number };
type ScenarioResult = { scenario: string; framework: string; samples: Sample[] };

/** One benchmark contract: expected status + exact body (or legacy marker). */
export type Expectation = { status: number; bodyEquals?: string; bodyIncludes?: string };

/**
 * Asserts one exchange against the scenario contract (M6R2 #281). A fast 404
 * or 500 must never register as throughput; the first violation aborts
 * evidence generation entirely.
 */
export async function assertContract(res: Response, expected: Expectation): Promise<void> {
  if (res.status !== expected.status) {
    throw new Error(`benchmark contract violated: status ${res.status} != ${expected.status}`);
  }
  if (expected.bodyEquals !== undefined || expected.bodyIncludes !== undefined) {
    const text = await res.text();
    if (expected.bodyEquals !== undefined && text !== expected.bodyEquals) {
      throw new Error(`benchmark contract violated: body '${text}' != '${expected.bodyEquals}'`);
    }
    if (expected.bodyIncludes !== undefined && !text.includes(expected.bodyIncludes)) {
      throw new Error(`benchmark contract violated: body missing '${expected.bodyIncludes}'`);
    }
  }
}

async function measure(
  label: string,
  createServer: () => { url: string; stop: () => void },
  path: string,
  expected: Expectation,
): Promise<Sample> {
  const { url, stop } = createServer();
  try {
    // Warmup — contract-asserted like every measured request.
    await assertContract(await fetch(new URL(path, url)), expected);
    const deadline = Date.now() + DURATION_MS;
    const latencies: number[] = [];
    let total = 0;
    let firstError: Error | undefined;

    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (Date.now() < deadline) {
        const start = performance.now();
        try {
          const res = await fetch(new URL(path, url));
          await assertContract(res, expected);
        } catch (error) {
          firstError ??= error as Error;
          break; // stop generating evidence on first violation
        }
        latencies.push(Math.round((performance.now() - start) * 1000));
        total++;
      }
    });
    await Promise.all(workers);
    if (firstError !== undefined) {
      throw new Error(`${label}: ${firstError.message}`);
    }

    latencies.sort((a, b) => a - b);
    const pct = (p: number) => latencies[Math.min(Math.ceil((p / 100) * latencies.length) - 1, latencies.length - 1)] ?? 0;
    return {
      rps: Math.round(total / (DURATION_MS / 1000)),
      p50us: pct(50),
      p95us: pct(95),
      p99us: pct(99),
      total,
    };
  } finally {
    stop();
  }
}

const JSON_HEADERS = { "content-type": "application/json" } as const;
const okJson = (kind: "json" | "async") =>
  new Response(JSON.stringify({ ok: true, kind }), { headers: JSON_HEADERS });

type BenchServer = { url: string; stop: () => void };

/**
 * Raw Bun control (#519): same routes table shape Lugas compiles to — Bun's
 * native router matches static/param paths on this side too. The fetch
 * fallback only answers unmatched paths (404), exactly like Lugas.
 */
export function rawBunApp(): BenchServer {
  const server = Bun.serve({
    port: 0,
    development: false,
    routes: {
      "/static": { GET: new Response("static") },
      "/json": { GET: () => okJson("json") },
      "/async": { GET: async () => okJson("async") },
      "/params/:id": {
        GET: (req) => new Response(JSON.stringify({ id: req.params.id }), { headers: JSON_HEADERS }),
      },
    },
    fetch: () => new Response("not found", { status: 404 }),
  });
  return { url: server.url.origin, stop: () => server.stop(true) };
}

export function lugasApp(): BenchServer {
  // Dynamic import to avoid circular issues
  const { defineApp } = require(resolve(ROOT, "src/core/app")) as typeof import("../src/core/app");
  const { route } = require(resolve(ROOT, "src/core/route")) as typeof import("../src/core/route");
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

/** Every scenario measured on both sides, with its exact-body contract. */
export const PLAIN_SCENARIOS = [
  { scenario: "plain-static", path: "/static", expected: { status: 200, bodyEquals: "static" } },
  { scenario: "plain-json", path: "/json", expected: { status: 200, bodyEquals: '{"ok":true,"kind":"json"}' } },
  { scenario: "plain-async", path: "/async", expected: { status: 200, bodyEquals: '{"ok":true,"kind":"async"}' } },
  { scenario: "plain-params", path: "/params/42", expected: { status: 200, bodyEquals: '{"id":"42"}' } },
] as const satisfies readonly { scenario: string; path: string; expected: Expectation }[];

/**
 * Routing-equivalence probe (#519): an unknown path must 404 on both sides.
 * The old catch-all raw control answered 200 here, which is how the
 * non-equivalence stayed invisible.
 */
export async function assertRoutingEquivalence(): Promise<void> {
  for (const [label, create] of [["raw-bun", rawBunApp], ["lugas", lugasApp]] as const) {
    const { url, stop } = create();
    try {
      const res = await fetch(new URL("/__no_such_route__", url));
      await res.text();
      if (res.status !== 404) {
        throw new Error(`benchmark routing equivalence violated: ${label} unknown path status ${res.status} != 404`);
      }
      const wrongMethod = await fetch(new URL("/static", url), { method: "POST" });
      await wrongMethod.text();
      if (wrongMethod.status !== 404) {
        throw new Error(
          `benchmark routing equivalence violated: ${label} POST /static status ${wrongMethod.status} != 404`,
        );
      }
    } finally {
      stop();
    }
  }
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}
function pct(v: number[], p: number): number {
  if (v.length === 0) return 0;
  const sorted = [...v].sort((a, b) => a - b);
  return sorted[Math.min(Math.ceil((p / 100) * sorted.length) - 1, sorted.length - 1)] ?? 0;
}

async function main() {
  mkdirSync(RESULTS_DIR, { recursive: true });
  // M6R6.1 #311: the archive records the machine it measured on (platform,
  // arch, CPU, load before/after) so the release gate can enforce the
  // platform/arch binding its contract claims and auditors can see host
  // conditions instead of trusting a narrative "quiet host" statement.
  const loadAverageBefore = loadavg();
  const env = {
    bunVersion: Bun.version,
    cpuModel: (() => { try { return execSync("lscpu | grep 'Model name' | head -1", { encoding: "utf8" }).split(":").pop()?.trim() ?? ""; } catch { return ""; } })(),
    commit: execSync("git rev-parse HEAD", { encoding: "utf8" }).trim(),
    platform: process.platform,
    arch: process.arch,
    loadAverageBefore: [...loadAverageBefore],
    loadAverageAfter: [] as number[],
    timestamp: new Date().toISOString(),
    protocol: "equivalent-routes-v2 (#519): raw Bun.serve routes table, exact-body contracts, static/json/async/params both sides",
  };

  console.log(`Plain-route overhead benchmark (${RUNS} runs × ${DURATION_MS}ms)\n`);

  const results: ScenarioResult[] = [];

  await assertRoutingEquivalence();

  for (const { scenario, path, expected } of PLAIN_SCENARIOS) {
    for (const [framework, create] of [["raw-bun", rawBunApp], ["lugas", lugasApp]] as const) {
      const samples: Sample[] = [];
      for (let i = 0; i < RUNS; i++) {
        const sample = await measure(`${framework}-${scenario}`, create, path, expected);
        samples.push(sample);
        console.log(`${framework} ${path} run=${i + 1}: ${sample.rps} rps`);
      }
      results.push({ scenario, framework, samples });
    }
  }

  // Summary table
  console.log("\n## Summary (median of " + RUNS + " runs)\n");
  console.log("| scenario | framework | median rps | median p50 µs | median p99 µs |");
  console.log("|---|---|---|---|---|");

  const summary: {
    scenario: string;
    rawMedianRps: number;
    lugasMedianRps: number;
    overheadPct: number | null;
    rawMedianP50us: number;
    lugasMedianP50us: number;
    rawMedianP99us: number;
    lugasMedianP99us: number;
  }[] = [];
  for (const { scenario: scenarioId } of PLAIN_SCENARIOS) {
    const raw = results.find((r) => r.scenario === scenarioId && r.framework === "raw-bun");
    const lg = results.find((r) => r.scenario === scenarioId && r.framework === "lugas");
    if (!raw || !lg) continue;
    const rawRps = median(raw.samples.map((x) => x.rps));
    const lgRps = median(lg.samples.map((x) => x.rps));
    const overheadPct = rawRps > 0 ? (((rawRps - lgRps) / rawRps) * 100).toFixed(1) : "?";
    console.log(
      `| ${scenarioId} | raw-bun | ${rawRps} | ${median(raw.samples.map((x) => x.p50us))} | ${median(raw.samples.map((x) => x.p99us))} |`,
    );
    console.log(
      `| ${scenarioId} | lugas | ${lgRps} | ${median(lg.samples.map((x) => x.p50us))} | ${median(lg.samples.map((x) => x.p99us))} | — overhead: ${overheadPct}% |`,
    );
    summary.push({
      scenario: scenarioId,
      rawMedianRps: rawRps,
      lugasMedianRps: lgRps,
      overheadPct: rawRps > 0 ? Number((((rawRps - lgRps) / rawRps) * 100).toFixed(1)) : null,
      rawMedianP50us: median(raw.samples.map((x) => x.p50us)),
      lugasMedianP50us: median(lg.samples.map((x) => x.p50us)),
      rawMedianP99us: median(raw.samples.map((x) => x.p99us)),
      lugasMedianP99us: median(lg.samples.map((x) => x.p99us)),
    });
  }

  // Archive — skipped under LUGAS_BENCH_NO_ARCHIVE (short smoke runs from the
  // benchmark-validity test suite); short-run data would otherwise poison the
  // perf gate with slow, non-representative samples (#M6-009 follow-up).
  if (process.env.LUGAS_BENCH_NO_ARCHIVE === "1") {
    console.log(`\n(archive skipped: LUGAS_BENCH_NO_ARCHIVE=1)`);
    return;
  }
  env.loadAverageAfter = [...loadavg()];
  writeFileSync(resolve(RESULTS_DIR, "results.json"), JSON.stringify({ env, results, summary }, null, 2));
  console.log(`\nRaw data archived to ${RESULTS_DIR}/results.json`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
