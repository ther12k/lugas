import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cleanHead, measureBundle, measureProcess, parseProbe, readBundle, schedule } from "../../benchmarks/footprint/measure";
import { profiles, type Profile } from "../../benchmarks/footprint/probe";

const row = { profile: "minimal", startupNs: 10, rssBytes: 20, bun: Bun.version, revision: Bun.revision };
const success = { status: 0, signal: null, stdout: JSON.stringify(row), stderr: "" };

test("Git overrides cannot substitute a clean foreign checkout or hide a dirty tree", () => {
  const temp = mkdtempSync(resolve(tmpdir(), "lugas-footprint-git-"));
  try {
    const checkout = resolve(temp, "local checkout");
    const foreign = resolve(temp, "foreign");
    const env = { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
    const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
    for (const repo of [checkout, foreign]) {
      mkdirSync(repo);
      git(repo, "init", "-q");
      git(repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-qm", repo);
    }
    const measure = pathToFileURL(resolve(import.meta.dir, "../../benchmarks/footprint/measure.ts")).href;
    const check = () => spawnSync(process.execPath, ["--no-env-file", "--no-install", "-e",
      `import { cleanHead } from ${JSON.stringify(measure)}; console.log(cleanHead(process.cwd()))`], {
      cwd: checkout, encoding: "utf8", env: { ...env, GIT_DIR: resolve(foreign, ".git"), GIT_WORK_TREE: foreign },
    });
    const clean = check();
    expect(clean.status, clean.stderr).toBe(0);
    const head = git(checkout, "rev-parse", "HEAD");
    expect(clean.stdout.trim()).toBe(head);
    if (process.platform === "win32") {
      const gitStyle = checkout.replaceAll("\\", "/").replace(/^[A-Z]:/, drive => drive.toLowerCase());
      expect(cleanHead(gitStyle)).toBe(head);
    }
    const nested = resolve(checkout, "nested");
    mkdirSync(nested);
    expect(() => cleanHead(nested)).toThrow("repository root");
    writeFileSync(resolve(checkout, "dirty"), "untracked");
    const dirty = check();
    expect(dirty.status).toBe(1);
    expect(dirty.stdout).toBe("");
    expect(dirty.stderr).toContain("clean committed checkout");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("combined probe rejects compiled logging with access disabled", () => {
  const temp = mkdtempSync(resolve(tmpdir(), "lugas-footprint-probe-"));
  try {
    const fixture = resolve(temp, "benchmarks/footprint");
    cpSync(resolve(import.meta.dir, "../../benchmarks/footprint"), fixture, { recursive: true });
    symlinkSync(resolve(import.meta.dir, "../../src"), resolve(temp, "src"), "dir");
    const combined = resolve(fixture, "entries/combined.ts");
    writeFileSync(combined, readFileSync(combined, "utf8").replace("access: true", "access: false"));
    const result = spawnSync(process.execPath, ["--no-env-file", "--no-install", resolve(fixture, "probe.ts"), "combined"], {
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unexpected compiled configuration for combined");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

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
