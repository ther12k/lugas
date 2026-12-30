---
type: Report
title: S34 SKILL.md compile-tested canonical recipe
status: current
tags:
- report
- agents
- dx
---

# S34 — AI easier: SKILL.md teaches one compile-tested recipe

Baseline: `main` at `68eda800` (S33). S31/S32 compile-tested every
`llms.txt` / `llms-full.txt` fence, but `skills/lugas/SKILL.md` — the
surface a coding agent loads first — still taught route, validation,
auth, and testing as prose steps with no code. An agent had to
reconstruct imports and signatures from memory, exactly the repair
turns the AI-token target wants to remove.

## Change

- `scripts/generate-agent-docs.ts`: SKILL template replaces the four
  prose recipes with one canonical ```ts recipe (guard enrichment +
  headers/body validation + `before` + typed test client) and terse
  notes; key-files list compressed. Generated
  `skills/lugas/SKILL.md` regenerated in lockstep (`--check` clean).
- `tests/docs/fixtures/skill/recipe.ts`: the recipe verbatim; root
  typecheck compiles it against the real public API.
- `tests/docs/llms.test.ts`: S34 guard — SKILL.md has exactly one ts
  fence, unclosed-fence check, verbatim fixture match, lean-size cap
  (<3,600 chars).

## Verification (local, Bun 1.4.4)

- `bun install --frozen-lockfile`, `bun run build` (dist needed for
  `lugas` type resolution), `bun run typecheck:root` clean.
- Recipe executed: `bun run tests/docs/fixtures/skill/recipe.ts`
  prints `201`, exit 0 — compile-tested and runtime-true.
- `bun test tests/docs/` 51 pass; generator `--check` up to date.
- Size: SKILL.md 2,771 → 3,007 chars (~+59 estimated tokens chars/4)
  for a copy-paste-correct recipe replacing prose reconstruction.
- Exact-head CI remains the merge authority. Visual: NOT REVIEWED
  (no UI).

Luna R1 89 HOLD (P2: any-present-header fake auth under
"copy as-is"); fixed with explicit demo-token equality +
production-verification label in fixture/generator/SKILL lockstep.

## Limitations / HOLD

One recipe, not per-feature recipes; llms-full.txt stays the full
index. No runtime/API change. Publish/tag/dist-tag HOLD (GO-2/GO-3).
Perf #519 0/3, #451 unsigned, Baseline/RC soak not qualified,
adapters/observability design-only.
