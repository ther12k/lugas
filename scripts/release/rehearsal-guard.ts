import { isAbsolute, relative, resolve, sep } from "node:path";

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
  if (input.provenanceText === null) return { ok: true };

  const provenance = parseProvenance(input.provenanceText);
  const version = nonBlankString(provenance?.packageVersion);
  if (attested) {
    const source = nonBlankString(provenance?.sourceCommit);
    if (source === input.headCommit || input.overwriteAttestedPacket) return { ok: true };

    const existing = source
      ? `Existing ${version ?? "(unknown version)"} provenance is bound to sourceCommit ${source}, not HEAD ${input.headCommit}.`
      : `Existing provenance in ${outDir} is malformed or missing sourceCommit.`;
    return {
      ok: false,
      reason: `${existing} Use --out-dir <outside> for an isolated rehearsal, or --overwrite-attested-packet only for an owner-directed candidate re-cut.`,
    };
  }

  if (!version) {
    return { ok: false, reason: `Isolated output directory ${outDir} has malformed provenance or is missing packageVersion; choose a fresh --out-dir <outside>.` };
  }
  if (version !== input.candidateVersion) {
    return { ok: false, reason: `Isolated output directory ${outDir} already contains ${version}, not ${input.candidateVersion}; choose a fresh --out-dir <outside>.` };
  }
  return { ok: true };
}
