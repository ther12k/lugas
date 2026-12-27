/**
 * Exact-artifact binding verifier (issue #516, Astra S1A).
 * Fail-closed: provenance, release evidence, and (when supplied) the actual
 * tarball bytes must agree on source commit, version, and sha256.
 * Rehearsal provenance is NOT registry attestation; publish stays owner-gated.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface CandidateBinding {
  sourceCommit: string;
  packageVersion: string;
  tarballSha256: string;
}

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
  if (tarballBytes !== undefined && sha256Hex(tarballBytes) !== sha) {
    fail("tarball bytes sha256 mismatch (not the qualified artifact)");
  }
  return { sourceCommit: source as string, packageVersion: version as string, tarballSha256: sha as string };
}

if (import.meta.main) {
  const root = process.cwd();
  const beta = join(root, "docs/releases/beta");
  const provenance = JSON.parse(readFileSync(join(beta, "provenance.json"), "utf8"));
  const evidence = JSON.parse(readFileSync(join(beta, "release-evidence.json"), "utf8"));
  const idx = process.argv.indexOf("--tarball");
  const bytes = idx >= 0 ? readFileSync(process.argv[idx + 1] as string) : undefined;
  const binding = verifyBinding(provenance, evidence, bytes);
  console.log(`candidate-artifact OK ${binding.packageVersion} source=${binding.sourceCommit} sha256=${binding.tarballSha256}${bytes ? " tarball-bytes=verified" : " tarball-bytes=not-supplied"}`);
}
