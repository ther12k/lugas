/**
 * Bun 1.5 packaging evidence: `bun build --library` (implies `--dts`)
 * vs the authoritative `scripts/release/build-dist.ts` pipeline.
 *
 * This is evidence, not a pipeline swap: the library build runs into a
 * temp staging dir, `dist/` is never touched, and nothing is published.
 * It asserts what currently holds (entry JS + `.d.ts` completeness,
 * generated `package.json` export shape, consumer runtime + `tsc`
 * type smoke against the staging output) and pins the known gaps as
 * EXPECTED-GAP lines so a Bun fix — or a regression — fails loudly
 * here instead of silently changing the comparison:
 *
 *   - generated exports lose the `lugas-dist`/`bun`/`import`
 *     conditions, the `./client/browser` export, and the `lugas` bin;
 *     (`.aot.ts` emission was a pinned gap until the ImportMeta.main
 *     augmentation in `src/cli/main.ts` — now asserted present below);
 *   - JS is bundled per entry point, not module-preserving.
 *
 * Usage: bun run scripts/packaging-bun15-evidence.ts   (Bun >= 1.5)
 * Set BUN15_BIN to a Bun 1.5 binary when the interpreter is older;
 * the repo baseline stays 1.4.x. Requires `bun run build` first so
 * the build-dist arm exists for comparison.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");
const BUN_BIN = process.env["BUN15_BIN"] ?? process.execPath;
const TSC_BIN = join(ROOT, "node_modules", ".bin", "tsc");
const SPAWN_TIMEOUT_MS = 180_000;

const ENTRIES = [
  "src/index.ts",
  "src/client/index.ts",
  "src/client/bun.ts",
  "src/drizzle/index.ts",
  "src/testing/index.ts",
  "src/cli/main.ts",
] as const;

/** Entry outputs the library build must produce (JS + declarations). */
const REQUIRED_OUTPUTS = [
  "index.js", "index.d.ts", "index.aot.ts",
  "client/index.js", "client/index.d.ts", "client/index.aot.ts",
  "client/bun.js", "client/bun.d.ts", "client/bun.aot.ts",
  "drizzle/index.js", "drizzle/index.d.ts", "drizzle/index.aot.ts",
  "testing/index.js", "testing/index.d.ts", "testing/index.aot.ts",
  "cli/main.js", "cli/main.d.ts", "cli/main.aot.ts",
  "package.json",
] as const;

/** Generated export map targets must match exactly and exist on disk. */
const EXPECTED_EXPORTS = {
  ".": { aot: "./index.aot.ts", types: "./index.d.ts", default: "./index.js" },
  "./client": { aot: "./client/index.aot.ts", types: "./client/index.d.ts", default: "./client/index.js" },
  "./client/bun": { aot: "./client/bun.aot.ts", types: "./client/bun.d.ts", default: "./client/bun.js" },
  "./drizzle": { aot: "./drizzle/index.aot.ts", types: "./drizzle/index.d.ts", default: "./drizzle/index.js" },
  "./testing": { aot: "./testing/index.aot.ts", types: "./testing/index.d.ts", default: "./testing/index.js" },
} as const;

interface RunResult { readonly exitCode: number; readonly output: string; readonly ms: number }

function run(argv: readonly string[], cwd: string = ROOT): RunResult {
  const t0 = performance.now();
  const proc = Bun.spawnSync([...argv], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    timeout: SPAWN_TIMEOUT_MS,
  });
  const decode = (data: Uint8Array): string => new TextDecoder().decode(data);
  return {
    exitCode: proc.exitCode,
    output: decode(proc.stdout) + decode(proc.stderr),
    ms: performance.now() - t0,
  };
}

function requireBun15(): string {
  const version = run([BUN_BIN, "--version"]).output.trim();
  const [major = 0, minor = 0] = version.split(".").map((part) => Number.parseInt(part, 10));
  if (major < 1 || (major === 1 && minor < 5)) {
    console.error(
      `packaging evidence needs Bun >= 1.5 (got ${version} from ${BUN_BIN}). ` +
        "Set BUN15_BIN to a Bun 1.5 binary; the repo baseline stays 1.4.x.",
    );
    process.exit(2);
  }
  if (!existsSync(TSC_BIN)) {
    console.error("node_modules/.bin/tsc missing; run `bun install --frozen-lockfile` first.");
    process.exit(2);
  }
  if (!existsSync(join(ROOT, "dist", "index.d.ts"))) {
    console.error("dist/index.d.ts missing; run `bun run build` before packaging evidence.");
    process.exit(2);
  }
  return version;
}

