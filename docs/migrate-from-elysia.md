# Migrating from Elysia to Lugas

## Concept mapping

| Elysia | Lugas |
|---|---|
| `new Elysia()` | `defineApp()` |
| `.get(path, handler)` | `routes[path].GET = route({ handler })` |
| `.ws(path, handlers)` | `routes[path].GET = websocket({ message, open, close })` |
| `.guard()` | `before: [guard()]` on individual routes |
| `t.Object({...})` | `z.object({...})` (Standard Schema) |
| `.derive()` | Guard enrichment objects |
| Treaty (client) | `createClient<API>()` |

## Migrating WebSockets

Declare `GET: websocket({ before, message, open, close })` in the `defineApp` route map.
Lugas runs handshake validation and `before` guards before Bun upgrades the connection.
A guard can return HTTP `401` or `403` without `open` ever running. After upgrade,
handlers receive Bun's native `ServerWebSocket`. Use `close` for per-socket cleanup.
See the [WebSocket guide](./websockets.md) and [runnable echo example](../examples/websockets/README.md).

Check three things before moving an existing endpoint:

- **Route ownership:** Move the existing `GET` path rather than registering it twice. Lugas dispatches all WebSocket routes through one Bun handler. Keep callbacks on the route; competing callbacks in `serve()` fail with `LUGAS_WS_002`.
- **Socket limits:** Use `app.serve({ websocket: { idleTimeout: 120, maxPayloadLength: 2 * 1024 * 1024 } })` for a 120-second idle timeout and 2 MiB incoming message limit. These [listener limits](./websockets.md#listener-limits) apply to all WebSocket routes on that server, not individual paths.
- **Message codec:** The required `message` handler receives text (`string`) or binary (`Uint8Array`). Lugas has no built-in message codec. Decode and validate payloads in the handler, not in the handshake schemas.

## Other migration differences

- **OpenAPI:** `defineApp({ openapi })` generates an [OpenAPI 3.1 document](./openapi.md) from routes and request schemas. Validators without Standard JSON Schema support contribute only presence information. Check the generated document before reusing a client generator.
- **Cookies:** Use [`parseCookies(request)` and `cookie(name, value, attrs)`](./cookies.md) to read cookies and serialize `Set-Cookie` headers.
- **Hooks:** Lugas has app-wide [`onError` and `notFound`](./responses.md#notfound-and-onerror) handlers. For request checks, use [route guards](./guards.md); [telemetry callbacks](./telemetry.md) observe requests but cannot reject them.

## When to stay on Elysia

- You depend on Elysia plugins. Lugas has no compatible plugin system.
- You need Elysia's global `onRequest` hook to intercept requests before routing.

## Coexistence

Lugas and Elysia can coexist on different ports during migration. No shared state is required.
