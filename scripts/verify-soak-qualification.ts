/**
 * Fail-closed audit of one soak tier record against the quiet-host
 * qualification protocol in docs/operational-baseline.md.
 *
 * The harness (scripts/soak-baseline.ts) proves only the measurement.
 * This verifier recomputes the measurement verdict from the unmodified
 * harness stdout object and separately checks the tier verdict inputs:
 * pinned SHA/Bun/host, reservation, go/no-go, full-window process
 * records, and the qualified previous tier. A record qualifies only
 * when both verdicts pass and any claimed verdicts match the recomputed
 * ones. It never relaxes a threshold and defines no load-average cutoff.
 */

export type SoakTier = "smoke" | "baseline" | "rc";

export type TierSpec = {
  durationSeconds: number;
  p99BudgetMs: number;
  previousTier: SoakTier | null;
  quietHost: boolean;
};

export const TIER_SPECS: Record<SoakTier, TierSpec> = {
  smoke: { durationSeconds: 60, p99BudgetMs: 100, previousTier: null, quietHost: false },
  baseline: { durationSeconds: 600, p99BudgetMs: 50, previousTier: "smoke", quietHost: true },
  rc: { durationSeconds: 3600, p99BudgetMs: 50, previousTier: "baseline", quietHost: true },
};

const CONCURRENCY = 8;
const MIB = 1_048_576;
const RSS_END_BOUND = 128 * MIB;
const RSS_PEAK_BOUND = 192 * MIB;
const DRAIN_DEADLINE_MS = 10_000;
const LATENCY_BUCKET_WIDTH_MS = 0.25;
const LATENCY_OVERFLOW_MS = 1_000;
const RSS_INTERVAL_MS = 1_000;
/**
 * Explicit fail-closed qualification policy, shared with the harness
 * (`scripts/soak-baseline.ts` imports this bound so its reported
 * thresholds classify overrun exactly as this verifier does).
 * Workers dispatch only before the tier deadline and each request is
 * aborted at the harness 2 s request timeout, so a load window ending
 * within the timeout after the deadline is the expected genuine
 * shape. The timeout is not a hard wall-clock bound — OS/JS
 * scheduling can delay settlement or the `durationMs` measurement
 * past it — so this is a policy bound, not a harness invariant: a
 * scheduling-delayed genuine run over the bound fails closed by
 * design, because its window is not clean tier evidence and the
 * attempted total is diluted over it. Shutdown is recorded and
 * bounded separately.
 */
export const MAX_LOAD_OVERRUN_MS = 2_000;
/** Process records sample at roughly the 30 s load cadence; allow one missed sample. */
const MAX_PROCESS_GAP_SECONDS = 60;
/**
 * The protocol records the go/no-go "immediately before" the tier: its
 * ambient load/process snapshot is the baseline condition, so a snapshot
 * older than this setup allowance is stale evidence, not a go/no-go.
 */
const MAX_GO_NO_GO_AGE_MS = 30 * 60_000;
const PATHS = ["/health", "/ready", "/json", "/missing", "/echo"] as const;
/**
 * The harness dispatch cycle (`MIX` in scripts/soak-baseline.ts): each
 * dispatched request takes the next slot, so the per-path attempt counts
 * are a deterministic function of the attempted total, not a proportion
 * the record may choose. A record that skips the POST /echo or /json
 * work by skewing the mix is not the tier workload.
 */
const MIX = [
  "/health", "/json", "/ready", "/json", "/missing",
  "/json", "/health", "/echo", "/ready", "/json",
] as const;

function expectedAttempts(path: string, attempted: number): number {
  const cycles = Math.floor(attempted / MIX.length);
  const remainder = attempted % MIX.length;
  let count = cycles * MIX.filter((slot) => slot === path).length;
  for (let i = 0; i < remainder; i += 1) if (MIX[i] === path) count += 1;
  return count;
}

export type QualificationVerdict = {
  tier: SoakTier | null;
  measurement: { passed: boolean; failures: string[] };
  tierVerdict: { passed: boolean; failures: string[] };
  qualified: boolean;
};

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Record timestamps are ISO-8601 with an explicit offset (`Z` or
 * `+hh:mm`), as emitted by `Date.toISOString()`. Anything else is not
 * evidence: `Date.parse` also accepts locale strings and offset-less
 * times, whose meaning depends on the verifier host's timezone, so a
 * chronology check could pass or fail on where the audit runs.
 * Calendar fields must also exist: `Date.parse` silently normalizes
 * impossible dates (2026-02-30 becomes 2026-03-02), so a record could
 * claim an instant that never occurred and still pass chronology.
 * Every field is range-checked here, engine-independently, before
 * `Date.parse` converts the validated string.
 */
