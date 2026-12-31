import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { measureBundle, measureProcess, parseProbe, readBundle, schedule } from "../../benchmarks/footprint/measure";
import { profiles, type Profile } from "../../benchmarks/footprint/probe";

const row = { profile: "minimal", startupNs: 10, rssBytes: 20, bun: Bun.version, revision: Bun.revision };
const success = { status: 0, signal: null, stdout: JSON.stringify(row), stderr: "" };

test("footprint runs two complete rotations with every profile in every position", () => {
  expect(profiles).toEqual(["import", "minimal", "policy", "combined"]);
  const rotation: Profile[][] = [
    ["import", "minimal", "policy", "combined"],
    ["minimal", "policy", "combined", "import"],
    ["policy", "combined", "import", "minimal"],
    ["combined", "import", "minimal", "policy"],
  ];
  expect(schedule()).toEqual([...rotation, ...rotation]);
});

test("a failed, noisy, signaled or timed-out child cannot supply a sample", () => {
  expect(parseProbe("minimal", success)).toEqual({ profile: "minimal", startupNs: 10, rssBytes: 20 });
  for (const failure of [{ status: 1 }, { status: null }, { signal: "SIGKILL" }, { stderr: "warning" }, { error: new Error("timeout") }]) {
    expect(() => parseProbe("minimal", { ...success, ...failure })).toThrow("probe failed");
  }
});

test("reject missing, duplicated, mislabeled or foreign-runtime sample data", () => {
  for (const stdout of ["", "not JSON", "null", "[]", "{}", success.stdout + "\n" + success.stdout,
    success.stdout.replace("{", '{"profile":"policy",'), JSON.stringify({ ...row, extra: 1 }),
    JSON.stringify({ ...row, bun: "other" }), JSON.stringify({ ...row, revision: "other" })]) {
    expect(() => parseProbe("minimal", { ...success, stdout })).toThrow();
  }
  expect(() => parseProbe("policy", success)).toThrow("Invalid policy");
});

test("both metrics must be positive safe integers", () => {
  for (const field of ["startupNs", "rssBytes"]) {
    for (const value of [undefined, null, 0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, "10", true]) {
      const stdout = JSON.stringify({ ...row, [field]: value });
      expect(() => parseProbe("minimal", { ...success, stdout })).toThrow("Invalid minimal");
    }
  }
});

test("reject failed, noisy, missing, extra, non-entry or empty bundle outputs", async () => {
  const entry = Object.assign(new Blob(["ok"]), { kind: "entry-point" });
  const result = { success: true, logs: [], outputs: [entry] };
  for (const invalid of [{ success: false }, { logs: ["warning"] }, { outputs: [] }, { outputs: [entry, entry] },
    { outputs: [Object.assign(new Blob(["map"]), { kind: "sourcemap" })] },
    { outputs: [Object.assign(new Blob(), { kind: "entry-point" })] }]) {
    await expect(readBundle("minimal", { ...result, ...invalid })).rejects.toThrow("Invalid minimal bundle");
  }
});

test("unknown profiles and capture overrides fail without stdout", () => {
  for (const script of ["probe", "measure"]) {
    const path = resolve(import.meta.dir, `../../benchmarks/footprint/${script}.ts`);
    const result = spawnSync(process.execPath, [path, "unknown"], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(script === "probe" ? "known footprint profile" : "no arguments");
  }
});

test("real isolated probes validate each fixture and repeated builds agree", async () => {
  for (const profile of profiles) {
    const sample = measureProcess(profile);
    expect(sample.profile).toBe(profile);
    expect(sample.startupNs).toBeGreaterThan(0);
    expect(sample.rssBytes).toBeGreaterThan(0);
    const bundle = await measureBundle(profile);
    expect(bundle.bytes).toBeGreaterThan(0);
    expect(bundle.sha256).toMatch(/^[a-f0-9]{64}$/);
  }
}, 15_000);
