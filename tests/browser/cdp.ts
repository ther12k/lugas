/**
 * Minimal Chrome DevTools Protocol driver for the M7-005 browser lane.
 *
 * Zero-dependency by design (ADR-0016 / no new package deps): launches a
 * locally installed Chromium-family browser headless, connects over the
 * DevTools WebSocket, and evaluates one async expression per page. This is
 * the automation driver the compatibility statement previously recorded as
 * absent; it stays out of the package runtime and out of the dependency
 * graph entirely.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type BrowserLaunch = {
  /** Executable path actually used (recorded as evidence). */
  readonly executable: string;
  /** navigator.userAgent reported by the launched browser. */
  readonly userAgent: string;
};

const CANDIDATES = [
  process.env.LUGAS_BROWSER_EXECUTABLE,
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
  "/snap/bin/chromium",
] as const;

export function findBrowserExecutable(): string | null {
  for (const candidate of CANDIDATES) {
    // Missing hard-coded paths are normal (the list spans per-OS installs):
    // skip them without spawning. A non-absolute value (the
    // LUGAS_BROWSER_EXECUTABLE override may be a bare command name, resolved
    // through PATH; a slash-containing relative path is cwd-resolved) is
    // left to the probe — Bun's spawnSync throws ENOENT for a missing
    // executable, moving to the next candidate, so optional lanes skip and
    // LUGAS_REQUIRE_BROWSER=1 fails with the documented browser-env message
    // instead of an import crash.
    if (!candidate || (candidate.startsWith("/") && !existsSync(candidate))) continue;
    try {
      const probe = Bun.spawnSync([candidate, "--version"], { stdout: "pipe", stderr: "pipe" });
      if (probe.exitCode === 0) return candidate;
    } catch {
      // Unusable candidate (missing from PATH, permissions, exec format): try the next.
    }
  }
  return null;
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type PageInspection = {
  readonly value: string;
  readonly screenshotPngBase64: string | null;
  readonly consoleErrors: readonly string[];
  readonly network: readonly { readonly url: string; readonly status: number }[];
  readonly failedRequests: readonly string[];
};

type CdpEvent = {
  readonly method?: string;
  readonly sessionId?: string;
  readonly params?: Record<string, unknown>;
};

/**
 * Capability wait for the browser's DevTools WebSocket, not a test
 * assertion: cold starts on loaded CI runners have been observed exceeding
 * the historical 15s (beta.4 PR #387 failed at ~17s, passed on rerun), so
 * this stays generous. Test timeouts remain the real bound.
 */
const LAUNCH_TIMEOUT_MS = 60_000;
const CONNECT_TIMEOUT_MS = 10_000;
const COMMAND_TIMEOUT_MS = 60_000;
const TARGET_CLOSE_TIMEOUT_MS = 5_000;

/**
 * Remaining budget of one page operation. `timeoutMs` bounds the whole
 * operation (create/attach/enable/navigate/load/evaluate/screenshot),
 * not each CDP command separately, so a sequence of individually-fast
 * commands cannot stretch the operation past its deadline. Target
 * close in the finally path keeps its own small bound: cleanup must
 * still be attempted after the operation deadline expires.
 */
function remainingMs(deadlineAt: number, timeoutMs: number, url: string): number {
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) {
    throw new Error(`page operation did not finish within ${timeoutMs}ms: ${url}`);
  }
  return remaining;
}

export class CdpBrowser {
  private ws: WebSocket | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly eventHandlers = new Set<(event: CdpEvent) => void>();
  private readonly drain: Promise<void>;
  private readonly proc: Bun.Subprocess<"ignore", "ignore", "pipe">;
  private userDataDir: string;
  private socketClosed = false;
  private closePromise: Promise<void> | undefined;

  private constructor(proc: Bun.Subprocess<"ignore", "ignore", "pipe">, userDataDir: string, stderrText: Promise<void>) {
    this.proc = proc;
    this.userDataDir = userDataDir;
    this.drain = stderrText;
  }