const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/;

function parseTime(value: unknown): number | null {
  if (!isNonEmptyString(value)) return null;
  const match = ISO_TIME.exec(value);
  if (!match) return null;
  // Groups 1-6 always participate; 7-8 only for a numeric offset.
  const field = (index: number): number => Number(match[index]);
  const year = field(1);
  const month = field(2);
  const day = field(3);
  if (month < 1 || month > 12 || field(4) > 23 || field(5) > 59 || field(6) > 59) return null;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth =
    [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  if (day < 1 || day > daysInMonth) return null;
  if (match[7] !== undefined && (field(7) > 23 || field(8) > 59)) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function isSha(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
}

/**
 * `Bun.version` is a semver string (e.g. "1.5.0", canary builds carry a
 * prerelease/build suffix), and Lugas supports stable Bun
 * `>=1.4.0 <1.6.0` (CHANGELOG), so a qualification record pins a
 * version in that range. Anything else — "banana", "v1.5.0", "1.5",
 * or an unsupported release line — is not a version this protocol
 * qualifies, however consistently the envelope repeats it.
 */
function isBunVersion(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
    .exec(value);
  return match !== null && match[1] === "1"
    && (match[2] === "4" || match[2] === "5");
}

/**
 * Native targets Bun actually ships for the supported 1.4/1.5 lines:
 * Linux, macOS and Windows on x64/arm64, FreeBSD x64/arm64 (since
 * 1.3.14) and experimental Android x64/arm64. Node-style identities
 * Bun never emits (`aix`, `s390x`, `ia32`, ...) and unsupported
 * platform/arch combinations are not evidence of a Bun run.
 */
// A Map, not a plain object: a malformed platform string such as
// "__proto__" or "constructor" must miss the lookup and fail with a
// structured verdict, never resolve through inherited properties.
const RUNTIME_TARGETS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["linux", new Set(["x64", "arm64"])],
  ["darwin", new Set(["x64", "arm64"])],
  ["win32", new Set(["x64", "arm64"])],
  ["freebsd", new Set(["x64", "arm64"])],
  ["android", new Set(["x64", "arm64"])],
]);

/** Exact key set, as already required for statuses/attemptsByPath. */
function hasExactKeys(value: unknown, keys: readonly string[]): boolean {
  return isObj(value)
    && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}

/** Key-sorted JSON so parsed stdout can be compared to the embedded soak. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObj(value)) {
    const entries = Object.keys(value).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Recompute the measurement verdict from the harness stdout object alone. */
