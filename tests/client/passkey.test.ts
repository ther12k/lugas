/** Browser passkey ceremony conversion: server JSON <-> ArrayBuffers. */
import { describe, expect, test } from "bun:test";
import {
  passkeyAuthenticationOptions,
  passkeyAuthenticationResponse,
  passkeyRegistrationOptions,
  passkeyRegistrationResponse,
} from "../../src/client/passkey";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  createMemoryChallengeStore,
  createPasskeyManager,
} from "../../src/core/passkey";

// Minimal CBOR encoder for the simulated authenticator fixture (EdDSA,
// so signatures need no DER conversion).
function cbor(value: unknown): Uint8Array {
  const chunks: number[] = [];
  const head = (major: number, info: number) => {
    if (info < 24) chunks.push((major << 5) | info);
    else if (info < 256) chunks.push((major << 5) | 24, info);
    else chunks.push((major << 5) | 25, info >> 8, info & 0xff);
  };
  const encode = (v: unknown): void => {
    if (typeof v === "number") {
      if (v >= 0) head(0, v);
      else head(1, -1 - v);
    } else if (typeof v === "string") {
      const bytes = new TextEncoder().encode(v);
      head(3, bytes.length);
      chunks.push(...bytes);
    } else if (v instanceof Uint8Array) {
      head(2, v.length);
      chunks.push(...v);
    } else if (v instanceof Map) {
      head(5, v.size);
      for (const [k, val] of v) {
        encode(k);
        encode(val);
      }
    } else {
      throw new Error("unsupported fixture value");
    }
  };
  encode(value);
  return new Uint8Array(chunks);
}

const RP_ID = "app.example";
const ORIGIN = "https://app.example";
const buffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.slice().buffer as ArrayBuffer;

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", bytes as never),
  );
}

