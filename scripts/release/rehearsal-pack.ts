import { closeSync, lstatSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export type StagedPkg = {
  name: string;
  version: string;
  exports: { "./client": { browser?: string } };
  private?: boolean;
  scripts: Record<string, string>;
  publishConfig?: { access: string };
  bin?: Record<string, string>;
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

export function readReleaseManifest(path: string, version: string): StagedPkg {
  const pkg = JSON.parse(readFileSync(path, "utf8")) as StagedPkg;
  pkg.version = version;
  delete pkg.exports["./client"].browser;
  delete pkg.scripts["release:package:rehearse"];
  delete pkg.private;
  pkg.publishConfig = { access: "public" };
  pkg.bin = { lugas: "./dist/cli/main.js" };
  return pkg;
}

export function captureRehearsalCommand(argv: string[], cwd: string, stage: string) {
  // Node children (including npm) can exit successfully with empty Bun pipes.
  // Give each stream a regular file so output survives and stderr stays separate.
  const capture = mkdtempSync(join(stage, "capture-"));
  const stdoutPath = join(capture, "stdout");
  const stderrPath = join(capture, "stderr");
  let stdout: number | undefined;
  let stderr: number | undefined;
  try {
    stdout = openSync(stdoutPath, "wx");
    stderr = openSync(stderrPath, "wx");
    const result = Bun.spawnSync(argv, { cwd, stdin: "ignore", stdout, stderr });
    return {
      code: result.success ? 0 : result.exitCode || 1,
      stdout: readFileSync(stdoutPath, "utf8"),
      stderr: readFileSync(stderrPath, "utf8"),
    };
  } finally {
    if (stderr !== undefined) closeSync(stderr);
    if (stdout !== undefined) closeSync(stdout);
    rmSync(capture, { recursive: true, force: true });
  }
}

type CommandRunner = (argv: string[], cwd: string) => ReturnType<typeof captureRehearsalCommand>;

function parseJson(text: string): { json: unknown } | null {
  try {
    return { json: JSON.parse(text) };
  } catch {
    return null;
  }
}

function archiveFiles(stdout: string): string[] {
  const paths = stdout.replace(/\r?\n$/, "").split(/\r?\n/).map((entry) => {
    if (!entry.startsWith("package/")) throw new Error(`Unexpected npm tarball entry: ${JSON.stringify(entry)}.`);
    const path = entry.slice("package/".length);
    if (/[\\\x00-\x1f\x7f]/.test(path) || path.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error(`Invalid npm tarball path: ${JSON.stringify(path)}.`);
    }
    return path;
  });
  if (new Set(paths).size !== paths.length) throw new Error("Duplicate paths in npm tarball.");
  if (!paths.includes("package.json")) throw new Error("npm tarball is missing package/package.json.");
  return paths.sort();
}

export function packRehearsalTarball(
  stagePkg: string,
  stage: string,
  expected: { filename: string; name: string; version: string },
  run: CommandRunner,
) {
  const destination = mkdtempSync(join(stage, "pack-"));
  const pack = run(["npm", "pack", "--json", "--pack-destination", destination], stagePkg);
  if (pack.code !== 0) {
    throw new Error(`npm pack exited ${pack.code}: ${pack.stderr.trim().slice(0, 300) || "(no stderr)"}`);
  }

  // Only this invocation can populate the fresh destination. Never pick a
  // filename from stdout or fall back to a stale pack in the source tree.
  const entries = readdirSync(destination);
  if (entries.length !== 1 || entries[0] !== expected.filename) {
    throw new Error(`Expected exactly one fresh ${expected.filename} from npm pack; found ${JSON.stringify(entries)}.`);
  }
  const source = join(destination, expected.filename);
  const info = lstatSync(source);
  if (!info.isFile() || info.nlink !== 1 || info.size === 0) {
    throw new Error(`Packed ${expected.filename} is not a nonempty, unshared regular file.`);
  }

  const list = run(["tar", "-tzf", source], stagePkg);
  if (list.code !== 0) throw new Error(`Cannot list npm tarball: ${list.stderr.trim().slice(0, 300)}`);
  const files = archiveFiles(list.stdout);
  const manifest = run(["tar", "-xOzf", source, "package/package.json"], stagePkg);
  if (manifest.code !== 0) throw new Error(`Cannot read npm tarball manifest: ${manifest.stderr.trim().slice(0, 300)}`);
  const metadata = parseJson(manifest.stdout)?.json as { name?: unknown; version?: unknown } | null | undefined;
  if (metadata?.name !== expected.name || metadata.version !== expected.version) {
    throw new Error(`npm tarball manifest does not match ${expected.name}@${expected.version}.`);
  }

  // Empty, truncated or noisy stdout cannot provide a report. A parseable
  // report, however, must agree with the verified archive.
  const report = parseJson(pack.stdout);
  if (report) {
    const json = report.json;
    if (!Array.isArray(json) || json.length !== 1 || json[0]?.filename !== expected.filename) {
      throw new Error(`npm pack JSON must report exactly one ${expected.filename}.`);
    }
    const reportedFiles: unknown = json[0].files;
    const reportedPaths: unknown[] = Array.isArray(reportedFiles) ? reportedFiles.map((entry) => entry?.path) : [];
    if (reportedPaths.length !== files.length || !reportedPaths.every((path) => typeof path === "string") ||
      reportedPaths.sort().some((path, i) => path !== files[i])) {
      throw new Error("npm pack JSON file list disagrees with the tarball.");
    }
  }

  return { source, files, usedArchiveFallback: report === null };
}
