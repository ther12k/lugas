/**
 * Passkey / WebAuthn manager (#571, ADR-0045): zero runtime deps.
 * Registration + authentication ceremonies, CBOR/COSE parsing,
 * WebCrypto verification (ES256, EdDSA, RS256), RP ID / origin
 * binding, single-use challenges, counter clone detection.
 * Attestation formats: `none` and `packed` self-attestation.
 * Packed x5c chains are rejected fail-closed (no CA bundle ships).
 * Identity, credential storage, and recovery stay application-owned;
 * pair with createSessionManager after a verified assertion.
 */

export type PasskeyCredential = {
  readonly credentialId: string; // base64url
  readonly publicKey: string; // base64url COSE_Key bytes
  readonly counter: number;
  readonly transports?: readonly string[] | undefined;
};

/** Server-side ceremony binding recorded when a challenge is issued.
 * Verify returns it, so the caller never trusts a client-supplied userId:
 * presenting someone else's challenge can only ever bind to the user and
 * ceremony kind the server issued it for (#586). */
export type CeremonyBinding =
  | { readonly kind: "registration"; readonly userId: string }
  | { readonly kind: "authentication"; readonly userId?: string | undefined };

export type ChallengeStore = {
  put(challenge: string, expiresAt: number, binding: CeremonyBinding): Promise<void> | void;
  /** Single-use: returns the binding exactly once for a live challenge. */
  take(challenge: string): Promise<CeremonyBinding | undefined> | CeremonyBinding | undefined;
};

export function createMemoryChallengeStore(now: () => number = Date.now): ChallengeStore {
  const challenges = new Map<string, { expiresAt: number; binding: CeremonyBinding }>();
  return {
    put: (challenge, expiresAt, binding) => { challenges.set(challenge, { expiresAt, binding }); },
    take: (challenge) => {
      const entry = challenges.get(challenge);
      challenges.delete(challenge);
      return entry !== undefined && now() < entry.expiresAt ? entry.binding : undefined;
    },
  };
}

export type PasskeyConfig = {
  readonly rpId: string;
  readonly rpName: string;
  readonly origins: readonly string[];
  readonly challengeStore: ChallengeStore;
  readonly challengeTtlMs?: number | undefined;
  readonly requireUserVerification?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
};

export type RegistrationResponse = {
  readonly id: string;
  readonly response: {
    readonly clientDataJSON: string; // base64url
    readonly attestationObject: string; // base64url
    readonly transports?: readonly string[] | undefined;
  };
};

export type AuthenticationResponse = {
  readonly id: string;
  readonly response: {
    readonly clientDataJSON: string;
    readonly authenticatorData: string;
    readonly signature: string;
    readonly userHandle?: string | null | undefined;
  };
};

export type PasskeyManager = {
  registrationOptions(input: {
    userId: string;
    userName: string;
    displayName?: string | undefined;
    excludeCredentialIds?: readonly string[] | undefined;
  }): Promise<{ options: Record<string, unknown>; challenge: string }>;
  verifyRegistration(input: {
    response: RegistrationResponse;
    expectedChallenge: string;
  }): Promise<PasskeyCredential & { readonly userId: string }>;
  authenticationOptions(input?: {
    allowCredentialIds?: readonly string[] | undefined;
    /** Bind the ceremony to this user; verify returns it for comparison
     * against the credential owner. Omit for discoverable login. */
    userId?: string | undefined;
  }): Promise<{ options: Record<string, unknown>; challenge: string }>;
  verifyAuthentication(input: {
    response: AuthenticationResponse;
    expectedChallenge: string;
    /** Owner id when known; a user-bound ceremony fails closed unless it
     * matches, so the returned userId is safe to issue a session for. */
    credential: PasskeyCredential & { readonly userId?: string | undefined };
  }): Promise<{ counter: number; userVerified: boolean; userId: string | undefined }>;
};

const PREFIX = "LUGAS_PASSKEY_001:";
function fail(detail: string): never {
  throw new Error(`${PREFIX} ${detail}`);
}

