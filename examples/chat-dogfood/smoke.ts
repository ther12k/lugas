/** chat-dogfood smoke (#570): passkey register -> session -> channel
 * message -> SSE replay -> upload, against the exported app. */
import { runSmoke, serveApp, check, jsonAt } from "../smoke-helpers";
import { app } from "./app";
import { base64UrlToBytes, bytesToBase64Url } from "../../src/core/passkey";

const ORIGIN = "http://localhost:3000";
const headers = { origin: ORIGIN, "content-type": "application/json" };

function cbor(value: unknown): Uint8Array {
  const chunks: number[] = [];
  const head = (major: number, info: number) => {
    if (info < 24) chunks.push((major << 5) | info);
    else if (info < 256) chunks.push((major << 5) | 24, info);
    else chunks.push((major << 5) | 25, info >> 8, info & 0xff);
  };
  const encode = (v: unknown): void => {
    if (typeof v === "number") { if (v >= 0) head(0, v); else head(1, -1 - v); }
    else if (typeof v === "string") {
      const bytes = new TextEncoder().encode(v);
      head(3, bytes.length); chunks.push(...bytes);
    } else if (v instanceof Uint8Array) { head(2, v.length); chunks.push(...v); }
    else if (v instanceof Map) {
      head(5, v.size);
      for (const [k, val] of v) { encode(k); encode(val); }
    } else throw new Error("unsupported fixture");
  };
  encode(value);
  return new Uint8Array(chunks);
}

await runSmoke("chat-dogfood", async () => {
  const { base, stop } = serveApp(app);
  try {
    // Anonymous is rejected.
    check((await fetch(`${base}channels`)).status === 401, "anon 401");

    // Passkey registration with a simulated ES256 authenticator.
    const options = await jsonAt(await fetch(`${base}auth/passkey/register/options`, {
      method: "POST", headers, body: JSON.stringify({ userId: "rizky" }),
    }), 200, "register options");
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"],
    ) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const cose = cbor(new Map<number, unknown>([
      [1, 2], [3, -7], [-1, 1],
      [-2, base64UrlToBytes(jwk.x!)], [-3, base64UrlToBytes(jwk.y!)],
    ]));
    const credentialId = crypto.getRandomValues(new Uint8Array(16));
    const rpHash = new Uint8Array(await crypto.subtle.digest(
      "SHA-256", new TextEncoder().encode("localhost") as never,
    ));
    const head = new Uint8Array(37);
    head.set(rpHash);
    head[32] = 0x01 | 0x04 | 0x40;
    const tail = new Uint8Array(16 + 2 + credentialId.length + cose.length);
    new DataView(tail.buffer).setUint16(16, credentialId.length);
    tail.set(credentialId, 18);
    tail.set(cose, 18 + credentialId.length);
    const authData = new Uint8Array(head.length + tail.length);
    authData.set(head);
    authData.set(tail, head.length);
    const clientData = new TextEncoder().encode(JSON.stringify({
      type: "webauthn.create", challenge: options.challenge, origin: ORIGIN, crossOrigin: false,
    }));
    const attestationObject = cbor(new Map<string, unknown>([
      ["fmt", "none"], ["attStmt", new Map()], ["authData", authData],
    ]));
    const registered = await fetch(`${base}auth/passkey/register/verify`, {
      method: "POST", headers,
      body: JSON.stringify({
        userId: "rizky",
        challenge: options.challenge,
        response: {
          id: bytesToBase64Url(credentialId),
          response: {
            clientDataJSON: bytesToBase64Url(clientData),
            attestationObject: bytesToBase64Url(attestationObject),
          },
        },
      }),
    });
    check(registered.status === 201, `register verify ${registered.status}`);
    const cookie = (registered.headers.get("set-cookie") ?? "").split(";")[0]!;
    check(cookie.includes("session="), "session cookie issued");
    const auth = { ...headers, cookie };

    // Channel + message.
    await jsonAt(await fetch(`${base}channels`, {
      method: "POST", headers: auth, body: JSON.stringify({ name: "random" }),
    }), 201, "create channel");
    const posted = await jsonAt(await fetch(`${base}channels/general/messages`, {
      method: "POST", headers: auth, body: JSON.stringify({ text: "halo" }),
    }), 201, "post message");
    check(posted.message.text === "halo", "message text");

    // SSE replay from cursor 0 contains the message.
    const events = await fetch(`${base}events`, { headers: { cookie } });
    check(events.status === 200, "events 200");
    const reader = events.body!.getReader();
    const first = await reader.read();
    const text = new TextDecoder().decode(first.value);
    check(text.includes("halo"), "sse replay has message");
    await reader.cancel();

    // Upload.
    const formData = new FormData();
    formData.append("file", new File(["hello"], "hello.txt", { type: "text/plain" }));
    const uploaded = await jsonAt(await fetch(`${base}upload`, {
      method: "POST", headers: { origin: ORIGIN, cookie }, body: formData,
    }), 201, "upload");
    check(uploaded.name === "hello.txt" && uploaded.size === 5, "upload metadata");
  } finally {
    stop();
  }
});
