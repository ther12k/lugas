import { describe, expect, test } from "bun:test";
import { evaluateThresholds, parseArgs, percentile } from "../../scripts/soak-baseline";

describe("soak options", () => {
  test("uses bounded defaults; valid flags override valid environment", () => {
    expect(parseArgs([])).toEqual({
      durationSeconds: 60, concurrency: 8, maxErrorRate: 0, p99BudgetMs: null,
    });
    expect(parseArgs(["--duration-seconds", "3600", "--max-error-rate", "0"], {
      SOAK_DURATION_SECONDS: "10",
      SOAK_CONCURRENCY: "64",
      SOAK_P99_BUDGET_MS: "2.25",
      SOAK_MAX_ERROR_RATE: "0.01",
    })).toEqual({ durationSeconds: 3600, concurrency: 64, maxErrorRate: 0, p99BudgetMs: 2.25 });
  });

  test("rejects malformed, unknown, missing, ambiguous and out-of-range options", () => {
    for (const [args, message] of [
      [["--duration-seconds", "3601"], "--duration-seconds requires"],
      [["--duration-seconds", "0"], "--duration-seconds requires"],
      [["--duration-seconds", "1.5"], "--duration-seconds requires"],
      [["--concurrency", "65"], "--concurrency requires"],
      [["--concurrency", "-1"], "--concurrency requires"],
      [["--concurrency", " 8"], "--concurrency requires"],
      [["--concurrency"], "--concurrency requires"],
      [["--p99-budget-ms", "0"], "--p99-budget-ms requires"],
      [["--p99-budget-ms", "Infinity"], "--p99-budget-ms requires"],
      [["--p99-budget-ms", "60001"], "--p99-budget-ms requires"],
      [["--max-error-rate", "1.01"], "--max-error-rate requires"],
      [["--max-error-rate", "1e-2"], "--max-error-rate requires"],
      [["--max-error-rate", "NaN"], "--max-error-rate requires"],
      [["--concurrency", "8", "--concurrency", "8"], "Duplicate flag"],
      [["--duraton", "1"], "Unknown flag"],
    ] as const) {
      expect(() => parseArgs(args)).toThrow(message);
    }
    expect(() => parseArgs([], { SOAK_CONCURRENCY: "" })).toThrow("SOAK_CONCURRENCY requires");
    expect(() => parseArgs(["--duration-seconds", "1"], { SOAK_DURATION_SECONDS: "0x10" }))
      .toThrow("SOAK_DURATION_SECONDS requires");
  });
});

test("latency percentiles use nearest rank, conservative bucket bounds and exact overflow max", () => {
  const buckets = Float64Array.of(49, 1, 44, 5, 1);
  expect(percentile(buckets, 3.5, 0.50)).toBe(0.5);
  expect(percentile(buckets, 3.5, 0.95)).toBe(1);
  expect(percentile(buckets, 3.5, 0.99)).toBe(1);
  expect(percentile(buckets, 3.5, 1)).toBe(3.5);
  expect(percentile(Float64Array.of(1, 0), 0.11, 0.99)).toBe(0.11);
  expect(percentile(new Float64Array(5), 0, 0.99)).toBeNull();
  expect(() => percentile(buckets, 3.5, 0)).toThrow("Percentile fraction");
});

test("thresholds accept equality and reject excess, missing samples and unclean drain", () => {
  const outcome = {
    connectionsClosed: true, trackedWorkCompleted: true, disposalCompleted: true,
    cooperated: true, deadlineExpired: false, disposalFailures: [],
  };
  const config = { durationSeconds: 60, maxErrorRate: 0.01, p99BudgetMs: 10 };
  const observed = {
    durationMs: 60_005, errorRate: 0.01, p99Ms: 10,
    shutdown: { outcome, durationMs: 10_000 },
  };
  expect(evaluateThresholds(config, observed)).toEqual([]);
  expect(evaluateThresholds({ ...config, p99BudgetMs: null }, { ...observed, p99Ms: 11 })).toEqual([]);
  expect(evaluateThresholds(config, { ...observed, errorRate: 0.011, p99Ms: 10.01 }))
    .toEqual(["error-rate", "p99-budget"]);
  expect(evaluateThresholds(config, { ...observed, errorRate: null, p99Ms: null }))
    .toEqual(["no-request-samples"]);
  for (const failed of [null, { ...outcome, deadlineExpired: true }, { ...outcome, disposalCompleted: false }]) {
    expect(evaluateThresholds(config, { ...observed, shutdown: { ...observed.shutdown, outcome: failed } }))
      .toEqual(["shutdown-drain"]);
  }
  expect(evaluateThresholds(config, { ...observed, shutdown: { outcome, durationMs: 10_001 } }))
    .toEqual(["shutdown-drain"]);
  // Overrun policy shared with the qualification verifier: ending at
  // tier + 2 s request timeout passes; past it (incl. scheduling-delayed
  // settlement) the harness itself reports the overrun.
  expect(evaluateThresholds(config, { ...observed, durationMs: 62_000 })).toEqual([]);
  expect(evaluateThresholds(config, { ...observed, durationMs: 62_001 }))
    .toEqual(["actual-duration-overrun"]);
});

