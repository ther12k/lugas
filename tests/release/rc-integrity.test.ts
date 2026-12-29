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
 * These tests bind all packet copies together and pin the no-publish
 * invariants (rehearsal provenance, private 0.0.0 workspace manifest,
 * changelog not claiming the candidate as published).
 *
 * GO-1 beta.10 cut (2026-12-29): CANDIDATE_VERSION (beta.10) is deliberately
 * DECOUPLED from the attested packet identity (EXPECTED, beta.9). The
 * historical beta.9 packet is preserved unchanged and does not attest
 * beta.10; packet files must bind to EXPECTED, while the candidate must be
 * a strictly later beta. A coherent future re-cut that regenerates the
 * packet for the candidate (EXPECTED == CANDIDATE) also stays green; any
 * drift WITHIN the packet still fails closed.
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
 * with each other. Round 2 (Neon 85/100) closed the remaining substring
 * holes: changelog candidate matching is by exact version token (beta.9 is
 * not beta.90) with word-boundary published/unpublished checks (the old
 * /published/ also matched "unpublished"), every BETA_VERSION= assignment
 * must be quoted and exact (unquoted/empty copies no longer slip past a
 * correct quoted one), and SHA256SUMS names must be bare filenames (a
 * path-prefixed or *-marked candidate entry cannot evade the binding).
 * Dot round (94/100) closed the last hole there: candidate-token
 * extraction excluded a preceding hyphen, so lugas-<candidate>.tgz.bak
 * evaded uniqueness — SHA256SUMS names now parse by exact artifact-name
 * grammar (known lugas- prefix), with a mutation regression table.
 * Publication, tagging, and deployment remain owner-gated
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
 * Exact artifact-name grammar for SHA256SUMS entries (Dot round: the old
 * candidate-token extraction used a lookbehind excluding `-`, so the
 * version inside `lugas-<candidate>.tgz.bak` — preceded by a hyphen —
 * was never extracted and a decorated candidate copy evaded uniqueness).
 * Parse the known prefix instead: any name carrying a beta version
 * anywhere, or ending in .tgz, must be exactly `lugas-<version>.tgz`
 * (historical tarballs included); every other packet file must carry no
 * beta version at all. Returns the violation, or null when well-formed.
 */
const artifactNameViolation = (name: string): string | null => {
  const carriesVersion = /\d+\.\d+\.\d+-beta\.\d+/.test(name);
  if (!carriesVersion && !name.endsWith(".tgz")) return null;
  if (/^lugas-\d+\.\d+\.\d+-beta\.\d+\.tgz$/.test(name)) return null;
  return `decorated artifact name: ${name}`;
};

/**
 * Every identity-shaped token in a packet Markdown file must be THE
 * candidate identity. Presence of the right value is asserted separately by
 * the caller, so an empty token set cannot pass vacuously where a copy is
 * required.
 */
const expectOnlyCandidateTokens = (text: string): void => {
  for (const version of tokens(text, /\d+\.\d+\.\d+-beta\.\d+/g)) {
    expect(version).toBe(EXPECTED.packageVersion);
  }
  for (const commit of tokens(text, /\b[0-9a-f]{40}\b/g)) {
    expect(commit).toBe(EXPECTED.sourceCommit);
  }
  for (const sha of tokens(text, /\b[0-9a-f]{64}\b/g)) {
    expect(sha).toBe(EXPECTED.tarballSha256);
  }
};

/**
 * Canonical beta-version ordering (Dot R1 P2 + Astra R1 P1): compare the
 * whole core version first, then the beta ordinal. Leading-zero components
 * are noncanonical and rejected so "beta.010" cannot alias beta.10.
 * Returns -1/0/1, or null for a noncanonical version.
 */
const parseBeta = (v: string): [number, number, number, number] | null => {
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null;
};
const compareBeta = (a: string, b: string): number | null => {
  const pa = parseBeta(a);
  const pb = parseBeta(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 4; i++) {
    if (pa[i] !== pb[i]) return (pa[i] as number) > (pb[i] as number) ? 1 : -1;
  }
  return 0;
};

