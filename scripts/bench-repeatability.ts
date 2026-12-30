/**
 * Repeatability session runner (#519, S5 + S10).
 *
 * One session = plain static/json/async/params (equivalent routes-table
 * protocol from scripts/benchmark-plain.ts, #525) + validated POST + CRUD
 * persistence + streaming SSE, raw Bun control vs Lugas interleaved with
 * alternating order, 5 runs x 2 s at concurrency 8. Every measured response
 * must match the exact status+body contract; the first violation aborts the
 * session and nothing is archived.
 *
 * CRUD persistence unit (S10): one unit = create -> read -> update ->
 * read-back -> delete -> read-404 against a fresh bun:sqlite in-memory
 * store, identical SQL and
 * routes on both sides (raw manual JSON/name check vs Lugas zod body schema,
 * same pattern as validated POST); rps counts completed units, not requests.
 * Streaming unit (S10): GET /stream must return the exact 10-frame SSE
 * bytes and content-type; Lugas uses the sse() helper, raw enqueues the identical
 * frames on a ReadableStream. Protocol v4 / schemaVersion 3: every
 * scenario/framework/run sample is measured in a fresh child process, so
 * process state (RSS growth, JIT/GC history from earlier scenarios) cannot
 * carry into later samples. Sessions from earlier protocols (v3 measured
 * all seven scenarios in one process; v2 lacked CRUD/streaming) are invalid
 * under this validator and can never count toward the #519 acceptance;
 * counting restarts under v4. Thresholds are baseline-v5, recalibrated under this protocol (see below).
 *
 * Baseline-v5 (benchmarks/baselines/m5-accepted.json) was calibrated on
 * Oracle arm64 Neoverse-N1, 2 vCPU, Bun 1.4.0. A session only counts toward
 * the #519 ">=3 sessions across days, 0 blocking / 0 alert" acceptance when
 * the host matches that baseline exactly (hostMatch, fail-closed), the
 * config is canonical (5 x 2000 ms, concurrency 8), and no threshold
 * scenario is blocking or alerting. Sessions from any other host are
 * archived and labeled host-mismatch; they are never qualification evidence.
 *
 * Usage:
 *   bun run scripts/bench-repeatability.ts
 * Env overrides (non-canonical values label the session non-counting):
 *   BENCH_DURATION_MS, BENCH_RUNS, BENCH_CONCURRENCY, BENCH_SESSION_INDEX,
 *   LUGAS_BENCH_NO_ARCHIVE=1 (smoke runs; nothing written)
 * Archive: benchmarks/results/repeatability/session-YYYYMMDD-<index>.json
 * (refuses to overwrite an existing session file).
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { resolve } from "node:path";
import {
  assertContract,
  assertRoutingEquivalence,
  lugasApp,
  PLAIN_SCENARIOS,
  rawBunApp,
  type Expectation,
} from "./benchmark-plain";
import { Database } from "bun:sqlite";
import { z } from "zod";
import { createRawValidated } from "../benchmarks/raw-bun/validated/scenarios";
import { createLugasValidated } from "../benchmarks/lugas/validated/scenarios";
import { defineApp } from "../src/core/app";
import { route } from "../src/core/route";
import { sse } from "../src/core/sse";

const ROOT = resolve(import.meta.dir, "..");
export const REPEATABILITY_DIR = resolve(ROOT, "benchmarks", "results", "repeatability");
export const CANONICAL = { runs: 5, durationMs: 2_000, concurrency: 8 } as const;
/** Exact protocol identity; any other string is a different protocol and never counts. */
export const CANONICAL_PROTOCOL =
  "equivalent-routes-v4 (#519/#525) plain static/json/async/params + validated-post + crud-persistence (bun:sqlite create/read/update/read-back/delete/read-404 unit) + streaming-sse (10 frames, exact bytes+content-type); fresh child process per scenario/framework/run sample with 1000ms unmeasured warmup; raw vs lugas interleaved alternating order; exact status+body contract, abort on first violation";

export type Threshold = { releaseBlockMinRps: number; alertMinRps: number; targetRps: number };
export type Baseline = {
  version: number;
  environment: { bunVersion: string; platform: string; arch: string; cpuModel: string; vcpus: number };
  thresholds: Record<string, Threshold>;
};

/** Mirrors benchmarks/baselines/m5-accepted.json (baseline-v5); main() re-reads the file. */
export const BASELINE_V5: Baseline = {
  version: 5,
  environment: { bunVersion: "1.4.0", platform: "linux", arch: "arm64", cpuModel: "Neoverse-N1", vcpus: 2 },
  thresholds: {
    "plain-static": { releaseBlockMinRps: 10_500, alertMinRps: 14_000, targetRps: 21_000 },
    "plain-json": { releaseBlockMinRps: 8_000, alertMinRps: 11_000, targetRps: 16_000 },
    "validated-post": { releaseBlockMinRps: 5_000, alertMinRps: 6_500, targetRps: 10_000 },
  },
};

