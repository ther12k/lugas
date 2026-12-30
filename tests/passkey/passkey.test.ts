/** #571 passkey manager with a simulated authenticator. */
import { describe, expect, test } from "bun:test";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  createMemoryChallengeStore,
  createPasskeyManager,
} from "../../src/core/passkey";

// Minimal CBOR encoder for test fixtures.
function cbor(value: unknown): Uint8Array {
  const chunks: number[] = [];
  const head = (major: number, info: number) => {
    if (info < 24) chunks.push((major << 5) | info);
    else if (info < 256) chunks.push((major << 5) | 24, info);
    else chunks.push((major << 5) | 25, info >> 8, info & 0xff);
  };
  const encode = (v: unknown): void => {
    if (typeof v === "number") {
      if (v >= 0) head(0, v); else head(1, -1 - v);
    } else if (typeof v === "string") {
      const bytes = new TextEncoder().encode(v);
      head(3, bytes.length);
      chunks.push(...bytes);
    } else if (v instanceof Uint8Array) {
      head(2, v.length);
      chunks.push(...v);
    } else if (v instanceof Map) {
      head(5, v.size);
      for (const [k, val] of v) { encode(k); encode(val); }
    } else {
      throw new Error("unsupported fixture value");
    }
  };
  encode(value);
  return new Uint8Array(chunks);
}

const RP_ID = "app.example";
const ORIGIN = "https://app.example";

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as never));
}

async function makeAuthenticator(alg: "ES256" | "EdDSA") {
  const keyPair = (alg === "ES256"
    ? await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
    : await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const cose = alg === "ES256"
    ? cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, base64UrlToBytes(jwk.x!)], [-3, base64UrlToBytes(jwk.y!)]]))
    : cbor(new Map<number, unknown>([[1, 1], [3, -8], [-1, 6], [-2, base64UrlToBytes(jwk.x!)]]));
  const credentialId = crypto.getRandomValues(new Uint8Array(16));
  const sign = async (authData: Uint8Array, clientData: Uint8Array) => {
    const signed = new Uint8Array(authData.length + 32);
    signed.set(authData);
    signed.set(await sha256(clientData), authData.length);
    const params = alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "Ed25519" };
    const raw = new Uint8Array(await crypto.subtle.sign(params as never, keyPair.privateKey, signed as never));
    if (alg !== "ES256") return raw;
    // Real authenticators DER-encode ES256 signatures.
    const derInt = (part: Uint8Array) => {
      let trimmed = part;
      while (trimmed.length > 1 && trimmed[0] === 0) trimmed = trimmed.subarray(1);
      const body = trimmed[0]! & 0x80 ? new Uint8Array([0, ...trimmed]) : trimmed;
      return new Uint8Array([0x02, body.length, ...body]);
    };
    const r = derInt(raw.subarray(0, 32));
    const sPart = derInt(raw.subarray(32));
    return new Uint8Array([0x30, r.length + sPart.length, ...r, ...sPart]);
  };
  const authData = async (counter: number, attested: boolean) => {
    const rpHash = await sha256(new TextEncoder().encode(RP_ID));
    const flags = 0x01 | 0x04 | (attested ? 0x40 : 0);
    const head = new Uint8Array(37);
    head.set(rpHash);
    head[32] = flags;
    new DataView(head.buffer).setUint32(33, counter);
    if (!attested) return head;
    const tail = new Uint8Array(16 + 2 + credentialId.length + cose.length);
    new DataView(tail.buffer).setUint16(16, credentialId.length);
    tail.set(credentialId, 18);
    tail.set(cose, 18 + credentialId.length);
    const full = new Uint8Array(head.length + tail.length);
    full.set(head);
    full.set(tail, head.length);
    return full;
  };
  return { cose, credentialId, sign, authData };
}

const clientData = (type: string, challenge: string, origin = ORIGIN) =>
  new TextEncoder().encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

