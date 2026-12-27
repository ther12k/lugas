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
  CANONICAL_PROTOCOL,
  evaluateVerdict,
  expectedRunOrder,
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
  worktreeClean: true,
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
        total: ((rps[s.scenario] ?? 10_000) + (framework === "raw-bun" ? 1_000 : 0)) * 2,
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
    protocol: CANONICAL_PROTOCOL,
    config,
    env: { ...env, timestamp: `${date}T00:00:00.000Z` },
    runOrder: expectedRunOrder(config.runs),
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
    for (const entry of session.results) for (const sample of entry.samples) sample.total /= 10;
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

describe("Astra R1 validator integrity regressions (#529)", () => {
  test("copied session relabeled to other days does not aggregate (timestamp binding)", () => {
    const base = makeSession("2026-12-27", 1, BASELINE_HOST);
    const copies = ["2026-12-27", "2026-12-28", "2026-12-29"].map((date) => {
      const copy = clone(base);
      copy.date = date;
      copy.sessionId = `session-${date.replaceAll("-", "")}-1`;
      return copy; // env.timestamp stays 2026-12-27
    });
    expect(validateSession(copies[1]).errors.join(" ")).toContain("env.timestamp UTC day != date");
    const agg = aggregateSessions(copies);
    expect(agg.repeatabilityMet).toBe(false);
    expect(agg.countingDays).toEqual(["2026-12-27"]);
  });

  test("rps inconsistent with total/duration fails", () => {
    const session = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    for (const sample of session.results[0]!.samples) sample.rps = 99_999;
    session.summary = summarize(session.results);
    session.verdict = evaluateVerdict(session.env, session.config, session.summary);
    expect(validateSession(session).errors.join(" ")).toContain("rps 99999 != total/duration");
  });

  test("cpuModel substring does not match baseline", () => {
    const session = makeSession("2026-12-27", 1, { ...BASELINE_HOST, cpuModel: "Not-Neoverse-N1" });
    expect(session.verdict.hostMatch).toBe(false);
    expect(session.verdict.countsTowardRepeatability).toBe(false);
  });

  test("runOrder content must be the canonical alternating order", () => {
    const nulled = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    nulled.runOrder = Array(25).fill(null) as Session["runOrder"];
    expect(validateSession(nulled).errors.join(" ")).toContain("runOrder !=");
    const rawFirst = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    rawFirst.runOrder = rawFirst.runOrder.map((o) => ({ ...o, order: ["raw-bun", "lugas"] as Framework[] }));
    expect(validateSession(rawFirst).ok).toBe(false);
  });

  test("malformed summary/verdict excludes instead of throwing", () => {
    const noSummary = clone(makeSession("2026-12-27", 1, BASELINE_HOST)) as unknown as Record<string, unknown>;
    delete noSummary.summary;
    expect(() => validateSession(noSummary)).not.toThrow();
    expect(validateSession(noSummary).ok).toBe(false);
    const agg = aggregateSessions([noSummary, makeSession("2026-12-28", 1, BASELINE_HOST)]);
    expect(agg.countingDays).toEqual(["2026-12-28"]);
    expect(agg.excluded).toHaveLength(1);
  });

  test("even-count median averages the two middle values", () => {
    const results: ScenarioSamples[] = SESSION_SCENARIOS.flatMap((s) =>
      (["raw-bun", "lugas"] as Framework[]).map((framework) => ({
        scenario: s.scenario,
        framework,
        samples: [100, 300].map((rps, i) => ({
          run: i + 1, rps, p50us: 1, p95us: 2, p99us: 3, total: rps * 2,
          errors: 0, rssBytes: 1, cpuUserMicros: 0, cpuSystemMicros: 0,
        })),
      })),
    );
    expect(summarize(results)[0]!.lugas.medianRps).toBe(200);
  });
});

