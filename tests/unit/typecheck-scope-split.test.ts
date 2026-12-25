/**
 * Typecheck scope split pins (#494): the type-performance fixtures
 * (app-25..1000, ~96% of instantiations) must stay out of the root
 * tsconfig — the scope the typecheck budget measures — while remaining
 * fully checked via tsconfig.type-performance.json in `bun run verify`
 * and `bun run typecheck`. Dropping either side silently would either
 * re-couple the budget to fixture size or lose fixture coverage.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const readJson = (rel: string) => JSON.parse(read(rel)) as Record<string, unknown>;

describe("typecheck scope split (#494)", () => {
  test("root tsconfig excludes type-performance fixtures and their entries", () => {
    const root = readJson("tsconfig.json") as { exclude: string[]; include: string[] };
    expect(root.exclude).toContain("tests/type-performance");
    expect(root.exclude).toContain("benchmarks/typecheck");
    // The rest of tests/benchmarks stays in the budget-measured scope.
    expect(root.include).toContain("tests");
    expect(root.include).toContain("benchmarks");
    expect(root.include).toContain("src");
  });

  test("type-performance tsconfig extends root options and includes exactly the split scope", () => {
    const split = readJson("tsconfig.type-performance.json") as {
      extends: string;
      include: string[];
      exclude: string[];
    };
    // Extending root keeps strict/compiler options identical — the split
    // changes scope only, never checking strength.
    expect(split.extends).toBe("./tsconfig.json");
    expect(split.include).toEqual([
      "tests/type-performance",
      "benchmarks/typecheck/entries",
    ]);
    expect(split.exclude).toContain("node_modules");
  });

  test("verify and package typecheck run both scopes, fail-closed", () => {
    const verify = read("scripts/verify.ts");
    expect(verify).toContain('["typecheck", ["bun", "x", "tsc", "--noEmit"]]');
    expect(verify).toContain(
      '["typecheck:type-performance", ["bun", "x", "tsc", "--noEmit", "-p", "tsconfig.type-performance.json"]]',
    );
    const pkg = readJson("package.json") as { scripts: Record<string, string> };
    expect(pkg.scripts["typecheck"]).toBe(
      "tsc --noEmit && tsc --noEmit -p tsconfig.type-performance.json",
    );
    expect(pkg.scripts["typecheck:root"]).toBe("tsc --noEmit");
  });

  test("release budget measures preserved full-tree scope; dev root is non-qualifying", () => {
    const full = readJson("tsconfig.full.json") as {
      extends: string;
      include: string[];
      exclude: string[];
    };
    expect(full.extends).toBe("./tsconfig.json");
    expect(full.include).toEqual([
      "src", "tests", "benchmarks", "examples", "scripts", "spikes",
    ]);
    // Full-tree must NOT exclude the fixtures the baseline was bound to.
    expect(full.exclude).not.toContain("tests/type-performance");
    expect(full.exclude).not.toContain("benchmarks/typecheck");
    const checker = read("scripts/check-performance-budget.ts");
    expect(checker).toContain(
      'const typecheckProject = RELEASE_MODE ? "tsconfig.full.json" : "tsconfig.json"',
    );
    expect(checker).toContain('typecheckScope: "full-tree"');
    expect(checker).toContain("typecheckScope: null");
  });

  test("packet builder fails closed on scope-mismatched evidence", () => {
    const packet = read("scripts/release/build-beta-packet.ts");
    // Both the initial and regenerated evidence reads enforce the scope.
    expect(packet.split('typecheckScope !== "full-tree"').length - 1).toBe(2);
    expect(packet).toContain('["typecheckScope", evidence.typecheckScope]');
  });
});
