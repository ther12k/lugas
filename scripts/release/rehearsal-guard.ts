import { isAbsolute, relative, resolve, sep } from "node:path";

export const ATTESTED_PACKET_MARKERS = ["release-evidence.json", "RELEASE_PACKET.md"] as const;
export const PROVENANCE_NAME = "provenance.json";
export const REHEARSAL_OUTPUT_NAMES = [
  "inventory.json", "sbom.json", "package-rehearsal.json", "SHA256SUMS", PROVENANCE_NAME,
] as const;

const markerNames = new Set(ATTESTED_PACKET_MARKERS.map((name) => name.toLowerCase()));
const outputNames = new Set(REHEARSAL_OUTPUT_NAMES.map((name) => name.toLowerCase()));

export function findAttestedPacketMarker(entries: readonly string[]): string | undefined {
  return entries.find((name) => markerNames.has(name.toLowerCase()));
}

function isRehearsalOutput(name: string): boolean {
  const folded = name.toLowerCase();
  return outputNames.has(folded) || (folded.startsWith("lugas-") && folded.endsWith(".tgz"));
}

type RehearsalArgs = {
  outDir?: string;
  overwriteAttestedPacket: boolean;
};

export function parseRehearsalArgs(argv: string[]): RehearsalArgs {
  const args: RehearsalArgs = { overwriteAttestedPacket: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--overwrite-attested-packet") {
      args.overwriteAttestedPacket = true;
    } else if (arg === "--out-dir") {
      if (args.outDir !== undefined) throw new Error("Duplicate --out-dir.");
      const value = argv[++i];
      if (!value?.trim() || value.startsWith("-")) {
        throw new Error("--out-dir requires a non-empty path.");
      }
      args.outDir = value;
    } else {
      throw new Error(`Unknown rehearsal argument: ${JSON.stringify(arg)}.`);
    }
  }
  return args;
}

type RehearsalInput = {
  repoRoot: string;
  outDir: string;
  attestedPacketDir: string;
  attestedPacketMarker: string | null;
  outDirEntries: readonly string[];
  headCommit: string;
  provenanceText: string | null;
  candidateVersion: string;
  overwriteAttestedPacket: boolean;
};

type RehearsalDecision = { ok: true } | { ok: false; reason: string };

function containsPath(parent: string, child: string): boolean {
  const fromParent = relative(parent, child);
  return !isAbsolute(fromParent) && fromParent !== ".." && !fromParent.startsWith(`..${sep}`);
}

function parseProvenance(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // A present but invalid provenance record is not an empty destination.
  }
  return null;
}

function nonBlankString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function decideRehearsalOutDir(input: RehearsalInput): RehearsalDecision {
  const repoRoot = resolve(input.repoRoot);
  const outDir = resolve(input.outDir);
  const attested = relative(resolve(input.attestedPacketDir), outDir) === "";

  if (containsPath(outDir, repoRoot)) {
    return { ok: false, reason: `Output directory ${outDir} is the repository root or an ancestor of ${repoRoot}.` };
  }
  if (containsPath(repoRoot, outDir) && !attested) {
    return { ok: false, reason: `Output directory ${outDir} is inside the repository; use --out-dir <outside> for an isolated rehearsal.` };
  }
  if (!attested && input.attestedPacketMarker !== null) {
    return {
      ok: false,
      reason: `Isolated output directory ${outDir} contains attested packet marker ${input.attestedPacketMarker}; choose a fresh --out-dir <outside>. --overwrite-attested-packet applies only to the active checkout's attested directory.`,
    };
  }
  const isolatedRemedy = "Choose a fresh --out-dir <outside>.";
  const attestedRemedy = "Use --out-dir <outside> for an isolated rehearsal, or --overwrite-attested-packet only for an owner-directed candidate re-cut.";
  const canOverwrite = attested && input.overwriteAttestedPacket;
  if (input.provenanceText === null) {
    const outputEntry = input.outDirEntries.find(isRehearsalOutput);
    if (outputEntry !== undefined && !canOverwrite) {
      return {
        ok: false,
        reason: `Output directory ${outDir} contains partial rehearsal output ${JSON.stringify(outputEntry)} without ${PROVENANCE_NAME} at its canonical path. ${attested ? attestedRemedy : isolatedRemedy}`,
      };
    }
    return { ok: true };
  }

  const provenance = parseProvenance(input.provenanceText);
  const version = nonBlankString(provenance?.packageVersion);
  const source = nonBlankString(provenance?.sourceCommit);
  if (canOverwrite) return { ok: true };

  if (!version || !source) {
    return {
      ok: false,
      reason: `Output directory ${outDir} has malformed provenance; packageVersion and sourceCommit must be non-blank strings. ${attested ? attestedRemedy : isolatedRemedy}`,
    };
  }

  if (attested) {
    if (source === input.headCommit) return { ok: true };
    return {
      ok: false,
      reason: `Existing ${version} provenance is bound to sourceCommit ${source}, not HEAD ${input.headCommit}. ${attestedRemedy}`,
    };
  }
  if (version !== input.candidateVersion) {
    return { ok: false, reason: `Isolated output directory ${outDir} already contains ${version}, not ${input.candidateVersion}. ${isolatedRemedy}` };
  }
  return { ok: true };
}
