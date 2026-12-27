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
    (choice: unknown) => isRecord(choice) && isFinish(choice.finish_reason) &&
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

function observeSse() {
  const decoder = new TextDecoder();
  let partialLine = "";
  let afterCR = false;
  let eventType = "";
  let dataLines: string[] = [];
  const state = { meaningful: false, contentChars: 0, usage: undefined as Usage | undefined };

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
    push(chunk: Uint8Array) {
      const text = decoder.decode(chunk, { stream: true });
      // A CR ends the line immediately. Swallow an optional LF, even
      // when it arrives in a different chunk. Never dispatch at EOF.
      const endings = /[\r\n]/g;
      let start = 0;
      for (const match of text.matchAll(endings)) {
        const end = match.index;
        if (!(afterCR && end === start && match[0] === "\n")) {
          observeLine(partialLine + text.slice(start, end));
          partialLine = "";
        }
        afterCR = match[0] === "\r";
        start = end + 1;
      }
      if (start < text.length) {
        partialLine += text.slice(start);
        afterCR = false;
      }
    },
  };
}

/** Peek to a complete content/terminal event; relay the original byte chunks. */
export async function relaySse(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onEnd: (contentChars: number, finalUsage: Usage | undefined, clean: boolean) => void,
): Promise<ReadableStream<Uint8Array>> {
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  const { state, push } = observeSse();
  const prefix: Uint8Array[] = [];
  try {
    while (!state.meaningful) {
      const { done, value } = await abortable(signal, () => reader.read());
      signal.throwIfAborted();
      if (done) throw new UpstreamInvalid();
      push(value);
      prefix.push(value);
    }
  } catch (error) {
    cancel();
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
    onEnd(state.contentChars, state.usage, clean);
    if (clean) reader.releaseLock();
    else cancel();
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      onAbort = () => {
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
      try {
        const { done, value } = await reader.read();
        if (closed) return;
        if (done) {
          finish(true);
          controller.close();
        } else {
          push(value);
          controller.enqueue(value);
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
