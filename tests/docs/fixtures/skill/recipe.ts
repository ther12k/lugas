import { defineApp, guard, json, route } from "lugas";
import { createTestServer } from "lugas/testing";
import { z } from "zod";

// Guard: Response short-circuits, object enriches ctx. DEMO token
// check only — replace with real token verification in production.
const auth = guard({
  name: "auth",
  handler: ({ request }) =>
    request.headers.get("authorization") === "Bearer token" ? { userId: "u1" } : json(401, { error: "unauthorized" }),
});

const app = defineApp({
  routes: {
    "/users": {
      POST: route({
        headers: z.object({ authorization: z.string() }),
        body: z.object({ name: z.string() }),
        before: [auth],
        handler: ({ body, userId }) => json(201, { id: userId, name: body.name }),
      }),
    },
  },
});

// Test: ephemeral server, typed client, always stop in finally.
const ts = createTestServer(app);
try {
  const res = await ts.client.post("/users", {
    headers: { authorization: "Bearer token" },
    body: { name: "Ada" },
  });
  console.log(res.status); // 201
} finally {
  await ts.stop();
}
