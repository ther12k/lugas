/**
 * Shared helpers for the Bun 1.5 `bun check` evidence scripts
 * (scripts/typecheck-parity.ts, scripts/bench-typecheck-bun15.ts).
 *
 * The `bun check` arm must run a Bun >= 1.5 binary: BUN_CHECK_BIN if set,
 * otherwise the current interpreter (process.execPath), which is Bun 1.5
 * in the optional CI job. The `tsc` arm is the repo-pinned TypeScript
 * from node_modules. Both arms always run the identical tsconfig scope.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

export const ROOT = join(import.meta.dir, "..");
export const TSC_BIN = join(ROOT, "node_modules", ".bin", "tsc");
export const BUN_BIN = process.env["BUN_CHECK_BIN"] ?? process.execPath;
export const SPAWN_TIMEOUT_MS = 120_000;

export interface ArmResult {
  readonly exitCode: number;
  readonly ms: number;
  readonly output: string;
}

const decode = (data: Uint8Array): string => new TextDecoder().decode(data);

export function runArm(argv: readonly string[]): ArmResult {
  const t0 = performance.now();
  const proc = Bun.spawnSync([...argv], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
    timeout: SPAWN_TIMEOUT_MS,
  });
  return {
    exitCode: proc.exitCode,
    ms: performance.now() - t0,
    output: decode(proc.stdout) + decode(proc.stderr),
  };
}

export function bunVersion(): string {
  return runArm([BUN_BIN, "--version"]).output.trim();
}

export function tscVersion(): string {
  return runArm([TSC_BIN, "--version"]).output.trim();
}

/** Fail closed with a clear message when the bun arm cannot be Bun 1.5+. */
export function requireBun15(): string {
  const version = bunVersion();
  const [major = 0, minor = 0] = version.split(".").map((part) => Number.parseInt(part, 10));
  if (major < 1 || (major === 1 && minor < 5)) {
    console.error(
      `bun check evidence needs Bun >= 1.5 (got ${version} from ${BUN_BIN}). ` +
        "Set BUN_CHECK_BIN to a Bun 1.5 binary; the repo baseline stays 1.4.x.",
    );
    process.exit(2);
  }
  if (!existsSync(TSC_BIN)) {
    console.error("node_modules/.bin/tsc missing; run `bun install --frozen-lockfile` first.");
    process.exit(2);
  }
  return version;
}

/** Full-tree scope imports the built `lugas` types, so dist must exist. */
export function requireDist(): void {
  if (!existsSync(join(ROOT, "dist", "index.d.ts"))) {
    console.error("dist/index.d.ts missing; run `bun run build` before full-tree typecheck evidence.");
    process.exit(2);
  }
}

export const SCOPES = [
  { name: "full-tree", project: "tsconfig.json" },
  { name: "src-only", project: "tsconfig.src.json" },
] as const;

export type ScopeName = (typeof SCOPES)[number]["name"];

export function armArgv(arm: "tsc" | "bun-check", project: string): readonly string[] {
  return arm === "tsc"
    ? [TSC_BIN, "--noEmit", "-p", project]
    : [BUN_BIN, "check", "--no-script", "--no-pretty", "-p", project];
}

/** TS diagnostic codes (TS2322, ...) mentioned in checker output. */
export function diagnosticCodes(output: string): ReadonlySet<string> {
  return new Set((output.match(/error (TS\d+)/g) ?? []).map((m) => m.slice(6)));
}

export function median(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function p95(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(0.95 * sorted.length));
  return sorted[rank - 1] as number;
}
