/**
 * Body budget selection and clamping (ADR-0019, SEC-001).
 *
 * A route override takes precedence over the application default, which
 * takes precedence over the 1 MiB parser default. The explicit serve-time
 * `maxRequestBodySize` of the listener that accepted the request clamps
 * the selected budget — ceilings are bound per listener (Bun passes the
 * receiving server to route handlers), never through a mutable app-wide
 * slot, so concurrent listeners with different ceilings stay independent.
 * `serve()` rejects only explicit budgets above its own ceiling at
 * startup (LUGAS_BODY_003).
 */
export const DEFAULT_BODY_BUDGET_BYTES = 1024 * 1024;

const transportRequests = new WeakSet<Request>();

/** Mark the original request at the Bun listener's route entry point. */
export function markTransportRequest(request: Request): void {
  transportRequests.add(request);
}

export function isTransportRequest(request: Request): boolean {
  return transportRequests.has(request);
}

export type BudgetsContext = {
  /** Application default budget in bytes (`defineApp({ bodyBudget })`). */
  readonly appDefault: number | undefined;
  /**
   * Explicit ceiling per serving listener, keyed by the Bun server object
   * that accepted the connection. Registered by `serveApp()` only after a
   * successful bind; a failed serve registers nothing. The wrapper object
   * distinguishes "listener without a configured ceiling" from "unknown
   * server". Weak keys let stopped listeners be collected.
   */
  readonly ceilingsByServer: WeakMap<object, { readonly ceiling: number | undefined }>;
  /** Every explicitly configured route budget (startup audit + rejection). */
  readonly routeBudgets: number[];
};

export function createBudgetsContext(appDefault: number | undefined): BudgetsContext {
  return { appDefault, ceilingsByServer: new WeakMap(), routeBudgets: [] };
}

/** Bind a listener's explicit ceiling (undefined = none configured). */
export function registerServerCeiling(
  budgets: BudgetsContext,
  server: object,
  ceiling: number | undefined,
): void {
  budgets.ceilingsByServer.set(server, { ceiling });
}

/**
 * Overflow-safe `Content-Length` pre-read check shared by both parsers
 * (SEC-001): a decimal length beyond JS's finite numeric range must still
 * refuse before reading, so digit strings are compared as text, never via
 * `Number(...)` (which yields `Infinity` and would skip the check).
 * Non-decimal values return false — streamed byte counting is the backstop.
 */
export function contentLengthExceedsBudget(header: string | null, budget: number): boolean {
  if (header === null) return false;
  const digits = header.trim().replace(/^0+(?=\d)/, "");
  if (!/^\d+$/.test(digits)) return false;
  const budgetDigits = String(budget);
  if (digits.length !== budgetDigits.length) return digits.length > budgetDigits.length;
  return digits > budgetDigits;
}

export function resolveEffectiveBudget(
  routeBudget: number | undefined,
  budgets: BudgetsContext | undefined,
  server?: object | undefined,
): number {
  const selected = routeBudget ?? budgets?.appDefault ?? DEFAULT_BODY_BUDGET_BYTES;
  // Only the receiving listener's ceiling clamps. A handler invoked
  // without a server (direct pipeline use) has no listener ceiling; the
  // selected budget — 1 MiB by default — still applies.
  const ceiling = server !== undefined ? budgets?.ceilingsByServer.get(server)?.ceiling : undefined;
  return ceiling !== undefined ? Math.min(selected, ceiling) : selected;
}

