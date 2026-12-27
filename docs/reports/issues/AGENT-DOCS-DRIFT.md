# Agent-docs drift

`generate-agent-docs.ts --check` wrote `llms-full.txt`/`skills/lugas/SKILL.md`
before comparing, so it always exited 0 and mutated the tree — the freshness
gate was vacuous. Fixed to read-compare only (mirror `generate-llms.ts`),
missing files exit 1. Regression: `tests/docs/llms.test.ts` stale temp copy
exits 1 byte-identical; fresh copy exits 0.

Surface drift closed in the same slice: brotli opt-in, `routeTree()`,
`bunFetchSession()`, `csrfGuard`/`websocketOriginGuard` added to
`llms.txt`/`llms-full.txt`/README/CHANGELOG as Unreleased surface.