  static async launch(
    executable: string,
    options: { readonly connectTimeoutMs?: number } = {},
  ): Promise<CdpBrowser> {
    const userDataDir = mkdtempSync(join(tmpdir(), "lugas-browser-profile-"));
    let proc: Bun.Subprocess<"ignore", "ignore", "pipe">;
    try {
      proc = Bun.spawn(
        [
          executable,
          "--headless=new",
          "--remote-debugging-port=0",
          `--user-data-dir=${userDataDir}`,
          "--no-sandbox",
          "--disable-gpu",
          "--no-first-run",
          "--disable-dev-shm-usage",
          "about:blank",
        ],
        { stdout: "ignore", stderr: "pipe" },
      );
    } catch (error) {
      rmSync(userDataDir, { recursive: true, force: true });
      throw error;
    }
    let wsUrl: string | null = null;
    const stderrText = (async (): Promise<void> => {
      try {
        const reader = (proc.stderr as ReadableStream<Uint8Array>).getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          if (wsUrl === null) {
            const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
            if (match) wsUrl = match[1]!;
          }
        }
      } catch {
        // Stderr draining is best-effort evidence plumbing; a reader
        // failure must not surface as an unhandled rejection.
      }
    })();
    const cleanupFailedLaunch = async (): Promise<void> => {
      proc.kill();
      await Promise.race([proc.exited, Bun.sleep(2_000)]);
      await Promise.race([stderrText, Bun.sleep(2_000)]);
      rmSync(userDataDir, { recursive: true, force: true });
    };
    let exited = false;
    void proc.exited.then(() => {
      exited = true;
    });
    const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
    while (wsUrl === null && !exited && Date.now() < deadline) await Bun.sleep(25);
    if (wsUrl === null) {
      const exitCode = exited ? await proc.exited : null;
      await cleanupFailedLaunch();
      throw new Error(
        exited
          ? `browser exited with code ${exitCode} before reporting a DevTools WebSocket`
          : `browser did not report a DevTools WebSocket within ${LAUNCH_TIMEOUT_MS / 1000}s`,
      );
    }
    const browser = new CdpBrowser(proc, userDataDir, stderrText);
    try {
      await browser.connect(wsUrl, options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
    } catch (error) {
      await cleanupFailedLaunch();
      throw error;
    }
    return browser;
  }

