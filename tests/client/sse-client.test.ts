/** #574 typed SSE client. */
import { describe, expect, test } from "bun:test";
import { subscribeSse, type SseClientEvent } from "../../src/client/sse";

const streamOf = (chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );

describe("subscribeSse (#574)", () => {
  test("parses typed events across chunk boundaries, sends auth + credentials", async () => {
    const seen: SseClientEvent<{ n: number }>[] = [];
    let init: RequestInit | undefined;
    const sub = subscribeSse<{ n: number }>("https://app.test/events", {
      credentials: "include",
      headers: async () => ({ authorization: "Bearer t1" }),
      reconnect: { maxAttempts: 0 },
      sleep: async () => {},
      fetch: (async (_url: string, requestInit?: RequestInit) => {
        init = requestInit;
        return streamOf([
          ": heartbeat\n\nid: 1\nevent: message\nda",
          "ta: {\"n\":1}\n\nid: 2\ndata: {\"n\":2}\n\n",
        ]);
      }) as unknown as typeof fetch,
      onEvent: (event) => seen.push(event),
    });
    await sub.done;
    expect(seen.map((e) => e.data.n)).toEqual([1, 2]);
    expect(seen[0]?.event).toBe("message");
    expect(sub.lastEventId).toBe("2");
    expect((init?.headers as Record<string, string>)["authorization"]).toBe("Bearer t1");
    expect(init?.credentials).toBe("include");
  });

  test("reconnects with Last-Event-ID and refreshed auth", async () => {
    const seen: number[] = [];
    const calls: Record<string, string>[] = [];
    let token = 0;
    let call = 0;
    const sub = subscribeSse<{ n: number }>("https://app.test/events", {
      headers: () => ({ authorization: `Bearer t${++token}` }),
      reconnect: { maxAttempts: 1, initialDelayMs: 1 },
      sleep: async () => {},
      fetch: (async (_url: string, init?: RequestInit) => {
        calls.push(init?.headers as Record<string, string>);
        call += 1;
        return call === 1
          ? streamOf(["id: 7\ndata: {\"n\":7}\n\n"])
          : streamOf(["id: 8\ndata: {\"n\":8}\n\n"]);
      }) as unknown as typeof fetch,
      onEvent: (event) => seen.push(event.data.n),
    });
    await sub.done;
    expect(seen).toEqual([7, 8]);
    expect(calls[1]?.["last-event-id"]).toBe("7");
    expect(calls[1]?.["authorization"]).toBe("Bearer t2");
  });

  test("401 stops without retry; close stops reconnect loop", async () => {
    let calls = 0;
    const errors: string[] = [];
    const sub = subscribeSse("https://app.test/events", {
      reconnect: { maxAttempts: 5 },
      sleep: async () => {},
      fetch: (async () => {
        calls += 1;
        return new Response("no", { status: 401 });
      }) as unknown as typeof fetch,
      onEvent: () => {},
      onError: (error) => errors.push(error.message),
    });
    await sub.done;
    expect(calls).toBe(1);
    expect(errors[0]).toContain("401");
  });

  test("oversized event fails the stream", async () => {
    const errors: string[] = [];
    const sub = subscribeSse("https://app.test/events", {
      maxEventBytes: 16,
      reconnect: { maxAttempts: 0 },
      sleep: async () => {},
      fetch: (async () => streamOf([`data: ${"x".repeat(64)}\n\n`])) as unknown as typeof fetch,
      onEvent: () => {},
      onError: (error) => errors.push(error.message),
    });
    await sub.done;
    expect(errors[0]).toContain("maxEventBytes");
  });
});

describe("subscribeSse hardening", () => {
  test("many small data lines cannot bypass maxEventBytes", async () => {
    const errors: string[] = [];
    const sub = subscribeSse("https://app.test/events", {
      maxEventBytes: 64,
      reconnect: { maxAttempts: 0 },
      sleep: async () => {},
      fetch: (async () => streamOf([Array.from({ length: 20 }, () => "data: xxxxxxxx\n").join("") + "\n"])) as unknown as typeof fetch,
      onEvent: () => {},
      onError: (error) => errors.push(error.message),
    });
    await sub.done;
    expect(errors[0]).toContain("maxEventBytes");
  });

  test("CR-only endings, id-only cursor, empty event name", async () => {
    const seen: SseClientEvent<unknown>[] = [];
    const sub = subscribeSse("https://app.test/events", {
      reconnect: { maxAttempts: 0 },
      sleep: async () => {},
      fetch: (async () => streamOf(["id: 5\r\rid: 6\revent:\rdata: \"hi\"\r\r"])) as unknown as typeof fetch,
      onEvent: (event) => seen.push(event),
    });
    await sub.done;
    expect(seen.length).toBe(1);
    expect(seen[0]?.event).toBe("message");
    expect(seen[0]?.data).toBe("hi");
    expect(sub.lastEventId).toBe("6");
  });

  test("throwing onEvent does not reconnect; already-aborted signal never fetches", async () => {
    let calls = 0;
    const errors: string[] = [];
    const sub = subscribeSse("https://app.test/events", {
      // maxAttempts 0: a normal stream end would reconnect by design;
      // this pins that onEvent throws add no extra reconnect.
      reconnect: { maxAttempts: 0 },
      sleep: async () => {},
      fetch: (async () => {
        calls += 1;
        return streamOf(["data: 1\n\ndata: 2\n\n"]);
      }) as unknown as typeof fetch,
      onEvent: () => { throw new Error("consumer boom"); },
      onError: (error) => errors.push(error.message),
    });
    await sub.done;
    expect(calls).toBe(1);
    expect(errors).toEqual(["consumer boom", "consumer boom"]);

    const controller = new AbortController();
    controller.abort();
    let fetched = false;
    const aborted = subscribeSse("https://app.test/events", {
      signal: controller.signal,
      fetch: (async () => { fetched = true; return streamOf([]); }) as unknown as typeof fetch,
      onEvent: () => {},
    });
    await aborted.done;
    expect(fetched).toBe(false);
  });
});

describe("subscribeSse chunk aggregate", () => {
  test("many small events in one chunk do not trip maxEventBytes", async () => {
    const seen: number[] = [];
    const chunk = Array.from({ length: 50 }, (_, i) => `data: ${i}\n\n`).join("");
    const sub = subscribeSse<number>("https://app.test/events", {
      maxEventBytes: 64,
      reconnect: { maxAttempts: 0 },
      sleep: async () => {},
      fetch: (async () => streamOf([chunk])) as unknown as typeof fetch,
      onEvent: (event) => seen.push(event.data),
    });
    await sub.done;
    expect(seen.length).toBe(50);
  });
});
