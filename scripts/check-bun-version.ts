/** First step of `bun run verify`; the assertion is also used by server startup. */
import { assertSupportedBunVersion } from "../src/internal/bun-version";

export { assertSupportedBunVersion };

export function checkBunVersion(): void {
  try {
    assertSupportedBunVersion(Bun.version);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
