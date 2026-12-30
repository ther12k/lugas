/**
 * llms.txt golden test (M4-014).
 *
 * Verifies the generated file is deterministic and contains required
 * sections. Read-only: ordinary tests never regenerate.
 */
import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const LLMS_PATH = resolve(import.meta.dir, "../../llms.txt");

describe("llms.txt", () => {
  const content = readFileSync(LLMS_PATH, "utf8");

  test("starts with # Lugas header", () => {
    expect(content.startsWith("# Lugas")).toBe(true);
  });

  test("states no custom router constraint", () => {
    expect(content).toContain("No custom router");
  });

  test("states no Eden dependency", () => {
    expect(content).toContain("No Eden");
  });

  test("states runtime/contract separation", () => {
    expect(content).toContain("separate");
  });

  test("contains server API snippet with defineApp", () => {
    expect(content).toContain('import { defineApp, json, route }');
    expect(content).toContain("route({");
    expect(content).toContain("handler:");
  });

  test("contains client API snippet with createClient", () => {
    expect(content).toContain('import { createClient, routeTree }');
    expect(content).toContain('"lugas/client"');
  });

  test("canonical snippets are self-contained (imports defined)", () => {
    expect(content).toContain('import { z } from "zod"');
    expect(content).toContain('import { guard, json } from "lugas"');
    expect(content).toContain("export default app;");
    expect(content).toContain("routeTree(client,");
    expect(content).toContain("AppContract }");
    expect(content).toContain('import type app from "./app"');
  });

  test("package ships the AI surfaces agents read", () => {
    const pkg = JSON.parse(readFileSync(resolve(import.meta.dir, "../../package.json"), "utf8"));
    for (const f of ["llms.txt", "llms-full.txt", "skills", "docs/*.md", "AGENTS.md", "examples/README.md"]) {
      expect(pkg.files).toContain(f);
    }
  });

  test("contains guard pattern", () => {
    expect(content).toContain("guard({");
    expect(content).toContain('"auth"');
  });

  test("references diagnostic codes", () => {
    expect(content).toContain("LUGAS_CLIENT_");
    expect(content).toContain("docs/diagnostics.md");
  });

  test("does not embed benchmark claims or performance numbers", () => {
    expect(content).not.toContain("req/s");
    expect(content).not.toContain("benchmark result");
    expect(content).not.toContain("% faster");
  });

  test("is under 5KB for bounded context consumption", () => {
    expect(content.length).toBeLessThan(4_500);
  });

  test("lists agent surface tokens (unreleased labelled)", () => {
    for (const token of ["brotli", "routeTree", "bunFetchSession", "csrfGuard"]) {
      expect(content).toContain(token);
    }
    const full = readFileSync(resolve(import.meta.dir, "../../llms-full.txt"), "utf8");
    for (const token of ["brotli", "routeTree", "bunFetchSession", "csrfGuard"]) {
      expect(full).toContain(token);
    }
  });
});

/**
 * S31: every ```ts fence in llms.txt must match, verbatim and in order, a
 * fixture under tests/docs/fixtures/llms/ that the root typecheck compiles
 * against the real public API (same drift guard as README snippets).
 * Editing a canonical snippet without its fixture (and vice versa) fails
 * here; a snippet that does not compile fails typecheck. This is what
 * makes the agent-facing examples trustworthy without repair turns.
 */
describe("llms.txt snippet fixtures", () => {
  const FIXTURES = ["llms/app.ts", "llms/client.ts", "llms/guard.ts"] as const;
  const fences: string[] = [];
  let inFence = false;
  let lang = "";
  let buffer: string[] = [];
  for (const line of readFileSync(LLMS_PATH, "utf8").split("\n")) {
    if (!inFence && line.trimStart().startsWith("```")) {
      inFence = true;
      lang = line.trim().slice(3).trim();
      buffer = [];
      continue;
    }
    if (inFence && line.trim() === "```") {
      inFence = false;
      if (lang === "ts") fences.push(buffer.join("\n"));
      continue;
    }
    if (inFence) buffer.push(line);
  }

  test("llms.txt has exactly the expected number of ts fences", () => {
    expect(inFence).toBe(false); // no unclosed fence at EOF
    expect(fences.length).toBe(FIXTURES.length);
  });

  for (const [index, fixture] of FIXTURES.entries()) {
    test(`fence #${index + 1} matches ${fixture} verbatim`, () => {
      const source = readFileSync(resolve(import.meta.dir, "fixtures", fixture), "utf8").replace(/\n$/, "");
      expect(fences[index]).toBe(source);
    });
  }
});

/**
 * S32: same compile-tested contract for llms-full.txt — every ```ts
 * fence matches, verbatim and in order, a fixture under
 * tests/docs/fixtures/llms-full/ that root typecheck compiles.
 */
