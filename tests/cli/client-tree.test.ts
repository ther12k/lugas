/**
 * client-tree descriptor generation (ADR-0041, issue #524): manifest is the
 * single declaration; the generated descriptor is checked-in bytes with a
 * --check drift gate. Bare lugas any-method rows expand to contract ALL;
 * native/websocket rows skip; a representable explicit GET row derives
 * the #523 HEAD-from-GET leaf.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { generateClientTreeDescriptor } from "../../src/cli/client-tree";
import { app as referenceApp } from "../../examples/reference-app/app";

const ROOT = resolve(import.meta.dir, "../..");

type Row = {
  method: string;
  path: string;
  kind?: "native" | "lugas" | undefined;
  transport?: "websocket" | undefined;
};

function manifest(routes: Row[]): string {
  return JSON.stringify({
    format: "lugas-manifest-v1",
    frameworkVersion: "0.0.0",
    bunCompatibility: "bun@1.5.0",
    modules: [],
    routes: routes.map((row) => {
      const { kind, ...route } = row;
      return {
        ...route,
        module: null,
        ...("kind" in row ? (kind === undefined ? {} : { kind }) : { kind: "lugas" }),
        validates: [],
        guards: [],
      };
    }),
  });
}

describe("generateClientTreeDescriptor()", () => {
  test("deterministic: paths sorted, verbs canonical, duplicates deduped", () => {
    const generation = generateClientTreeDescriptor(
      manifest([
        { method: "PATCH", path: "/notes/:id" },
        { method: "POST", path: "/notes" },
        { method: "GET", path: "/notes" },
        { method: "GET", path: "/health" },
        { method: "GET", path: "/notes" },
        { method: "DELETE", path: "/notes/:id" },
        { method: "GET", path: "/notes/:id" },
      ]),
    );
    expect(generation.descriptor).toEqual({
      "/health": ["get", "head"],
      "/notes": ["get", "post", "head"],
      "/notes/:id": ["get", "patch", "delete", "head"],
    });
    expect(generation.skipped).toEqual([]);
    expect(generation.source).toContain("export const generatedRouteTreeDescriptor = {");
    expect(generation.source).toContain('"/notes": ["get", "post", "head"],');
    expect(generation.source.endsWith("} as const;\n\nexport type GeneratedRouteTreeDescriptor = typeof generatedRouteTreeDescriptor;\n")).toBe(true);
  });

  test("--only selects a subset and ignores unselected unrepresentable rows", () => {
    const generation = generateClientTreeDescriptor(
      manifest([
        { method: "GET", path: "/health" },
        { method: "*", path: "/files/*", kind: "native" },
        { method: "GET", path: "/get" },
      ]),
      { only: ["/health"], strict: true },
    );
    expect(generation.descriptor).toEqual({ "/health": ["get", "head"] });
    expect(generation.skipped).toEqual([]);
  });

  test("HEAD-from-GET derivation: explicit HEAD dedupes, HEAD/POST-only derive nothing", () => {
    const generation = generateClientTreeDescriptor(
      manifest([
        { method: "GET", path: "/explicit-head" },
        { method: "HEAD", path: "/explicit-head" },
        { method: "HEAD", path: "/head-only" },
        { method: "POST", path: "/post-only" },
        { method: "GET", path: "/get-plus-any" },
        { method: "*", path: "/get-plus-any" },
      ]),
    );
    expect(generation.descriptor).toEqual({
      "/explicit-head": ["get", "head"],
      // Bare lugas descriptor beside explicit GET: contract ALL fills
      // every verb slot.
      "/get-plus-any": ["get", "post", "put", "patch", "delete", "head", "options"],
      "/head-only": ["head"],
      "/post-only": ["post"],
    });
    expect(generation.skipped).toEqual([]);
  });

  test("deriveHead: false emits explicit rows only and records the mode in the bytes", () => {
    const json = manifest([
      { method: "GET", path: "/health" },
      { method: "HEAD", path: "/explicit" },
      { method: "GET", path: "/explicit" },
    ]);
    const generation = generateClientTreeDescriptor(json, { deriveHead: false });
    expect(generation.descriptor).toEqual({
      "/explicit": ["get", "head"],
      "/health": ["get"],
    });
    expect(generation.source).toContain(
      "// Derived HEAD-from-GET leaves disabled (--no-derived-head): explicit rows only.",
    );
    // Mode is part of the checked bytes: default generation differs.
    expect(generateClientTreeDescriptor(json).source).not.toBe(generation.source);
  });

  test("bare lugas ALL expands; native, websocket and legacy any-method rows skip", () => {
    const generation = generateClientTreeDescriptor(
      manifest([
        { method: "*", path: "/bare-all" },
        { method: "*", path: "/native", kind: "native" },
        { method: "*", path: "/legacy", kind: undefined },
        { method: "GET", path: "/echo", transport: "websocket" },
        { method: "*", path: "/socket", transport: "websocket" },
        { method: "GET", path: "/health" },
      ]),
    );
    expect(generation.descriptor).toEqual({
      "/bare-all": ["get", "post", "put", "patch", "delete", "head", "options"],
      "/health": ["get", "head"],
    });
    expect(generation.skipped.map((row) => `${row.method} ${row.path}`)).toEqual([
      "GET /echo",
      "* /legacy",
      "* /native",
      "* /socket",
    ]);
    expect(generation.skipped.find((row) => row.path === "/echo")?.reason).toContain("websocket");
    // ALL expansion is explicit contract truth, not derived HEAD: the
    // explicit-only mode keeps every verb.
    expect(
      generateClientTreeDescriptor(manifest([{ method: "*", path: "/bare-all" }]), {
        deriveHead: false,
      }).descriptor,
    ).toEqual({ "/bare-all": ["get", "post", "put", "patch", "delete", "head", "options"] });
    // Unknown kind/transport values fail closed instead of guessing.
    expect(() =>
      generateClientTreeDescriptor(
        JSON.stringify({
          format: "lugas-manifest-v1",
          routes: [{ method: "*", path: "/x", kind: "other" }],
        }),
      ),
    ).toThrow(/kind must be/);
    expect(() =>
      generateClientTreeDescriptor(
        JSON.stringify({
          format: "lugas-manifest-v1",
          routes: [{ method: "GET", path: "/x", kind: "lugas", transport: "sse" }],
        }),
      ),
    ).toThrow(/transport must be/);
  });

  test("any-method, wildcard, reserved, then-param and bad-param rows skip with reasons", () => {
    const generation = generateClientTreeDescriptor(
      manifest([
        { method: "GET", path: "/health" },
        { method: "*", path: "/bare", kind: "native" },
        { method: "GET", path: "/files/*/meta" },
        { method: "GET", path: "/get" },
        { method: "GET", path: "/then/:id" },
        { method: "GET", path: "/x/:not-a-name" },
        { method: "TRACE", path: "/trace" },
      ]),
    );
    expect(generation.descriptor).toEqual({ "/health": ["get", "head"] });
    expect(generation.skipped.map((row) => `${row.method} ${row.path}`)).toEqual([
      "* /bare",
      "GET /files/*/meta",
      "GET /get",
      "GET /then/:id",
      "TRACE /trace",
      "GET /x/:not-a-name",
    ]);
    // Skipped identity is part of the checked bytes: adding one is drift.
    expect(generation.source).toContain("Skipped unrepresentable routes:");
    expect(generation.source).toContain("/bare");
  });

  test("final wildcard rows generate; non-final and embedded skip (#523)", () => {
    const generation = generateClientTreeDescriptor(
      manifest([
        { method: "GET", path: "/files/*" },
        { method: "GET", path: "/a/*/b" },
        { method: "GET", path: "/a/b*" },
      ]),
    );
    expect(generation.descriptor).toEqual({ "/files/*": ["get", "head"] });
    expect(generation.skipped.map((row) => `${row.method} ${row.path}`)).toEqual([
      "GET /a/*/b",
      "GET /a/b*",
    ]);
  });

  test("--strict fails on any skipped row in scope", () => {
    expect(() =>
      generateClientTreeDescriptor(
        manifest([
          { method: "GET", path: "/health" },
          { method: "*", path: "/bare", kind: "native" },
        ]),
        { strict: true },
      ),
    ).toThrow(/--strict: 1 unrepresentable/);
  });

  test("--only unknown path and --only unrepresentable path fail closed", () => {
    const json = manifest([
      { method: "GET", path: "/health" },
      { method: "*", path: "/bare", kind: "native" },
    ]);
    expect(() => generateClientTreeDescriptor(json, { only: ["/nope"] })).toThrow(/not in the manifest/);
    expect(() => generateClientTreeDescriptor(json, { only: ["/bare"] })).toThrow(/no representable/);
    expect(() => generateClientTreeDescriptor(json, { only: [] })).toThrow(/at least one path/);
  });

  test("conflicting param siblings fail naming both paths", () => {
    expect(() =>
      generateClientTreeDescriptor(
        manifest([
          { method: "GET", path: "/a/:id" },
          { method: "GET", path: "/a/:slug/b" },
        ]),
      ),
    ).toThrow(/conflicting param siblings ':id' \(\/a\/:id\) and ':slug' \(\/a\/:slug\/b\)/);
  });

  test("U+2028/U+2029 in skipped paths cannot break the generated module", () => {
    const generation = generateClientTreeDescriptor(
      manifest([
        { method: "GET", path: "/ok" },
        { method: "*", path: "/bad\u2028a", kind: "native" },
        { method: "*", path: "/bad\u2029b", kind: "native" },
      ]),
    );
    expect(generation.source).not.toContain("\u2028");
    expect(generation.source).not.toContain("\u2029");
    // The generated module must transpile.
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    expect(() => transpiler.transformSync(generation.source)).not.toThrow();
  });

  test("invalid manifests and empty results fail closed", () => {
    expect(() => generateClientTreeDescriptor("not json")).toThrow(/not valid JSON/);
    expect(() => generateClientTreeDescriptor("{}")).toThrow(/lugas-manifest-v1/);
    expect(() => generateClientTreeDescriptor(manifest([{ method: "*", path: "/bare", kind: "native" }]))).toThrow(
      /no representable/,
    );
  });

  test("reference-app generated file matches its manifest subset (drift gate)", () => {
    const generation = generateClientTreeDescriptor(JSON.stringify(referenceApp.manifest), {
      only: ["/health", "/auth/register", "/notes", "/notes/:id"],
    });
    const committed = readFileSync(join(ROOT, "examples/reference-app/route-tree.generated.ts"), "utf8");
    // CRLF checkouts (Windows autocrlf) are not drift.
    expect(committed.replaceAll("\r\n", "\n")).toBe(generation.source);
  });
});

