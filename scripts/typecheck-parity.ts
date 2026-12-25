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
  diagnosticCodes,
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

/** Diagnostic code each injected class must produce in BOTH arms. */
const EXPECTED: readonly { readonly label: string; readonly codes: readonly string[] }[] = [
  { label: "return-type mismatch", codes: ["TS2322"] },
  { label: "excess property", codes: ["TS2353", "TS2561"] },
  { label: "strict null check", codes: ["TS18048", "TS2532"] },
  { label: "routeTree descriptor mismatch", codes: ["TS2345", "TS2322", "TS2769"] },
  { label: "invalid import", codes: ["TS2305", "TS2724"] },
];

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
  const codeSets: Record<string, ReadonlySet<string>> = {};
  const codeCounts: Record<string, number> = {};
  for (const arm of ["tsc", "bun-check"] as const) {
    const result = runArm(armArgv(arm, project));
    const codes = diagnosticCodes(result.output);
    codeSets[arm] = codes;
    codeCounts[arm] = (result.output.match(/error TS\d+/g) ?? []).length;
    const mentionsFixture = result.output.includes("fixture.ts");
    console.log(
      `injected ${arm}: exit ${result.exitCode}, codes ${[...codes].sort().join(" ") || "(none)"}`,
    );
    if (result.exitCode === 0 || !mentionsFixture) {
      failures += 1;
      console.log(`  FAIL: expected non-zero exit naming fixture.ts\n${result.output.slice(-2000)}`);
    }
    for (const expected of EXPECTED) {
      const hit = expected.codes.some((code) => codes.has(code));
      if (!hit) {
        failures += 1;
        console.log(`  FAIL ${arm}: ${expected.label} not reported (wanted ${expected.codes.join("|")})`);
      } else {
        console.log(`  OK ${arm}: ${expected.label}`);
      }
    }
  }
  const tscCodes = [...(codeSets["tsc"] ?? [])].sort().join(" ");
  const bunCodes = [...(codeSets["bun-check"] ?? [])].sort().join(" ");
  if (tscCodes !== bunCodes || codeCounts["tsc"] !== codeCounts["bun-check"]) {
    failures += 1;
    console.log(`  FAIL: diagnostic codes diverge tsc=[${tscCodes}]x${codeCounts["tsc"]} bun-check=[${bunCodes}]x${codeCounts["bun-check"]}`);
  } else {
    console.log(`  OK: identical diagnostic codes [${tscCodes}] x${codeCounts["tsc"]} each arm`);
  }
} finally {
  rmSync(overlay, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`typecheck parity: FAIL (${failures} divergence(s))`);
  process.exit(1);
}
console.log("typecheck parity: PASS (clean both scopes, all 5 injected classes in both arms)");