describe("llms-full.txt snippet fixtures", () => {
  const FIXTURES = [
    "llms-full/app.ts",
    "llms-full/validation.ts",
    "llms-full/guards.ts",
    "llms-full/responses.ts",
    "llms-full/client.ts",
    "llms-full/testing.ts",
    "llms-full/manifest.ts",
  ] as const;
  const fences: string[] = [];
  let inFence = false;
  let lang = "";
  let buffer: string[] = [];
  const full = readFileSync(resolve(import.meta.dir, "../../llms-full.txt"), "utf8");
  for (const line of full.split("\n")) {
    if (!inFence && line.trimStart().startsWith("```")) {
      inFence = true;
      lang = line.trim().slice(3).trim();
      buffer = [];
      continue;
    }
    if (inFence && line.trim() === "```") {
      inFence = false;
      if (lang === "ts") fences.push(buffer.join("\n"));
      continue;
    }
    if (inFence) buffer.push(line);
  }

  test("llms-full.txt has exactly the expected number of ts fences, none unclosed", () => {
    expect(inFence).toBe(false);
    expect(fences.length).toBe(FIXTURES.length);
  });

  for (const [index, fixture] of FIXTURES.entries()) {
    test(`fence #${index + 1} matches ${fixture} verbatim`, () => {
      const source = readFileSync(resolve(import.meta.dir, "fixtures", fixture), "utf8").replace(/\n$/, "");
      expect(fences[index]).toBe(source);
    });
  }
});

describe("generate-agent-docs --check", () => {
  const root = resolve(import.meta.dir, "../..");
  function fixture() {
    const dir = mkdtempSync(resolve(tmpdir(), "lugas-agentdocs-"));
    for (const f of ["package.json", "llms-full.txt"]) cpSync(resolve(root, f), resolve(dir, f));
    cpSync(resolve(root, "scripts"), resolve(dir, "scripts"), { recursive: true });
    cpSync(resolve(root, "skills"), resolve(dir, "skills"), { recursive: true });
    return dir;
  }
  const run = (dir: string) =>
    Bun.spawnSync(["bun", "run", "scripts/generate-agent-docs.ts", "--check"], { cwd: dir });

  test("fresh copy exits 0", () => {
    expect(run(fixture()).exitCode).toBe(0);
  });

  test("stale copy exits 1 and is byte-identical after (no write)", () => {
    const dir = fixture();
    const stale = resolve(dir, "llms-full.txt");
    writeFileSync(stale, "stale\n");
    expect(run(dir).exitCode).toBe(1);
    expect(readFileSync(stale, "utf8")).toBe("stale\n");
  });
});

/**
 * S34: same compile-tested contract for skills/lugas/SKILL.md — its
 * single ```ts recipe fence matches, verbatim, the fixture under
 * tests/docs/fixtures/skill/ that root typecheck compiles. The skill
 * an agent loads must not teach code that does not compile.
 */
describe("SKILL.md recipe fixture", () => {
  const skill = readFileSync(resolve(import.meta.dir, "../../skills/lugas/SKILL.md"), "utf8");
  const fences: string[] = [];
  let inFence = false;
  let lang = "";
  let buffer: string[] = [];
  for (const line of skill.split("\n")) {
    if (!inFence && line.trimStart().startsWith("```")) {
      inFence = true;
      lang = line.trim().slice(3).trim();
      buffer = [];
      continue;
    }
    if (inFence && line.trim() === "```") {
      inFence = false;
      if (lang === "ts") fences.push(buffer.join("\n"));
      continue;
    }
    if (inFence) buffer.push(line);
  }

  test("SKILL.md has exactly one ts fence, none unclosed", () => {
    expect(inFence).toBe(false);
    expect(fences.length).toBe(1);
  });

  test("recipe fence matches skill/recipe.ts verbatim", () => {
    const source = readFileSync(resolve(import.meta.dir, "fixtures", "skill/recipe.ts"), "utf8").replace(/\n$/, "");
    expect(fences[0]).toBe(source);
  });

  test("SKILL.md stays lean for bounded context consumption", () => {
    expect(skill.length).toBeLessThan(3_600);
  });
});

/**
 * S35: agent-surface token budget. The AI-easier/fewer-token target is
 * only real if the surfaces an agent loads stay bounded; growth past
 * these caps must be a deliberate, reviewed trade, not drift.
 * Sizes are chars (token estimate = chars/4, labelled as estimate).
 */
describe("agent surface budget", () => {
  const size = (rel: string) => readFileSync(resolve(import.meta.dir, rel), "utf8").length;

  test("llms-full.txt stays under its cap", () => {
    expect(size("../../llms-full.txt")).toBeLessThan(10_500);
  });

  test("default agent load (llms.txt + SKILL.md) stays under its cap", () => {
    const total = size("../../llms.txt") + size("../../skills/lugas/SKILL.md");
    expect(total).toBeLessThan(7_500);
  });
});