function measurementFailures(tier: SoakTier, soak: unknown): string[] {
  const spec = TIER_SPECS[tier];
  if (!isObj(soak)) return ["soak-record-missing"];
  const failures: string[] = [];
  if (soak.schemaVersion !== 1 || soak.kind !== "lugas-soak-baseline") {
    failures.push("soak-record-kind");
  }
  // The embedded soak claims to be unmodified harness stdout
  // (schemaVersion 1), so it carries exactly the keys
  // scripts/soak-baseline.ts emits — top level and every nested
  // object. An extra key (a smuggled verdict, waiver, or note the
  // harness never wrote) is not harness evidence, however consistent
  // the known fields are; a missing key is shape drift too. The one
  // genuine non-object is shutdown.outcome: null when shutdown threw,
  // which already fails the drain check below.
  const soakShutdown = isObj(soak.shutdown) ? soak.shutdown : {};
  if (!hasExactKeys(soak, ["schemaVersion", "kind", "startedAt", "runtime",
      "config", "durationMs", "uptimeSeconds", "requests", "throughputRps",
      "latency", "rss", "shutdown", "thresholds"])
    || !hasExactKeys(soak.runtime, ["bunVersion", "platform", "arch"])
    || !hasExactKeys(soak.config,
      ["durationSeconds", "concurrency", "maxErrorRate", "p99BudgetMs"])
    || !hasExactKeys(soak.requests, ["attempted", "expected", "errors",
      "errorRate", "networkErrors", "unexpectedStatuses", "statuses",
      "attemptsByPath"])
    || !hasExactKeys(soak.latency, ["method", "samples", "bucketWidthMs",
      "overflowAtMs", "overflowSamples", "p50Ms", "p95Ms", "p99Ms", "maxMs"])
    || !hasExactKeys(soak.rss,
      ["startBytes", "endBytes", "peakBytes", "intervalMs"])
    || !hasExactKeys(soak.shutdown, ["deadlineMs", "durationMs", "outcome"])
    || !(soakShutdown.outcome === null || hasExactKeys(soakShutdown.outcome,
      ["connectionsClosed", "trackedWorkCompleted", "disposalCompleted",
        "cooperated", "deadlineExpired", "disposalFailures"]))
    || !hasExactKeys(soak.thresholds, ["passed", "failures"])) {
    failures.push("soak-shape-inconsistent");
  }
  const config = isObj(soak.config) ? soak.config : {};
  if (config.durationSeconds !== spec.durationSeconds) failures.push("duration-mismatch");
  if (config.concurrency !== CONCURRENCY) failures.push("concurrency-mismatch");
  if (config.maxErrorRate !== 0) failures.push("error-rate-budget-mismatch");
  if (config.p99BudgetMs !== spec.p99BudgetMs) failures.push("p99-budget-mismatch");

  const requests = isObj(soak.requests) ? soak.requests : {};
  if (!isNum(requests.attempted) || requests.attempted <= 0) failures.push("no-request-samples");
  if (requests.errors !== 0 || requests.errorRate !== 0
    || requests.networkErrors !== 0 || requests.unexpectedStatuses !== 0) {
    failures.push("request-errors");
  }
  const attemptsByPath = isObj(requests.attemptsByPath) ? requests.attemptsByPath : {};
  for (const path of PATHS) {
    const attempts = attemptsByPath[path];
    if (!isNum(attempts) || attempts <= 0) {
      failures.push(`path-not-exercised:${path}`);
    }
  }

  // Actual elapsed time, not only the configured duration: the harness
  // load window plus settling must cover the whole tier duration.
  if (!isNum(soak.durationMs) || soak.durationMs < spec.durationSeconds * 1000) {
    failures.push("actual-duration-short");
  }
  if (isNum(soak.durationMs)
    && soak.durationMs > spec.durationSeconds * 1000 + MAX_LOAD_OVERRUN_MS) {
    failures.push("actual-duration-overrun");
  }
  if (parseTime(soak.startedAt) === null) failures.push("started-at-missing");
  const runtime = isObj(soak.runtime) ? soak.runtime : {};
  // Runtime identity is harness-emitted (`Bun.version`,
  // `process.platform`, `process.arch`), so bind the values those APIs
  // can produce, not just non-empty strings: a record repeating
  // "banana" consistently in the envelope and the soak object is not
  // evidence of any Bun run.
  if (!isBunVersion(runtime.bunVersion)
    || typeof runtime.platform !== "string" || typeof runtime.arch !== "string"
    || !(RUNTIME_TARGETS.get(runtime.platform)?.has(runtime.arch) ?? false)) {
    failures.push("runtime-identity-missing");
  }
  // Workload counters must be internally consistent, not just positive:
  // samples = attempted = expected = sum(statuses) = sum(attemptsByPath).
  const statuses = isObj(requests.statuses) ? requests.statuses : {};
  const statusTotal = Object.values(statuses)
    .reduce<number>((sum, count) => sum + (isNum(count) ? count : Number.NaN), 0);
  const pathTotal = PATHS.reduce<number>((sum, path) => {
    const attempts = attemptsByPath[path];
    return sum + (isNum(attempts) ? attempts : Number.NaN);
  }, 0);
  const latencySamples = isObj(soak.latency) ? soak.latency.samples : undefined;
  if (!Number.isInteger(requests.attempted) || requests.expected !== requests.attempted
    || latencySamples !== requests.attempted || statusTotal !== requests.attempted
    || pathTotal !== requests.attempted
    || statuses["404"] !== attemptsByPath["/missing"]
    || !isNum(statuses["200"]) || !isNum(attemptsByPath["/missing"])
    || statuses["200"] !== (requests.attempted as number) - attemptsByPath["/missing"]) {
    failures.push("workload-counts-inconsistent");
  }

  const latency = isObj(soak.latency) ? soak.latency : {};
  if (!isNum(latency.p99Ms) || latency.p99Ms < 0 || latency.p99Ms > spec.p99BudgetMs) {
    failures.push("p99-over-budget");
  }
  if (!isNum(latency.p50Ms) || latency.p50Ms < 0 || !isNum(latency.p95Ms) || latency.p95Ms < 0
    || !isNum(latency.maxMs) || latency.maxMs < 0
    || latency.p50Ms > latency.p95Ms || latency.p95Ms > (latency.p99Ms as number)
    || (latency.p99Ms as number) > latency.maxMs) {
    failures.push("latency-percentiles-inconsistent");
  }
  // Counters are safe integers under exactly the harness keys; impossible
  // numeric evidence is rejected, never endorsed.
  const counterValues = [
    requests.attempted, requests.expected, requests.errors,
    requests.networkErrors, requests.unexpectedStatuses,
    ...Object.values(statuses), ...PATHS.map((path) => attemptsByPath[path]),
  ];
  if (Number.isSafeInteger(requests.attempted) && (requests.attempted as number) > 0
    && PATHS.some((path) => attemptsByPath[path]
      !== expectedAttempts(path, requests.attempted as number))) {
    failures.push("workload-mix-inconsistent");
  }
  if (Object.keys(statuses).sort().join(",") !== "200,404"
    || Object.keys(attemptsByPath).sort().join(",") !== [...PATHS].sort().join(",")
    || counterValues.some((value) => !Number.isSafeInteger(value) || (value as number) < 0)) {
    failures.push("workload-counters-malformed");
  }
  if (!isNum(soak.throughputRps) || soak.throughputRps <= 0 || !isNum(soak.durationMs)
    || !isNum(requests.expected)
    || Math.abs(soak.throughputRps - requests.expected * 1000 / soak.durationMs)
      > soak.throughputRps * 0.001) {
    failures.push("throughput-inconsistent");
  }

  // The histogram shape is harness-emitted evidence, not decoration:
  // method, bucket width and overflow threshold are fixed constants,
  // overflow samples exist exactly when the max reaches the overflow
  // bucket (1,000 ms and up), a percentile whose nearest rank lands in
  // overflow reports the exact max, and every other percentile is a
  // 0.25 ms bucket upper bound (or the exact max when it caps the
  // bound). A record claiming a small p99 while its own overflow
  // count puts the p99 rank in overflow is not a harness record.
  const overflow = latency.overflowSamples;
  const percentileShapeOk = ([[0.5, latency.p50Ms], [0.95, latency.p95Ms],
    [0.99, latency.p99Ms]] as const).every(([fraction, value]) => isNum(value)
    && (value === latency.maxMs
      || (value > 0 && value <= LATENCY_OVERFLOW_MS
        && Number.isInteger(value / LATENCY_BUCKET_WIDTH_MS)))
    && (!Number.isSafeInteger(overflow) || !Number.isSafeInteger(requests.attempted)
      || (requests.attempted as number) - (overflow as number)
        >= Math.ceil((requests.attempted as number) * fraction)
      || value === latency.maxMs));
  if (latency.method !== "nearest-rank-histogram-upper-bound"
    || latency.bucketWidthMs !== LATENCY_BUCKET_WIDTH_MS
    || latency.overflowAtMs !== LATENCY_OVERFLOW_MS
    || !Number.isSafeInteger(overflow) || (overflow as number) < 0
    || (Number.isSafeInteger(requests.attempted)
      && (overflow as number) > (requests.attempted as number))
    || (isNum(latency.maxMs)
      && ((overflow as number) > 0) !== (latency.maxMs >= LATENCY_OVERFLOW_MS))
    || !percentileShapeOk) {
    failures.push("latency-shape-inconsistent");
  }
  // Remaining harness-emitted constants are bound too: RSS samples
  // every second and the shutdown drain deadline is 10 s. Process
  // uptime is read after shutdown completes, so it covers startup,
  // readiness, the actual measured load window and the recorded
  // shutdown: binding it to durationMs + shutdown duration (not
  // only the configured tier seconds) rejects a receipt whose
  // process cannot have lived through its own measurement.
  const rss = isObj(soak.rss) ? soak.rss : {};
  const shutdownShape = isObj(soak.shutdown) ? soak.shutdown : {};
  const shutdownDurationMs = isNum(shutdownShape.durationMs)
    ? shutdownShape.durationMs : 0;
  if (rss.intervalMs !== RSS_INTERVAL_MS
    || shutdownShape.deadlineMs !== DRAIN_DEADLINE_MS
    || !isNum(soak.uptimeSeconds) || !isNum(soak.durationMs)
    || soak.uptimeSeconds * 1000 < soak.durationMs + shutdownDurationMs) {
    failures.push("harness-shape-inconsistent");
  }
  if (!isNum(rss.startBytes) || rss.startBytes <= 0 || !isNum(rss.endBytes) || rss.endBytes <= 0
    || !isNum(rss.peakBytes) || rss.peakBytes < Math.max(rss.startBytes, rss.endBytes)
    || rss.endBytes - rss.startBytes > RSS_END_BOUND
    || rss.peakBytes - rss.startBytes > RSS_PEAK_BOUND) {
    failures.push("rss-over-bound");
  }

  const shutdown = isObj(soak.shutdown) ? soak.shutdown : {};
  const outcome = isObj(shutdown.outcome) ? shutdown.outcome : null;
  if (!outcome || outcome.connectionsClosed !== true || outcome.trackedWorkCompleted !== true
    || outcome.disposalCompleted !== true || outcome.cooperated !== true
    || outcome.deadlineExpired !== false
    || !Array.isArray(outcome.disposalFailures) || outcome.disposalFailures.length !== 0
    || !isNum(shutdown.durationMs) || shutdown.durationMs < 0
    || shutdown.durationMs > DRAIN_DEADLINE_MS) {
    failures.push("shutdown-drain");
  }

  const thresholds = isObj(soak.thresholds) ? soak.thresholds : {};
  if (thresholds.passed !== true
    || !Array.isArray(thresholds.failures) || thresholds.failures.length !== 0) {
    failures.push("harness-thresholds-not-passed");
  }
  return failures;
}

