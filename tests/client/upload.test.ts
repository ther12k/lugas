/** #575 upload progress client. */
import { describe, expect, test } from "bun:test";
import { uploadFile, type UploadProgress, type UploadTransport } from "../../src/client/upload";

function fakeTransport(status = 201, responseText = "{\"id\":\"f1\"}") {
  const state = {
    headers: {} as Record<string, string>,
    withCredentials: false,
    sent: null as FormData | null,
    aborted: false,
  };
  const transport = (): UploadTransport => {
    const xhr: UploadTransport = {
      open: () => {},
      setRequestHeader: (name, value) => { state.headers[name] = value; },
      send: (body) => {
        state.sent = body;
        xhr.upload.onprogress?.({ loaded: 50, total: 100, lengthComputable: true });
        xhr.upload.onprogress?.({ loaded: 100, total: 100, lengthComputable: true });
        queueMicrotask(() => xhr.onload?.());
      },
      abort: () => { state.aborted = true; xhr.onabort?.(); },
      withCredentials: false,
      status,
      responseText,
      upload: { onprogress: null },
      onload: null,
      onerror: null,
      onabort: null,
    };
    Object.defineProperty(xhr, "withCredentials", {
      get: () => state.withCredentials,
      set: (value: boolean) => { state.withCredentials = value; },
    });
    return xhr;
  };
  return { state, transport };
}

describe("uploadFile (#575)", () => {
  test("progress, auth header, credentials, parsed result", async () => {
    const { state, transport } = fakeTransport();
    const progress: UploadProgress[] = [];
    const result = await uploadFile<{ id: string }>("https://app.test/upload", {
      file: new Blob(["hello"], { type: "text/plain" }),
      fileName: "hello.txt",
      fields: { channel: "general" },
      headers: async () => ({ authorization: "Bearer t1", "content-type": "text/plain" }),
      credentials: "include",
      transport,
      onProgress: (event) => progress.push(event),
    });
    expect(result.status).toBe(201);
    expect(result.data.id).toBe("f1");
    expect(progress.map((p) => p.fraction)).toEqual([0.5, 1]);
    expect(state.headers["authorization"]).toBe("Bearer t1");
    expect(state.headers["content-type"]).toBeUndefined();
    expect(state.withCredentials).toBe(true);
    expect(state.sent?.get("channel")).toBe("general");
    expect((state.sent?.get("file") as File).name).toBe("hello.txt");
  });

  test("abort signal rejects; invalid file fails closed", async () => {
    const { transport } = fakeTransport();
    const controller = new AbortController();
    controller.abort();
    await expect(uploadFile("https://app.test/upload", {
      file: new Blob(["x"]),
      signal: controller.signal,
      transport,
    })).rejects.toThrow("aborted");
    await expect(uploadFile("https://app.test/upload", {
      file: "nope" as never,
      transport,
    })).rejects.toThrow("Blob");
  });
});

describe("uploadFile credentials omit", () => {
  test("omit fails closed instead of sending same-origin cookies", async () => {
    const { transport } = fakeTransport();
    await expect(uploadFile("https://app.test/upload", {
      file: new Blob(["x"]),
      credentials: "omit",
      transport,
    })).rejects.toThrow("omit");
  });
});
