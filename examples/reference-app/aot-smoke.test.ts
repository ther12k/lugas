/**
 * Bounded-failure tests for the AOT smoke helpers: a child that stays
 * alive without announcing readiness, and an HTTP server that accepts
 * but never replies, must both fail within their deadline instead of
 * hanging CI (Dot review P2 on PR #500). Stubs run under the current
 * Bun; no compiled binary is needed.
 */
import { describe, expect, test } from "bun:test";
import { boundedFetch, waitForListeningUrl } from "./aot-smoke";

describe("aot-smoke bounded waits", () => {
  test("waitForListeningUrl times out bounded on a silent child, no orphan", async () => {
    const proc = Bun.spawn(
      [process.execPath, "-e", "console.error('stub stderr'); await Bun.sleep(60_000);"],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    );
    const started = performance.now();
    try {
      await expect(waitForListeningUrl(proc, 400)).rejects.toThrow(
        /did not announce a listening URL within 400ms/,
      );
      expect(performance.now() - started).toBeLessThan(5_000);
    } finally {
      proc.kill("SIGKILL");
      await proc.exited;
    }
  });

  test("boundedFetch aborts a stalled HTTP response within its deadline", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Promise<Response>(() => undefined),
    });
    const started = performance.now();
    try {
      await expect(boundedFetch(400)(`http://127.0.0.1:${server.port}/health`)).rejects.toThrow();
      expect(performance.now() - started).toBeLessThan(5_000);
    } finally {
      await server.stop(true);
    }
  });
});
