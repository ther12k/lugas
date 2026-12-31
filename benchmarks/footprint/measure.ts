import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { cpus, hostname, loadavg, release, totalmem } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { profiles, type Profile } from "./probe";

const root = resolve(import.meta.dir, "../..");
const rounds = 8;
const childEnv = { LANG: "C", TZ: "UTC", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
const buildOptions = { target: "bun", format: "esm", minify: true, splitting: false, sourcemap: "none" } as const;

export function schedule() {
  return Array.from({ length: rounds }, (_, index) => {
    const offset = index % profiles.length;
    return [...profiles.slice(offset), ...profiles.slice(0, offset)];
  });
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

type ChildResult = { status: number | null; signal: string | null; stdout: string; stderr: string; error?: Error };

export function parseProbe(profile: Profile, result: ChildResult) {
  if (result.error || result.status !== 0 || result.signal || result.stderr !== "") {
    throw new Error(`${profile} probe failed: ${result.error ?? result.signal ?? result.status} ${result.stderr}`);
  }
  const row: unknown = JSON.parse(result.stdout);
  if (!row || typeof row !== "object" || Object.keys(row).length !== 5 || JSON.stringify(row) !== result.stdout.trim() ||
      !("profile" in row) || row.profile !== profile || !("bun" in row) || row.bun !== Bun.version ||
      !("revision" in row) || row.revision !== Bun.revision ||
      !("startupNs" in row) || !positive(row.startupNs) || !("rssBytes" in row) || !positive(row.rssBytes)) {
    throw new Error(`Invalid ${profile} probe output`);
  }
  return { profile, startupNs: row.startupNs, rssBytes: row.rssBytes };
}

export function measureProcess(profile: Profile) {
  const result = spawnSync(process.execPath, ["--no-env-file", "--no-install", "benchmarks/footprint/probe.ts", profile], {
    cwd: root, env: childEnv, encoding: "utf8", timeout: 15_000, killSignal: "SIGKILL",
  });
  return parseProbe(profile, result);
}

type BuildResult = { success: boolean; logs: readonly unknown[]; outputs: readonly (Blob & { kind: string })[] };

export async function readBundle(profile: Profile, result: BuildResult) {
  const [output] = result.outputs;
  if (!result.success || result.logs.length || result.outputs.length !== 1 || output?.kind !== "entry-point" || !positive(output.size)) {
    throw new Error(`Invalid ${profile} bundle: ${result.logs.join("\n")}`);
  }
  return { bytes: output.size, sha256: new Bun.CryptoHasher("sha256").update(await output.arrayBuffer()).digest("hex") };
}

export async function measureBundle(profile: Profile) {
  const entrypoints = [resolve(import.meta.dir, `entries/${profile}.ts`)];
  const build = async () => readBundle(profile, await Bun.build({ ...buildOptions, entrypoints }));
  const first = await build();
  const second = await build();
  if (first.bytes !== second.bytes || first.sha256 !== second.sha256) throw new Error(`Unstable ${profile} bundle`);
  return { profile, ...first };
}

function sameRoot(topLevel: string, checkout: string) {
  if (!isAbsolute(topLevel)) return false;
  if (realpathSync.native(topLevel) === realpathSync.native(checkout)) return true;
  if (process.platform !== "win32") return false;
  const rootInfo = statSync(topLevel, { bigint: true });
  const checkoutInfo = statSync(checkout, { bigint: true });
  return rootInfo.isDirectory() && checkoutInfo.isDirectory() && rootInfo.dev !== 0n && rootInfo.ino !== 0n &&
    rootInfo.dev === checkoutInfo.dev && rootInfo.ino === checkoutInfo.ino;
}

export function cleanHead(checkout: string) {
  const env = { PATH: process.env.PATH, LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: checkout, env, encoding: "utf8" });
  const revParse = (arg: string) => git("rev-parse", arg).replace(process.platform === "win32" ? /\r?\n$/ : /\n$/, "");
  const topLevel = revParse("--show-toplevel");
  if (!sameRoot(topLevel, checkout)) {
    throw new Error(`Footprint capture requires the repository root: ${JSON.stringify({ topLevel, checkout })}`);
  }
  const head = revParse("HEAD");
  if (!/^[0-9a-f]{40}$/.test(head) || git("status", "--porcelain", "--untracked-files=all")) {
    throw new Error("Footprint capture requires a clean committed checkout");
  }
  return head;
}

function inventory() {
  const cpu = execFileSync("lscpu", [], { encoding: "utf8", env: { LC_ALL: "C" } }).match(/^Model name:[ \t]*(.+)$/m)?.[1]?.trim();
  const os = readFileSync("/etc/os-release", "utf8").match(/^PRETTY_NAME="(.+)"$/m)?.[1];
  const host = { hostname: hostname(), os, kernel: release(), arch: process.arch, cpu, cpus: cpus().length, ramBytes: totalmem() };
  if (!host.hostname || !os || !host.kernel || !cpu || cpu.toLowerCase() === "unknown" || !positive(host.cpus) || !positive(host.ramBytes)) {
    throw new Error("Incomplete footprint host inventory");
  }
  return host;
}

async function capture() {
  if (Bun.argv.length !== 2 || Bun.version !== "1.4.0" || !/^[0-9a-f]{40}$/.test(Bun.revision)) {
    throw new Error("Run with Bun 1.4.0 and no arguments");
  }
  const commit = cleanHead(root);
  const host = inventory();
  const started = new Date().toISOString();
  const loadBefore = loadavg();
  const samples = schedule().map(order => order.map(measureProcess));
  const bundles = [];
  for (const profile of profiles) bundles.push(await measureBundle(profile));
  if (cleanHead(root) !== commit) throw new Error("Checkout changed during capture");
  return {
    protocol: "footprint-v1", commit, host, bun: Bun.version, revision: Bun.revision,
    started, finished: new Date().toISOString(), loadBefore, loadAfter: loadavg(),
    childEnv, buildOptions, samples, bundles,
  };
}

if (import.meta.main) console.log(JSON.stringify(await capture(), null, 2));
