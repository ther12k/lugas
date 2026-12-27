/**
 * Repeatability session validator/aggregation tests (#519).
 *
 * A session counts toward ">=3 sessions across days, 0 blocking / 0 alert"
 * only on the baseline-v4 host (Oracle arm64 Neoverse-N1, 2 vCPU, Bun
 * 1.4.0) with canonical config. Host-mismatch sessions (e.g. this x64
 * Bun 1.4.4 VM) must never count, however fast they are.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  aggregateSessions,
  BASELINE_V4,
  evaluateVerdict,
  SESSION_SCENARIOS,
  summarize,
  validateSession,
  type Framework,
  type ScenarioSamples,
  type Session,
  type SessionEnv,
} from "../../scripts/bench-repeatability";

const BASELINE_HOST: SessionEnv = {
  bunVersion: "1.4.0",
  commit: "b7934e81234b2bb4f51cabe3bd0cdf7e1881840c",
  cpuModel: "Neoverse-N1",
  platform: "linux",
  arch: "arm64",
  vcpus: 2,
  loadAverageBefore: [0.3, 0.4, 0.5],
  loadAverageAfter: [1.2, 0.8, 0.6],
  rssBytesBefore: 50_000_000,
  rssBytesAfter: 80_000_000,
  timestamp: "2026-12-27T00:00:00.000Z",
};

/** Lugas medians comfortably above every baseline-v4 target. */
const FAST_RPS: Record<string, number> = {
  "plain-static": 30_000,
  "plain-json": 20_000,
  "plain-async": 19_000,
  "plain-params": 18_000,
  "validated-post": 11_000,
};

function makeSession(date: string, index: number, env: SessionEnv, rps: Record<string, number> = FAST_RPS): Session {
  const config = { runs: 5, durationMs: 2_000, concurrency: 8 };
  const results: ScenarioSamples[] = SESSION_SCENARIOS.flatMap((s) =>
    (["raw-bun", "lugas"] as Framework[]).map((framework) => ({
      scenario: s.scenario,
      framework,
      samples: Array.from({ length: config.runs }, (_, i) => ({
        run: i + 1,
        rps: (rps[s.scenario] ?? 10_000) + (framework === "raw-bun" ? 1_000 : 0),
        p50us: 200,
        p95us: 600,
        p99us: 900,
        total: 40_000,
        errors: 0,
        rssBytes: 80_000_000,
        cpuUserMicros: 1_000_000,
        cpuSystemMicros: 500_000,
      })),
    })),
  );
  const summary = summarize(results);
  return {
    schemaVersion: 1,
    kind: "lugas-repeatability-session",
    sessionId: `session-${date.replaceAll("-", "")}-${index}`,
    date,
    protocol: "test fixture",
    config,
    env: { ...env, timestamp: `${date}T00:00:00.000Z` },
    runOrder: SESSION_SCENARIOS.flatMap((s) =>
      Array.from({ length: config.runs }, (_, i) => ({
        scenario: s.scenario,
        run: i + 1,
        order: ["raw-bun", "lugas"] as Framework[],
      })),
    ),
    results,
    summary,
    verdict: evaluateVerdict(env, config, summary),
  };
}

const clone = (s: Session): Session => JSON.parse(JSON.stringify(s)) as Session;

describe("bench-repeatability baseline binding (#519)", () => {
  test("BASELINE_V4 mirrors benchmarks/baselines/m5-accepted.json", () => {
    const file = JSON.parse(
      readFileSync(resolve(import.meta.dir, "../../benchmarks/baselines/m5-accepted.json"), "utf8"),
    ) as { version: number; environment: Record<string, unknown>; thresholds: unknown };
    expect(BASELINE_V4.version).toBe(file.version);
    expect(BASELINE_V4.thresholds).toEqual(file.thresholds as typeof BASELINE_V4.thresholds);
    expect(BASELINE_V4.environment).toEqual({
      bunVersion: file.environment.bunVersion as string,
      platform: file.environment.platform as string,
      arch: file.environment.arch as string,
      cpuModel: file.environment.cpuModel as string,
      vcpus: file.environment.vcpus as number,
    });
  });

  test("scenarios are plain 4 + validated-post with exact-body contracts", () => {
    expect(SESSION_SCENARIOS.map((s) => s.scenario)).toEqual([
      "plain-static",
      "plain-json",
      "plain-async",
      "plain-params",
      "validated-post",
    ]);
    for (const s of SESSION_SCENARIOS) expect(s.expected.bodyEquals).toBeTruthy();
  });
});

