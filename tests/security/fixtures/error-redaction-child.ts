/**
 * Standalone-process fixture for tests/security/error-redaction.test.ts.
 *
 * Bun's development error page (which embeds the thrown message and stack
 * for raw routes) only manifests in a standalone process: under the
 * bun:test in-process runner the throw propagates out of fetch instead.
 * The parent test therefore spawns this file once per mode:
 *
 *   bun error-redaction-child.ts raw   <sentinel>
 *   bun error-redaction-child.ts lugas <sentinel>
 *
 * Both modes throw an Error carrying the sentinel from /boom with
 * development mode explicitly on, so the lugas case proves the error
 * policy redacts even when Bun's dev page would otherwise render — not
 * merely that lugas defaults development to false. The sentinel is a
 * fake test marker passed by the parent, never a real secret.
 *
 * Protocol: prints `READY <port>` once listening, then serves until the
 * parent kills the process.
 */
import { defineApp } from "../../../src/core/app";
import { route } from "../../../src/core/route";

const mode = process.argv[2];
const sentinel = process.argv[3];
if ((mode !== "raw" && mode !== "lugas") || !sentinel) {
  console.error("usage: error-redaction-child.ts <raw|lugas> <sentinel>");
  process.exit(2);
}

let port: number | undefined;
if (mode === "raw") {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    development: true,
    routes: {
      "/boom": () => {
        throw new Error(sentinel);
      },
    },
    fetch: () => new Response("nf", { status: 404 }),
  });
  port = server.port;
} else {
  const app = defineApp({
    routes: {
      "/boom": route({
        handler: () => {
          throw new Error(sentinel);
        },
      }),
    },
  });
  const server = app.serve({ hostname: "127.0.0.1", port: 0, development: true });
  port = server.port;
}

if (port === undefined) {
  console.error("server did not report a port");
  process.exit(2);
}
console.log(`READY ${port}`);