// --- base64url -------------------------------------------------------------
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)]!;
    if (b !== undefined) out += B64[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)]!;
    if (c !== undefined) out += B64[c & 63]!;
  }
  return out;
}
export function base64UrlToBytes(text: string): Uint8Array {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text)) fail("invalid base64url");
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const char of text) {
    acc = (acc << 6) | B64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// --- CBOR decoder (definite lengths only, bounded) --------------------------
type CborValue = number | string | boolean | null | Uint8Array | CborValue[] | Map<unknown, CborValue>;

function decodeCbor(bytes: Uint8Array): CborValue {
  let offset = 0;
  const read = (count: number): Uint8Array => {
    if (offset + count > bytes.length) fail("truncated CBOR");
    const slice = bytes.subarray(offset, offset + count);
    offset += count;
    return slice;
  };
  const decode = (depth: number): CborValue => {
    if (depth > 16) fail("CBOR nesting too deep");
    const initial = read(1)[0]!;
    const major = initial >> 5;
    let info = initial & 31;
    if (info === 31) fail("indefinite-length CBOR is not accepted");
    if (info >= 24) {
      const width = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : -1;
      if (width === -1) fail("reserved CBOR additional information");
      info = 0;
      for (const byte of read(width)) info = info * 256 + byte;
      if (!Number.isSafeInteger(info)) fail("CBOR integer too large");
    }
    switch (major) {
      case 0: return info;
      case 1: return -1 - info;
      case 2: return new Uint8Array(read(info));
      case 3: return new TextDecoder().decode(read(info));
      case 4: {
        const items: CborValue[] = [];
        for (let i = 0; i < info; i += 1) items.push(decode(depth + 1));
        return items;
      }
      case 5: {
        const map = new Map<unknown, CborValue>();
        for (let i = 0; i < info; i += 1) {
          const key = decode(depth + 1);
          if (map.has(key)) fail("duplicate CBOR map key");
          map.set(key, decode(depth + 1));
        }
        return map;
      }
      case 7:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        return fail("unsupported CBOR simple value");
      default:
        return fail("unsupported CBOR major type");
    }
  };
  const value = decode(0);
  if (offset !== bytes.length) fail("trailing CBOR bytes");
  return value;
}

// --- COSE key -> WebCrypto --------------------------------------------------
type CoseKey = { alg: number; key: CryptoKey; verifyParams: Parameters<typeof crypto.subtle.verify>[0] };

async function importCoseKey(coseBytes: Uint8Array): Promise<CoseKey> {
  const decoded = decodeCbor(coseBytes);
  if (!(decoded instanceof Map)) fail("COSE key must be a map");
  const get = (label: number): CborValue => {
    const value = decoded.get(label);
    if (value === undefined) fail(`COSE key missing label ${label}`);
    return value;
  };
  const kty = get(1);
  const alg = get(3);
  if (typeof alg !== "number") fail("COSE alg must be a number");
  const bytesField = (label: number): Uint8Array => {
    const value = get(label);
    if (!(value instanceof Uint8Array)) fail(`COSE label ${label} must be bytes`);
    return value;
  };
  if (kty === 2 && alg === -7) {
    if (get(-1) !== 1) fail("ES256 curve must be P-256");
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x: bytesToBase64Url(bytesField(-2)), y: bytesToBase64Url(bytesField(-3)) },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return { alg, key, verifyParams: { name: "ECDSA", hash: "SHA-256" } };
  }
  if (kty === 1 && alg === -8) {
    if (get(-1) !== 6) fail("EdDSA curve must be Ed25519");
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "OKP", crv: "Ed25519", x: bytesToBase64Url(bytesField(-2)) },
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return { alg, key, verifyParams: { name: "Ed25519" } };
  }
  if (kty === 3 && alg === -257) {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: bytesToBase64Url(bytesField(-1)), e: bytesToBase64Url(bytesField(-2)) },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return { alg, key, verifyParams: { name: "RSASSA-PKCS1-v1_5" } };
  }
  return fail(`unsupported COSE kty/alg ${String(kty)}/${alg}`);
}

