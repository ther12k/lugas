/**
 * Fullstack reference real-browser qualification (#494 follow-up to the
 * muse-anak gated slice): the built SPA shell + `/assets/browser.js`
 * bundle run in a real Chromium-family browser against the live Lugas
 * server, and the page's own submit flow (create -> fetch -> patch ->
 * list -> typed 404/422 -> delete) completes with no console errors.
 *
 * Desktop and mobile viewports are both exercised and screenshot
 * dimensions are asserted from the PNG header, so a blank or
 * wrong-viewport render cannot pass silently. Skips when no browser is
 * available; LUGAS_REQUIRE_BROWSER=1 fails instead (browser-env).
 */
import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFullstackFrontend } from "../../examples/fullstack/build";
import { createFullstackApp } from "../../examples/fullstack/app";
import { browserAvailable, requireBrowser } from "./browser-env";
import { CdpBrowser } from "./cdp";

function pngDimensions(base64: string): { width: number; height: number } {
  const bytes = Buffer.from(base64, "base64");
  // PNG signature + IHDR width/height at fixed offsets.
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe.skipIf(!browserAvailable)("fullstack reference: real-browser qualification", () => {
  test("page submit flow completes on desktop and mobile viewports", async () => {
    const distDir = await mkdtemp(join(tmpdir(), "lugas-fullstack-browser-"));
    const built = await buildFullstackFrontend(distDir);
    expect(built.bundleBytes).toBeGreaterThan(0);
    const server = createFullstackApp(distDir).serve({ port: 0, development: false });
    const origin = new URL(server.url).origin;
    const browser = await CdpBrowser.launch(requireBrowser());
    try {
      for (const viewport of [
        { width: 1280, height: 800, mobile: false },
        { width: 390, height: 844, mobile: true },
      ]) {
        const title = `Browser qualification ${viewport.width}x${viewport.height}`;
        const inspection = await browser.inspectPage(
          `${origin}/`,
          `(async () => {
              const input = document.querySelector("#note-title");
              const form = document.querySelector("#note-form");
              const output = document.querySelector("#note-output");
              if (!input || !form || !output) {
                return JSON.stringify({ error: "page wiring missing" });
              }
              input.value = ${JSON.stringify(title)};
              form.requestSubmit();
              const t0 = Date.now();
              while (!output.textContent.includes("deleted=") && Date.now() - t0 < 30000) {
                await new Promise(r => setTimeout(r, 50));
              }
              return JSON.stringify({
                title: document.title,
                heading: document.querySelector("h1")?.textContent ?? null,
                output: output.textContent,
                innerWidth: window.innerWidth,
                innerHeight: window.innerHeight,
              });
            })()`,
          { viewport, screenshot: true },
        );
        const page = JSON.parse(inspection.value) as {
          title: string;
          heading: string | null;
          output: string;
          innerWidth: number;
          innerHeight: number;
        };
        expect(page.title).toBe("Lugas Fullstack Reference");
        expect(page.heading).toBe("Lugas Fullstack Reference");
        expect(page.innerWidth).toBe(viewport.width);
        expect(page.innerHeight).toBe(viewport.height);
        expect(page.output).toContain(`Created "${title}"`);
        expect(page.output).toContain("done=true");
        expect(page.output).toContain("open=0");
        expect(page.output).toContain("missing=404");
        expect(page.output).toContain("invalid=422");
        expect(page.output).toContain("deleted=204");
        expect(inspection.consoleErrors).toEqual([]);
        expect(inspection.failedRequests).toEqual([]);

        const bundle = inspection.network.find((entry) => entry.url.endsWith("/assets/browser.js"));
        expect(bundle?.status).toBe(200);
        const apiStatuses = inspection.network
          .filter((entry) => new URL(entry.url).pathname.startsWith("/api/notes"))
          .map((entry) => entry.status);
        expect(apiStatuses).toEqual([201, 200, 200, 200, 404, 422, 204]);

        expect(inspection.screenshotPngBase64).not.toBeNull();
        expect(pngDimensions(inspection.screenshotPngBase64!)).toEqual({
          width: viewport.width,
          height: viewport.height,
        });
      }
    } finally {
      await browser.close();
      await server.stop(true);
      await rm(distDir, { recursive: true, force: true });
    }
  }, 120000);
});
