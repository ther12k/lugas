import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureRehearsalCommand, packRehearsalTarball } from "../../scripts/release/rehearsal-pack";

const expected = { name: "rehearsal-fixture", version: "0.1.0-beta.9", filename: "rehearsal-fixture-0.1.0-beta.9.tgz" };
const files = ["README.md", "package.json"];
const success = { code: 0, stdout: "", stderr: "" };

let stage: string;
let sourcePkg: string;

beforeEach(() => {
  stage = mkdtempSync(join(tmpdir(), "lugas-pack-test-"));
  sourcePkg = join(stage, "package");
  mkdirSync(sourcePkg);
  writeManifest(expected.version);
  writeFileSync(join(sourcePkg, "README.md"), "Local rehearsal fixture\n");
});

afterEach(() => rmSync(stage, { recursive: true, force: true }));

function writeManifest(version: string) {
  writeFileSync(join(sourcePkg, "package.json"), JSON.stringify({ name: expected.name, version }));
}

function run(argv: string[], cwd: string) {
  return captureRehearsalCommand(argv, cwd, stage);
}

function writeTarball(path: string) {
  const result = run(["tar", "-czf", path, ...files.map((file) => `package/${file}`)], stage);
  if (result.code !== 0) throw new Error(result.stderr);
}

function withPack(
  pack: (destination: string) => ReturnType<typeof run>,
) {
  return packRehearsalTarball(sourcePkg, stage, expected, (argv, cwd) => {
    if (argv[0] !== "npm") return run(argv, cwd);
    expect(argv.slice(0, 4)).toEqual(["npm", "pack", "--json", "--pack-destination"]);
    expect(cwd).toBe(sourcePkg);
    const destination = argv[4]!;
    expect(readdirSync(destination)).toEqual([]);
    return pack(destination);
  });
}

test("file capture preserves Node stdout, stderr and failure status independently", () => {
  expect(run(["node", "-e", "console.log('out'); console.error('err'); process.exitCode = 23"], stage))
    .toEqual({ code: 23, stdout: "out\n", stderr: "err\n" });
  expect(readdirSync(stage)).toEqual(["package"]);
});

test("real offline npm pack JSON agrees with the fresh archive", () => {
  const packed = packRehearsalTarball(sourcePkg, stage, expected, (argv, cwd) => run(
    argv[0] === "npm" ? [...argv, "--offline", "--cache", join(stage, "npm-cache")] : argv, cwd,
  ));
  expect(packed.files).toEqual(files);
  expect(packed.usedArchiveFallback).toBe(false);
});

describe("npm pack fallback and refusals", () => {
  test.each(["", "[{", "unexpected stdout notice\n"])("uses verified tar entries when stdout is %j", (stdout) => {
    const packed = withPack((destination) => {
      writeTarball(join(destination, expected.filename));
      return { ...success, stdout, stderr: "warning on a separate stream\n" };
    });
    expect(packed.files).toEqual(files);
    expect(packed.usedArchiveFallback).toBe(true);
  });

  test("refuses a nonzero pack even if it wrote an otherwise usable tarball", () => {
    expect(() => withPack((destination) => {
      writeTarball(join(destination, expected.filename));
      return { code: 17, stdout: "not a diagnostic", stderr: "npm error" };
    })).toThrow("npm pack exited 17: npm error");
  });

  test("refuses a missing fresh pack even when a stale one exists in the source package", () => {
    writeTarball(join(sourcePkg, expected.filename));
    expect(() => withPack(() => success)).toThrow("found []");
  });

  test("refuses a wrong or ambiguous filename rather than picking a tarball", () => {
    expect(() => withPack((destination) => {
      writeTarball(join(destination, "other.tgz"));
      return success;
    })).toThrow('found ["other.tgz"]');
    expect(() => withPack((destination) => {
      writeTarball(join(destination, expected.filename));
      copyFileSync(join(destination, expected.filename), join(destination, "other.tgz"));
      return success;
    })).toThrow("Expected exactly one fresh");
  });

  test("refuses to follow a tarball symlink", () => {
    const stale = join(sourcePkg, expected.filename);
    writeTarball(stale);
    expect(() => withPack((destination) => {
      symlinkSync(stale, join(destination, expected.filename));
      return success;
    })).toThrow("not a nonempty, unshared regular file");
  });

  test("refuses corrupt archives and a candidate identity mismatch", () => {
    expect(() => withPack((destination) => {
      writeFileSync(join(destination, expected.filename), "not a tarball");
      return success;
    })).toThrow("Cannot list npm tarball");
    writeManifest("0.0.0");
    expect(() => withPack((destination) => {
      writeTarball(join(destination, expected.filename));
      return success;
    })).toThrow(`manifest does not match ${expected.name}@${expected.version}`);
  });

  test.each([
    { stdout: "null", error: "JSON must report exactly one" },
    { stdout: JSON.stringify([{ filename: "../other.tgz" }]), error: "JSON must report exactly one" },
    { stdout: JSON.stringify([{ filename: expected.filename, files: [{ path: "package.json" }] }]), error: "JSON file list disagrees" },
  ])("rejects parseable but conflicting pack JSON: $stdout", ({ stdout, error }) => {
    expect(() => withPack((destination) => {
      writeTarball(join(destination, expected.filename));
      return { ...success, stdout };
    })).toThrow(error);
  });
});