export type Framework = "raw-bun" | "lugas";
export type Sample = {
  run: number;
  rps: number;
  p50us: number;
  p95us: number;
  p99us: number;
  total: number;
  errors: number;
  /** Process RSS after the run; client+server share this process. */
  rssBytes: number;
  cpuUserMicros: number;
  cpuSystemMicros: number;
};
export type ScenarioSamples = { scenario: string; framework: Framework; samples: Sample[] };
export type FrameworkSummary = {
  medianRps: number;
  medianP50us: number;
  medianP95us: number;
  medianP99us: number;
  medianRssBytes: number;
  totalErrors: number;
};
export type ScenarioSummary = {
  scenario: string;
  raw: FrameworkSummary;
  lugas: FrameworkSummary;
  /** (raw - lugas) / raw * 100, 1dp; negative = Lugas faster. Null if raw median is 0. */
  overheadPct: number | null;
};
export type SessionEnv = {
  bunVersion: string;
  /** Full 40-hex measured build identity; "unknown"/short never counts. */
  commit: string;
  /** False/absent = measured tree may differ from commit; never counts. */
  worktreeClean?: boolean;
  cpuModel: string;
  platform: string;
  arch: string;
  vcpus: number;
  loadAverageBefore: number[];
  loadAverageAfter: number[];
  rssBytesBefore: number;
  rssBytesAfter: number;
  timestamp: string;
};
export type Tier = "blocking" | "alert" | "pass" | "no-baseline-threshold";
export type Verdict = {
  baselineVersion: number;
  hostMatch: boolean;
  hostMismatchReasons: string[];
  canonicalConfig: boolean;
  tiers: { scenario: string; lugasMedianRps: number; threshold: Threshold | null; tier: Tier }[];
  blocking: number;
  alerts: number;
  /** True only for a canonical, host-matching session with 0 blocking / 0 alert. */
  countsTowardRepeatability: boolean;
  label: string;
};
export type Session = {
  /** 3 = protocol v4 (fresh child process per sample); earlier-protocol sessions never validate/count. */
  schemaVersion: 3;
  kind: "lugas-repeatability-session";
  sessionId: string;
  /** UTC calendar day, YYYY-MM-DD; cross-day aggregation keys on this. */
  date: string;
  protocol: string;
  config: { runs: number; durationMs: number; concurrency: number };
  env: SessionEnv;
  runOrder: { scenario: string; run: number; order: Framework[] }[];
  results: ScenarioSamples[];
  summary: ScenarioSummary[];
  verdict: Verdict;
};

/** One measured unit: exact-contract exchange(s) against a scenario server. */
export type SessionScenario = { scenario: string; unit: (url: string) => Promise<void> };

function singleUnit(path: string, init: RequestInit, expected: Expectation): (url: string) => Promise<void> {
  return async (url) => {
    await assertContract(await fetch(new URL(path, url), init), expected);
  };
}

/** Exact status+body (and optionally exact headers); returns the body text. */
async function expectExact(
  res: Response,
  status: number,
  bodyEquals: string,
  headers: Record<string, string> = {},
): Promise<string> {
  for (const [name, value] of Object.entries(headers)) {
    if (res.headers.get(name) !== value) {
      await res.text();
      throw new Error(`benchmark contract violated: header ${name} '${res.headers.get(name)}' != '${value}'`);
    }
  }
  await assertContract(res, { status, bodyEquals });
  return bodyEquals;
}

const JSON_HEADERS = { "content-type": "application/json" } as const;

/**
 * CRUD persistence unit (#519 S10): create -> read -> update -> read-back ->
 * delete -> read-404. The server-assigned id is the only variable; every
 * step asserts the exact body for that id. The read-back after PUT proves
 * the update was persisted (a PUT that only echoes the new value without
 * writing fails here), and a store that deletes the wrong row likewise
 * violates the contract and aborts the session.
 */
export async function executeCrudUnit(url: string): Promise<void> {
  const created = await fetch(new URL("/items", url), {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ name: "item" }),
  });
  const createdText = await created.text();
  const match = /^\{"id":(\d+),"name":"item"\}$/.exec(createdText);
  if (created.status !== 201 || match === null) {
    throw new Error(`benchmark contract violated: crud create status ${created.status} body '${createdText}'`);
  }
  const id = match[1]!;
  await expectExact(await fetch(new URL(`/items/${id}`, url)), 200, `{"id":${id},"name":"item"}`, JSON_HEADERS);
  await expectExact(
    await fetch(new URL(`/items/${id}`, url), {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ name: "item-updated" }),
    }),
    200,
    `{"id":${id},"name":"item-updated"}`,
    JSON_HEADERS,
  );
  // Read-back: the updated value must be what the store now returns, not
  // just what the PUT response claimed.
  await expectExact(await fetch(new URL(`/items/${id}`, url)), 200, `{"id":${id},"name":"item-updated"}`, JSON_HEADERS);
  await expectExact(
    await fetch(new URL(`/items/${id}`, url), { method: "DELETE" }),
    200,
    `{"ok":true,"id":${id}}`,
    JSON_HEADERS,
  );
  await expectExact(await fetch(new URL(`/items/${id}`, url)), 404, '{"error":"not found"}', JSON_HEADERS);
}

export const STREAM_FRAMES = 10;
export const STREAM_CONTENT_TYPE = "text/event-stream; charset=utf-8";
export const streamFrame = (n: number): string => `id: ${n}\nevent: tick\ndata: {"n":${n}}\n\n`;
export const STREAM_EXPECTED_BODY = Array.from({ length: STREAM_FRAMES }, (_, i) => streamFrame(i + 1)).join("");

/**
 * Streaming unit (#519 S10): the full 10-frame SSE body + headers, byte-exact.
 * Compares raw bytes, not decoded text: Response.text() strips a leading
 * UTF-8 BOM, so a text comparison would pass a body that is not identical.
 */
export async function executeStreamingUnit(url: string): Promise<void> {
  const res = await fetch(new URL("/stream", url));
  const expectedHeaders = { "content-type": STREAM_CONTENT_TYPE, "cache-control": "no-cache" } as const;
  for (const [name, value] of Object.entries(expectedHeaders)) {
    if (res.headers.get(name) !== value) {
      await res.arrayBuffer();
      throw new Error(`benchmark contract violated: header ${name} '${res.headers.get(name)}' != '${value}'`);
    }
  }
  const actual = new Uint8Array(await res.arrayBuffer());
  const expected = new TextEncoder().encode(STREAM_EXPECTED_BODY);
  if (res.status !== 200 || actual.length !== expected.length || actual.some((byte, i) => byte !== expected[i])) {
    throw new Error(
      `benchmark contract violated: streaming status ${res.status} body ${actual.length} bytes != expected 200 ${expected.length} bytes (byte-exact)`,
    );
  }
}

