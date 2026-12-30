import { guard, json } from "lugas";

export const authGuard = guard({
  name: "auth",
  handler: ({ request }) => (request.headers.get("authorization") ? {} : json(401, { error: "unauthorized" })),
});
