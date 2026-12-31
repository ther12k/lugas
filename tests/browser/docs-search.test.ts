import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { browserAvailable, requireBrowser, ROOT } from "./browser-env";
import { CdpBrowser } from "./cdp";

const dist = join(ROOT, "website/dist");
const siteBuilt = existsSync(join(dist, "pagefind/pagefind.js"));

if (!siteBuilt && process.env.LUGAS_REQUIRE_BROWSER === "1") {
  throw new Error("LUGAS_REQUIRE_BROWSER=1 but the docs site build is missing website/dist/pagefind/pagefind.js. Build it with: (cd website && bun install --frozen-lockfile && bun run build)");
}

test.skipIf(!browserAvailable || !siteBuilt)("docs search reports no matches and recovers on a matching query", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith("/lugas/")) return new Response(null, { status: 404 });
      return new Response(Bun.file(join(dist, pathname.slice("/lugas/".length) || "index.html")));
    },
  });
  let browser: CdpBrowser | undefined;
  try {
    browser = await CdpBrowser.launch(requireBrowser());
    const result = await browser.evaluateInNewPage(`${server.url}lugas/`, `(async () => {
      const waitFor = async (check) => {
        const deadline = Date.now() + 10000;
        while (!check()) {
          if (Date.now() > deadline) throw new Error(document.querySelector('dialog').innerText);
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      };
      document.querySelector('site-search [data-open-modal]').click();
      const dialog = document.querySelector('site-search dialog');
      await waitFor(() => dialog.open && dialog.querySelector('input'));
      const input = dialog.querySelector('input');
      const search = async (term) => {
        input.value = term;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await waitFor(() => dialog.querySelector('.pagefind-ui__results') &&
          !dialog.querySelector('.pagefind-ui__loading') &&
          dialog.querySelector('.pagefind-ui__message')?.innerText.endsWith('for ' + term));
      };
      await search('zzznonexistentquery123');
      const message = dialog.querySelector('.pagefind-ui__message');
      const empty = {
        text: dialog.innerText,
        live: !!message.closest('[aria-live="polite"], [role="status"]'),
        hits: dialog.querySelectorAll('.pagefind-ui__result').length,
      };
      await search('routing');
      await waitFor(() => dialog.querySelector('a[href="/lugas/routing/"]'));
      const matching = dialog.innerText;
      await search('qxywuwoewqa guards');
      const multiword = {
        text: dialog.innerText,
        hits: dialog.querySelectorAll('.pagefind-ui__result').length,
      };
      await search('rou');
      await waitFor(() => dialog.querySelector('a[href="/lugas/routing/"]'));
      const prefix = dialog.innerText;
      await search('HEALTH_001');
      const connectorHits = dialog.querySelectorAll('.pagefind-ui__result').length;
      const numericHits = {};
      for (const [term, page] of [
        ['TypeScript 2307', 'getting-started'],
        ['tsc 18003', 'getting-started'],
        ['1000 routes', 'client'],
      ]) {
        await search(term);
        numericHits[term] = !!dialog.querySelector('.pagefind-ui__result a[href="/lugas/' + page + '/"]');
      }
      await search('140');
      const numericMessage = dialog.querySelector('.pagefind-ui__message').innerText;
      await search('status 140');
      const statusMessage = dialog.querySelector('.pagefind-ui__message').innerText;
      const native = await import('/lugas/pagefind/pagefind-core.js');
      const guarded = await import('/lugas/pagefind/pagefind.js');
      const version = 'Bun 1.4.0';
      const nativeIds = (await native.search(version)).results.map(hit => hit.id);
      const guardedIds = (await guarded.search(version)).results.map(hit => hit.id);
      return JSON.stringify({ empty, matching, multiword, prefix, connectorHits, numericHits, numericMessage, statusMessage, nativeIds, guardedIds });
    })()`);
    const { empty, matching, multiword, prefix, connectorHits, numericHits, numericMessage, statusMessage, nativeIds, guardedIds } = JSON.parse(result);
    expect(empty.text).toContain("No results for zzznonexistentquery123");
    expect(empty.hits).toBe(0);
    expect(empty.live).toBe(true);
    expect(matching).toContain("Routing and handlers");
    expect(matching).not.toContain("No results");
    expect(multiword.text).toContain("No results for qxywuwoewqa guards");
    expect(multiword.hits).toBe(0);
    expect(prefix).toContain("Routing and handlers");
    expect(connectorHits).toBeGreaterThan(0);
    expect(numericHits).toEqual({ "TypeScript 2307": true, "tsc 18003": true, "1000 routes": true });
    expect(numericMessage).toBe("No results for 140");
    expect(statusMessage).toBe("No results for status 140");
    expect(nativeIds.length).toBeGreaterThan(0);
    expect(guardedIds).toEqual(nativeIds);
  } finally {
    server.stop(true);
    await browser?.close();
  }
}, 100_000);
