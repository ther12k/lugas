/**
 * JSON media-type parsing and malformed body policy (M2-007).
 *
 * Enforces JSON-compatible Content-Type headers, reads the request body once,
 * and parses JSON payloads with strict error classification:
 * - 415 Problem Details for unsupported / missing media types
 * - 400 Problem Details for malformed JSON syntax with redacted details
 * - 413 Problem Details for bodies exceeding the byte budget
 * - Empty body returns `data: undefined` letting schemas decide validity
 * - Request cancellation / abort signals are preserved
 */
import { DEFAULT_BODY_BUDGET_BYTES, readBodyBytes } from "./body-budget";
import {
  createUnsupportedMediaTypeProblem,
  createMalformedJsonProblem,
  createBodyBudgetProblem,
} from "./validation-problem";

export { UNSUPPORTED_MEDIA_TYPE_URI, MALFORMED_JSON_URI } from "./validation-problem";

// Shared decoder: decode() without the stream option is stateless, so one
// instance serves every parse instead of allocating per request (#494).
const utf8Decoder = new TextDecoder();

export function isJsonMediaType(contentType: string | null | undefined): boolean {
  if (typeof contentType !== "string" || contentType.trim() === "") return false;
  const mediaType = contentType.split(";")[0]!.trim().toLowerCase();
  if (mediaType === "application/json" || mediaType === "application/problem+json") {
    return true;
  }
  if (mediaType.startsWith("application/") && mediaType.endsWith("+json")) {
    return true;
  }
  return false;
}

export type ParseJsonBodySuccess = {
  readonly ok: true;
  readonly data: unknown;
};

export type ParseJsonBodyFailure = {
  readonly ok: false;
  readonly response: Response;
  readonly error: "unsupported_media_type" | "malformed_json" | "body_budget_exceeded";
};

export type ParseJsonBodyResult = ParseJsonBodySuccess | ParseJsonBodyFailure;

export async function parseJsonBody(
  request: Request,
  budget = DEFAULT_BODY_BUDGET_BYTES,
  transportFramed = false,
): Promise<ParseJsonBodyResult> {
  if (request.signal?.aborted) {
    throw (request.signal as { readonly reason?: unknown }).reason ?? new DOMException("The operation was aborted.", "AbortError");
  }

  const contentType = request.headers.get("content-type");
  if (!isJsonMediaType(contentType)) {
    return {
      ok: false,
      response: createUnsupportedMediaTypeProblem(),
      error: "unsupported_media_type",
    };
  }

  let text: string;
  try {
    const bytes = await readBodyBytes(request, budget, transportFramed);
    if (bytes === false) {
      return {
        ok: false,
        response: createBodyBudgetProblem(),
        error: "body_budget_exceeded",
      };
    }
    text = bytes === null ? "" : utf8Decoder.decode(bytes);
  } catch (error) {
    if (request.signal?.aborted) {
      throw error;
    }
    return {
      ok: false,
      response: createMalformedJsonProblem(),
      error: "malformed_json",
    };
  }

  if (request.signal?.aborted) {
    throw (request.signal as { readonly reason?: unknown }).reason ?? new DOMException("The operation was aborted.", "AbortError");
  }

  if (text.trim() === "") {
    return {
      ok: true,
      data: undefined,
    };
  }

  try {
    const parsed = JSON.parse(text);
    return {
      ok: true,
      data: parsed,
    };
  } catch {
    return {
      ok: false,
      response: createMalformedJsonProblem(),
      error: "malformed_json",
    };
  }
}