export const SESSION_SCENARIOS: readonly SessionScenario[] = [
  ...PLAIN_SCENARIOS.map((s) => ({ scenario: s.scenario, unit: singleUnit(s.path, { method: "GET" }, s.expected) })),
  {
    scenario: "validated-post",
    unit: singleUnit(
      "/api/users",
      {
        method: "POST",
        body: JSON.stringify({ name: "Ada", email: "ada@example.com" }),
        headers: { "content-type": "application/json", authorization: "Bearer t" },
      },
      { status: 201, bodyEquals: '{"ok":true,"name":"Ada"}' },
    ),
  },
  { scenario: "crud-persistence", unit: executeCrudUnit },
  { scenario: "streaming-sse", unit: executeStreamingUnit },
];

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function summarize(results: ScenarioSamples[]): ScenarioSummary[] {
  const frameworkSummary = (scenario: string, framework: Framework): FrameworkSummary => {
    const entry = results.find((r) => r.scenario === scenario && r.framework === framework);
    const samples = entry?.samples ?? [];
    return {
      medianRps: median(samples.map((s) => s.rps)),
      medianP50us: median(samples.map((s) => s.p50us)),
      medianP95us: median(samples.map((s) => s.p95us)),
      medianP99us: median(samples.map((s) => s.p99us)),
      medianRssBytes: median(samples.map((s) => s.rssBytes)),
      totalErrors: samples.reduce((n, s) => n + s.errors, 0),
    };
  };
  return SESSION_SCENARIOS.map(({ scenario }) => {
    const raw = frameworkSummary(scenario, "raw-bun");
    const lugas = frameworkSummary(scenario, "lugas");
    return {
      scenario,
      raw,
      lugas,
      overheadPct: raw.medianRps > 0 ? Number((((raw.medianRps - lugas.medianRps) / raw.medianRps) * 100).toFixed(1)) : null,
    };
  });
}

/** Fail-closed: every baseline host field must match exactly; missing/blank never matches. */
export function hostMismatchReasons(env: SessionEnv, baseline: Baseline = BASELINE_V5): string[] {
  const b = baseline.environment;
  const reasons: string[] = [];
  if (env.platform !== b.platform) reasons.push(`platform ${env.platform || "(blank)"} != baseline ${b.platform}`);
  if (env.arch !== b.arch) reasons.push(`arch ${env.arch || "(blank)"} != baseline ${b.arch}`);
  if (env.cpuModel !== b.cpuModel) {
    reasons.push(`cpuModel ${env.cpuModel || "(blank)"} != baseline ${b.cpuModel}`);
  }
  if (env.bunVersion !== b.bunVersion) reasons.push(`bunVersion ${env.bunVersion || "(blank)"} != baseline ${b.bunVersion}`);
  if (env.vcpus !== b.vcpus) reasons.push(`vcpus ${env.vcpus} != baseline ${b.vcpus}`);
  return reasons;
}

export function evaluateVerdict(
  env: SessionEnv,
  config: Session["config"],
  summary: ScenarioSummary[],
  baseline: Baseline = BASELINE_V5,
): Verdict {
  const reasons = hostMismatchReasons(env, baseline);
  const hostMatch = reasons.length === 0;
  const canonicalConfig =
    config.runs === CANONICAL.runs && config.durationMs === CANONICAL.durationMs && config.concurrency === CANONICAL.concurrency;
  const tiers = summary.map((s) => {
    const threshold = baseline.thresholds[s.scenario] ?? null;
    // Zero-alert means meeting targetRps; below releaseBlockMinRps is blocking.
    const tier: Tier =
      threshold === null
        ? "no-baseline-threshold"
        : s.lugas.medianRps < threshold.releaseBlockMinRps
          ? "blocking"
          : s.lugas.medianRps < threshold.targetRps
            ? "alert"
            : "pass";
    return { scenario: s.scenario, lugasMedianRps: s.lugas.medianRps, threshold, tier };
  });
  const blocking = tiers.filter((t) => t.tier === "blocking").length;
  const alerts = tiers.filter((t) => t.tier === "alert").length;
  const totalErrors = summary.reduce((n, s) => n + s.raw.totalErrors + s.lugas.totalErrors, 0);
  const countsTowardRepeatability =
    hostMatch && canonicalConfig && env.worktreeClean === true && blocking === 0 && alerts === 0 && totalErrors === 0;
  const label = !hostMatch
    ? "host-mismatch: not baseline-v5 qualification, does not count toward #519 repeatability"
    : !canonicalConfig
      ? "non-canonical config: does not count toward #519 repeatability"
      : env.worktreeClean !== true
        ? "worktree not proven clean: measured tree may differ from env.commit, does not count toward #519 repeatability"
        : countsTowardRepeatability
          ? "baseline-v5 session: 0 blocking / 0 alert, counts toward #519 repeatability"
          : "baseline-v5 host but blocking/alert/errors present: does not count toward #519 repeatability";
  return {
    baselineVersion: baseline.version,
    hostMatch,
    hostMismatchReasons: reasons,
    canonicalConfig,
    tiers,
    blocking,
    alerts,
    countsTowardRepeatability,
    label,
  };
}

/** Canonical interleaving: run outer, scenario inner, framework order flips per step. */
export function expectedRunOrder(runs: number): Session["runOrder"] {
  const order: Session["runOrder"] = [];
  for (let run = 1; run <= runs; run++) {
    for (const [scenarioIndex, scenarioDef] of SESSION_SCENARIOS.entries()) {
      order.push({
        scenario: scenarioDef.scenario,
        run,
        order: (run + scenarioIndex) % 2 === 0 ? ["raw-bun", "lugas"] : ["lugas", "raw-bun"],
      });
    }
  }
  return order;
}

/** Structural equality: array order matters, object key order does not. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((k) => Object.hasOwn(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
    );
  }
  return false;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Schema + internal-consistency validation. Summary/verdict must recompute from samples/env. */
