import { defineApp, json, route, type ShutdownOutcome } from "../src/index";
import { MAX_LOAD_OVERRUN_MS } from "./verify-soak-qualification";

const OPTIONS = {
  "--duration-seconds": { env: "SOAK_DURATION_SECONDS", min: 1, max: 3600, integer: true },
  "--concurrency": { env: "SOAK_CONCURRENCY", min: 1, max: 64, integer: true },
  "--p99-budget-ms": { env: "SOAK_P99_BUDGET_MS", min: 0.000001, max: 60_000, integer: false },
  "--max-error-rate": { env: "SOAK_MAX_ERROR_RATE", min: 0, max: 1, integer: false },
} as const;
type Flag = keyof typeof OPTIONS;
type SoakConfig = {
  durationSeconds: number;
  concurrency: number;
  p99BudgetMs: number | null;
  maxErrorRate: number;
};

function parseValue(flag: Flag, source: string, raw: string | undefined): number {
  const { min, max, integer } = OPTIONS[flag];
  const syntax = integer ? /^\d+$/ : /^\d+(?:\.\d{1,6})?$/;
  const value = Number(raw);
  if (raw === undefined || raw.trim() !== raw || !syntax.test(raw) || value < min || value > max) {
    const format = integer ? "an integer" : "a decimal (up to 6 fractional digits)";
    throw new Error(`${source} requires ${format} in [${min}, ${max}]`);
  }
  return value;
}

export function parseArgs(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): SoakConfig {
  const values: Partial<Record<Flag, number>> = {};
  const seen = new Set<Flag>();
  for (const flag of Object.keys(OPTIONS) as Flag[]) {
    const name = OPTIONS[flag].env;
    const raw = env[name];
    if (raw !== undefined) values[flag] = parseValue(flag, name, raw);
  }
  for (let i = 0; i < args.length; i += 2) {
    const arg = args[i]!;
    if (!Object.hasOwn(OPTIONS, arg)) throw new Error(`Unknown flag: ${arg}`);
    const flag = arg as Flag;
    if (seen.has(flag)) throw new Error(`Duplicate flag: ${flag}`);
    seen.add(flag);
    values[flag] = parseValue(flag, flag, args[i + 1]);
  }
  return {
    durationSeconds: values["--duration-seconds"] ?? 60,
    concurrency: values["--concurrency"] ?? 8,
    p99BudgetMs: values["--p99-budget-ms"] ?? null,
    maxErrorRate: values["--max-error-rate"] ?? 0,
  };
}

const LATENCY_BUCKET_WIDTH_MS = 0.25;
const LATENCY_OVERFLOW_MS = 1000;
const OVERFLOW_BUCKET = LATENCY_OVERFLOW_MS / LATENCY_BUCKET_WIDTH_MS;
const REQUEST_TIMEOUT_MS = 2000;
const RSS_INTERVAL_MS = 1000;
const DRAIN_DEADLINE_MS = 10_000;
const ECHO_BODY = "lugas-soak";

/** Nearest rank; return the bucket's upper bound, or the exact max for overflow. */
export function percentile(buckets: Float64Array, maxMs: number, fraction: number): number | null {
  if (!(fraction > 0 && fraction <= 1)) throw new Error("Percentile fraction must be in (0, 1]");
  const total = buckets.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;
  let rank = Math.ceil(total * fraction);
  for (const [index, count] of buckets.entries()) {
    rank -= count;
    if (rank <= 0) {
      return index === buckets.length - 1 ? maxMs : Math.min(maxMs, (index + 1) * LATENCY_BUCKET_WIDTH_MS);
    }
  }
  return null;
}

export function evaluateThresholds(
  config: Pick<SoakConfig, "durationSeconds" | "maxErrorRate" | "p99BudgetMs">,
  observed: {
    durationMs: number;
    errorRate: number | null;
    p99Ms: number | null;
    shutdown: { durationMs: number; outcome: ShutdownOutcome | null };
  },
): string[] {
  const failures: string[] = [];
  // Same explicit overrun policy the qualification verifier applies
  // (MAX_LOAD_OVERRUN_MS): the harness verdict must never report pass
  // for a window the verifier would reject as diluted, including a
  // scheduling-delayed settlement past the bound.
  if (observed.durationMs > config.durationSeconds * 1000 + MAX_LOAD_OVERRUN_MS) {
    failures.push("actual-duration-overrun");
  }
  if (observed.errorRate === null || observed.p99Ms === null) failures.push("no-request-samples");
  if (observed.errorRate !== null && observed.errorRate > config.maxErrorRate) failures.push("error-rate");
  if (config.p99BudgetMs !== null && observed.p99Ms !== null && observed.p99Ms > config.p99BudgetMs) {
    failures.push("p99-budget");
  }
  const { outcome, durationMs } = observed.shutdown;
  if (!outcome || !outcome.connectionsClosed || !outcome.trackedWorkCompleted || !outcome.disposalCompleted
    || !outcome.cooperated || outcome.deadlineExpired || outcome.disposalFailures.length !== 0
    || durationMs > DRAIN_DEADLINE_MS) {
    failures.push("shutdown-drain");
  }
  return failures;
}

const EXPECTED_STATUS = { "/health": 200, "/ready": 200, "/json": 200, "/missing": 404, "/echo": 200 };
const MIX = [
  "/health", "/json", "/ready", "/json", "/missing",
  "/json", "/health", "/echo", "/ready", "/json",
] as const satisfies readonly (keyof typeof EXPECTED_STATUS)[];

