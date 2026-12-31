import { describe, expect, test } from "bun:test";
import { verifySoakQualification } from "../../scripts/verify-soak-qualification";

const SHA = "9894bc6e2422300f9db80d18b3e44c714c4347d4";
const HOST = "intended-host";

function soak(startedAt: string, durationSeconds: number, p99BudgetMs: number) {
  return {
    schemaVersion: 1,
    kind: "lugas-soak-baseline",
    startedAt,
    runtime: { bunVersion: "1.4.0", platform: "linux", arch: "x64" },
    config: { durationSeconds, concurrency: 8, maxErrorRate: 0, p99BudgetMs },
    durationMs: durationSeconds * 1000 + 5,
    uptimeSeconds: durationSeconds + 3,
    throughputRps: 1000 * 1000 / (durationSeconds * 1000 + 5),
    requests: {
      attempted: 1000, expected: 1000, errors: 0, errorRate: 0,
      networkErrors: 0, unexpectedStatuses: 0,
      statuses: { "200": 900, "404": 100 },
      attemptsByPath: { "/health": 200, "/ready": 200, "/json": 400, "/missing": 100, "/echo": 100 },
    },
    latency: {
      method: "nearest-rank-histogram-upper-bound", samples: 1000,
      bucketWidthMs: 0.25, overflowAtMs: 1000, overflowSamples: 0,
      p50Ms: 0.25, p95Ms: 0.5, p99Ms: 0.5, maxMs: 1,
    },
    rss: { startBytes: 100 * 1_048_576, endBytes: 110 * 1_048_576, peakBytes: 120 * 1_048_576, intervalMs: 1000 },
    shutdown: {
      deadlineMs: 10_000,
      durationMs: 10,
      outcome: {
        connectionsClosed: true, trackedWorkCompleted: true, disposalCompleted: true,
        cooperated: true, deadlineExpired: false, disposalFailures: [],
      },
    },
    thresholds: { passed: true, failures: [] },
  };
}

function samples(startIso: string, durationSeconds: number) {
  const start = Date.parse(startIso);
  const out = [];
  for (let offset = 0; offset <= durationSeconds; offset += 30) {
    out.push({
      at: new Date(start + offset * 1000).toISOString(),
      processes: [
        { name: "bun soak-baseline", cpuPercent: 12.5 },
        { name: "init", cpuPercent: 0 },
        { name: "sshd", cpuPercent: 0.1 },
      ],
      exitedProcesses: [] as { name: string; cpuSeconds: number }[],
    });
  }
  out.push({
    at: new Date(start + durationSeconds * 1000 + 15).toISOString(),
    processes: [
      { name: "bun soak-baseline", cpuPercent: 12.5 },
      { name: "init", cpuPercent: 0 },
      { name: "sshd", cpuPercent: 0.1 },
    ],
    exitedProcesses: [] as { name: string; cpuSeconds: number }[],
  });
  return out;
}

function runReceipt(soakRecord: ReturnType<typeof soak>) {
  const stdout = JSON.stringify(soakRecord);
  const start = Date.parse(soakRecord.startedAt);
  return {
    command: "bun run scripts/soak-baseline.ts --concurrency 8",
    exitCode: 0, gitSha: SHA, host: HOST,
    startedAt: new Date(start).toISOString(),
    finishedAt: new Date(start + soakRecord.durationMs + soakRecord.shutdown.durationMs).toISOString(),
    stdout,
    stdoutSha256: new Bun.CryptoHasher("sha256").update(stdout).digest("hex"),
  };
}

function smokeRecord() {
  const soakRecord = soak("2026-12-30T23:50:00.000Z", 60, 100);
  return {
    schemaVersion: 1, kind: "lugas-soak-qualification", tier: "smoke",
    gitSha: SHA, bunVersion: "1.4.0", host: HOST, worktreeClean: true,
    runReceipt: runReceipt(soakRecord),
    soak: soakRecord,
    verdicts: { measurement: "pass", tier: "qualified" },
  };
}

