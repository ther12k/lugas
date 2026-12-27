/**
 * #517 — production lifecycle qualification (Astra plan S3).
 *
 * Acceptance mapping:
 * - SIGTERM saat HTTP aktif, SSE, WS: real subprocess, real SIGTERM, all
 *   three transports active at signal time (two rows: drain completes
 *   without SSE; open SSE holds the drain to the deadline).
 * - Rejected upload 413 keep-alive: raw-socket rows distinguish the
 *   framework-budget 413 (same connection stays usable) from the Bun
 *   transport-ceiling bare 413 (explicit `Connection: close`, socket ends,
 *   a fresh connection works — no hang, no poisoned pool).
 * - 100 siklus tanpa orphan/leak, disposal tepat sekali, deadline terbukti:
 *   100 serve/shutdown cycles with signal handlers installed each cycle;
 *   init/dispose counts, open-resource count, and process signal-listener
 *   counts return to baseline; the SSE row proves the deadline bounds
 *   termination from both sides (not instant, not hanging).
 * - Dependency failure + rollback, no silent skip: rollback disposal
 *   failures (throw and never-settle) reject `ready` as an AggregateError
 *   with the init error first, remaining services are still attempted or
 *   recorded, and the shutdown outcome itemizes them. A throwing dispose
 *   at shutdown is likewise itemized with disposalCompleted=false.
 * - Invalid shutdown config fails closed before bind/init (LUGAS_SERVE_006):
 *   a NaN/Infinity deadline would otherwise never expire.
 */
import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { z } from "zod";
import { defineApp, json, route, service, sse } from "../../src";
import type { LugasServer } from "../../src/internal/serve";

const ROOT = resolve(import.meta.dir, "../..");

function countLines(output: string, line: string): number {
  return output.split(/\r?\n/).filter((entry) => entry === line).length;
}

type ChildRun = {
  readonly child: Bun.Subprocess<"ignore", "pipe", "inherit">;
  readonly output: () => string;
  readonly waitFor: (pattern: RegExp, boundMs: number) => Promise<RegExpExecArray>;
  readonly finish: () => Promise<void>;
};

function spawnSignalChild(mode: string): ChildRun {
  const child = Bun.spawn([process.execPath, join(ROOT, "tests/lifecycle/fixtures/signal-active-child.ts")], {
    stdout: "pipe",
    stderr: "inherit",
    env: { ...process.env, LUGAS_517_MODE: mode },
  });
  let stdout = "";
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  const drained = (async () => {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      stdout += decoder.decode(chunk.value, { stream: true });
    }
  })();
  return {
    child,
    output: () => stdout,
    waitFor: async (pattern, boundMs) => {
      const deadline = Date.now() + boundMs;
      for (;;) {
        const match = pattern.exec(stdout);
        if (match !== null) return match;
        if (Date.now() > deadline) throw new Error(`child output never matched ${pattern}; got: ${stdout}`);
        await Bun.sleep(20);
      }
    },
    finish: async () => {
      await Promise.race([drained, Bun.sleep(2_000)]);
      reader.releaseLock();
    },
  };
}

