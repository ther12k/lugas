import { AOT_BUN_MIN, SUPPORTED_BUN_RANGE, supportsBun } from "../src/internal/bun-version";

const example = Bun.argv[2];
if (example !== "reference-app" && example !== "showcase-rawroute") {
  console.error("Usage: bun run scripts/build-aot-example.ts <reference-app|showcase-rawroute>");
  process.exit(1);
}

// Older Bun binaries can ignore unknown compile flags. Refuse to produce
// a binary rather than silently produce a plain --compile build.
if (!supportsBun(Bun.version, AOT_BUN_MIN)) {
  console.error(`AOT (--aot --trim) requires Bun ${AOT_BUN_MIN} or newer within ${SUPPORTED_BUN_RANGE}; got ${Bun.version}.`);
  process.exit(1);
}

const binary = example === "reference-app" ? "lugas-reference" : "lugas-showcase-rawroute";
const build = Bun.spawn([
  process.execPath, "build", "--compile", "--aot", "--trim",
  "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
  "--outfile", `dist-aot/${binary}`, `examples/${example}/server.ts`,
], { stdout: "inherit", stderr: "inherit" });
process.exit(await build.exited);
