import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { decideRehearsalOutDir, findAttestedPacketMarker, parseRehearsalArgs } from "../../scripts/release/rehearsal-guard";

const repoRoot = resolve("/workspace/repo");
const attestedPacketDir = join(repoRoot, "docs", "releases", "beta");
const isolated = resolve("/scratch/rehearsal");
const headCommit = "a".repeat(40);
const previousCommit = "b".repeat(40);
const candidateVersion = "0.1.0-beta.9";

function provenance(sourceCommit: string, packageVersion = candidateVersion): string {
  return JSON.stringify({ sourceCommit, packageVersion });
}

type Input = Parameters<typeof decideRehearsalOutDir>[0];

function decide(overrides: Partial<Input> = {}) {
  return decideRehearsalOutDir({
    repoRoot,
    attestedPacketDir,
    attestedPacketMarker: null,
    outDir: attestedPacketDir,
    outDirEntries: [],
    headCommit,
    candidateVersion,
    provenanceText: provenance(headCommit),
    overwriteAttestedPacket: false,
    ...overrides,
  });
}

function refusal(overrides: Partial<Input>): string {
  const decision = decide(overrides);
  if (decision.ok) throw new Error("Expected rehearsal refusal.");
  return decision.reason;
}

describe("rehearsal output guard", () => {
  test("accepts default output with matching HEAD", () => {
    expect(decide()).toEqual({ ok: true });
  });

  test("refuses default output with different HEAD and names both remedies", () => {
    const reason = refusal({ provenanceText: provenance(previousCommit) });
    expect(reason).toContain(candidateVersion);
    expect(reason).toContain(previousCommit);
    expect(reason).toContain(headCommit);
    expect(reason).toContain("--out-dir <outside>");
    expect(reason).toContain("--overwrite-attested-packet only for an owner-directed candidate re-cut");
  });

  test("permits an explicit different-HEAD overwrite at the attested destination", () => {
    expect(decide({ provenanceText: provenance(previousCommit), overwriteAttestedPacket: true })).toEqual({ ok: true });
  });

  const invalidProvenance: [string, string][] = [
    ["invalid JSON", "{broken"],
    ["null", "null"],
    ["array", "[]"],
    ["missing packageVersion", JSON.stringify({ sourceCommit: headCommit })],
    ["blank packageVersion", provenance(headCommit, " \t")],
    ["wrong-type packageVersion", JSON.stringify({ sourceCommit: headCommit, packageVersion: 17 })],
    ["missing sourceCommit", JSON.stringify({ packageVersion: candidateVersion })],
    ["blank sourceCommit", provenance(" \t")],
    ["wrong-type sourceCommit", JSON.stringify({ sourceCommit: 17, packageVersion: candidateVersion })],
  ];

  test.each(invalidProvenance)(
    "requires valid provenance in both modes (%s); only the active attested destination allows override",
    (_label, provenanceText) => {
      const requirement = "packageVersion and sourceCommit must be non-blank strings";
      expect(refusal({ provenanceText })).toContain(requirement);
      expect(decide({ provenanceText, overwriteAttestedPacket: true })).toEqual({ ok: true });
      for (const overwriteAttestedPacket of [false, true]) {
        expect(refusal({ outDir: isolated, provenanceText, overwriteAttestedPacket })).toContain(requirement);
      }
    },
  );

  test("permits first packet creation and an empty isolated destination", () => {
    expect(decide({ provenanceText: null })).toEqual({ ok: true });
    expect(decide({ outDir: isolated, provenanceText: null })).toEqual({ ok: true });
  });

  test("accepts an isolated destination with only unrelated entries and no provenance", () => {
    expect(decide({
      outDir: isolated, outDirEntries: ["notes.txt", "other-package.tgz"], provenanceText: null,
    })).toEqual({ ok: true });
  });

  test.each([
    "inventory.json", "sbom.json", "package-rehearsal.json", "SHA256SUMS", "lugas-0.1.0-beta.8.tgz",
    "Inventory.json", "SBOM.JSON", "Package-Rehearsal.json", "sha256sums", "LUGAS-0.1.0-beta.9.TGZ", "Provenance.JSON",
  ])(
    "refuses partial output without provenance (%s), except for an explicit attested overwrite",
    (name) => {
      const partial = { outDirEntries: [name], provenanceText: null };
      const reason = refusal(partial);
      expect(reason).toContain(`partial rehearsal output "${name}" without provenance.json`);
      expect(reason).toContain("--overwrite-attested-packet only for an owner-directed candidate re-cut");
      expect(decide({ ...partial, overwriteAttestedPacket: true })).toEqual({ ok: true });
      for (const overwriteAttestedPacket of [false, true]) {
        const isolatedReason = refusal({ ...partial, outDir: isolated, overwriteAttestedPacket });
        expect(isolatedReason).toContain(`partial rehearsal output "${name}" without provenance.json`);
        expect(isolatedReason).toContain("Choose a fresh --out-dir <outside>.");
      }
    },
  );

  test("accepts isolated output with same-version provenance from another source", () => {
    expect(decide({
      outDir: isolated,
      outDirEntries: ["inventory.json", `lugas-${candidateVersion}.tgz`, "provenance.json"],
      provenanceText: provenance(previousCommit),
    })).toEqual({ ok: true });
  });

  test("refuses a different version in an outside directory even with overwrite", () => {
    const otherVersion = "0.1.0-beta.8";
    const reason = refusal({
      outDir: isolated, provenanceText: provenance(previousCommit, otherVersion), overwriteAttestedPacket: true,
    });
    expect(reason).toContain(otherVersion);
    expect(reason).toContain(candidateVersion);
  });

  const packetMarkers = ["release-evidence.json", "RELEASE_PACKET.md", "Release-Evidence.JSON", "release_packet.Md"];
  test.each(packetMarkers)(
    "refuses a different worktree's packet marked by %s, with or without override",
    (name) => {
      const outDir = join(dirname(repoRoot), "other-worktree", "docs", "releases", "beta");
      const attestedPacketMarker = findAttestedPacketMarker(["notes.txt", name]) ?? null;
      for (const provenanceText of [null, provenance(previousCommit)]) {
        for (const overwriteAttestedPacket of [false, true]) {
          const reason = refusal({ outDir, attestedPacketMarker, provenanceText, overwriteAttestedPacket });
          expect(reason).toContain(outDir);
          expect(reason).toContain(`attested packet marker ${name}`);
          expect(reason).toContain("--overwrite-attested-packet applies only to the active checkout");
        }
      }
    },
  );

  test.each(packetMarkers)(
    "active attested output with marker %s still requires same HEAD or explicit overwrite",
    (name) => {
      const attestedPacketMarker = findAttestedPacketMarker([name]) ?? null;
      const mismatched = { attestedPacketMarker, provenanceText: provenance(previousCommit) };
      expect(decide({ attestedPacketMarker })).toEqual({ ok: true });
      expect(refusal(mismatched)).toContain(previousCommit);
      expect(decide({ ...mismatched, overwriteAttestedPacket: true })).toEqual({ ok: true });
    },
  );

  test("refuses other in-repo paths even with overwrite and no provenance", () => {
    expect(refusal({
      outDir: join(attestedPacketDir, "shadow"), provenanceText: null, overwriteAttestedPacket: true,
    })).toContain("inside the repository");
  });

  test("refuses repo root and ancestor", () => {
    for (const outDir of [repoRoot, dirname(repoRoot)]) {
      expect(refusal({ outDir })).toContain("the repository root or an ancestor");
    }
  });

  test("does not confuse sibling paths with repository descendants", () => {
    expect(decide({ outDir: join(`${repoRoot}2`, "rehearsal"), provenanceText: null })).toEqual({ ok: true });
  });

  test("normalizes dot segments before comparing paths", () => {
    expect(decide({ outDir: `${attestedPacketDir}/.././beta` })).toEqual({ ok: true });
    expect(refusal({ outDir: `${repoRoot}2/../repo/docs/./other` })).toContain("inside the repository");
  });
});

