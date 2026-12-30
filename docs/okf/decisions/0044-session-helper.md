---
type: Architecture Decision Record
title: 'ADR-0044 — Opaque Cookie Session Helper (#572)'
status: accepted
tags:
- adr
- architecture
- auth
- session
- '0044'
---

# ADR-0044 — Opaque cookie session helper (#572)

Owner direction 2026-12-31: faster ready-to-use dogfood for
Slack/Bitrix-class apps; session is a named requirement. This ADR
accepts a narrow session primitive, not an auth product: no identity,
password, or passkey ceremony (passkey is #571, separate ADR).

Decision: `createSessionManager` in the root export. 256-bit random
opaque token, `__Host-` HttpOnly/Secure/SameSite=Lax cookie by
default, store keyed by SHA-256(token) so a store leak yields no
usable tokens, application-owned store contract, absolute expiry +
idle timeout, rotation invalidating the old token, server-side
destroy on logout, guard enrichment with 401 problem response.
Fail-closed config validation; local-http dev must rename the cookie
and opt out of Secure explicitly.

Consequences: cookie primitives (ADR-0027) remain; Better Auth and
friends still integrate as ordinary dependencies. CSRF stays
`csrfGuard`'s job and must be paired on state-changing routes.
