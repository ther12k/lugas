import { createClient } from "lugas/client";
import type { AppContract } from "lugas";
import type app from "./app";

type API = AppContract<typeof app>;
const client = createClient<API>({ baseUrl: "https://api.example.com" });

// Path restrictions are compile-time enforced:
const res = await client.get("/users/:id", { params: { id: "42" }, query: { verbose: true } });
if (res.ok) console.log(res.data.id);
else console.log(res.status, res.error);
