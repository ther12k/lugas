/**
 * Build the fullstack frontend into `dist/` (or a given directory):
 * bundle `browser.ts` for the browser and copy the SPA shell next to it.
 * The server serves `dist/index.html` as the shell and
 * `dist/browser.js` at `/assets/browser.js`.
 */
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

export async function buildFullstackFrontend(
  distDir: string = join(import.meta.dir, "dist"),
): Promise<{ readonly shell: string; readonly bundle: string; readonly bundleBytes: number }> {
  await mkdir(distDir, { recursive: true });
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "browser.ts")],
    outdir: distDir,
    target: "browser",
    naming: "browser.js",
  });
  if (!result.success) {
    throw new Error(
      `Fullstack browser bundle failed: ${result.logs.map((log) => log.message).join("; ")}`,
    );
  }
  const shell = join(distDir, "index.html");
  await copyFile(join(import.meta.dir, "index.html"), shell);
  const bundle = join(distDir, "browser.js");
  return { shell, bundle, bundleBytes: Bun.file(bundle).size };
}

if (import.meta.main) {
  const built = await buildFullstackFrontend();
  console.log(`Fullstack frontend built: ${built.bundle} (${built.bundleBytes} bytes)`);
}
