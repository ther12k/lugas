/**
 * Dogfood chat (#570): Slack/Bitrix-class reference built only on
 * public Lugas APIs — passkey login, cookie sessions, channels,
 * messages, SSE realtime with Last-Event-ID replay, file upload.
 * In-memory stores keep it runnable; swap for real stores in prod.
 */
import { defineApp } from "../../src/core/app";
import { route } from "../../src/core/route";
import { json, problem } from "../../src/core/response";
import { form } from "../../src/core/form";
import { sse } from "../../src/core/sse";
import { csrfGuard } from "../../src/core/origin-guard";
import { createMemorySessionStore, createSessionManager } from "../../src/core/session";
import {
  createMemoryChallengeStore,
  createPasskeyManager,
  type PasskeyCredential,
} from "../../src/core/passkey";

const ORIGIN = process.env.CHAT_ORIGIN ?? "http://localhost:3000";
const RP_ID = new URL(ORIGIN).hostname;

const passkeys = createPasskeyManager({
  rpId: RP_ID,
  rpName: "Lugas Chat",
  origins: [ORIGIN],
  challengeStore: createMemoryChallengeStore(),
  requireUserVerification: true,
});
const sessions = createSessionManager<{ userId: string }>({
  store: createMemorySessionStore(),
  // Local http dev: Secure __Host- cookies need https (or localhost).
  ...(ORIGIN.startsWith("https://") ? {} : { secure: false, cookieName: "session" }),
});
const csrf = csrfGuard({ trustedOrigins: [ORIGIN] });

// Application-owned state.
const credentials = new Map<string, PasskeyCredential & { userId: string }>();
type Message = { id: number; channel: string; userId: string; text: string; at: number };
const channels = new Map<string, Message[]>([["general", []]]);
const members = new Map<string, Set<string>>([["general", new Set()]]);
// Open signup claims an unused userId by design (account creation).
// Set CHAT_INVITE_CODE to gate registration behind an invite.
const INVITE_CODE = process.env.CHAT_INVITE_CODE;
const subscribers = new Set<{ channel: string; send: (message: Message) => void }>();
let nextMessageId = 1;

const readJson = async (request: Request): Promise<Record<string, unknown>> => {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
};

