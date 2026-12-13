#!/usr/bin/env bun
/**
 * Fast inner-loop test run (CA-26): all suites except the subprocess-heavy
 * consumer files, which belong to `bun run verify:consumers`. Extra argv is
 * forwarded to `bun test` (e.g. `bun run test tests/unit/`).
 * `bun run verify` runs this gate AND the consumer gate fail-closed.
 */
import { mainTestCommand } from "./consumer-gate";

const proc = Bun.spawn(mainTestCommand(Bun.argv.slice(2)), { stdout: "inherit", stderr: "inherit" });
process.exit(await proc.exited);