describe("passkey client conversion", () => {
  test("registration + authentication round-trip through the server manager", async () => {
    const passkeys = createPasskeyManager({
      rpId: RP_ID,
      rpName: "App",
      origins: [ORIGIN],
      challengeStore: createMemoryChallengeStore(),
    });
    const keyPair = (await crypto.subtle.generateKey(
      { name: "Ed25519" },
      true,
      ["sign", "verify"],
    )) as unknown as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const cose = cbor(new Map<number, unknown>([
      [1, 1],
      [3, -8],
      [-1, 6],
      [-2, base64UrlToBytes(jwk.x!)],
    ]));
    const credentialId = crypto.getRandomValues(new Uint8Array(16));
    const authData = async (counter: number, attested: boolean) => {
      const head = new Uint8Array(37);
      head.set(await sha256(new TextEncoder().encode(RP_ID)));
      head[32] = 0x01 | 0x04 | (attested ? 0x40 : 0);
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
    const clientData = (type: string, challenge: ArrayBuffer) =>
      new TextEncoder().encode(JSON.stringify({
        type,
        challenge: bytesToBase64Url(new Uint8Array(challenge)),
        origin: ORIGIN,
        crossOrigin: false,
      }));

    // Registration: server JSON -> browser options -> credential -> wire.
    const reg = await passkeys.registrationOptions({
      userId: "u1",
      userName: "rizky",
      excludeCredentialIds: [bytesToBase64Url(new Uint8Array([9, 8, 7]))],
    });
    const creation = passkeyRegistrationOptions(
      JSON.parse(JSON.stringify(reg.options)) as unknown,
    );
    expect(bytesToBase64Url(new Uint8Array(creation.challenge)))
      .toBe(reg.challenge);
    expect(new TextDecoder().decode(creation.user.id)).toBe("u1");
    expect(creation.rp).toEqual({ id: RP_ID, name: "App" });
    expect(creation.pubKeyCredParams.map((p) => p.alg)).toEqual([-7, -8, -257]);
    expect(new Uint8Array(creation.excludeCredentials![0]!.id))
      .toEqual(new Uint8Array([9, 8, 7]));
    const attestationObject = cbor(new Map<string, unknown>([
      ["fmt", "none"],
      ["attStmt", new Map()],
      ["authData", await authData(0, true)],
    ]));
    const registrationWire = passkeyRegistrationResponse({
      id: bytesToBase64Url(credentialId),
      rawId: buffer(credentialId),
      type: "public-key",
      response: {
        clientDataJSON: buffer(clientData("webauthn.create", creation.challenge)),
        attestationObject: buffer(attestationObject),
        getTransports: () => ["internal", "hybrid"],
      },
    });
    expect(registrationWire.response.transports).toEqual(["internal", "hybrid"]);
    const credential = await passkeys.verifyRegistration({
      response: registrationWire,
      expectedChallenge: reg.challenge,
    });
    expect(credential.userId).toBe("u1");
    expect(credential.credentialId).toBe(bytesToBase64Url(credentialId));

    // Authentication: same conversion in both directions, then verify.
    const login = await passkeys.authenticationOptions({
      allowCredentialIds: [credential.credentialId],
      userId: "u1",
    });
    const request = passkeyAuthenticationOptions(
      JSON.parse(JSON.stringify(login.options)) as unknown,
    );
    expect(request.rpId).toBe(RP_ID);
    expect(bytesToBase64Url(new Uint8Array(request.allowCredentials![0]!.id)))
      .toBe(credential.credentialId);
    const assertionAuthData = await authData(1, false);
    const assertionClientData = clientData("webauthn.get", request.challenge);
    const signed = new Uint8Array(assertionAuthData.length + 32);
    signed.set(assertionAuthData);
    signed.set(await sha256(assertionClientData), assertionAuthData.length);
    const signature = new Uint8Array(
      await crypto.subtle.sign({ name: "Ed25519" }, keyPair.privateKey, signed as never),
    );
    const authenticationWire = passkeyAuthenticationResponse({
      rawId: buffer(credentialId),
      type: "public-key",
      response: {
        clientDataJSON: buffer(assertionClientData),
        authenticatorData: buffer(assertionAuthData),
        signature: buffer(signature),
        userHandle: buffer(new TextEncoder().encode("u1")),
      },
    });
    expect(authenticationWire.id).toBe(credential.credentialId);
    expect(authenticationWire.response.userHandle)
      .toBe(bytesToBase64Url(new TextEncoder().encode("u1")));
    const verified = await passkeys.verifyAuthentication({
      response: authenticationWire,
      expectedChallenge: login.challenge,
      credential,
    });
    expect(verified).toEqual({ counter: 1, userVerified: true, userId: "u1" });
  });

  test("views convert by byte range; null userHandle and absent transports preserved", () => {
    const padded = new Uint8Array([0, 1, 2, 3, 0]);
    const wire = passkeyAuthenticationResponse({
      rawId: padded.subarray(1, 4),
      response: {
        clientDataJSON: new DataView(new Uint8Array([4, 5]).buffer),
        authenticatorData: buffer(new Uint8Array([6])),
        signature: buffer(new Uint8Array([7, 8])),
        userHandle: null,
      },
    });
    expect(wire.id).toBe(bytesToBase64Url(new Uint8Array([1, 2, 3])));
    expect(wire.response.clientDataJSON)
      .toBe(bytesToBase64Url(new Uint8Array([4, 5])));
    expect(wire.response.userHandle).toBeNull();
    const registration = passkeyRegistrationResponse({
      rawId: buffer(new Uint8Array([1])),
      response: {
        clientDataJSON: buffer(new Uint8Array([2])),
        attestationObject: buffer(new Uint8Array([3])),
      },
    });
    expect(registration.response.transports).toBeUndefined();
    // smart-card is valid on the wire even though TS DOM omits it.
    expect(passkeyRegistrationResponse({
      rawId: buffer(new Uint8Array([1])),
      response: {
        clientDataJSON: buffer(new Uint8Array([2])),
        attestationObject: buffer(new Uint8Array([3])),
        getTransports: () => ["smart-card"],
      },
    }).response.transports).toEqual(["smart-card"]);
  });

  test("cross-realm ArrayBuffers convert (iframe credential)", async () => {
    const vm = await import("node:vm");
    const foreign = vm.runInNewContext(
      "new Uint8Array([1, 2, 3]).buffer",
    ) as ArrayBuffer;
    expect(foreign instanceof ArrayBuffer).toBe(false);
    const wire = passkeyRegistrationResponse({
      rawId: foreign,
      response: {
        clientDataJSON: vm.runInNewContext("new Uint8Array([4]).buffer"),
        attestationObject: buffer(new Uint8Array([5])),
      },
    });
    expect(wire.id).toBe(bytesToBase64Url(new Uint8Array([1, 2, 3])));
    expect(wire.response.clientDataJSON)
      .toBe(bytesToBase64Url(new Uint8Array([4])));
    // A spoofed toStringTag on an array-like is not a buffer.
    const spoofed = {
      [Symbol.toStringTag]: "ArrayBuffer",
      length: 3,
      0: 1,
      1: 2,
      2: 3,
    };
    expect(() => passkeyRegistrationResponse({
      rawId: spoofed,
      response: {
        clientDataJSON: buffer(new Uint8Array([4])),
        attestationObject: buffer(new Uint8Array([5])),
      },
    })).toThrow("LUGAS_PASSKEY_CLIENT_001");
  });

  test("malformed options fail closed", () => {
    const challenge = bytesToBase64Url(new Uint8Array(32).fill(1));
    const valid = {
      challenge,
      rp: { id: RP_ID, name: "App" },
      user: {
        id: bytesToBase64Url(new TextEncoder().encode("u1")),
        name: "rizky",
        displayName: "Rizky",
      },
      pubKeyCredParams: [{ type: "public-key", alg: -8 }],
    };
    expect(() => passkeyRegistrationOptions(valid)).not.toThrow();
    const malformed: unknown[] = [
      null,
      [],
      { ...valid, challenge: "not base64url!" },
      { ...valid, challenge: `${challenge}=` },
      { ...valid, challenge: bytesToBase64Url(new Uint8Array(8)) },
      { ...valid, challenge: "AB" }, // non-canonical trailing bits
      { ...valid, extensions: {} },
      { ...valid, rp: { name: "" } },
      { ...valid, user: { ...valid.user, id: bytesToBase64Url(new Uint8Array(65)) } },
      { ...valid, pubKeyCredParams: [] },
      { ...valid, pubKeyCredParams: [{ type: "public-key", alg: -8.5 }] },
      { ...valid, timeout: 0 },
      { ...valid, attestation: "full" },
      { ...valid, authenticatorSelection: { userVerification: "sometimes" } },
      { ...valid, excludeCredentials: [{ type: "public-key", id: "***" }] },
      { ...valid, timeout: 0x1_0000_0000 },
      { ...valid, pubKeyCredParams: [{ type: "public-key", alg: 0x8000_0000 }] },
      { ...valid, pubKeyCredParams: [{ type: "public-key", alg: -0x8000_0001 }] },
      {
        ...valid,
        excludeCredentials: [{
          type: "public-key",
          id: bytesToBase64Url(new Uint8Array([1])),
          transports: ["smart-card"],
        }],
      },
    ];
    for (const input of malformed) {
      expect(() => passkeyRegistrationOptions(input))
        .toThrow("LUGAS_PASSKEY_CLIENT_001");
    }
    expect(() => passkeyAuthenticationOptions({ challenge, rpId: "" }))
      .toThrow("LUGAS_PASSKEY_CLIENT_001");
    expect(() => passkeyAuthenticationOptions({ challenge, allowCredentials: {} }))
      .toThrow("LUGAS_PASSKEY_CLIENT_001");
    expect(passkeyAuthenticationOptions({ challenge }).challenge.byteLength)
      .toBe(32);
    // IDL boundaries accepted; absent optionals omitted, not undefined.
    const minimal = passkeyRegistrationOptions({
      ...valid,
      timeout: 0xffff_ffff,
      pubKeyCredParams: [
        { type: "public-key", alg: -0x8000_0000 },
        { type: "public-key", alg: 0x7fff_ffff },
      ],
    });
    expect(minimal.timeout).toBe(0xffff_ffff);
    expect("attestation" in minimal).toBe(false);
    expect("excludeCredentials" in minimal).toBe(false);
    expect("authenticatorSelection" in minimal).toBe(false);
  });

  test("malformed credentials fail closed", () => {
    const good = {
      rawId: buffer(new Uint8Array([1, 2])),
      type: "public-key",
      response: {
        clientDataJSON: buffer(new Uint8Array([3])),
        attestationObject: buffer(new Uint8Array([4])),
      },
    };
    expect(passkeyRegistrationResponse(good).id)
      .toBe(bytesToBase64Url(new Uint8Array([1, 2])));
    const malformed: unknown[] = [
      null,
      { ...good, type: "password" },
      { ...good, id: "AAAA" },
      { ...good, rawId: new ArrayBuffer(0) },
      { ...good, rawId: "AQI" },
      { response: good.response },
      { ...good, response: { clientDataJSON: good.response.clientDataJSON } },
      {
        ...good,
        response: { ...good.response, getTransports: () => [42] },
      },
      {
        ...good,
        response: { ...good.response, getTransports: () => ["carrier-pigeon"] },
      },
      {
        ...good,
        response: {
          ...good.response,
          getTransports: () => {
            throw new Error("nope");
          },
        },
      },
    ];
    for (const input of malformed) {
      expect(() => passkeyRegistrationResponse(input))
        .toThrow("LUGAS_PASSKEY_CLIENT_001");
    }
    expect(() => passkeyAuthenticationResponse({
      rawId: good.rawId,
      response: {
        clientDataJSON: good.response.clientDataJSON,
        authenticatorData: buffer(new Uint8Array([5])),
        // signature missing
      },
    })).toThrow("LUGAS_PASSKEY_CLIENT_001");
  });
});