async function requestStatus(url: string, path: (typeof MIX)[number], observeStatus: (status: number) => void) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...(path === "/echo" ? { method: "POST", body: ECHO_BODY } : {}),
      redirect: "manual",
      signal: controller.signal,
    });
    observeStatus(response.status);
    await response.arrayBuffer();
    return response.status;
  } finally {
    clearTimeout(timeout);
  }
}

async function runSoak(config: SoakConfig) {
  const app = defineApp({
    health: true,
    secureHeaders: true,
    routes: {
      "/json": { GET: route({ handler: () => json(200, { ok: true }) }) },
      "/echo": { POST: route({ handler: async ({ request }) => json(200, { echo: await request.text() }) }) },
    },
  });
  const buckets = new Float64Array(OVERFLOW_BUCKET + 1);
  const attemptsByPath = { "/health": 0, "/ready": 0, "/json": 0, "/missing": 0, "/echo": 0 };
  const statuses: Record<number, number> = {};
  let attempted = 0;
  let networkErrors = 0;
  let unexpectedStatuses = 0;
  let maxMs = 0;

  const server = app.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: 1024,
    shutdown: { drainDeadlineMs: DRAIN_DEADLINE_MS },
  });
  const startedAt = new Date().toISOString();
  const startBytes = process.memoryUsage().rss;
  let peakBytes = startBytes;
  const rssTimer = setInterval(() => { peakBytes = Math.max(peakBytes, process.memoryUsage().rss); }, RSS_INTERVAL_MS);
  let durationMs: number;
  let shutdown: { durationMs: number; outcome: ShutdownOutcome | null };
  try {
    await server.lugasLifecycle.ready;
    const baseUrl = server.url.origin;
    const start = performance.now();
    const deadline = start + config.durationSeconds * 1000;
    async function worker() {
      while (performance.now() < deadline) {
        const path = MIX[attempted++ % MIX.length]!;
        attemptsByPath[path]++;
        const requestStart = performance.now();
        try {
          const status = await requestStatus(`${baseUrl}${path}`, path, (seen) => {
            statuses[seen] = (statuses[seen] ?? 0) + 1;
          });
          if (status !== EXPECTED_STATUS[path]) unexpectedStatuses++;
        } catch {
          networkErrors++;
        } finally {
          const ms = performance.now() - requestStart;
          const index = Math.min(OVERFLOW_BUCKET, Math.floor(ms / LATENCY_BUCKET_WIDTH_MS));
          buckets[index] = (buckets[index] ?? 0) + 1;
          maxMs = Math.max(maxMs, ms);
        }
      }
    }
    await Promise.all(Array.from({ length: config.concurrency }, worker));
    durationMs = performance.now() - start;
  } finally {
    const start = performance.now();
    let outcome: ShutdownOutcome | null = null;
    try {
      outcome = await server.lugasLifecycle.shutdown("soak complete");
    } catch {
      await server.stop(true);
    } finally {
      clearInterval(rssTimer);
    }
    shutdown = { durationMs: performance.now() - start, outcome };
  }
  const endBytes = process.memoryUsage().rss;
  peakBytes = Math.max(peakBytes, endBytes);
  const errors = networkErrors + unexpectedStatuses;
  const expected = attempted - errors;
  const errorRate = attempted === 0 ? null : errors / attempted;
  const p99Ms = percentile(buckets, maxMs, 0.99);
  const failures = evaluateThresholds(config, { durationMs, errorRate, p99Ms, shutdown });
  return {
    schemaVersion: 1,
    kind: "lugas-soak-baseline",
    startedAt,
    runtime: { bunVersion: Bun.version, platform: process.platform, arch: process.arch },
    config,
    durationMs,
    uptimeSeconds: process.uptime(),
    requests: { attempted, expected, errors, errorRate, networkErrors, unexpectedStatuses, statuses, attemptsByPath },
    throughputRps: durationMs > 0 ? expected * 1000 / durationMs : 0,
    latency: {
      method: "nearest-rank-histogram-upper-bound",
      samples: attempted,
      bucketWidthMs: LATENCY_BUCKET_WIDTH_MS,
      overflowAtMs: LATENCY_OVERFLOW_MS,
      overflowSamples: buckets[OVERFLOW_BUCKET],
      p50Ms: percentile(buckets, maxMs, 0.5),
      p95Ms: percentile(buckets, maxMs, 0.95),
      p99Ms,
      maxMs: attempted === 0 ? null : maxMs,
    },
    rss: { startBytes, endBytes, peakBytes, intervalMs: RSS_INTERVAL_MS },
    shutdown: { deadlineMs: DRAIN_DEADLINE_MS, ...shutdown },
    thresholds: { passed: failures.length === 0, failures },
  };
}

if (import.meta.main) {
  try {
    const config = parseArgs(process.argv.slice(2), process.env);
    // Bun fetch honors proxy environment variables even for loopback unless excluded.
    process.env.NO_PROXY = process.env.no_proxy = "127.0.0.1";
    const evidence = await runSoak(config);
    console.log(JSON.stringify(evidence));
    console.error(
      `Soak ${evidence.thresholds.passed ? "PASS" : "FAIL"}: ${evidence.requests.attempted} attempts, `
      + `${evidence.requests.errors} errors, ${evidence.throughputRps.toFixed(1)} rps, `
      + `p99 ${evidence.latency.p99Ms?.toFixed(3) ?? "n/a"} ms, drain ${evidence.shutdown.durationMs.toFixed(1)} ms`
      + (evidence.thresholds.passed ? "" : ` (${evidence.thresholds.failures.join(", ")})`),
    );
    if (!evidence.thresholds.passed) process.exitCode = 1;
  } catch (error) {
    console.error(`Soak failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
