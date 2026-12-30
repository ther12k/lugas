#!/usr/bin/env bun
/**
 * Lugas CLI entry point (M4-011).
 *
 * Commands:
 *   lugas routes <entry>       — human-readable route table
 *   lugas inspect <entry>      — JSON manifest to stdout
 *   lugas client-tree <entry>  — generated routeTree descriptor module
 *
 * All commands use the safe subprocess import from load-app.ts.
 */
import { randomUUID } from "node:crypto";
import { chmodSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { generateClientTreeDescriptor } from "./client-tree";
import { loadAppManifest } from "./load-app";
import { FRAMEWORK_VERSION } from "../internal/framework-version";

// Bun provides import.meta.main at runtime (JIT and AOT binary) and
// bun-types declares it, but Bun 1.5 `build --library --dts` typechecks
// entries without bun-types and drops the .aot.ts output on TS2339.
// This augmentation (identical shape to bun-types, so interface merging
// is conflict-free where bun-types is present) keeps the entry typed in
// both worlds. It lives in the CLI entry only: the CLI is the package
// bin, not an exported subpath, so it does not leak into consumer types.
declare global {
  interface ImportMeta {
    main: boolean;
  }
}

const HELP = `Lugas CLI

Usage:
  lugas routes <entry>       Show routes in a human-readable table
  lugas inspect <entry>      Output the full manifest as JSON
  lugas client-tree <entry>  Generate a routeTree descriptor module (ADR-0041)

Options:
  --version, -v              Print framework version
  --timeout <ms>             Subprocess timeout (default: 5000)

client-tree options:
  --only <path>              Select one exact path (repeatable; default: all
                             representable explicit-method routes)
  --out <file>               Write the generated module to <file> (atomic)
  --check <file>             Fail if <file> differs from a fresh generation
  --strict                   Fail if any selected route is unrepresentable
                             instead of skipping it with a report
  --no-derived-head          Emit explicit method rows only, without the
                             derived HEAD-from-GET leaf (for contracts whose
                             type-level HEAD/ALL entries block the fallback)
`;

type CliArgs = {
  command: "routes" | "inspect" | "client-tree" | "help" | "version";
  entry?: string;
  timeout?: number;
  only: string[];
  out?: string;
  check?: string;
  strict: boolean;
  noDerivedHead: boolean;
};

class UsageError extends Error {}

function flagValue(argv: string[], index: number, flag: string): { value: string; next: number } {
  const arg = argv[index]!;
  if (arg.startsWith(`${flag}=`)) {
    const value = arg.slice(flag.length + 1);
    if (value === "") throw new UsageError(`${flag} requires a value`);
    return { value, next: index + 1 };
  }
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new UsageError(`${flag} requires a value`);
  }
  return { value, next: index + 2 };
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { command: "help", only: [], strict: false, noDerivedHead: false };
  const pendingUnknown: string[] = [];
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i]!;
    if (arg === "--version" || arg === "-v") {
      args.command = "version";
      return args;
    }
    if (arg === "--help" || arg === "-h") {
      args.command = "help";
      return args;
    }
    if (arg === "--timeout" || arg.startsWith("--timeout=")) {
      const { value: raw, next } = flagValue(argv, i, "--timeout");
      if (!/^\d+$/.test(raw) || Number.parseInt(raw, 10) <= 0) {
        throw new RangeError(`LUGAS_CLI_001: --timeout must be a positive integer in milliseconds, got '${raw}'`);
      }
      args.timeout = Number.parseInt(raw, 10);
      i = next;
      continue;
    }
    if (arg === "routes" || arg === "inspect" || arg === "client-tree") {
      if (args.command !== "help") throw new UsageError(`unexpected second command '${arg}'`);
      args.command = arg;
      i++;
      continue;
    }
    if (arg === "--only" || arg.startsWith("--only=")) {
      const { value, next } = flagValue(argv, i, "--only");
      args.only.push(value);
      i = next;
      continue;
    }
    if (arg === "--out" || arg.startsWith("--out=")) {
      const { value, next } = flagValue(argv, i, "--out");
      if (args.out !== undefined) throw new UsageError("--out may be given once");
      args.out = value;
      i = next;
      continue;
    }
    if (arg === "--check" || arg.startsWith("--check=")) {
      const { value, next } = flagValue(argv, i, "--check");
      if (args.check !== undefined) throw new UsageError("--check may be given once");
      args.check = value;
      i = next;
      continue;
    }
    if (arg === "--strict") {
      args.strict = true;
      i++;
      continue;
    }
    if (arg === "--no-derived-head") {
      args.noDerivedHead = true;
      i++;
      continue;
    }
    if (!arg.startsWith("--") && args.command !== "help" && args.entry === undefined) {
      args.entry = arg;
      i++;
      continue;
    }
    if (args.command === "client-tree") {
      throw new UsageError(`unknown argument '${arg}'`);
    }
    // routes/inspect historically ignore unknown tokens; keep that contract.
    // Remember them: if the command turns out to be client-tree, they are
    // usage errors wherever they appeared.
    pendingUnknown.push(arg);
    i++;
  }
  if (args.command === "client-tree" && pendingUnknown.length > 0) {
    throw new UsageError(`unknown argument '${pendingUnknown[0]}'`);
  }
  if (args.command !== "client-tree" && (args.only.length > 0 || args.out !== undefined || args.check !== undefined || args.strict || args.noDerivedHead)) {
    throw new UsageError("--only/--out/--check/--strict/--no-derived-head belong to the client-tree command");
  }
  if (args.out !== undefined && args.check !== undefined) {
    throw new UsageError("--out and --check are mutually exclusive");
  }
  return args;
}

