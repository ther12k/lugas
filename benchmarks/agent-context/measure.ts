import { readFileSync } from "node:fs";
import { tasks, version } from "./tasks.v1";

const packs = [
  { id: "llms", files: ["llms.txt"] },
  { id: "llms-skill", files: ["llms.txt", "skills/lugas/SKILL.md"] },
  { id: "docs", files: ["docs/ai-agents.md", "docs/getting-started.md", "docs/client.md"] },
];

function cost(chars: number) {
  return { chars, estimatedTokens: chars / 4 };
}

const measured = packs.map(({ id, files }) => {
  const chars = files.reduce((sum, path) => sum + [...readFileSync(path, "utf8")].length, 0);
  return { id, files, ...cost(chars) };
});

const report = {
  version,
  characterUnit: "Unicode code points",
  tokenEstimate: "chars / 4",
  packs: measured,
  tasks: tasks.map(({ id, prompt }) => {
    const promptCost = cost([...prompt].length);
    return {
      id,
      prompt: promptCost,
      totals: measured.map((pack) => ({ pack: pack.id, ...cost(pack.chars + promptCost.chars) })),
    };
  }),
};

console.log(JSON.stringify(report, null, 2));