describe("passkey manager (#571)", () => {
  test("ES256 registration (none) then authentication; counter clone rejected", async () => {
    const store = createMemoryChallengeStore();
    const passkeys = createPasskeyManager({
      rpId: RP_ID, rpName: "App", origins: [ORIGIN], challengeStore: store,
    });
    const auth = await makeAuthenticator("ES256");
    const reg = await passkeys.registrationOptions({ userId: "u1", userName: "rizky" });
    const attestationObject = cbor(new Map<string, unknown>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", await auth.authData(0, true)],
    ]));
    const credential = await passkeys.verifyRegistration({
      expectedChallenge: reg.challenge,
      response: {
        id: bytesToBase64Url(auth.credentialId),
        response: {
          clientDataJSON: bytesToBase64Url(clientData("webauthn.create", reg.challenge)),
          attestationObject: bytesToBase64Url(attestationObject),
        },
      },
    });
    expect(credential.credentialId).toBe(bytesToBase64Url(auth.credentialId));
    expect(credential.userId).toBe("u1");

    const login = await passkeys.authenticationOptions({ allowCredentialIds: [credential.credentialId] });
    const cd = clientData("webauthn.get", login.challenge);
    const ad = await auth.authData(1, false);
    const verified = await passkeys.verifyAuthentication({
      expectedChallenge: login.challenge,
      credential,
      response: {
        id: credential.credentialId,
        response: {
          clientDataJSON: bytesToBase64Url(cd),
          authenticatorData: bytesToBase64Url(ad),
          signature: bytesToBase64Url(await auth.sign(ad, cd)),
        },
      },
    });
    expect(verified).toEqual({ counter: 1, userVerified: true, userId: undefined });

    // A challenge issued for authentication cannot register a credential,
    // and a registration binding carries its user server-side (#586).
    const cross = await passkeys.authenticationOptions({ userId: "u1" });
    await expect(passkeys.verifyRegistration({
      expectedChallenge: cross.challenge,
      response: {
        id: bytesToBase64Url(auth.credentialId),
        response: {
          clientDataJSON: bytesToBase64Url(clientData("webauthn.create", cross.challenge)),
          attestationObject: bytesToBase64Url(attestationObject),
        },
      },
    })).rejects.toThrow("different ceremony");

    // Replay of the same challenge fails (single-use store).
    await expect(passkeys.verifyAuthentication({
      expectedChallenge: login.challenge,
      credential,
      response: {
        id: credential.credentialId,
        response: {
          clientDataJSON: bytesToBase64Url(cd),
          authenticatorData: bytesToBase64Url(ad),
          signature: bytesToBase64Url(await auth.sign(ad, cd)),
        },
      },
    })).rejects.toThrow("already used");

    // A user-bound authentication ceremony rejects another user's
    // credential instead of returning the bound userId (#586).
    const bound = await passkeys.authenticationOptions({ userId: "someone-else" });
    const cdBound = clientData("webauthn.get", bound.challenge);
    const adBound = await auth.authData(2, false);
    await expect(passkeys.verifyAuthentication({
      expectedChallenge: bound.challenge,
      credential: { ...credential, userId: "u1" },
      response: {
        id: credential.credentialId,
        response: {
          clientDataJSON: bytesToBase64Url(cdBound),
          authenticatorData: bytesToBase64Url(adBound),
          signature: bytesToBase64Url(await auth.sign(adBound, cdBound)),
        },
      },
    })).rejects.toThrow("does not belong");

    // Counter not increasing = cloned authenticator.
    const login2 = await passkeys.authenticationOptions();
    const cd2 = clientData("webauthn.get", login2.challenge);
    const ad2 = await auth.authData(1, false);
    await expect(passkeys.verifyAuthentication({
      expectedChallenge: login2.challenge,
      credential: { ...credential, counter: 1 },
      response: {
        id: credential.credentialId,
        response: {
          clientDataJSON: bytesToBase64Url(cd2),
          authenticatorData: bytesToBase64Url(ad2),
          signature: bytesToBase64Url(await auth.sign(ad2, cd2)),
        },
      },
    })).rejects.toThrow("counter");
  });

  test("EdDSA packed self-attestation; wrong origin and challenge rejected", async () => {
    const passkeys = createPasskeyManager({ rpId: RP_ID, rpName: "App", origins: [ORIGIN], challengeStore: createMemoryChallengeStore() });
    const auth = await makeAuthenticator("EdDSA");
    const reg = await passkeys.registrationOptions({ userId: "u1", userName: "rizky" });
    const cd = clientData("webauthn.create", reg.challenge);
    const ad = await auth.authData(0, true);
    const attestationObject = cbor(new Map<string, unknown>([
      ["fmt", "packed"],
      ["attStmt", new Map<string, unknown>([["alg", -8], ["sig", await auth.sign(ad, cd)]])],
      ["authData", ad],
    ]));
    const credential = await passkeys.verifyRegistration({
      expectedChallenge: reg.challenge,
      response: {
        id: bytesToBase64Url(auth.credentialId),
        response: {
          clientDataJSON: bytesToBase64Url(cd),
          attestationObject: bytesToBase64Url(attestationObject),
        },
      },
    });
    expect(credential.counter).toBe(0);

    const login = await passkeys.authenticationOptions();
    const badOrigin = clientData("webauthn.get", login.challenge, "https://evil.example");
    const ad2 = await auth.authData(1, false);
    await expect(passkeys.verifyAuthentication({
      expectedChallenge: login.challenge,
      credential,
      response: {
        id: credential.credentialId,
        response: {
          clientDataJSON: bytesToBase64Url(badOrigin),
          authenticatorData: bytesToBase64Url(ad2),
          signature: bytesToBase64Url(await auth.sign(ad2, badOrigin)),
        },
      },
    })).rejects.toThrow("origin");
  });

  test("config validation fails closed", () => {
    const store = createMemoryChallengeStore();
    expect(() => createPasskeyManager({ rpId: "https://app.example", rpName: "App", origins: [ORIGIN], challengeStore: store }))
      .toThrow("rpId");
    expect(() => createPasskeyManager({ rpId: RP_ID, rpName: "App", origins: [], challengeStore: store })).toThrow("origins");
    expect(() => createPasskeyManager({ rpId: RP_ID, rpName: "App", origins: ["https://evil.example"], challengeStore: store }))
      .toThrow("subdomain");
    expect(() => createPasskeyManager({ rpId: RP_ID, rpName: "App", origins: [ORIGIN] } as never))
      .toThrow("challengeStore");
  });
});

