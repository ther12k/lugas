/**
 * Passkey client outputs are DOM-assignable (Dot P2, S43): the shapes
 * below mirror lib.dom's PublicKeyCredentialCreation/RequestOptions
 * (mutable arrays, optionals without explicit undefined, transport
 * union) without imposing the DOM lib on this repo. Under
 * exactOptionalPropertyTypes both helper outputs must pass to a
 * navigator.credentials-shaped call with no cast.
 */
import {
  passkeyAuthenticationOptions,
  passkeyRegistrationOptions,
} from "../../src/client/passkey";

type BufferSource = ArrayBuffer | ArrayBufferView;
type AuthenticatorTransport =
  | "usb"
  | "nfc"
  | "ble"
  | "internal"
  | "hybrid"
  | "smart-card";

interface DomCredentialDescriptor {
  type: "public-key";
  id: BufferSource;
  transports?: AuthenticatorTransport[];
}

interface DomCreationOptions {
  challenge: BufferSource;
  rp: { id?: string; name: string };
  user: { id: BufferSource; name: string; displayName: string };
  pubKeyCredParams: { type: "public-key"; alg: number }[];
  timeout?: number;
  excludeCredentials?: DomCredentialDescriptor[];
  authenticatorSelection?: {
    authenticatorAttachment?: "platform" | "cross-platform";
    residentKey?: "discouraged" | "preferred" | "required";
    requireResidentKey?: boolean;
    userVerification?: "discouraged" | "preferred" | "required";
  };
  attestation?: "none" | "indirect" | "direct" | "enterprise";
}

interface DomRequestOptions {
  challenge: BufferSource;
  rpId?: string;
  timeout?: number;
  userVerification?: "discouraged" | "preferred" | "required";
  allowCredentials?: DomCredentialDescriptor[];
}

declare const credentials: {
  create(options: { publicKey: DomCreationOptions }): Promise<unknown>;
  get(options: { publicKey: DomRequestOptions }): Promise<unknown>;
};

async function ceremony(optionsJson: unknown): Promise<void> {
  await credentials.create({
    publicKey: passkeyRegistrationOptions(optionsJson),
  });
  await credentials.get({
    publicKey: passkeyAuthenticationOptions(optionsJson),
  });
}
void ceremony;
