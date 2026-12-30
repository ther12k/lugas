---
type: Report
title: S30 AI-token packaged surfaces
status: current
tags:
- report
- agents
- packaging
---

# S30 — AI easier + fewer tokens: ship the agent surfaces

Baseline: `main` at `6b1a8014`. Owner direction (2026-12-30): make AI
development with Lugas easier and use fewer tokens.

## Finding

The published package did not carry the AI surfaces at all:
`package.json` `files` had no `llms.txt`, `llms-full.txt`, `skills/`, or
`docs/ai-agents.md`, so an agent in a consumer project had to fetch repo
docs (or guess) instead of reading `node_modules/lugas/llms.txt`.
`llms.txt` canonical snippets were also not self-contained (`z` and
`guard` undefined, client example pre-routeTree), which costs agent
repair turns, and the docs inventory repeated a summary per page.

## Change

- `package.json` files += `llms.txt`, `llms-full.txt`, `skills`,
  `docs/*.md` guide pages so llms inventory + ai-agents links resolve locally (AGENTS.md already shipped).
- `scripts/generate-llms.ts` + regenerated `llms.txt`: self-contained
  canonical snippets (zod + guard imports, routeTree client), docs
  inventory names-only. 4,984 -> 3,902 chars (~1,246 -> ~976 estimated
  tokens at chars/4, -22% per agent read; estimate, not a tokenizer
  measurement).
- `tests/docs/llms.test.ts`: snippet self-containment, packaged AI
  surfaces assertion, size cap tightened 5,000 -> 4,500 chars.
- `docs/ai-agents.md` (+ website mirror): packaged location named.

## Verification

API-authored slice (no local checkout execution); exact-head CI is the
authority for typecheck/docs/full suite, including generate-llms
--check inside verify. Visual: NOT REVIEWED (no UI).

## Limitations / HOLD

Token figures are chars/4 estimates. No scaffold/create-lugas (owner
package decision), no API change. Publish/tag/dist-tag HOLD; the new
files only reach consumers on the next approved publish. Perf #519
0/3, #451 unsigned, Baseline/RC soak not qualified.
