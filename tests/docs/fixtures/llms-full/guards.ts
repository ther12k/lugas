import { guard, json } from "lugas";

export const auth = guard({
  name: "auth",
  handler: () => json(401, { error: "unauthorized" }), // short-circuit
});

export const enrich = guard({
  name: "enrich",
  handler: () => ({ user: { id: "u1" } }), // merged into ctx
});