async function openSocket(port: string): Promise<{ ws: WebSocket; closed: Promise<{ code: number; reason: string }> }> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/socket`);
  const closed = new Promise<{ code: number; reason: string }>((resolveClose) => {
    ws.addEventListener("close", (event) => resolveClose({ code: event.code, reason: event.reason }), { once: true });
  });
  await new Promise<void>((resolveOpen, reject) => {
    ws.addEventListener("open", () => resolveOpen(), { once: true });
    ws.addEventListener("error", () => reject(new Error("child WebSocket failed to open")), { once: true });
  });
  return { ws, closed };
}

describe("#517 production lifecycle qualification", () => {
  test.skipIf(process.platform === "win32")(
    "SIGTERM with active HTTP + WS: in-flight request completes, socket closes 1001, disposal exactly once, exit 0",
    async () => {
      const run = spawnSignalChild("http-ws");
      const watchdog = setTimeout(() => run.child.kill("SIGKILL"), 8_000);
      let ws: WebSocket | undefined;
      try {
        const ready = await run.waitFor(/^READY (\d+)\r?\n/m, 5_000);
        const port = ready[1]!;
        const socket = await openSocket(port);
        ws = socket.ws;
        // HTTP request in flight (350ms handler) when the signal lands.
        const slow = fetch(`http://127.0.0.1:${port}/slow`).then(
          async (response) => ({ status: response.status, body: await response.json() }),
          (error: unknown) => ({ status: -1, body: String(error) }),
        );
        await run.waitFor(/^SLOW-STARTED\r?\n/m, 3_000); // handler provably running
        const signaledAt = Date.now();
        run.child.kill("SIGTERM");
        await run.waitFor(/^SIGTERM-SEEN\r?\n/m, 3_000);

        const slowResult = await slow;
        expect(slowResult.status).toBe(200); // drain let permitted work finish
        expect(await socket.closed).toEqual({ code: 1001, reason: "server shutting down" });
        expect(await run.child.exited).toBe(0); // no orphan: process terminated itself
        expect(Date.now() - signaledAt).toBeLessThan(3_000); // inside the drain budget
        await run.finish();
        expect(countLines(run.output(), "SLOW-DONE")).toBe(1);
        // HTTP execution provably overlapped the signal.
        const out = run.output();
        expect(out.indexOf("SLOW-STARTED")).toBeLessThan(out.indexOf("SIGTERM-SEEN"));
        expect(out.indexOf("SIGTERM-SEEN")).toBeLessThan(out.indexOf("SLOW-DONE"));
        expect(countLines(run.output(), "DISPOSED")).toBe(1); // exactly once
        // Port refuses after exit — nothing left listening.
        await expect(fetch(`http://127.0.0.1:${port}/slow`, { signal: AbortSignal.timeout(2_000) })).rejects.toThrow();
      } finally {
        clearTimeout(watchdog);
        ws?.close();
        if (run.child.exitCode === null) run.child.kill("SIGKILL");
        await run.child.exited;
      }
    },
    15_000,
  );

  test.skipIf(process.platform === "win32")(
    "SIGTERM with active HTTP + SSE + WS: deadline bounds termination, SSE cleanup once, disposal withheld honestly",
    async () => {
      const run = spawnSignalChild("http-sse-ws");
      const watchdog = setTimeout(() => run.child.kill("SIGKILL"), 8_000);
      let ws: WebSocket | undefined;
      let cancelStream: (() => Promise<void>) | undefined;
      try {
        const ready = await run.waitFor(/^READY (\d+)\r?\n/m, 5_000);
        const port = ready[1]!;
        const socket = await openSocket(port);
        ws = socket.ws;
        const stream = await fetch(`http://127.0.0.1:${port}/events`);
        expect(stream.status).toBe(200);
        const reader = stream.body!.getReader();
        cancelStream = () => reader.cancel();
        const first = await reader.read();
        expect(new TextDecoder().decode(first.value!)).toContain("event: init");
        const streamSettled = (async () => {
          try {
            for (;;) {
              const chunk = await reader.read();
              if (chunk.done) return "done";
            }
          } catch {
            return "errored";
          }
        })();
        const slow = fetch(`http://127.0.0.1:${port}/slow`).then(
          async (response) => response.status,
          () => -1,
        );
        await run.waitFor(/^SLOW-STARTED\r?\n/m, 3_000); // handler provably running
        const signaledAt = Date.now();
        run.child.kill("SIGTERM");
        await run.waitFor(/^SIGTERM-SEEN\r?\n/m, 3_000);

        expect(await slow).toBe(200); // HTTP finished inside the budget
        expect(await socket.closed).toEqual({ code: 1001, reason: "server shutting down" });
        expect(await run.child.exited).toBe(0);
        const elapsed = Date.now() - signaledAt;
        // Deadline proven from both sides: the open SSE held the drain
        // (not an instant kill) and force-close ended it at the 900ms
        // budget (not a hang).
        expect(elapsed).toBeGreaterThanOrEqual(700);
        expect(elapsed).toBeLessThan(4_000);
        const streamResult = await Promise.race([streamSettled, Bun.sleep(2_000).then(() => "still-open")]);
        expect(streamResult === "done" || streamResult === "errored").toBe(true);
        await run.finish();
        const out = run.output();
        expect(out.indexOf("SLOW-STARTED")).toBeLessThan(out.indexOf("SIGTERM-SEEN"));
        expect(out.indexOf("SIGTERM-SEEN")).toBeLessThan(out.indexOf("SLOW-DONE"));
        expect(countLines(run.output(), "SSE-CLEANUP")).toBe(1); // exactly once
        expect(countLines(run.output(), "DISPOSED")).toBe(0); // withheld, not fabricated
      } finally {
        clearTimeout(watchdog);
        ws?.close();
        await cancelStream?.().catch(() => undefined);
        if (run.child.exitCode === null) run.child.kill("SIGKILL");
        await run.child.exited;
      }
    },
    15_000,
  );

  test("100 serve/shutdown cycles: no orphan/leak, disposal exactly once per cycle, signal listeners return to baseline", async () => {
    let open = 0;
    let inits = 0;
    let disposes = 0;
    const baselineTerm = process.listenerCount("SIGTERM");
    const baselineInt = process.listenerCount("SIGINT");
    for (let cycle = 0; cycle < 100; cycle += 1) {
      const app = defineApp({
        services: {
          res: service({
            name: "res",
            value: {},
            init: () => {
              inits += 1;
              open += 1;
            },
            dispose: () => {
              disposes += 1;
              open -= 1;
            },
          }),
        },
        routes: { "/ping": { GET: route({ handler: () => json(200, { cycle }) }) } },
      });
      const server: LugasServer = app.serve({
        hostname: "127.0.0.1",
        port: 0,
        shutdown: { signals: true, drainDeadlineMs: 1_000 },
      });
      await server.lugasLifecycle.ready;
      expect(process.listenerCount("SIGTERM")).toBe(baselineTerm + 1);
      const response = await fetch(`http://127.0.0.1:${server.port}/ping`, {
        headers: { connection: "close" },
      });
      expect(response.status).toBe(200);
      await response.json();
      let trackedDone = false;
      server.lugasLifecycle.track(
        (async () => {
          await Bun.sleep(1);
          trackedDone = true;
        })(),
      );
      const [first, second] = await Promise.all([
        server.lugasLifecycle.shutdown(),
        server.lugasLifecycle.shutdown(),
      ]);
      expect(second).toBe(first); // idempotent: one shutdown run
      expect(first.cooperated).toBe(true);
      expect(first.disposalCompleted).toBe(true);
      expect(first.disposalFailures).toEqual([]);
      expect(trackedDone).toBe(true);
      expect(open).toBe(0); // resource count back to baseline every cycle
      expect(process.listenerCount("SIGTERM")).toBe(baselineTerm);
      expect(process.listenerCount("SIGINT")).toBe(baselineInt);
      // No orphan listener: a fresh TCP connect to the cycle's port is
      // refused (distinguished from a timeout or an accepted socket).
      expect(await probeTcpRefused(server.port!)).toBe(true);
    }
    expect(inits).toBe(100);
    expect(disposes).toBe(100); // exactly once per cycle, never twice, never skipped
    expect(open).toBe(0);
  }, 30_000);

  test("dependency failure + rollback: disposal failures are aggregated, never silently skipped", async () => {
    const events: string[] = [];
    const initError = new Error("dependency c unreachable");
    const app = defineApp({
      services: {
        a: service({
          name: "a",
          value: {},
          init: () => { events.push("init:a"); },
          dispose: () => {
            events.push("dispose:a");
            throw new Error("a close failed");
          },
        }),
        b: service({
          name: "b",
          value: {},
          init: () => { events.push("init:b"); },
          dispose: async () => {
            events.push("dispose:b");
            throw new Error("b close failed");
          },
        }),
        c: service({
          name: "c",
          value: {},
          init: () => {
            events.push("init:c");
            throw initError;
          },
          dispose: () => { events.push("dispose:c"); },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({ hostname: "127.0.0.1", port: 0 });
    try {
      const readyError = await server.lugasLifecycle.ready.then(
        () => null,
        (error: unknown) => error,
      );
      expect(readyError).toBeInstanceOf(AggregateError);
      const aggregate = readyError as AggregateError;
      expect(aggregate.errors[0]).toBe(initError); // original failure first, identity preserved
      expect(aggregate.message).toContain("dependency c unreachable");
      expect(aggregate.message).toContain("a (a close failed)");
      expect(aggregate.message).toContain("b (b close failed)");
      // Reverse order, every initialized service attempted exactly once,
      // the failed service itself never disposed.
      expect(events).toEqual(["init:a", "init:b", "init:c", "dispose:b", "dispose:a"]);

      const outcome = await server.lugasLifecycle.shutdown();
      expect(outcome.disposalCompleted).toBe(false); // honest, not trivially true
      expect(outcome.disposalFailures).toEqual([
        { service: "b", message: "b close failed" },
        { service: "a", message: "a close failed" },
      ]);
      const again = await server.lugasLifecycle.shutdown();
      expect(again).toBe(outcome);
      expect(events).toHaveLength(5); // shutdown does not re-dispose
    } finally {
      await server.lugasLifecycle.shutdown();
    }
  });

  test("rollback disposal that never settles is bounded by the deadline and remaining services are recorded", async () => {
    const events: string[] = [];
    const never = new Promise<never>(() => {});
    const app = defineApp({
      services: {
        a: service({
          name: "a",
          value: {},
          init: () => { events.push("init:a"); },
          dispose: () => { events.push("dispose:a"); },
        }),
        b: service({
          name: "b",
          value: {},
          init: () => { events.push("init:b"); },
          dispose: () => {
            events.push("dispose:b");
            return never;
          },
        }),
        c: service({
          name: "c",
          value: {},
          init: () => {
            throw new Error("c init failed");
          },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 200 },
    });
    try {
      const startedAt = Date.now();
      const readyError = await Promise.race([
        server.lugasLifecycle.ready.then(
          () => null,
          (error: unknown) => error,
        ),
        Bun.sleep(3_000).then(() => "HUNG" as const),
      ]);
      expect(readyError).not.toBe("HUNG"); // ready must not hang on rollback
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(150); // budget actually governed
      expect(Date.now() - startedAt).toBeLessThan(3_000);
      expect(readyError).toBeInstanceOf(AggregateError);
      expect((readyError as AggregateError).message).toContain("b (dispose did not settle within the rollback deadline)");
      expect((readyError as AggregateError).message).toContain("a (dispose not attempted: rollback deadline expired)");
      expect(events).toEqual(["init:a", "init:b", "dispose:b"]); // a recorded, not falsely disposed
      const outcome = await server.lugasLifecycle.shutdown();
      expect(outcome.disposalCompleted).toBe(false);
      expect(outcome.disposalFailures).toHaveLength(2);
    } finally {
      await server.stop(true);
    }
  });

  test("shutdown disposal failure is itemized and remaining services still dispose exactly once", async () => {
    const events: string[] = [];
    const app = defineApp({
      services: {
        a: service({
          name: "a",
          value: {},
          dispose: () => { events.push("dispose:a"); },
        }),
        b: service({
          name: "b",
          value: {},
          dispose: () => {
            events.push("dispose:b");
            throw new Error("b close failed");
          },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({ hostname: "127.0.0.1", port: 0 });
    await server.lugasLifecycle.ready;
    const outcome = await server.lugasLifecycle.shutdown();
    expect(events).toEqual(["dispose:b", "dispose:a"]); // reverse, failure does not skip a
    expect(outcome.trackedWorkCompleted).toBe(true);
    expect(outcome.disposalCompleted).toBe(false);
    expect(outcome.disposalFailures).toEqual([{ service: "b", message: "b close failed" }]);
  });

  test("invalid shutdown configuration fails closed before bind and init (LUGAS_SERVE_006)", async () => {
    const events: string[] = [];
    const makeApp = () =>
      defineApp({
        services: {
          svc: service({
            name: "svc",
            value: {},
            init: () => { events.push("init"); },
            dispose: () => { events.push("dispose"); },
          }),
        },
        routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
      });
    const invalid: unknown[] = [
      { drainDeadlineMs: Number.NaN },
      { drainDeadlineMs: Number.POSITIVE_INFINITY },
      { drainDeadlineMs: -1 },
      { drainDeadlineMs: 1.5 },
      { drainDeadlineMs: "100" },
      { signals: "yes" },
      { deadlineMs: 5 }, // typo key must not silently fall back to the default
      true,
      null,
    ];
    for (const shutdown of invalid) {
      let thrown: unknown;
      try {
        makeApp().serve({ hostname: "127.0.0.1", port: 0, shutdown: shutdown as never });
      } catch (error) {
        thrown = error;
      }
      expect((thrown as { code?: string } | undefined)?.code).toBe("LUGAS_SERVE_006");
    }
    await Bun.sleep(30);
    expect(events).toEqual([]); // no init ran for any rejected serve()

    // Zero is a valid immediate deadline when there is no work to drain.
    const server: LugasServer = makeApp().serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 0 },
    });
    await server.lugasLifecycle.ready;
    const outcome = await server.lugasLifecycle.shutdown();
    expect(outcome.disposalCompleted).toBe(true);
    expect(events).toEqual(["init", "dispose"]);
  });

  test("rejected upload 413 keep-alive: framework-budget 413 keeps the same connection usable", async () => {
    let handlerRuns = 0;
    const app = defineApp({
      routes: {
        "/upload": {
          POST: route({
            body: z.object({ data: z.string() }),
            budget: 64,
            handler: (ctx) => {
              handlerRuns += 1;
              return json(200, { received: ctx.body.data.length });
            },
          }),
        },
        "/ping": { GET: route({ handler: () => json(200, { pong: true }) }) },
      },
    });
    const server: LugasServer = app.serve({ hostname: "127.0.0.1", port: 0 });
    try {
      await server.lugasLifecycle.ready;
      const big = JSON.stringify({ data: "x".repeat(200) });
      // Headers first: the 413 must arrive before the body is transmitted
      // (decided from Content-Length); the body bytes that follow must be
      // discarded by the transport, not parsed as the next request.
      const session = await openRawSession(server.port!);
      try {
        session.write(
          `POST /upload HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${big.length}\r\nConnection: keep-alive\r\n\r\n`,
        );
        await session.waitFor("BODY_BUDGET_EXCEEDED", 2_000);
        expect(session.transcript()).toContain("HTTP/1.1 413");
        expect(session.peerClosed()).toBe(false); // keep-alive: socket stays open
        session.write(big);
        await Bun.sleep(250);
        session.write(`GET /ping HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
        await session.waitFor('{"pong":true}', 2_000);
        const transcript = session.transcript();
        expect(transcript).toContain("HTTP/1.1 200");
        expect(transcript.indexOf("HTTP/1.1 413")).toBeLessThan(transcript.indexOf("HTTP/1.1 200"));
      } finally {
        session.end();
      }
      expect(handlerRuns).toBe(0);
    } finally {
      await server.lugasLifecycle.shutdown();
    }
  });

  test("rejected upload 413 keep-alive: transport-ceiling bare 413 closes explicitly, fresh connection works", async () => {
    let handlerRuns = 0;
    const app = defineApp({
      routes: {
        "/upload": {
          POST: route({
            body: z.object({ data: z.string() }),
            handler: (ctx) => {
              handlerRuns += 1;
              return json(200, { received: ctx.body.data.length });
            },
          }),
        },
        "/ping": { GET: route({ handler: () => json(200, { pong: true }) }) },
      },
    });
    const server: LugasServer = app.serve({ hostname: "127.0.0.1", port: 0, maxRequestBodySize: 64 });
    try {
      await server.lugasLifecycle.ready;
      const big = JSON.stringify({ data: "x".repeat(200) });
      // The transport ceiling rejects before the framework runs; Bun
      // answers a bare 413 with Connection: close and ends the socket.
      // That is the honest contract: the connection is NOT reusable, the
      // close is explicit (never a hang or a poisoned keep-alive pool),
      // and the next request on a fresh connection succeeds.
      const session = await openRawSession(server.port!);
      let transcript: string;
      try {
        session.write(
          `POST /upload HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${big.length}\r\nConnection: keep-alive\r\n\r\n${big}`,
        );
        // Actual peer termination, distinguished from a wait timeout:
        // the helper reports closure only on the socket close/error event.
        expect(await session.waitPeerClosed(2_000)).toBe(true);
        transcript = session.transcript();
      } finally {
        session.end();
      }
      expect(transcript).toContain("HTTP/1.1 413");
      expect(transcript.toLowerCase()).toContain("connection: close");
      expect(handlerRuns).toBe(0);
      const ping = await fetch(`http://127.0.0.1:${server.port}/ping`, {
        headers: { connection: "close" },
      });
      expect(ping.status).toBe(200);
      expect(await ping.json()).toEqual({ pong: true });
    } finally {
      await server.lugasLifecycle.shutdown();
    }
  });

  test("deadline expiry is not undone by work settling during an event-loop stall", async () => {
    const app = defineApp({
      services: {
        svc: service({
          name: "svc",
          value: {},
          dispose: async () => {
            await Bun.sleep(40);
          },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 20 },
    });
    await server.lugasLifecycle.ready;
    // Stall the loop past both the 20ms deadline and the 40ms disposer:
    // when timers finally run, the overdue disposal must not win the race.
    setTimeout(() => {
      const until = Date.now() + 65;
      while (Date.now() < until) {
        // busy-wait: timers cannot fire during the stall
      }
    }, 10);
    const outcome = await server.lugasLifecycle.shutdown();
    expect(outcome.deadlineExpired).toBe(true);
    expect(outcome.cooperated).toBe(false);
    expect(outcome.disposalCompleted).toBe(false);
    expect(outcome.disposalFailures).toEqual([
      { service: "svc", message: "dispose did not settle within the shutdown deadline" },
    ]);
  });

  test("concurrent shutdown reports rollback failures already observed before its deadline", async () => {
    const never = new Promise<never>(() => {});
    const app = defineApp({
      services: {
        a: service({ name: "a", value: {}, init: () => {}, dispose: () => never }),
        b: service({
          name: "b",
          value: {},
          init: () => {},
          dispose: () => {
            throw new Error("b rollback close failed");
          },
        }),
        c: service({
          name: "c",
          value: {},
          init: async () => {
            await Bun.sleep(65);
            throw new Error("c init failed late");
          },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 125 },
    });
    try {
      // Shutdown starts during init; c fails at ~65ms, b's rollback
      // disposal throws immediately, a's never settles. Shutdown's own
      // 125ms budget expires mid-rollback — b's already-observed failure
      // must be in the outcome, not an empty list.
      const outcome = await server.lugasLifecycle.shutdown();
      expect(outcome.deadlineExpired).toBe(true);
      expect(outcome.disposalCompleted).toBe(false);
      expect(outcome.disposalFailures).toContainEqual({
        service: "b",
        message: "b rollback close failed",
      });
      await expect(server.lugasLifecycle.ready).rejects.toThrow("b rollback close failed");
    } finally {
      await server.stop(true);
    }
  });

  test("shutdown options are snapshotted: later mutation/getter swaps cannot change deadline or leak listeners", async () => {
    const baselineTerm = process.listenerCount("SIGTERM");
    let deadlineReads = 0;
    const shutdown: Record<string, unknown> = { signals: true };
    Object.defineProperty(shutdown, "drainDeadlineMs", {
      enumerable: true,
      get: () => {
        deadlineReads += 1;
        return deadlineReads === 1 ? 10 : Number.NaN;
      },
    });
    const app = defineApp({
      services: { svc: service({ name: "svc", value: {}, dispose: () => {} }) },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: shutdown as never,
    });
    await server.lugasLifecycle.ready;
    expect(process.listenerCount("SIGTERM")).toBe(baselineTerm + 1);
    shutdown.signals = false; // mutation after serve must not leak the listener
    server.lugasLifecycle.track(Bun.sleep(120));
    const outcome = await server.lugasLifecycle.shutdown();
    // The validated 10ms deadline governs, not the getter's later NaN.
    expect(outcome.deadlineExpired).toBe(true);
    expect(outcome.trackedWorkCompleted).toBe(false);
    expect(process.listenerCount("SIGTERM")).toBe(baselineTerm);
  });

  test("deadline above the platform timer range does not overflow-expire cooperative disposal", async () => {
    const app = defineApp({
      services: {
        svc: service({
          name: "svc",
          value: {},
          dispose: async () => {
            await Bun.sleep(30); // outlives an overflow-clamped 1ms timer
          },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 2_147_483_648 },
    });
    await server.lugasLifecycle.ready;
    const startedAt = Date.now();
    const outcome = await server.lugasLifecycle.shutdown();
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(outcome.disposalCompleted).toBe(true);
    expect(outcome.deadlineExpired).toBe(false);
  });

  test("disposer blocking the event loop past the deadline reports expiry and stops further disposal", async () => {
    const events: string[] = [];
    const app = defineApp({
      services: {
        a: service({
          name: "a",
          value: {},
          dispose: () => {
            events.push("dispose:a");
          },
        }),
        b: service({
          name: "b",
          value: {},
          dispose: async () => {
            events.push("dispose:b");
            await Bun.sleep(5);
            Bun.sleepSync(65); // blocks timers; settles ~70ms into a 20ms budget
          },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 20 },
    });
    await server.lugasLifecycle.ready;
    const outcome = await server.lugasLifecycle.shutdown();
    expect(outcome.deadlineExpired).toBe(true);
    expect(outcome.cooperated).toBe(false);
    expect(outcome.disposalCompleted).toBe(false);
    expect(outcome.disposalFailures).toEqual([
      { service: "b", message: "dispose did not settle within the shutdown deadline" },
      { service: "a", message: "dispose not attempted: shutdown deadline expired" },
    ]);
    expect(events).toEqual(["dispose:b"]); // a not started after expiry
  });

  test("tracked work finishing after a short deadline is expiry, not cooperative drain", async () => {
    const app = defineApp({
      services: { svc: service({ name: "svc", value: {}, dispose: () => {} }) },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 5 },
    });
    await server.lugasLifecycle.ready;
    server.lugasLifecycle.track(Bun.sleep(12));
    const outcome = await server.lugasLifecycle.shutdown();
    expect(outcome.deadlineExpired).toBe(true);
    expect(outcome.trackedWorkCompleted).toBe(false);
    expect(outcome.cooperated).toBe(false);
    expect(outcome.disposalCompleted).toBe(false); // withheld under continuing work
  });

  test("exhausted positive budget does not grant later disposers the zero-deadline exemption", async () => {
    const events: string[] = [];
    const app = defineApp({
      services: {
        a: service({
          name: "a",
          value: {},
          dispose: () => {
            events.push("dispose:a");
          },
        }),
        b: service({
          name: "b",
          value: {},
          dispose: () => {
            events.push("dispose:b");
            Bun.sleepSync(35);
          },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 10 },
    });
    await server.lugasLifecycle.ready;
    server.lugasLifecycle.track(Bun.sleep(1));
    const outcome = await server.lugasLifecycle.shutdown();
    // Whether the drain or the first disposer consumes the 10ms budget,
    // the outcome must report expiry and the second disposer must never
    // run under a falsely-successful outcome.
    expect(outcome.deadlineExpired).toBe(true);
    expect(outcome.disposalCompleted).toBe(false);
    expect(events).not.toContain("dispose:a");
  });

  test("timely tracked work observed late after a stall is cooperative; exhausted disposal budget stays distinct", async () => {
    const events: string[] = [];
    const app = defineApp({
      services: {
        svc: service({
          name: "svc",
          value: {},
          dispose: () => {
            events.push("dispose:svc");
          },
        }),
      },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 60 },
    });
    await server.lugasLifecycle.ready;
    let resolveTask!: () => void;
    const task = new Promise<void>((resolve) => {
      resolveTask = resolve;
    });
    server.lugasLifecycle.track(task);
    void task.then(() => Bun.sleepSync(150)); // blocks after settlement, delaying observation
    const shutdown = server.lugasLifecycle.shutdown();
    resolveTask(); // settles immediately, inside the 60ms budget
    const outcome = await shutdown;
    expect(outcome.trackedWorkCompleted).toBe(true); // settled timely, observed late
    expect(outcome.deadlineExpired).toBe(true); // disposal budget exhausted by observation time
    expect(outcome.disposalCompleted).toBe(false);
    expect(outcome.disposalFailures).toEqual([
      { service: "svc", message: "dispose not attempted: shutdown deadline expired" },
    ]);
    expect(events).toEqual([]);
  });

  test("HTTP completion observed before the deadline is not invalidated by later stall-delayed observation", async () => {
    let handlerEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      handlerEntered = resolve;
    });
    let releaseHandler!: () => void;
    const released = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    const app = defineApp({
      services: { svc: service({ name: "svc", value: {}, dispose: () => {} }) },
      routes: {
        "/slow": {
          GET: route({
            handler: async () => {
              handlerEntered();
              await released;
              return json(200, { ok: true });
            },
          }),
        },
      },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 120 },
    });
    await server.lugasLifecycle.ready;
    const response = fetch(`http://127.0.0.1:${server.port}/slow`).then((r) => r.status, () => -1);
    await entered; // handler provably admitted and pending at shutdown start
    let resolveTask!: () => void;
    const task = new Promise<void>((resolve) => {
      resolveTask = resolve;
    });
    server.lugasLifecycle.track(task);
    // Blocking subscriber runs after the settlement timestamp callback,
    // delaying the next drain poll well past the deadline.
    void task.then(() => Bun.sleepSync(150));
    const shutdown = server.lugasLifecycle.shutdown();
    releaseHandler();
    expect(await response).toBe(200);
    await Bun.sleep(40); // several drain polls observe zero pending requests
    resolveTask(); // tracked work settles inside the 120ms budget, then blocks
    const outcome = await shutdown;
    expect(outcome.trackedWorkCompleted).toBe(true);
    expect(outcome.deadlineExpired).toBe(true); // disposal budget exhausted by observation
    expect(outcome.disposalFailures).toEqual([
      { service: "svc", message: "dispose not attempted: shutdown deadline expired" },
    ]);
  });

  test("tracked settlement timestamp is not delayed by another subscriber blocking the loop", async () => {
    const app = defineApp({
      services: { svc: service({ name: "svc", value: {}, dispose: () => {} }) },
      routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 60 },
    });
    await server.lugasLifecycle.ready;
    let resolveTask!: () => void;
    const task = new Promise<void>((resolve) => {
      resolveTask = resolve;
    });
    server.lugasLifecycle.track(task);
    void task.then(() => Bun.sleepSync(90)); // unrelated subscriber blocks after settlement
    setTimeout(() => resolveTask(), 5); // settles ~5ms, inside the 60ms budget
    const outcome = await server.lugasLifecycle.shutdown();
    expect(outcome.trackedWorkCompleted).toBe(true);
    expect(outcome.deadlineExpired).toBe(true); // disposal budget exhausted during the block
    expect(outcome.disposalCompleted).toBe(false);
  });

  test("overdue tracked work settling before first drain observation is expiry, not no-work success", async () => {
    for (const reject of [false, true]) {
      const app = defineApp({
        routes: { "/x": { GET: route({ handler: () => json(200, {}) }) } },
      });
      const server: LugasServer = app.serve({
        hostname: "127.0.0.1",
        port: 0,
        shutdown: { drainDeadlineMs: 30 },
      });
      await server.lugasLifecycle.ready;
      server.lugasLifecycle.track(
        Promise.resolve().then(() => {
          Bun.sleepSync(75); // settles ~75ms into a 30ms budget, before drain observes
          if (reject) throw new Error("late tracked failure");
        }),
      );
      const outcome = await server.lugasLifecycle.shutdown();
      expect(outcome.trackedWorkCompleted).toBe(false);
      expect(outcome.deadlineExpired).toBe(true);
      expect(outcome.cooperated).toBe(false);
      expect(outcome.disposalCompleted).toBe(false);
    }
  });

  test("overdue SSE completion before first drain observation is expiry, not clean shutdown", async () => {
    let writerRef: { close: () => void } | undefined;
    const app = defineApp({
      routes: {
        "/events": {
          GET: route({
            handler: () =>
              sse({
                start: (writer) => {
                  writerRef = writer;
                  writer.send({ event: "init", data: "open" });
                },
              }),
          }),
        },
      },
    });
    const server: LugasServer = app.serve({
      hostname: "127.0.0.1",
      port: 0,
      shutdown: { drainDeadlineMs: 30 },
    });
    await server.lugasLifecycle.ready;
    const stream = await fetch(`http://127.0.0.1:${server.port}/events`);
    const reader = stream.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value!)).toContain("event: init");
    const shutdown = server.lugasLifecycle.shutdown();
    Bun.sleepSync(75); // SSE still open past the 30ms deadline, unobserved
    writerRef!.close();
    const outcome = await shutdown;
    expect(outcome.trackedWorkCompleted).toBe(false);
    expect(outcome.deadlineExpired).toBe(true);
    expect(outcome.cooperated).toBe(false);
    expect(outcome.disposalCompleted).toBe(false);
    await reader.cancel().catch(() => undefined);
  });
});

/**
 * One raw TCP session with explicit peer-termination reporting: closure is
 * observed from the socket close/error event, never inferred from a wait
 * expiring, and the client never closes first in these rows.
 */
async function openRawSession(port: number): Promise<{
  write: (data: string) => void;
  waitFor: (needle: string, boundMs: number) => Promise<void>;
  waitPeerClosed: (boundMs: number) => Promise<boolean>;
  transcript: () => string;
  peerClosed: () => boolean;
  end: () => void;
}> {
  let received = "";
  let closedByPeer = false;
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: {
      data(_socket, data) {
        received += new TextDecoder().decode(data);
      },
      close() {
        closedByPeer = true;
      },
      error() {
        closedByPeer = true;
      },
    },
  });
  return {
    write: (data) => {
      socket.write(data);
    },
    waitFor: async (needle, boundMs) => {
      const deadline = Date.now() + boundMs;
      while (!received.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`raw session never received ${JSON.stringify(needle)}; got: ${received}`);
        await Bun.sleep(15);
      }
    },
    waitPeerClosed: async (boundMs) => {
      const deadline = Date.now() + boundMs;
      while (!closedByPeer && Date.now() < deadline) {
        await Bun.sleep(15);
      }
      return closedByPeer;
    },
    transcript: () => received,
    peerClosed: () => closedByPeer,
    end: () => {
      try {
        socket.end();
      } catch {
        // already closed by the peer
      }
    },
  };
}

/** True only when a fresh TCP connect is refused; false on accept/timeout. */
async function probeTcpRefused(port: number): Promise<boolean> {
  return new Promise<boolean>((resolveProbe) => {
    let settled = false;
    const finish = (value: boolean): void => {
      if (!settled) {
        settled = true;
        resolveProbe(value);
      }
    };
    const timer = setTimeout(() => finish(false), 2_000);
    Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        open(socket) {
          clearTimeout(timer);
          socket.end();
          finish(false); // something accepted: orphan listener
        },
        data() {},
        close() {},
        error(_socket, error) {
          clearTimeout(timer);
          finish((error as { code?: string }).code === "ECONNREFUSED");
        },
        connectError(_socket, error) {
          clearTimeout(timer);
          finish((error as { code?: string }).code === "ECONNREFUSED");
        },
      },
    }).catch((error: unknown) => {
      clearTimeout(timer);
      finish((error as { code?: string }).code === "ECONNREFUSED");
    });
  });
}
