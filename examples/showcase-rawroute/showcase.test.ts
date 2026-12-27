/**
 * Showcase gateway tests: auth, catalog, JSON/SSE proxying to the mock
 * upstream, budget reserve/settle/refund, typed routeTree client, and
 * security defaults. Each test serves a fresh app instance on an
 * ephemeral loopback port so ledgers never leak between cases.
 */
import { describe, expect, test } from "bun:test";
import { createShowcaseApp, DEMO_KEY, type ShowcaseOptions } from "./app";
import { createShowcaseTree, runClientDemo } from "./client";
import { startRaw } from "./bench";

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

function postChat(base: string, body: unknown, headers: Record<string, string> = AUTH) {
  return fetch(`${base}v1/chat/completions`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function usageOf(base: string, headers: Record<string, string> = AUTH) {
  const res = await fetch(`${base}v1/usage`, { headers });
  expect(res.status).toBe(200);
  return (await res.json()) as {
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

  test("bench raw twin validates like the showcase (parity probe)", async () => {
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
