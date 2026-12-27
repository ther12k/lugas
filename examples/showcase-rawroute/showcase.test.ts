/**
 * Showcase gateway tests: auth, catalog, JSON/SSE proxying to the mock
 * upstream, budget reserve/settle/refund, typed routeTree client, and
 * security defaults. Each test serves a fresh app instance on an
 * ephemeral loopback port so ledgers never leak between cases.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { createShowcaseApp, DEMO_KEY, mockUpstream, type ShowcaseOptions } from "./app";
import { createShowcaseTree, runClientDemo } from "./client";
import { startRaw } from "./bench";
import * as upstreamHelpers from "./upstream";

const AUTH = { authorization: `Bearer ${DEMO_KEY.key}` };
const CHAT = {
  model: "lugas-mock-1",
  messages: [{ role: "user", content: "halo showcase" }],
  max_tokens: 64,
};

function serve(options: ShowcaseOptions = {}) {
  const server = createShowcaseApp(options).serve({ port: 0, development: false });
  return { base: String(server.url), stop: () => server.stop(true) };
}

const TIGHT_KEY = { ...DEMO_KEY, budgetTokens: 72 }; // exactly one CHAT reservation
const DONE = "data: [DONE]\n\n";
const CONTENT = 'data: {"choices":[{"delta":{"content":"abcdefgh"}}]}\n\n';
const SSE_HEADERS = { "content-type": "text/event-stream" };

function postChat(base: string, body: unknown, headers: Record<string, string> = AUTH, signal?: AbortSignal) {
  return fetch(`${base}v1/chat/completions`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  });
}

async function expectRefund(base: string) {
  expect(await usageOf(base)).toEqual({
    key_id: DEMO_KEY.id,
    budget_tokens: TIGHT_KEY.budgetTokens,
    remaining_tokens: TIGHT_KEY.budgetTokens,
    used_tokens: 0,
    requests: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
  });
}

async function expectRedacted502(response: Response) {
  expect(response.status).toBe(502);
  expect(response.headers.get("x-budget-remaining-tokens")).toBe("72");
  expect(await response.json()).toEqual({
    error: { message: "Upstream request failed.", type: "upstream_error", code: "upstream_unavailable" },
  });
}

async function usageOf(base: string, headers: Record<string, string> = AUTH) {
  const res = await fetch(`${base}v1/usage`, { headers });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    key_id: string;
    budget_tokens: number;
    used_tokens: number;
    remaining_tokens: number;
    requests: number;
    prompt_tokens: number;
    completion_tokens: number;
  };
}

describe("showcase-rawroute gateway", () => {
  test("auth: missing/wrong/conflicting keys 401, x-api-key accepted, key never echoed", async () => {
    const { base, stop } = serve();
    try {
      const anon = await fetch(`${base}v1/models`);
      expect(anon.status).toBe(401);
      expect(anon.headers.get("www-authenticate")).toContain("Bearer");
      await anon.text();

      const wrong = await fetch(`${base}v1/models`, {
        headers: { authorization: "Bearer sk-definitely-wrong" },
      });
      expect(wrong.status).toBe(401);
      expect(await wrong.text()).not.toContain("sk-definitely-wrong");

      const conflict = await fetch(`${base}v1/models`, {
        headers: { authorization: `Bearer ${DEMO_KEY.key}`, "x-api-key": "sk-other" },
      });
      expect(conflict.status).toBe(401);
      await conflict.text();

      const viaHeader = await fetch(`${base}v1/models`, {
        headers: { "x-api-key": DEMO_KEY.key },
      });
      expect(viaHeader.status).toBe(200);
      await viaHeader.text();
    } finally {
      stop();
    }
  });

  test("models catalog + budget headers; unknown model 404 model_not_found", async () => {
    const { base, stop } = serve();
    try {
      const res = await fetch(`${base}v1/models`, { headers: AUTH });
      expect(res.status).toBe(200);
      expect(res.headers.get("x-budget-limit-tokens")).toBe(String(DEMO_KEY.budgetTokens));
      const catalog = (await res.json()) as { data: Array<{ id: string }> };
      expect(catalog.data.map((m) => m.id)).toEqual(["lugas-mock-1", "lugas-mock-1-mini"]);

      const unknown = await postChat(base, { ...CHAT, model: "nope-9000" });
      expect(unknown.status).toBe(404);
      const body = (await unknown.json()) as { error: { code: string } };
      expect(body.error.code).toBe("model_not_found");
      expect((await usageOf(base)).requests).toBe(0);
    } finally {
      stop();
    }
  });

  test("JSON completion settles reservation down to actual usage", async () => {
    const { base, stop } = serve();
    try {
      const res = await postChat(base, CHAT);
      expect(res.status).toBe(200);
      const payload = (await res.json()) as {
        choices: Array<{ message: { content: string } }>;
        usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      };
      expect(payload.choices[0]?.message.content).toContain("halo showcase");
      const usage = await usageOf(base);
      expect(usage.requests).toBe(1);
      expect(usage.used_tokens).toBe(payload.usage.total_tokens);
      expect(usage.used_tokens).toBeLessThan(64); // reservation was prompt + 64
      expect(usage.remaining_tokens).toBe(usage.budget_tokens - usage.used_tokens);
    } finally {
      stop();
    }
  });

  test("a valid JSON completion without usage settles the full reservation", async () => {
    const payload = { choices: [{ message: { role: "assistant", content: "hi" }, finish_reason: "stop" }] };
    const { base, stop } = serve({ keys: [TIGHT_KEY], upstream: async () => Response.json(payload) });
    try {
      const response = await postChat(base, CHAT);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(payload);
      expect(await usageOf(base)).toMatchObject({ used_tokens: 72, remaining_tokens: 0, requests: 1 });
    } finally {
      stop();
    }
  });

  test("SSE completion streams chunks + usage + [DONE] and settles", async () => {
    const { base, stop } = serve();
    try {
      const res = await postChat(base, { ...CHAT, stream: true });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      expect(res.headers.get("cache-control")).toBe("no-store");
      const text = await res.text();
      const frames = text.split("\n\n").filter((f) => f.startsWith("data:"));
      expect(frames.at(-1)).toBe("data: [DONE]");
      const chunks = frames.slice(0, -1).map((f) => JSON.parse(f.slice(5)) as Record<string, unknown>);
      const content = chunks
        .map((c) => (c.choices as Array<{ delta?: { content?: string } }>)?.[0]?.delta?.content ?? "")
        .join("");
      expect(content).toContain("halo showcase");
      const usageChunk = chunks.find((c) => c.usage !== undefined) as
        | { usage: { total_tokens: number } }
        | undefined;
      expect(usageChunk).toBeDefined();
      const usage = await usageOf(base);
      expect(usage.requests).toBe(1);
      if (usageChunk === undefined) throw new Error("usage chunk missing");
      expect(usage.used_tokens).toBe(usageChunk.usage.total_tokens);
    } finally {
      stop();
    }
  });

  test("budget: reservation exceeding remaining budget is 429 before upstream", async () => {
    let upstreamCalls = 0;
    const { base, stop } = serve({
      keys: [{ key: "sk-tiny", id: "tiny", budgetTokens: 40 }],
      upstream: async () => {
        upstreamCalls += 1;
        return Response.json({ ok: true });
      },
    });
    try {
      const res = await postChat(base, CHAT, { authorization: "Bearer sk-tiny" });
      expect(res.status).toBe(429);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("insufficient_quota");
      expect(upstreamCalls).toBe(0);
      const usage = await usageOf(base, { authorization: "Bearer sk-tiny" });
      expect(usage.used_tokens).toBe(0);
      expect(usage.requests).toBe(0);
    } finally {
      stop();
    }
  });

  test("upstream failure refunds the reservation (502, ledger untouched)", async () => {
    const { base, stop } = serve({
      upstream: async () => {
        throw new Error("provider exploded with secret detail");
      },
    });
    try {
      const res = await postChat(base, CHAT);
      expect(res.status).toBe(502);
      const text = await res.text();
      expect(text).not.toContain("secret detail");
      const usage = await usageOf(base);
      expect(usage.used_tokens).toBe(0);
      expect(usage.requests).toBe(0);
    } finally {
      stop();
    }
  });

  test("settle never exceeds the reservation (max_tokens=1, greedy upstream)", async () => {
    const { base, stop } = serve({
      upstream: async () =>
        Response.json({
          id: "chatcmpl-greedy",
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: "x" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 9999, completion_tokens: 9999, total_tokens: 19998 },
        }),
    });
    try {
      const res = await postChat(base, { ...CHAT, max_tokens: 1 });
      expect(res.status).toBe(200);
      await res.text();
      const usage = await usageOf(base);
      // Reservation was prompt estimate + 1; charge is capped there.
      expect(usage.used_tokens).toBeLessThan(20);
      expect(usage.remaining_tokens).toBeGreaterThan(0);
    } finally {
      stop();
    }
  });

  test("mini model weights completion tokens at half rate", async () => {
    const { base, stop } = serve();
    try {
      const res = await postChat(base, { ...CHAT, model: "lugas-mock-1-mini" });
      expect(res.status).toBe(200);
      const payload = (await res.json()) as {
        usage: { prompt_tokens: number; completion_tokens: number };
      };
      const usage = await usageOf(base);
      expect(usage.used_tokens).toBe(
        payload.usage.prompt_tokens + Math.ceil(payload.usage.completion_tokens * 0.5),
      );
    } finally {
      stop();
    }
  });

  test("security defaults: secure headers, no CORS grant, strict body, 64KiB budget, no stack leak", async () => {
    const { base, stop } = serve();
    try {
      const root = await fetch(base, { headers: { origin: "https://evil.example" } });
      expect(root.status).toBe(200);
      expect(root.headers.get("x-content-type-options")).toBe("nosniff");
      expect(root.headers.get("x-frame-options")?.toLowerCase()).toBe("deny");
      expect(root.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(root.headers.get("access-control-allow-origin")).toBeNull();
      await root.text();

      // Unknown fields are rejected by the strict schema (422), not ignored.
      const extra = await postChat(base, { ...CHAT, admin: true });
      expect(extra.status).toBe(422);
      await extra.text();

      // Oversized body hits the 64 KiB framework budget (413).
      const oversized = await postChat(base, {
        ...CHAT,
        messages: [{ role: "user", content: "x".repeat(100_000) }],
      });
      expect(oversized.status).toBe(413);
      await oversized.text();

      // Unknown route: 404 with secure headers and no stack/internal leak.
      const missing = await fetch(`${base}v1/nope`, { headers: AUTH });
      expect(missing.status).toBe(404);
      expect(missing.headers.get("x-content-type-options")).toBe("nosniff");
      const missingText = await missing.text();
      expect(missingText).not.toContain("at Object");
      expect(missingText).not.toContain("showcase-rawroute/app.ts");

      // Health is public and lifecycle-backed.
      const health = await fetch(`${base}health`);
      expect(health.status).toBe(200);
      await health.text();
    } finally {
      stop();
    }
  });

  test("invalid upstream usage cannot corrupt accounting (JSON 502 refund, SSE ignored)", async () => {
    const jsonBad = serve({
      upstream: async () =>
        Response.json({
          id: "chatcmpl-bad",
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: "x" }, finish_reason: "stop" }],
          usage: { prompt_tokens: -100, completion_tokens: -5, total_tokens: -105 },
        }),
    });
    try {
      const res = await postChat(jsonBad.base, CHAT);
      expect(res.status).toBe(502);
      await res.text();
      const usage = await usageOf(jsonBad.base);
      expect(usage.used_tokens).toBe(0);
      expect(usage.remaining_tokens).toBe(usage.budget_tokens);
      expect(usage.requests).toBe(0);
    } finally {
      jsonBad.stop();
    }

    const sseBad = serve({
      upstream: async () =>
        new Response(
          'data: {"choices":[{"delta":{"content":"halo"}}]}\n\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":-100,"completion_tokens":-5}}\n\n' +
            "data: [DONE]\n\n",
          { headers: { "content-type": "text/event-stream" } },
        ),
    });
    try {
      const res = await postChat(sseBad.base, { ...CHAT, stream: true });
      expect(res.status).toBe(200);
      await res.text();
      const usage = await usageOf(sseBad.base);
      expect(usage.used_tokens).toBeGreaterThanOrEqual(0);
      expect(usage.remaining_tokens).toBeLessThanOrEqual(usage.budget_tokens);
    } finally {
      sseBad.stop();
    }
  });

  test("stream failing or ending before first content is 502 with refund", async () => {
    const failing = serve({
      upstream: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.error(new Error("upstream died"));
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    });
    try {
      const res = await postChat(failing.base, { ...CHAT, stream: true });
      expect(res.status).toBe(502);
      await res.text();
      const usage = await usageOf(failing.base);
      expect(usage.used_tokens).toBe(0);
      expect(usage.requests).toBe(0);
    } finally {
      failing.stop();
    }

    const empty = serve({
      upstream: async () =>
        new Response(new ReadableStream<Uint8Array>({ start: (c) => c.close() }), {
          headers: { "content-type": "text/event-stream" },
        }),
    });
    try {
      const res = await postChat(empty.base, { ...CHAT, stream: true });
      expect(res.status).toBe(502);
      await res.text();
      const usage = await usageOf(empty.base);
      expect(usage.used_tokens).toBe(0);
      expect(usage.requests).toBe(0);
    } finally {
      empty.stop();
    }
  });

  test("usage: null is invalid upstream output, not a leaked reservation", async () => {
    const { base, stop } = serve({
      keys: [{ key: "sk-small", id: "small", budgetTokens: 20 }],
      upstream: async () =>
        Response.json({
          id: "chatcmpl-null-usage",
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: "x" }, finish_reason: "stop" }],
          usage: null,
        }),
    });
    try {
      const res = await postChat(base, { ...CHAT, max_tokens: 1 }, { authorization: "Bearer sk-small" });
      expect(res.status).toBe(502);
      await res.text();
      const usage = await usageOf(base, { authorization: "Bearer sk-small" });
      expect(usage.used_tokens).toBe(0);
      expect(usage.remaining_tokens).toBe(20);
      expect(usage.requests).toBe(0);
    } finally {
      stop();
    }
  });

  test("heartbeat/role-only/truncated frames then error: 502 refund, no commit", async () => {
    const prefixes = [
      ": heartbeat\n\n",
      'data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{"content":"trunc',
      // Complete JSON line but no blank-line delimiter: incomplete event.
      'data: {"choices":[{"delta":{"content":"halo"},"finish_reason":null}]}\n',
    ];
    for (const prefix of prefixes) {
      const { base, stop } = serve({
        upstream: async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode(prefix));
              },
              pull(controller) {
                controller.error(new Error("upstream died mid-stream"));
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          ),
      });
      try {
        const res = await postChat(base, { ...CHAT, stream: true });
        expect(res.status).toBe(502);
        await res.text();
        const usage = await usageOf(base);
        expect(usage.used_tokens).toBe(0);
        expect(usage.requests).toBe(0);
      } finally {
        stop();
      }
    }
  });

  test("[DONE] without blank-line delimiter then EOF: 502 refund", async () => {
    const { base, stop } = serve({
      upstream: async () =>
        new Response("data: [DONE]\n", { headers: { "content-type": "text/event-stream" } }),
    });
    try {
      const res = await postChat(base, { ...CHAT, stream: true });
      expect(res.status).toBe(502);
      await res.text();
      const usage = await usageOf(base);
      expect(usage.used_tokens).toBe(0);
      expect(usage.requests).toBe(0);
    } finally {
      stop();
    }
  });

  test.each(["consumed", "locked"])("%s upstream SSE body refunds and allows a retry", async (mode) => {
    let calls = 0;
    let releaseLock: (() => void) | undefined;
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstream: async (request) => {
        if (++calls > 1) return mockUpstream(request);
        const response = new Response(CONTENT + DONE, { headers: SSE_HEADERS });
        if (mode === "consumed") await response.text();
        else {
          const reader = response.body!.getReader();
          releaseLock = () => reader.releaseLock();
        }
        return response;
      },
    });
    try {
      await expectRedacted502(await postChat(base, { ...CHAT, stream: true }));
      await expectRefund(base);
      const retry = await postChat(base, { ...CHAT, stream: true });
      expect(retry.status).toBe(200);
      expect(await retry.text()).toEndWith(DONE);
      expect((await usageOf(base)).requests).toBe(1);
      expect(calls).toBe(2);
    } finally {
      releaseLock?.();
      stop();
    }
  });

  test.each([
    ["empty JSON", false, "{}"],
    ["invalid choices", false, '{"choices":[{"message":{},"finish_reason":"stop"}]}'],
    ["JSON provider error", false, '{"error":{"message":"private provider detail"}}'],
    ["JSON provider error with plausible choices", false, '{"error":{"message":"private provider detail"},"choices":[{"message":{"role":"assistant","content":"hi"},"finish_reason":"stop"}]}'],
    ["JSON choice-level provider error", false, '{"choices":[{"error":{"message":"private provider detail"},"message":{"role":"assistant","content":null},"finish_reason":"stop"}]}'],
    ["SSE provider event", true, 'event: error\ndata: {"message":"private provider detail"}\n\n' + DONE],
    ["SSE error envelope", true, 'data: {"error":{"message":"private provider detail"},"choices":[{"finish_reason":"stop"}]}\n\n' + DONE],
    ["SSE invalid finish", true, 'data: {"choices":[{"finish_reason":"provider_error"}]}\n\n' + DONE],
    ["SSE malformed multiline", true, CONTENT.slice(0, -1) + "data: not JSON\n\n" + DONE],
    ["SSE usage-only prefix", true, 'data: {"choices":[],"usage":{"prompt_tokens":8,"completion_tokens":5}}\n\n'],
  ] as const)("%s before commit is a redacted 502 with refund", async (_label, stream, wire) => {
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstream: async () => new Response(wire, { headers: stream ? SSE_HEADERS : { "content-type": "application/json" } }),
    });
    try {
      await expectRedacted502(await postChat(base, { ...CHAT, stream }));
      await expectRefund(base);
    } finally {
      stop();
    }
  });

  test.each([
    ["multiline content", 'data: {"choices":[\ndata: {"delta":{"content":"hé😊xyz"}}]}\n\n' + DONE, 10],
    ["multiline usage", CONTENT + 'data: {"choices":[],\r\ndata: "usage":{"prompt_tokens":8,\r\ndata: "completion_tokens":5}}\r\n\r\n' + DONE, 13],
    ["CR-only", (CONTENT + DONE).replaceAll("\n", "\r"), 10],
    ["mixed endings", CONTENT.replace("\n\n", "\r\n\r") + DONE.replace("\n\n", "\r\r\n"), 10],
  ] as const)("SSE %s accounts by event and forwards byte-for-byte", async (_label, wire, tokens) => {
    const bytes = new TextEncoder().encode(wire);
    const { base, stop } = serve({
      upstream: async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          // Split CRLF and UTF-8 code points across upstream reads.
          for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      }), { headers: SSE_HEADERS }),
    });
    try {
      const response = await postChat(base, { ...CHAT, stream: true });
      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
      expect((await usageOf(base)).used_tokens).toBe(tokens);
    } finally {
      stop();
    }
  });

  test.each(["same chunk", "later chunk", "split CRLF"])("[DONE] freezes usage and drops trailing SSE bytes (%s)", async (placement) => {
    const usage = 'data: {"choices":[],"usage":{"prompt_tokens":8,"completion_tokens":1}}\n\n';
    const terminal = placement === "split CRLF" ? DONE.replaceAll("\n", "\r\n") : DONE;
    const completed = CONTENT + usage + terminal;
    const trailing = 'data: {"choices":[],"usage":{"prompt_tokens":8,"completion_tokens":64}}\n\n';
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstream: async () => {
        const encoder = new TextEncoder();
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            if (placement === "same chunk") controller.enqueue(encoder.encode(completed + trailing));
            else {
              controller.enqueue(encoder.encode(CONTENT));
              if (placement === "split CRLF") {
                controller.enqueue(encoder.encode(usage + terminal.slice(0, -1)));
                controller.enqueue(encoder.encode("\n" + trailing));
              } else {
                controller.enqueue(encoder.encode(usage + terminal));
                controller.enqueue(encoder.encode(trailing));
              }
            }
            controller.close();
          },
        }), { headers: SSE_HEADERS });
      },
    });
    try {
      const response = await postChat(base, { ...CHAT, stream: true });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(completed);
      expect(await usageOf(base)).toMatchObject({ requests: 1, used_tokens: 9, remaining_tokens: 63, prompt_tokens: 8, completion_tokens: 1 });
    } finally {
      stop();
    }
  });

  test.each(["LF", "CR"])("[DONE] with %s settles reported usage without waiting for upstream EOF", async (ending) => {
    const eol = ending === "CR" ? "\r" : "\n";
    const content = CONTENT.replace("abcdefgh", "abcd").replaceAll("\n", eol);
    const terminal = ('data: {"choices":[],"usage":{"prompt_tokens":8,"completion_tokens":5}}\n\n' + DONE).replaceAll("\n", eol);
    let upstreamSignal: AbortSignal | undefined;
    let cancellations = 0;
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstreamTimeoutMs: 500,
      upstream: async ({ signal }) => {
        upstreamSignal = signal;
        const encoder = new TextEncoder();
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(content));
            controller.enqueue(encoder.encode(terminal));
            // Deliberately never close; [DONE] must end the gateway response.
          },
          cancel() { cancellations += 1; },
        }, { highWaterMark: 0 }), { headers: SSE_HEADERS });
      },
    });
    try {
      const response = await postChat(base, { ...CHAT, stream: true });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(content + terminal);
      expect(await usageOf(base)).toMatchObject({ requests: 1, used_tokens: 13, remaining_tokens: 59, prompt_tokens: 8, completion_tokens: 5 });
      expect(cancellations).toBe(1);
      expect(upstreamSignal?.aborted).toBe(false);
    } finally {
      stop();
    }
  });

  test("JSON consumption preserves UTF-8 split across body chunks", async () => {
    const payload = {
      choices: [{ message: { role: "assistant", content: "hé😊" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 8, completion_tokens: 1 },
    };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstream: async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      }), { headers: { "content-type": "application/json" } }),
    });
    try {
      const response = await postChat(base, CHAT);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(payload);
      expect(await usageOf(base)).toMatchObject({ requests: 1, used_tokens: 9, remaining_tokens: 63 });
    } finally {
      stop();
    }
  });

  test("a 50ms JSON deadline refunds and stops pulling a body that ignores the upstream signal", async () => {
    const cleanup = Promise.withResolvers<void>();
    let upstreamSignal: AbortSignal | undefined;
    let pulls = 0;
    let cancellations = 0;
    let stopFeeding = false;
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstreamTimeoutMs: 50,
      upstream: async ({ signal }) => {
        upstreamSignal = signal;
        const encoder = new TextEncoder();
        return new Response(new ReadableStream<Uint8Array>({
          async pull(controller) {
            const first = ++pulls === 1;
            await Bun.sleep(10);
            if (cancellations === 0 && !stopFeeding) controller.enqueue(encoder.encode(first ? '{"choices":[' : " "));
          },
          cancel() {
            cancellations += 1;
            return cleanup.promise; // Adapter cleanup must not delay the 502.
          },
        }, { highWaterMark: 0 }), { headers: { "content-type": "application/json" } });
      },
    });
    try {
      await expectRedacted502(await postChat(base, CHAT));
      const pullsAt502 = pulls;
      const cancellationsAt502 = cancellations;
      expect(upstreamSignal?.aborted).toBe(true);
      expect(pullsAt502).toBeGreaterThan(0);
      await expectRefund(base);
      await Bun.sleep(150);
      expect(pulls).toBe(pullsAt502);
      expect(cancellationsAt502).toBe(1);
      expect(cancellations).toBe(1);
      await expectRefund(base);
    } finally {
      stopFeeding = true;
      cleanup.resolve();
      stop();
    }
  });

  test("disconnect during upstream acquisition refunds before an ignoring adapter returns", async () => {
    const started = Promise.withResolvers<AbortSignal>();
    const release = Promise.withResolvers<Response>();
    const discarded = Promise.withResolvers<void>();
    const client = new AbortController();
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstream: async ({ signal }) => {
        started.resolve(signal);
        return release.promise;
      },
    });
    try {
      const pending = postChat(base, { ...CHAT, stream: true }, AUTH, client.signal).catch(() => undefined);
      const signal = await started.promise;
      const aborted = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      expect((await usageOf(base)).used_tokens).toBe(72);
      client.abort();
      expect(await pending).toBeUndefined();
      await aborted;
      expect(signal.aborted).toBe(true);
      await expectRefund(base);

      // Even a late response already holding valid content must not charge.
      release.resolve(new Response(new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new TextEncoder().encode(CONTENT + DONE)); },
        cancel() { discarded.resolve(); },
      }), { headers: SSE_HEADERS }));
      await discarded.promise;
      await expectRefund(base);
    } finally {
      client.abort();
      stop();
    }
  });

  test.each(["disconnect", "timeout"])("%s while reading a role-only SSE prefix refunds and cancels the reader", async (mode) => {
    const reading = Promise.withResolvers<AbortSignal>();
    const cancelled = Promise.withResolvers<void>();
    const client = new AbortController();
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstreamTimeoutMs: mode === "timeout" ? 100 : 10_000,
      upstream: async ({ signal }) => {
        let sentRole = false;
        return new Response(new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sentRole) reading.resolve(signal);
            else {
              controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n'));
              sentRole = true;
            }
          },
          cancel() { cancelled.resolve(); },
        }, { highWaterMark: 0 }), { headers: SSE_HEADERS });
      },
    });
    try {
      const pending = postChat(base, { ...CHAT, stream: true }, AUTH, client.signal).catch(() => undefined);
      const signal = await reading.promise;
      if (mode === "disconnect") client.abort();
      const response = await pending;
      await cancelled.promise;
      expect(signal.aborted).toBe(true);
      if (mode === "disconnect") expect(response).toBeUndefined();
      else {
        if (response === undefined) throw new Error("Expected a gateway response on upstream timeout");
        await expectRedacted502(response);
      }
      await expectRefund(base);
    } finally {
      client.abort();
      stop();
    }
  });

  test("post-commit disconnect settles partial content once, ignoring reported usage", async () => {
    const cancelled = Promise.withResolvers<void>();
    const client = new AbortController();
    const prefix = CONTENT + 'data: {"choices":[],"usage":{"prompt_tokens":8,"completion_tokens":64}}\n\n';
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstream: async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new TextEncoder().encode(prefix)); },
        cancel() { cancelled.resolve(); },
      }), { headers: SSE_HEADERS }),
    });
    try {
      const response = await postChat(base, { ...CHAT, stream: true }, AUTH, client.signal);
      expect(response.status).toBe(200);
      const reader = response.body!.getReader();
      const { value } = await reader.read();
      expect(new TextDecoder().decode(value)).toBe(prefix);
      client.abort();
      await cancelled.promise;
      expect(await usageOf(base)).toMatchObject({ requests: 1, used_tokens: 10, prompt_tokens: 8, completion_tokens: 2 });
    } finally {
      client.abort();
      stop();
    }
  });

  test("post-commit provider error closes SSE and drops the chunk that completes the error event", async () => {
    const release = Promise.withResolvers<void>();
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstream: async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new TextEncoder().encode(CONTENT)); },
        async pull(controller) {
          await release.promise;
          controller.enqueue(new TextEncoder().encode('event: error\ndata: private provider detail\n\n' + DONE));
          controller.close();
        },
      }, { highWaterMark: 0 }), { headers: SSE_HEADERS }),
    });
    try {
      const response = await postChat(base, { ...CHAT, stream: true });
      expect(response.status).toBe(200);
      release.resolve();
      expect(await response.text()).toBe(CONTENT);
      expect(await usageOf(base)).toMatchObject({ requests: 1, used_tokens: 10, prompt_tokens: 8, completion_tokens: 2 });
    } finally {
      release.resolve();
      stop();
    }
  });

  test("truncated SSE EOF without [DONE] settles partial content, ignoring reported usage", async () => {
    const wire = CONTENT + 'data: {"choices":[],"usage":{"prompt_tokens":8,"completion_tokens":64}}\n\n';
    const { base, stop } = serve({
      keys: [TIGHT_KEY],
      upstream: async () => new Response(wire, { headers: SSE_HEADERS }),
    });
    try {
      const response = await postChat(base, { ...CHAT, stream: true });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(wire);
      // Not the reported 8+64=72: EOF before [DONE] is truncation, so
      // settle prompt + ceil(8 content chars / 4) = 10 like disconnect.
      expect(await usageOf(base)).toMatchObject({ requests: 1, used_tokens: 10, prompt_tokens: 8, completion_tokens: 2 });
    } finally {
      stop();
    }
  });

  test("cumulative provider counts saturate at the safe integer limit", async () => {
    const max = Number.MAX_SAFE_INTEGER;
    const { base, stop } = serve({
      upstream: async () => Response.json({
        choices: [{ message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
        usage: { prompt_tokens: max, completion_tokens: max },
      }),
    });
    try {
      for (let i = 0; i < 3; i++) {
        const res = await postChat(base, CHAT);
        expect(res.status).toBe(200);
        await res.text();
      }
      expect(await usageOf(base)).toMatchObject({ requests: 3, used_tokens: 216, prompt_tokens: max, completion_tokens: max });
    } finally {
      stop();
    }
  });

  test("bench raw arm validates like the showcase (parity probe)", async () => {
    const raw = startRaw();
    const { base, stop } = serve();
    try {
      const rawBase = String(raw.url);
      const cases: unknown[] = [
        { ...CHAT, messages: [{ role: "user", content: "hi", admin: true }] },
        { ...CHAT, temperature: 9 },
        { ...CHAT, stream: "yes" },
        { ...CHAT, extra: 1 },
        { ...CHAT, messages: [null] },
        CHAT,
      ];
      for (const body of cases) {
        const [lugasRes, rawRes] = await Promise.all([
          postChat(base, body),
          postChat(rawBase, body),
        ]);
        expect(rawRes.status).toBe(lugasRes.status);
        await Promise.all([lugasRes.text(), rawRes.text()]);
      }
    } finally {
      raw.stop(true);
      stop();
    }
  });

  test("both bench arms consume one upstream JSON Response and create one deadline per chat", async () => {
    const raw = startRaw();
    const { base, stop } = serve({ keys: [{ ...DEMO_KEY, budgetTokens: Number.MAX_SAFE_INTEGER }] });
    const timeout = spyOn(AbortSignal, "timeout");
    const readJson = spyOn(upstreamHelpers, "readJson");
    try {
      const results: unknown[] = [];
      for (const url of [base, String(raw.url)]) {
        timeout.mockClear();
        readJson.mockClear();
        const response = await postChat(url, CHAT);
        expect(response.status).toBe(200);
        const { created: _created, ...completion } = JSON.parse(await response.text());
        expect(timeout).toHaveBeenCalledTimes(1);
        expect(readJson).toHaveBeenCalledTimes(1);
        results.push([completion, response.headers.get("x-budget-remaining-tokens")]);
      }
      expect(results[0]).toEqual(results[1]);
    } finally {
      readJson.mockRestore();
      timeout.mockRestore();
      raw.stop(true);
      stop();
    }
  });

  test("typed routeTree client: models -> chat -> usage", async () => {
    const { base, stop } = serve();
    try {
      const summary = await runClientDemo(base.replace(/\/$/, ""));
      expect(summary.models).toEqual(["lugas-mock-1", "lugas-mock-1-mini"]);
      expect(summary.reply).toContain("halo dari typed client");
      expect(summary.usedTokens).toBeGreaterThan(0);
      expect(summary.remainingTokens).toBe(DEMO_KEY.budgetTokens - summary.usedTokens);

      const tree = createShowcaseTree(base.replace(/\/$/, ""), "sk-wrong");
      const denied = await tree.models();
      expect(denied.ok).toBe(false);
      expect(denied.status).toBe(401);
    } finally {
      stop();
    }
  });
});