interface Inventory { readonly files: string[]; readonly js: number; readonly dts: number; readonly aot: number; readonly bytes: number }

function inventory(dir: string): Inventory {
  const files: string[] = [];
  let bytes = 0;
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        files.push(relative(dir, full));
        bytes += statSync(full).size;
      }
    }
  };
  walk(dir);
  files.sort();
  return {
    files,
    js: files.filter((f) => f.endsWith(".js")).length,
    dts: files.filter((f) => f.endsWith(".d.ts")).length,
    aot: files.filter((f) => f.endsWith(".aot.ts")).length,
    bytes,
  };
}

let failures = 0;
function check(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}
function gap(label: string, stillPresent: boolean, detail: string): void {
  // A pinned known gap: present = evidence unchanged; absent = Bun or
  // the repo changed and the evidence doc must be revisited.
  console.log(`${stillPresent ? "EXPECTED-GAP" : "FAIL"} ${label} — ${detail}`);
  if (!stillPresent) failures += 1;
}

const version = requireBun15();
console.log(`packaging: bun ${version} build --library vs build-dist (dist/)`);

const staging = mkdtempSync(join(tmpdir(), "lugas-library-"));
const consumer = mkdtempSync(join(tmpdir(), "lugas-library-consumer-"));
try {
  const build = run([
    BUN_BIN, "build", "--library", "--target=bun",
    `--outdir=${staging}`,
    ...ENTRIES,
  ]);
  check("bun build --library exits 0", build.exitCode === 0, `${build.ms.toFixed(0)}ms`);
  if (build.exitCode !== 0) {
    console.log(build.output);
    process.exit(1);
  }

  const lib = inventory(staging);
  const dist = inventory(join(ROOT, "dist"));
  console.log(
    `inventory library: ${lib.files.length} files (${lib.js} js, ${lib.dts} d.ts, ${lib.aot} aot.ts), ${lib.bytes} bytes`,
  );
  console.log(
    `inventory build-dist: ${dist.files.length} files (${dist.js} js, ${dist.dts} d.ts, ${dist.aot} aot.ts), ${dist.bytes} bytes`,
  );

  for (const required of REQUIRED_OUTPUTS) {
    check(`library output ${required}`, lib.files.includes(required));
  }
  // Declaration parity: every library .d.ts must equal its build-dist
  // counterpart modulo Bun rewriting relative imports to `.js`
  // specifiers (nodenext-friendly). Any other drift is a real
  // declaration difference between the two pipelines.
  const libDts = lib.files.filter((f) => f.endsWith(".d.ts"));
  const drifted = libDts.filter((file) => {
    const distPath = join(ROOT, "dist", file);
    if (!existsSync(distPath)) return true;
    const normalized = readFileSync(join(staging, file), "utf8").replace(/\.js"/g, '"');
    return normalized !== readFileSync(distPath, "utf8");
  });
  check(
    "declaration parity vs build-dist (modulo .js specifier rewriting)",
    drifted.length === 0 && libDts.length === dist.dts,
    `${libDts.length - drifted.length}/${libDts.length} identical, dist has ${dist.dts} d.ts` +
      (drifted.length ? `; drifted: ${drifted.slice(0, 5).join(", ")}` : ""),
  );
  check(
    "library JS is bundled per entry (not module-preserving)",
    lib.js === ENTRIES.length,
    `${lib.js} js for ${ENTRIES.length} entries vs ${dist.js} module-preserving js in dist/`,
  );
  check(
    ".aot.ts emitted for every entry (ImportMeta.main augmentation)",
    lib.aot === ENTRIES.length && !build.output.includes("TS2339"),
    `${lib.aot}/${ENTRIES.length} aot.ts; regression = TS2339 drop returns`,
  );

  const pkg = JSON.parse(readFileSync(join(staging, "package.json"), "utf8")) as {
    exports?: Record<string, unknown>;
    bin?: unknown;
  };
  const exportsMap = pkg.exports ?? {};
  for (const [subpath, expected] of Object.entries(EXPECTED_EXPORTS)) {
    const entry = exportsMap[subpath] as Record<string, string> | undefined;
    check(
      `generated exports ${subpath} targets exact existing files`,
      entry?.["aot"] === expected.aot &&
        entry?.["types"] === expected.types &&
        entry?.["default"] === expected.default &&
        existsSync(join(staging, expected.aot)) &&
        existsSync(join(staging, expected.types)) &&
        existsSync(join(staging, expected.default)),
      JSON.stringify(entry ?? null),
    );
  }
  gap(
    "generated exports lose lugas-dist/bun/import conditions",
    Object.keys(EXPECTED_EXPORTS).every((subpath) => {
      const entry = exportsMap[subpath] as Record<string, string> | undefined;
      return entry !== undefined && !("lugas-dist" in entry) && !("bun" in entry) && !("import" in entry);
    }),
    "only aot+types+default survive; source-condition consumers would change resolution",
  );
  gap(
    "generated package.json has no ./client/browser export and no lugas bin",
    !("./client/browser" in exportsMap) && pkg.bin === undefined,
    "browser artifact and CLI bin still need the existing pipeline",
  );

  // Consumer smokes resolve the staging output as an installed
  // package (`node_modules/lugas` -> staging), so the generated
  // export map itself is exercised — absolute-path imports would
  // pass even if `exports` pointed at the wrong files. The known
  // unsupported `./client/browser` export and `lugas` bin are
  // excluded explicitly (pinned gaps above), not silently skipped.
  mkdirSync(join(consumer, "node_modules"), { recursive: true });
  symlinkSync(staging, join(consumer, "node_modules", "lugas"), "junction");
  writeFileSync(join(consumer, "smoke.ts"), `
import { defineApp, route } from "lugas";
import { createClient, routeTree } from "lugas/client";
import { bunFetchSession } from "lugas/client/bun";
import { drizzleService } from "lugas/drizzle";
import { createTestServer } from "lugas/testing";
const kinds = [defineApp, route, createClient, routeTree, bunFetchSession, drizzleService, createTestServer]
  .map((value) => typeof value).join(",");
if (kinds !== "function,function,function,function,function,function,function") {
  throw new Error("unexpected export kinds: " + kinds);
}
const session = bunFetchSession({ keepAlive: false });
session.close();
console.log("consumer-runtime-ok");
`);
  const runtime = run([BUN_BIN, join(consumer, "smoke.ts")], consumer);
  check(
    "consumer runtime smoke (all entry bundles import + session close)",
    runtime.exitCode === 0 && runtime.output.includes("consumer-runtime-ok"),
    runtime.exitCode === 0 ? "" : runtime.output.trim().split("\n").slice(-5).join(" | "),
  );

  // Consumer type smoke: generated .d.ts must type real usage and
  // reject a wrong option shape (proves declarations are not `any`).
  writeFileSync(join(consumer, "types.ts"), `
import { defineApp } from "lugas";
import { bunFetchSession, type BunFetchSession } from "lugas/client/bun";
const session: BunFetchSession = bunFetchSession({ keepAlive: { idleTimeout: 30, maxIdleSockets: 16 } });
session.close();
// @ts-expect-error keepAlive bounds are numbers, not strings
bunFetchSession({ keepAlive: { idleTimeout: "30", maxIdleSockets: 16 } });
export { defineApp };
`);
  const types = run([
    TSC_BIN, "--noEmit", "--strict",
    "--target", "esnext", "--module", "esnext", "--moduleResolution", "bundler",
    "--skipLibCheck", "--types", "bun",
    "--typeRoots", join(ROOT, "node_modules", "@types"),
    join(consumer, "types.ts"),
  ], consumer);
  check(
    "consumer tsc smoke (generated .d.ts types usage, rejects wrong shape)",
    types.exitCode === 0,
    types.exitCode === 0 ? "skipLibCheck, matching repo tsconfig" : types.output.trim().split("\n").slice(0, 5).join(" | "),
  );
} finally {
  if (process.env["KEEP_PACKAGING_STAGING"]) {
    console.log(`staging kept: ${staging} consumer: ${consumer}`);
  } else {
    rmSync(staging, { recursive: true, force: true });
    rmSync(consumer, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.error(`packaging evidence: ${failures} failure(s) — update the evidence doc or fix the regression`);
  process.exit(1);
}
console.log("packaging evidence: PASS (gaps pinned above; build-dist stays authoritative)");
