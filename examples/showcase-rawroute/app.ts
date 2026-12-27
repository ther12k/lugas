/**
 * Showcase: a mini AI gateway ("RawRoute-style") built on Lugas.
 *
 * This is a SHOWCASE, not the RawRoute production service and not a
 * framework feature: it composes only public Lugas exports (`defineApp`,
 * `guard`, `route`, `json`, secure headers, health, body budget) with
 * application-owned state to show the shape of an OpenAI-compatible
 * gateway:
 *
 * - API-key auth (`Authorization: Bearer <key>` or `x-api-key`), compared
 *   in constant time over SHA-256 digests; keys are never logged or echoed.
 * - `GET  /v1/models`            — model catalog.
 * - `POST /v1/chat/completions`  — proxied to an injectable upstream;
 *   the default upstream is an in-process MOCK that answers JSON or an
 *   SSE stream (`stream: true`) ending in `[DONE]`, with a final usage
 *   chunk. No real provider is contacted and no provider key exists here.
 * - `GET  /v1/usage`             — per-key budget/usage ledger.
 * - Budget: each key owns a token budget. A completion RESERVES
 *   `promptTokens + max_tokens` (weighted by the model's multiplier)
 *   before the upstream call and SETTLES to actual usage afterwards,
 *   refunding the difference — including partial settlement when a
 *   streaming client disconnects. Insufficient budget is a 429
 *   `insufficient_quota` before any upstream work happens.
 * - Security defaults: `secureHeaders: true`, a 64 KiB body budget,
 *   strict request schemas (unknown fields rejected), no CORS policy
 *   (so no `Access-Control-Allow-Origin` is ever emitted), loopback
 *   bind in `server.ts`, and redacted framework errors.
 *
 * State is in-memory and resets on restart. Demo key only — a real
 * gateway needs durable storage, hashed-at-rest keys, rate limiting,
 * and provider credentials managed outside the process.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { defineApp, guard, json, route } from "../../src/index";

/** One configured API key. `key` is the secret; `id` is safe to display. */
export type ShowcaseKey = {
  readonly key: string;
  readonly id: string;
  readonly budgetTokens: number;
};

/** Normalized request handed to the upstream (mock by default). */
export type UpstreamRequest = {
  readonly model: string;
  readonly messages: ReadonlyArray<{ readonly role: string; readonly content: string }>;
  readonly stream: boolean;
  readonly maxTokens: number;
  readonly temperature?: number;
  readonly signal: AbortSignal;
};

/**
 * Upstream port: returns a chat-completion JSON `Response`, or an SSE
 * `Response` when `stream` is true. Swap in a real provider `fetch`
 * proxy here in a real deployment; the showcase ships a mock.
 */
export type ShowcaseUpstream = (request: UpstreamRequest) => Promise<Response>;

export type ShowcaseOptions = {
  readonly keys?: readonly ShowcaseKey[];
  readonly upstream?: ShowcaseUpstream;
  /** Per-request upstream deadline. Default 10s. */
  readonly upstreamTimeoutMs?: number;
};

export const DEMO_KEY: ShowcaseKey = { key: "sk-showcase-demo", id: "demo", budgetTokens: 10_000 };

/** Model catalog. `multiplier` weights completion tokens against budget. */
export const MODELS = [
  { id: "lugas-mock-1", object: "model", owned_by: "showcase", multiplier: 1 },
  { id: "lugas-mock-1-mini", object: "model", owned_by: "showcase", multiplier: 0.5 },
] as const;

type ModelId = (typeof MODELS)[number]["id"];

const BODY_BUDGET_BYTES = 64 * 1024;
const DEFAULT_MAX_TOKENS = 256;

const authHeadersSchema = z.object({
  authorization: z.string().max(512).optional(),
  "x-api-key": z.string().max(512).optional(),
});

