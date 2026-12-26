import { expect, test } from "bun:test";
import { join } from "node:path";
import { withErrorPolicy, defaultOnError } from "../../src/internal/error-policy";

// Fake marker thrown by every case below; each redaction assertion checks
// for this exact sentinel in the client-visible body.
const SENTINEL = "lugas-redaction-sentinel-9f3c";
const CHILD = join(import.meta.dir, "fixtures", "error-redaction-child.ts");

/**
 * Spawn the standalone fixture (raw Bun route or lugas app, development
 * mode on), fetch /boom, and always kill the child. The raw-route dev
 * page leak only manifests in a standalone process — under the bun:test
 * in-process runner the throw propagates out of fetch instead — so this
 * baseline was previously a documented skip; the subprocess makes it a
 * real, CI-enforced assertion.
 */
async function fetchBoomFromStandalone(mode: "raw" | "lugas"): Promise<{
  status: number;
  contentType: string | null;
  body: string;
}> {
  const child = Bun.spawn([process.execPath, CHILD, mode, SENTINEL], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = child.stdout.getReader();
  // Independent decoders: stdout and stderr are decoded concurrently, and
  // a shared streaming TextDecoder would corrupt split multibyte sequences
  // interleaved across the two streams.
  const stdoutDecoder = new TextDecoder();
  const stderrDecoder = new TextDecoder();
  // Drain stderr concurrently so a full pipe can never block the child;
  // keep the tail for startup-failure diagnostics. (The raw mode logs
  // the thrown sentinel to stderr — that is server-side logging, not
  // the client response under test.)
  let stderrTail = "";
  const stderrDrained = (async () => {
    const errReader = child.stderr.getReader();
    try {
      for (;;) {
        const chunk = await errReader.read();
        if (chunk.done) break;
        stderrTail = (stderrTail + stderrDecoder.decode(chunk.value, { stream: true })).slice(-2048);
      }
    } catch {
      // Child killed during cleanup; diagnostics are best-effort.
    } finally {
      errReader.releaseLock();
    }
  })();
  // Watchdog bounds the whole child exchange (readiness + fetch), not
  // just startup; the fetch itself also carries a 5s timeout below.
  const deadline = setTimeout(() => child.kill("SIGKILL"), 10_000);
  try {
    let stdout = "";
    let ready: RegExpExecArray | null = null;
    while (ready === null) {
      const chunk = await reader.read();
      if (chunk.done) {
        throw new Error(
          `error-redaction child (${mode}) exited before readiness; stdout: ${stdout}; stderr tail: ${stderrTail}`,
        );
      }
      stdout += stdoutDecoder.decode(chunk.value, { stream: true });
      ready = /^READY (\d+)\r?$/m.exec(stdout);
    }
    const res = await fetch(`http://127.0.0.1:${ready[1]}/boom`, {
      signal: AbortSignal.timeout(5_000),
    });
    return { status: res.status, contentType: res.headers.get("content-type"), body: await res.text() };
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null) child.kill("SIGKILL");
    await child.exited;
    await stderrDrained;
    reader.releaseLock();
  }
}

test("standalone raw Bun route leaks the thrown message in the dev error page (baseline)", async () => {
  const res = await fetchBoomFromStandalone("raw");
  expect(res.status).toBe(500);
  expect(res.contentType).toContain("text/html");
  // Baseline, asserted on purpose: if a future Bun stops embedding the
  // thrown message, this fails loudly so the disposition in
  // docs/reports/issues/ERROR-REDACTION-STANDALONE.md gets revisited
  // instead of the guarantee silently becoming unproven.
  expect(res.body).toContain(SENTINEL);
}, 15_000);

test("standalone lugas route redacts even with development mode on", async () => {
  const res = await fetchBoomFromStandalone("lugas");
  expect(res.status).toBe(500);
  expect(res.contentType).toBe("application/problem+json");
  expect(res.body).toBe('{"title":"Internal Server Error"}');
  expect(res.body).not.toContain(SENTINEL);
}, 15_000);

test("withErrorPolicy redacts sync, async, and non-Error thrown values", async () => {
  const cases: Array<() => Response | Promise<Response>> = [
    () => {
      throw new Error(SENTINEL);
    },
    async () => {
      throw new Error(SENTINEL);
    },
    () => {
      throw SENTINEL;
    },
    () => {
      throw { detail: SENTINEL };
    },
  ];
  for (const handler of cases) {
    const wrapped = withErrorPolicy(handler, defaultOnError, "GET /w");
    const res = await wrapped(new Request("http://x/w"));
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    const body = await res.text();
    expect(body).toBe('{"title":"Internal Server Error"}');
    expect(body).not.toContain(SENTINEL);
  }
});
