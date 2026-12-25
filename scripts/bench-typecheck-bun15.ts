/**
 * Paired typecheck timing: Bun 1.5 `bun check` vs repo-pinned
 * `tsc --noEmit`, identical tsconfig scopes (full-tree, src-only).
 *
 * Rounds are interleaved and arm order alternates per round to cancel
 * shared-host drift. No --incremental anywhere and any .tsbuildinfo is
 * removed before each run, so every sample is a cold full check.
 * Reports raw samples, median, min, p95 per cell and the honest
 * verdict against the proposed 2500 ms median budget for `bun check`.
 * Timing never fails CI: --log-only always exits 0 (clean-tree arm
 * errors are still printed). Without it, a non-zero clean arm exits 1;
 * the budget verdict itself is evidence, not a gate, either way.
 *
 * Usage: bun run scripts/bench-typecheck-bun15.ts [--rounds 7] [--log-only]
 */
import { readdirSync, rmSync } from "node:fs";
import { arch, cpus, platform, release } from "node:os";
import { join } from "node:path";
import {
  ROOT,
  SCOPES,
  armArgv,
  bunVersion,
  median,
  p95,
  requireBun15,
  requireDist,
  runArm,
  tscVersion,
} from "./typecheck-bun15-lib";

const BUDGET_MS = 2500;
const args = process.argv.slice(2);
const roundsFlag = args.indexOf("--rounds");
const rounds = roundsFlag >= 0 ? Number.parseInt(args[roundsFlag + 1] ?? "7", 10) : 7;
const logOnly = args.includes("--log-only");
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 25) {
  console.error("usage: bench-typecheck-bun15.ts [--rounds 1..25] [--log-only]");
  process.exit(2);
}

requireBun15();
requireDist();

function clearBuildInfo(): void {
  for (const entry of readdirSync(ROOT)) {
    if (entry.endsWith(".tsbuildinfo")) rmSync(join(ROOT, entry), { force: true });
  }
}

function gitHead(): string {
  const result = runArm(["git", "rev-parse", "HEAD"]);
  return result.exitCode === 0 ? result.output.trim() : "unknown";
}

const cpu = cpus();
console.log(
  [
    `host: ${platform()} ${release()} ${arch()}, ${cpu.length} logical CPUs (${cpu[0]?.model ?? "unknown"})`,
    `host label: ${process.env["BENCH_HOST_LABEL"] ?? "shared VM (label BENCH_HOST_LABEL to override)"}`,
    `bun check arm: Bun ${bunVersion()}; tsc arm: ${tscVersion()}; commit ${gitHead()}`,
    `rounds: ${rounds} interleaved, arm order alternates, cold (no incremental)`,
  ].join("\n"),
);

let armErrors = 0;
for (const scope of SCOPES) {
  const samples: Record<"tsc" | "bun-check", number[]> = { tsc: [], "bun-check": [] };
  let scopeErrors = 0;
  for (let round = 0; round < rounds; round += 1) {
    const order = round % 2 === 0 ? (["tsc", "bun-check"] as const) : (["bun-check", "tsc"] as const);
    for (const arm of order) {
      clearBuildInfo();
      const result = runArm(armArgv(arm, scope.project));
      if (result.exitCode !== 0) {
        armErrors += 1;
        scopeErrors += 1;
        console.error(`ERROR ${scope.name} ${arm} round ${round}: exit ${result.exitCode}\n${result.output.slice(-1500)}`);
      }
      samples[arm].push(result.ms);
    }
  }
  for (const arm of ["tsc", "bun-check"] as const) {
    const cell = samples[arm];
    console.log(
      `${scope.name} ${arm}: median ${Math.round(median(cell))}ms min ${Math.round(Math.min(...cell))}ms ` +
        `p95 ${Math.round(p95(cell))}ms raw [${cell.map((ms) => Math.round(ms)).join(", ")}]`,
    );
  }
  if (scopeErrors > 0) {
    // A failed arm can return fast; its samples must never produce a
    // budget PASS or speedup. --log-only still exits 0, labelled INVALID.
    console.log(`${scope.name} verdict: INVALID (${scopeErrors} failed arm run(s); medians above are not evidence)`);
    continue;
  }
  const bunMedian = median(samples["bun-check"]);
  const tscMedian = median(samples.tsc);
  console.log(
    `${scope.name} verdict: bun check median ${Math.round(bunMedian)}ms vs budget ${BUDGET_MS}ms -> ` +
      `${bunMedian <= BUDGET_MS ? "PASS" : "FAIL"}; speedup vs tsc ${(tscMedian / bunMedian).toFixed(2)}x (this host only)`,
  );
}

if (armErrors > 0 && !logOnly) process.exit(1);
