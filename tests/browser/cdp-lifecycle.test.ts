/**
 * Lifecycle regressions for the CDP driver (#494 follow-up): a failed
 * launch must not leak the browser process or its profile directory, a
 * dropped DevTools socket must reject pending commands instead of
 * hanging the suite, targets are closed on every path, and close() is
 * idempotent. Uses fake executables and a fake DevTools WebSocket
 * server, so it runs without a real browser installed.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CdpBrowser } from "./cdp";
import { settleCleanup } from "./cleanup";

type Recorded = { pid: number; userDataDir: string };

function fakeExecutable(scriptBody: string): { executable: string; recordPath: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "lugas-fake-browser-"));
  const recordPath = join(dir, "record.json");
  const executable = join(dir, "fake-browser.sh");
  writeFileSync(
    executable,
    [
      "#!/bin/sh",
      'for arg in "$@"; do case "$arg" in --user-data-dir=*) dir="${arg#--user-data-dir=}";; esac; done',
      `printf '{"pid":%s,"userDataDir":"%s"}' "$$" "$dir" > ${JSON.stringify(recordPath)}`,
      scriptBody,
      "",
    ].join("\n"),
  );
  chmodSync(executable, 0o755);
  return { executable, recordPath, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function recorded(recordPath: string): Recorded {
  return JSON.parse(readFileSync(recordPath, "utf8")) as Recorded;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function expectProcessGone(pid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (processAlive(pid) && Date.now() < deadline) await Bun.sleep(25);
  expect(processAlive(pid)).toBe(false);
}

type FakeDevTools = {
  url: string;
  methods: string[];
  stop: () => void;
};

/** Fake DevTools endpoint; handler returns a result, an error, or "hang"/"close". */
function fakeDevTools(
  handler: (
    method: string,
  ) => { result?: unknown; error?: string; delayMs?: number } | "hang" | "close",
): FakeDevTools {
  const methods: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch(request, srv) {
      if (srv.upgrade(request)) return undefined;
      return new Response("upgrade required", { status: 426 });
    },
    websocket: {
      message(ws, raw) {
        const message = JSON.parse(String(raw)) as { id: number; method: string };
        methods.push(message.method);
        const reply = handler(message.method);
        if (reply === "hang") return;
        if (reply === "close") {
          ws.close();
          return;
        }
        const payload = JSON.stringify(
          reply.error
            ? { id: message.id, error: { message: reply.error } }
            : { id: message.id, result: reply.result ?? {} },
        );
        if (reply.delayMs) setTimeout(() => ws.send(payload), reply.delayMs);
        else ws.send(payload);
      },
    },
  });
  return {
    url: `ws://127.0.0.1:${server.port}/devtools/browser/fake`,
    methods,
    stop: () => server.stop(true),
  };
}

function devToolsExecutable(url: string) {
  return fakeExecutable(`echo "DevTools listening on ${url}" >&2\nexec sleep 60`);
}