function baselineRecord() {
  const start = "2026-12-31T00:00:00.000Z";
  const soakRecord = soak(start, 600, 50);
  return {
    schemaVersion: 1,
    kind: "lugas-soak-qualification",
    tier: "baseline",
    gitSha: SHA,
    bunVersion: "1.4.0",
    host: HOST,
    worktreeClean: true,
    runReceipt: runReceipt(soakRecord),
    reservation: {
      host: HOST, gitSha: SHA, bunVersion: "1.4.0",
      windowStart: "2026-12-30T23:00:00.000Z", windowEnd: "2026-12-31T02:00:00.000Z",
      recordedAt: "2026-12-30T22:55:00.000Z",
    },
    goNoGo: {
      recordedAt: "2026-12-30T23:59:00.000Z", competingLanesPaused: true,
      scheduledJobsPaused: true,
      ambientLoad: 0.1, processes: ["init", "sshd"],
    },
    previousTier: { record: smokeRecord() },
    processRecords: {
      coverageStart: start, coverageEnd: "2026-12-31T00:10:01.000Z", captureEnd: "2026-12-31T00:10:00.015Z",
      samples: samples(start, 600),
      disturbances: [] as string[], unexplainedActivity: false,
    },
    soak: soakRecord,
    verdicts: { measurement: "pass", tier: "qualified" },
  };
}

function rcRecord() {
  const start = "2026-12-31T00:20:00.000Z";
  const soakRecord = soak(start, 3600, 50);
  return {
    schemaVersion: 1,
    kind: "lugas-soak-qualification",
    tier: "rc",
    gitSha: SHA,
    bunVersion: "1.4.0",
    host: HOST,
    worktreeClean: true,
    runReceipt: runReceipt(soakRecord),
    reservation: {
      host: HOST, gitSha: SHA, bunVersion: "1.4.0",
      windowStart: "2026-12-30T23:00:00.000Z", windowEnd: "2026-12-31T02:00:00.000Z",
      recordedAt: "2026-12-30T22:55:00.000Z",
    },
    goNoGo: {
      recordedAt: "2026-12-31T00:19:00.000Z", competingLanesPaused: true,
      scheduledJobsPaused: true,
      ambientLoad: 0.1, processes: ["init", "sshd"],
    },
    previousTier: { record: baselineRecord() },
    processRecords: {
      coverageStart: start, coverageEnd: "2026-12-31T01:20:01.000Z", captureEnd: "2026-12-31T01:20:00.015Z",
      samples: samples(start, 3600),
      disturbances: [] as string[], unexplainedActivity: false,
    },
    soak: soakRecord,
    verdicts: { measurement: "pass", tier: "qualified" },
  };
}