// --- authenticator data -----------------------------------------------------
type AuthData = {
  rpIdHash: Uint8Array;
  userPresent: boolean;
  userVerified: boolean;
  counter: number;
  credentialId?: Uint8Array;
  cosePublicKey?: Uint8Array;
};

function parseAuthData(bytes: Uint8Array): AuthData {
  if (bytes.length < 37) fail("authenticatorData too short");
  const flags = bytes[32]!;
  const counter = new DataView(bytes.buffer, bytes.byteOffset + 33, 4).getUint32(0);
  const result: AuthData = {
    rpIdHash: bytes.subarray(0, 32),
    userPresent: (flags & 0x01) !== 0,
    userVerified: (flags & 0x04) !== 0,
    counter,
  };
  if ((flags & 0x80) !== 0) fail("authenticator extensions are not accepted");
  if ((flags & 0x40) === 0 && bytes.length !== 37) {
    fail("authenticatorData has trailing bytes");
  }
  if ((flags & 0x40) !== 0) {
    // Attested credential data: AAGUID(16) + credIdLen(2) + credId + COSE key.
    if (bytes.length < 55) fail("attested credential data too short");
    const credIdLength = new DataView(bytes.buffer, bytes.byteOffset + 53, 2).getUint16(0);
    const credIdStart = 55;
    const coseStart = credIdStart + credIdLength;
    if (coseStart > bytes.length) fail("credential id overruns authenticatorData");
    result.credentialId = bytes.subarray(credIdStart, coseStart);
    result.cosePublicKey = bytes.subarray(coseStart);
    // The COSE key must parse as exactly the remaining bytes.
    decodeCbor(result.cosePublicKey);
  }
  return result;
}

/** WebAuthn ES256 signatures are DER; WebCrypto wants raw r||s. */
function derToRawEcdsa(der: Uint8Array): Uint8Array {
  let offset = 0;
  const readByte = (): number => {
    if (offset >= der.length) fail("truncated DER signature");
    return der[offset++]!;
  };
  if (readByte() !== 0x30) fail("DER signature must be a SEQUENCE");
  const sequenceLength = readByte();
  if (sequenceLength & 0x80) fail("DER long-form length is not accepted");
  if (offset + sequenceLength !== der.length) fail("DER signature length mismatch");
  const readInteger = (): Uint8Array => {
    if (readByte() !== 0x02) fail("DER signature part must be an INTEGER");
    const length = readByte();
    if (length === 0 || length > 33 || offset + length > der.length) {
      fail("DER integer length invalid");
    }
    let part = der.subarray(offset, offset + length);
    offset += length;
    if (part[0]! & 0x80) fail("DER integer must be positive");
    if (part.length === 33) {
      if (part[0] !== 0) fail("DER integer too large");
      part = part.subarray(1);
    }
    const padded = new Uint8Array(32);
    padded.set(part, 32 - part.length);
    return padded;
  };
  const raw = new Uint8Array(64);
  raw.set(readInteger(), 0);
  raw.set(readInteger(), 32);
  if (offset !== der.length) fail("trailing DER bytes");
  return raw;
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as never));
}

