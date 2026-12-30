# S39 — Passkey ceremony binding (#586)

Base: main `59c612b7`. Publish/tag/dist-tag HOLD.

`ChallengeStore` now records a `CeremonyBinding` (kind + userId) when a
challenge is issued; `take` returns it exactly once. `verifyRegistration`
returns the bound `userId` on the credential and rejects challenges
issued for authentication (and vice versa); `authenticationOptions`
optionally binds a userId that `verifyAuthentication` returns for
comparison against the credential owner. The chat-dogfood example no
longer reads `userId` from the verify request body — presenting another
user's challenge can only register the user it was issued for.

Breaking (beta): custom `ChallengeStore` implementations must accept
the binding in `put` and return it from `take`; the shipped memory
store is updated. Exact-head CI is the authority (API-authored).