describe("validateSession schema (#519)", () => {
  test("well-formed baseline-host session validates and counts", () => {
    const session = makeSession("2026-12-27", 1, BASELINE_HOST);
    expect(validateSession(session)).toEqual({ ok: true, errors: [] });
    expect(session.verdict.hostMatch).toBe(true);
    expect(session.verdict.blocking).toBe(0);
    expect(session.verdict.alerts).toBe(0);
    expect(session.verdict.countsTowardRepeatability).toBe(true);
  });

  test("tampered summary or verdict fails recomputation", () => {
    const tamperedSummary = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    tamperedSummary.summary[0]!.lugas.medianRps += 1;
    expect(validateSession(tamperedSummary).ok).toBe(false);

    const tamperedVerdict = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    tamperedVerdict.verdict.countsTowardRepeatability = false;
    expect(validateSession(tamperedVerdict).errors.join(" ")).toContain("verdict does not recompute");
  });

  test("missing scenario, short samples, and percentile disorder fail", () => {
    const missing = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    missing.results = missing.results.filter((r) => r.scenario !== "plain-async");
    expect(validateSession(missing).ok).toBe(false);

    const short = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    short.results[0]!.samples.pop();
    expect(validateSession(short).errors.join(" ")).toContain("samples 4 != config.runs 5");

    const disordered = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    disordered.results[0]!.samples[0]!.p99us = 100;
    expect(validateSession(disordered).errors.join(" ")).toContain("percentiles out of order");
  });

  test("sessionId/date mismatch and non-objects fail", () => {
    const mismatched = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    mismatched.date = "2026-12-28";
    expect(validateSession(mismatched).ok).toBe(false);
    expect(validateSession(null).ok).toBe(false);
    expect(validateSession("session").ok).toBe(false);
  });
});

describe("host mismatch never counts (#519)", () => {
  test("x64 Bun 1.4.4 session is valid data but not qualification", () => {
    const session = makeSession("2026-12-27", 1, {
      ...BASELINE_HOST,
      bunVersion: "1.4.4",
      cpuModel: "AMD EPYC 7763 64-Core Processor",
      arch: "x64",
      vcpus: 4,
    });
    expect(validateSession(session).ok).toBe(true);
    expect(session.verdict.hostMatch).toBe(false);
    expect(session.verdict.countsTowardRepeatability).toBe(false);
    expect(session.verdict.label).toContain("host-mismatch");
    expect(session.verdict.hostMismatchReasons.length).toBe(4);
    const agg = aggregateSessions([session]);
    expect(agg.countingDays).toEqual([]);
    expect(agg.repeatabilityMet).toBe(false);
    expect(agg.excluded[0]!.reasons.join(" ")).toContain("host-mismatch");
  });

  test("blank cpuModel fails closed even on arm64/Bun 1.4.0", () => {
    const session = makeSession("2026-12-27", 1, { ...BASELINE_HOST, cpuModel: "" });
    expect(session.verdict.hostMatch).toBe(false);
    expect(session.verdict.countsTowardRepeatability).toBe(false);
  });

  test("non-canonical config on baseline host does not count", () => {
    const session = makeSession("2026-12-27", 1, BASELINE_HOST);
    session.config = { runs: 5, durationMs: 200, concurrency: 8 };
    session.verdict = evaluateVerdict(session.env, session.config, session.summary);
    expect(validateSession(session).ok).toBe(true);
    expect(session.verdict.canonicalConfig).toBe(false);
    expect(session.verdict.countsTowardRepeatability).toBe(false);
  });

  test("alert and blocking tiers on baseline host do not count", () => {
    const alerting = makeSession("2026-12-27", 1, BASELINE_HOST, { ...FAST_RPS, "plain-static": 20_000 });
    expect(alerting.verdict.alerts).toBe(1);
    expect(alerting.verdict.countsTowardRepeatability).toBe(false);

    const blocking = makeSession("2026-12-27", 1, BASELINE_HOST, { ...FAST_RPS, "validated-post": 4_000 });
    expect(blocking.verdict.blocking).toBe(1);
    expect(blocking.verdict.countsTowardRepeatability).toBe(false);
  });
});

describe("aggregateSessions cross-day rule (#519)", () => {
  test("three counting sessions on distinct days meet repeatability", () => {
    const agg = aggregateSessions([
      makeSession("2026-12-27", 1, BASELINE_HOST),
      makeSession("2026-12-28", 1, BASELINE_HOST),
      makeSession("2026-12-29", 1, BASELINE_HOST),
    ]);
    expect(agg.repeatabilityMet).toBe(true);
    expect(agg.countingDays).toEqual(["2026-12-27", "2026-12-28", "2026-12-29"]);
    expect(agg.excluded).toEqual([]);
  });

  test("same-day sessions count once; two days is not enough", () => {
    const agg = aggregateSessions([
      makeSession("2026-12-27", 1, BASELINE_HOST),
      makeSession("2026-12-27", 2, BASELINE_HOST),
      makeSession("2026-12-28", 1, BASELINE_HOST),
    ]);
    expect(agg.repeatabilityMet).toBe(false);
    expect(agg.countingDays).toEqual(["2026-12-27", "2026-12-28"]);
    expect(agg.excluded[0]!.reasons.join(" ")).toContain("duplicate day");
  });

  test("invalid and host-mismatch sessions are excluded with reasons", () => {
    const agg = aggregateSessions([
      makeSession("2026-12-27", 1, BASELINE_HOST),
      makeSession("2026-12-28", 1, { ...BASELINE_HOST, arch: "x64" }),
      { sessionId: "session-20261229-1" },
      makeSession("2026-12-30", 1, BASELINE_HOST),
    ]);
    expect(agg.repeatabilityMet).toBe(false);
    expect(agg.countingDays).toEqual(["2026-12-27", "2026-12-30"]);
    expect(agg.excluded.map((e) => e.sessionId)).toEqual(["session-20261228-1", "session-20261229-1"]);
  });
});
