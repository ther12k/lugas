import { route, text } from "./import";

export const routes = { "/": { GET: route({ handler: () => text(200, "ok") }) } };
