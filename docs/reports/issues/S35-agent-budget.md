---
type: Report
title: S35 agent-surface token budget gate
status: current
tags:
- report
- agents
- dx
---

# S35 — AI fewer-token: budget gate for agent surfaces

Baseline: `main` at `c81b1766` (S34). S30–S34 made the AI surfaces
shipped, lean, and compile-tested, but only `llms.txt` (<4,500) and
`SKILL.md` (<3,600, S34) had size caps. `llms-full.txt` and the
combined default load could grow silently, taxing every agent task.

## Measured surfaces (chars; token estimate = chars/4)

| Surface | Chars | Est. tokens | Cap |
|---|---:|---:|---:|
| `llms.txt` | 4,017 | ~1,004 | 4,500 |
| `skills/lugas/SKILL.md` | 3,007 | ~752 | 3,600 |
| Default load (llms + SKILL) | 7,024 | ~1,756 | 7,500 |
| `llms-full.txt` (opt-in) | 9,547 | ~2,387 | 10,500 |

## Change

- `tests/docs/llms.test.ts`: S35 budget describe — `llms-full.txt`
  cap and combined default-load cap. Exceeding a cap now fails CI;
  raising one is a deliberate reviewed trade in the same PR.

## Verification (local, Bun 1.4.4)

- `bun test tests/docs/llms.test.ts` 32 pass.
- Exact-head CI is the merge authority. Visual: NOT REVIEWED (no UI).

## Limitations / HOLD

Chars/4 is an estimate, not a tokenizer count; caps are guardrails,
not a benchmark of agent task success. No runtime/API change.
Publish/tag/dist-tag HOLD (GO-2/GO-3). Perf #519 0/3, #451 unsigned,
Baseline/RC soak not qualified, adapters/observability design-only.
