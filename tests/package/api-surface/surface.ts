import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const transpiler = new Bun.Transpiler({ loader: "ts" });

export const updateInstructions =
  "Update tests/package/api-surface/snapshot.json and docs/api-freeze.md in the same PR " +
  "with the rationale for the surface change. Never auto-update in CI.";

function readSource(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

export function readPackage() {
  const pkg = JSON.parse(readSource("package.json")) as {
    exports?: Record<string, Record<string, string>>;
    bin?: Record<string, string>;
  };
  // Arrays retain manifest order in deep equality, including condition precedence.
  return {
    exports: Object.entries(pkg.exports ?? {}).map(([subpath, conditions]) => ({
      subpath,
      conditions: Object.entries(conditions ?? {}),
    })),
    bin: pkg.bin ?? {},
  };
}

const identifier = /^[$_\p{ID_Start}][$\p{ID_Continue}\u200c\u200d]*$/u;

export function readExports(source: string, path: string) {
  const values = transpiler.scan(source).exports.sort();
  // Bun scans the runtime exports. Tokenize the explicit TS forms that it erases,
  // treating comments and quoted text as units instead of searching for substrings.
  const tokens = source.match(
    /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[$_\p{ID_Start}][$\p{ID_Continue}\u200c\u200d]*|[^\s]/gsu,
  )?.filter((token) => !token.startsWith("//") && !token.startsWith("/*")) ?? [];
  const types = new Set<string>();
  const unsupported = (detail: string): never => {
    throw new Error(`${path}: ${detail}. Extend the guard or use explicit named exports. ${updateInstructions}`);
  };
  let braces = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "{") braces++;
    if (token === "}") braces--;
    if (token !== "export" || braces !== 0 || tokens[i - 1] === ".") continue;

    const kind = tokens[i + 1];
    const typeClause = kind === "type";
    const clause = i + (typeClause ? 2 : 1);
    if (tokens[clause] === "*" && (typeClause || tokens[clause + 1] !== "as")) {
      unsupported("wildcard re-exports can hide type-only names");
    }
    if (kind === "declare" || kind === "import" || kind === "=") {
      unsupported(`untracked export syntax: export ${kind}`);
    }
    if (tokens[clause] === "{") {
      let j = clause + 1;
      while (j < tokens.length && tokens[j] !== "}") {
        const start = j;
        while (j < tokens.length && tokens[j] !== "," && tokens[j] !== "}") j++;
        const inlineType = tokens[start] === "type" && j - start > 1 && tokens[start + 1] !== "as";
        const name = tokens[j - 1];
        if (typeClause || inlineType) {
          if (name === undefined || !identifier.test(name)) {
            unsupported("untracked type-only export name");
          } else {
            types.add(name);
          }
        } else if (name === undefined || !values.includes(name)) {
          unsupported("mark type-only named exports explicitly");
        }
        if (tokens[j] === ",") j++;
      }
      i = j;
    } else if (kind === "default" && tokens[i + 2] === "interface") {
      types.add("default");
    } else if (typeClause || kind === "interface") {
      const name = tokens[i + 2];
      if (name === undefined || !identifier.test(name)) {
        unsupported("untracked type declaration");
      } else {
        types.add(name);
      }
    }
  }
  return { values, types: [...types].sort() };
}

export function readEntrypoints(pkg: ReturnType<typeof readPackage>) {
  const entrypoints: Record<string, ReturnType<typeof readExports>> = {};
  for (const { subpath, conditions } of pkg.exports) {
    const source = conditions.find(([condition]) => condition === "bun")?.[1];
    if (source !== undefined) entrypoints[subpath] = readExports(readSource(source), source);
  }
  return entrypoints;
}

export function readCli() {
  // Inspect parser branches, not the help copy (which omits -h and --help).
  const source = transpiler.transformSync(readSource("src/cli/main.ts"));
  const parser = /^function parseArgs\([^\n]*\) \{\n([\s\S]*?)^\}/m.exec(source)?.[1];
  if (parser === undefined) throw new Error(`Cannot locate CLI parseArgs. ${updateInstructions}`);
  const commands = new Set<string>();
  const flags = new Set<string>();
  for (const [, exact, prefix] of parser.matchAll(/\barg === "([^"]+)"|\barg\.startsWith\("([^"]+)="\)/g)) {
    const name = exact ?? prefix;
    if (name === undefined) continue;
    (name.startsWith("-") ? flags : commands).add(name);
  }
  return { commands: [...commands].sort(), flags: [...flags].sort() };
}

export function formatInventory(pkg = readPackage()): string {
  const code = (value: string) => `\`${value}\``;
  const names = (values: string[]) => values.map(code).join(", ");
  const cli = readCli();
  const lines = [
    "## Package Exports", "",
    "| Subpath | Condition | Target |", "| --- | --- | --- |",
    ...pkg.exports.flatMap(({ subpath, conditions }) =>
      conditions.map(([key, target]) => `| ${code(subpath)} | ${code(key)} | ${code(target)} |`)),
    "", "## CLI", "",
    "| Item | Surface |", "| --- | --- |",
    ...Object.entries(pkg.bin).sort().map(([bin, path]) => `| Bin: ${code(bin)} | ${code(path)} |`),
    `| Commands | ${names(cli.commands)} |`,
    `| Flags and aliases | ${names(cli.flags)} |`,
    "", "## Source Entrypoints",
  ];
  for (const [subpath, { values, types }] of Object.entries(readEntrypoints(pkg))) {
    lines.push("", `### ${code(subpath)}`, "", "| Kind | Exported names |", "| --- | --- |");
    for (const [label, list] of [["Value", values], ["Type-only", types]] as const) {
      for (let i = 0; i < list.length; i += 6) {
        lines.push(`| ${label} | ${names(list.slice(i, i + 6))} |`);
      }
    }
  }
  return lines.join("\n");
}
