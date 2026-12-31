import { defineApp, json, route } from "lugas";
import { z } from "zod";

export default defineApp({
  routes: {
    "/users/:id": {
      GET: route({
        params: z.object({ id: z.string() }),
        handler: ({ params }) => params.id === "missing" ? json(404, { id: params.id }) : json(200, { id: params.id }),
      }),
    },
  },
});