/** Latest recorded finish of an embedded record (capture, receipt, computed). */
function embeddedActualEnd(record: Obj): number | null {
  const soak = isObj(record.soak) ? record.soak : {};
  const startedAt = parseTime(soak.startedAt);
  const elapsedMs = isNum(soak.durationMs) ? soak.durationMs : null;
  const shutdownMs = isObj(soak.shutdown) && isNum(soak.shutdown.durationMs)
    ? soak.shutdown.durationMs : 0;
  const processRecords = isObj(record.processRecords) ? record.processRecords : null;
  const receipt = isObj(record.runReceipt) ? record.runReceipt : null;
  const bounds = [
    processRecords ? parseTime(processRecords.captureEnd) : null,
    receipt ? parseTime(receipt.finishedAt) : null,
    startedAt !== null && elapsedMs !== null ? startedAt + elapsedMs + shutdownMs : null,
  ].filter((value): value is number => value !== null);
  return bounds.length === 0 ? null : Math.max(...bounds);
}

/** Check the tier (entry-criteria / quiet-host) inputs around the measurement. */
function tierFailures(tier: SoakTier, record: Obj): string[] {
  const spec = TIER_SPECS[tier];
  const failures: string[] = [];
  const soak = isObj(record.soak) ? record.soak : {};
  const runtime = isObj(soak.runtime) ? soak.runtime : {};
  const startedAt = parseTime(soak.startedAt);
  const shutdownMs = isObj(soak.shutdown) && isNum(soak.shutdown.durationMs)
    ? soak.shutdown.durationMs : 0;
  const elapsedMs = isNum(soak.durationMs) ? soak.durationMs : spec.durationSeconds * 1000;
  const runEnd = startedAt === null ? null : startedAt + elapsedMs + shutdownMs;
  // The recorded capture end is the authority for the real finish:
  // reservation, declared coverage and prerequisite non-overlap all
  // bind to it, not to the earlier computed run end.
  const processRecordsEarly = isObj(record.processRecords) ? record.processRecords : null;
  const captureEndEarly = processRecordsEarly ? parseTime(processRecordsEarly.captureEnd) : null;
  const receiptEarly = isObj(record.runReceipt) ? record.runReceipt : null;
  const receiptStartEarly = receiptEarly ? parseTime(receiptEarly.startedAt) : null;
  const receiptEndEarly = receiptEarly ? parseTime(receiptEarly.finishedAt) : null;
  // One authoritative interval for every tier: earliest recorded start to
  // latest recorded finish. Reservation, coverage, go/no-go, process
  // samples and prerequisite non-overlap all bind to this interval.
  const actualStart = startedAt === null ? receiptStartEarly
    : receiptStartEarly === null ? startedAt : Math.min(startedAt, receiptStartEarly);
  const endBounds = [captureEndEarly, receiptEndEarly, runEnd]
    .filter((value): value is number => value !== null);
  const actualEnd = endBounds.length === 0 ? null : Math.max(...endBounds);
  if (receiptEndEarly !== null && runEnd !== null && receiptEndEarly < runEnd) {
    failures.push("run-receipt-shorter-than-run");
  }
  if (captureEndEarly !== null && receiptEndEarly !== null
    && captureEndEarly < receiptEndEarly) {
    failures.push("process-capture-ends-before-receipt-finish");
  }

  if (!isSha(record.gitSha)) failures.push("git-sha-not-pinned");
  if (!isBunVersion(record.bunVersion)) failures.push("bun-version-not-pinned");
  if (isBunVersion(record.bunVersion) && runtime.bunVersion !== record.bunVersion) {
    failures.push("bun-version-mismatch");
  }
  if (!isNonEmptyString(record.host)) failures.push("host-not-recorded");
  if (record.worktreeClean !== true) failures.push("worktree-not-clean");
  if (startedAt === null) failures.push("started-at-missing");
  // Bind the measured run to its checkout/host/command/stdout digest so
  // SHA and host are not free-floating labels repeated around the record.
  const receipt = isObj(record.runReceipt) ? record.runReceipt : null;
  if (!receipt) {
    failures.push("run-receipt-missing");
  } else {
    if (!isNonEmptyString(receipt.command) || !receipt.command.includes("soak-baseline")) {
      failures.push("run-receipt-command-mismatch");
    }
    if (receipt.exitCode !== 0) failures.push("run-receipt-exit-code");
    if (receipt.gitSha !== record.gitSha) failures.push("run-receipt-sha-mismatch");
    if (receipt.host !== record.host) failures.push("run-receipt-host-mismatch");
    if (typeof receipt.stdoutSha256 !== "string"
      || !/^[0-9a-f]{64}$/.test(receipt.stdoutSha256)) {
      failures.push("run-receipt-stdout-digest-missing");
    }
    const receiptStart = parseTime(receipt.startedAt);
    const receiptEnd = parseTime(receipt.finishedAt);
    if (receiptStart === null || receiptEnd === null || startedAt === null
      || receiptStart > startedAt || receiptEnd < startedAt) {
      failures.push("run-receipt-interval-mismatch");
    }
    // The digest is recomputed over the original stdout bytes and the
    // parsed payload must equal the embedded soak object.
    if (!isNonEmptyString(receipt.stdout)) {
      failures.push("run-receipt-stdout-missing");
    } else {
      const digest = new Bun.CryptoHasher("sha256").update(receipt.stdout).digest("hex");
      if (digest !== receipt.stdoutSha256) failures.push("run-receipt-stdout-digest-mismatch");
      let parsed: unknown = null;
      try { parsed = JSON.parse(receipt.stdout); } catch { parsed = null; }
      if (parsed === null || canonicalJson(parsed) !== canonicalJson(record.soak)) {
        failures.push("run-receipt-stdout-payload-mismatch");
      }
    }
  }

  if (!spec.quietHost) return failures;

  const previousEarly = isObj(record.previousTier) ? record.previousTier : null;
  const previousEarlyRecord = previousEarly && isObj(previousEarly.record)
    ? previousEarly.record : null;
  const previousActualEnd = previousEarlyRecord ? embeddedActualEnd(previousEarlyRecord) : null;

  const reservation = isObj(record.reservation) ? record.reservation : null;
  const reservationRecordedAt = reservation ? parseTime(reservation.recordedAt) : null;
  if (!reservation) {
    failures.push("reservation-missing");
  } else {
    // The window is reserved and recorded before the sequence starts;
    // a reservation first recorded after the run began is backfilled.
    if (reservationRecordedAt === null || actualStart === null
      || reservationRecordedAt > actualStart) {
      failures.push("reservation-not-recorded-before-run");
    }
    if (reservation.gitSha !== record.gitSha) failures.push("reservation-sha-mismatch");
    if (reservation.bunVersion !== record.bunVersion) failures.push("reservation-bun-mismatch");
    if (reservation.host !== record.host) failures.push("reservation-host-mismatch");
    const windowStart = parseTime(reservation.windowStart);
    const windowEnd = parseTime(reservation.windowEnd);
    if (windowStart === null || windowEnd === null || actualStart === null || actualEnd === null
      || windowStart > actualStart || windowEnd < actualEnd) {
      failures.push("reservation-window-does-not-cover-run");
    }
  }

  const goNoGo = isObj(record.goNoGo) ? record.goNoGo : null;
  if (!goNoGo) {
    failures.push("go-no-go-missing");
  } else {
    const recordedAt = parseTime(goNoGo.recordedAt);
    if (recordedAt === null || actualStart === null || recordedAt > actualStart) {
      failures.push("go-no-go-not-before-run");
    } else if (actualStart - recordedAt > MAX_GO_NO_GO_AGE_MS
      || (reservationRecordedAt !== null && recordedAt <= reservationRecordedAt)
      || (previousActualEnd !== null && recordedAt <= previousActualEnd)) {
      // Immediately before this tier, after the reservation it confirms
      // and after the previous tier's recorded verdict: a stale ambient
      // snapshot (or one taken while the previous tier still ran) does
      // not establish the baseline condition.
      failures.push("go-no-go-stale");
    }
    if (goNoGo.competingLanesPaused !== true) failures.push("competing-lanes-not-paused");
    if (goNoGo.scheduledJobsPaused !== true) failures.push("scheduled-jobs-not-paused");
    if (!isNum(goNoGo.ambientLoad) || goNoGo.ambientLoad < 0) {
      failures.push("ambient-load-not-recorded");
    }
    if (!Array.isArray(goNoGo.processes) || goNoGo.processes.length === 0
      || goNoGo.processes.some((entry) => !isNonEmptyString(entry))) {
      failures.push("ambient-processes-not-recorded");
    }
  }

  // The prerequisite is not an assertion: embed the previous tier's full
  // qualification record and re-verify it recursively, so the whole
  // Smoke -> Baseline -> RC chain is machine-checked on one SHA/Bun/host,
  // completed before this tier started.
  const previous = isObj(record.previousTier) ? record.previousTier : null;
  if (!previous) {
    failures.push("previous-tier-missing");
  } else {
    const previousRecord = isObj(previous.record) ? previous.record : null;
    if (!previousRecord) {
      failures.push("previous-tier-record-missing");
    } else {
      if (previousRecord.tier !== spec.previousTier) failures.push("previous-tier-mismatch");
      if (!verifySoakQualification(previousRecord).qualified) {
        failures.push("previous-tier-not-qualified");
      }
      if (previousRecord.gitSha !== record.gitSha) failures.push("previous-tier-sha-mismatch");
      if (previousRecord.bunVersion !== record.bunVersion) {
        failures.push("previous-tier-bun-mismatch");
      }
      if (previousRecord.host !== record.host) failures.push("previous-tier-host-mismatch");
      const previousSoak = isObj(previousRecord.soak) ? previousRecord.soak : {};
      const previousStart = parseTime(previousSoak.startedAt);
      const previousElapsed = isNum(previousSoak.durationMs) ? previousSoak.durationMs : null;

      if (previousStart === null || previousElapsed === null || actualStart === null
        || previousActualEnd === null || previousActualEnd > actualStart) {
        failures.push("previous-tier-not-completed-before-run");
      }
    }
  }

  const processRecords = isObj(record.processRecords) ? record.processRecords : null;
  if (!processRecords) {
    failures.push("process-records-missing");
  } else {
    const coverageStart = parseTime(processRecords.coverageStart);
    const coverageEnd = parseTime(processRecords.coverageEnd);
    if (coverageStart === null || coverageEnd === null || actualStart === null
      || actualEnd === null || coverageStart > actualStart || coverageEnd < actualEnd) {
      failures.push("process-records-do-not-cover-run");
    }
    // Timestamped samples are the evidence; the gap is computed from
    // them over the real run interval, never taken from a declaration.
    const samples = Array.isArray(processRecords.samples) ? processRecords.samples : null;
    if (!samples || samples.length === 0) {
      failures.push("process-samples-missing");
    } else {
      const times: number[] = [];
      let malformed = false;
      for (const sample of samples) {
        const at = isObj(sample) ? parseTime(sample.at) : null;
        const processes = isObj(sample) ? sample.processes : undefined;
        const exited = isObj(sample) ? sample.exitedProcesses : undefined;
        // Activity, not just names: each live process carries CPU use and
        // each sample lists short-lived processes that exited since the
        // previous sample, so bursts between snapshots are attributable.
        const activityOk = (entry: unknown, field: string) => isObj(entry)
          && isNonEmptyString(entry.name) && isNum(entry[field]) && (entry[field] as number) >= 0;
        if (at === null || !Array.isArray(processes) || processes.length === 0
          || processes.some((entry) => !activityOk(entry, "cpuPercent"))
          || !Array.isArray(exited)
          || exited.some((entry) => !activityOk(entry, "cpuSeconds"))) {
          malformed = true;
        } else {
          times.push(at);
        }
      }
      // startedAt precedes readiness and durationMs starts after it, so
      // coverage runs to the recorded capture end (readiness, settling
      // and drain included), which must not precede the computed run end.
      const captureEnd = parseTime(processRecords.captureEnd);
      if (captureEnd === null || runEnd === null || captureEnd < runEnd) {
        failures.push("process-capture-end-missing");
      }
      if (malformed || actualStart === null || actualEnd === null) {
        failures.push("process-samples-malformed");
      } else {
        times.sort((a, b) => a - b);
        const points = [actualStart,
          ...times.filter((at) => at >= actualStart && at <= actualEnd), actualEnd];
        let maxGapMs = 0;
        for (let i = 1; i < points.length; i += 1) {
          maxGapMs = Math.max(maxGapMs, points[i]! - points[i - 1]!);
        }
        if (times[0]! > actualStart || times[times.length - 1]! < actualEnd
          || maxGapMs > MAX_PROCESS_GAP_SECONDS * 1000) {
          failures.push("process-records-gap-too-large");
        }
      }
    }
    if (!Array.isArray(processRecords.disturbances) || processRecords.disturbances.length !== 0) {
      failures.push("disturbance-recorded");
    }
    if (processRecords.unexplainedActivity !== false) {
      failures.push("unexplained-activity");
    }
  }
  return failures;
}