function renderHuman(manifestJson: string): string {
  const manifest = JSON.parse(manifestJson) as {
    format: string;
    frameworkVersion: string;
    bunCompatibility: string;
    modules: Array<{ name: string; routes: string[] }>;
    routes: Array<{ method: string; path: string; module: string | null; kind: string; validates: string[]; guards: string[] }>;
  };

  const lines: string[] = [];
  lines.push(`lugas-manifest (${manifest.format}, framework ${manifest.frameworkVersion})`);
  lines.push(`bun: ${manifest.bunCompatibility}`);
  lines.push("");

  for (const mod of manifest.modules) {
    lines.push(`module '${mod.name}': ${mod.routes.join(", ")}`);
  }
  if (manifest.modules.length > 0) lines.push("");

  lines.push("routes:");
  for (const r of manifest.routes) {
    const mod = r.module ? ` [${r.module}]` : "";
    const caps = r.validates.length > 0 ? ` validates:${r.validates.join("+")}` : "";
    const guards = r.guards.length > 0 ? ` guards:[${r.guards.join(",")}]` : "";
    lines.push(`  ${r.method.padEnd(7)} ${r.path}${mod}${caps}${guards} (${r.kind})`);
  }
  return lines.join("\n");
}

/** Write via a same-directory temp file + rename so readers never see a partial module. */
function writeAtomic(path: string, source: string): void {
  const dir = dirname(path);
  const temp = join(dir, `.${basename(path)}.lugas-tmp-${process.pid}-${randomUUID()}`);
  try {
    writeFileSync(temp, source, { flag: "wx" });
    try {
      chmodSync(temp, statSync(path).mode);
    } catch {
      // New file: keep the default mode.
    }
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** Await pipe drain: process.exit() after a bare write truncates large stdout. */
function writeStdout(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(text, (error) => (error ? reject(error) : resolve()));
  });
}

/** Exit 0 only after stdout drains; a failed write (e.g. EPIPE) exits nonzero. */
function writeStdoutAndExit(text: string): void {
  void writeStdout(text).then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(`error: writing stdout: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}

async function runClientTree(args: CliArgs, manifestJson: string): Promise<number> {
  let generation;
  try {
    generation = generateClientTreeDescriptor(manifestJson, {
      only: args.only.length > 0 ? args.only : undefined,
      strict: args.strict,
      deriveHead: !args.noDerivedHead,
    });
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  for (const row of generation.skipped) {
    console.error(`skipped ${row.method} ${row.path}: ${row.reason}`);
  }
  try {
    if (args.check !== undefined) {
      let existing: string;
      try {
        existing = readFileSync(args.check, "utf8");
      } catch {
        console.error(`error: client-tree: cannot read ${args.check}; regenerate with --out ${args.check}`);
        return 1;
      }
      // Tolerate CRLF checkouts (Windows autocrlf): line endings are not drift.
      if (existing.replaceAll("\r\n", "\n") !== generation.source) {
        console.error(
          `error: client-tree: ${args.check} is stale; regenerate with the same --only/--strict/--no-derived-head flags and --out ${args.check}`,
        );
        return 1;
      }
      console.log(`client-tree: ${args.check} up to date`);
      return 0;
    }
    if (args.out !== undefined) {
      writeAtomic(args.out, generation.source);
      console.error(`client-tree: wrote ${args.out}`);
      return 0;
    }
    await writeStdout(generation.source);
    return 0;
  } catch (error) {
    console.error(`error: client-tree: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

export function main(argv: string[]): void {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`error: ${error.message}`);
      console.log(HELP);
      process.exit(3);
    }
    throw error;
  }

  switch (args.command) {
    case "help":
      console.log(HELP);
      process.exit(0);
      break;

    case "version":
      console.log(`lugas v${FRAMEWORK_VERSION}`);
      process.exit(0);
      break;

    case "routes":
    case "inspect":
    case "client-tree": {
      if (!args.entry) {
        console.error("error: missing entry file path");
        console.log(HELP);
        process.exit(3);
        break;
      }
      // (M6R1-007: --timeout validity is enforced in parseArgs)
      const result = loadAppManifest(args.entry, { timeoutMs: args.timeout });
      if (!result.ok) {
        console.error(`error: ${result.message}`);
        process.exit(result.exitCode);
        break;
      }
      if (args.command === "routes") {
        writeStdoutAndExit(`${renderHuman(result.manifestJson)}\n`);
      } else if (args.command === "inspect") {
        writeStdoutAndExit(`${result.manifestJson}\n`);
      } else {
        void runClientTree(args, result.manifestJson).then(
          (code) => process.exit(code),
          (error: unknown) => {
            console.error(`error: client-tree: ${error instanceof Error ? error.message : String(error)}`);
            process.exit(1);
          },
        );
      }
      break;
    }
  }
}

// Execute when run directly
if (import.meta.main) {
  main(process.argv.slice(2));
}
