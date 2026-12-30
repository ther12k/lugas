/**
 * Typed SSE client subscription (#574): fetch-stream transport so auth
 * headers and cookie credentials work (native EventSource cannot set
 * headers), reconnect with Last-Event-ID replay, heartbeat watchdog,
 * bounded event buffer. Server contract: emit monotonically increasing
 * `id` per event and honor `Last-Event-ID` on reconnect (docs/sse.md).
 */
import type {
  ClientCredentials,
  ClientFetch,
  ClientHeadersProvider,
} from "./create-client";

export type SseClientEvent<TData> = {
  readonly id: string | null;
  readonly event: string;
  readonly data: TData;
  readonly raw: string;
};

export type SseSubscribeOptions<TData> = {
  /** Static headers or per-(re)connect provider (token refresh). */
  readonly headers?: ClientHeadersProvider | undefined;
  readonly credentials?: ClientCredentials | undefined;
  readonly fetch?: ClientFetch | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Resume cursor sent as Last-Event-ID on the first connect. */
  readonly lastEventId?: string | undefined;
  /** Parse raw data into TData. Default: JSON.parse, raw string on failure. */
  readonly parse?: ((raw: string, event: string) => TData) | undefined;
  readonly onEvent: (event: SseClientEvent<TData>) => void;
  readonly onOpen?: (() => void) | undefined;
  readonly onError?: ((error: Error) => void) | undefined;
  /** Reconnect backoff. Default initial 1s, max 30s, unlimited attempts. */
  readonly reconnect?: {
    readonly initialDelayMs?: number | undefined;
    readonly maxDelayMs?: number | undefined;
    readonly maxAttempts?: number | undefined;
  } | undefined;
  /** Abort + reconnect when no bytes arrive for this long. Default 45s; 0 disables. */
  readonly heartbeatTimeoutMs?: number | undefined;
  /** Bounded buffer: one event larger than this fails the stream. Default 1 MiB. */
  readonly maxEventBytes?: number | undefined;
  /** Injectable delay for tests. */
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
};

export type SseSubscription = {
  close(): void;
  /** Resolves when the subscription ends (close, auth failure, attempts exhausted). */
  readonly done: Promise<void>;
  readonly lastEventId: string | null;
};

const PREFIX = "LUGAS_SSE_CLIENT_001:";
function fail(detail: string): never {
  throw new Error(`${PREFIX} ${detail}`);
}

