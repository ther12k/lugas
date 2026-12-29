/**
 * Exact-artifact binding verifier (issue #516, Astra S1A).
 * Fail-closed: provenance, release evidence, and (when supplied) the actual
 * tarball bytes must agree on source commit, version, and sha256.
 * Rehearsal provenance is NOT registry attestation; publish stays owner-gated.
 * EXPECTED pins the ATTESTED historical beta.9 packet, deliberately distinct
 * from CANDIDATE_VERSION (beta.10 since GO-1 2026-12-29): bumping the
 * candidate must not rewrite or re-attest the preserved beta.9 bytes.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface CandidateBinding {
  sourceCommit: string;
  packageVersion: string;
  tarballSha256: string;
}

export const EXPECTED: CandidateBinding & { packageName: string } = {
  packageName: "lugas",
  sourceCommit: "684344648b79e4656b507936343e288bb6486779",
  packageVersion: "0.1.0-beta.9",
  tarballSha256: "57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c",
};

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifyBinding(
  provenance: Record<string, unknown>,
  evidence: Record<string, unknown>,
  tarballBytes?: Uint8Array,
): CandidateBinding {
  const fail = (msg: string): never => { throw new Error(`candidate-artifact: ${msg}`); };
  if (provenance.format !== "lugas-provenance-v1") fail("unknown provenance format");
  if (evidence.format !== "lugas-release-evidence-v2") fail("unknown evidence format");
  if (provenance.publishedToRegistry !== false) fail("provenance must record unpublished rehearsal");
  const source = provenance.sourceCommit;
  if (typeof source !== "string" || !/^[0-9a-f]{40}$/.test(source)) fail("bad sourceCommit");
  if (evidence.packageSourceCommit !== source) fail("evidence source != provenance source");
  if (evidence.attestationCommit !== source) fail("attestation source != provenance source");
  const version = provenance.packageVersion;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+-beta\.\d+$/.test(version)) fail("bad packageVersion");
  const sha = evidence.tarballSha256;
  if (typeof sha !== "string" || !/^[0-9a-f]{64}$/.test(sha)) fail("bad tarballSha256");
  if (evidence.blockingFailures !== 0 || evidence.alerts !== 0) fail("evidence not 0 blocking/0 alerts");
  if (provenance.packageName !== EXPECTED.packageName) fail("packageName != expected candidate");
  if (source !== EXPECTED.sourceCommit) fail("source != expected candidate");
  if (version !== EXPECTED.packageVersion) fail("version != expected candidate");
  if (sha !== EXPECTED.tarballSha256) fail("sha256 != expected candidate");
  if (tarballBytes !== undefined && sha256Hex(tarballBytes) !== sha) {
    fail("tarball bytes sha256 mismatch (not the qualified artifact)");
  }
  return { sourceCommit: source as string, packageVersion: version as string, tarballSha256: sha as string };
}

export function parseTarballArg(argv: string[]): string | undefined {
  let path: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--tarball") { if (!argv[i + 1]) throw new Error("candidate-artifact: --tarball needs path"); path = argv[++i]; }
    else if (a.startsWith("--tarball=")) { path = a.slice("--tarball=".length); if (!path) throw new Error("candidate-artifact: --tarball= needs path"); }
    else throw new Error(`candidate-artifact: unknown argument ${a}`);
  }
  return path;
}

if (import.meta.main) {
  const beta = join(process.cwd(), "docs/releases/beta");
  const provenance = JSON.parse(readFileSync(join(beta, "provenance.json"), "utf8"));
  const evidence = JSON.parse(readFileSync(join(beta, "release-evidence.json"), "utf8"));
  const tarballPath = parseTarballArg(process.argv.slice(2));
  const bytes = tarballPath ? readFileSync(tarballPath) : undefined;
  const binding = verifyBinding(provenance, evidence, bytes);
  console.log(`candidate-artifact OK ${binding.packageVersion} source=${binding.sourceCommit} sha256=${binding.tarballSha256}${bytes ? " tarball-bytes=verified" : " tarball-bytes=not-supplied"}`);
}
