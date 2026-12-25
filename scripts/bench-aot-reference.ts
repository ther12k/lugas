#!/usr/bin/env bun
/**
 * Honest local measurement for the reference-app AOT slice: binary size,
 * cold-ish startup (spawn -> first GET /health 200), and resident memory
 * after that first response, for each compiled variant present in
 * dist-aot/ plus the JIT baseline (`bun run examples/reference-app/server.ts`
 * under the same Bun that runs this script).
 *
 * Variants are measured interleaved round-robin so page-cache warm-up does
 * not systematically favour whichever runs last. Numbers are host-specific:
 * the header line labels OS/arch/CPU/Bun version, and results must be
 * quoted with that label (AGENTS.md: no performance claims without
 * reproducible evidence). This script only prints; it commits nothing.
 *
 * Build the variants first, e.g.:
 *   bun build --compile --outfile dist-aot/ref-plain examples/reference-app/server.ts
 *   bun build --compile --aot --outfile dist-aot/ref-aot examples/reference-app/server.ts
 *   bun run example:reference:aot   # writes dist-aot/lugas-reference (aot+trim)
 * Then:
 *   bun run example:reference:aot:bench [--rounds N]
 */
import { cpus, platform, arch, release } from "node:os";

type Variant = {
  readonly name: string;
  readonly command: readonly string[];
  readonly sizeBytes: number | null;
};

type Sample = { readonly startupMs: number; readonly rssMiB: number | null };

const roundsArg = Bun.argv.indexOf("--rounds");
const rounds = roundsArg >= 0 ? Number(Bun.argv[roundsArg + 1] ?? 7) : 7;
if (!Number.isInteger(rounds) || rounds < 1 || rounds > 50) {
  console.error("--rounds must be an integer between 1 and 50");
  process.exit(1);
}

async function fileSize(path: string): Promise<number | null> {
  const file = Bun.file(path);
  return (await file.exists()) ? file.size : null;
}

async function rssMiB(pid: number): Promise<number | null> {
  if (platform() !== "linux") return null;
  try {
    const status = await Bun.file(`/proc/${pid}/status`).text();
    const match = /VmRSS:\s+(\d+)\s+kB/.exec(status);
    return match?.[1] === undefined ? null : Number(match[1]) / 1024;
  } catch {
    return null;
  }
}

async function measureOnce(variant: Variant): Promise<Sample> {
  const started = performance.now();
  const proc = Bun.spawn([...variant.command], {
    env: { ...process.env, PORT: "0", HOST: undefined },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  try {
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let baseUrl = "";
    const deadline = Date.now() + 15_000;
    while (baseUrl === "" && Date.now() < deadline) {
      // Race the read against the deadline: a child that never prints
      // must fail bounded, not hang the benchmark (finally kills it).
      const chunk = await Promise.race([
        reader.read(),
        Bun.sleep(deadline - Date.now()).then(() => null),
      ]);
      if (chunk === null || chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const match = /listening on (http:\/\/\S+)/.exec(buffer);
      if (match?.[1] !== undefined) baseUrl = match[1].replace(/\/?$/, "/");
    }
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
    if (baseUrl === "") throw new Error(`${variant.name}: no listening URL announced within 15s`);
    const health = await fetch(`${baseUrl}health`, { signal: AbortSignal.timeout(10_000) });
    if (health.status !== 200) throw new Error(`${variant.name}: /health ${health.status}`);
    await health.text();
    const startupMs = performance.now() - started;
    return { startupMs, rssMiB: await rssMiB(proc.pid) };
  } finally {
    proc.kill("SIGTERM");
    await Promise.race([proc.exited, Bun.sleep(5_000).then(() => proc.kill("SIGKILL"))]);
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

async function main(): Promise<void> {
  const candidates: Variant[] = [
    { name: "jit (bun run server.ts)", command: [process.execPath, "run", "examples/reference-app/server.ts"], sizeBytes: null },
    { name: "compile (plain)", command: ["dist-aot/ref-plain"], sizeBytes: await fileSize("dist-aot/ref-plain") },
    { name: "compile --aot", command: ["dist-aot/ref-aot"], sizeBytes: await fileSize("dist-aot/ref-aot") },
    { name: "compile --aot --trim", command: ["dist-aot/lugas-reference"], sizeBytes: await fileSize("dist-aot/lugas-reference") },
  ];
  const variants = candidates.filter(
    (variant) => variant.sizeBytes !== null || variant.name.startsWith("jit"),
  );
  if (variants.length < 2) {
    console.error("No compiled variant found in dist-aot/. Build one first: bun run example:reference:aot");
    process.exit(1);
  }

  const cpu = cpus()[0]?.model ?? "unknown CPU";
  console.log(
    `host: ${platform()} ${release()} ${arch()} · ${cpu} · ${cpus().length} logical CPUs · Bun ${Bun.version} · rounds ${rounds} interleaved`,
  );
  console.log("startup = spawn -> first GET /health 200; rss = VmRSS right after that response (Linux only)");

  const samples = new Map<string, Sample[]>(variants.map((variant) => [variant.name, []]));
  for (let round = 0; round < rounds; round += 1) {
    for (const variant of variants) {
      samples.get(variant.name)?.push(await measureOnce(variant));
    }
  }

  console.log("\n| variant | binary size | startup median (min) | RSS median |");
  console.log("| --- | ---: | ---: | ---: |");
  for (const variant of variants) {
    const rows = samples.get(variant.name) ?? [];
    const startups = rows.map((row) => row.startupMs);
    const rssValues = rows.flatMap((row) => (row.rssMiB === null ? [] : [row.rssMiB]));
    const size = variant.sizeBytes === null ? "—" : `${(variant.sizeBytes / 1_000_000).toFixed(1)} MB`;
    const rss = rssValues.length === 0 ? "n/a" : `${median(rssValues).toFixed(1)} MiB`;
    console.log(
      `| ${variant.name} | ${size} | ${median(startups).toFixed(0)} ms (${Math.min(...startups).toFixed(0)} ms) | ${rss} |`,
    );
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
