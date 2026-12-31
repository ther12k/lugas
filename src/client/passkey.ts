/**
 * Browser passkey ceremony conversion (ADR-0045 follow-up).
 *
 * The server manager (`createPasskeyManager`) speaks JSON: options carry
 * base64url strings and verify expects base64url response fields.
 * `navigator.credentials.create/get` speaks ArrayBuffers. These helpers
 * are the conversion in both directions so apps do not hand-roll it:
 *
 * ```ts
 * const credential = await navigator.credentials.create({
 *   publicKey: passkeyRegistrationOptions(optionsJson),
 * });
 * const response = passkeyRegistrationResponse(credential);
 * ```
 *
 * Browser-safe: no Bun or Node APIs, and no runtime dependency outside
 * `src/client` — the base64url codec is duplicated here on purpose,
 * because pulling `src/core/passkey` in at runtime would drag the server
 * manager (CBOR/COSE/WebCrypto verification) into the client bundle and
 * break the client-graph contract. Only its wire types are referenced,
 * type-only, so the response shapes cannot drift from the server's.
 *
 * Fail-closed: malformed options JSON or credential objects throw
 * `LUGAS_PASSKEY_CLIENT_001` instead of producing a half-converted
 * ceremony. Unknown option keys are rejected rather than silently
 * dropped (a dropped `extensions` or selection field would change the
 * ceremony the server asked for); credential objects are read by known
 * field only, because a real `PublicKeyCredential` carries more
 * properties than the wire response needs.
 */
import type {
  AuthenticationResponse,
  RegistrationResponse,
} from "../core/passkey";

/**
 * Transports in TypeScript's DOM `AuthenticatorTransport` union.
 * WebAuthn also defines "smart-card", which the DOM lib does not yet
 * include: it is accepted on the wire response (where the server type
 * is plain strings) but rejected in options descriptors, so the
 * advertised browser type stays assignable to the real DOM signature.
 */
export type PasskeyTransport =
  | "usb"
  | "nfc"
  | "ble"
  | "internal"
  | "hybrid";

export type PasskeyCredentialDescriptor = {
  readonly type: "public-key";
  readonly id: ArrayBuffer;
  readonly transports?: PasskeyTransport[];
};

/**
 * Structurally a DOM `PublicKeyCredentialCreationOptions`: mutable
 * arrays and optionals without explicit `undefined`, so the value
 * passes to `navigator.credentials.create` under
 * `exactOptionalPropertyTypes` with no cast and no DOM lib required
 * here. Absent optionals are omitted, never set to `undefined`.
 */
export type PasskeyCreationOptions = {
  readonly challenge: ArrayBuffer;
  readonly rp: { readonly id?: string; readonly name: string };
  readonly user: {
    readonly id: ArrayBuffer;
    readonly name: string;
    readonly displayName: string;
  };
  readonly pubKeyCredParams: {
    readonly type: "public-key";
    readonly alg: number;
  }[];
  readonly timeout?: number;
  readonly attestation?: "none" | "indirect" | "direct" | "enterprise";
  readonly authenticatorSelection?: {
    readonly authenticatorAttachment?: "platform" | "cross-platform";
    readonly residentKey?: "discouraged" | "preferred" | "required";
    readonly requireResidentKey?: boolean;
    readonly userVerification?: "discouraged" | "preferred" | "required";
  };
  readonly excludeCredentials?: PasskeyCredentialDescriptor[];
};

/** Structurally a DOM `PublicKeyCredentialRequestOptions`. */
export type PasskeyRequestOptions = {
  readonly challenge: ArrayBuffer;
  readonly rpId?: string;
  readonly timeout?: number;
  readonly userVerification?: "discouraged" | "preferred" | "required";
  readonly allowCredentials?: PasskeyCredentialDescriptor[];
};

/** Wire JSON `verifyRegistration` accepts; POST it as-is. */
export type PasskeyRegistrationResponse = RegistrationResponse;
/** Wire JSON `verifyAuthentication` accepts; POST it as-is. */
export type PasskeyAuthenticationResponse = AuthenticationResponse;

const PREFIX = "LUGAS_PASSKEY_CLIENT_001:";
function fail(detail: string): never {
  throw new Error(`${PREFIX} ${detail}`);
}

