import { createTestServer } from "lugas/testing";
import app from "./app";

const ts = createTestServer(app); // ephemeral port, typed .client included
const res = await ts.client.get("/users/:id", { params: { id: "42" }, query: {} });
console.log(res.status);
await ts.stop(); // deterministic cleanup
