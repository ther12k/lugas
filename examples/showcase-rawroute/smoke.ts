/**
 * showcase-rawroute smoke (CA-25): auth, models, JSON + SSE chat
 * against the mock upstream, budget/usage debit, typed routeTree
 * client, and security defaults — against exported app instances on
 * ephemeral ports.
 */
import { runSmoke, serveApp, check, jsonAt, matches } from "../smoke-helpers";
import { app, createShowcaseApp, DEMO_KEY } from "./app";
import { runClientDemo } from "./client";

const AUTH = { authorization: `Bearer ${DEMO_KEY.key}` };
const CHAT = {
  model: "lugas-mock-1",
  messages: [{ role: "user", content: "halo showcase" }],
  max_tokens: 64,
};

await runSmoke("showcase-rawroute", async () => {
  const { base, stop } = serveApp(app);
  try {
    // Security defaults on the public root: secure headers, no CORS grant.
    const root = await fetch(base);
    matches(await jsonAt(root, 200, "GET /"), { service: "lugas-showcase-rawroute", showcase: true }, "GET /");
    check(root.headers.get("x-content-type-options") === "nosniff", "nosniff header");
    check(root.headers.get("x-frame-options")?.toLowerCase() === "deny", "x-frame-options deny");
    check(root.headers.get("access-control-allow-origin") === null, "no CORS grant by default");

    // Auth: missing and wrong keys are 401; the key is never echoed.
    const anon = await fetch(`${base}v1/models`);
    check(anon.status === 401, `anonymous /v1/models 401 (got ${anon.status})`);
    check((anon.headers.get("www-authenticate") ?? "").includes("Bearer"), "WWW-Authenticate Bearer");
    await anon.text();
    const wrong = await fetch(`${base}v1/models`, { headers: { authorization: "Bearer sk-wrong" } });
    const wrongBody = await wrong.text();
    check(wrong.status === 401 && !wrongBody.includes("sk-wrong"), "wrong key 401, not echoed");

    // Models + budget headers.
    const models = await fetch(`${base}v1/models`, { headers: AUTH });
    check(models.headers.get("x-budget-remaining-tokens") === String(DEMO_KEY.budgetTokens), "budget header");
    const catalog = await jsonAt(models, 200, "GET /v1/models");
    check(catalog.data?.[0]?.id === "lugas-mock-1", "catalog lists lugas-mock-1");

    // JSON chat completion via mock upstream.
    const chat = await jsonAt(
      await fetch(`${base}v1/chat/completions`, {
        method: "POST",
        headers: { ...AUTH, "content-type": "application/json" },
        body: JSON.stringify(CHAT),
      }),
      200,
      "POST /v1/chat/completions",
    );
    check(String(chat.choices?.[0]?.message?.content ?? "").includes("halo showcase"), "JSON reply echoes prompt");
    check(chat.usage?.total_tokens > 0, "JSON usage present");

    // SSE chat completion: content chunks, usage chunk, [DONE].
    const streamRes = await fetch(`${base}v1/chat/completions`, {
      method: "POST",
      headers: { ...AUTH, "content-type": "application/json" },
      body: JSON.stringify({ ...CHAT, stream: true }),
    });
    check(streamRes.status === 200, `SSE status 200 (got ${streamRes.status})`);
    check((streamRes.headers.get("content-type") ?? "").includes("text/event-stream"), "SSE content-type");
    const sseText = await streamRes.text();
    check(sseText.includes('"content":"Mock"') || sseText.includes("Mock"), "SSE content chunk");
    check(sseText.includes('"usage"'), "SSE usage chunk");
    check(sseText.trimEnd().endsWith("data: [DONE]"), "SSE terminates with [DONE]");

    // Usage ledger debited for both calls, reservation refunded to actual.
    const usage = await jsonAt(await fetch(`${base}v1/usage`, { headers: AUTH }), 200, "GET /v1/usage");
    check(usage.requests === 2, `usage requests=2 (got ${usage.requests})`);
    check(usage.used_tokens > 0 && usage.used_tokens < 128, `settled to actual, not reservation (got ${usage.used_tokens})`);
    check(usage.remaining_tokens === usage.budget_tokens - usage.used_tokens, "remaining = budget - used");

    // Typed routeTree client round-trip (fresh ledger via same server).
    const summary = await runClientDemo(base.replace(/\/$/, ""));
    check(summary.models.includes("lugas-mock-1-mini"), "typed client lists models");
    check(summary.usedTokens > usage.used_tokens, "typed client chat debited budget");
  } finally {
    stop();
  }

  // Budget exhaustion: tiny budget rejects before upstream work (429).
  const tiny = serveApp(
    createShowcaseApp({ keys: [{ key: "sk-tiny", id: "tiny", budgetTokens: 10 }] }),
  );
  try {
    const res = await fetch(`${tiny.base}v1/chat/completions`, {
      method: "POST",
      headers: { authorization: "Bearer sk-tiny", "content-type": "application/json" },
      body: JSON.stringify(CHAT),
    });
    const body = await jsonAt(res, 429, "tiny budget chat");
    check(body.error?.code === "insufficient_quota", "429 insufficient_quota");
  } finally {
    tiny.stop();
  }
});
