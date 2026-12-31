import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { tasks } from "../../benchmarks/agent-context/tasks.v1";

const script = resolve(import.meta.dir, "../../benchmarks/agent-context/measure.ts");
const files = {
  "llms.txt": "A🌍\r\n",
  "skills/lugas/SKILL.md": "skill",
  "docs/ai-agents.md": "AI",
  "docs/getting-started.md": "start\n",
  "docs/client.md": "client",
};
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "lugas-agent-context-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function measure() {
  return Bun.spawnSync([process.execPath, script], { cwd: root });
}

test("v1 emits byte-stable JSON with exact pack and prompt costs", () => {
  const result = measure();
  expect(result.exitCode).toBe(0);
  expect(result.stderr.toString()).toBe("");
  expect(measure().stdout.toString()).toBe(result.stdout.toString());
  const prompts = [
    ["crud-resource", 395],
    ["validation-errors", 323],
    ["guarded-mutation", 351],
    ["service-injection", 318],
    ["browser-typed-client", 418],
    ["streaming-cleanup", 326],
  ] as const;
  expect(JSON.parse(result.stdout.toString())).toEqual({
    version: 1,
    characterUnit: "Unicode code points",
    tokenEstimate: "chars / 4",
    packs: [
      { id: "llms", files: ["llms.txt"], chars: 4, estimatedTokens: 1 },
      { id: "llms-skill", files: ["llms.txt", "skills/lugas/SKILL.md"], chars: 9, estimatedTokens: 2.25 },
      { id: "docs", files: ["docs/ai-agents.md", "docs/getting-started.md", "docs/client.md"], chars: 14, estimatedTokens: 3.5 },
    ],
    tasks: prompts.map(([id, chars]) => ({
      id,
      prompt: { chars, estimatedTokens: chars / 4 },
      totals: [
        { pack: "llms", chars: chars + 4, estimatedTokens: chars / 4 + 1 },
        { pack: "llms-skill", chars: chars + 9, estimatedTokens: chars / 4 + 2.25 },
        { pack: "docs", chars: chars + 14, estimatedTokens: chars / 4 + 3.5 },
      ],
    })),
  });
});

test.each(Object.keys(files))("missing %s fails without partial JSON", (path) => {
  rmSync(join(root, path));
  const result = measure();
  expect(result.exitCode).not.toBe(0);
  expect(result.stdout.toString()).toBe("");
  expect(result.stderr.toString()).toContain(path);
});

test("each v1 task requires typecheck and both submission checks", () => {
  for (const { id, acceptance, rubric } of tasks) {
    expect(acceptance.typecheck).toBe("bun run typecheck:root");
    expect(acceptance.tests).toBe(`BENCH_TASK=${id} bun test ./benchmarks/agent-context/checks.ts`);
    expect(rubric).toEqual({ typecheck: 1, positive: 1, negative: 1, required: 3 });
  }
});
