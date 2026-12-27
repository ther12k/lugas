#!/usr/bin/env bun
/**
 * Cold TypeScript comparison on the official M3-005 fixtures. For each route,
 * instantiate the same verb's return type using either the explicit path
 * or the tree leaf. No server, network, or generated files kept in the repo.
 *
 * Usage: bun run scripts/benchmark-route-tree-types.ts [--smoke | --subset] [--generated]
 *
 * --generated renders the descriptor with the real client-tree generator
 * (ADR-0041) into a sibling module and imports it; selection is restricted
 * to explicit-method routes the CLI can emit (bare Response routes are
 * manifest "*" rows), so the 100% cell selects every representable route,
 * not every contract route.
 *
 * --subset measures the opt-in case ADR-0039 recommends: the contract keeps
 * all 25/100/500/1,000 routes, but the descriptor (and, for a fair
 * comparison, the explicit ReturnType probes) select only a deterministic
 * 10/25/50/100% subset, stratified so the static/:param mix matches the
 * fixture. The ratio is tree instantiations over explicit instantiations
 * for the same selected routes. One sample per cell: guidance, not a bound
 * for clustered or param-heavy real subsets.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { arch, cpus, platform } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { generateClientTreeDescriptor } from "../src/cli/client-tree";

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
  // Match the deterministic generator's two route forms: bare native
  // Response (manifest "*", contract GET, not generator-representable) and
  // a method map with a single explicit verb. Fail closed on format drift.
  const routes = [...source.matchAll(/^    "(\/res\d+(?:\/:id\d+)?)": (?:new Response\(|\{\r?\n      (GET|POST|PUT|PATCH|DELETE): route\()/gm)]
    .map(([, path, verb]) => ({ path: path!, verb: (verb ?? "GET").toLowerCase(), explicit: verb !== undefined }));
  if (routes.length !== size || new Set(routes.map(({ path }) => path)).size !== size) {
    throw new Error(`${name}: expected ${size} distinct generated routes, found ${routes.length}`);
  }
  return { name, routes };
}

type Route = ReturnType<typeof fixture>["routes"][number];

function subset(routes: Route[], fraction: number, total = routes.length): Route[] {
  const count = Math.min(routes.length, Math.max(1, Math.floor(total * fraction)));
  if (count >= routes.length) return routes;
  // Stratify by route form: a plain evenly spaced stride aliases with the
  // generator's static/:param pattern and skews the mix (e.g. 1/10 param
  // routes in the 100-route 10% cell vs 43/100 in the fixture). Select
  // evenly within each stratum, allocated proportionally, in fixture order.
  const strata = [routes.filter(({ path }) => !path.includes(":")), routes.filter(({ path }) => path.includes(":"))];
  const picked = new Set<Route>();
  let allocated = 0;
  for (const [index, stratum] of strata.entries()) {
    const share =
      index === strata.length - 1
        ? count - allocated
        : Math.min(stratum.length, Math.round((count * stratum.length) / routes.length));
    allocated += share;
    for (let i = 0; i < share; i++) picked.add(stratum[Math.floor((i * stratum.length) / share)]!);
  }
  return routes.filter((route) => picked.has(route));
}

function entry({ name, routes }: ReturnType<typeof fixture>, mode: Mode, selected: Route[] = routes, generated = false): string {
  const lines = [
    `import app from "../../tests/type-performance/fixtures/${name}";`,
    `import { createClient${mode === "tree" ? ", routeTree" : ""} } from "../../src/client/index";`,
    'import type { AppContract } from "../../src/core/contract";',
    'const client = createClient<AppContract<typeof app>>({ baseUrl: "https://bench.test" });',
  ];
  if (mode === "tree" && generated) {
    // Descriptor rendered by the real generator (ADR-0041) into a sibling
    // module, imported exactly as user code imports the checked-in file.
    lines.splice(2, 0, 'import { generatedRouteTreeDescriptor } from "./descriptor";');
    lines.push("const tree = routeTree(client, generatedRouteTreeDescriptor);");
  } else if (mode === "tree") {
    lines.push("const tree = routeTree(client, {");
    for (const { path, verb } of selected) lines.push(`  ${JSON.stringify(path)}: [${JSON.stringify(verb)}],`);
    lines.push("} as const);");
  }
  for (const [i, { path, verb }] of selected.entries()) {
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
if (args.length > 2 || args.some((arg) => arg !== "--smoke" && arg !== "--subset" && arg !== "--generated")) {
  throw new Error("usage: benchmark-route-tree-types.ts [--smoke | --subset] [--generated]");
}
const generatedMode = args.includes("--generated");
const subsetMode = args.includes("--subset");
const sizes = args.includes("--smoke") ? [25] : subsetMode ? [25, 100, 500, 1000] : [100, 500, 1000];
const fractions = subsetMode ? [0.1, 0.25, 0.5, 1] : [1];
const staging = join(root, ".worktrees"); // ignored and on the workspace disk
mkdirSync(staging, { recursive: true });
const dir = mkdtempSync(join(staging, "route-tree-types-"));
try {
  const version = compiler(["--version"]).trim();
  console.log(`Bun ${Bun.version}; TypeScript ${version}; ${platform()}/${arch()}, ${cpus().length} vCPUs (${cpus()[0]?.model ?? "unknown"})`);
  const config = join(dir, "tsconfig.json");
  writeFileSync(config, JSON.stringify({ extends: "../../tsconfig.json", files: ["entry.ts"], include: [] }));
  if (subsetMode) {
    console.log("| Contract routes | Selected | Share | Explicit instantiations | Tree instantiations | Ratio | Explicit check (s) | Tree check (s) |");
    console.log("|---:|---:|---:|---:|---:|---:|---:|---:|");
  } else {
    console.log("| Routes | Mode | Instantiations | Check time (s) | Total time (s) |");
    console.log("|---:|---|---:|---:|---:|");
  }
  for (const size of sizes) {
    const input = fixture(size);
    for (const fraction of fractions) {
      // Generated mode selects only routes the real CLI can emit (explicit
      // method rows); bare Response routes are manifest "*" and rejected by
      // --only. Explicit/tree cells stay matched on the same selected pairs.
      const pool = generatedMode ? input.routes.filter((route) => route.explicit) : input.routes;
      const selected = subset(pool, fraction, input.routes.length);
      const cells = new Map<Mode, { instantiations: number; check: string; total: string }>();
      for (const mode of modes) {
        if (mode === "tree" && generatedMode) {
          const manifest = JSON.stringify({
            format: "lugas-manifest-v1",
            routes: selected.map(({ path, verb }) => ({ method: verb.toUpperCase(), path })),
          });
          writeFileSync(join(dir, "descriptor.ts"), generateClientTreeDescriptor(manifest).source);
        }
        writeFileSync(join(dir, "entry.ts"), entry(input, mode, selected, generatedMode));
        const diagnostics = compiler(["-p", config, "--extendedDiagnostics", "--pretty", "false"]);
        cells.set(mode, {
          instantiations: Number(metric(diagnostics, /^Instantiations:\s+(\d+)/m)),
          check: metric(diagnostics, /^Check time:\s+([\d.]+)s/m),
          total: metric(diagnostics, /^Total time:\s+([\d.]+)s/m),
        });
      }
      if (subsetMode) {
        const explicit = cells.get("explicit")!;
        const tree = cells.get("tree")!;
        const ratio = (tree.instantiations / explicit.instantiations).toFixed(2);
        console.log(
          `| ${size} | ${selected.length} | ${((selected.length / size) * 100).toFixed((selected.length * 100) % size === 0 ? 0 : 1)}% | ${explicit.instantiations} | ${tree.instantiations} | ${ratio}x | ${explicit.check} | ${tree.check} |`,
        );
      } else {
        for (const mode of modes) {
          const cell = cells.get(mode)!;
          console.log(`| ${size} | ${mode} | ${cell.instantiations} | ${cell.check} | ${cell.total} |`);
        }
      }
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
