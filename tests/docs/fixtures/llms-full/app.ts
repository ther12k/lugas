import { defineApp, guard, json, route } from "lugas";
import { z } from "zod";

const authGuard = guard({
  name: "auth",
  handler: ({ request }) => (request.headers.get("authorization") ? {} : json(401, { error: "unauthorized" })),
});

const app = defineApp({
  routes: {
    "/users/:id": {
      GET: route({
        params: z.object({ id: z.string() }),
        query: z.object({ verbose: z.boolean().optional() }),
        handler: ({ params }) => json(200, { id: params.id }),
      }),
    },
    "/users": {
      POST: route({
        body: z.object({ name: z.string() }),
        before: [authGuard],
        handler: ({ body }) => json(201, { created: true, name: body.name }),
      }),
    },
  },
});

export default app;