describe("S9 RC integrity — candidate identity binding", () => {
  test("attested packet identity agrees across verifier pin and packet metadata; candidate is strictly later beta", () => {
    expect(CANDIDATE_VERSION).toMatch(/^\d+\.\d+\.\d+-beta\.\d+$/);
    // The verifier pin itself must be well-formed: empty/garbage pins that
    // merely agree with equally empty packet fields are not a binding.
    expect(EXPECTED.sourceCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(EXPECTED.tarballSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(EXPECTED.packageName).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
    expect(EXPECTED.packageVersion).toMatch(/^\d+\.\d+\.\d+-beta\.\d+$/);
    // GO-1 selected a successor candidate awaiting its own packet, so the
    // candidate must be STRICTLY later than the attested packet (Astra R1
    // P1: equality would let a silent revert to the attested version pass
    // after selection). When a future packet is regenerated for the
    // candidate, this fence is updated in that same reviewed change.
    expect(compareBeta(CANDIDATE_VERSION, EXPECTED.packageVersion)).toBe(1);
    // Regression table: later beta/core pass; same pin, lower core, lower
    // ordinal, and noncanonical forms fail closed.
    for (const ok of ["0.1.0-beta.10", "0.1.1-beta.1", "0.2.0-beta.1", "1.0.0-beta.1"]) {
      expect(compareBeta(ok, "0.1.0-beta.9")).toBe(1);
    }
    expect(compareBeta("0.1.0-beta.9", "0.1.0-beta.9")).toBe(0);
    for (const bad of ["0.0.9-beta.99", "0.1.0-beta.8", "0.0.0-beta.10"]) {
      expect(compareBeta(bad, "0.1.0-beta.9")).toBe(-1);
    }
    for (const bad of ["0.1.0-beta.010", "00.1.0-beta.10", "0.1.0-beta.10.1", "0.1.0"]) {
      expect(compareBeta(bad, "0.1.0-beta.9")).toBeNull();
    }
    expect(provenance["packageVersion"]).toBe(EXPECTED.packageVersion);
    expect(inventory["version"]).toBe(EXPECTED.packageVersion);
    expect(sbom["packageVersion"]).toBe(EXPECTED.packageVersion);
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
    const rawLines = readText(join(BETA, "SHA256SUMS")).split(/\r?\n/);
    // Only the final newline may produce an empty line; a blank or
    // whitespace-only line anywhere else is malformed, not skipped.
    const lines = rawLines.filter(
      (line, index) => !(line === "" && index === rawLines.length - 1),
    );
    expect(lines.length).toBeGreaterThan(0);
    const names: string[] = [];
    const shas: string[] = [];
    const candidateEntries: string[] = [];
    for (const line of lines) {
      const match = /^([0-9a-f]{64})  (\S+)$/.exec(line);
      expect(match).not.toBeNull();
      const [, sha, name] = match as RegExpExecArray;
      // Bare filename only: a path-prefixed (./x, dir/x), binary-marked
      // (*x), or otherwise decorated candidate entry must not evade the
      // exact-name binding below while a correct entry sits beside it.
      expect(name).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
      names.push(name as string);
      shas.push(sha as string);
      // Exact artifact-name grammar (see artifactNameViolation): a
      // decorated candidate copy (lugas-<candidate>.tgz.bak,
      // evil-lugas-<candidate>.tgz, lugas-<candidate>-copy.tgz) fails
      // even though its version is hyphen-preceded; historical tarballs
      // in exact grammar stay allowed.
      expect(artifactNameViolation(name as string)).toBeNull();
      if (name === `lugas-${EXPECTED.packageVersion}.tgz`) {
        candidateEntries.push(sha as string);
      }
      // Astra R1 P1: the historical manifest must not gain a tarball newer
      // than the attested packet (e.g. appending the beta.10 rehearsal
      // entry would silently extend the attested set). Historical entries
      // at or below the attested version remain allowed.
      const tarballVersion = /^lugas-(\d+\.\d+\.\d+-beta\.\d+)\.tgz$/.exec(name as string)?.[1];
      if (tarballVersion !== undefined) {
        const cmp = compareBeta(tarballVersion, EXPECTED.packageVersion);
        expect(cmp).not.toBeNull();
        expect(cmp as number).toBeLessThanOrEqual(0);
      }
    }
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(shas).size).toBe(shas.length);
    expect(candidateEntries).toEqual([EXPECTED.tarballSha256]);
  });

  test("artifact-name grammar rejects decorated candidate copies (mutation regression)", () => {
    // Well-formed: candidate + historical tarballs, plain packet files.
    for (const ok of [
      `lugas-${EXPECTED.packageVersion}.tgz`,
      "lugas-0.1.0-beta.8.tgz",
      "provenance.json",
      "release-evidence-beta5-quiet-host-verification.json",
    ]) {
      expect(artifactNameViolation(ok)).toBeNull();
    }
    // Mutations that must fail closed — each carries the candidate
    // version hyphen-preceded, which the old token extraction missed.
    for (const bad of [
      `lugas-${CANDIDATE_VERSION}.tgz.bak`,
      `evil-lugas-${CANDIDATE_VERSION}.tgz`,
      `lugas-${CANDIDATE_VERSION}-copy.tgz`,
      `lugas-${CANDIDATE_VERSION}.tgz2`,
      `xlugas-${CANDIDATE_VERSION}.tgz`,
      `lugas-${CANDIDATE_VERSION}.tar.gz`,
      "other-0.1.0-beta.8.tgz",
      "lugas-latest.tgz",
    ]) {
      expect(artifactNameViolation(bad)).not.toBeNull();
    }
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

  test("checklist, packet README, and release packet name only the attested packet identity", () => {
    const checklist = readText(join(BETA, "CHECKLIST.md"));
    expect(checklist).toContain(`lugas@${EXPECTED.packageVersion}`);
    expect(checklist).toContain(EXPECTED.sourceCommit);
    // The executable preflight copy must agree too, not just the prose.
    // Capture EVERY assignment, not only well-formed quoted ones: an
    // unquoted (BETA_VERSION=0.1.0-beta.8) or empty (BETA_VERSION= / '')
    // copy beside a correct quoted one is a stale executable identity
    // and must fail, not be filtered out by the capture pattern.
    const assignments = tokens(checklist, /BETA_VERSION=[^\s`]*/g);
    expect(assignments.length).toBeGreaterThan(0);
    for (const assignment of assignments) {
      expect([
        `BETA_VERSION='${EXPECTED.packageVersion}'`,
        `BETA_VERSION="${EXPECTED.packageVersion}"`,
      ]).toContain(assignment);
    }
    expectOnlyCandidateTokens(checklist);

    const readme = readText(join(BETA, "README.md"));
    expect(readme).toContain(EXPECTED.sourceCommit);
    expect(readme).toContain(EXPECTED.tarballSha256);
    expect(readme).toMatch(/DO NOT PUBLISH/);
    expectOnlyCandidateTokens(readme);

    const packet = readText(join(BETA, "RELEASE_PACKET.md"));
    expect(packet).toContain(EXPECTED.packageVersion);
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
    // Match by exact version TOKEN, not substring: beta.9 must not match a
    // beta.90 heading (nor beta.9x), and a stale beta.90 "published" heading
    // must not be judged as the candidate. Word boundaries likewise keep
    // "unpublished" from tripping the standalone-"published" ban (the old
    // /published/ matched inside "unpublished", contradicting the
    // unpublished requirement).
    for (const heading of headings) {
      const versions = tokens(
        heading,
        /(?<![0-9A-Za-z.-])\d+\.\d+\.\d+-beta\.\d+(?![0-9A-Za-z.-])/g,
      );
      if (versions.includes(CANDIDATE_VERSION) || versions.includes(EXPECTED.packageVersion)) {
        expect(heading).not.toMatch(/(?<!un)\bpublished\b/i);
        expect(heading).toMatch(/\b(?:unpublished|attested|unreleased)\b/i);
      }
    }
  });
});