// --- base64url (duplicated from src/core/passkey; see header) --------------
const B64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)]!;
    if (b !== undefined) {
      out += B64[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)]!;
    }
    if (c !== undefined) out += B64[c & 63]!;
  }
  return out;
}
function base64UrlToBytes(text: unknown, field: string): Uint8Array {
  if (typeof text !== "string" || text.length === 0) {
    fail(`${field} must be a non-empty base64url string`);
  }
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) {
    fail(`${field} is not valid unpadded base64url`);
  }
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
  const decoded = new Uint8Array(bytes);
  // Canonical form only: the server emits unpadded base64url with zero
  // trailing bits, so anything else is a corrupted or hand-made value.
  if (bytesToBase64Url(decoded) !== text) {
    fail(`${field} is not canonical base64url`);
  }
  return decoded;
}
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

// --- validation helpers -----------------------------------------------------
type Record_ = Record<string, unknown>;
function isRecord(value: unknown): value is Record_ {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer);
}
function record(value: unknown, field: string): Record_ {
  if (!isRecord(value)) fail(`${field} must be an object`);
  return value;
}
function onlyKeys(value: Record_, allowed: readonly string[], field: string): void {
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      fail(`${field} has unknown key ${String(key)}`);
    }
  }
}
function nonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    fail(`${field} must be a non-empty string`);
  }
  return value;
}
function optionalEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    fail(`${field} must be one of ${allowed.join(", ")}`);
  }
  return value as T;
}
function optionalTimeout(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value)
    || value <= 0 || value > 0xffff_ffff) {
    fail("timeout must be a positive unsigned 32-bit integer of milliseconds");
  }
  return value;
}
/** `{ [key]: value }`, or `{}` when absent: optionals are omitted,
 * never present as explicit `undefined` (DOM assignability). */
function optionalField<K extends string, V>(
  key: K,
  value: V | undefined,
): { [P in K]?: V } {
  return value === undefined ? {} : { [key]: value } as { [P in K]: V };
}
function challenge(value: unknown): ArrayBuffer {
  const bytes = base64UrlToBytes(value, "challenge");
  if (bytes.length < 16) fail("challenge must decode to at least 16 bytes");
  return toArrayBuffer(bytes);
}
const TRANSPORTS: readonly PasskeyTransport[] = [
  "usb",
  "nfc",
  "ble",
  "internal",
  "hybrid",
];
function transports<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): T[] {
  if (!Array.isArray(value)) fail(`${field} must be an array of strings`);
  return value.map((entry, index) => {
    const transport = optionalEnum(entry, allowed, `${field}[${index}]`);
    if (transport === undefined) fail(`${field}[${index}] is required`);
    return transport;
  });
}
function credentialDescriptors(
  value: unknown,
  field: string,
): PasskeyCredentialDescriptor[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail(`${field} must be an array`);
  return value.map((entry, index) => {
    const descriptor = record(entry, `${field}[${index}]`);
    onlyKeys(descriptor, ["type", "id", "transports"], `${field}[${index}]`);
    if (descriptor["type"] !== "public-key") {
      fail(`${field}[${index}].type must be "public-key"`);
    }
    const id = base64UrlToBytes(descriptor["id"], `${field}[${index}].id`);
    return {
      type: "public-key" as const,
      id: toArrayBuffer(id),
      ...(descriptor["transports"] === undefined
        ? {}
        : { transports: transports(descriptor["transports"], `${field}[${index}].transports`, TRANSPORTS) }),
    };
  });
}
const USER_VERIFICATION = ["discouraged", "preferred", "required"] as const;

/** Convert registration options JSON (from `registrationOptions`) into
 * the ArrayBuffer form `navigator.credentials.create` expects. */
