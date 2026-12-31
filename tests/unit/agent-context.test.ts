import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { tasks } from "../../benchmarks/agent-context/tasks.v1";

const repo = resolve(import.meta.dir, "../..");
const benchmark = join(repo, "benchmarks/agent-context");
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
  return Bun.spawnSync([process.execPath, join(benchmark, "measure.ts")], { cwd: root });
}

function checkSubmission(task: typeof tasks[number]["id"], source: string) {
  mkdirSync(join(root, "node_modules"));
  symlinkSync(repo, join(root, "node_modules/lugas"), "dir");
  for (const file of ["checks.ts", "tasks.v1.ts"]) {
    copyFileSync(join(benchmark, file), join(root, file));
  }
  writeFileSync(join(root, "submission.ts"), source);
  return Bun.spawnSync([process.execPath, "test", "./checks.ts"], {
    cwd: root,
    env: { ...process.env, BENCH_TASK: task },
  });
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
    ["browser-typed-client", 397],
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

test("malformed UTF-8 fails without partial JSON", () => {
  writeFileSync(join(root, "docs/client.md"), Uint8Array.of(0xc3, 0x28));
  const result = measure();
  expect(result.exitCode).not.toBe(0);
  expect(result.stdout.toString()).toBe("");
  expect(result.stderr.toString()).toContain("Invalid UTF-8 in docs/client.md");
});

function checkBrowserProbe(beforeRequest = "") {
  return checkSubmission("browser-typed-client", `
    import { createClient } from "lugas/client";
    if (typeof Bun !== "undefined") throw new Error("unexpected Bun global");
    export default async function probe(id, transport) {
      ${beforeRequest}
      const client = createClient({ baseUrl: "https://api.example.test", fetch: transport });
      const result = await client.get("/users/:id", { params: { id } });
      return result.status === 404 ? null : result.data.id;
    }
  `);
}

test("browser checks run the bundled client without loading the source under Bun", () => {
  const result = checkBrowserProbe();
  expect(result.exitCode, result.stderr.toString()).toBe(0);
});

test("browser checks allow Web Crypto request IDs", () => {
  const result = checkBrowserProbe('new Headers({ "x-request-id": crypto.randomUUID() });');
  expect(result.exitCode, result.stderr.toString()).toBe(0);
});

test("browser checks reject a Bun.version dependency during the request", () => {
  const result = checkBrowserProbe("void Bun.version;");
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("Bun is not defined");
});

test.each(["Basic demo", "Bearer other"])("guard checks reject recording a denied %s request", (credential) => {
  const result = checkSubmission("guarded-mutation", `
    import { defineApp, route } from "lugas";
    export default (record) => defineApp({ routes: { "/publish": {
      POST: route({ handler: ({ request }) => {
        const auth = request.headers.get("authorization");
        if (auth === "Bearer demo") record("editor");
        if (auth === "${credential}") record("denied-write");
        return new Response(null, { status: auth === "Bearer demo" ? 204 : 401 });
      } }),
    } } });
  `);
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).toContain("denied-write");
});

test("each v1 task requires typecheck and both submission checks", () => {
  for (const { id, acceptance, rubric } of tasks) {
    expect(acceptance.typecheck).toBe("bun run typecheck:root");
    expect(acceptance.tests).toBe(`BENCH_TASK=${id} bun test ./benchmarks/agent-context/checks.ts`);
    expect(rubric).toEqual({ typecheck: 1, positive: 1, negative: 1, required: 3 });
  }
});
