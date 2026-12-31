import { defineApp } from "./import";
import { routes } from "./routes";

export const app = defineApp({
  routes,
  cors: { origin: "https://example.test" },
  secureHeaders: true,
});