export const app = defineApp({
  routes: {
    "/auth/passkey/register/options": {
      POST: route({
        before: [csrf],
        handler: async (ctx) => {
          const body = await readJson(ctx.request);
          const userId = String(body["userId"] ?? "");
          if (!userId) return problem(422, { title: "userId required", status: 422 });
          if (INVITE_CODE && body["inviteCode"] !== INVITE_CODE) {
            return problem(403, { title: "Valid invite code required", status: 403 });
          }
          const { options, challenge } = await passkeys.registrationOptions({
            userId,
            userName: userId,
          });
          return json(200, { options, challenge });
        },
      }),
    },
    "/auth/passkey/register/verify": {
      POST: route({
        before: [csrf],
        handler: async (ctx) => {
          const body = await readJson(ctx.request);
          // The userId comes from the server-side ceremony binding, never
          // from the request body (#586): a presented challenge can only
          // register the user it was issued for.
          const credential = await passkeys.verifyRegistration({
            response: body["response"] as never,
            expectedChallenge: String(body["challenge"] ?? ""),
          });
          const userId = credential.userId;
          // Registration creates the account only when the user has no
          // credential yet; adding one later requires that user's session.
          const existing = [...credentials.values()].some((c) => c.userId === userId);
          if (existing) {
            const session = await sessions.authenticate(ctx.request);
            if (session?.data.userId !== userId) {
              return problem(409, { title: "User already registered; log in first", status: 409 });
            }
          }
          credentials.set(credential.credentialId, { ...credential, userId });
          members.get("general")?.add(userId);
          const issued = await sessions.issue({ userId });
          return new Response(JSON.stringify({ ok: true }), {
            status: 201,
            headers: { "content-type": "application/json", "set-cookie": issued.setCookie },
          });
        },
      }),
    },
    "/auth/passkey/login/options": {
      POST: route({
        before: [csrf],
        handler: async () => {
          const { options, challenge } = await passkeys.authenticationOptions();
          return json(200, { options, challenge });
        },
      }),
    },
    "/auth/passkey/login/verify": {
      POST: route({
        before: [csrf],
        handler: async (ctx) => {
          const body = await readJson(ctx.request);
          const response = body["response"] as { id: string };
          const credential = credentials.get(response.id);
          if (!credential) return problem(401, { title: "Unknown credential", status: 401 });
          const { counter } = await passkeys.verifyAuthentication({
            response: response as never,
            expectedChallenge: String(body["challenge"] ?? ""),
            credential,
          });
          credentials.set(credential.credentialId, { ...credential, counter });
          members.get("general")?.add(credential.userId);
          const issued = await sessions.issue({ userId: credential.userId });
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "content-type": "application/json", "set-cookie": issued.setCookie },
          });
        },
      }),
    },
    "/auth/logout": {
      POST: route({
        before: [csrf, sessions.guard()],
        handler: async (ctx) => {
          const destroyed = await sessions.destroy(ctx.request);
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "content-type": "application/json", "set-cookie": destroyed.setCookie },
          });
        },
      }),
    },
    "/channels": {
      GET: route({
        before: [sessions.guard()],
        handler: () => json(200, { channels: [...channels.keys()] }),
      }),
      POST: route({
        before: [csrf, sessions.guard()],
        handler: async (ctx) => {
          const body = await readJson(ctx.request);
          const name = String(body["name"] ?? "");
          if (!/^[a-z0-9-]{1,64}$/.test(name)) {
            return problem(422, { title: "Invalid channel name", status: 422 });
          }
          if (!channels.has(name)) {
            channels.set(name, []);
            members.set(name, new Set());
          }
          members.get(name)?.add(ctx.session?.data.userId ?? "");
          return json(201, { channel: name });
        },
      }),
    },
    "/channels/:channel/messages": {
      GET: route({
        before: [sessions.guard()],
        handler: (ctx) => {
          const messages = channels.get(ctx.params.channel ?? "");
          if (!messages) return problem(404, { title: "No such channel", status: 404 });
          if (!members.get(ctx.params.channel ?? "")?.has(ctx.session?.data.userId ?? "")) {
            return problem(403, { title: "Not a channel member", status: 403 });
          }
          return json(200, { messages });
        },
      }),
      POST: route({
        before: [csrf, sessions.guard()],
        handler: async (ctx) => {
          const messages = channels.get(ctx.params.channel ?? "");
          if (!messages) return problem(404, { title: "No such channel", status: 404 });
          if (!members.get(ctx.params.channel ?? "")?.has(ctx.session?.data.userId ?? "")) {
            return problem(403, { title: "Not a channel member", status: 403 });
          }
          const body = await readJson(ctx.request);
          const text = String(body["text"] ?? "").trim();
          if (!text) return problem(422, { title: "text required", status: 422 });
          const message: Message = {
            id: nextMessageId++,
            channel: ctx.params.channel ?? "",
            userId: ctx.session?.data.userId ?? "",
            text,
            at: Date.now(),
          };
          messages.push(message);
          for (const subscriber of subscribers) {
            if (subscriber.channel === message.channel) subscriber.send(message);
          }
          return json(201, { message });
        },
      }),
    },
    "/channels/:channel/join": {
      POST: route({
        before: [csrf, sessions.guard()],
        handler: (ctx) => {
          const channel = ctx.params.channel ?? "";
          if (!channels.has(channel)) return problem(404, { title: "No such channel", status: 404 });
          members.get(channel)?.add(ctx.session?.data.userId ?? "");
          return json(200, { channel, joined: true });
        },
      }),
    },
    "/events": {
      GET: route({
        before: [sessions.guard()],
        handler: (ctx) => {
          const channel = new URL(ctx.request.url).searchParams.get("channel") ?? "";
          const messages = channels.get(channel);
          if (!messages) return problem(404, { title: "No such channel", status: 404 });
          if (!members.get(channel)?.has(ctx.session?.data.userId ?? "")) {
            return problem(403, { title: "Not a channel member", status: 403 });
          }
          const lastEventId = Number(ctx.request.headers.get("last-event-id") ?? 0);
          return sse({
            heartbeatMs: 15_000,
            start: (writer) => {
              writer.retry(3000);
              // Replay this channel after the cursor, then go live.
              for (const message of messages) {
                if (message.id > lastEventId) {
                  writer.send({ id: String(message.id), event: "message", data: message });
                }
              }
              const online = [...subscribers].filter((s) => s.channel === channel).length + 1;
              writer.send({ event: "presence", data: { online } });
              const subscriber = {
                channel,
                send: (message: Message) => {
                  writer.send({ id: String(message.id), event: "message", data: message });
                },
              };
              subscribers.add(subscriber);
              return () => subscribers.delete(subscriber);
            },
          });
        },
      }),
    },
    "/upload": {
      POST: route({
        before: [csrf, sessions.guard()],
        budget: 6 * 1024 * 1024,
        body: form({ maxFiles: 1, maxFileSize: 5 * 1024 * 1024 }),
        handler: (ctx) => {
          const file = Object.values(ctx.body.files)[0];
          if (!file) return problem(422, { title: "file required", status: 422 });
          return json(201, { name: file.name, size: file.size, type: file.type });
        },
      }),
    },
  },
});

export default app;
