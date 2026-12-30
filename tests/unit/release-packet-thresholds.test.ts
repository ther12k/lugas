/**
 * Release-packet §4 threshold regression (Dot P1, PR #503).
 *
 * The committed packet once displayed obsolete pre-v4 floors/targets
 * (30k/40k/60k …) and marked measurements below those displayed floors
 * as "Exceeded". These tests bind the displayed thresholds and verdicts
 * to the exact gate inputs: the pinned baseline
 * (`benchmarks/baselines/m5-accepted.json`) and the recorded evidence
 * (`docs/releases/beta/release-evidence.json`), via the same pure
 * renderer the packet builder uses.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  perfVerdict,
  renderPerfTableRows,
  type PacketBaseline,
} from "../../scripts/release/packet-perf-table";

const ROOT = resolve(import.meta.dir, "../..");
const baseline = JSON.parse(
  readFileSync(resolve(ROOT, "benchmarks", "baselines", "m5-accepted.json"), "utf8"),
) as PacketBaseline;
/**
 * The committed packet is the historical beta.9 packet, assembled under
 * baseline-v4 and bound by SHA256SUMS. Recalibrating the live baseline
 * (v5, #519) must not rewrite it; its displayed rows bind to the v4
 * thresholds it was assembled with, pinned here verbatim.
 */
const packetBaselineV4: PacketBaseline = {
  typecheckBudgetMs: 6_250,
  clientBundleMaxBytes: 25_000,
  thresholds: {
    "plain-static": { releaseBlockMinRps: 13_500, alertMinRps: 18_000, targetRps: 27_000 },
    "plain-json": { releaseBlockMinRps: 9_000, alertMinRps: 12_500, targetRps: 18_000 },
    "validated-post": { releaseBlockMinRps: 5_000, alertMinRps: 6_500, targetRps: 10_000 },
  },
};
const evidence = JSON.parse(
  readFileSync(resolve(ROOT, "docs", "releases", "beta", "release-evidence.json"), "utf8"),
) as {
  plainStaticRps: number;
  plainJsonRps: number;
  validatedPostRps: number;
  rawBunPlainStaticRps: number;
  rawBunValidatedPostRps: number;
};
const packet = readFileSync(
  resolve(ROOT, "docs", "releases", "beta", "RELEASE_PACKET.md"),
  "utf8",
);
const builderSource = readFileSync(
  resolve(ROOT, "scripts", "release", "build-beta-packet.ts"),
  "utf8",
);

function overheadPct(raw: number, measured: number): string {
  return (((raw - measured) / raw) * 100).toFixed(1);
}

describe("release packet perf table thresholds", () => {
  test("committed packet rows equal renderer output for pinned baseline + evidence", () => {
    const rows = renderPerfTableRows(packetBaselineV4, {
      plainStaticRps: evidence.plainStaticRps,
      plainJsonRps: evidence.plainJsonRps,
      validatedPostRps: evidence.validatedPostRps,
      plainStaticNote: `(${overheadPct(evidence.rawBunPlainStaticRps, evidence.plainStaticRps)}% vs raw Bun)`,
      validatedPostNote: `(${overheadPct(evidence.rawBunValidatedPostRps, evidence.validatedPostRps)}% validated overhead vs raw Bun)`,
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(packet).toContain(row);
    }
    // Displayed thresholds are the historical baseline-v4 gate inputs, verbatim.
    const fmt = (n: number) => n.toLocaleString("en-US");
    for (const key of ["plain-static", "plain-json", "validated-post"] as const) {
      const t = packetBaselineV4.thresholds[key];
      expect(packet).toContain(
        `| \`${key}\` | ${fmt(t.releaseBlockMinRps)} rps | ${fmt(t.alertMinRps)} rps | ${fmt(t.targetRps)} rps |`,
      );
    }
  });

  test("no obsolete floors or unconditional pass label remain", () => {
    for (const stale of ["30,000 rps", "40,000 rps", "60,000 rps", "✅ Exceeded"]) {
      expect(packet).not.toContain(stale);
      expect(builderSource).not.toContain(stale);
    }
    expect(builderSource).toContain("renderPerfTableRows");
  });

  test("verdict is computed against target/alert/release floors", () => {
    const t = baseline.thresholds["plain-static"];
    // At/above target: pass, thin margin called out under 5%.
    expect(perfVerdict(t.targetRps, t)).toContain("Target met (+0.0% vs target — thin margin)");
    expect(perfVerdict(Math.round(t.targetRps * 1.2), t)).toContain("Target met (+20.0% vs target)");
    expect(perfVerdict(Math.round(t.targetRps * 1.2), t)).not.toContain("thin margin");
    // Below target (either alert band): never a pass label.
    for (const measured of [t.alertMinRps, t.releaseBlockMinRps, t.targetRps - 1]) {
      const verdict = perfVerdict(measured, t);
      expect(verdict).toContain("Alert — below target");
      expect(verdict).not.toContain("Target met");
      expect(verdict).not.toContain("Exceeded");
    }
    // Below release floor: blocking.
    expect(perfVerdict(t.releaseBlockMinRps - 1, t)).toContain("Below release floor");
  });

  test("deferred rows still display pinned thresholds", () => {
    const rows = renderPerfTableRows(baseline, null);
    expect(rows[0]).toContain("10,500 rps | 14,000 rps | 21,000 rps");
    for (const row of rows) expect(row).toContain("⏸ DEFERRED");
  });

  test("invalid baseline fails closed", () => {
    const broken = structuredClone(baseline);
    broken.thresholds["plain-json"].targetRps = 1;
    expect(() => renderPerfTableRows(broken, null)).toThrow("out of order");
    const missing = structuredClone(baseline) as PacketBaseline;
    // @ts-expect-error deliberate malformed baseline
    delete missing.thresholds["validated-post"];
    expect(() => renderPerfTableRows(missing, null)).toThrow("missing");
    expect(() => perfVerdict(0, baseline.thresholds["plain-static"])).toThrow("positive finite");
  });

  test("SHA256SUMS binds the committed packet bytes", () => {
    const sums = readFileSync(resolve(ROOT, "docs", "releases", "beta", "SHA256SUMS"), "utf8");
    // Windows checkouts may materialize CRLF; SHA256SUMS binds the canonical
    // LF bytes as committed, so normalize EOL before parsing and hashing.
    const entry = sums
      .split(/\r?\n/)
      .find((line) => line.trimEnd().endsWith("  RELEASE_PACKET.md"));
    expect(entry).toBeDefined();
    const actual = createHash("sha256")
      .update(packet.replace(/\r\n/g, "\n"))
      .digest("hex");
    expect(entry!.startsWith(`${actual}  `)).toBe(true);
  });
});
