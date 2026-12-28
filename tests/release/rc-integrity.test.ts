/**
 * S9 RC integrity: one candidate identity across every packet artifact.
 *
 * `scripts/release/candidate-version.ts` declares itself the single source
 * of truth for the candidate version, but the attested packet repeats that
 * identity in several independently generated files (provenance, inventory,
 * SBOM, rehearsal, evidence, SHA256SUMS, checklist) and the exact-artifact
 * verifier pins its own copy in `EXPECTED`. Nothing previously failed if
 * those copies drifted apart — e.g. bumping CANDIDATE_VERSION for the next
 * beta re-cut while the packet still attests the previous candidate, or
 * regenerating one packet file from a different source commit.
 *
 * These tests bind all copies together and pin the no-publish invariants
 * (rehearsal provenance, private 0.0.0 workspace manifest, changelog not
 * claiming the candidate as published). They deliberately do NOT hardcode
 * the current beta number: a coherent re-cut that updates every artifact
 * together stays green, a partial one fails closed. Publication, tagging,
 * and deployment remain owner-gated and out of scope here.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CANDIDATE_VERSION } from "../../scripts/release/candidate-version";
import { EXPECTED } from "../../scripts/release/verify-candidate-artifact";

const ROOT = resolve(import.meta.dir, "../..");
const BETA = join(ROOT, "docs/releases/beta");

const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
const readText = (path: string): string => readFileSync(path, "utf8");

const provenance = readJson(join(BETA, "provenance.json"));
const evidence = readJson(join(BETA, "release-evidence.json"));
const inventory = readJson(join(BETA, "inventory.json"));
const sbom = readJson(join(BETA, "sbom.json"));
const rehearsal = readJson(join(BETA, "package-rehearsal.json"));

describe("S9 RC integrity — candidate identity binding", () => {
  test("candidate version agrees across source of truth, verifier pin, and packet metadata", () => {
    expect(CANDIDATE_VERSION).toMatch(/^\d+\.\d+\.\d+-beta\.\d+$/);
    expect(EXPECTED.packageVersion).toBe(CANDIDATE_VERSION);
    expect(provenance["packageVersion"]).toBe(CANDIDATE_VERSION);
    expect(inventory["version"]).toBe(CANDIDATE_VERSION);
    expect(sbom["packageVersion"]).toBe(CANDIDATE_VERSION);
    expect(provenance["packageName"]).toBe(EXPECTED.packageName);
    expect(inventory["packageName"]).toBe(EXPECTED.packageName);
    expect(sbom["packageName"]).toBe(EXPECTED.packageName);
  });

  test("source commit and tarball sha agree across provenance, evidence, rehearsal, and SHA256SUMS", () => {
    expect(provenance["sourceCommit"]).toBe(EXPECTED.sourceCommit);
    expect(evidence["packageSourceCommit"]).toBe(EXPECTED.sourceCommit);
    expect(evidence["attestationCommit"]).toBe(EXPECTED.sourceCommit);
    expect(rehearsal["packageSourceCommit"]).toBe(EXPECTED.sourceCommit);
    expect(evidence["tarballSha256"]).toBe(EXPECTED.tarballSha256);
    expect(rehearsal["tarballSha256"]).toBe(EXPECTED.tarballSha256);

    const sums = readText(join(BETA, "SHA256SUMS"));
    const entry = sums
      .split(/\r?\n/)
      .find((line) => line.trimEnd().endsWith(`  lugas-${CANDIDATE_VERSION}.tgz`));
    expect(entry).toBeDefined();
    expect(entry!.split(/\s+/)[0]).toBe(EXPECTED.tarballSha256);
  });

  test("packet entry counts agree across inventory, SBOM, and rehearsal", () => {
    const entries = inventory["tarballEntries"];
    expect(typeof entries).toBe("number");
    expect(sbom["tarballEntryCount"]).toBe(entries);
    expect(rehearsal["entryCount"]).toBe(entries);
    expect(rehearsal["checksPassed"]).toBe(rehearsal["checksTotal"]);
  });

  test("checklist and packet README name the same candidate, source, and sha", () => {
    const checklist = readText(join(BETA, "CHECKLIST.md"));
    expect(checklist).toContain(`lugas@${CANDIDATE_VERSION}`);
    expect(checklist).toContain(EXPECTED.sourceCommit);

    const readme = readText(join(BETA, "README.md"));
    expect(readme).toContain(EXPECTED.sourceCommit);
    expect(readme).toContain(EXPECTED.tarballSha256);
    expect(readme).toMatch(/DO NOT PUBLISH/);
  });

  test("no-publish invariants: rehearsal provenance, private workspace, changelog", () => {
    expect(provenance["publishedToRegistry"]).toBe(false);

    // The workspace manifest is not the publishable identity; the candidate
    // version lives only in candidate-version.ts until an owner-approved
    // re-cut/publish. A versioned, non-private root manifest would mean a
    // publish identity was created outside that gate.
    const pkg = readJson(join(ROOT, "package.json"));
    expect(pkg["private"]).toBe(true);
    expect(pkg["version"]).toBe("0.0.0");

    const headings = readText(join(ROOT, "CHANGELOG.md"))
      .split(/\r?\n/)
      .filter((line) => line.startsWith("## "));
    expect(headings[0]).toBe("## [Unreleased]");
    const candidateHeadings = headings.filter((line) =>
      line.includes(`[${CANDIDATE_VERSION}]`),
    );
    for (const heading of candidateHeadings) {
      expect(heading).not.toMatch(/published/i);
    }
  });
});
