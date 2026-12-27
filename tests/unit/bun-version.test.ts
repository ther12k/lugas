import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertSupportedBunVersion } from "../../scripts/check-bun-version";

for (const version of ["1.4.0", "1.4.5", "1.5.0", "1.5.7"]) {
  test(`accepts stable Bun ${version}`, () => {
    expect(() => assertSupportedBunVersion(version)).not.toThrow();
  });
}

for (const version of [
  "1.3.99", "1.6.0", "2.0.0", "1.5.0-canary.1", "1.4.1+build.1",
  "1.5", "1.4.", "1.5.foo", "1.5.0.0", "1.5.01", " 1.5.0", "1.5.0\n", "",
]) {
  test(`rejects Bun version ${JSON.stringify(version)}`, () => {
    expect(() => assertSupportedBunVersion(version)).toThrow("stable Bun >=1.4.0 <1.6.0");
  });
}

for (const example of ["reference-app", "showcase-rawroute"]) {
  test.skipIf(!Bun.version.startsWith("1.4."))(`${example} AOT rejects Bun 1.4 before compiling`, () => {
    const cwd = mkdtempSync(join(tmpdir(), "lugas-aot-floor-"));
    try {
      const script = resolve(import.meta.dir, "../../scripts/build-aot-example.ts");
      const proc = Bun.spawnSync([process.execPath, "run", script, example], { cwd, stderr: "pipe" });
      expect(proc.exitCode).toBe(1);
      expect(new TextDecoder().decode(proc.stderr)).toContain("AOT (--aot --trim) requires Bun 1.5.0");
      expect(existsSync(join(cwd, "dist-aot"))).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
}
