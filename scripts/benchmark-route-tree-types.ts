#!/usr/bin/env bun
/**
 * Cold TypeScript comparison on the official M3-005 fixtures. For each route,
 * instantiate the same verb's return type using either the explicit path
 * or the tree leaf. No server, network, or generated files kept in the repo.
 *
 * Usage: bun run scripts/benchmark-route-tree-types.ts [--smoke]
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { arch, cpus, platform } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dir, "..");
const tsc = join(root, "node_modules", ".bin", "tsc");
const modes = ["explicit", "tree"] as const;
type Mode = (typeof modes)[number];

function compiler(args: string[]): string {
  const result = spawnSync(tsc, args, { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`tsc ${args.join(" ")} exited with ${result.status ?? result.signal}\n${result.stdout}${result.stderr}`);
  }
  return result.stdout;
}

function fixture(size: number) {
  const name = `app-${size}`;
  const source = readFileSync(join(root, "tests/type-performance/fixtures", `${name}.ts`), "utf8");
  // Match the deterministic generator's two route forms: native Response
  // (GET) and a method map with a single verb. Fail closed on format drift.
  const routes = [...source.matchAll(/^    "(\/res\d+(?:\/:id\d+)?)": (?:new Response\(|\{\r?\n      (GET|POST|PUT|PATCH|DELETE): route\()/gm)]
    .map(([, path, verb]) => ({ path: path!, verb: (verb ?? "GET").toLowerCase() }));
  if (routes.length !== size || new Set(routes.map(({ path }) => path)).size !== size) {
    throw new Error(`${name}: expected ${size} distinct generated routes, found ${routes.length}`);
  }
  return { name, routes };
}

function entry({ name, routes }: ReturnType<typeof fixture>, mode: Mode): string {
  const lines = [
    `import app from "../../tests/type-performance/fixtures/${name}";`,
    `import { createClient${mode === "tree" ? ", routeTree" : ""} } from "../../src/client/index";`,
    'import type { AppContract } from "../../src/core/contract";',
    'const client = createClient<AppContract<typeof app>>({ baseUrl: "https://bench.test" });',
  ];
  if (mode === "tree") {
    lines.push("const tree = routeTree(client, {");
    for (const { path, verb } of routes) lines.push(`  ${JSON.stringify(path)}: [${JSON.stringify(verb)}],`);
    lines.push("} as const);");
  }
  for (const [i, { path, verb }] of routes.entries()) {
    if (mode === "explicit") {
      lines.push(`export type Result${i} = ReturnType<typeof client.${verb}<${JSON.stringify(path)}>>;`);
    } else {
      const [, segment, param] = path.split("/");
      // Bind only params; do not synthesize schema values just to force a
      // result. ReturnType on the selected leaf does that in both modes.
      const leaf = param ? `bound${i}` : `tree.${segment}`;
      if (param) lines.push(`const ${leaf} = tree.${segment}({ ${param.slice(1)}: "1" });`);
      lines.push(`export type Result${i} = ReturnType<typeof ${leaf}.${verb}>;`);
    }
  }
  return lines.join("\n");
}

function metric(text: string, pattern: RegExp): string {
  const value = text.match(pattern)?.[1];
  if (value === undefined) throw new Error(`tsc did not report ${pattern}:\n${text}`);
  return value;
}

const args = Bun.argv.slice(2);
if (args.some((arg) => arg !== "--smoke")) throw new Error("usage: benchmark-route-tree-types.ts [--smoke]");
const sizes = args.includes("--smoke") ? [25] : [100, 500, 1000];
const staging = join(root, ".worktrees"); // ignored and on the workspace disk
mkdirSync(staging, { recursive: true });
const dir = mkdtempSync(join(staging, "route-tree-types-"));
try {
  const version = compiler(["--version"]).trim();
  console.log(`Bun ${Bun.version}; TypeScript ${version}; ${platform()}/${arch()}, ${cpus().length} vCPUs (${cpus()[0]?.model ?? "unknown"})`);
  const config = join(dir, "tsconfig.json");
  writeFileSync(config, JSON.stringify({ extends: "../../tsconfig.json", files: ["entry.ts"], include: [] }));
  console.log("| Routes | Mode | Instantiations | Check time (s) | Total time (s) |");
  console.log("|---:|---|---:|---:|---:|");
  for (const size of sizes) {
    const input = fixture(size);
    for (const mode of modes) {
      writeFileSync(join(dir, "entry.ts"), entry(input, mode));
      const diagnostics = compiler(["-p", config, "--extendedDiagnostics", "--pretty", "false"]);
      const instantiations = metric(diagnostics, /^Instantiations:\s+(\d+)/m);
      const check = metric(diagnostics, /^Check time:\s+([\d.]+)s/m);
      const total = metric(diagnostics, /^Total time:\s+([\d.]+)s/m);
      console.log(`| ${size} | ${mode} | ${instantiations} | ${check} | ${total} |`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
