/**
 * Release-packet performance table rendering (Dot P1 on PR #503).
 *
 * The packet's operator-facing §4 table must display the exact pinned
 * baseline thresholds the perf gate enforced
 * (`benchmarks/baselines/m5-accepted.json`) and a verdict computed from
 * those thresholds — never hardcoded floors from an older baseline, and
 * never a pass label for a measurement below the displayed target.
 * Rendering is a pure function of (baseline, evidence measurements) so
 * the regression test can bind the committed packet rows to the gate
 * inputs without re-running packet assembly on the baseline host.
 */

export type PerfThresholds = {
  releaseBlockMinRps: number;
  alertMinRps: number;
  targetRps: number;
};

export type PacketBaseline = {
  thresholds: Record<"plain-static" | "plain-json" | "validated-post", PerfThresholds>;
  typecheckBudgetMs: number;
  clientBundleMaxBytes: number;
};

export type PacketMeasurements = {
  plainStaticRps: number;
  plainJsonRps: number;
  validatedPostRps: number;
  /** Optional parenthetical notes appended after the measured value. */
  plainStaticNote?: string;
  validatedPostNote?: string;
};

const SCENARIOS = [
  { key: "plain-static", measured: (m: PacketMeasurements) => m.plainStaticRps, note: (m: PacketMeasurements) => m.plainStaticNote },
  { key: "plain-json", measured: (m: PacketMeasurements) => m.plainJsonRps, note: (_m: PacketMeasurements) => undefined },
  { key: "validated-post", measured: (m: PacketMeasurements) => m.validatedPostRps, note: (m: PacketMeasurements) => m.validatedPostNote },
] as const;

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

function assertThresholds(scenario: string, t: PerfThresholds | undefined): PerfThresholds {
  if (!t) throw new Error(`packet perf table: baseline thresholds missing for ${scenario}`);
  for (const [field, value] of Object.entries(t)) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`packet perf table: ${scenario}.${field} must be a positive finite number, got ${value}`);
    }
  }
  if (!(t.releaseBlockMinRps <= t.alertMinRps && t.alertMinRps <= t.targetRps)) {
    throw new Error(
      `packet perf table: ${scenario} thresholds out of order ` +
        `(release ${t.releaseBlockMinRps} <= alert ${t.alertMinRps} <= target ${t.targetRps} required)`,
    );
  }
  return t;
}

/**
 * Verdict for one measured median against the exact gate thresholds.
 * A pass label is only produced at or above target; margins under 5%
 * are called out as thin so a single confirmation rerun is not read as
 * comfortable qualification.
 */
export function perfVerdict(measuredRps: number, thresholds: PerfThresholds): string {
  const t = assertThresholds("scenario", thresholds);
  if (!Number.isFinite(measuredRps) || measuredRps <= 0) {
    throw new Error(`packet perf table: measured rps must be positive finite, got ${measuredRps}`);
  }
  if (measuredRps >= t.targetRps) {
    const marginPct = ((measuredRps - t.targetRps) / t.targetRps) * 100;
    const thin = marginPct < 5 ? " — thin margin" : "";
    return `✅ Target met (+${marginPct.toFixed(1)}% vs target${thin})`;
  }
  if (measuredRps >= t.releaseBlockMinRps) {
    const pctOfTarget = ((measuredRps / t.targetRps) * 100).toFixed(1);
    return `⚠️ Alert — below target (${pctOfTarget}% of target)`;
  }
  return "❌ Below release floor";
}

/**
 * The three throughput rows of RELEASE_PACKET.md §4. Pass `null`
 * measurements for a deferred perf gate: thresholds still render from
 * the pinned baseline, measurements/verdicts render as DEFERRED.
 */
export function renderPerfTableRows(
  baseline: PacketBaseline,
  measurements: PacketMeasurements | null,
): string[] {
  return SCENARIOS.map(({ key, measured, note }) => {
    const t = assertThresholds(key, baseline.thresholds?.[key]);
    const floors = `${fmt(t.releaseBlockMinRps)} rps | ${fmt(t.alertMinRps)} rps | ${fmt(t.targetRps)} rps`;
    if (measurements === null) {
      return `| \`${key}\` | ${floors} | **DEFERRED rps** | ⏸ DEFERRED |`;
    }
    const value = measured(measurements);
    const noteText = note(measurements);
    const measuredCell = `**${fmt(value)} rps**${noteText ? ` ${noteText}` : ""}`;
    return `| \`${key}\` | ${floors} | ${measuredCell} | ${perfVerdict(value, t)} |`;
  });
}
