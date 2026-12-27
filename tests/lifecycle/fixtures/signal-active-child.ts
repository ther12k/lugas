/**
 * #517 qualification child: SIGTERM while HTTP, SSE, and WS are all active.
 * Mode via env LUGAS_517_MODE: "http-ws" (drain completes, disposal runs)
 * or "http-sse-ws" (open SSE holds the drain to the deadline, disposal is
 * withheld). The parent drives termination with a real SIGTERM; this
 * process never calls shutdown() itself.
 */
import { defineApp, json, route, service, sse, websocket } from "../../../src";

const mode = process.env.LUGAS_517_MODE ?? "http-ws";
const drainDeadlineMs = mode === "http-sse-ws" ? 900 : 3_000;

const app = defineApp({
  services: {
    svc: service({
      name: "svc",
      value: { open: true },
      dispose: () => {
        console.log("DISPOSED");
      },
    }),
  },
  routes: {
    "/slow": {
      GET: route({
        handler: async () => {
          console.log("SLOW-STARTED");
          await Bun.sleep(350);
          console.log("SLOW-DONE");
          return json(200, { slow: true });
        },
      }),
    },
    "/events": {
      GET: route({
        handler: () =>
          sse({
            start: (writer) => {
              writer.send({ event: "init", data: "open" });
              const timer = setInterval(() => writer.send({ event: "tick", data: "t" }), 60);
              return () => {
                clearInterval(timer);
                console.log("SSE-CLEANUP");
              };
            },
          }),
      }),
    },
    "/socket": { GET: websocket({ message: (ws, message) => { ws.send(message); } }) },
  },
});

const server = app.serve({
  hostname: "127.0.0.1",
  port: 0,
  shutdown: { signals: true, drainDeadlineMs },
});
// Registered after serve(), so the lifecycle handler's synchronous
// stop-accepting has already run when this marker prints.
process.on("SIGTERM", () => console.log("SIGTERM-SEEN"));
await server.lugasLifecycle.ready;
console.log(`READY ${server.port}`);
