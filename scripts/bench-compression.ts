/**
 * Paired compression bench (ADR-0033 amendment): identity vs gzip vs
 * brotli q5 on realistic dynamic payloads. Codecs interleaved with
 * rotating order per round, elapsed-time median reported, host-labelled — evidence for the brotli quality choice, not a
 * marketing claim. Run: bun run scripts/bench-compression.ts
 */
import { brotliCompressSync, constants } from "node:zlib";
import { cpus } from "node:os";

function jsonPayload(rows: number): Uint8Array<ArrayBuffer> {
  const items = Array.from({ length: rows }, (_, i) => ({
    id: i,
    name: `item-${i}-${(i * 2654435761) % 100000}`,
    email: `user${i}@example-${i % 37}.com`,
    score: ((i * 7919) % 1000) / 10,
    tags: ["alpha", "beta", `group-${i % 13}`],
    active: i % 3 !== 0,
  }));
  return new Uint8Array(new TextEncoder().encode(JSON.stringify({ items, total: rows })));
}

function htmlPayload(): Uint8Array<ArrayBuffer> {
  const rows = Array.from(
    { length: 200 },
    (_, i) => `<tr><td>${i}</td><td>Product ${i}</td><td class="price">Rp${(i * 137) % 90000}</td><td>${i % 2 ? "in stock" : "preorder"}</td></tr>`,
  ).join("\n");
  return new Uint8Array(new TextEncoder().encode(`<!doctype html><html><body><table>${rows}</table></body></html>`));
}

const CODECS: Record<string, (b: Uint8Array<ArrayBuffer>) => Uint8Array> = {
  gzip: (b) => Bun.gzipSync(b),
  "br-q4": (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }),
  "br-q5": (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }),
  "br-q11": (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }),
};

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

console.log(`host: ${cpus()[0]?.model ?? "unknown"} x${cpus().length}, bun ${Bun.version}`);
for (const [name, payload] of [
  ["json-100rows", jsonPayload(100)],
  ["json-1000rows", jsonPayload(1000)],
  ["html-table", htmlPayload()],
] as const) {
  console.log(`\n${name}: identity ${payload.byteLength} B`);
  const entries = Object.entries(CODECS);
  const times = new Map(entries.map(([codec]) => [codec, [] as number[]]));
  const sizes = new Map<string, number>();
  for (let round = 0; round < 15; round++) {
    // Rotate codec order each round so no codec systematically runs first
    // (warm cache) or last (thermal/GC drift) — paired interleaving.
    const rotated = entries.map((_, i) => entries[(i + round) % entries.length]!);
    for (const [codec, fn] of rotated) {
      const t = performance.now();
      sizes.set(codec, fn(payload).byteLength);
      times.get(codec)!.push(performance.now() - t);
    }
  }
  for (const [codec] of entries) {
    const size = sizes.get(codec)!;
    console.log(
      `  ${codec.padEnd(7)} ${String(size).padStart(7)} B  ${(100 * (1 - size / payload.byteLength)).toFixed(1)}% smaller  elapsed median ${median(times.get(codec)!).toFixed(3)} ms`,
    );
  }
}