export function validateSession(input: unknown, baseline: Baseline = BASELINE_V5): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const fail = (msg: string) => errors.push(msg);
  if (!isRecord(input)) return { ok: false, errors: ["session is not an object"] };
  if (input.schemaVersion !== 3) fail("schemaVersion != 3");
  if (input.kind !== "lugas-repeatability-session") fail("kind != lugas-repeatability-session");
  if (typeof input.sessionId !== "string" || !/^session-\d{8}-\d+$/.test(input.sessionId)) fail("sessionId malformed");
  if (typeof input.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(input.date))) {
    fail("date malformed");
  } else if (typeof input.sessionId === "string" && input.sessionId.slice(8, 16) !== input.date.replaceAll("-", "")) {
    fail("sessionId date != date");
  }
  if (input.protocol !== CANONICAL_PROTOCOL) fail("protocol != canonical protocol");

  const config = isRecord(input.config) ? input.config : {};
  for (const key of ["runs", "durationMs", "concurrency"] as const) {
    if (!isFiniteNumber(config[key]) || (config[key] as number) <= 0) fail(`config.${key} not a positive number`);
  }
  const env = isRecord(input.env) ? input.env : {};
  for (const key of ["bunVersion", "commit", "cpuModel", "platform", "arch", "timestamp"] as const) {
    if (typeof env[key] !== "string") fail(`env.${key} not a string`);
  }
  if (typeof env.timestamp === "string") {
    const parsed = Date.parse(env.timestamp);
    if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(env.timestamp)) fail("env.timestamp lacks explicit timezone (Z or offset)");
    else if (Number.isNaN(parsed)) fail("env.timestamp unparseable");
    else if (typeof input.date === "string" && new Date(parsed).toISOString().slice(0, 10) !== input.date) {
      fail("env.timestamp UTC day != date");
    }
  }
  if (typeof env.commit !== "string" || !/^[0-9a-f]{40}$/.test(env.commit)) fail("env.commit not a full 40-hex build identity");
  if (env.worktreeClean !== undefined && typeof env.worktreeClean !== "boolean") fail("env.worktreeClean not boolean");
  if (!isFiniteNumber(env.vcpus) || (env.vcpus as number) <= 0) fail("env.vcpus not positive");
  for (const key of ["loadAverageBefore", "loadAverageAfter"] as const) {
    if (!Array.isArray(env[key]) || env[key].length !== 3 || !env[key].every(isFiniteNumber)) fail(`env.${key} not 3 numbers`);
  }
  for (const key of ["rssBytesBefore", "rssBytesAfter"] as const) {
    if (!isFiniteNumber(env[key]) || (env[key] as number) <= 0) fail(`env.${key} not positive`);
  }

  const results = Array.isArray(input.results) ? input.results : [];
  if (!Array.isArray(input.results)) fail("results not an array");
  const expectedKeys = SESSION_SCENARIOS.flatMap((s) => [`${s.scenario}/raw-bun`, `${s.scenario}/lugas`]);
  const seenKeys: string[] = [];
  for (const entry of results) {
    if (!isRecord(entry) || typeof entry.scenario !== "string" || (entry.framework !== "raw-bun" && entry.framework !== "lugas")) {
      fail("results entry malformed");
      continue;
    }
    seenKeys.push(`${entry.scenario}/${entry.framework}`);
    const samples = Array.isArray(entry.samples) ? entry.samples : [];
    if (isFiniteNumber(config.runs) && samples.length !== config.runs) {
      fail(`${entry.scenario}/${entry.framework} samples ${samples.length} != config.runs ${config.runs}`);
    }
    samples.forEach((sample, i) => {
      if (!isRecord(sample)) return fail(`${entry.scenario} sample ${i} malformed`);
      if (sample.run !== i + 1) fail(`${entry.scenario}/${entry.framework} sample run != ${i + 1}`);
      for (const key of ["rps", "p50us", "p95us", "p99us", "total", "rssBytes"] as const) {
        if (!isFiniteNumber(sample[key]) || (sample[key] as number) <= 0) fail(`${entry.scenario} sample ${i} ${key} not positive`);
      }
      for (const key of ["errors", "cpuUserMicros", "cpuSystemMicros"] as const) {
        if (!isFiniteNumber(sample[key]) || (sample[key] as number) < 0) fail(`${entry.scenario} sample ${i} ${key} negative/missing`);
      }
      if (
        isFiniteNumber(sample.p50us) && isFiniteNumber(sample.p95us) && isFiniteNumber(sample.p99us) &&
        !(sample.p50us <= sample.p95us && sample.p95us <= sample.p99us)
      ) fail(`${entry.scenario} sample ${i} percentiles out of order`);
      if (isFiniteNumber(sample.rps) && isFiniteNumber(sample.total) && isFiniteNumber(config.durationMs)) {
        const expectedRps = Math.round(sample.total / ((config.durationMs as number) / 1000));
        if (sample.rps !== expectedRps) fail(`${entry.scenario} sample ${i} rps ${sample.rps} != total/duration ${expectedRps}`);
      }
    });
  }
  const seenSet = new Set(seenKeys);
  if (
    seenKeys.length !== expectedKeys.length ||
    seenSet.size !== seenKeys.length ||
    !expectedKeys.every((k) => seenSet.has(k))
  ) {
    fail(`results scenarios/frameworks mismatch: ${seenKeys.join(",")}`);
  }
  if (!Array.isArray(input.runOrder)) {
    fail("runOrder not an array");
  } else if (isFiniteNumber(config.runs) && !deepEqual(input.runOrder, expectedRunOrder(config.runs))) {
    fail("runOrder != canonical interleaved alternating order");
  }

  if (!Array.isArray(input.summary)) fail("summary not an array");
  if (!isRecord(input.verdict)) fail("verdict not an object");
  if (errors.length === 0) {
    const session = input as unknown as Session;
    const recomputedSummary = summarize(session.results);
    if (!deepEqual(recomputedSummary, session.summary)) {
      fail("summary does not recompute from samples");
    }
    const verdict = evaluateVerdict(session.env, session.config, recomputedSummary, baseline);
    if (!deepEqual(verdict, session.verdict)) fail("verdict does not recompute from env/config/summary");
  }
  return { ok: errors.length === 0, errors };
}

