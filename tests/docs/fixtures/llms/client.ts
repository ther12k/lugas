import { createClient, routeTree } from "lugas/client";
import type { AppContract } from "lugas";
import type app from "./app";

const client = createClient<AppContract<typeof app>>({ baseUrl: "http://localhost:3000" });
const api = routeTree(client, { "/users/:id": ["get"] } as const);
const result = await api.users({ id: "42" }).get();
if (result.ok) console.log(result.data.id); // { id: string }