describe("soak qualification verifier", () => {
  test("qualifies the full Smoke -> Baseline -> RC chain of embedded records", () => {
    expect(verifySoakQualification(smokeRecord()).qualified).toBe(true);
    expect(verifySoakQualification(baselineRecord())).toEqual({
      tier: "baseline",
      measurement: { passed: true, failures: [] },
      tierVerdict: { passed: true, failures: [] },
      qualified: true,
    });
    expect(verifySoakQualification(rcRecord()).qualified).toBe(true);
  });

  test("S26 shape: passing measurement with contention and unqualified prerequisite never qualifies", () => {
    const record = rcRecord();
    record.processRecords.disturbances = ["competing dotnet/Chrome activity"];
    record.processRecords.unexplainedActivity = true;
    record.previousTier.record.processRecords.disturbances = ["competing activity"];
    record.previousTier.record.verdicts = { measurement: "pass", tier: "not-qualified" };
    const verdict = verifySoakQualification(record);
    expect(verdict.measurement.passed).toBe(true);
    expect(verdict.qualified).toBe(false);
    expect(verdict.tierVerdict.failures).toContain("previous-tier-not-qualified");
    expect(verdict.tierVerdict.failures).toContain("disturbance-recorded");
    expect(verdict.tierVerdict.failures).toContain("unexplained-activity");
    expect(verdict.tierVerdict.failures).toContain("claimed-tier-verdict-mismatch");
  });

  test("measurement integrity: actual duration and workload counters are recomputed", () => {
    const short = baselineRecord();
    short.soak.durationMs = 599_000;
    short.verdicts = { measurement: "fail", tier: "not-qualified" };
    expect(verifySoakQualification(short).measurement.failures).toContain("actual-duration-short");

    const inconsistent = baselineRecord();
    inconsistent.soak.requests.statuses = { "200": 899, "404": 100 };
    inconsistent.soak.latency.samples = 999;
    inconsistent.verdicts = { measurement: "fail", tier: "not-qualified" };
    expect(verifySoakQualification(inconsistent).measurement.failures)
      .toContain("workload-counts-inconsistent");
  });

  test("prerequisite must be an embedded verified record completed before the run", () => {
    const assertionOnly = baselineRecord() as Record<string, unknown>;
    assertionOnly.previousTier = { tier: "smoke", verdict: "qualified" };
    expect(verifySoakQualification(assertionOnly).tierVerdict.failures)
      .toContain("previous-tier-record-missing");

    const late = baselineRecord();
    const lateSoak = soak("2026-12-31T00:00:30.000Z", 60, 100);
    late.previousTier.record.soak = lateSoak;
    late.previousTier.record.runReceipt = runReceipt(lateSoak);
    expect(verifySoakQualification(late).tierVerdict.failures)
      .toContain("previous-tier-not-completed-before-run");

    const drifted = baselineRecord();
    drifted.previousTier.record.gitSha = "f864aee7bb921a371224f0a1ea72a9a4945b50ca";
    expect(verifySoakQualification(drifted).tierVerdict.failures)
      .toContain("previous-tier-sha-mismatch");
  });

  test("process evidence: timestamped samples required, gap computed over the real interval", () => {
    const noSamples = baselineRecord();
    noSamples.processRecords.samples = [];
    expect(verifySoakQualification(noSamples).tierVerdict.failures)
      .toContain("process-samples-missing");

    const gapped = baselineRecord();
    gapped.processRecords.samples = gapped.processRecords.samples
      .filter((_, index) => index % 4 === 0);
    expect(verifySoakQualification(gapped).tierVerdict.failures)
      .toContain("process-records-gap-too-large");

    const truncated = baselineRecord();
    truncated.processRecords.samples = truncated.processRecords.samples.slice(0, -2);
    expect(verifySoakQualification(truncated).tierVerdict.failures)
      .toContain("process-records-gap-too-large");
  });

  test("fails closed on missing quiet-host inputs and missing verdicts", () => {
    const record = baselineRecord() as Record<string, unknown>;
    delete record.reservation;
    delete record.goNoGo;
    delete record.verdicts;
    const verdict = verifySoakQualification(record);
    expect(verdict.tierVerdict.failures).toContain("reservation-missing");
    expect(verdict.tierVerdict.failures).toContain("go-no-go-missing");
    expect(verdict.tierVerdict.failures).toContain("verdicts-missing");
    expect(verdict.qualified).toBe(false);
  });

  test("measurement failures are recomputed, not trusted from harness thresholds", () => {
    const record = baselineRecord();
    record.soak.latency.p99Ms = 50.01;
    record.soak.latency.maxMs = 51;
    record.soak.rss.peakBytes = record.soak.rss.startBytes + 192 * 1_048_576 + 1;
    record.soak.requests.attemptsByPath["/echo"] = 0;
    record.soak.requests.attemptsByPath["/json"] = 500;
    record.verdicts = { measurement: "fail", tier: "not-qualified" };
    const verdict = verifySoakQualification(record);
    expect(verdict.measurement.failures).toEqual(
      expect.arrayContaining(["p99-over-budget", "rss-over-bound", "path-not-exercised:/echo"]),
    );
    expect(verdict.qualified).toBe(false);
  });

  test("impossible numeric evidence and unbound runs are rejected", () => {
    const negative = baselineRecord();
    negative.soak.latency.p50Ms = -1;
    negative.soak.shutdown.durationMs = -5;
    negative.verdicts = { measurement: "fail", tier: "not-qualified" };
    const verdict = verifySoakQualification(negative);
    expect(verdict.measurement.failures).toContain("latency-percentiles-inconsistent");
    expect(verdict.measurement.failures).toContain("shutdown-drain");

    const extraKey = baselineRecord();
    extraKey.soak.requests.statuses = { "200": 900, "404": 100, "500": 0 } as never;
    extraKey.verdicts = { measurement: "fail", tier: "not-qualified" };
    expect(verifySoakQualification(extraKey).measurement.failures)
      .toContain("workload-counters-malformed");

    const unbound = baselineRecord() as Record<string, unknown>;
    delete unbound.runReceipt;
    expect(verifySoakQualification(unbound).tierVerdict.failures)
      .toContain("run-receipt-missing");

    const namesOnly = baselineRecord();
    namesOnly.processRecords.samples = namesOnly.processRecords.samples.map(
      (sample) => ({ at: sample.at, processes: ["init"], exitedProcesses: [] }),
    ) as never;
    expect(verifySoakQualification(namesOnly).tierVerdict.failures)
      .toContain("process-samples-malformed");
  });

  test("stdout digest is recomputed and captureEnd binds reservation and chronology", () => {
    const forged = baselineRecord();
    forged.runReceipt.stdoutSha256 = "b".repeat(64);
    expect(verifySoakQualification(forged).tierVerdict.failures)
      .toContain("run-receipt-stdout-digest-mismatch");

    const overrun = baselineRecord();
    overrun.processRecords.captureEnd = "2026-12-31T02:00:01.000Z";
    overrun.processRecords.coverageEnd = "2026-12-31T02:00:02.000Z";
    overrun.runReceipt.finishedAt = "2026-12-31T02:00:01.000Z";
    expect(verifySoakQualification(overrun).tierVerdict.failures)
      .toContain("reservation-window-does-not-cover-run");
  });

  test("one authoritative interval binds receipt, capture, reservation and Smoke", () => {
    const lateReceipt = baselineRecord();
    lateReceipt.runReceipt.finishedAt = "2026-12-31T02:00:01.000Z";
    const late = verifySoakQualification(lateReceipt);
    expect(late.tierVerdict.failures).toContain("process-capture-ends-before-receipt-finish");
    expect(late.tierVerdict.failures).toContain("reservation-window-does-not-cover-run");

    const shortSmoke = smokeRecord();
    shortSmoke.runReceipt.finishedAt = shortSmoke.soak.startedAt;
    expect(verifySoakQualification(shortSmoke).tierVerdict.failures)
      .toContain("run-receipt-shorter-than-run");
  });

  test("protocol order: reservation recorded first, fresh go/no-go, scheduled jobs paused", () => {
    const unpaused = baselineRecord();
    unpaused.goNoGo.scheduledJobsPaused = false;
    expect(verifySoakQualification(unpaused).tierVerdict.failures)
      .toContain("scheduled-jobs-not-paused");

    const missing = baselineRecord() as { goNoGo: Record<string, unknown> };
    delete missing.goNoGo.scheduledJobsPaused;
    expect(verifySoakQualification(missing).tierVerdict.failures)
      .toContain("scheduled-jobs-not-paused");

    const stale = baselineRecord();
    stale.goNoGo.recordedAt = "2026-12-30T23:29:59.000Z";
    expect(verifySoakQualification(stale).tierVerdict.failures)
      .toContain("go-no-go-stale");

    const boundary = baselineRecord();
    const earlySmoke = soak("2026-12-30T23:20:00.000Z", 60, 100);
    boundary.previousTier.record.soak = earlySmoke;
    boundary.previousTier.record.runReceipt = runReceipt(earlySmoke);
    boundary.goNoGo.recordedAt = "2026-12-30T23:30:00.000Z";
    expect(verifySoakQualification(boundary).qualified).toBe(true);

    const backfilled = baselineRecord();
    backfilled.reservation.recordedAt = "2026-12-31T00:00:01.000Z";
    expect(verifySoakQualification(backfilled).tierVerdict.failures)
      .toContain("reservation-not-recorded-before-run");

    const unrecorded = baselineRecord() as { reservation: Record<string, unknown> };
    delete unrecorded.reservation.recordedAt;
    expect(verifySoakQualification(unrecorded).tierVerdict.failures)
      .toContain("reservation-not-recorded-before-run");

    const duringPrevious = baselineRecord();
    duringPrevious.goNoGo.recordedAt = "2026-12-30T23:50:30.000Z";
    expect(verifySoakQualification(duringPrevious).tierVerdict.failures)
      .toContain("go-no-go-stale");

    const outOfOrder = baselineRecord();
    outOfOrder.reservation.recordedAt = "2026-12-30T23:59:30.000Z";
    expect(verifySoakQualification(outOfOrder).tierVerdict.failures)
      .toContain("go-no-go-stale");

    const equalReservation = baselineRecord();
    equalReservation.reservation.recordedAt = equalReservation.goNoGo.recordedAt;
    expect(verifySoakQualification(equalReservation).tierVerdict.failures)
      .toContain("go-no-go-stale");

    const equalPreviousFinish = baselineRecord();
    equalPreviousFinish.goNoGo.recordedAt = "2026-12-30T23:51:00.015Z";
    expect(verifySoakQualification(equalPreviousFinish).tierVerdict.failures)
      .toContain("go-no-go-stale");
  });

  test("workload mix is the deterministic harness cycle, not a chosen proportion", () => {
    // Totals, statuses and samples stay consistent; only the mix is
    // skewed away from POST /echo toward /json, which the harness
    // dispatch cycle cannot produce.
    const skewed = baselineRecord();
    skewed.soak.requests.attemptsByPath["/echo"] = 1;
    skewed.soak.requests.attemptsByPath["/json"] = 499;
    skewed.runReceipt = runReceipt(skewed.soak);
    skewed.verdicts = { measurement: "fail", tier: "not-qualified" };
    const verdict = verifySoakQualification(skewed);
    expect(verdict.measurement.failures).toContain("workload-mix-inconsistent");
    expect(verdict.qualified).toBe(false);

    // A non-multiple total follows the cycle remainder exactly: the
    // 1001st dispatched request is slot 0 (/health).
    const remainder = baselineRecord();
    remainder.soak.requests.attempted = 1001;
    remainder.soak.requests.expected = 1001;
    remainder.soak.requests.statuses = { "200": 901, "404": 100 };
    remainder.soak.requests.attemptsByPath["/health"] = 201;
    remainder.soak.latency.samples = 1001;
    remainder.soak.throughputRps = 1001 * 1000 / remainder.soak.durationMs;
    remainder.runReceipt = runReceipt(remainder.soak);
    expect(verifySoakQualification(remainder).qualified).toBe(true);
  });

  test("timestamps must be ISO-8601 with an explicit offset; go/no-go names processes", () => {
    const offsetLess = baselineRecord();
    offsetLess.goNoGo.recordedAt = "2026-12-30T23:59:00";
    expect(verifySoakQualification(offsetLess).tierVerdict.failures)
      .toContain("go-no-go-not-before-run");

    const locale = baselineRecord();
    locale.soak.startedAt = "12/31/2026, 12:00:00 AM";
    expect(verifySoakQualification(locale).tierVerdict.failures)
      .toContain("started-at-missing");

    const empty = baselineRecord();
    empty.goNoGo.processes = [];
    expect(verifySoakQualification(empty).tierVerdict.failures)
      .toContain("ambient-processes-not-recorded");

    const offset = baselineRecord();
    offset.goNoGo.recordedAt = "2026-12-31T06:59:00+07:00";
    expect(verifySoakQualification(offset).qualified).toBe(true);
  });

  test("timestamps must be real calendar instants, not Date.parse-normalized", () => {
    const impossible = [
      "2026-02-30T00:00:00.000Z", // February 30 never occurs
      "2026-02-29T00:00:00.000Z", // 2026 is not a leap year
      "2100-02-29T00:00:00.000Z", // century year, not divisible by 400
      "2026-04-31T00:00:00.000Z", // April has 30 days
      "2026-00-15T00:00:00.000Z", // month 00
      "2026-13-15T00:00:00.000Z", // month 13
      "2026-01-00T00:00:00.000Z", // day 00
      "2026-01-32T00:00:00.000Z", // day 32
      "2026-01-01T24:00:00.000Z", // hour 24 is not an emitted instant
      "2026-01-01T00:60:00.000Z", // minute 60
      "2026-01-01T00:00:60.000Z", // second 60 (no leap-second emission)
      "2026-01-01T00:00:00+24:00", // offset hour out of range
      "2026-01-01T00:00:00+07:60", // offset minute out of range
    ];
    for (const startedAt of impossible) {
      const record = baselineRecord();
      record.soak.startedAt = startedAt;
      expect(verifySoakQualification(record).tierVerdict.failures)
        .toContain("started-at-missing");
    }

    const badGoNoGo = baselineRecord();
    badGoNoGo.goNoGo.recordedAt = "2026-02-30T23:59:00.000Z";
    expect(verifySoakQualification(badGoNoGo).tierVerdict.failures)
      .toContain("go-no-go-not-before-run");

    // Real boundary instants parse (other chronology failures may
    // apply, but the timestamp itself is accepted as evidence).
    const real = [
      "2028-02-29T00:00:00.000Z", // leap year
      "2000-02-29T00:00:00.000Z", // divisible by 400
      "2026-02-28T23:59:59.999Z",
      "2026-04-30T00:00:00.000Z",
      "2026-12-31T23:59:59+07:00",
    ];
    for (const startedAt of real) {
      const record = baselineRecord();
      record.soak.startedAt = startedAt;
      expect(verifySoakQualification(record).tierVerdict.failures)
        .not.toContain("started-at-missing");
    }
  });

  test("actual duration cannot overrun the tier window and dilute the workload", () => {
    // Workers dispatch only before the deadline and each request
    // settles or aborts within the harness 2 s request timeout, so a
    // load window ending exactly at that bound is genuine evidence.
    const boundary = smokeRecord();
    boundary.soak.durationMs = 62_000;
    boundary.soak.throughputRps = 1000 * 1000 / boundary.soak.durationMs;
    boundary.runReceipt = runReceipt(boundary.soak);
    expect(verifySoakQualification(boundary).qualified).toBe(true);

    const overrun = smokeRecord();
    overrun.soak.durationMs = 62_001;
    overrun.soak.throughputRps = 1000 * 1000 / overrun.soak.durationMs;
    overrun.runReceipt = runReceipt(overrun.soak);
    overrun.verdicts = { measurement: "fail", tier: "not-qualified" };
    expect(verifySoakQualification(overrun).measurement.failures)
      .toContain("actual-duration-overrun");
    expect(verifySoakQualification(overrun).qualified).toBe(false);

    // The same attempted total spread over ten tier windows is not a
    // Smoke run, however consistent the recomputed throughput is.
    const diluted = smokeRecord();
    diluted.soak.durationMs = 600_005;
    diluted.soak.throughputRps = 1000 * 1000 / diluted.soak.durationMs;
    diluted.runReceipt = runReceipt(diluted.soak);
    diluted.verdicts = { measurement: "fail", tier: "not-qualified" };
    expect(verifySoakQualification(diluted).measurement.failures)
      .toContain("actual-duration-overrun");
  });

  test("latency histogram shape is bound to the harness emission", () => {
    // Overflow samples exist exactly when the max reaches the
    // 1,000 ms overflow bucket; a large overflow count beside a
    // 1 ms max (and a small p99) is not a harness record.
    const phantomOverflow = baselineRecord();
    phantomOverflow.soak.latency.overflowSamples = 500;
    phantomOverflow.runReceipt = runReceipt(phantomOverflow.soak);
    phantomOverflow.verdicts = { measurement: "fail", tier: "not-qualified" };
    expect(verifySoakQualification(phantomOverflow).measurement.failures)
      .toContain("latency-shape-inconsistent");
    expect(verifySoakQualification(phantomOverflow).qualified).toBe(false);

    // 20 overflow samples in 1,000 put the p99 nearest rank (990)
    // past the 980 non-overflow samples, so p99 must report the
    // exact max; keeping p99 at 0.5 ms hides the overflow tail.
    const hiddenTail = baselineRecord();
    hiddenTail.soak.latency.overflowSamples = 20;
    hiddenTail.soak.latency.maxMs = 1500;
    hiddenTail.runReceipt = runReceipt(hiddenTail.soak);
    hiddenTail.verdicts = { measurement: "fail", tier: "not-qualified" };
    expect(verifySoakQualification(hiddenTail).measurement.failures)
      .toContain("latency-shape-inconsistent");

    // Method/bucket constants and bucket-upper-bound percentiles:
    // 0.3 ms is neither a 0.25 ms bucket bound nor the exact max.
    for (const mutate of [
      (r: ReturnType<typeof baselineRecord>) => { r.soak.latency.method = "exact"; },
      (r: ReturnType<typeof baselineRecord>) => { r.soak.latency.bucketWidthMs = 1; },
      (r: ReturnType<typeof baselineRecord>) => { r.soak.latency.overflowAtMs = 500; },
      (r: ReturnType<typeof baselineRecord>) => { r.soak.latency.overflowSamples = -1; },
      (r: ReturnType<typeof baselineRecord>) => { r.soak.latency.p50Ms = 0.3; },
    ]) {
      const record = baselineRecord();
      mutate(record);
      record.runReceipt = runReceipt(record.soak);
      record.verdicts = { measurement: "fail", tier: "not-qualified" };
      expect(verifySoakQualification(record).measurement.failures)
        .toContain("latency-shape-inconsistent");
    }

    // Boundary: one sample exactly at the 1,000 ms overflow edge
    // leaves the p99 rank in regular buckets, so a small p99 with
    // overflowSamples 1 and maxMs 1000 is genuine shape.
    const edge = baselineRecord();
    edge.soak.latency.overflowSamples = 1;
    edge.soak.latency.maxMs = 1000;
    edge.runReceipt = runReceipt(edge.soak);
    expect(verifySoakQualification(edge).qualified).toBe(true);
  });

  test("harness constants and process uptime are bound", () => {
    for (const mutate of [
      (r: ReturnType<typeof baselineRecord>) => { r.soak.rss.intervalMs = 5000; },
      (r: ReturnType<typeof baselineRecord>) => { r.soak.shutdown.deadlineMs = 60_000; },
      (r: ReturnType<typeof baselineRecord>) => { r.soak.uptimeSeconds = 10; },
      // Uptime binds the actual load + shutdown, not only the
      // configured tier: the floor is the 600.005 s load window
      // plus its 10 ms shutdown (600.015 s), already inside uptime
      // together with startup/readiness.
      (r: ReturnType<typeof baselineRecord>) => { r.soak.uptimeSeconds = 600.009; },
    ]) {
      const record = baselineRecord();
      mutate(record);
      record.runReceipt = runReceipt(record.soak);
      record.verdicts = { measurement: "fail", tier: "not-qualified" };
      expect(verifySoakQualification(record).measurement.failures)
        .toContain("harness-shape-inconsistent");
      expect(verifySoakQualification(record).qualified).toBe(false);
    }
  });

  test("uptime covers the actual overrun window plus shutdown", () => {
    // A valid 62 s Smoke boundary window needs a process that lived
    // through 62,000 ms load + 10 ms shutdown; 61 s uptime (above
    // the 60 s tier, below the actual measurement) is impossible.
    const impossible = smokeRecord();
    impossible.soak.durationMs = 62_000;
    impossible.soak.throughputRps = 1000 * 1000 / impossible.soak.durationMs;
    impossible.soak.uptimeSeconds = 61;
    impossible.runReceipt = runReceipt(impossible.soak);
    impossible.verdicts = { measurement: "fail", tier: "not-qualified" };
    expect(verifySoakQualification(impossible).measurement.failures)
      .toContain("harness-shape-inconsistent");
    expect(verifySoakQualification(impossible).qualified).toBe(false);

    const exact = smokeRecord();
    exact.soak.durationMs = 62_000;
    exact.soak.throughputRps = 1000 * 1000 / exact.soak.durationMs;
    exact.soak.uptimeSeconds = 62.01;
    exact.runReceipt = runReceipt(exact.soak);
    expect(verifySoakQualification(exact).qualified).toBe(true);
  });

  test("exact harness key shape: extra keys are not unmodified stdout", () => {
    // scripts/soak-baseline.ts emits a fixed schemaVersion-1 shape;
    // a smuggled verdict/waiver/note key at any level must fail
    // closed even when every known field is consistent and the
    // receipt digest is recomputed over the mutated stdout.
    for (const mutate of [
      (s: Record<string, unknown>) => { s.qualified = true; },
      (s: Record<string, unknown>) => {
        (s.runtime as Record<string, unknown>).bunVersionNote = "forged";
      },
      (s: Record<string, unknown>) => {
        (s.config as Record<string, unknown>).extraWorkload = "skipped";
      },
      (s: Record<string, unknown>) => {
        (s.requests as Record<string, unknown>).retries = 999;
      },
      (s: Record<string, unknown>) => {
        (s.latency as Record<string, unknown>).p999Ms = 9999;
      },
      (s: Record<string, unknown>) => {
        (s.rss as Record<string, unknown>).peakNote = "ignore";
      },
      (s: Record<string, unknown>) => {
        (s.shutdown as Record<string, unknown>).forced = true;
      },
      (s: Record<string, unknown>) => {
        const shutdown = s.shutdown as Record<string, unknown>;
        (shutdown.outcome as Record<string, unknown>).forced = true;
      },
      (s: Record<string, unknown>) => {
        (s.thresholds as Record<string, unknown>).waivedBy = "operator";
      },
      // A missing nested key is shape drift too.
      (s: Record<string, unknown>) => {
        delete (s.latency as Record<string, unknown>).samples;
      },
    ]) {
      const record = baselineRecord();
      mutate(record.soak as unknown as Record<string, unknown>);
      record.runReceipt = runReceipt(record.soak);
      record.verdicts = { measurement: "fail", tier: "not-qualified" };
      expect(verifySoakQualification(record).measurement.failures)
        .toContain("soak-shape-inconsistent");
      expect(verifySoakQualification(record).qualified).toBe(false);
    }
    // The genuine shape still qualifies (full chain test above), and
    // a null shutdown outcome stays a drain failure, not shape drift.
    const nullOutcome = baselineRecord();
    (nullOutcome.soak.shutdown as { outcome: unknown }).outcome = null;
    nullOutcome.runReceipt = runReceipt(nullOutcome.soak);
    nullOutcome.verdicts = { measurement: "fail", tier: "not-qualified" };
    const verdict = verifySoakQualification(nullOutcome);
    expect(verdict.measurement.failures).toContain("shutdown-drain");
    expect(verdict.measurement.failures).not.toContain("soak-shape-inconsistent");
  });

  test("runtime identity binds Bun version format and platform/arch values", () => {
    // Runtime identity is harness-emitted (Bun.version,
    // process.platform, process.arch). Before this binding a Smoke
    // record repeating "banana" consistently in the envelope and the
    // soak object, with platform/arch "banana-os"/"banana-arch" and
    // the receipt recomputed, verified qualified: true.
    for (const mutate of [
      (r: ReturnType<typeof smokeRecord>) => {
        r.bunVersion = "banana";
        r.soak.runtime.bunVersion = "banana";
      },
      (r: ReturnType<typeof smokeRecord>) => {
        r.bunVersion = "v1.4.0";
        r.soak.runtime.bunVersion = "v1.4.0";
      },
      (r: ReturnType<typeof smokeRecord>) => {
        r.bunVersion = "1.4";
        r.soak.runtime.bunVersion = "1.4";
      },
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.platform = "banana-os"; },
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.platform = "windows"; },
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.arch = "banana-arch"; },
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.arch = "x86_64"; },
      // Node-style identities Bun never ships, and unsupported
      // platform/arch combinations, fail closed too.
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.platform = "aix"; },
      // Inherited-property names must miss the target lookup and
      // return a structured verdict, never throw.
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.platform = "__proto__"; },
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.platform = "constructor"; },
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.platform = "toString"; },
      (r: ReturnType<typeof smokeRecord>) => { r.soak.runtime.arch = "s390x"; },
      (r: ReturnType<typeof smokeRecord>) => {
        r.soak.runtime.platform = "darwin";
        r.soak.runtime.arch = "ia32";
      },
      // Outside the supported Bun range (>=1.4.0 <1.6.0).
      (r: ReturnType<typeof smokeRecord>) => {
        r.bunVersion = "1.3.14";
        r.soak.runtime.bunVersion = "1.3.14";
      },
      (r: ReturnType<typeof smokeRecord>) => {
        r.bunVersion = "1.6.0";
        r.soak.runtime.bunVersion = "1.6.0";
      },
      (r: ReturnType<typeof smokeRecord>) => {
        r.bunVersion = "9.9.9";
        r.soak.runtime.bunVersion = "9.9.9";
      },
    ]) {
      const record = smokeRecord();
      mutate(record);
      record.runReceipt = runReceipt(record.soak);
      record.verdicts = { measurement: "fail", tier: "not-qualified" };
      expect(verifySoakQualification(record).qualified).toBe(false);
    }
    const banana = smokeRecord();
    banana.bunVersion = "banana";
    banana.soak.runtime.bunVersion = "banana";
    banana.soak.runtime.platform = "banana-os";
    banana.soak.runtime.arch = "banana-arch";
    banana.runReceipt = runReceipt(banana.soak);
    banana.verdicts = { measurement: "fail", tier: "not-qualified" };
    const verdict = verifySoakQualification(banana);
    expect(verdict.measurement.failures).toContain("runtime-identity-missing");
    expect(verdict.tierVerdict.failures).toContain("bun-version-not-pinned");
    // Genuine shapes still qualify: stable and canary Bun versions,
    // and the platform/arch values process actually emits.
    for (const [bunVersion, platform, arch] of [
      ["1.5.0", "linux", "arm64"],
      ["1.5.0-canary.1+abc123", "darwin", "arm64"],
      ["1.4.0", "win32", "x64"],
      ["1.4.0", "freebsd", "arm64"],
      ["1.5.0", "android", "arm64"],
    ] as const) {
      const record = smokeRecord();
      record.bunVersion = bunVersion;
      record.soak.runtime = { bunVersion, platform, arch };
      record.runReceipt = runReceipt(record.soak);
      expect(verifySoakQualification(record).qualified).toBe(true);
    }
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

test("CLI exits 0 only for a qualified record, 1 for valid-but-unqualified, 2 for unreadable", async () => {
  const path = `${import.meta.dir}/soak-qualification-fixture.json`;
  try {
    await Bun.write(path, JSON.stringify(baselineRecord()));
    const ok = Bun.spawnSync([...cli, path]);
    expect(ok.exitCode).toBe(0);
    expect(JSON.parse(ok.stdout.toString()).qualified).toBe(true);

    const unqualified = baselineRecord();
    unqualified.processRecords.disturbances = ["competing activity"];
    unqualified.verdicts = { measurement: "pass", tier: "not-qualified" };
    await Bun.write(path, JSON.stringify(unqualified));
    const no = Bun.spawnSync([...cli, path]);
    expect(no.exitCode).toBe(1);
    expect(JSON.parse(no.stdout.toString()).qualified).toBe(false);

    expect(Bun.spawnSync([...cli, `${path}.missing`]).exitCode).toBe(2);
    expect(Bun.spawnSync(cli).exitCode).toBe(2);
  } finally {
    await Bun.file(path).delete();
  }
});
