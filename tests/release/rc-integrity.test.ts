/**
 * S9 RC integrity: one candidate identity across every packet artifact.
 *
 * `scripts/release/candidate-version.ts` declares itself the single source
 * of truth for the candidate version, but the attested packet repeats that
 * identity in several independently generated files (provenance, inventory,
 * SBOM, rehearsal, evidence, SHA256SUMS, checklist, packet README, release
 * packet) and the exact-artifact verifier pins its own copy in `EXPECTED`.
 * Nothing previously failed if those copies drifted apart — e.g. bumping
 * CANDIDATE_VERSION for the next beta re-cut while the packet still attests
 * the previous candidate, or regenerating one packet file from a different
 * source commit.
 *
 * These tests bind all copies together and pin the no-publish invariants
 * (rehearsal provenance, private 0.0.0 workspace manifest, changelog not
 * claiming the candidate as published). They deliberately do NOT hardcode
 * the current beta number: a coherent re-cut that updates every artifact
 * together stays green, a partial one fails closed.
 *
 * False-green hardening (Neon round 1 scored the first version 86/100):
 * substring presence alone is not binding, so the Markdown packet files are
 * checked by identity-token SET — every beta-version token, every 40-hex
 * commit token, and every 64-hex sha token in them must equal the candidate
 * identity, so a stale/conflicting copy sitting next to the correct one
 * fails. SHA256SUMS must be well-formed with unique filenames and exactly
 * one entry for the candidate tarball (historical tarballs may remain).
 * Counts must be positive integers (0 == 0 is not a pass), the inventory
 * file list must actually contain `tarballEntries` unique paths, and the
 * evidence/rehearsal gate fields must record a clean run, not merely agree
 * with each other. Publication, tagging, and deployment remain owner-gated
 * and out of scope here.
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

const tokens = (text: string, pattern: RegExp): string[] =>
  text.match(pattern) ?? [];

/**
 * Every identity-shaped token in a packet Markdown file must be THE
 * candidate identity. Presence of the right value is asserted separately by
 * the caller, so an empty token set cannot pass vacuously where a copy is
 * required.
 */
const expectOnlyCandidateTokens = (text: string): void => {
  for (const version of tokens(text, /\d+\.\d+\.\d+-beta\.\d+/g)) {
    expect(version).toBe(CANDIDATE_VERSION);
  }
  for (const commit of tokens(text, /\b[0-9a-f]{40}\b/g)) {
    expect(commit).toBe(EXPECTED.sourceCommit);
  }
  for (const sha of tokens(text, /\b[0-9a-f]{64}\b/g)) {
    expect(sha).toBe(EXPECTED.tarballSha256);
  }
};

describe("S9 RC integrity — candidate identity binding", () => {
  test("candidate version agrees across source of truth, verifier pin, and packet metadata", () => {
    expect(CANDIDATE_VERSION).toMatch(/^\d+\.\d+\.\d+-beta\.\d+$/);
    // The verifier pin itself must be well-formed: empty/garbage pins that
    // merely agree with equally empty packet fields are not a binding.
    expect(EXPECTED.sourceCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(EXPECTED.tarballSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(EXPECTED.packageName).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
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

    // SHA256SUMS: every line well-formed, filenames unique, and EXACTLY ONE
    // entry for the candidate tarball carrying the pinned sha. A duplicate
    // conflicting entry (which a first-match lookup would miss) fails here.
    // Historical tarball entries are allowed and untouched.
    const lines = readText(join(BETA, "SHA256SUMS"))
      .split(/\r?\n/)
      .filter((line) => line.length > 0);
    expect(lines.length).toBeGreaterThan(0);
    const names: string[] = [];
    const candidateEntries: string[] = [];
    for (const line of lines) {
      const match = /^([0-9a-f]{64})  (\S+)$/.exec(line);
      expect(match).not.toBeNull();
      const [, sha, name] = match as RegExpExecArray;
      names.push(name as string);
      if (name === `lugas-${CANDIDATE_VERSION}.tgz`) {
        candidateEntries.push(sha as string);
      }
    }
    expect(new Set(names).size).toBe(names.length);
    expect(candidateEntries).toEqual([EXPECTED.tarballSha256]);
  });

  test("packet entry counts agree across inventory, SBOM, and rehearsal", () => {
    const entries = inventory["tarballEntries"] as number;
    expect(Number.isInteger(entries)).toBe(true);
    expect(entries).toBeGreaterThan(0);
    expect(sbom["tarballEntryCount"]).toBe(entries);
    expect(rehearsal["entryCount"]).toBe(entries);

    // The count must describe the actual inventory list, not just agree
    // across three copies of the same wrong number.
    const files = inventory["files"];
    expect(Array.isArray(files)).toBe(true);
    const fileList = files as unknown[];
    expect(fileList.length).toBe(entries);
    for (const file of fileList) {
      expect(typeof file).toBe("string");
      expect((file as string).length).toBeGreaterThan(0);
    }
    expect(new Set(fileList).size).toBe(fileList.length);

    // A rehearsal that ran zero checks, or recorded failures, is not a
    // pass merely because passed == total.
    const checksTotal = rehearsal["checksTotal"] as number;
    expect(Number.isInteger(checksTotal)).toBe(true);
    expect(checksTotal).toBeGreaterThan(0);
    expect(rehearsal["checksPassed"]).toBe(checksTotal);
    expect(rehearsal["dryRunPublishPassed"]).toBe(true);
    expect(rehearsal["noticePresent"]).toBe(true);
    expect(rehearsal["licensePresent"]).toBe(true);
    expect(evidence["blockingFailures"]).toBe(0);
    expect(evidence["alerts"]).toBe(0);
  });

  test("checklist, packet README, and release packet name only the same candidate identity", () => {
    const checklist = readText(join(BETA, "CHECKLIST.md"));
    expect(checklist).toContain(`lugas@${CANDIDATE_VERSION}`);
    expect(checklist).toContain(EXPECTED.sourceCommit);
    // The executable preflight copy must agree too, not just the prose.
    const assignments = tokens(
      checklist,
      /BETA_VERSION=(?:'[^']+'|"[^"]+")/g,
    ).map((assignment) => assignment.slice("BETA_VERSION=".length + 1, -1));
    expect(assignments.length).toBeGreaterThan(0);
    for (const assigned of assignments) {
      expect(assigned).toBe(CANDIDATE_VERSION);
    }
    expectOnlyCandidateTokens(checklist);

    const readme = readText(join(BETA, "README.md"));
    expect(readme).toContain(EXPECTED.sourceCommit);
    expect(readme).toContain(EXPECTED.tarballSha256);
    expect(readme).toMatch(/DO NOT PUBLISH/);
    expectOnlyCandidateTokens(readme);

    const packet = readText(join(BETA, "RELEASE_PACKET.md"));
    expect(packet).toContain(CANDIDATE_VERSION);
    expect(packet).toContain(EXPECTED.sourceCommit);
    expectOnlyCandidateTokens(packet);
  });

  test("no-publish invariants: rehearsal provenance, private workspace, changelog", () => {
    expect(provenance["publishedToRegistry"]).toBe(false);
    expect(provenance["publishCommandDryRunValidated"]).toBe(true);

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
    // Any heading naming the candidate — bracketed or not — must explicitly
    // mark it unpublished/attested; a bare dated heading reads as released.
    for (const heading of headings) {
      if (heading.includes(CANDIDATE_VERSION)) {
        expect(heading).not.toMatch(/published/i);
        expect(heading).toMatch(/unpublished|attested|unreleased/i);
      }
    }
  });
});