export type Aggregation = {
  requiredDistinctDays: 3;
  /** Measured build identity all counting sessions share; null if none count. */
  commit: string | null;
  countingDays: string[];
  countingSessionIds: string[];
  excluded: { sessionId: string; reasons: string[] }[];
  repeatabilityMet: boolean;
};

/** #519 acceptance: >=3 counting sessions, distinct UTC days, same canonical
 * protocol (validateSession) and same measured build identity (full commit +
 * clean worktree). Sessions of other builds never combine into qualification. */
export function aggregateSessions(sessions: unknown[], baseline: Baseline = BASELINE_V5): Aggregation {
  const excluded: Aggregation["excluded"] = [];
  const candidates: Session[] = [];
  for (const input of sessions) {
    const sessionId = isRecord(input) && typeof input.sessionId === "string" ? input.sessionId : "(unknown)";
    const { ok, errors } = validateSession(input, baseline);
    if (!ok) {
      excluded.push({ sessionId, reasons: errors.map((e) => `invalid: ${e}`) });
      continue;
    }
    const session = input as Session;
    if (!session.verdict.countsTowardRepeatability) {
      excluded.push({ sessionId, reasons: [session.verdict.label, ...session.verdict.hostMismatchReasons] });
      continue;
    }
    if (session.env.worktreeClean !== true) {
      excluded.push({ sessionId, reasons: ["worktree not proven clean: measured tree may differ from env.commit"] });
      continue;
    }
    candidates.push(session);
  }
  // Group by measured build; qualify only within one build. Pick the build
  // with most distinct days (deterministic tie-break: smallest commit).
  const byCommit = new Map<string, Session[]>();
  for (const c of candidates) byCommit.set(c.env.commit, [...(byCommit.get(c.env.commit) ?? []), c]);
  const ranked = [...byCommit.entries()].sort((a, b) => {
    const days = (g: Session[]) => new Set(g.map((s) => s.date)).size;
    return days(b[1]) - days(a[1]) || a[0].localeCompare(b[0]);
  });
  const [commit, group] = ranked[0] ?? [null, [] as Session[]];
  for (const [otherCommit, others] of ranked.slice(1)) {
    for (const s of others) {
      excluded.push({ sessionId: s.sessionId, reasons: [`different measured build ${otherCommit} != counting build ${commit}`] });
    }
  }
  const countingDays = new Set<string>();
  const countingSessionIds: string[] = [];
  for (const session of group) {
    if (countingDays.has(session.date)) {
      excluded.push({ sessionId: session.sessionId, reasons: [`duplicate day ${session.date}: cross-day aggregation counts one session per day`] });
      continue;
    }
    countingDays.add(session.date);
    countingSessionIds.push(session.sessionId);
  }
  return {
    requiredDistinctDays: 3,
    commit,
    countingDays: [...countingDays].sort(),
    countingSessionIds,
    excluded,
    repeatabilityMet: countingDays.size >= 3,
  };
}

export type BenchServer = { url: string; stop: () => void };

type Item = { id: number; name: string };
/** Identical bun:sqlite store + SQL on both sides; fresh per measured run. */
function createItemStore() {
  const db = new Database(":memory:");
  db.run("CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)");
  return {
    create: (name: string): Item =>
      db.query("INSERT INTO items (name) VALUES (?) RETURNING id, name").get(name) as Item,
    get: (id: number): Item | null =>
      (db.query("SELECT id, name FROM items WHERE id = ?").get(id) as Item | null) ?? null,
    update: (id: number, name: string): Item | null =>
      (db.query("UPDATE items SET name = ? WHERE id = ? RETURNING id, name").get(name, id) as Item | null) ?? null,
    remove: (id: number): { id: number } | null =>
      (db.query("DELETE FROM items WHERE id = ? RETURNING id").get(id) as { id: number } | null) ?? null,
    close: () => db.close(),
  };
}

const jsonResponse = (status: number, value: unknown): Response =>
  new Response(JSON.stringify(value), { status, headers: JSON_HEADERS });
const itemNotFound = (): Response => jsonResponse(404, { error: "not found" });

/**
 * CRUD persistence servers (#519 S10): same routes table shape, same SQL,
 * same status/body contract. Raw validates name manually; Lugas uses a zod
 * body schema (422 on invalid name both sides, error body shape differs —
 * unmeasured, same precedent as validated POST).
 */
