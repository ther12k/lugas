import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dir, "../../..");
const consumer = mkdtempSync(join(tmpdir(), "lugas-git-client-"));
const dependency = join(consumer, "node_modules/lugas");
const vite = process.env["VITE_BIN"] ?? Bun.which("vite");

beforeAll(() => {
  mkdirSync(dependency, { recursive: true });
  cpSync(join(root, "package.json"), join(dependency, "package.json"));
  cpSync(join(root, "src"), join(dependency, "src"), { recursive: true });
  writeFileSync(join(consumer, "index.html"), '<script type="module" src="/main.ts"></script>');
  writeFileSync(join(consumer, "main.ts"), `import { createClient } from "lugas/client";
const client = createClient({ baseUrl: "https://example.test" });
if (typeof client.get !== "function") throw new Error("bad client");
console.log("VITE-CLIENT-OK");`);
});

afterAll(() => rmSync(consumer, { recursive: true, force: true }));

test("browser ESM resolves the git client without Bun, dist or build", () => {
  const resolved = execFileSync("node", [
    "--conditions=browser", "--input-type=module", "-e", 'console.log(import.meta.resolve("lugas/client"))',
  ], { cwd: consumer, encoding: "utf8" });
  expect(resolved.trim()).toBe(pathToFileURL(join(dependency, "src/client/index.ts")).href);
});

test("TypeScript resolves the git client with the documented Bun condition", () => {
  execFileSync(process.execPath, [
    join(root, "node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--skipLibCheck",
    "--target", "esnext", "--module", "esnext", "--moduleResolution", "bundler", "--customConditions", "bun",
    "--lib", "esnext", "--typeRoots", join(root, "node_modules/@types"), "--types", "bun", "main.ts",
  ], { cwd: consumer, stdio: "pipe" });
}, 30_000);

test.skipIf(!vite)("Vite bundles the git client with default browser conditions", () => {
  execFileSync(vite!, ["build"], { cwd: consumer, stdio: "pipe" });
  const assets = join(consumer, "dist/assets");
  const bundle = readdirSync(assets).filter(name => name.endsWith(".js"))
    .map(name => readFileSync(join(assets, name), "utf8")).join("\n");
  expect(bundle).toContain("VITE-CLIENT-OK");
  expect(bundle).not.toMatch(/lugas\/client|\bBun\b|\b(?:node|bun):/);
}, 30_000);
