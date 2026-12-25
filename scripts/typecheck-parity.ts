/**
 * Correctness parity: Bun 1.5 `bun check` vs repo-pinned `tsc --noEmit`.
 *
 * Speed is meaningless if `bun check` silently skips errors tsc catches.
 * This script asserts, on identical tsconfig scopes:
 *   1. Clean tree: both arms exit 0 (full-tree and src-only).
 *   2. Injected errors: a temp overlay fixture with five real error
 *      classes makes BOTH arms exit non-zero and report the fixture
 *      file plus the expected diagnostic code for every class.
 * Any divergence is printed and fails the script (exit 1). The overlay
 * lives in a temp dir inside the repo and is always removed; the
 * working tree is never dirtied.
 *
 * Usage: bun run scripts/typecheck-parity.ts   (Bun >= 1.5, see lib)
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  SCOPES,
  armArgv,
  bunVersion,
  requireBun15,
  requireDist,
  runArm,
  tscVersion,
} from "./typecheck-bun15-lib";

const FIXTURE = `
import { createClient, routeTree } from "../src/client/index";
import type { TypedResponse } from "../src/core/response";
import { parityMissingExport } from "../src/client/index";

// 1. Return-type mismatch on an exported function.
export function parityReturn(): number {
  return "not-a-number";
}

// 2. Excess property on an object literal.
type ParityShape = { readonly id: string };
export const parityShape: ParityShape = { id: "x", extra: true };

// 3. Strict null check: possibly-undefined used without narrowing.
declare const parityMaybe: string | undefined;
export const parityLength: number = parityMaybe.length;

// 4. routeTree descriptor mismatch: PUT is not declared for /plain,
//    so the conditional CheckDescriptor types must reject it.
type ParityAPI = {
  "/plain": { GET: { responses: TypedResponse<200, { ok: true }> } };
};
declare const parityClient: ReturnType<typeof createClient<ParityAPI>>;
export const parityTree = routeTree(parityClient, { "/plain": ["put"] });

// 5. Invalid import across modules (see parityMissingExport above).
export const parityImported = parityMissingExport;
`;

/**
 * Each injected class is bound to its fixture line (found by marker, so
 * fixture edits move expectations with it) plus allowed diagnostic
 * codes. Global code-set matching is NOT enough: TS2322 covers both
 * the return and routeTree classes, so omitting one must still fail.
 */
const EXPECTED: readonly {
  readonly label: string;
  readonly marker: string;
  readonly codes: readonly string[];
  readonly fix: readonly [string, string];
}[] = [
  { label: "return-type mismatch", marker: 'return "not-a-number"', codes: ["TS2322"], fix: ['return "not-a-number"', "return 42"] },
  { label: "excess property", marker: "extra: true", codes: ["TS2353", "TS2561"], fix: [', extra: true', ""] },
  { label: "strict null check", marker: "parityMaybe.length", codes: ["TS18048", "TS2532"], fix: ["parityMaybe.length", "(parityMaybe?.length ?? 0)"] },
  { label: "routeTree descriptor mismatch", marker: '["put"]', codes: ["TS2345", "TS2322", "TS2769"], fix: ['["put"]', '["get"]'] },
  { label: "invalid import", marker: "parityMissingExport } from", codes: ["TS2305", "TS2724"], fix: ['import { parityMissingExport } from "../src/client/index";', "const parityMissingExport = 1;"] },
];

const fixtureLines = FIXTURE.split("\n");
function expectedLine(marker: string): number {
  const index = fixtureLines.findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`fixture marker not found: ${marker}`);
  return index + 1;
}

interface Diagnostic { readonly file: string; readonly line: number; readonly code: string }

function parseDiagnostics(output: string): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const match of output.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+):/gm)) {
    found.push({ file: match[1] as string, line: Number(match[2]), code: match[3] as string });
  }
  return found;
}

