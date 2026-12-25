/**
 * ImportMeta.main augmentation pins: Bun 1.5 `build --library --dts`
 * typechecks entries without bun-types and used to drop every `.aot.ts`
 * on TS2339 from src/cli/main.ts. The augmentation must stay in the CLI
 * entry (bin only, not an exported subpath — no consumer type leak),
 * keep the exact bun-types shape (conflict-free interface merging), and
 * the packaging evidence must assert .aot.ts emission, not pin its
 * absence as a gap again.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("ImportMeta.main augmentation (.aot.ts packaging)", () => {
  test("CLI entry declares the augmentation with the bun-types shape", () => {
    const cli = read("src/cli/main.ts");
    expect(cli).toContain("declare global {");
    expect(cli).toContain("interface ImportMeta {");
    expect(cli).toContain("main: boolean;");
    expect(cli).toContain("if (import.meta.main) {");
  });

  test("augmentation does not leak through an exported subpath", () => {
    const pkg = JSON.parse(read("package.json")) as {
      exports: Record<string, unknown>;
      bin: Record<string, string>;
    };
    expect(Object.keys(pkg.exports)).not.toContain("./cli");
    expect(Object.keys(pkg.exports)).not.toContain("./cli/main");
    expect(pkg.bin["lugas"]).toBe("./dist/cli/main.js");
    // No other src entry carries the global augmentation.
    for (const entry of [
      "src/index.ts",
      "src/client/index.ts",
      "src/client/bun.ts",
      "src/drizzle/index.ts",
      "src/testing/index.ts",
    ]) {
      expect(read(entry)).not.toContain("interface ImportMeta");
    }
  });

  test("packaging evidence asserts .aot.ts emission per entry", () => {
    const evidence = read("scripts/packaging-bun15-evidence.ts");
    expect(evidence).toContain(
      '".aot.ts emitted for every entry (ImportMeta.main augmentation)"',
    );
    expect(evidence).toContain("lib.aot === ENTRIES.length");
    expect(evidence).not.toContain('"no .aot.ts emitted"');
    for (const aot of [
      "index.aot.ts",
      "client/index.aot.ts",
      "client/bun.aot.ts",
      "drizzle/index.aot.ts",
      "testing/index.aot.ts",
      "cli/main.aot.ts",
    ]) {
      expect(evidence).toContain(aot);
    }
  });
});
