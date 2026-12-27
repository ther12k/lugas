---
type: Architecture Decision Record
title: 'ADR-0040 — Bun Runtime Support'
status: accepted
tags:
- adr
- architecture
- bun
---

# ADR-0040 — Bun Runtime Support

## Context

The owner direction for [#522](https://github.com/ther12k/lugas/issues/522)
is to make Bun 1.5 primary without immediately dropping Bun 1.4 core users.
The previous primary pin was below the feature floors for FetchSession,
HTTP/2, and Bun's AOT/trim build flags.

## Decision

- Pin Bun 1.5.0 for development and required CI. Support stable Bun
  `>=1.4.0 <1.6.0` for the server core; Bun 1.4 is a temporary compatibility
  line. Exercise the exact floor and primary pin in the platform matrix.
- Keep native routing and transports. Opt-in features enforce their own
  [feature floors](https://github.com/ther12k/lugas/blob/main/docs/compatibility.md#feature-floors). The example AOT
  path packages a Bun executable; it introduces no Lugas code generation.
- Do not change a previously attested release or performance baseline.
  The separate Bun 1.4.0 performance calibration stays bound to its original
  runtime and host until separately reviewed. Publication remains on hold.

Keeping 1.4 as primary leaves some documented features untested by default;
dropping it immediately would unnecessarily break core users. An open-ended
upper range would imply support for runtime changes we have not verified.
