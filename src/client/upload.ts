/**
 * Upload with progress (#575). Fetch has no upload-progress events, so
 * the transport is XMLHttpRequest (browser); the factory is injectable
 * for tests and non-browser hosts. Auth headers resolve per upload via
 * the same provider shape as the typed client; cookie sessions use
 * `credentials: "include"` (XHR withCredentials).
 */
import type { ClientCredentials, ClientHeadersProvider } from "./create-client";

export type UploadProgress = {
  readonly loaded: number;
  readonly total: number;
  /** 0..1 when total is known, otherwise null. */
  readonly fraction: number | null;
};

export type UploadResult<TData> = {
  readonly status: number;
  readonly data: TData;
  readonly raw: string;
};

/** Minimal XHR surface used; the real XMLHttpRequest satisfies it. */
export type UploadTransport = {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: FormData): void;
  abort(): void;
  withCredentials: boolean;
  readonly status: number;
  readonly responseText: string;
  upload: { onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
};

export type UploadOptions<TData> = {
  readonly file: Blob;
  readonly fieldName?: string | undefined;
  readonly fileName?: string | undefined;
  readonly fields?: Readonly<Record<string, string>> | undefined;
  readonly headers?: ClientHeadersProvider | undefined;
  readonly credentials?: ClientCredentials | undefined;
  readonly onProgress?: ((progress: UploadProgress) => void) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly parse?: ((raw: string, status: number) => TData) | undefined;
  readonly transport?: (() => UploadTransport) | undefined;
};

const PREFIX = "LUGAS_UPLOAD_001:";
function fail(detail: string): never {
  throw new Error(`${PREFIX} ${detail}`);
}

export async function uploadFile<TData = unknown>(
  url: string | URL,
  options: UploadOptions<TData>,
): Promise<UploadResult<TData>> {
  if (typeof options !== "object" || options === null) fail("options must be an object");
  if (!(options.file instanceof Blob)) fail("file must be a Blob/File");
  const target = url instanceof URL ? url.href : url;
  if (typeof target !== "string" || target.length === 0) fail("url must be a non-empty string or URL");
  if (options.credentials !== undefined
    && options.credentials !== "omit"
    && options.credentials !== "same-origin"
    && options.credentials !== "include") {
    fail('credentials must be "omit", "same-origin", or "include"');
  }
  if (options.credentials === "omit") {
    // XHR cannot suppress same-origin cookies; fail closed instead of
    // silently sending them.
    fail('credentials "omit" is not supported by the XHR transport');
  }
  if (options.signal?.aborted) fail("upload aborted before start");

  const provided = typeof options.headers === "function"
    ? await options.headers()
    : options.headers;
  if (options.signal?.aborted) fail("upload aborted before start");

  const form = new FormData();
  if (options.fields) {
    for (const [name, value] of Object.entries(options.fields)) form.append(name, value);
  }
  form.append(options.fieldName ?? "file", options.file, options.fileName ?? "upload");

  const create = options.transport ?? (() => {
    const ctor = (globalThis as Record<string, unknown>)["XMLHttpRequest"] as
      | (new () => UploadTransport)
      | undefined;
    if (typeof ctor !== "function") {
      fail("XMLHttpRequest unavailable; inject options.transport");
    }
    return new ctor();
  });
  const xhr = create();
  return new Promise<UploadResult<TData>>((resolve, reject) => {
    const onAbort = () => xhr.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => options.signal?.removeEventListener("abort", onAbort);
    try {
    xhr.open("POST", target);
    xhr.withCredentials = options.credentials === "include";
    if (provided) {
      for (const [name, value] of Object.entries(provided)) {
        // Content-Type is set by the platform with the multipart boundary.
        if (value !== undefined && name.toLowerCase() !== "content-type") {
          xhr.setRequestHeader(name, value);
        }
      }
    }
    xhr.upload.onprogress = (event) => {
      options.onProgress?.({
        loaded: event.loaded,
        total: event.total,
        fraction: event.lengthComputable && event.total > 0
          ? Math.min(1, event.loaded / event.total)
          : null,
      });
    };
    xhr.onload = () => {
      cleanup();
      const raw = xhr.responseText;
      const parse = options.parse ?? ((text: string) => {
        try { return JSON.parse(text) as TData; } catch { return text as TData; }
      });
      try {
        resolve({ status: xhr.status, data: parse(raw, xhr.status), raw });
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    };
    } catch (error) {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    xhr.onerror = () => {
      cleanup();
      reject(new Error(`${PREFIX} upload network error`));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new Error(`${PREFIX} upload aborted`));
    };
    try {
      xhr.send(form);
    } catch (error) {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}