describe("Astra R2 validator regressions (#529)", () => {
  test("delimiter-crafted scenario name cannot hide missing pairs", () => {
    const session = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    session.results = session.results.filter((r) => !(r.scenario === "plain-json" && r.framework === "raw-bun"));
    const params = session.results.find((r) => r.scenario === "plain-params" && r.framework === "lugas")!;
    params.scenario = "plain-json/raw-bun,plain-params";
    session.summary = summarize(session.results);
    session.verdict = evaluateVerdict(session.env, session.config, session.summary);
    expect(session.results).toHaveLength(9);
    expect(validateSession(session).ok).toBe(false);
    expect(aggregateSessions([session]).countingDays).toEqual([]);
  });

  test("timestamp without explicit timezone fails regardless of validator TZ", () => {
    const session = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    session.env.timestamp = "2026-12-27T00:30:00";
    expect(validateSession(session).errors.join(" ")).toContain("explicit timezone");
    const offset = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    offset.env.timestamp = "2026-12-27T07:30:00+07:00"; // 00:30 UTC same day
    expect(validateSession(offset).ok).toBe(true);
  });

  test("object key order does not affect validity", () => {
    const session = clone(makeSession("2026-12-27", 1, BASELINE_HOST));
    session.runOrder = session.runOrder.map((o) => JSON.parse(`{"order":${JSON.stringify(o.order)},"run":${o.run},"scenario":"${o.scenario}"}`));
    expect(validateSession(session)).toEqual({ ok: true, errors: [] });
  });

  test("archived sesi-1 validates and stays host-mismatch non-counting", () => {
    const archive = JSON.parse(
      readFileSync(resolve(import.meta.dir, "../../benchmarks/results/repeatability/session-20261227-1.json"), "utf8"),
    ) as Session;
    expect(validateSession(archive)).toEqual({ ok: true, errors: [] });
    expect(archive.verdict.hostMatch).toBe(false);
    expect(archive.verdict.countsTowardRepeatability).toBe(false);
    expect(aggregateSessions([archive]).repeatabilityMet).toBe(false);
  });
});

describe("Dot P1 canonical protocol + build identity (#529)", () => {
  const OTHER_COMMIT = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  test("non-canonical protocol never validates or counts", () => {
    const sessions = ["2026-12-27", "2026-12-28", "2026-12-29"].map((d) => {
      const s = clone(makeSession(d, 1, BASELINE_HOST));
      s.protocol = "some-other-protocol";
      return s;
    });
    expect(validateSession(sessions[0]).errors.join(" ")).toContain("protocol != canonical");
    const agg = aggregateSessions(sessions);
    expect(agg.repeatabilityMet).toBe(false);
    expect(agg.countingDays).toEqual([]);
    expect(agg.commit).toBeNull();
  });
  test("different measured builds do not combine into qualification", () => {
    const agg = aggregateSessions([
      makeSession("2026-12-27", 1, BASELINE_HOST),
      makeSession("2026-12-28", 1, BASELINE_HOST),
      makeSession("2026-12-29", 1, { ...BASELINE_HOST, commit: OTHER_COMMIT }),
    ]);
    expect(agg.repeatabilityMet).toBe(false);
    expect(agg.countingDays).toEqual(["2026-12-27", "2026-12-28"]);
    expect(agg.commit).toBe(BASELINE_HOST.commit);
    expect(agg.excluded[0]!.reasons.join(" ")).toContain("different measured build");
  });
  test("three same-build days qualify regardless of other-build order", () => {
    const agg = aggregateSessions([
      makeSession("2026-12-27", 1, { ...BASELINE_HOST, commit: OTHER_COMMIT }),
      makeSession("2026-12-28", 1, BASELINE_HOST),
      makeSession("2026-12-29", 1, BASELINE_HOST),
      makeSession("2026-12-30", 1, BASELINE_HOST),
    ]);
    expect(agg.repeatabilityMet).toBe(true);
    expect(agg.commit).toBe(BASELINE_HOST.commit);
    expect(agg.countingDays).toHaveLength(3);
  });
  test("unknown/short commit and dirty/unproven worktree never count", () => {
    for (const commit of ["unknown", "b7934e81", ""]) {
      const s = makeSession("2026-12-27", 1, { ...BASELINE_HOST, commit });
      expect(validateSession(s).errors.join(" ")).toContain("40-hex");
      expect(aggregateSessions([s]).countingDays).toEqual([]);
    }
    for (const worktreeClean of [false, undefined]) {
      const env = { ...BASELINE_HOST };
      if (worktreeClean === undefined) delete env.worktreeClean;
      else env.worktreeClean = worktreeClean;
      const s = makeSession("2026-12-27", 1, env);
      expect(validateSession(s).ok).toBe(true);
      expect(s.verdict.countsTowardRepeatability).toBe(false);
      expect(s.verdict.label).toContain("worktree not proven clean");
      const agg = aggregateSessions([s]);
      expect(agg.countingDays).toEqual([]);
      expect(agg.excluded[0]!.reasons.join(" ")).toContain("worktree not proven clean");
    }
  });
});
