import { app } from "./app";

const server = app.serve({ port: Number(process.env.PORT ?? 3000) });
console.log(`chat-dogfood listening on ${server.url}`);
