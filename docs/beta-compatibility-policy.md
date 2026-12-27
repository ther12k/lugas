# Beta Compatibility Policy

## Scope

This policy applies to the public API surface exported from `lugas`,
`lugas/client`, and `lugas/testing`.

## Rules

1. **Breaking changes** require: ADR + migration note + minor version bump.
2. **Additive changes** are allowed in any release.
3. **Removals** require one minor release with deprecation warning first.
4. **Diagnostic codes** are frozen; message wording may evolve.

## Bun compatibility

For `main`, [ADR-0040](okf/decisions/0040-bun-runtime-support.md) pins Bun
1.5.0 and declares stable support for `>=1.4.0 <1.6.0`, with temporary Bun
1.4 compatibility. Patch updates within these lines do not require a new ADR;
a new Bun minor or major does require an ADR and a full test suite rerun.
Frozen candidates retain their original runtime evidence.
