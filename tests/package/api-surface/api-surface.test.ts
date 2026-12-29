import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import snapshot from "./snapshot.json";
import {
  formatInventory, readCli, readCliSource, readEntrypoints, readExports, readPackage, updateInstructions,
} from "./surface";

test("package mappings, CLI and source exports match the frozen API surface", () => {
  const pkg = readPackage();
  expect<unknown>(pkg, updateInstructions).toEqual(snapshot.package);
  expect({ cli: readCli(), entrypoints: readEntrypoints(pkg) }, updateInstructions).toEqual({
    cli: snapshot.cli,
    entrypoints: snapshot.entrypoints,
  });
});

test("the freeze dossier inventories the same package, CLI and source exports", () => {
  const dossier = readFileSync(new URL("../../../docs/api-freeze.md", import.meta.url), "utf8")
    .replaceAll("\r\n", "\n");
  const inventory = /<!-- api-freeze:inventory:start -->\n([\s\S]*?)\n<!-- api-freeze:inventory:end -->/.exec(dossier)?.[1];
  expect(inventory?.split("\n"), updateInstructions).toEqual(formatInventory().split("\n"));
});

test("Bun package imports expose exactly the frozen value exports", async () => {
  const values = Object.fromEntries(await Promise.all(
    Object.keys(snapshot.entrypoints).map(async (subpath) => {
      const specifier = subpath === "." ? "lugas" : `lugas${subpath.slice(1)}`;
      try {
        return [subpath, Object.keys(await import(specifier)).sort()] as const;
      } catch (error) {
        throw new Error(`Cannot import ${specifier}. ${updateInstructions}`, { cause: error });
      }
    }),
  ));
  expect(values, updateInstructions).toEqual(
    Object.fromEntries(Object.entries(snapshot.entrypoints).map(([subpath, entry]) => [subpath, entry.values])),
  );
});

test("source inventory uses public aliases and ignores non-exported type names", () => {
  const source = `
    // export type Ghost = never;
    const note = "export interface Ghost {}";
    type Hidden = number;
    export /* explicit */ type { Hidden as Public };
    export { type Remote as Alias, runtime as value } from "./other";
    export interface Options {}
  `;
  expect(readExports(source, "fixture.ts")).toEqual({
    values: ["value"],
    types: ["Alias", "Options", "Public"],
  });
  expect(() => readExports('export type * from "./other";', "fixture.ts"))
    .toThrow("wildcard re-exports can hide type-only names");
  expect(() => readExports("interface A {} export { A };", "fixture.ts"))
    .toThrow("mark type-only named exports explicitly");
});