describe("lugas client-tree CLI", () => {
  function fixture(routes: string): { dir: string; entry: string } {
    const dir = mkdtempSync(join(tmpdir(), "lugas-client-tree-"));
    const entry = join(dir, "app.ts");
    writeFileSync(
      entry,
      `import { defineApp } from ${JSON.stringify(resolve(ROOT, "src/index"))};\n` +
        `export default defineApp({ routes: { ${routes} } });\n`,
    );
    return { dir, entry };
  }

  function cli(args: string[]) {
    const proc = Bun.spawnSync([process.execPath, "run", join(ROOT, "src/cli/main.ts"), ...args], {
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      exitCode: proc.exitCode,
      stdout: new TextDecoder().decode(proc.stdout),
      stderr: new TextDecoder().decode(proc.stderr),
    };
  }

  test("stdout, --out, --check pass, route added -> --check fails, regenerate -> pass", () => {
    const { dir, entry } = fixture(`"/health": { GET: () => new Response("ok") }`);
    const out = join(dir, "route-tree.generated.ts");
    try {
      const stdout = cli(["client-tree", entry]);
      expect(stdout.exitCode).toBe(0);
      expect(stdout.stdout).toContain('"/health": ["get", "head"],');

      expect(cli(["client-tree", entry, "--out", out]).exitCode).toBe(0);
      expect(cli(["client-tree", entry, "--check", out]).exitCode).toBe(0);
      // CRLF checkout is not drift.
      writeFileSync(out, readFileSync(out, "utf8").replaceAll("\n", "\r\n"));
      expect(cli(["client-tree", entry, "--check", out]).exitCode).toBe(0);

      writeFileSync(
        entry,
        `import { defineApp } from ${JSON.stringify(resolve(ROOT, "src/index"))};\n` +
          `export default defineApp({ routes: { "/health": { GET: () => new Response("ok") }, "/notes": { POST: () => new Response("ok") } } });\n`,
      );
      const stale = cli(["client-tree", entry, "--check", out]);
      expect(stale.exitCode).toBe(1);
      expect(stale.stderr).toContain("is stale");

      expect(cli(["client-tree", entry, "--out", out]).exitCode).toBe(0);
      expect(readFileSync(out, "utf8")).toContain('"/notes": ["post"],');
      expect(cli(["client-tree", entry, "--check", out]).exitCode).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("--no-derived-head: explicit rows only; --check requires the same flag", () => {
    const { dir, entry } = fixture(`"/health": { GET: () => new Response("ok") }`);
    const out = join(dir, "route-tree.generated.ts");
    try {
      const stdout = cli(["client-tree", entry, "--no-derived-head"]);
      expect(stdout.exitCode).toBe(0);
      expect(stdout.stdout).toContain('"/health": ["get"],');
      expect(stdout.stdout).toContain("--no-derived-head");

      expect(cli(["client-tree", entry, "--no-derived-head", "--out", out]).exitCode).toBe(0);
      expect(cli(["client-tree", entry, "--no-derived-head", "--check", out]).exitCode).toBe(0);
      // Omitting the flag is drift, not a silent pass.
      const mismatch = cli(["client-tree", entry, "--check", out]);
      expect(mismatch.exitCode).toBe(1);
      expect(mismatch.stderr).toContain("is stale");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("large stdout generation is not truncated by process exit", () => {
    const routes = Array.from({ length: 2000 }, (_, i) => `"/resource-number-${i}/detail-view": { GET: () => new Response("ok") }`).join(", ");
    const { dir, entry } = fixture(routes);
    const out = join(dir, "route-tree.generated.ts");
    try {
      expect(cli(["client-tree", entry, "--out", out]).exitCode).toBe(0);
      const stdout = cli(["client-tree", entry]);
      expect(stdout.exitCode).toBe(0);
      expect(stdout.stdout).toBe(readFileSync(out, "utf8"));
      expect(stdout.stdout.length).toBeGreaterThan(65_536);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("broken stdout pipe exits nonzero instead of unhandled rejection", async () => {
    if (process.platform === "win32") return; // pipe-cancel semantics differ; POSIX EPIPE is the contract
    const routes = Array.from({ length: 2000 }, (_, i) => `"/resource-number-${i}/detail-view": { GET: () => new Response("ok") }`).join(", ");
    const { dir, entry } = fixture(routes);
    try {
      for (const command of ["inspect", "routes", "client-tree"]) {
        const proc = Bun.spawn([process.execPath, "run", join(ROOT, "src/cli/main.ts"), command, entry], {
          cwd: ROOT,
          stdout: "pipe",
          stderr: "pipe",
        });
        // Close the read end before the child writes: its stdout write must
        // fail (EPIPE) and the CLI must report it with a nonzero exit.
        await proc.stdout.cancel();
        const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
        // Exact contract: reported EPIPE + exit 1. The pre-fix code also
        // exited nonzero (unhandled rejection stack), so nonzero alone
        // does not discriminate.
        expect(exitCode).toBe(1);
        expect(stderr).toContain(command === "client-tree" ? "error: client-tree:" : "error: writing stdout:");
        expect(stderr).toContain("EPIPE");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("usage errors exit 3; missing check file exits 1", () => {
    const { dir, entry } = fixture(`"/health": { GET: () => new Response("ok") }`);
    try {
      expect(cli(["client-tree", entry, "--bogus"]).exitCode).toBe(3);
      expect(cli(["--chek", join(dir, "x.ts"), "client-tree", entry, "--only", "/health"]).exitCode).toBe(3);
      expect(cli(["client-tree", entry, "--out", join(dir, "a.ts"), "--check", join(dir, "a.ts")]).exitCode).toBe(3);
      expect(cli(["client-tree", entry, "--check", join(dir, "missing.ts")]).exitCode).toBe(1);
      expect(cli(["client-tree"]).exitCode).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