export function createCrudServer(framework: Framework): BenchServer {
  const store = createItemStore();
  if (framework === "raw-bun") {
    const readName = async (req: Request): Promise<string | null> => {
      try {
        const body = (await req.json()) as { name?: unknown };
        return typeof body?.name === "string" && body.name.length >= 1 ? body.name : null;
      } catch {
        return null;
      }
    };
    const server = Bun.serve({
      port: 0,
      development: false,
      routes: {
        "/items": {
          POST: async (req) => {
            const name = await readName(req);
            return name === null ? jsonResponse(422, { issues: [] }) : jsonResponse(201, store.create(name));
          },
        },
        "/items/:id": {
          GET: (req) => {
            const item = store.get(Number(req.params.id));
            return item === null ? itemNotFound() : jsonResponse(200, item);
          },
          PUT: async (req) => {
            const name = await readName(req);
            if (name === null) return jsonResponse(422, { issues: [] });
            const item = store.update(Number(req.params.id), name);
            return item === null ? itemNotFound() : jsonResponse(200, item);
          },
          DELETE: (req) => {
            const removed = store.remove(Number(req.params.id));
            return removed === null ? itemNotFound() : jsonResponse(200, { ok: true, id: removed.id });
          },
        },
      },
      fetch: () => new Response("not found", { status: 404 }),
    });
    return { url: server.url.origin, stop: () => { server.stop(true); store.close(); } };
  }
  const nameBody = z.object({ name: z.string().min(1) });
  const app = defineApp({
    routes: {
      "/items": {
        POST: route({
          body: nameBody,
          handler: (ctx) => jsonResponse(201, store.create((ctx.body as { name: string }).name)),
        }),
      },
      "/items/:id": {
        GET: route({
          handler: ({ params }: { params: Record<string, string> }) => {
            const item = store.get(Number(params.id));
            return item === null ? itemNotFound() : jsonResponse(200, item);
          },
        }),
        PUT: route({
          body: nameBody,
          handler: (ctx) => {
            const item = store.update(
              Number((ctx.params as Record<string, string>).id),
              (ctx.body as { name: string }).name,
            );
            return item === null ? itemNotFound() : jsonResponse(200, item);
          },
        }),
        DELETE: route({
          handler: ({ params }: { params: Record<string, string> }) => {
            const removed = store.remove(Number(params.id));
            return removed === null ? itemNotFound() : jsonResponse(200, { ok: true, id: removed.id });
          },
        }),
      },
    },
  });
  const server = app.serve({ port: 0, development: false });
  return { url: server.url.origin, stop: () => { server.stop(true); store.close(); } };
}

/**
 * Streaming servers (#519 S10): Lugas sse() helper vs raw ReadableStream
 * enqueueing the identical frames, same headers. The measured unit asserts
 * the exact full body bytes, so sse() framing drift fails the contract.
 */
export function createStreamingServer(framework: Framework): BenchServer {
  if (framework === "raw-bun") {
    const encoder = new TextEncoder();
    const server = Bun.serve({
      port: 0,
      development: false,
      routes: {
        "/stream": {
          GET: () =>
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  for (let n = 1; n <= STREAM_FRAMES; n++) controller.enqueue(encoder.encode(streamFrame(n)));
                  controller.close();
                },
              }),
              { headers: { "content-type": STREAM_CONTENT_TYPE, "cache-control": "no-cache" } },
            ),
        },
      },
      fetch: () => new Response("not found", { status: 404 }),
    });
    return { url: server.url.origin, stop: () => server.stop(true) };
  }
  const app = defineApp({
    routes: {
      "/stream": {
        GET: route({
          handler: () =>
            sse({
              start(writer) {
                for (let n = 1; n <= STREAM_FRAMES; n++) writer.send({ id: n, event: "tick", data: { n } });
                writer.close();
              },
            }),
        }),
      },
    },
  });
  const server = app.serve({ port: 0, development: false });
  return { url: server.url.origin, stop: () => server.stop(true) };
}

export function createScenarioServer(scenario: string, framework: Framework): BenchServer {
  if (scenario === "crud-persistence") return createCrudServer(framework);
  if (scenario === "streaming-sse") return createStreamingServer(framework);
  if (scenario === "validated-post") {
    if (framework === "raw-bun") {
      const server = createRawValidated();
      return { url: server.url.origin, stop: () => server.stop(true) };
    }
    const server = createLugasValidated().serve({ port: 0, development: false });
    return { url: server.url.origin, stop: () => server.stop(true) };
  }
  return framework === "raw-bun" ? rawBunApp() : lugasApp();
}

/**
 * Equivalence probe for the S10 servers: unknown path and wrong method must
 * 404 on both sides (a catch-all answering 200 would hide non-equivalence,
 * same failure mode as the pre-#525 plain control).
 */
export async function assertScenarioEquivalence(): Promise<void> {
  const probes: { scenario: string; path: string; method: string }[] = [
    { scenario: "crud-persistence", path: "/__no_such_route__", method: "GET" },
    { scenario: "crud-persistence", path: "/items", method: "GET" },
    { scenario: "streaming-sse", path: "/__no_such_route__", method: "GET" },
    { scenario: "streaming-sse", path: "/stream", method: "POST" },
  ];
  for (const framework of ["raw-bun", "lugas"] as Framework[]) {
    for (const probe of probes) {
      const { url, stop } = createScenarioServer(probe.scenario, framework);
      try {
        const res = await fetch(new URL(probe.path, url), { method: probe.method });
        await res.text();
        if (res.status !== 404) {
          throw new Error(
            `benchmark equivalence violated: ${framework} ${probe.scenario} ${probe.method} ${probe.path} status ${res.status} != 404`,
          );
        }
      } finally {
        stop();
      }
    }
  }
}

/** Unmeasured warmup inside each fresh child (protocol v4): JIT/connection
 * warm-up is excluded from the timed window, identically on both sides. */
export const WARMUP_MS = 1_000;