export function createPasskeyManager(config: PasskeyConfig): PasskeyManager {
  if (typeof config !== "object" || config === null) fail("config must be an object");
  const known = new Set(["rpId", "rpName", "origins", "challengeStore", "challengeTtlMs", "requireUserVerification", "timeoutMs"]);
  for (const key of Reflect.ownKeys(config)) {
    if (typeof key !== "string" || !known.has(key)) fail("unknown config key");
  }
  if (typeof config.rpId !== "string" || config.rpId.length === 0 || config.rpId.includes("://")) {
    fail("rpId must be a bare domain");
  }
  if (typeof config.rpName !== "string" || config.rpName.length === 0) fail("rpName is required");
  if (!Array.isArray(config.origins) || config.origins.length === 0
    || config.origins.some((origin) => typeof origin !== "string" || URL.parse(origin)?.origin !== origin)) {
    fail("origins must be exact serialized origins");
  }
  for (const origin of config.origins) {
    const host = new URL(origin).hostname;
    if (host !== config.rpId && !host.endsWith(`.${config.rpId}`)) {
      fail("every origin host must be the rpId or its subdomain");
    }
  }
  if (typeof config.challengeStore !== "object" || config.challengeStore === null
    || typeof config.challengeStore.put !== "function"
    || typeof config.challengeStore.take !== "function") {
    fail("challengeStore with put/take is required for single-use challenges");
  }
  const origins = new Set(config.origins);
  const ttl = config.challengeTtlMs ?? 300_000;
  const timeout = config.timeoutMs ?? 60_000;

  const newChallenge = async (binding: CeremonyBinding): Promise<string> => {
    const challenge = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    await config.challengeStore.put(challenge, Date.now() + ttl, binding);
    return challenge;
  };
  const consumeChallenge = async (
    expected: string,
    actual: string,
    kind: CeremonyBinding["kind"],
  ): Promise<CeremonyBinding> => {
    if (!timingSafeEqual(expected, actual)) fail("challenge mismatch");
    const binding = await config.challengeStore.take(expected);
    if (binding === undefined) fail("challenge unknown, expired, or already used");
    if (binding.kind !== kind) fail("challenge was issued for a different ceremony");
    return binding;
  };
  const verifyClientData = async (
    clientDataJSON: string,
    type: "webauthn.create" | "webauthn.get",
    expectedChallenge: string,
    kind: CeremonyBinding["kind"],
  ): Promise<{ bytes: Uint8Array; binding: CeremonyBinding }> => {
    const bytes = base64UrlToBytes(clientDataJSON);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    } catch {
      return fail("clientDataJSON is not valid JSON");
    }
    if (parsed["type"] !== type) fail("clientData type mismatch");
    if (typeof parsed["challenge"] !== "string") fail("clientData challenge missing");
    if (!timingSafeEqual(expectedChallenge, parsed["challenge"])) fail("challenge mismatch");
    if (typeof parsed["origin"] !== "string" || !origins.has(parsed["origin"])) {
      fail("origin is not allowed");
    }
    if (parsed["crossOrigin"] === true) fail("cross-origin ceremonies are not accepted");
    // Consume last: a bad-origin request must not burn the real ceremony.
    const binding = await consumeChallenge(expectedChallenge, parsed["challenge"], kind);
    return { bytes, binding };
  };
  const verifyAuthData = async (authData: AuthData): Promise<void> => {
    const expectedHash = await sha256(new TextEncoder().encode(config.rpId));
    if (!timingSafeEqual(bytesToBase64Url(authData.rpIdHash), bytesToBase64Url(expectedHash))) {
      fail("rpIdHash mismatch");
    }
    if (!authData.userPresent) fail("user presence flag missing");
    if (config.requireUserVerification && !authData.userVerified) {
      fail("user verification required");
    }
  };
  const verifySignature = async (
    cose: CoseKey,
    signature: Uint8Array,
    authDataBytes: Uint8Array,
    clientDataBytes: Uint8Array,
  ): Promise<void> => {
    const signed = new Uint8Array(authDataBytes.length + 32);
    signed.set(authDataBytes);
    signed.set(await sha256(clientDataBytes), authDataBytes.length);
    const ok = await crypto.subtle.verify(
      cose.verifyParams,
      cose.key,
      (cose.alg === -7 ? derToRawEcdsa(signature) : signature) as never,
      signed as never,
    );
    if (!ok) fail("signature verification failed");
  };

  return {
    registrationOptions: async (input) => {
      const challenge = await newChallenge({ kind: "registration", userId: input.userId });
      return {
        challenge,
        options: {
          challenge,
          rp: { id: config.rpId, name: config.rpName },
          user: {
            id: bytesToBase64Url(new TextEncoder().encode(input.userId)),
            name: input.userName,
            displayName: input.displayName ?? input.userName,
          },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -8 },
            { type: "public-key", alg: -257 },
          ],
          timeout,
          attestation: "none",
          authenticatorSelection: {
            residentKey: "preferred",
            userVerification: config.requireUserVerification ? "required" : "preferred",
          },
          excludeCredentials: (input.excludeCredentialIds ?? []).map((id) => ({
            type: "public-key",
            id,
          })),
        },
      };
    },
    verifyRegistration: async ({ response, expectedChallenge }) => {
      const { bytes: clientDataBytes, binding } = await verifyClientData(
        response.response.clientDataJSON, "webauthn.create", expectedChallenge, "registration",
      );
      const attestation = decodeCbor(base64UrlToBytes(response.response.attestationObject));
      if (!(attestation instanceof Map)) fail("attestationObject must be a CBOR map");
      const fmt = attestation.get("fmt");
      const attStmt = attestation.get("attStmt");
      const authDataBytes = attestation.get("authData");
      if (!(authDataBytes instanceof Uint8Array)) fail("attestation authData missing");
      const authData = parseAuthData(authDataBytes);
      await verifyAuthData(authData);
      if (!authData.credentialId || !authData.cosePublicKey) {
        fail("attested credential data missing");
      }
      if (bytesToBase64Url(authData.credentialId) !== response.id) {
        fail("credential id mismatch");
      }
      const cose = await importCoseKey(authData.cosePublicKey);
      if (fmt === "none") {
        if (!(attStmt instanceof Map) || attStmt.size !== 0) fail("none attestation must be empty");
      } else if (fmt === "packed") {
        if (!(attStmt instanceof Map)) fail("packed attStmt missing");
        if (attStmt.has("x5c")) fail("packed x5c attestation is not accepted");
        const sig = attStmt.get("sig");
        if (!(sig instanceof Uint8Array)) fail("packed signature missing");
        if (attStmt.get("alg") !== cose.alg) fail("packed alg mismatch");
        await verifySignature(cose, sig, authDataBytes, clientDataBytes);
      } else {
        fail(`unsupported attestation format ${String(fmt)}`);
      }
      return {
        userId: binding.kind === "registration" ? binding.userId : fail("challenge was issued for a different ceremony"),
        credentialId: response.id,
        publicKey: bytesToBase64Url(authData.cosePublicKey),
        counter: authData.counter,
        transports: response.response.transports,
      };
    },
    authenticationOptions: async (input) => {
      const challenge = await newChallenge({ kind: "authentication", userId: input?.userId });
      return {
        challenge,
        options: {
          challenge,
          rpId: config.rpId,
          timeout,
          userVerification: config.requireUserVerification ? "required" : "preferred",
          allowCredentials: (input?.allowCredentialIds ?? []).map((id) => ({
            type: "public-key",
            id,
          })),
        },
      };
    },
    verifyAuthentication: async ({ response, expectedChallenge, credential }) => {
      if (response.id !== credential.credentialId) fail("credential id mismatch");
      const { bytes: clientDataBytes, binding } = await verifyClientData(
        response.response.clientDataJSON, "webauthn.get", expectedChallenge, "authentication",
      );
      const authDataBytes = base64UrlToBytes(response.response.authenticatorData);
      const authData = parseAuthData(authDataBytes);
      await verifyAuthData(authData);
      if (authData.credentialId) fail("assertion must not carry attested credential data");
      if (binding.userId !== undefined && credential.userId !== binding.userId) {
        fail("credential does not belong to the user this ceremony was issued for");
      }
      const cose = await importCoseKey(base64UrlToBytes(credential.publicKey));
      await verifySignature(
        cose,
        base64UrlToBytes(response.response.signature),
        authDataBytes,
        clientDataBytes,
      );
      if ((credential.counter > 0 || authData.counter > 0)
        && authData.counter <= credential.counter) {
        fail("signature counter did not increase (possible cloned authenticator)");
      }
      return { counter: authData.counter, userVerified: authData.userVerified, userId: binding.userId };
    },
  };
}