export function passkeyRegistrationOptions(
  options: unknown,
): PasskeyCreationOptions {
  try {
    const input = record(options, "options");
    onlyKeys(input, [
      "challenge",
      "rp",
      "user",
      "pubKeyCredParams",
      "timeout",
      "attestation",
      "authenticatorSelection",
      "excludeCredentials",
    ], "options");
    const rp = record(input["rp"], "options.rp");
    onlyKeys(rp, ["id", "name"], "options.rp");
    const user = record(input["user"], "options.user");
    onlyKeys(user, ["id", "name", "displayName"], "options.user");
    const userId = base64UrlToBytes(user["id"], "options.user.id");
    if (userId.length > 64) {
      fail("options.user.id must decode to at most 64 bytes");
    }
    if (!Array.isArray(input["pubKeyCredParams"])
      || input["pubKeyCredParams"].length === 0) {
      fail("options.pubKeyCredParams must be a non-empty array");
    }
    const pubKeyCredParams = input["pubKeyCredParams"].map((entry, index) => {
      const param = record(entry, `options.pubKeyCredParams[${index}]`);
      onlyKeys(param, ["type", "alg"], `options.pubKeyCredParams[${index}]`);
      if (param["type"] !== "public-key") {
        fail(`options.pubKeyCredParams[${index}].type must be "public-key"`);
      }
      const alg = param["alg"];
      if (typeof alg !== "number" || !Number.isSafeInteger(alg)
        || alg < -0x8000_0000 || alg > 0x7fff_ffff) {
        fail(`options.pubKeyCredParams[${index}].alg must be a signed 32-bit integer`);
      }
      return { type: "public-key" as const, alg };
    });
    let authenticatorSelection:
      | PasskeyCreationOptions["authenticatorSelection"]
      | undefined;
    if (input["authenticatorSelection"] !== undefined) {
      const selection = record(
        input["authenticatorSelection"],
        "options.authenticatorSelection",
      );
      onlyKeys(selection, [
        "authenticatorAttachment",
        "residentKey",
        "requireResidentKey",
        "userVerification",
      ], "options.authenticatorSelection");
      if (selection["requireResidentKey"] !== undefined
        && typeof selection["requireResidentKey"] !== "boolean") {
        fail("options.authenticatorSelection.requireResidentKey must be a boolean");
      }
      const attachment = optionalEnum(
        selection["authenticatorAttachment"],
        ["platform", "cross-platform"],
        "options.authenticatorSelection.authenticatorAttachment",
      );
      const residentKey = optionalEnum(
        selection["residentKey"],
        USER_VERIFICATION,
        "options.authenticatorSelection.residentKey",
      );
      const selectionUv = optionalEnum(
        selection["userVerification"],
        USER_VERIFICATION,
        "options.authenticatorSelection.userVerification",
      );
      authenticatorSelection = {
        ...(attachment === undefined
          ? {}
          : { authenticatorAttachment: attachment }),
        ...(residentKey === undefined ? {} : { residentKey }),
        ...(selection["requireResidentKey"] === undefined
          ? {}
          : { requireResidentKey: selection["requireResidentKey"] as boolean }),
        ...(selectionUv === undefined
          ? {}
          : { userVerification: selectionUv }),
      };
    }
    return {
      challenge: challenge(input["challenge"]),
      rp: {
        ...(rp["id"] === undefined
          ? {}
          : { id: nonEmptyString(rp["id"], "options.rp.id") }),
        name: nonEmptyString(rp["name"], "options.rp.name"),
      },
      user: {
        id: toArrayBuffer(userId),
        name: nonEmptyString(user["name"], "options.user.name"),
        displayName: nonEmptyString(user["displayName"], "options.user.displayName"),
      },
      pubKeyCredParams,
      ...optionalField("timeout", optionalTimeout(input["timeout"])),
      ...optionalField("attestation", optionalEnum<"none" | "indirect" | "direct" | "enterprise">(
        input["attestation"],
        ["none", "indirect", "direct", "enterprise"],
        "options.attestation",
      )),
      ...optionalField("authenticatorSelection", authenticatorSelection),
      ...optionalField("excludeCredentials", credentialDescriptors(
        input["excludeCredentials"],
        "options.excludeCredentials",
      )),
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(PREFIX)) throw error;
    return fail("options could not be read");
  }
}

/** Convert authentication options JSON (from `authenticationOptions`)
 * into the ArrayBuffer form `navigator.credentials.get` expects. */
export function passkeyAuthenticationOptions(
  options: unknown,
): PasskeyRequestOptions {
  try {
    const input = record(options, "options");
    onlyKeys(input, [
      "challenge",
      "rpId",
      "timeout",
      "userVerification",
      "allowCredentials",
    ], "options");
    return {
      challenge: challenge(input["challenge"]),
      ...(input["rpId"] === undefined
        ? {}
        : { rpId: nonEmptyString(input["rpId"], "options.rpId") }),
      ...optionalField("timeout", optionalTimeout(input["timeout"])),
      ...optionalField("userVerification", optionalEnum<"discouraged" | "preferred" | "required">(
        input["userVerification"],
        USER_VERIFICATION,
        "options.userVerification",
      )),
      ...optionalField("allowCredentials", credentialDescriptors(
        input["allowCredentials"],
        "options.allowCredentials",
      )),
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(PREFIX)) throw error;
    return fail("options could not be read");
  }
}

