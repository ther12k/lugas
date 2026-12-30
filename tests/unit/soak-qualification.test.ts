import { describe, expect, test } from "bun:test";
import { verifySoakQualification } from "../../scripts/verify-soak-qualification";

const SHA = "9894bc6e2422300f9db80d18b3e44c714c4347d4";
const START = "2026-12-31T00:00:00.000Z";

function soak(durationSeconds: number, p99BudgetMs: number) {
  return {
    schemaVersion: 1,
    kind: "lugas-soak-baseline",
    startedAt: START,
    runtime: { bunVersion: "1.4.0", platform: "linux", arch: "x64" },
    config: { durationSeconds, concurrency: 8, maxErrorRate: 0, p99BudgetMs },
    requests: {
      attempted: 1000, expected: 1000, errors: 0, errorRate: 0,
      networkErrors: 0, unexpectedStatuses: 0,
      attemptsByPath: { "/health": 200, "/ready": 200, "/json": 400, "/missing": 100, "/echo": 100 },
    },
    latency: { p99Ms: 0.5 },
    rss: { startBytes: 100 * 1_048_576, endBytes: 110 * 1_048_576, peakBytes: 120 * 1_048_576 },
    shutdown: {
      durationMs: 10,
      outcome: {
        connectionsClosed: true, trackedWorkCompleted: true, disposalCompleted: true,
        cooperated: true, deadlineExpired: false, disposalFailures: [],
      },
    },
    thresholds: { passed: true, failures: [] },
  };
}

function baselineRecord() {
  return {
    schemaVersion: 1,
    kind: "lugas-soak-qualification",
    tier: "baseline",
    gitSha: SHA,
    bunVersion: "1.4.0",
    host: "intended-host",
    worktreeClean: true,
    reservation: {
      host: "intended-host", gitSha: SHA, bunVersion: "1.4.0",
      windowStart: "2026-12-30T23:00:00.000Z", windowEnd: "2026-12-31T02:00:00.000Z",
    },
    goNoGo: {
      recordedAt: "2026-12-30T23:59:00.000Z", competingLanesPaused: true,
      ambientLoad: 0.1, processes: ["init", "sshd"],
    },
    previousTier: {
      tier: "smoke", verdict: "qualified" as string, gitSha: SHA,
      bunVersion: "1.4.0", host: "intended-host",
    },
    processRecords: {
      coverageStart: START, coverageEnd: "2026-12-31T00:10:00.000Z",
      maxGapSeconds: 30, disturbances: [] as string[], unexplainedActivity: false,
    },
    soak: soak(600, 50),
    verdicts: { measurement: "pass", tier: "qualified" },
  };
}

describe("soak qualification verifier", () => {
  test("qualifies a complete Baseline record and a Smoke record without quiet-host inputs", () => {
    expect(verifySoakQualification(baselineRecord())).toEqual({
      tier: "baseline",
      measurement: { passed: true, failures: [] },
      tierVerdict: { passed: true, failures: [] },
      qualified: true,
    });
    const smoke = {
      schemaVersion: 1, kind: "lugas-soak-qualification", tier: "smoke",
      gitSha: SHA, bunVersion: "1.4.0", host: "intended-host", worktreeClean: true,
      soak: soak(60, 100), verdicts: { measurement: "pass", tier: "qualified" },
    };
    expect(verifySoakQualification(smoke).qualified).toBe(true);
  });

  test("S26 shape: passing measurement with contention and unqualified prerequisite never qualifies", () => {
    const record = baselineRecord();
    record.tier = "rc";
    record.soak = soak(3600, 50);
    record.processRecords = {
      coverageStart: START, coverageEnd: "2026-12-31T01:00:00.000Z",
      maxGapSeconds: 30, disturbances: ["competing dotnet/Chrome activity"],
      unexplainedActivity: true,
    };
    record.previousTier = {
      tier: "baseline", verdict: "not-qualified" as string, gitSha: SHA,
      bunVersion: "1.4.0", host: "intended-host",
    };
    const verdict = verifySoakQualification(record);
    expect(verdict.measurement.passed).toBe(true);
    expect(verdict.qualified).toBe(false);
    expect(verdict.tierVerdict.failures).toContain("previous-tier-not-qualified");
    expect(verdict.tierVerdict.failures).toContain("disturbance-recorded");
    expect(verdict.tierVerdict.failures).toContain("unexplained-activity");
    expect(verdict.tierVerdict.failures).toContain("claimed-tier-verdict-mismatch");
  });

  test("fails closed on missing quiet-host inputs, gaps and identity drift", () => {
    const record = baselineRecord() as Record<string, unknown>;
    delete record.reservation;
    delete record.goNoGo;
    const verdict = verifySoakQualification(record);
    expect(verdict.tierVerdict.failures).toContain("reservation-missing");
    expect(verdict.tierVerdict.failures).toContain("go-no-go-missing");
    expect(verdict.qualified).toBe(false);

    const drifted = baselineRecord();
    drifted.previousTier.gitSha = "f864aee7bb921a371224f0a1ea72a9a4945b50ca";
    drifted.processRecords.maxGapSeconds = 61;
    drifted.processRecords.coverageEnd = "2026-12-31T00:09:59.000Z";
    const drift = verifySoakQualification(drifted);
    expect(drift.tierVerdict.failures).toContain("previous-tier-sha-mismatch");
    expect(drift.tierVerdict.failures).toContain("process-records-gap-too-large");
    expect(drift.tierVerdict.failures).toContain("process-records-do-not-cover-run");
  });

  test("measurement failures are recomputed, not trusted from harness thresholds", () => {
    const record = baselineRecord();
    record.soak.latency.p99Ms = 50.01;
    record.soak.rss.peakBytes = record.soak.rss.startBytes + 192 * 1_048_576 + 1;
    record.soak.requests.attemptsByPath["/echo"] = 0;
    record.verdicts = { measurement: "fail", tier: "not-qualified" };
    const verdict = verifySoakQualification(record);
    expect(verdict.measurement.failures).toEqual(
      expect.arrayContaining(["p99-over-budget", "rss-over-bound", "path-not-exercised:/echo"]),
    );
    expect(verdict.qualified).toBe(false);
  });

  test("rejects malformed records and wrong tier parameters", () => {
    expect(verifySoakQualification(null).qualified).toBe(false);
    expect(verifySoakQualification({ tier: "baseline" }).tier).toBeNull();
    const record = baselineRecord();
    record.soak.config.durationSeconds = 60;
    record.soak.config.p99BudgetMs = 100;
    const verdict = verifySoakQualification(record);
    expect(verdict.measurement.failures).toContain("duration-mismatch");
    expect(verdict.measurement.failures).toContain("p99-budget-mismatch");
  });
});

const cli = [process.execPath, "run", `${import.meta.dir}/../../scripts/verify-soak-qualification.ts`];

test("CLI exits 0 only for a qualified record file", async () => {
  const path = `${import.meta.dir}/soak-qualification-fixture.json`;
  await Bun.write(path, JSON.stringify(baselineRecord()));
  try {
    const ok = Bun.spawnSync([...cli, path]);
    expect(ok.exitCode).toBe(0);
    expect(JSON.parse(ok.stdout.toString()).qualified).toBe(true);
    const bad = Bun.spawnSync([...cli, `${path}.missing`]);
    expect(bad.exitCode).toBe(2);
    expect(Bun.spawnSync(cli).exitCode).toBe(2);
  } finally {
    await Bun.file(path).delete();
  }
});
