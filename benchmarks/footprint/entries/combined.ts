import { defineApp } from "./import";
import { routes } from "./routes";

export const app = defineApp({
  routes,
  compression: true,
  etag: true,
  openapi: { document: { title: "Footprint", version: "1" } },
  logging: { access: true },
});