async function measure(
  scenarioDef: (typeof SESSION_SCENARIOS)[number],
  framework: Framework,
  run: number,
  durationMs: number,
  concurrency: number,
): Promise<Sample> {
  const { url, stop } = createScenarioServer(scenarioDef.scenario, framework);
  try {
    await scenarioDef.unit(url);
    // Warmup: same unit/concurrency, unmeasured, contract still asserted.
    const warmupDeadline = Date.now() + WARMUP_MS;
    let warmupError: Error | undefined;
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (Date.now() < warmupDeadline) {
          try {
            await scenarioDef.unit(url);
          } catch (error) {
            warmupError ??= error as Error;
            break;
          }
        }
      }),
    );
    if (warmupError !== undefined) {
      throw new Error(`${framework}-${scenarioDef.scenario} run ${run} warmup: ${warmupError.message}`);
    }
    const cpuStart = process.cpuUsage();
    const deadline = Date.now() + durationMs;
    const latencies: number[] = [];
    let total = 0;
    let firstError: Error | undefined;
    const workers = Array.from({ length: concurrency }, async () => {
      while (Date.now() < deadline) {
        const start = performance.now();
        try {
          await scenarioDef.unit(url);
        } catch (error) {
          firstError ??= error as Error;
          break;
        }
        latencies.push(Math.round((performance.now() - start) * 1000));
        total++;
      }
    });
    await Promise.all(workers);
    if (firstError !== undefined) throw new Error(`${framework}-${scenarioDef.scenario} run ${run}: ${firstError.message}`);
    if (total === 0) throw new Error(`${framework}-${scenarioDef.scenario} run ${run}: zero completed requests`);
    latencies.sort((a, b) => a - b);
    const pct = (p: number) => latencies[Math.min(Math.ceil((p / 100) * latencies.length) - 1, latencies.length - 1)] ?? 0;
    const cpu = process.cpuUsage(cpuStart);
    return {
      run,
      rps: Math.round(total / (durationMs / 1000)),
      p50us: pct(50),
      p95us: pct(95),
      p99us: pct(99),
      total,
      errors: 0,
      rssBytes: process.memoryUsage().rss,
      cpuUserMicros: cpu.user,
      cpuSystemMicros: cpu.system,
    };
  } finally {
    stop();
  }
}

/** Internal child-mode env: "scenario|framework|run|durationMs|concurrency". */
export const CHILD_ENV = "LUGAS_BENCH_CHILD";
const SAMPLE_PREFIX = "SAMPLE_JSON=";

/** Fail-closed parse of a child sample line; anything malformed aborts the session. */
export function parseChildSample(stdout: string, expectedRun: number, durationMs: number): Sample {
  const line = stdout.split("\n").filter((l) => l.startsWith(SAMPLE_PREFIX)).at(-1);
  if (line === undefined) throw new Error("bench child produced no SAMPLE_JSON line");
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.slice(SAMPLE_PREFIX.length));
  } catch {
    throw new Error("bench child SAMPLE_JSON is not valid JSON");
  }
  if (!isRecord(parsed)) throw new Error("bench child sample is not an object");
  const sample = parsed as unknown as Sample;
  if (sample.run !== expectedRun) throw new Error(`bench child sample run ${sample.run} != ${expectedRun}`);
  for (const key of ["rps", "p50us", "p95us", "p99us", "total", "rssBytes"] as const) {
    if (!isFiniteNumber(sample[key]) || sample[key] <= 0) throw new Error(`bench child sample ${key} not positive`);
  }
  for (const key of ["errors", "cpuUserMicros", "cpuSystemMicros"] as const) {
    if (!isFiniteNumber(sample[key]) || sample[key] < 0) throw new Error(`bench child sample ${key} negative/missing`);
  }
  if (sample.errors !== 0) throw new Error(`bench child sample errors ${sample.errors} != 0`);
  if (!(sample.p50us <= sample.p95us && sample.p95us <= sample.p99us)) {
    throw new Error("bench child sample percentiles out of order");
  }
  const expectedRps = Math.round(sample.total / (durationMs / 1000));
  if (sample.rps !== expectedRps) throw new Error(`bench child sample rps ${sample.rps} != total/duration ${expectedRps}`);
  return sample;
}

/**
 * Protocol v4: one fresh child process per scenario/framework/run sample.
 * The child re-imports this script in child mode, measures exactly one
 * sample (server + client in the child, same as v3 measure()), prints it as
 * SAMPLE_JSON, and exits; no process state crosses sample boundaries.
 */
