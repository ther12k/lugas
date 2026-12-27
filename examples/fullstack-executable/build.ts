/**
 * Build the executable frontend: bundle `browser.ts` for the browser
 * with a content-hashed filename, then stamp that exact URL into the
 * SPA shell. The hashed name is what makes
 * `cache-control: public, max-age=31536000, immutable` honest — new
 * bytes always get a new URL, and the shell (no-cache) points at it.
 *
 * Output goes to the given directory (tests use a temp dir; the AOT
 * build uses `dist-aot/fullstack-executable-frontend/`, gitignored via
 * `dist-aot/`). Nothing here is committed build output.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

export type BuiltFrontend = {
  readonly shellPath: string;
  readonly assetPath: string;
  readonly assetUrlPath: string;
  readonly assetBytes: number;
  readonly shellBytes: number;
};

const ASSET_PLACEHOLDER = "__LUGAS_ASSET_PATH__";
const HASHED_ASSET_RE = /^browser-[A-Za-z0-9_-]+\.js$/;

export async function buildExecutableFrontend(outDir: string): Promise<BuiltFrontend> {
  await mkdir(outDir, { recursive: true });
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "browser.ts")],
    outdir: outDir,
    target: "browser",
    minify: true,
    naming: "browser-[hash].js",
  });
  if (!result.success || result.outputs.length !== 1) {
    throw new Error(
      `Executable browser bundle failed: ${result.logs.map((log) => log.message).join("; ")}`,
    );
  }
  const assetPath = result.outputs[0]!.path;
  const assetFile = basename(assetPath);
  if (!HASHED_ASSET_RE.test(assetFile)) {
    throw new Error(`Expected a content-hashed bundle name, got ${assetFile}`);
  }
  const assetUrlPath = `/assets/${assetFile}`;

  const template = await readFile(join(import.meta.dir, "index.html"), "utf8");
  if (!template.includes(ASSET_PLACEHOLDER)) {
    throw new Error(`index.html is missing the ${ASSET_PLACEHOLDER} placeholder`);
  }
  const shell = template.replaceAll(ASSET_PLACEHOLDER, assetUrlPath);
  const shellPath = join(outDir, "index.html");
  await writeFile(shellPath, shell);

  return {
    shellPath,
    assetPath,
    assetUrlPath,
    assetBytes: Bun.file(assetPath).size,
    shellBytes: Bun.file(shellPath).size,
  };
}

if (import.meta.main) {
  const outDir = Bun.argv[2] ?? join(import.meta.dir, "dist");
  const built = await buildExecutableFrontend(outDir);
  console.log(
    `Executable frontend built: ${built.assetUrlPath} (${built.assetBytes} bytes), ` +
      `shell ${built.shellPath} (${built.shellBytes} bytes)`,
  );
}
