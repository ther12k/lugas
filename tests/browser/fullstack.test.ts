/**
 * Fullstack reference real-browser qualification (#494 follow-up to the
 * muse-anak gated slice): the built SPA shell + `/assets/browser.js`
 * bundle run in a real Chromium-family browser against the live Lugas
 * server, and the page's own submit flow (create -> fetch -> patch ->
 * list -> typed 404/422 -> delete) completes with no console errors.
 *
 * Desktop and mobile viewports are both exercised and screenshots are
 * decoded (tests/browser/png.ts): dimensions must equal the viewport
 * and the pixels must show painted content, so a blank or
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
import { settleCleanup } from "./cleanup";
import { analyzePng } from "./png";

describe.skipIf(!browserAvailable)("fullstack reference: real-browser qualification", () => {
  test("page submit flow completes on desktop and mobile viewports", async () => {
    const distDir = await mkdtemp(join(tmpdir(), "lugas-fullstack-browser-"));
    let server: ReturnType<ReturnType<typeof createFullstackApp>["serve"]> | undefined;
    let browser: CdpBrowser | undefined;
    let primaryFailure: unknown;
    try {
      const built = await buildFullstackFrontend(distDir);
      expect(built.bundleBytes).toBeGreaterThan(0);
      server = createFullstackApp(distDir).serve({ port: 0, development: false });
      const origin = new URL(server.url).origin;
      browser = await CdpBrowser.launch(requireBrowser());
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
          { viewport, screenshot: true, timeoutMs: 45_000 },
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
        const screenshot = analyzePng(inspection.screenshotPngBase64!);
        expect({ width: screenshot.width, height: screenshot.height }).toEqual({
          width: viewport.width,
          height: viewport.height,
        });
        // Painted page, not a blank viewport: heading/form/button
        // colours over the page background.
        expect(screenshot.distinctColors).toBeGreaterThanOrEqual(8);
        expect(screenshot.nonBackgroundFraction).toBeGreaterThan(0.0005);
      }
    } catch (error) {
      primaryFailure = error;
    }
    // Every resource gets its cleanup attempt even if another fails,
    // and cleanup rejections are reported instead of dropped. A
    // primary failure is never masked: both surface together.
    const cleanupErrors = [
      ...(await settleCleanup([
        ["browser.close", () => browser?.close()],
        ["server.stop", () => server?.stop(true)],
      ])),
      ...(await settleCleanup([["rm distDir", () => rm(distDir, { recursive: true, force: true })]])),
    ];
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        primaryFailure === undefined ? cleanupErrors : [primaryFailure, ...cleanupErrors],
        `fullstack cleanup failed: ${cleanupErrors.map((error) => error.message).join("; ")}`,
      );
    }
    if (primaryFailure !== undefined) throw primaryFailure;
  }, 120000);
});
