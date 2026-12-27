/**
 * Typed client for the showcase gateway: `routeTree` over
 * `AppContract<ShowcaseApp>` — routes, headers, request bodies, and
 * the models/usage JSON responses are checked at compile time with
 * zero code generation.
 *
 * Honest boundary: the chat route answers JSON *or* an SSE byte
 * stream from one handler, so its success payload is `unknown` at
 * compile time. The walkthrough therefore validates the JSON payload
 * at runtime with a Zod schema instead of casting — and the streaming
 * path is exercised with plain `fetch` in the smoke/tests.
 *
 * Usage against a running server:
 *   bun run examples/showcase-rawroute/server.ts
 *   bun run examples/showcase-rawroute/client.ts
 */
import { z } from "zod";
import { createClient, routeTree, type ClientFetch } from "../../src/client/index";
import type { AppContract } from "../../src/index";
import { DEMO_KEY, type ShowcaseApp } from "./app";

export type ShowcaseApi = AppContract<ShowcaseApp>;

export function createShowcaseTree(baseUrl: string, apiKey: string, customFetch?: ClientFetch) {
  const client = createClient<ShowcaseApi>(
    customFetch !== undefined ? { baseUrl, fetch: customFetch } : { baseUrl },
  );
  const tree = routeTree(client, {
    "/v1/models": ["get"],
    "/v1/chat/completions": ["post"],
    "/v1/usage": ["get"],
  } as const);
  const headers = { authorization: `Bearer ${apiKey}` } as const;
  return {
    models: () => tree.v1.models.get({ headers }),
    chat: (body: { model: string; messages: Array<{ role: "user"; content: string }>; max_tokens?: number }) =>
      tree.v1.chat.completions.post({ headers, body }),
    usage: () => tree.v1.usage.get({ headers }),
  };
}

const chatCompletionSchema = z.object({
  choices: z
    .array(z.object({ message: z.object({ content: z.string() }) }))
    .min(1),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative(),
  }),
});

export type ShowcaseDemoSummary = {
  readonly models: string[];
  readonly reply: string;
  readonly usedTokens: number;
  readonly remainingTokens: number;
};

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Showcase client assertion failed: ${message}`);
}

/** End-to-end typed walkthrough: models -> chat (JSON) -> usage. */
export async function runClientDemo(
  baseUrl: string,
  apiKey: string = DEMO_KEY.key,
  customFetch?: ClientFetch,
): Promise<ShowcaseDemoSummary> {
  const api = createShowcaseTree(baseUrl, apiKey, customFetch);

  const models = await api.models();
  assertCondition(models.ok && models.data.data.length > 0, "GET /v1/models should list models");
  if (!models.ok) throw new Error("unreachable");
  const modelId = models.data.data[0]?.id;
  assertCondition(typeof modelId === "string", "first model should have an id");

  const chat = await api.chat({
    model: modelId as string,
    messages: [{ role: "user", content: "halo dari typed client" }],
    max_tokens: 64,
  });
  assertCondition(chat.ok && chat.status === 200, "POST /v1/chat/completions should return 200");
  if (!chat.ok) throw new Error("unreachable");
  const parsed = chatCompletionSchema.safeParse(chat.data);
  assertCondition(parsed.success, "chat JSON payload matches the completion schema");
  if (!parsed.success) throw new Error("unreachable");
  const reply = parsed.data.choices[0]?.message.content ?? "";
  assertCondition(reply.includes("halo dari typed client"), "reply echoes prompt");

  const usage = await api.usage();
  assertCondition(usage.ok && (usage.data.used_tokens ?? 0) > 0, "GET /v1/usage should show debited tokens");
  if (!usage.ok) throw new Error("unreachable");

  return {
    models: models.data.data.map((m) => m.id),
    reply,
    usedTokens: usage.data.used_tokens ?? 0,
    remainingTokens: usage.data.remaining_tokens ?? 0,
  };
}

if (import.meta.main) {
  const baseUrl =
    process.env.BASE_URL ??
    (process.env.PORT ? `http://localhost:${process.env.PORT}` : "http://localhost:3000");
  const summary = await runClientDemo(baseUrl, process.env.SHOWCASE_API_KEY ?? DEMO_KEY.key);
  console.log("Showcase typed client walkthrough succeeded:", JSON.stringify(summary, null, 2));
}