async function measureInFreshProcess(
  scenarioDef: (typeof SESSION_SCENARIOS)[number],
  framework: Framework,
  run: number,
  durationMs: number,
  concurrency: number,
): Promise<Sample> {
  const child = Bun.spawn([process.execPath, "run", import.meta.path], {
    cwd: ROOT,
    env: { ...process.env, [CHILD_ENV]: `${scenarioDef.scenario}|${framework}|${run}|${durationMs}|${concurrency}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  const timeout = setTimeout(() => child.kill(), durationMs + 60_000);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (exitCode !== 0) {
      throw new Error(
        `bench child ${framework}-${scenarioDef.scenario} run ${run} exit ${exitCode}: ${stderr.trim().slice(-500)}`,
      );
    }
    return parseChildSample(stdout, run, durationMs);
  } finally {
    clearTimeout(timeout);
  }
}

/** Child mode entry: measure one sample, print SAMPLE_JSON, nothing else archives. */
async function runChild(spec: string): Promise<void> {
  const [scenario, framework, runRaw, durationRaw, concurrencyRaw] = spec.split("|");
  const scenarioDef = SESSION_SCENARIOS.find((s) => s.scenario === scenario);
  if (scenarioDef === undefined || (framework !== "raw-bun" && framework !== "lugas")) {
    throw new Error(`bench child spec malformed: ${spec}`);
  }
  const run = Number(runRaw);
  const durationMs = Number(durationRaw);
  const concurrency = Number(concurrencyRaw);
  if (![run, durationMs, concurrency].every((n) => Number.isInteger(n) && n > 0)) {
    throw new Error(`bench child spec numbers malformed: ${spec}`);
  }
  const sample = await measure(scenarioDef, framework, run, durationMs, concurrency);
  console.log(SAMPLE_PREFIX + JSON.stringify(sample));
}

/**
 * Bun/Node os.cpus()[0].model is the literal "unknown" on linux/arm64
 * (observed Oracle Neoverse-N1, Bun 1.4.0, session-20261230-1), which is
 * truthy and used to shadow the lscpu fallback, so a real baseline host
 * could never hostMatch. Treat blank/"unknown" as missing and fall back to
 * lscpu "Model name"; if both fail return "" so host matching fails closed.
 */
export function resolveCpuModel(fromOs: string | undefined, lscpuOutput: string | undefined): string {
  const osModel = fromOs?.trim() ?? "";
  if (osModel !== "" && osModel.toLowerCase() !== "unknown") return osModel;
  for (const line of (lscpuOutput ?? "").split("\n")) {
    const match = /^Model name:\s*(.+?)\s*$/.exec(line);
    if (match && match[1]!.toLowerCase() !== "unknown") return match[1]!;
  }
  return "";
}

function cpuModel(): string {
  const fromOs = cpus()[0]?.model;
  if (resolveCpuModel(fromOs, undefined) !== "") return resolveCpuModel(fromOs, undefined);
  try {
    return resolveCpuModel(fromOs, execSync("lscpu", { encoding: "utf8" }));
  } catch {
    return "";
  }
}

function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer, got '${raw}'`);
  return value;
}

async function main() {
  const config = {
    runs: positiveIntEnv("BENCH_RUNS", CANONICAL.runs),
    durationMs: positiveIntEnv("BENCH_DURATION_MS", CANONICAL.durationMs),
    concurrency: positiveIntEnv("BENCH_CONCURRENCY", CANONICAL.concurrency),
  };
  const sessionIndex = positiveIntEnv("BENCH_SESSION_INDEX", 1);
  const noArchive = process.env.LUGAS_BENCH_NO_ARCHIVE === "1";
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const sessionId = `session-${date.replaceAll("-", "")}-${sessionIndex}`;
  const archivePath = resolve(REPEATABILITY_DIR, `${sessionId}.json`);
  if (!noArchive && existsSync(archivePath)) {
    throw new Error(`archive already exists, refusing to overwrite: ${archivePath} (set BENCH_SESSION_INDEX)`);
  }
  const baseline = JSON.parse(readFileSync(resolve(ROOT, "benchmarks/baselines/m5-accepted.json"), "utf8")) as Baseline;

  const env: SessionEnv = {
    bunVersion: Bun.version,
    commit: (() => { try { return execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim(); } catch { return "unknown"; } })(),
    worktreeClean: (() => { try { return execSync("git status --porcelain", { cwd: ROOT, encoding: "utf8" }).trim() === ""; } catch { return false; } })(),
    cpuModel: cpuModel(),
    platform: process.platform,
    arch: process.arch,
    vcpus: cpus().length,
    loadAverageBefore: [...loadavg()],
    loadAverageAfter: [],
    rssBytesBefore: process.memoryUsage().rss,
    rssBytesAfter: 0,
    timestamp: now.toISOString(),
  };
  console.log(`Repeatability ${sessionId}: ${config.runs} runs x ${config.durationMs}ms, concurrency ${config.concurrency}`);
  console.log(`host: ${env.platform}/${env.arch} ${env.cpuModel} vcpus=${env.vcpus} bun=${env.bunVersion} commit=${env.commit}`);

  await assertRoutingEquivalence();
  await assertScenarioEquivalence();

  const results: ScenarioSamples[] = SESSION_SCENARIOS.flatMap((s) => [
    { scenario: s.scenario, framework: "raw-bun" as Framework, samples: [] },
    { scenario: s.scenario, framework: "lugas" as Framework, samples: [] },
  ]);
  // Interleaved, alternating: framework order flips every (run + scenario) step
  // so neither side systematically runs first on a warming/drifting host.
  const runOrder = expectedRunOrder(config.runs);
  for (let run = 1; run <= config.runs; run++) {
    for (const scenarioDef of SESSION_SCENARIOS) {
      const order = runOrder.find((o) => o.scenario === scenarioDef.scenario && o.run === run)!.order;
      for (const framework of order) {
        const sample = await measureInFreshProcess(scenarioDef, framework, run, config.durationMs, config.concurrency);
        results.find((r) => r.scenario === scenarioDef.scenario && r.framework === framework)!.samples.push(sample);
        console.log(`${framework} ${scenarioDef.scenario} run=${run}: ${sample.rps} rps p99=${sample.p99us}us`);
      }
    }
  }

  env.loadAverageAfter = [...loadavg()];
  env.rssBytesAfter = process.memoryUsage().rss;
  const summary = summarize(results);
  const verdict = evaluateVerdict(env, config, summary, baseline);
  const session: Session = {
    schemaVersion: 3,
    kind: "lugas-repeatability-session",
    sessionId,
    date,
    protocol: CANONICAL_PROTOCOL,
    config,
    env,
    runOrder,
    results,
    summary,
    verdict,
  };
  const validation = validateSession(session, baseline);
  if (!validation.ok) throw new Error(`generated session failed self-validation: ${validation.errors.join("; ")}`);

  console.log("\n| scenario | raw median rps | lugas median rps | overhead % | lugas p50/p95/p99 us | tier |");
  console.log("|---|---|---|---|---|---|");
  for (const s of summary) {
    const tier = verdict.tiers.find((t) => t.scenario === s.scenario)?.tier;
    console.log(
      `| ${s.scenario} | ${s.raw.medianRps} | ${s.lugas.medianRps} | ${s.overheadPct ?? "?"} | ${s.lugas.medianP50us}/${s.lugas.medianP95us}/${s.lugas.medianP99us} | ${tier} |`,
    );
  }
  console.log(`\nhostMatch=${verdict.hostMatch} blocking=${verdict.blocking} alerts=${verdict.alerts}`);
  console.log(`verdict: ${verdict.label}`);
  for (const reason of verdict.hostMismatchReasons) console.log(`  host mismatch: ${reason}`);

  if (noArchive) {
    console.log("\n(archive skipped: LUGAS_BENCH_NO_ARCHIVE=1)");
    return;
  }
  mkdirSync(REPEATABILITY_DIR, { recursive: true });
  writeFileSync(archivePath, JSON.stringify(session, null, 2) + "\n", { flag: "wx" });
  console.log(`\nArchived to ${archivePath}`);
}

if (import.meta.main) {
  const childSpec = process.env[CHILD_ENV];
  (childSpec === undefined ? main() : runChild(childSpec)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
