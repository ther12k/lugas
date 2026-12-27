/** Internal helpers for the showcase's untrusted upstream boundary. */
export class UpstreamInvalid extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasProviderError(value: Record<string, unknown>): boolean {
  return Object.hasOwn(value, "error") || value.type === "error" || value.object === "error";
}

function isFinish(value: unknown): boolean {
  return value === "stop" || value === "length" || value === "tool_calls" ||
    value === "content_filter" || value === "function_call";
}

export function isCompletion(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || hasProviderError(value)) return false;
  const { choices } = value;
  return Array.isArray(choices) && choices.length > 0 && choices.every(
    (choice: unknown) => isRecord(choice) && !hasProviderError(choice) && isFinish(choice.finish_reason) &&
      isRecord(choice.message) && choice.message.role === "assistant" &&
      (typeof choice.message.content === "string" || choice.message.content === null),
  );
}

type Usage = { prompt: number; completion: number };

function validTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function readUsage(value: unknown): Usage | undefined {
  if (!isRecord(value)) return;
  const { prompt_tokens: prompt, completion_tokens: completion } = value;
  if (validTokenCount(prompt) && validTokenCount(completion)) return { prompt, completion };
}

/** Stop waiting even if an injected adapter ignores its signal. */
export function abortable<T>(
  signal: AbortSignal,
  start: () => Promise<T>,
  discard?: (value: T) => void,
): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      start().then(
        (value) => {
          cleanup();
          if (signal.aborted) discard?.(value);
          else resolve(value);
        },
        (error: unknown) => {
          cleanup();
          reject(error);
        },
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function cancelBody(body: ReadableStream<Uint8Array> | null): void {
  // Cancellation is best effort and must not hold the refund or 502 open.
  if (body !== null && !body.locked) void body.cancel().catch(() => undefined);
}

/** Own the reader so cancellation stops consumption, not just the wait for JSON. */
export async function readJson(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<unknown> {
  const reader = body.getReader();
  const cancel = () => void reader.cancel(signal.reason).catch(() => undefined);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted) cancel();
    signal.throwIfAborted();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return JSON.parse(text + decoder.decode()) as unknown;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

function observeSse() {
  const decoder = new TextDecoder();
  let partialLine = "";
  let afterCR = false;
  let eventType = "";
  let dataLines: string[] = [];
  const state = { meaningful: false, terminal: false, contentChars: 0, usage: undefined as Usage | undefined };

  function observeLine(line: string) {
    if (line === "") {
      const data = dataLines.join("\n");
      const isError = eventType === "error";
      eventType = "";
      dataLines = [];
      if (isError) throw new UpstreamInvalid();
      if (data === "") return;
      if (data === "[DONE]") {
        state.meaningful = true;
        state.terminal = true;
        return;
      }
      let chunk: unknown;
      try {
        chunk = JSON.parse(data);
      } catch {
        throw new UpstreamInvalid();
      }
      if (!isRecord(chunk) || hasProviderError(chunk)) throw new UpstreamInvalid();
      const { choices, usage } = chunk;
      if (!Array.isArray(choices) && !(choices === undefined && usage !== undefined)) {
        throw new UpstreamInvalid();
      }
      if (Array.isArray(choices)) {
        let contentChars = 0;
        let finished = false;
        for (const choice of choices as unknown[]) {
          if (!isRecord(choice) || hasProviderError(choice)) throw new UpstreamInvalid();
          const { delta, finish_reason: finish } = choice;
          if (finish != null && !isFinish(finish)) throw new UpstreamInvalid();
          if (delta !== undefined) {
            if (!isRecord(delta) || (delta.content != null && typeof delta.content !== "string")) {
              throw new UpstreamInvalid();
            }
            if (typeof delta.content === "string") contentChars += delta.content.length;
          }
          if (isFinish(finish)) finished = true;
        }
        state.contentChars += contentChars;
        if (finished || contentChars > 0) state.meaningful = true;
      }
      state.usage = readUsage(usage) ?? state.usage;
      return;
    }
    // SSE fields are case-sensitive, with at most one optional space after ':'.
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + (line[colon + 1] === " " ? 2 : 1));
    if (field === "data") dataLines.push(value);
    if (field === "event") eventType = value;
  }

  return {
    state,
    push(chunk: Uint8Array): number | undefined {
      // CR/LF are single ASCII bytes in UTF-8. Keep the byte offset so
      // [DONE] can cut off even trailing data in the same upstream chunk.
      let start = 0;
      for (let end = 0; end < chunk.length; end++) {
        const byte = chunk[end];
        if (byte !== 13 && byte !== 10) continue;
        // Decode through the line ending to flush any split UTF-8 character.
        const line = decoder.decode(chunk.subarray(start, end + 1), { stream: true }).slice(0, -1);
        if (!(afterCR && end === start && byte === 10)) {
          observeLine(partialLine + line);
          partialLine = "";
        }
        afterCR = byte === 13;
        start = end + 1;
        if (state.terminal) return afterCR && chunk[start] === 10 ? start + 1 : start;
      }
      if (start < chunk.length) {
        partialLine += decoder.decode(chunk.subarray(start), { stream: true });
        afterCR = false;
      }
    },
  };
}

/** Peek to a complete content/terminal event; relay original bytes through [DONE]. */
export async function relaySse(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onEnd: (contentChars: number, finalUsage: Usage | undefined, clean: boolean) => void,
): Promise<ReadableStream<Uint8Array>> {
  const reader = body.getReader();
  const { state, push } = observeSse();
  const prefix: Uint8Array[] = [];
  let readerStopped = false;
  let settled = false;
  let terminalLf: Promise<Uint8Array | undefined> | undefined;

  function stopReader(eof = false) {
    if (readerStopped) return;
    readerStopped = true;
    if (!eof) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  function settle(clean: boolean) {
    if (settled) return;
    settled = true;
    onEnd(state.contentChars, state.usage, clean);
  }

  function observeBytes(value: Uint8Array) {
    const cut = push(value);
    if (cut === undefined) return value;
    settle(true);
    if (cut === value.length && value[cut - 1] === 13) {
      // CR already completes the event. Preserve a split LF if it is
      // ready now, without waiting for the transport or parsing any suffix.
      terminalLf = Promise.race([reader.read(), Promise.resolve(undefined)])
        .then((result) => {
          const next = result?.value;
          return next?.[0] === 10 ? next.subarray(0, 1) : undefined;
        }, () => undefined)
        .finally(() => stopReader());
    } else {
      stopReader();
    }
    return value.subarray(0, cut);
  }

  try {
    while (!state.meaningful) {
      const { done, value } = await abortable(signal, () => reader.read());
      signal.throwIfAborted();
      if (done) throw new UpstreamInvalid();
      prefix.push(observeBytes(value));
    }
  } catch (error) {
    stopReader();
    throw error;
  }

  let closed = false;
  let prefixIndex = 0;
  let onAbort: () => void;
  function finish(clean: boolean) {
    if (closed) return;
    closed = true;
    prefix.length = 0;
    signal.removeEventListener("abort", onAbort);
    settle(clean);
    stopReader(clean);
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      onAbort = () => {
        if (state.terminal) return; // The upstream is no longer needed to finish.
        finish(false);
        controller.close();
      };
      signal.addEventListener("abort", onAbort, { once: true });
    },
    async pull(controller) {
      const buffered = prefix[prefixIndex];
      if (buffered !== undefined) {
        if (++prefixIndex === prefix.length) prefix.length = 0;
        controller.enqueue(buffered);
        return;
      }
      if (state.terminal) {
        const lf = terminalLf === undefined ? undefined : await terminalLf;
        if (closed) return;
        if (lf !== undefined) controller.enqueue(lf);
        finish(true);
        controller.close();
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (closed) return;
        if (done) {
          // EOF without [DONE] is a truncated stream, not a clean end:
          // reported usage must not settle the full reservation.
          finish(false);
          controller.close();
        } else {
          controller.enqueue(observeBytes(value));
        }
      } catch {
        if (closed) return;
        finish(false);
        controller.close();
      }
    },
    cancel() {
      finish(false);
    },
  });
}
