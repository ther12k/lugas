# Chat dogfood (#570)

Slack/Bitrix-class reference on public Lugas APIs only: passkey login
(`createPasskeyManager`), cookie sessions (`createSessionManager` +
guard), CSRF origin guard, channels/messages, SSE realtime with
`Last-Event-ID` replay (`sse()` server, `subscribeSse` client), and
bounded multipart upload (`form()` + `uploadFile` progress client).

```sh
bun run examples/chat-dogfood/server.ts
bun examples/chat-dogfood/smoke.ts
```

Browser client sketch:

```ts
import { createClient, subscribeSse, uploadFile } from "lugas/client";

const api = createClient({ baseUrl: location.origin, credentials: "include" });
const events = subscribeSse<Message>(`${location.origin}/events`, {
  credentials: "include",
  onEvent: (event) => render(event.data),
});
await uploadFile(`${location.origin}/upload`, {
  file, credentials: "include",
  onProgress: ({ fraction }) => setBar(fraction),
});
```

Friction found while building this is tracked on #570. In-memory
stores only; production swaps credential/session/message stores and
serves over https so the `__Host-` session cookie applies.