const chatBodySchema = z.strictObject({
  model: z.string().min(1).max(128),
  messages: z
    .array(
      z.strictObject({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string().min(1).max(8_000),
      }),
    )
    .min(1)
    .max(32),
  stream: z.boolean().optional(),
  max_tokens: z.number().int().min(1).max(1_024).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

/** Rough token estimate (chars/4 + per-message overhead). Showcase-grade. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/** Upstream usage is untrusted: only non-negative safe integers count. */
function validTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function promptTokens(messages: UpstreamRequest["messages"]): number {
  return messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
}

type Ledger = {
  budgetTokens: number;
  usedTokens: number;
  requests: number;
  promptTokens: number;
  completionTokens: number;
};

function errorBody(message: string, type: string, code: string) {
  return { error: { message, type, code } };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Deterministic mock upstream. The reply echoes a bounded slice of the
 * last user message so tests can assert content without a provider.
 * Streaming emits role/content/finish/usage chunks then `[DONE]`,
 * mirroring the OpenAI SSE shape (usage chunk included, as with
 * `stream_options.include_usage`).
 */
export const mockUpstream: ShowcaseUpstream = async (request) => {
  const lastUser = [...request.messages].reverse().find((m) => m.role === "user");
  const fullReply = `Mock reply from ${request.model}: ${(lastUser?.content ?? "").slice(0, 80)}`;
  // Respect max_tokens like a real provider: ~4 chars per token.
  const reply = fullReply.slice(0, Math.max(4, request.maxTokens * 4));
  const usage = {
    prompt_tokens: promptTokens(request.messages),
    completion_tokens: estimateTokens(reply),
    total_tokens: 0,
  };
  usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
  const id = `chatcmpl-mock-${digest(reply).toString("hex").slice(0, 12)}`;
  const created = Math.floor(Date.now() / 1000);

  if (!request.stream) {
    return json(200, {
      id,
      object: "chat.completion",
      created,
      model: request.model,
      choices: [
        { index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" },
      ],
      usage,
    });
  }

  const encoder = new TextEncoder();
  const words = reply.split(" ");
  const chunks: string[] = [
    `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: request.model, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] })}\n\n`,
    ...words.map(
      (word, i) =>
        `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: request.model, choices: [{ index: 0, delta: { content: i === 0 ? word : ` ${word}` }, finish_reason: null }] })}\n\n`,
    ),
    `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: request.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`,
    `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: request.model, choices: [], usage })}\n\n`,
    "data: [DONE]\n\n",
  ];
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } },
  );
};

/**
 * Build the showcase app. A factory (not only a singleton) so tests and
 * the bench can run isolated ledgers, tiny budgets, and failing
 * upstreams without touching the demo instance.
 */
export function createShowcaseApp(options: ShowcaseOptions = {}) {
  const keys = options.keys ?? [DEMO_KEY];
  if (keys.length === 0) throw new Error("showcase: at least one API key is required");
  if (new Set(keys.map((k) => k.id)).size !== keys.length) {
    throw new Error("showcase: API key ids must be unique");
  }
  for (const entry of keys) {
    if (!Number.isSafeInteger(entry.budgetTokens) || entry.budgetTokens < 0) {
      throw new Error(`showcase: budgetTokens for key '${entry.id}' must be a non-negative integer`);
    }
  }
  const upstream = options.upstream ?? mockUpstream;
  const upstreamTimeoutMs = options.upstreamTimeoutMs ?? 10_000;

  const keyDigests = keys.map((entry) => ({ entry, hash: digest(entry.key) }));
  const ledgers = new Map<string, Ledger>(
    keys.map((entry) => [
      entry.id,
      {
        budgetTokens: entry.budgetTokens,
        usedTokens: 0,
        requests: 0,
        promptTokens: 0,
        completionTokens: 0,
      },
    ]),
  );

  const requireApiKey = guard({
    name: "requireApiKey",
    handler: (ctx) => {
      const bearer = /^Bearer\s+(\S+)$/i.exec(ctx.request.headers.get("authorization")?.trim() ?? "")?.[1];
      const headerKey = ctx.request.headers.get("x-api-key")?.trim() || undefined;
      if (bearer !== undefined && headerKey !== undefined && bearer !== headerKey) {
        return json(401, errorBody("Conflicting API keys presented.", "auth_error", "invalid_api_key"), {
          headers: { "www-authenticate": "Bearer" },
        });
      }
      const presented = bearer ?? headerKey;
      if (presented === undefined) {
        return json(401, errorBody("Missing API key.", "auth_error", "invalid_api_key"), {
          headers: { "www-authenticate": "Bearer" },
        });
      }
      // Compare digests against every configured key (no early exit on
      // length or prefix); the presented key is never echoed or logged.
      const presentedHash = digest(presented);
      let matched: ShowcaseKey | undefined;
      for (const { entry, hash } of keyDigests) {
        if (timingSafeEqual(presentedHash, hash)) matched = entry;
      }
      if (matched === undefined) {
        return json(401, errorBody("Invalid API key.", "auth_error", "invalid_api_key"), {
          headers: { "www-authenticate": "Bearer" },
        });
      }
      return { apiKeyId: matched.id };
    },
  });

  function ledgerOf(ctx: { apiKeyId?: unknown }): Ledger {
    const ledger = typeof ctx.apiKeyId === "string" ? ledgers.get(ctx.apiKeyId) : undefined;
    if (ledger === undefined) throw new Error("showcase: authenticated key has no ledger");
    return ledger;
  }

  function budgetHeaders(ledger: Ledger): Record<string, string> {
    return {
      "x-budget-limit-tokens": String(ledger.budgetTokens),
      "x-budget-remaining-tokens": String(Math.max(0, ledger.budgetTokens - ledger.usedTokens)),
    };
  }

  return defineApp({
    secureHeaders: true,
    health: true,
    bodyBudget: BODY_BUDGET_BYTES,
    // No `cors` policy: cross-origin browser calls get no ACAO header.
    routes: {
      "/": {
        GET: route({
          handler: () =>
            json(200, {
              service: "lugas-showcase-rawroute",
              showcase: true,
              note: "Mini AI gateway showcase with a mock upstream. Not RawRoute production.",
              endpoints: ["/health", "/v1/models", "/v1/chat/completions", "/v1/usage"],
            }),
        }),
      },
      "/v1/models": {
        GET: route({
          headers: authHeadersSchema,
          before: [requireApiKey],
          handler: (ctx) =>
            json(
              200,
              {
                object: "list",
                data: MODELS.map(({ id, object, owned_by }) => ({ id, object, owned_by })),
              },
              { headers: budgetHeaders(ledgerOf(ctx)) },
            ),
        }),
      },
      "/v1/usage": {
        GET: route({
          headers: authHeadersSchema,
          before: [requireApiKey],
          handler: (ctx) => {
            const ledger = ledgerOf(ctx);
            return json(
              200,
              {
                key_id: ctx.apiKeyId as string,
                budget_tokens: ledger.budgetTokens,
                used_tokens: ledger.usedTokens,
                remaining_tokens: Math.max(0, ledger.budgetTokens - ledger.usedTokens),
                requests: ledger.requests,
                prompt_tokens: ledger.promptTokens,
                completion_tokens: ledger.completionTokens,
              },
              { headers: budgetHeaders(ledger) },
            );
          },
        }),
      },
      "/v1/chat/completions": {
        POST: route({
          headers: authHeadersSchema,
          body: chatBodySchema,
          before: [requireApiKey],
          handler: async (ctx) => {
            const ledger = ledgerOf(ctx);
            const model = MODELS.find((m) => m.id === ctx.body.model);
            if (model === undefined) {
              return json(
                404,
                errorBody(`Model '${ctx.body.model}' does not exist.`, "invalid_request_error", "model_not_found"),
                { headers: budgetHeaders(ledger) },
              );
            }
            const maxTokens = ctx.body.max_tokens ?? DEFAULT_MAX_TOKENS;
            const prompt = promptTokens(ctx.body.messages);
            const reserved = prompt + Math.ceil(maxTokens * model.multiplier);
            if (ledger.usedTokens + reserved > ledger.budgetTokens) {
              return json(
                429,
                errorBody(
                  "Insufficient token budget for this request (prompt + max_tokens reservation exceeds remaining budget).",
                  "insufficient_quota",
                  "insufficient_quota",
                ),
                { headers: budgetHeaders(ledger) },
              );
            }

            // Reserve before upstream work; settle to actual usage after.
            ledger.usedTokens += reserved;
            ledger.requests += 1;
            let settled = false;
            const settle = (rawPrompt: number, rawCompletion: number) => {
              if (settled) return;
              settled = true;
              // Defense in depth: accounting never goes negative, even
              // if a caller passes unvalidated upstream numbers.
              const actualPrompt = validTokenCount(rawPrompt) ? rawPrompt : prompt;
              const actualCompletion = validTokenCount(rawCompletion) ? rawCompletion : 0;
              // The reservation is the maximum charge: a misbehaving
              // upstream reporting usage beyond it cannot overdraw.
              const actual = Math.min(
                reserved,
                actualPrompt + Math.ceil(actualCompletion * model.multiplier),
              );
              ledger.usedTokens += actual - reserved;
              ledger.promptTokens += actualPrompt;
              ledger.completionTokens += actualCompletion;
            };
            const refund = () => {
              if (settled) return;
              settled = true;
              ledger.usedTokens -= reserved;
              ledger.requests -= 1;
            };

            let upstreamResponse: Response;
            try {
              upstreamResponse = await upstream({
                model: model.id satisfies ModelId,
                messages: ctx.body.messages,
                stream: ctx.body.stream === true,
                maxTokens,
                ...(ctx.body.temperature !== undefined ? { temperature: ctx.body.temperature } : {}),
                signal: AbortSignal.timeout(upstreamTimeoutMs),
              });
            } catch {
              refund();
              return json(
                502,
                errorBody("Upstream request failed.", "upstream_error", "upstream_unavailable"),
                { headers: budgetHeaders(ledger) },
              );
            }
            if (!upstreamResponse.ok || upstreamResponse.body === null) {
              refund();
              await upstreamResponse.body?.cancel().catch(() => undefined);
              return json(
                502,
                errorBody("Upstream request failed.", "upstream_error", "upstream_unavailable"),
                { headers: budgetHeaders(ledger) },
              );
            }

            if (ctx.body.stream !== true) {
              const payload = (await upstreamResponse.json().catch(() => null)) as {
                usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
              } | null;
              if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
                refund();
                return json(
                  502,
                  errorBody("Upstream returned an invalid response.", "upstream_error", "upstream_invalid"),
                  { headers: budgetHeaders(ledger) },
                );
              }
              if (
                payload.usage !== undefined &&
                (payload.usage === null ||
                  typeof payload.usage !== "object" ||
                  !validTokenCount(payload.usage.prompt_tokens) ||
                  !validTokenCount(payload.usage.completion_tokens))
              ) {
                refund();
                return json(
                  502,
                  errorBody("Upstream returned invalid usage.", "upstream_error", "upstream_invalid"),
                  { headers: budgetHeaders(ledger) },
                );
              }
              const actualPrompt = validTokenCount(payload.usage?.prompt_tokens) ? payload.usage.prompt_tokens : prompt;
              const actualCompletion = validTokenCount(payload.usage?.completion_tokens) ? payload.usage.completion_tokens : maxTokens;
              settle(actualPrompt, actualCompletion);
              return json(200, payload, { headers: budgetHeaders(ledger) });
            }

            // Streaming: pass SSE bytes through untouched while observing
            // complete events for settlement. Only blank-line-delimited
            // events count — a lone data line (even valid JSON or
            // [DONE]) followed by failure/EOF is an incomplete event,
            // not delivery. Flush settles from the usage chunk when
            // present; client disconnect (cancel) settles the partial
            // content actually produced. Settle runs exactly once.
            let buffered = "";
            let contentChars = 0;
            let usageSeen: { prompt: number; completion: number } | undefined;
            let streamCommitted = false;
            // Commitment requires a complete event carrying meaningful
            // content or a valid terminal marker — heartbeat comments,
            // role-only frames, and truncated/incomplete events do not
            // count.
            let streamMeaningful = false;
            const observeEvent = (eventText: string) => {
              for (const rawLine of eventText.split(/\r?\n/)) {
                const line = rawLine.trim();
                if (!line.startsWith("data:")) continue;
                const data = line.slice(5).trim();
                if (data === "[DONE]") {
                  streamMeaningful = true;
                  continue;
                }
                if (data === "") continue;
                try {
                  const chunk = JSON.parse(data) as {
                    choices?: Array<{ delta?: { content?: unknown }; finish_reason?: unknown }>;
                    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
                  };
                  const content = chunk.choices?.[0]?.delta?.content;
                  if (typeof content === "string" && content.length > 0) {
                    contentChars += content.length;
                    streamMeaningful = true;
                  }
                  const finish = chunk.choices?.[0]?.finish_reason;
                  if (typeof finish === "string" && finish.length > 0) streamMeaningful = true;
                  if (
                    validTokenCount(chunk.usage?.prompt_tokens) &&
                    validTokenCount(chunk.usage?.completion_tokens)
                  ) {
                    usageSeen = {
                      prompt: chunk.usage.prompt_tokens,
                      completion: chunk.usage.completion_tokens,
                    };
                    streamMeaningful = true;
                  }
                } catch {
                  // Non-JSON SSE data passes through; it just does not
                  // contribute to usage accounting or commitment.
                }
              }
            };
            const observe = (text: string) => {
              buffered += text;
              for (;;) {
                const delimiter = /\r?\n\r?\n/.exec(buffered);
                if (delimiter === null) return;
                const eventText = buffered.slice(0, delimiter.index);
                buffered = buffered.slice(delimiter.index + delimiter[0].length);
                observeEvent(eventText);
              }
            };
            const settleStream = () => {
              if (!streamCommitted) return;
              if (usageSeen !== undefined) settle(usageSeen.prompt, usageSeen.completion);
              else settle(prompt, contentChars === 0 ? 0 : estimateTokens("x".repeat(contentChars)));
            };
            const decoder = new TextDecoder();
            const accounting = new TransformStream<Uint8Array, Uint8Array>({
              transform(chunk, controller) {
                observe(decoder.decode(chunk, { stream: true }));
                controller.enqueue(chunk);
              },
              flush() {
                observe(decoder.decode());
                settleStream();
              },
            });
            const body = upstreamResponse.body.pipeThrough(accounting);
            const reader = body.getReader();
            // Peek until meaningful content (or a valid terminal
            // event) before committing to a 200: an upstream stream
            // that fails/ends after only heartbeats, role frames, or
            // truncated JSON is an upstream failure — refund and 502,
            // exactly like the JSON path. Pre-commit bytes are
            // buffered and replayed untouched once committed.
            const preCommitChunks: Uint8Array[] = [];
            let first: { done: boolean; value?: Uint8Array | undefined } = { done: false };
            try {
              while (!streamMeaningful) {
                first = await reader.read();
                if (first.done) break;
                if (first.value !== undefined && first.value.byteLength > 0) {
                  preCommitChunks.push(first.value);
                }
              }
            } catch {
              refund();
              return json(
                502,
                errorBody("Upstream request failed.", "upstream_error", "upstream_unavailable"),
                { headers: budgetHeaders(ledger) },
              );
            }
            if (!streamMeaningful) {
              refund();
              await reader.cancel().catch(() => undefined);
              return json(
                502,
                errorBody(
                  "Upstream stream ended before any content.",
                  "upstream_error",
                  "upstream_invalid",
                ),
                { headers: budgetHeaders(ledger) },
              );
            }
            streamCommitted = true;
            const guarded = new ReadableStream<Uint8Array>({
              async pull(controller) {
                const bufferedChunk = preCommitChunks.shift();
                if (bufferedChunk !== undefined) {
                  controller.enqueue(bufferedChunk);
                  return;
                }
                try {
                  const { done, value } = await reader.read();
                  if (done) controller.close();
                  else controller.enqueue(value);
                } catch {
                  settleStream();
                  controller.close();
                }
              },
              async cancel(reason) {
                settleStream();
                await reader.cancel(reason).catch(() => undefined);
              },
            });
            return new Response(guarded, {
              status: 200,
              headers: {
                "content-type": "text/event-stream; charset=utf-8",
                "cache-control": "no-store",
                ...budgetHeaders(ledger),
              },
            });
          },
        }),
      },
    },
  });
}

/** Demo instance used by `server.ts`, the smoke, and the bench. */
export const app = createShowcaseApp();
export type ShowcaseApp = ReturnType<typeof createShowcaseApp>;
export default app;
