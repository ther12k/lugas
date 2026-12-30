import { json, route } from "lugas";
import { z } from "zod";

export const validated = route({
  params: z.object({ id: z.coerce.number() }), // transformed output
  query: z.object({ q: z.string().optional() }),
  headers: z.object({ authorization: z.string() }),
  body: z.object({ name: z.string(), tags: z.array(z.string()).optional() }),
  // params.id is number; query.q is string | undefined
  handler: ({ params }) => json(200, { id: params.id }),
});