/**
 * Audit one qualification record. Claimed verdicts, when present, must
 * match the recomputed verdicts; a mismatch fails the tier verdict so a
 * passing measurement can never be relabelled as a qualified tier.
 */
export function verifySoakQualification(record: unknown): QualificationVerdict {
  if (!isObj(record) || record.schemaVersion !== 1
    || record.kind !== "lugas-soak-qualification"
    || (record.tier !== "smoke" && record.tier !== "baseline" && record.tier !== "rc")) {
    return {
      tier: null,
      measurement: { passed: false, failures: ["record-kind"] },
      tierVerdict: { passed: false, failures: ["record-kind"] },
      qualified: false,
    };
  }
  const tier = record.tier;
  const measurement = measurementFailures(tier, record.soak);
  const tierChecks = tierFailures(tier, record);

  const claimed = isObj(record.verdicts) ? record.verdicts : null;
  if (!claimed || claimed.measurement === undefined || claimed.tier === undefined) {
    tierChecks.push("verdicts-missing");
  } else {
    if (claimed.measurement !== (measurement.length === 0 ? "pass" : "fail")) {
      tierChecks.push("claimed-measurement-verdict-mismatch");
    }
    if (claimed.tier !== (measurement.length === 0 && tierChecks.length === 0
      ? "qualified" : "not-qualified")) {
      tierChecks.push("claimed-tier-verdict-mismatch");
    }
  }

  const measurementPassed = measurement.length === 0;
  const tierPassed = tierChecks.length === 0;
  return {
    tier,
    measurement: { passed: measurementPassed, failures: measurement },
    tierVerdict: { passed: tierPassed, failures: tierChecks },
    qualified: measurementPassed && tierPassed,
  };
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path || process.argv.length !== 3) {
    console.error("usage: bun run scripts/verify-soak-qualification.ts <record.json>");
    process.exit(2);
  }
  let record: unknown;
  try {
    record = JSON.parse(await Bun.file(path).text());
  } catch (error) {
    console.error(`cannot read qualification record: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const verdict = verifySoakQualification(record);
  console.log(JSON.stringify(verdict));
  if (!verdict.qualified) process.exitCode = 1;
}