describe("package-beta CLI preflight", () => {
  const cases: [string, string][] = [
    ["release-evidence.json", "attested packet marker release-evidence.json"],
    ["RELEASE_PACKET.md", "attested packet marker RELEASE_PACKET.md"],
    ["lugas-0.1.0-beta.8.tgz", 'partial rehearsal output "lugas-0.1.0-beta.8.tgz" without provenance.json'],
    ["Release-Evidence.JSON", "attested packet marker Release-Evidence.JSON"],
    ["release_packet.Md", "attested packet marker release_packet.Md"],
    ["Inventory.json", 'partial rehearsal output "Inventory.json" without provenance.json'],
    ["LUGAS-0.1.0-beta.9.TGZ", 'partial rehearsal output "LUGAS-0.1.0-beta.9.TGZ" without provenance.json'],
    ["Provenance.JSON", 'partial rehearsal output "Provenance.JSON" without provenance.json'],
  ];
  test.each(cases)("refuses an isolated destination containing %s without writes", (name, reason) => {
    const fixture = mkdtempSync(join(tmpdir(), "lugas-rehearsal-preflight-"));
    try {
      const outDir = join(fixture, "other-worktree", "docs", "releases", "beta");
      mkdirSync(outDir, { recursive: true });
      const entry = join(outDir, name);
      writeFileSync(entry, "synthetic release output\n");
      const expectedReason = name === "Provenance.JSON" && existsSync(join(outDir, "provenance.json"))
        ? "has malformed provenance"
        : reason;
      // A regular file cannot host staging even if the guard regresses.
      const cli = resolve(import.meta.dir, "../../scripts/release/package-beta.ts");
      const result = Bun.spawnSync([process.execPath, cli, "--out-dir", outDir, "--overwrite-attested-packet"], {
        env: { ...process.env, TMPDIR: entry, TMP: entry, TEMP: entry },
        stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 3000,
      });
      expect(result.exitCode).toBe(2);
      expect(result.stdout.length).toBe(0);
      expect(result.stderr.toString()).toStartWith("Rehearsal refused:");
      expect(result.stderr.toString()).toContain(expectedReason);
      expect(readdirSync(outDir)).toEqual([name]);
      expect(readFileSync(entry, "utf8")).toBe("synthetic release output\n");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

describe("rehearsal args", () => {
  test("parses defaults, isolated path, and explicit overwrite", () => {
    expect(parseRehearsalArgs([])).toEqual({ overwriteAttestedPacket: false });
    expect(parseRehearsalArgs(["--out-dir", "outside path"])).toEqual({
      outDir: "outside path", overwriteAttestedPacket: false,
    });
    expect(parseRehearsalArgs(["--overwrite-attested-packet"])).toEqual({ overwriteAttestedPacket: true });
  });

  const invalidArgs: [string[], string][] = [
    [["--unknown"], "Unknown rehearsal argument"],
    [["outside"], "Unknown rehearsal argument"],
    [["--out-dir"], "requires a non-empty path"],
    [["--out-dir", ""], "requires a non-empty path"],
    [["--out-dir", "  "], "requires a non-empty path"],
    [["--out-dir", "--overwrite-attested-packet"], "requires a non-empty path"],
    [["--out-dir", "first", "--out-dir", "second"], "Duplicate --out-dir"],
  ];
  test.each(invalidArgs)("refuses invalid arguments %j", (argv, message) => {
    expect(() => parseRehearsalArgs(argv)).toThrow(message);
  });
});