export function subscribeSse<TData = unknown>(
  url: string | URL,
  options: SseSubscribeOptions<TData>,
): SseSubscription {
  if (typeof options !== "object" || options === null) fail("options must be an object");
  if (typeof options.onEvent !== "function") fail("onEvent must be a function");
  if (options.credentials !== undefined
    && options.credentials !== "omit"
    && options.credentials !== "same-origin"
    && options.credentials !== "include") {
    fail('credentials must be "omit", "same-origin", or "include"');
  }
  const target = url instanceof URL ? url.href : url;
  if (typeof target !== "string" || target.length === 0) fail("url must be a non-empty string or URL");
  const initialDelay = options.reconnect?.initialDelayMs ?? 1_000;
  const maxDelay = options.reconnect?.maxDelayMs ?? 30_000;
  const maxAttempts = options.reconnect?.maxAttempts ?? Number.POSITIVE_INFINITY;
  const heartbeatTimeout = options.heartbeatTimeoutMs ?? 45_000;
  const maxEventBytes = options.maxEventBytes ?? 1_048_576;
  for (const [name, value] of [
    ["reconnect.initialDelayMs", initialDelay],
    ["reconnect.maxDelayMs", maxDelay],
    ["heartbeatTimeoutMs", heartbeatTimeout],
    ["maxEventBytes", maxEventBytes],
  ] as const) {
    if (!Number.isFinite(value) || value < 0) fail(`${name} must be a finite number >= 0`);
  }
  if (maxEventBytes === 0) fail("maxEventBytes must be > 0");
  if (!(maxAttempts === Number.POSITIVE_INFINITY
    || (Number.isInteger(maxAttempts) && maxAttempts >= 0))) {
    fail("reconnect.maxAttempts must be a non-negative integer or Infinity");
  }
  const doFetch = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const parse = options.parse ?? ((raw: string) => {
    try { return JSON.parse(raw) as TData; } catch { return raw as TData; }
  });

  let closed = options.signal?.aborted === true;
  let lastEventId: string | null = options.lastEventId ?? null;
  let attemptController: AbortController | null = null;
  const onExternalAbort = () => close();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  const close = () => {
    if (closed) return;
    closed = true;
    options.signal?.removeEventListener("abort", onExternalAbort);
    attemptController?.abort();
  };

  const run = async (): Promise<void> => {
    let attempt = 0;
    let serverRetryMs: number | null = null;
    while (!closed) {
      attemptController = new AbortController();
      const controller = attemptController;
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const armWatchdog = () => {
        if (heartbeatTimeout === 0) return;
        clearTimeout(watchdog);
        watchdog = setTimeout(() => controller.abort(), heartbeatTimeout);
      };
      try {
        const provided = typeof options.headers === "function"
          ? await options.headers()
          : options.headers;
        if (closed) break;
        const headers: Record<string, string> = { accept: "text/event-stream" };
        if (provided) {
          for (const [name, value] of Object.entries(provided)) {
            if (value !== undefined) headers[name] = value;
          }
        }
        if (lastEventId !== null) headers["last-event-id"] = lastEventId;
        const init: Record<string, unknown> = {
          method: "GET",
          headers,
          signal: controller.signal,
        };
        if (options.credentials !== undefined) init["credentials"] = options.credentials;
        const response = await doFetch(target, init as RequestInit);
        if (response.status === 401 || response.status === 403) {
          options.onError?.(new Error(`${PREFIX} stream rejected with ${response.status}; not retrying`));
          break;
        }
        if (!response.ok || response.body === null) {
          throw new Error(`${PREFIX} stream connect failed with ${response.status}`);
        }
        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.includes("text/event-stream")) {
          throw new Error(`${PREFIX} unexpected content-type ${contentType}`);
        }
        attempt = 0;
        options.onOpen?.();
        armWatchdog();
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const encoder = new TextEncoder();
        let buffer = "";
        let dataLines: string[] = [];
        let eventName = "message";
        let eventId: string | null = null;
        let eventBytes = 0;
        const dispatch = () => {
          if (eventId !== null) lastEventId = eventId;
          const raw = dataLines.join("\n");
          const hadData = dataLines.length > 0;
          const name = eventName === "" ? "message" : eventName;
          const id = eventId ?? lastEventId;
          dataLines = [];
          eventName = "message";
          eventId = null;
          eventBytes = 0;
          // id-only / comment frame: cursor updated, nothing to emit.
          if (!hadData) return;
          try {
            options.onEvent({ id, event: name, data: parse(raw, name), raw });
          } catch (error) {
            // Consumer/parse failure is not a transport failure: report
            // and keep the stream, never reconnect-loop on it.
            options.onError?.(error instanceof Error ? error : new Error(String(error)));
          }
        };
        const handleLine = (line: string) => {
          eventBytes += encoder.encode(line).length + 1;
          if (eventBytes > maxEventBytes) {
            throw new Error(`${PREFIX} event exceeded maxEventBytes ${maxEventBytes}`);
          }
          if (line === "") {
            dispatch();
          } else if (line.startsWith(":")) {
            // comment / heartbeat
          } else {
            const colon = line.indexOf(":");
            const field = colon === -1 ? line : line.slice(0, colon);
            let fieldValue = colon === -1 ? "" : line.slice(colon + 1);
            if (fieldValue.startsWith(" ")) fieldValue = fieldValue.slice(1);
            if (field === "data") dataLines.push(fieldValue);
            else if (field === "event") eventName = fieldValue;
            else if (field === "id" && !fieldValue.includes("\0")) eventId = fieldValue;
            else if (field === "retry" && /^\d+$/.test(fieldValue)) {
              serverRetryMs = Number(fieldValue);
            }
          }
        };
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            armWatchdog();
            buffer += decoder.decode(value, { stream: true });
            if (encoder.encode(buffer).length > maxEventBytes) {
              throw new Error(`${PREFIX} event exceeded maxEventBytes ${maxEventBytes}`);
            }
            for (;;) {
              const lf = buffer.indexOf("\n");
              const cr = buffer.indexOf("\r");
              let index = -1;
              let width = 1;
              if (cr !== -1 && (lf === -1 || cr < lf)) {
                if (cr === buffer.length - 1) break; // may be CRLF split across chunks
                index = cr;
                width = buffer[cr + 1] === "\n" ? 2 : 1;
              } else if (lf !== -1) {
                index = lf;
              }
              if (index === -1) break;
              const line = buffer.slice(0, index);
              buffer = buffer.slice(index + width);
              handleLine(line);
            }
          }
          buffer += decoder.decode();
          if (buffer.endsWith("\r")) buffer = buffer.slice(0, -1);
          if (buffer !== "") handleLine(buffer);
          dispatch();
        } finally {
          // Never leave an abandoned response running after failure/close.
          await reader.cancel().catch(() => {});
        }
            } else if (line.startsWith(":")) {
              // comment / heartbeat
            } else {
              const colon = line.indexOf(":");
              const field = colon === -1 ? line : line.slice(0, colon);
              let fieldValue = colon === -1 ? "" : line.slice(colon + 1);
              if (fieldValue.startsWith(" ")) fieldValue = fieldValue.slice(1);
              if (field === "data") dataLines.push(fieldValue);
              else if (field === "event") eventName = fieldValue;
              else if (field === "id" && !fieldValue.includes("\0")) eventId = fieldValue;
              else if (field === "retry" && /^\d+$/.test(fieldValue)) {
                serverRetryMs = Number(fieldValue);
              }
            }
            newline = buffer.indexOf("\n");
          }
        }
        dispatch();
      } catch (error) {
        if (closed) break;
        options.onError?.(error instanceof Error ? error : new Error(String(error)));
      } finally {
        clearTimeout(watchdog);
      }
      if (closed) break;
      attempt += 1;
      if (attempt > maxAttempts) break;
      const base = serverRetryMs ?? Math.min(maxDelay, initialDelay * 2 ** (attempt - 1));
      await sleep(Math.min(maxDelay, base));
    }
  };

  const done = run().finally(() => {
    options.signal?.removeEventListener("abort", onExternalAbort);
  });
  return {
    close,
    done,
    get lastEventId() { return lastEventId; },
  };
}
