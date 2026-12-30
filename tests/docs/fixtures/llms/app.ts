import { defineApp, json, route } from "lugas";
import { z } from "zod";

const app = defineApp({
  routes: {
    "/users/:id": {
      GET: route({ params: z.object({ id: z.string() }), handler: ({ params }) => json(200, { id: params.id }) }),
    },
  },
});

export default app;
