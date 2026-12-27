/** Runtime policy for Lugas 1.x. No release-artifact or performance pins here. */
export const CORE_BUN_MIN = "1.4.0";
export const HTTP2_BUN_MIN = "1.4.1";
export const AOT_BUN_MIN = "1.5.0";
const BUN_MAX_EXCLUSIVE = "1.6.0";
export const SUPPORTED_BUN_RANGE = `>=${CORE_BUN_MIN} <${BUN_MAX_EXCLUSIVE}`;

/** Accept canonical stable patch versions only; never accept a canary as a release. */
export function supportsBun(version: string, minimum = CORE_BUN_MIN): boolean {
  return /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version) &&
    Bun.semver.satisfies(version, `>=${minimum} <${BUN_MAX_EXCLUSIVE}`);
}

export function assertSupportedBunVersion(version: string): void {
  if (!supportsBun(version)) {
    throw new Error(`Lugas requires stable Bun ${SUPPORTED_BUN_RANGE}; current version is ${JSON.stringify(version)}.`);
  }
}