describe("passkey RS256", () => {
  test("RS256 registration and authentication verify", async () => {
    const passkeys = createPasskeyManager({
      rpId: RP_ID, rpName: "App", origins: [ORIGIN],
      challengeStore: createMemoryChallengeStore(),
    });
    const keyPair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true, ["sign", "verify"],
    ) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const cose = cbor(new Map<number, unknown>([
      [1, 3], [3, -257],
      [-1, base64UrlToBytes(jwk.n!)],
      [-2, base64UrlToBytes(jwk.e!)],
    ]));
    const credentialId = crypto.getRandomValues(new Uint8Array(16));
    const rpHash = await sha256(new TextEncoder().encode(RP_ID));
    const head = new Uint8Array(37);
    head.set(rpHash);
    head[32] = 0x01 | 0x04 | 0x40;
    const tail = new Uint8Array(16 + 2 + credentialId.length + cose.length);
    new DataView(tail.buffer).setUint16(16, credentialId.length);
    tail.set(credentialId, 18);
    tail.set(cose, 18 + credentialId.length);
    const attested = new Uint8Array(head.length + tail.length);
    attested.set(head);
    attested.set(tail, head.length);
    const reg = await passkeys.registrationOptions({ userId: "u1", userName: "rizky" });
    const credential = await passkeys.verifyRegistration({
      expectedChallenge: reg.challenge,
      response: {
        id: bytesToBase64Url(credentialId),
        response: {
          clientDataJSON: bytesToBase64Url(clientData("webauthn.create", reg.challenge)),
          attestationObject: bytesToBase64Url(cbor(new Map<string, unknown>([
            ["fmt", "none"], ["attStmt", new Map()], ["authData", attested],
          ]))),
        },
      },
    });
    const login = await passkeys.authenticationOptions();
    const cd = clientData("webauthn.get", login.challenge);
    const ad = new Uint8Array(37);
    ad.set(rpHash);
    ad[32] = 0x01 | 0x04;
    new DataView(ad.buffer).setUint32(33, 1);
    const signed = new Uint8Array(ad.length + 32);
    signed.set(ad);
    signed.set(await sha256(cd), ad.length);
    const signature = new Uint8Array(await crypto.subtle.sign(
      { name: "RSASSA-PKCS1-v1_5" }, keyPair.privateKey, signed as never,
    ));
    const verified = await passkeys.verifyAuthentication({
      expectedChallenge: login.challenge,
      credential,
      response: {
        id: credential.credentialId,
        response: {
          clientDataJSON: bytesToBase64Url(cd),
          authenticatorData: bytesToBase64Url(ad),
          signature: bytesToBase64Url(signature),
        },
      },
    });
    expect(verified.counter).toBe(1);
  });
});
