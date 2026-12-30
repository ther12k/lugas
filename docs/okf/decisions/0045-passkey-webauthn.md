---
type: Architecture Decision Record
title: 'ADR-0045 — Passkey/WebAuthn Manager (#571)'
status: accepted
tags:
- adr
- architecture
- auth
- passkey
- '0045'
---

# ADR-0045 — Passkey/WebAuthn manager (#571)

Owner direction 2026-12-31: ready-to-use dogfood needs passkey login.
This ADR accepts a narrow WebAuthn verification primitive, not an
identity product: no user store, recovery flow, or session issuance
(session is ADR-0044; the app composes them).

Decision: `createPasskeyManager`, zero runtime dependencies. CBOR
decoder (definite lengths, bounded), COSE keys ES256/EdDSA/RS256 via
WebCrypto, RP ID hash + exact origin binding, cross-origin rejected,
single-use challenge store contract, user-presence required,
user-verification configurable, signature-counter clone detection.
Attestation: `none` and packed self-attestation; packed x5c chains
rejected fail-closed because no CA bundle ships — revisit only with
a trust-store design. Fail-closed config validation throughout.

Amendment (#586): challenges are bound server-side to ceremony kind
and user via `CeremonyBinding` in the challenge store; verify returns
the bound userId and cross-ceremony challenges are rejected. Callers
must never trust a client-supplied userId at verify time.