test("regex literals cannot hide later type exports or wildcard rejection", () => {
  const source = "const p = /^\\s*\\{/; export type Pattern = typeof p;";
  expect(readExports(source, "fixture.ts").types).toEqual(["Pattern"]);
  expect(readExports("function* g() { yield /\\{/; } export type Gen = ReturnType<typeof g>;", "fixture.ts").types)
    .toEqual(["Gen"]);
  expect(readExports("const c = { in: 120 }; const r = { v: c.in / 60 }; // normalize\n export type Rates = typeof r;", "fixture.ts").types)
    .toEqual(["Rates"]);
  expect(readExports("const rate = (n?: number) => ({ perSecond: n! / 60 }); // normalize\n export type R2 = ReturnType<typeof rate>;", "fixture.ts").types)
    .toEqual(["R2"]);
  expect(readExports("const rate2 = (c: { in?: number }) => ({ v: c.in! / 60 }); // normalize\n export type R3 = ReturnType<typeof rate2>;", "fixture.ts").types)
    .toEqual(["R3"]);
  expect(readExports("const m = (s: string) => /\\{/.test(s); export type Added = string;", "fixture.ts").types)
    .toEqual(["Added"]);
  expect(() => readExports("const p = /\\{/; export type * from \"./other\";", "fixture.ts"))
    .toThrow("wildcard re-exports can hide type-only names");
  // Unary/binary operators before a regex: the slash must not divide.
  expect(readExports("const f = (s: string) => +/^\\s*\\{/.test(s); export type BraceFlag = ReturnType<typeof f>;", "fixture.ts").types)
    .toEqual(["BraceFlag"]);
  expect(readExports("const f = (s: string) => -/\\}/.test(s) + ~/\\{/.test(s); export type U = number;", "fixture.ts").types)
    .toEqual(["U"]);
  expect(readExports("const ok = (s: string) => s.length > /\\{/.source.length; export type C = boolean;", "fixture.ts").types)
    .toEqual(["C"]);
  // Division after postfix/increment/literal still divides.
  expect(readExports("let n = 8; const q = n++ / 2; // half\n export type Q = typeof q;", "fixture.ts").types)
    .toEqual(["Q"]);
  expect(readExports("const t = `a${ { b: 1 } }c`; export type T = typeof t;", "fixture.ts").types)
    .toEqual(["T"]);
  expect(readExports("const open = /=[{]/; export type Hidden = string; const close = /=[}]/;", "fixture.ts").types)
    .toEqual(["Hidden"]);
  expect(() => readExports("const open = /=[{]/; export type * from \"./other\"; const close = /=[}]/;", "fixture.ts"))
    .toThrow("wildcard re-exports can hide type-only names");
  expect(readExports("let n = 8; n /= 2; // half\n export type N = typeof n;", "fixture.ts").types)
    .toEqual(["N"]);
  expect(readExports("const input = \"\"; if (input) /=[{]/.test(input); export type Hidden = string; if (input) /=[}]/.test(input);", "fixture.ts").types)
    .toEqual(["Hidden"]);
  expect(() => readExports("const input = \"\"; if (input) {} /=[{]/.test(input); export type Hidden2 = string;", "fixture.ts"))
    .toThrow("ambiguous slash");
  expect(readExports("const o = { v: 8 }; const q = o.v / 2; // half\n export type Q2 = typeof q;", "fixture.ts").types)
    .toEqual(["Q2"]);
  expect(() => readExports("const input = \"\"; if (input) {} else {} /=[{]/.test(input); export type Hidden3 = string;", "fixture.ts"))
    .toThrow("ambiguous slash");
  expect(() => readExports("const input = \"\"; if (input) {} else {} /=[{]/.test(input); export type * from \"./other\"; if (input) {} else {} /=[}]/.test(input);", "fixture.ts"))
    .toThrow("ambiguous slash");
  expect(() => readExports("interface A<T = Array<string>> {}\n/=[{]/.test(\"\");\nexport type Hidden = string;", "fixture.ts"))
    .toThrow("ambiguous slash");
  expect(() => readExports("type A = string\n/=[{]/.test(\"\");\nexport type Hidden = string;", "fixture.ts"))
    .toThrow("ambiguous slash");
  expect(() => readExports("type A = string[]\n/=[{]/.test(\"\");\nexport type Hidden = string;", "fixture.ts"))
    .toThrow("ambiguous slash");
  expect(() => readExports("type A = string\n/* open */ /=[{]/.test(\"\");\nexport type Hidden = string;", "fixture.ts"))
    .toThrow("ambiguous slash");
  expect(() => readExports("type A = string\r/=[{]/.test(\"\");\rexport type Hidden = string;", "fixture.ts"))
    .toThrow("ambiguous slash");
  expect(readExports("// note\u2028export type Hidden = string;", "fixture.ts").types).toEqual(["Hidden"]);
  expect(readExports("// note\u2029export type Hidden = string;", "fixture.ts").types).toEqual(["Hidden"]);
  // Fail closed: unbalanced lexical state throws instead of hiding exports.
  expect(() => readExports("const p = /\\{/; export type Hidden = string;", "fixture.ts")).not.toThrow();
  expect(() => readExports("function f() { export type Hidden = string;", "fixture.ts"))
    .toThrow();
  expect(() => readExports("const s = \"unterminated; export type Hidden = string;", "fixture.ts"))
    .toThrow();
});

test("CLI inventory sees switch-case and membership-list spellings", () => {
  const cli = `function parseArgs(args) {
    for (const arg of args) {
      if (arg === "serve") continue;
      switch (arg) { case "--json": continue; }
      switch (args[1]) { case "phantom": continue; }
      switch (arg) { case "inspect": switch (args[1]?.toLowerCase()) { case "routes": continue; } }
      if (previous.arg === "--timeout") continue;
      if ("--json2" === arg) continue;
      if (allowedValues["--phantom"].includes(arg)) continue;
      if (allowedValues?.["--phantom2"].includes(arg)) continue;
      if (arg !== "--neg") continue;
      return strict ? ["--ndjson"].includes(arg) : ["--yaml2"].includes(arg);
      if (["--yaml"].includes(arg)) continue;
    }
  }`;
  expect(readCliSource(cli)).toEqual({ commands: ["inspect", "serve"], flags: ["--json", "--json2", "--ndjson", "--neg", "--yaml", "--yaml2"] });
});