const cli = [process.execPath, "run", `${import.meta.dir}/../../scripts/soak-baseline.ts`];

test("invalid CLI options exit before evidence is emitted", () => {
  const result = Bun.spawnSync([...cli, "--duration-seconds", "0"], { env: {} });
  expect(result.exitCode).toBe(1);
  expect(result.stdout.toString()).toBe("");
  expect(result.stderr.toString()).toContain("--duration-seconds requires an integer in [1, 3600]");
});

test("one-second loopback soak emits a single evidence record with no errors and clean drain", async () => {
  const proc = Bun.spawn([...cli, "--duration-seconds", "1", "--concurrency", "2"], {
    env: { HTTP_PROXY: "http://127.0.0.1:1", http_proxy: "http://127.0.0.1:1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text(),
  ]);
  const evidence = JSON.parse(stdout);
  expect(stderr).toContain("Soak PASS:");
  expect(code).toBe(0);
  expect(evidence).toMatchObject({
    schemaVersion: 1,
    kind: "lugas-soak-baseline",
    runtime: { bunVersion: Bun.version },
    config: { durationSeconds: 1, concurrency: 2, maxErrorRate: 0, p99BudgetMs: null },
    requests: { errors: 0, errorRate: 0, networkErrors: 0, unexpectedStatuses: 0 },
    latency: { method: "nearest-rank-histogram-upper-bound" },
    shutdown: {
      deadlineMs: 10_000,
      outcome: {
        connectionsClosed: true, trackedWorkCompleted: true, disposalCompleted: true,
        cooperated: true, deadlineExpired: false, disposalFailures: [],
      },
    },
    thresholds: { passed: true, failures: [] },
  });
  const { attemptsByPath, attempted, statuses } = evidence.requests;
  expect(Object.keys(attemptsByPath).sort()).toEqual(["/echo", "/health", "/json", "/missing", "/ready"]);
  for (const path of Object.keys(attemptsByPath)) expect(attemptsByPath[path]).toBeGreaterThan(0);
  expect(statuses[404]).toBe(attemptsByPath["/missing"]);
  expect(statuses[200]).toBe(attempted - statuses[404]);
  expect(evidence.latency.samples).toBe(attempted);
  expect(evidence.latency.p50Ms).toBeGreaterThan(0);
  expect(evidence.latency.p95Ms).toBeGreaterThanOrEqual(evidence.latency.p50Ms);
  expect(evidence.latency.p99Ms).toBeGreaterThanOrEqual(evidence.latency.p95Ms);
  expect(evidence.latency.maxMs).toBeGreaterThanOrEqual(evidence.latency.p99Ms);
  expect(evidence.durationMs).toBeGreaterThanOrEqual(1000);
  expect(evidence.uptimeSeconds).toBeGreaterThanOrEqual(1);
  expect(evidence.throughputRps).toBeGreaterThan(0);
  expect(evidence.rss.startBytes).toBeGreaterThan(0);
  expect(evidence.rss.endBytes).toBeGreaterThan(0);
  expect(evidence.rss.peakBytes).toBeGreaterThanOrEqual(Math.max(evidence.rss.startBytes, evidence.rss.endBytes));
  expect(evidence.shutdown.durationMs).toBeLessThanOrEqual(evidence.shutdown.deadlineMs);
});
