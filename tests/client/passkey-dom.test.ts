/**
 * Real lib.dom assignability (Dot P2, S43): compile a consumer fixture
 * against TypeScript's actual DOM lib — not a hand-declared substitute —
 * passing both helper outputs to navigator.credentials.create/get with
 * exactOptionalPropertyTypes and no casts. The repo tsconfig stays
 * DOM-free; the fixture gets its own config in a temp dir.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");
const TSC = join(ROOT, "node_modules", "typescript", "bin", "tsc");
const cleanupDirs: string[] = [];

afterAll(() => {
  for (const dir of cleanupDirs) rmSync(dir, { recursive: true, force: true });
});

describe("passkey client DOM assignability", () => {
  test("outputs pass to navigator.credentials under lib.dom, no casts", () => {
    const dir = mkdtempSync(join(tmpdir(), "lugas-passkey-dom-"));
    cleanupDirs.push(dir);
    mkdirSync(join(dir, "src", "client"), { recursive: true });
    mkdirSync(join(dir, "src", "core"), { recursive: true });
    cpSync(
      join(ROOT, "src", "client", "passkey.ts"),
      join(dir, "src", "client", "passkey.ts"),
    );
    cpSync(
      join(ROOT, "src", "core", "passkey.ts"),
      join(dir, "src", "core", "passkey.ts"),
    );
    writeFileSync(join(dir, "consumer.ts"), `
import {
  passkeyAuthenticationOptions,
  passkeyRegistrationOptions,
} from "./src/client/passkey";

export async function ceremony(optionsJson: unknown): Promise<void> {
  await navigator.credentials.create({
    publicKey: passkeyRegistrationOptions(optionsJson),
  });
  await navigator.credentials.get({
    publicKey: passkeyAuthenticationOptions(optionsJson),
  });
}
`);
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({
      compilerOptions: {
        target: "esnext",
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["esnext", "dom"],
        strict: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        verbatimModuleSyntax: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ["consumer.ts"],
    }));
    const result = Bun.spawnSync(
      [process.execPath, TSC, "-p", join(dir, "tsconfig.json")],
      { cwd: dir, stdout: "pipe", stderr: "pipe" },
    );
    const output = `${new TextDecoder().decode(result.stdout)}\n${
      new TextDecoder().decode(result.stderr)
    }`;
    expect({ exit: result.exitCode, output }).toEqual({ exit: 0, output: "\n" });
  });
});
