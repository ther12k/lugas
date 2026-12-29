import { describe, expect, test } from "bun:test";
import { dirname, join, resolve } from "node:path";
import { decideRehearsalOutDir, parseRehearsalArgs } from "../../scripts/release/rehearsal-guard";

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
    outDir: attestedPacketDir,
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

  test.each(["{broken", "null", "[]", "{}", '{"sourceCommit":" "}', '{"sourceCommit":17}'])(
    "refuses malformed or missing attested source (%s) unless explicitly overridden",
    (provenanceText) => {
      expect(refusal({ provenanceText })).toContain("malformed or missing sourceCommit");
      expect(decide({ provenanceText, overwriteAttestedPacket: true })).toEqual({ ok: true });
    },
  );

  test("permits first packet creation", () => {
    expect(decide({ provenanceText: null })).toEqual({ ok: true });
  });

  test("accepts an outside directory with no provenance or the same version from another source", () => {
    expect(decide({ outDir: isolated, provenanceText: null })).toEqual({ ok: true });
    expect(decide({ outDir: isolated, provenanceText: provenance(previousCommit) })).toEqual({ ok: true });
  });

  test("refuses a different version in an outside directory even with overwrite", () => {
    const otherVersion = "0.1.0-beta.8";
    const reason = refusal({
      outDir: isolated, provenanceText: provenance(previousCommit, otherVersion), overwriteAttestedPacket: true,
    });
    expect(reason).toContain(otherVersion);
    expect(reason).toContain(candidateVersion);
  });

  test.each(["{broken", '{"sourceCommit":"other"}'])("refuses invalid isolated provenance (%s)", (provenanceText) => {
    expect(refusal({ outDir: isolated, provenanceText, overwriteAttestedPacket: true })).toContain("malformed provenance");
  });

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