  private connect(url: string, timeoutMs: number): Promise<void> {
    return new Promise((resolveConnection, rejectConnection) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let opened = false;
      const timer = setTimeout(() => {
        if (opened) return;
        this.socketClosed = true;
        try {
          ws.close();
        } catch {
          // Already closed.
        }
        rejectConnection(new Error(`DevTools WebSocket did not open within ${timeoutMs}ms`));
      }, timeoutMs);
      ws.onopen = () => {
        opened = true;
        clearTimeout(timer);
        resolveConnection(undefined);
      };
      ws.onerror = (event) => {
        clearTimeout(timer);
        if (!opened) rejectConnection(new Error(`DevTools WebSocket error: ${String(event)}`));
        this.rejectPending(new Error("DevTools WebSocket error"));
      };
      ws.onclose = () => {
        clearTimeout(timer);
        this.socketClosed = true;
        if (!opened) rejectConnection(new Error("DevTools WebSocket closed before opening"));
        this.rejectPending(new Error("DevTools WebSocket closed"));
      };
      ws.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as {
          id?: number;
          result?: unknown;
          error?: { message: string };
          method?: string;
          sessionId?: string;
          params?: Record<string, unknown>;
        };
        if (typeof message.method === "string") {
          for (const handler of this.eventHandlers) handler(message);
        }
        if (typeof message.id === "number") {
          const waiter = this.pending.get(message.id);
          if (waiter) {
            this.pending.delete(message.id);
            clearTimeout(waiter.timer);
            if (message.error) waiter.reject(new Error(`CDP error: ${message.error.message}`));
            else waiter.resolve(message.result);
          }
        }
      };
    });
  }

  private rejectPending(reason: Error): void {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(reason);
    }
    this.pending.clear();
  }

  private send(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs: number = COMMAND_TIMEOUT_MS,
  ): Promise<unknown> {
    if (!this.ws || this.socketClosed) {
      return Promise.reject(new Error("DevTools WebSocket closed"));
    }
    const id = this.nextId++;
    const body = { id, method, params: params ?? {}, ...(sessionId ? { sessionId } : {}) } as Record<string, unknown>;
    return new Promise((resolveCommand, rejectCommand) => {
      // A socket that stays open but never answers must not hang the
      // suite: on deadline, drop the waiter and disconnect so every
      // other pending command rejects too.
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.socketClosed = true;
        try {
          this.ws?.close();
        } catch {
          // Already closed.
        }
        this.rejectPending(new Error(`CDP command ${method} timed out after ${timeoutMs}ms`));
        rejectCommand(new Error(`CDP command ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveCommand, reject: rejectCommand, timer });
      try {
        this.ws!.send(JSON.stringify(body));
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        rejectCommand(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Opens one page, waits for load, evaluates one async expression, closes the page. */
  async evaluateInNewPage(url: string, expression: string, timeoutMs = 30_000): Promise<string> {
    const deadlineAt = Date.now() + timeoutMs;
    const remaining = () => remainingMs(deadlineAt, timeoutMs, url);
    let targetId: string | undefined;
    try {
      ({ targetId } = (await this.send("Target.createTarget", { url: "about:blank" }, undefined, remaining())) as { targetId: string });
      const { sessionId } = (await this.send("Target.attachToTarget", { targetId, flatten: true }, undefined, remaining())) as { sessionId: string };
      await this.send("Page.enable", undefined, sessionId, remaining());
      await this.send("Page.navigate", { url }, sessionId, remaining());
      for (;;) {
        const state = await this.send("Runtime.evaluate", {
          expression: "JSON.stringify({ href: location.href, ready: document.readyState })",
          returnByValue: true,
        }, sessionId, remaining());
        const { href, ready } = JSON.parse((state as { result: { value: string } }).result.value) as { href: string; ready: string };
        if (href === url && ready === "complete") break;
        await Bun.sleep(Math.min(25, remaining()));
      }
      const evaluation = await this.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      }, sessionId, remaining());
      const shaped = evaluation as { result: { type: string; value?: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } };
      if (shaped.exceptionDetails) {
        throw new Error(`page evaluation failed: ${shaped.exceptionDetails.exception?.description ?? shaped.exceptionDetails.text}`);
      }
      return String(shaped.result.value);
    } finally {
      if (targetId !== undefined) {
        await this.send("Target.closeTarget", { targetId }, undefined, TARGET_CLOSE_TIMEOUT_MS).catch(
          () => undefined,
        );
      }
    }
  }

  /**
   * Opens one page at an emulated viewport, evaluates one async
   * expression, and captures the evidence a qualification run needs:
   * screenshot, console/exception errors, and network responses.
   */
  async inspectPage(
    url: string,
    expression: string,
    options: {
      readonly viewport: { readonly width: number; readonly height: number; readonly mobile?: boolean };
      readonly screenshot?: boolean;
      readonly timeoutMs?: number;
    },
  ): Promise<PageInspection> {
    const timeoutMs = options.timeoutMs ?? 30_000;
    const deadlineAt = Date.now() + timeoutMs;
    const remaining = () => remainingMs(deadlineAt, timeoutMs, url);
    let targetId: string | undefined;
    let handler: ((event: CdpEvent) => void) | undefined;
    try {
      ({ targetId } = (await this.send("Target.createTarget", { url: "about:blank" }, undefined, remaining())) as { targetId: string });
      const { sessionId } = (await this.send("Target.attachToTarget", { targetId, flatten: true }, undefined, remaining())) as { sessionId: string };
      const consoleErrors: string[] = [];
      const network: { url: string; status: number }[] = [];
      const failedRequests: string[] = [];
      handler = (event: CdpEvent): void => {
        if (event.sessionId !== sessionId || event.params === undefined) return;
        const params = event.params;
        if (event.method === "Runtime.consoleAPICalled" && params.type === "error") {
          const args = Array.isArray(params.args) ? params.args : [];
          consoleErrors.push(
            args
              .map((arg) => {
                const shaped = arg as { value?: unknown; description?: string };
                return shaped.description ?? String(shaped.value ?? "");
              })
              .join(" "),
          );
        } else if (event.method === "Runtime.exceptionThrown") {
          const details = params.exceptionDetails as
            | { text?: string; exception?: { description?: string } }
            | undefined;
          consoleErrors.push(details?.exception?.description ?? details?.text ?? "uncaught exception");
        } else if (event.method === "Log.entryAdded") {
          const entry = params.entry as { level?: string; text?: string; source?: string } | undefined;
          // Network-source entries duplicate responseReceived (including
          // expected typed-error statuses); consoleErrors is for page
          // console/exception/security failures, network is asserted apart.
          if (entry?.level === "error" && entry.source !== "network") {
            consoleErrors.push(entry.text ?? "log error");
          }
        } else if (event.method === "Network.responseReceived") {
          const response = params.response as { url?: string; status?: number } | undefined;
          if (typeof response?.url === "string" && typeof response.status === "number") {
            network.push({ url: response.url, status: response.status });
          }
        } else if (event.method === "Network.loadingFailed") {
          failedRequests.push(String(params.errorText ?? "loading failed"));
        }
      };
      this.eventHandlers.add(handler);

      await this.send("Page.enable", undefined, sessionId, remaining());
      await this.send("Runtime.enable", undefined, sessionId, remaining());
      await this.send("Network.enable", undefined, sessionId, remaining());
      await this.send("Log.enable", undefined, sessionId, remaining());
      await this.send(
        "Emulation.setDeviceMetricsOverride",
        {
          width: options.viewport.width,
          height: options.viewport.height,
          deviceScaleFactor: 1,
          mobile: options.viewport.mobile ?? false,
        },
        sessionId,
        remaining(),
      );
      await this.send("Page.navigate", { url }, sessionId, remaining());
      for (;;) {
        const state = await this.send("Runtime.evaluate", {
          expression: "JSON.stringify({ href: location.href, ready: document.readyState })",
          returnByValue: true,
        }, sessionId, remaining());
        const { href, ready } = JSON.parse((state as { result: { value: string } }).result.value) as { href: string; ready: string };
        if (href === url && ready === "complete") break;
        await Bun.sleep(Math.min(25, remaining()));
      }
      const evaluation = await this.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      }, sessionId, remaining());
      const shaped = evaluation as { result: { type: string; value?: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } };
      if (shaped.exceptionDetails) {
        throw new Error(`page evaluation failed: ${shaped.exceptionDetails.exception?.description ?? shaped.exceptionDetails.text}`);
      }
      let screenshotPngBase64: string | null = null;
      if (options.screenshot === true) {
        const shot = (await this.send(
          "Page.captureScreenshot",
          { format: "png", fromSurface: true },
          sessionId,
          remaining(),
        )) as { data: string };
        screenshotPngBase64 = shot.data;
      }
      return {
        value: String(shaped.result.value),
        screenshotPngBase64,
        consoleErrors,
        network,
        failedRequests,
      };
    } finally {
      if (handler !== undefined) this.eventHandlers.delete(handler);
      if (targetId !== undefined) {
        await this.send("Target.closeTarget", { targetId }, undefined, TARGET_CLOSE_TIMEOUT_MS).catch(
          () => undefined,
        );
      }
    }
  }

  async userAgent(): Promise<string> {
    const result = await this.evaluateInNewPage("about:blank", "navigator.userAgent");
    return result;
  }

  close(): Promise<void> {
    this.closePromise ??= this.closeOnce();
    return this.closePromise;
  }

  private async closeOnce(): Promise<void> {
    try {
      await Promise.race([this.send("Browser.close"), Bun.sleep(2_000)]);
    } catch {
      // Socket already gone or Browser.close rejected: kill below.
    } finally {
      this.socketClosed = true;
      this.rejectPending(new Error("DevTools WebSocket closed"));
      try {
        this.ws?.close();
      } catch {
        // Already closed.
      }
      this.proc.kill();
      await Promise.race([this.proc.exited, Bun.sleep(2_000)]);
      await Promise.race([this.drain.catch(() => undefined), Bun.sleep(2_000)]);
      rmSync(this.userDataDir, { recursive: true, force: true });
    }
  }
}