/**
 * Bounded body consumption shared by the JSON and multipart parsers
 * (SEC-001). Returns the buffered bytes, `null` for a bodyless request, or
 * `false` when the budget is exceeded.
 *
 * Two paths, same contract (413 above the budget, per-listener ceiling and
 * route override already folded into `budget` by the caller):
 *
 * - Native fast path: only when the caller proves the request is
 *   transport-framed (`transportFramed`, i.e. accepted by a Bun listener, so
 *   the stream is framed by the wire headers and cannot run past a declared
 *   Content-Length), the declared Content-Length is a plain decimal within
 *   the budget, and no Transfer-Encoding is present. The body is then read
 *   with the platform `arrayBuffer()` and the received byte length is
 *   verified against the budget as a backstop.
 * - Bounded reader: everything else — chunked / no Content-Length,
 *   non-decimal or duplicate Content-Length, Transfer-Encoding present, or
 *   a synthetic/direct-pipeline request whose headers are caller-asserted
 *   rather than transport framing (an understated Content-Length there must
 *   never be trusted). Bytes are counted while streaming and reading stops
 *   (stream cancelled) the moment the budget is exceeded. A Content-Length
 *   above the budget refuses before reading at all on both paths.
 */
function isNativeFastPathEligible(
  request: Request,
  contentLength: string | null,
  transportFramed: boolean,
): boolean {
  return (
    transportFramed &&
    contentLength !== null &&
    /^\d+$/.test(contentLength.trim()) &&
    request.headers.get("transfer-encoding") === null
  );
}

export async function readBodyBytes(
  request: Request,
  budget: number,
  transportFramed: boolean,
): Promise<Uint8Array<ArrayBuffer> | null | false> {
  const contentLength = request.headers.get("content-length");
  if (contentLengthExceedsBudget(contentLength, budget)) return false;
  if (request.body === null) return null;
  if (isNativeFastPathEligible(request, contentLength, transportFramed)) {
    const bytes = new Uint8Array(await request.arrayBuffer());
    return bytes.byteLength > budget ? false : bytes;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.byteLength === 0) continue;
    received += value.byteLength;
    if (received > budget) {
      try {
        await reader.cancel();
      } catch {
        // stream already errored/aborted; the failure response stands
      }
      return false;
    }
    // Snapshot before the next pull: producers may reuse backing storage,
    // and a Bun Buffer's slice() would only create another view.
    chunks.push(new Uint8Array(value));
  }
  // Single chunk (the common small-JSON case): the snapshot above is
  // already an owned copy, so return it instead of allocating and
  // copying a second time into a concat buffer.
  if (chunks.length === 1) return chunks[0]!;
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const utf8Decoder = new TextDecoder();

/**
 * Text variant for the JSON parser (#494). Same SEC-001 contract as
 * {@link readBodyBytes}; returns the decoded text, `null` for a bodyless
 * request, or `false` when the budget is exceeded.
 *
 * The platform `text()` decode is used only for the common small-body
 * case: transport-framed, plain-decimal Content-Length, no
 * Transfer-Encoding, and a declared length no greater than
 * floor((budget - 3) / 3). That threshold is what keeps the
 * received-byte backstop exact without re-encoding: each decoded
 * UTF-16 code unit accounts for at most 3 received UTF-8 bytes (BMP
 * characters take 1 unit for 1-3 bytes, astral characters 2 units for
 * 4 bytes, and an invalid sequence yields a replacement unit after at
 * most 3 bytes), plus at most 3 bytes for a stripped BOM. A decode
 * longer than the threshold can only mean the framing was violated
 * (understated Content-Length), and fails closed. Larger declared
 * bodies keep the `arrayBuffer()` path
 * with its exact received-byte check; every non-eligible shape keeps
 * the bounded counting reader.
 */
export async function readBodyText(
  request: Request,
  budget: number,
  transportFramed: boolean,
): Promise<string | null | false> {
  const contentLength = request.headers.get("content-length");
  if (contentLengthExceedsBudget(contentLength, budget)) return false;
  if (request.body === null) return null;
  const textThreshold = Math.floor((budget - 3) / 3);
  if (
    textThreshold >= 0 &&
    isNativeFastPathEligible(request, contentLength, transportFramed) &&
    !contentLengthExceedsBudget(contentLength, textThreshold)
  ) {
    const text = await request.text();
    return text.length > textThreshold ? false : text;
  }
  const bytes = await readBodyBytes(request, budget, transportFramed);
  return bytes === null || bytes === false ? bytes : utf8Decoder.decode(bytes);
}