/**
 * Exact evidence contract: precisely the five expected diagnostics,
 * each at its fixture line with an allowed code, nothing extra in the
 * fixture or elsewhere. Returns problem labels (empty = pass).
 */
function evaluateDiagnostics(output: string): string[] {
  const diagnostics = parseDiagnostics(output);
  const problems: string[] = [];
  for (const expected of EXPECTED) {
    const line = expectedLine(expected.marker);
    const hit = diagnostics.some(
      (d) => d.file.endsWith("fixture.ts") && d.line === line && expected.codes.includes(d.code),
    );
    if (!hit) problems.push(`missing ${expected.label} at fixture.ts:${line} (${expected.codes.join("|")})`);
  }
  if (diagnostics.length !== EXPECTED.length) {
    problems.push(`expected exactly ${EXPECTED.length} diagnostics, got ${diagnostics.length}: ` +
      diagnostics.map((d) => `${d.file}:${d.line} ${d.code}`).join(", "));
  }
  return problems;
}

requireBun15();
requireDist();
console.log(`parity: bun ${bunVersion()} (bun check) vs ${tscVersion()}`);

let failures = 0;
for (const scope of SCOPES) {
  for (const arm of ["tsc", "bun-check"] as const) {
    const result = runArm(armArgv(arm, scope.project));
    const ok = result.exitCode === 0;
    if (!ok) failures += 1;
    console.log(
      `clean ${scope.name} ${arm}: exit ${result.exitCode} ${ok ? "OK" : "FAIL"}\n${ok ? "" : result.output.slice(-2000)}`,
    );
  }
}

const overlay = join(import.meta.dir, "..", `.typecheck-parity-tmp-${process.pid}`);
try {
  mkdirSync(overlay, { recursive: true });
  writeFileSync(join(overlay, "fixture.ts"), FIXTURE);
  writeFileSync(
    join(overlay, "tsconfig.json"),
    JSON.stringify({
      extends: "../tsconfig.json",
      include: ["../src", "./fixture.ts"],
      exclude: ["../node_modules"],
    }),
  );
  const project = join(overlay, "tsconfig.json");
  const runInjected = (arm: "tsc" | "bun-check") => runArm(armArgv(arm, project));
  for (const arm of ["tsc", "bun-check"] as const) {
    const result = runInjected(arm);
    const problems = evaluateDiagnostics(result.output);
    console.log(
      `injected ${arm}: exit ${result.exitCode}, diagnostics ` +
        parseDiagnostics(result.output).map((d) => `fixture.ts:${d.line} ${d.code}`).join(", "),
    );
    if (result.exitCode === 0) problems.push("expected non-zero exit");
    for (const problem of problems) {
      failures += 1;
      console.log(`  FAIL ${arm}: ${problem}`);
    }
    if (problems.length === 0) console.log(`  OK ${arm}: all 5 classes at exact fixture lines, no extras`);
  }
  // Mutation self-test: fixing any single class must make the checker
  // reject BOTH arms (proves no class is masked by another's code).
  for (const expected of EXPECTED) {
    writeFileSync(join(overlay, "fixture.ts"), FIXTURE.replace(expected.fix[0], expected.fix[1]));
    for (const arm of ["tsc", "bun-check"] as const) {
      const result = runInjected(arm);
      const problems = evaluateDiagnostics(result.output);
      const caught = problems.some((problem) => problem.includes(expected.label));
      if (!caught) {
        failures += 1;
        console.log(`  FAIL mutation ${arm}: omitting ${expected.label} was not caught`);
      } else {
        console.log(`  OK mutation ${arm}: omitting ${expected.label} is caught`);
      }
    }
  }
  writeFileSync(join(overlay, "fixture.ts"), FIXTURE);
} finally {
  rmSync(overlay, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`typecheck parity: FAIL (${failures} divergence(s))`);
  process.exit(1);
}
console.log("typecheck parity: PASS (clean both scopes, all 5 injected classes in both arms)");