describe("CdpBrowser lifecycle", () => {
  test("browser exiting before DevTools ready fails fast and removes the profile", async () => {
    const fake = fakeExecutable("echo 'cannot start' >&2\nexit 3");
    try {
      const started = Date.now();
      await expect(CdpBrowser.launch(fake.executable)).rejects.toThrow("exited with code 3");
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(existsSync(recorded(fake.recordPath).userDataDir)).toBe(false);
    } finally {
      fake.cleanup();
    }
  }, 15_000);

  test("DevTools socket connect failure kills the process and removes the profile", async () => {
    // Port 1 on loopback refuses immediately.
    const fake = devToolsExecutable("ws://127.0.0.1:1/devtools/browser/fake");
    try {
      await expect(CdpBrowser.launch(fake.executable)).rejects.toThrow();
      const record = recorded(fake.recordPath);
      await expectProcessGone(record.pid);
      expect(existsSync(record.userDataDir)).toBe(false);
    } finally {
      fake.cleanup();
    }
  }, 15_000);

  test("socket drop rejects pending commands; close is idempotent and removes the profile", async () => {
    const devTools = fakeDevTools((method) => (method === "Browser.close" ? "close" : "hang"));
    const fake = devToolsExecutable(devTools.url);
    try {
      const browser = await CdpBrowser.launch(fake.executable);
      const record = recorded(fake.recordPath);
      let pendingError: unknown;
      const pending = browser
        .evaluateInNewPage("about:blank", "1")
        .catch((error: unknown) => {
          pendingError = error;
        });
      await Bun.sleep(100);
      await browser.close();
      await pending;
      expect(String(pendingError)).toContain("closed");
      await browser.close();
      await expectProcessGone(record.pid);
      expect(existsSync(record.userDataDir)).toBe(false);
      await expect(browser.evaluateInNewPage("about:blank", "1")).rejects.toThrow("closed");
    } finally {
      devTools.stop();
      fake.cleanup();
    }
  }, 15_000);

  test("open-but-silent socket hits the command deadline without external close", async () => {
    const devTools = fakeDevTools(() => "hang");
    const fake = devToolsExecutable(devTools.url);
    try {
      const browser = await CdpBrowser.launch(fake.executable);
      const started = Date.now();
      await expect(browser.evaluateInNewPage("about:blank", "1", 500)).rejects.toThrow(
        /Target\.createTarget timed out after \d+ms/,
      );
      expect(Date.now() - started).toBeLessThan(5_000);
      await browser.close();
      const record = recorded(fake.recordPath);
      await expectProcessGone(record.pid);
      expect(existsSync(record.userDataDir)).toBe(false);
    } finally {
      devTools.stop();
      fake.cleanup();
    }
  }, 15_000);

  test("socket that never opens hits the connect deadline and cleans up", async () => {
    const hanging = Bun.serve({
      port: 0,
      fetch: () => new Promise<Response>(() => undefined),
    });
    const fake = devToolsExecutable(`ws://127.0.0.1:${hanging.port}/devtools/browser/fake`);
    try {
      const started = Date.now();
      await expect(
        CdpBrowser.launch(fake.executable, { connectTimeoutMs: 500 }),
      ).rejects.toThrow("did not open within 500ms");
      expect(Date.now() - started).toBeLessThan(5_000);
      const record = recorded(fake.recordPath);
      await expectProcessGone(record.pid);
      expect(existsSync(record.userDataDir)).toBe(false);
    } finally {
      hanging.stop(true);
      fake.cleanup();
    }
  }, 15_000);

  test("timeoutMs bounds the whole page operation, not each command", async () => {
    // Every command answers in 200ms: individually fast, but
    // create+attach+enable already exceeds a 500ms total budget, so
    // the operation must fail at the deadline instead of proceeding
    // to navigate with a fresh per-command allowance.
    const devTools = fakeDevTools((method) => {
      if (method === "Target.createTarget") return { result: { targetId: "t1" }, delayMs: 200 };
      if (method === "Target.attachToTarget") return { result: { sessionId: "s1" }, delayMs: 200 };
      return { result: {}, delayMs: 200 };
    });
    const fake = devToolsExecutable(devTools.url);
    try {
      const browser = await CdpBrowser.launch(fake.executable);
      const started = Date.now();
      await expect(browser.evaluateInNewPage("about:blank", "1", 500)).rejects.toThrow(
        /timed out|did not finish within 500ms/,
      );
      expect(Date.now() - started).toBeLessThan(1_500);
      expect(devTools.methods).not.toContain("Page.navigate");
      await browser.close();
    } finally {
      devTools.stop();
      fake.cleanup();
    }
  }, 15_000);

  test("settleCleanup attempts every task and reports rejections by name", async () => {
    const attempted: string[] = [];
    const errors = await settleCleanup([
      ["first", () => { attempted.push("first"); throw new Error("boom"); }],
      ["second", async () => { attempted.push("second"); }],
      ["third", () => Promise.reject(new Error("bang"))],
    ]);
    expect(attempted).toEqual(["first", "second"]);
    expect(errors.map((error) => error.message)).toEqual([
      "cleanup first failed: boom",
      "cleanup third failed: bang",
    ]);
    expect(await settleCleanup([["ok", () => undefined]])).toEqual([]);
  });

  test("target is closed when attach fails in evaluateInNewPage and inspectPage", async () => {
    const devTools = fakeDevTools((method) => {
      if (method === "Target.createTarget") return { result: { targetId: "t1" } };
      if (method === "Target.attachToTarget") return { error: "attach refused" };
      return { result: {} };
    });
    const fake = devToolsExecutable(devTools.url);
    try {
      const browser = await CdpBrowser.launch(fake.executable);
      await expect(browser.evaluateInNewPage("about:blank", "1")).rejects.toThrow("attach refused");
      await expect(
        browser.inspectPage("about:blank", "1", { viewport: { width: 800, height: 600 } }),
      ).rejects.toThrow("attach refused");
      expect(devTools.methods.filter((method) => method === "Target.closeTarget")).toHaveLength(2);
      await browser.close();
    } finally {
      devTools.stop();
      fake.cleanup();
    }
  }, 15_000);
});
