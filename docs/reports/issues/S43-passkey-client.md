# S43 — Browser passkey ceremony conversion

Base: main `256a57e2` (PR #592). Publish/tag/dist-tag HOLD.

Simpul friction: the server passkey manager speaks JSON with base64url
strings, `navigator.credentials.create/get` speaks ArrayBuffers, and
the conversion was app-side hand-rolled code (docs/cookies.md carried a
`decodeOptions(options)` placeholder). `lugas/client` now exports
`passkeyRegistrationOptions` / `passkeyAuthenticationOptions`
(options JSON -> `PublicKeyCredentialCreation/RequestOptions`-shaped
ArrayBuffers) and `passkeyRegistrationResponse` /
`passkeyAuthenticationResponse` (credential -> the wire JSON
`verifyRegistration` / `verifyAuthentication` accept, transports via
`getTransports()` when present, null `userHandle` preserved).

Browser-safe: no Bun/Node APIs and no runtime import outside
`src/client` — importing `src/core/passkey` at runtime would pull the
server manager (CBOR/COSE/WebCrypto verification) into the client
bundle and break the client-graph contract, so the small base64url
codec is duplicated in `src/client/passkey.ts` and only the wire types
are imported type-only, keeping the response shapes in sync with the
server's.

Fail-closed (`LUGAS_PASSKEY_CLIENT_001`): malformed or non-canonical
base64url, challenge under 16 bytes, user id over 64 bytes, unknown
option keys (rejected, not silently dropped — a future `extensions`
field fails loudly until supported), and credentials whose `id` does
not match `rawId` all throw. Credential objects are read by known
field only, since a real `PublicKeyCredential` carries more.

Tests: full round-trip through `createPasskeyManager` with a simulated
EdDSA authenticator (server options JSON -> client conversion ->
credential -> wire JSON -> verify, registration and authentication),
view/DataView byte-range conversion, and malformed options/credential
matrices. API surface snapshot + api-freeze inventory, docs/client.md
+ website mirror, docs/cookies.md placeholder, llms.txt (+ generator),
llms-full.txt, SKILL.md, and diagnostics catalog updated.
Exact-head CI is the authority (API-authored).