// --- credential -> wire JSON ------------------------------------------------
const arrayBufferByteLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  "byteLength",
)?.get;
const sharedArrayBufferByteLength = typeof SharedArrayBuffer === "undefined"
  ? undefined
  : Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, "byteLength")
    ?.get;
/** Intrinsic brand check: cross-realm buffers (credential created in an
 * iframe) fail `instanceof`, and a `Symbol.toStringTag` can be spoofed
 * on a plain array-like, but the byteLength getter only succeeds on a
 * real buffer internal slot. */
function isBuffer(value: unknown): value is ArrayBuffer {
  for (const getter of [arrayBufferByteLength, sharedArrayBufferByteLength]) {
    if (getter === undefined) continue;
    try {
      getter.call(value);
      return true;
    } catch {
      // Not this buffer brand; try the next.
    }
  }
  return false;
}
function bufferBytes(value: unknown, field: string): Uint8Array {
  let bytes: Uint8Array;
  if (isBuffer(value)) {
    bytes = new Uint8Array(value);
  } else if (ArrayBuffer.isView(value)) {
    bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  } else {
    return fail(`${field} must be an ArrayBuffer`);
  }
  if (bytes.length === 0) fail(`${field} must not be empty`);
  return bytes;
}
function credentialParts(credential: unknown): {
  id: string;
  response: Record_;
} {
  const input = record(credential, "credential");
  if (input["type"] !== undefined && input["type"] !== "public-key") {
    fail('credential.type must be "public-key"');
  }
  const id = bytesToBase64Url(bufferBytes(input["rawId"], "credential.rawId"));
  if (input["id"] !== undefined && input["id"] !== id) {
    fail("credential.id does not match credential.rawId");
  }
  return { id, response: record(input["response"], "credential.response") };
}
function wrapCredential<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(PREFIX)) throw error;
    return fail("credential could not be read");
  }
}

/** Convert the credential from `navigator.credentials.create` into the
 * JSON `verifyRegistration` accepts. Transports come from
 * `response.getTransports()` when the browser provides it. */
export function passkeyRegistrationResponse(
  credential: unknown,
): PasskeyRegistrationResponse {
  return wrapCredential(() => {
    const { id, response } = credentialParts(credential);
    let credentialTransports: string[] | undefined;
    const wireTransports = [...TRANSPORTS, "smart-card"] as const;
    if (typeof response["getTransports"] === "function") {
      credentialTransports = transports(
        (response["getTransports"] as () => unknown).call(response),
        "credential.response.getTransports()",
        wireTransports,
      );
    } else if (response["transports"] !== undefined) {
      credentialTransports = transports(
        response["transports"],
        "credential.response.transports",
        wireTransports,
      );
    }
    return {
      id,
      response: {
        clientDataJSON: bytesToBase64Url(
          bufferBytes(response["clientDataJSON"], "credential.response.clientDataJSON"),
        ),
        attestationObject: bytesToBase64Url(
          bufferBytes(response["attestationObject"], "credential.response.attestationObject"),
        ),
        ...(credentialTransports === undefined
          ? {}
          : { transports: credentialTransports }),
      },
    };
  });
}

/** Convert the credential from `navigator.credentials.get` into the
 * JSON `verifyAuthentication` accepts. A null `userHandle` is preserved
 * as null; an absent one is omitted. */
export function passkeyAuthenticationResponse(
  credential: unknown,
): PasskeyAuthenticationResponse {
  return wrapCredential(() => {
    const { id, response } = credentialParts(credential);
    const userHandle = response["userHandle"];
    return {
      id,
      response: {
        clientDataJSON: bytesToBase64Url(
          bufferBytes(response["clientDataJSON"], "credential.response.clientDataJSON"),
        ),
        authenticatorData: bytesToBase64Url(
          bufferBytes(response["authenticatorData"], "credential.response.authenticatorData"),
        ),
        signature: bytesToBase64Url(
          bufferBytes(response["signature"], "credential.response.signature"),
        ),
        ...(userHandle === undefined
          ? {}
          : userHandle === null
            ? { userHandle: null }
            : {
                userHandle: bytesToBase64Url(
                  bufferBytes(userHandle, "credential.response.userHandle"),
                ),
              }),
      },
    };
  });
}
