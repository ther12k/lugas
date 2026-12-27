/**
 * Fullstack-executable real-browser qualification (#518): the built SPA
 * shell + content-hashed routeTree bundle run in a real Chromium-family
 * browser against the live executable app (SQLite-backed), on desktop
 * and mobile viewports. The page's own submit flow (create -> fetch ->
 * patch done -> list render) must complete with no console errors, and
 * after a full app restart on the same SQLite file the rendered list
 * must still show the notes — the persistence claim, in the browser.
 *
 * Screenshots are decoded (tests/browser/png.ts): dimensions must equal
 * the viewport and pixels must show painted content. Skips when no
 * browser is available; LUGAS_REQUIRE_BROWSER=1 fails instead
 * (browser-env), so a lane claiming this coverage cannot skip silently.
 */
import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExecutableApp } from "../../examples/fullstack-executable/app";
import { buildExecutableFrontend } from "../../examples/fullstack-executable/build";
import { browserAvailable, requireBrowser } from "./browser-env";
import { CdpBrowser } from "./cdp";
import { settleCleanup } from "./cleanup";
import { analyzePng } from "./png";

describe.skipIf(!browserAvailable)("fullstack-executable: real-browser qualification", () => {
  test("submit flow renders on desktop+mobile and survives app restart", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "lugas-executable-browser-"));
    const dbPath = join(workDir, "data", "notes.db");
    let browser: CdpBrowser | undefined;
    let server: ReturnType<ReturnType<typeof createExecutableApp>["app"]["serve"]> | undefined;
    let closeStore: (() => void) | undefined;
    let primaryFailure: unknown;

    const startApp = (built: Awaited<ReturnType<typeof buildExecutableFrontend>>): string => {
      const { app, store } = createExecutableApp({
        dbPath,
        shellPath: built.shellPath,
        assetUrlPath: built.assetUrlPath,
        assetPath: built.assetPath,
        logSink: () => undefined,
      });
      closeStore = () => store.close();
      server = app.serve({ port: 0, hostname: "127.0.0.1" });
      return new URL(server.url).origin;
    };

    try {
      const built = await buildExecutableFrontend(join(workDir, "frontend"));
      expect(built.assetBytes).toBeGreaterThan(0);
      let origin = startApp(built);
      browser = await CdpBrowser.launch(requireBrowser());

      const titles: string[] = [];
      for (const viewport of [
        { width: 1280, height: 800, mobile: false },
        { width: 390, height: 844, mobile: true },
      ]) {
        const title = `Executable browser ${viewport.width}x${viewport.height}`;
        titles.push(title);
        const inspection = await browser.inspectPage(
          `${origin}/`,
          `(async () => {
              const input = document.querySelector("#note-title");
              const form = document.querySelector("#note-form");
              const output = document.querySelector("#note-output");
              const list = document.querySelector("#note-list");
              if (!input || !form || !output || !list) {
                return JSON.stringify({ error: "page wiring missing" });
              }
              input.value = ${JSON.stringify(title)};
              form.requestSubmit();
              const t0 = Date.now();
              while (
                !(output.textContent.includes("Saved") &&
                  list.textContent.includes(${JSON.stringify(`[done] ${title}`)})) &&
                Date.now() - t0 < 30000
              ) {
                await new Promise(r => setTimeout(r, 50));
              }
              return JSON.stringify({
                title: document.title,
                heading: document.querySelector("h1")?.textContent ?? null,
                output: output.textContent,
                list: list.textContent,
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
          list: string;
          innerWidth: number;
          innerHeight: number;
        };
        expect(page.title).toBe("Lugas Fullstack Executable");
        expect(page.heading).toBe("Lugas Fullstack Executable");
        expect(page.innerWidth).toBe(viewport.width);
        expect(page.innerHeight).toBe(viewport.height);
        expect(page.output).toContain(`Saved "${title}"`);
        expect(page.output).toContain("done=true");
        expect(page.list).toContain(`[done] ${title}`);
        expect(inspection.consoleErrors).toEqual([]);
        expect(inspection.failedRequests).toEqual([]);

        const bundle = inspection.network.find((entry) =>
          entry.url.endsWith(built.assetUrlPath),
        );
        expect(bundle?.status).toBe(200);
        const apiStatuses = inspection.network
          .filter((entry) => new URL(entry.url).pathname.startsWith("/api/notes"))
          .map((entry) => entry.status);
        expect(apiStatuses).toContain(201);
        expect(apiStatuses.every((status) => status < 400)).toBe(true);

        expect(inspection.screenshotPngBase64).not.toBeNull();
        const screenshot = analyzePng(inspection.screenshotPngBase64!);
        expect({ width: screenshot.width, height: screenshot.height }).toEqual({
          width: viewport.width,
          height: viewport.height,
        });
        expect(screenshot.distinctColors).toBeGreaterThanOrEqual(8);
        expect(screenshot.nonBackgroundFraction).toBeGreaterThan(0.0005);
      }

      // Full restart: new app + new store instance, same SQLite file.
      // The browser must render both notes from persisted state.
      await server?.stop(true);
      server = undefined;
      closeStore?.();
      closeStore = undefined;
      origin = startApp(built);

      const afterRestart = await browser.inspectPage(
        `${origin}/`,
        `(async () => {
            const list = document.querySelector("#note-list");
            if (!list) return JSON.stringify({ error: "list missing" });
            const t0 = Date.now();
            while (
              !(${JSON.stringify(titles)}.every(t => list.textContent.includes("[done] " + t))) &&
              Date.now() - t0 < 30000
            ) {
              await new Promise(r => setTimeout(r, 50));
            }
            return JSON.stringify({ list: list.textContent });
          })()`,
        { viewport: { width: 390, height: 844, mobile: true }, screenshot: true, timeoutMs: 45_000 },
      );
      const restarted = JSON.parse(afterRestart.value) as { list: string };
      for (const title of titles) expect(restarted.list).toContain(`[done] ${title}`);
      expect(afterRestart.consoleErrors).toEqual([]);
      expect(afterRestart.failedRequests).toEqual([]);
    } catch (error) {
      primaryFailure = error;
    }
    const cleanupErrors = [
      ...(await settleCleanup([
        ["browser.close", () => browser?.close()],
        ["server.stop", () => server?.stop(true)],
        ["store.close", () => closeStore?.()],
      ])),
      ...(await settleCleanup([["rm workDir", () => rm(workDir, { recursive: true, force: true })]])),
    ];
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        primaryFailure === undefined ? cleanupErrors : [primaryFailure, ...cleanupErrors],
        `fullstack-executable browser cleanup failed: ${cleanupErrors.map((e) => e.message).join("; ")}`,
      );
    }
    if (primaryFailure !== undefined) throw primaryFailure;
  }, 180000);
});
