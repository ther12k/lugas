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
      const multiword = dialog.innerText;
      await search('rou');
      await waitFor(() => dialog.querySelector('a[href="/lugas/routing/"]'));
      const prefix = dialog.innerText;
      const links = {};
      for (const term of [
        'appendQuer', 'appendQuery', 'routing & handlers', 'cookies & auth', 'rou,', 'hand.', 'rou, hand.',
        'unsubscr', 'routed',
      ]) {
        await search(term);
        links[term] = Array.from(dialog.querySelectorAll('.pagefind-ui__result a'), link => link.getAttribute('href'));
      }
      const native = await import('/lugas/pagefind/pagefind-core.js');
      const guarded = await import('/lugas/pagefind/pagefind.js');
      const compounds = [];
      for (const [term, href, reference = term] of [
        ['process.env', '/lugas/ai-agents/'],
        ['event-stream', '/lugas/sse/'],
        ['health.get', '/lugas/client/'],
        ['HEALTH_001', '/lugas/diagnostics/'],
        ['bun:sql', '/lugas/drizzle/'],
        ['console.log(result.status)', '/lugas/getting-started/'],
        ['db.users.find(ctx.params.id)', '/lugas/services/'],
        ['authorization.slice(7)', '/lugas/guards/'],
        ['pino[entry.level](entry.fields, entry.message)', '/lugas/logging/'],
        ['Bun pino[entry.level](entry.fields, entry.message)', '/lugas/logging/'],
        ['server.lugasLifecycle.track(sendWelcomeEmail(userId), ctx.request)', '/lugas/telemetry/'],
        ['json(404, { error: "no such route", path: new URL(request.url).pathname })', '/lugas/responses/'],
        ['span?.end(Date.now())', '/lugas/telemetry/'],
        ['db.$client.close', '/lugas/diagnostics/'],
        ['$client', '/lugas/client/', 'client'],
        ['db.$client.end', '/lugas/drizzle/'],
        ['LUGAS_CLIENT_001–010', '/lugas/diagnostics/'],
        ['Bun LUGAS_CLIENT_001–010', '/lugas/diagnostics/'],
        ['LUGAS_RESPONSE_001–005', '/lugas/wire-honest-types/'],
        ['LUGAS_CORS_001–004', '/lugas/roadmap/'],
        ['1–63', '/lugas/cookies/'],
        ['"1–63"', '/lugas/cookies/'],
        ['40–200', '/lugas/compression/'],
        ['invalid compression configuration. pass compression: true or { encodings?: ["gzip","deflate"]', '/lugas/diagnostics/'],
        ['encodings?: ["gzip","deflate"]', '/lugas/diagnostics/'],
        ['encodings?: [“gzip”,“deflate”]', '/lugas/diagnostics/'],
        ['Cookies ["session"]', '/lugas/cookies/'],
        ['Lugas authorization?.startsWith("Bearer ")', '/lugas/guards/'],
        ['telemetry span?.end(Date.now())', '/lugas/telemetry/'],
        ['bun add lugas@beta', '/lugas/drizzle/'],
        ['typescript@7.0.2 @types/bun@1.5.0', '/lugas/getting-started/'],
        ['client defineApp()/defineModule()', '/lugas/client/'],
        ['defineApp()/defineModule() client', '/lugas/client/'],
        ['defineApp()/defineModule() calls', '/lugas/client/'],
        ['calls defineApp()/defineModule()', '/lugas/client/'],
        ['route()/guard() factories', '/lugas/services/'],
        ['1,000 routes', '/lugas/client/'],
        ['routes 1,000', '/lugas/client/'],
        ['@types/bun@1.5.0', '/lugas/getting-started/'],
        ['bun add --exact lugas@0.1.0-beta.8', '/lugas/getting-started/'],
        ['?page=2', '/lugas/validation/'],
        ['Validation ?page=2', '/lugas/validation/'],
        ['200 {"status":"ok"}', '/lugas/production/'],
        ['503 {"status":"unavailable"}', '/lugas/production/'],
        ['TypedResponse<S, B>', '/lugas/responses/'],
        ['LUGAS_<FAMILY>', '/lugas/diagnostics/', 'LUGAS_ FAMILY'],
        ['ReadonlyArray<"params" | "query" | "headers" | "body">', '/lugas/manifest-v1/', 'ReadonlyArray params query headers body'],
        ['Compression q=0', '/lugas/compression/'],
        ['NODE_ENV=production', '/lugas/compatibility/'],
        ['Path=/', '/lugas/routing/'],
        ['Cookies Path=/', '/lugas/cookies/'],
        ['Cookies a="v"', '/lugas/cookies/'],
        ['q=0', '/lugas/compression/'],
        ['e.status < 500', '/lugas/telemetry/'],
        ['db.$client.close.', '/lugas/diagnostics/', 'db.$client.close'],
        ['.get.', '/lugas/client/', '.get'],
        ['.post.', '/lugas/cors/', '.post'],
        ['.json.', '/lugas/openapi/', '.json'],
        ['.env.', '/lugas/production/', '.env'],
        ['application/problem+json', '/lugas/getting-started/'],
        ['application/*+json', '/lugas/compression/'],
        ['image/svg+xml', '/lugas/compression/'],
        ['[1, "ada"]', '/lugas/drizzle/'],
        ['["gzip","deflate"]', '/lugas/diagnostics/'],
        ['page=2', '/lugas/validation/'],
        ['1,00 routes', '/lugas/client/'],
        ['lugas@beta', '/lugas/getting-started/'],
        ['"console.log(result.status)"', '/lugas/getting-started/'],
        ['[db.users.find(ctx.params.id)]', '/lugas/services/'],
        ['Bun console.log(result.status)', '/lugas/getting-started/'],
        ['cookies["session"]', '/lugas/cookies/'],
        ['routed appendQuery', '/lugas/api-reference/'],
        ['Bun 1.4', '/lugas/compatibility/'],
        ['Bun 1.5.0', '/lugas/compatibility/'],
        ['"Bun 1.4.0"', '/lugas/compatibility/'],
        ['404', '/lugas/responses/'],
      ]) {
        await search(term);
        compounds.push({
          term,
          expectedIds: (await native.search(reference)).results.map(hit => hit.id),
          ids: (await guarded.search(term)).results.map(hit => hit.id),
          visible: !!dialog.querySelector('a[href="' + href + '"]')?.checkVisibility(),
        });
      }
      const symbols = [];
      for (const [term, plain] of [
        ['Zod + ArkType', 'Zod ArkType'],
        ['drizzle | sqlite', 'drizzle sqlite'],
        ['Zod || Valibot', 'Zod Valibot'],
        ['Zod+ ArkType', 'Zod ArkType'],
        ['Zod|| Valibot', 'Zod Valibot'],
        ['Bun 1.4.0+', 'Bun 1.4.0'],
        ['Zod+ArkType', 'Zod ArkType'],
        ['Zod#ArkType', 'Zod ArkType'],
        ['Zod,ArkType', 'Zod ArkType'],
        ['Zod–ArkType', 'Zod ArkType'],
        ['Zod—ArkType', 'Zod ArkType'],
        ['Bun >=1.4.0', 'Bun 1.4.0'],
        ['Bun 1.4.0++', 'Bun 1.4.0'],
        ['Bun >=1.4.0 <1.6.0', 'Bun 1.4.0 1.6.0'],
        ['[Zod] (ArkType)', 'Zod ArkType'],
        ['Bun+console.log(result.status)', 'Bun console.log(result.status)'],
        ['Bun+pino[entry.level](entry.fields, entry.message)', 'Bun pino[entry.level](entry.fields, entry.message)'],
        ['Lugas+authorization?.startsWith("Bearer ")', 'Lugas authorization?.startsWith("Bearer ")'],
        ['$client.close()', 'client.close()'],
        ['@scalar/api-reference.', '@scalar/api-reference'],
        ['@opentelemetry/api.', '@opentelemetry/api'],
        ['bun add lugas@beta.', 'bun add lugas@beta'],
        ['typescript@7.0.2.', 'typescript@7.0.2'],
        ['@types/bun@1.5.0.', '@types/bun@1.5.0'],
        ['authorization.slice(7).', 'authorization.slice(7)'],
        ['console.log(result.status).', 'console.log(result.status)'],
        ['cookies["session"].', 'cookies["session"]'],
        ['client defineApp()/defineModule().', 'client defineApp()/defineModule()'],
        ['?page=2.', '?page=2'],
        ['Compression q=0.', 'Compression q=0'],
        ['TypedResponse<S, B>.', 'TypedResponse<S, B>'],
        ['db.$client.end.', 'db.$client.end'],
        ['Drizzle [1, "ada"].', 'Drizzle [1, "ada"]'],
        ['200 {"status":"ok"}.', '200 {"status":"ok"}'],
        ['drizzle,sqlite', 'drizzle sqlite'],
      ]) {
        await search(term);
        const expected = (await native.search(plain)).results;
        const actual = (await guarded.search(term)).results;
        symbols.push({
          term,
          expectedIds: expected.map(hit => hit.id),
          ids: actual.map(hit => hit.id),
          expectedLinks: await Promise.all(expected.map(async hit => (await hit.data()).url)),
          links: Array.from(dialog.querySelectorAll('.pagefind-ui__result'), row => {
            const link = row.querySelector('a');
            return link?.checkVisibility() && link.getAttribute('href');
          }),
        });
      }
      const misses = [];
      for (const term of [
        'achinereadable', 'rain', 'rocess.env', 'vent-stream', 'ealth.get', 'AI_API',
        'integer bun:sqlite', 'integer drizzle sqlite', 'drizzle integer sqlite',
        'integer appendQuery', 'appendQuery integer', 'integer event-stream', 'event-stream integer',
        '"integer" appendQuery', '[integer] event-stream',
        'console.log(result.status) integer', 'authorization.slice(77)',
        '"1–40"', '"40–4"', '1–40', '40–4', 'LUGAS_CORS_001–007', 'authorization.slice(401)',
        'encodings?: ["deflate","gzip"]', 'Bun authorization?.startsWith("Bearer ")',
        'telemetry span?.end(Date.getTime())', 'bun add lugas@7.0.2', 'typescript@1.5.0 @types/bun@7.0.2',
        'client defineModule()/defineApp()', 'defineApp()/defineModule() integer',
        '$client.closed', '$client.request', '$schema', '$ref', 'Drizzle $client.closed',
        '1,000,000 routes', '10,000 routes', 'routes 10,000',
        '@types/bun@^7.0.2', '@types/bun@~7.0.2', 'bun add lugas@^7.0.2', 'bun add lugas@~7.0.2',
        '@types/bun@^1.5.0', 'typescript@~7.0.2',
        '?page=404', '?page=20', 'Validation ?page=20',
        '404 {"status":"ok"}', '{"status":"ok"} 404', '200 {"ok":"status"}',
        'TypedResponse<B, S>', 'Responses TypedResponse<B, S>', 'TypedResponse<B, S>.',
        'page=20', 'page=404', 'q=1', 'NODE_ENV=development', 'Compression q=1', 'page=20.',
        'lugas@*', 'bun add lugas@*', '@types/bun@1.5.*', '@types/bun@1.5.0+build',
        'typescript@7.*', 'typescript@7.0.2+build.1',
        '1,0000 routes', '1,000,00 routes', 'routes 1,0000', '1,000,0 routes',
        'NODE_ENV="development"', 'Production NODE_ENV="development"', 'NODE_ENV="development" Production',
        '?page="20"', 'q="1"', 'Path=/users', 'Cookies Path=/users', 'Path=/users Cookies',
        'SameSite=“None”', 'Max-Age="1"', 'Path=/api/v1',
        'TypedResponse<404, Error>', 'TypedResponse<200, string>', 'TypedResponse< B, S>',
        'Responses TypedResponse< 404, Error>', 'Record< 404, string>', 'TypedResponse<200, Record<string, File>>',
        '.NET.', 'db.$client.closed.', 'application/problem+html', 'application/problem+text',
        'application/*+html', 'image/svg+json', 'Bun 1.4.0+build', '1.5.0+build.1 Bun',
        '[200, 404]', '[404, 200]', '[200, 500]', '[200,404]', '[404,200]', '[200,500]',
        'Responses [200, 404]', '[404,200] Responses', '[ 200 , 500 ]', '[1, "user"]',
        'q = "1"', 'TypedResponse <404, Error>', '1.4.0++build', 'application/problem++json',
        'lugas@beta/users', '@types/bun@"1.5.0"', '1,000/2', '{status:"error"}',
        'ino[entry.level](entry.fields, entry.message)', 'spans.get(holderFor(zzz))',
        'erver.lugasLifecycle.track(sendWelcomeEmail(userId), ctx.request)',
        'b.$client.close', 'db.$client.closed', 'LUGAS_CLIENT_001–999',
        'C++', 'g++', 'C#', 'F#', '.NET', '.NET Core', 'C++17', '[C++]', '"g++"',
        'C++Builder', 'C#Script', 'g++Builder', 'F#Script', 'Bun C#Script',
        'C++Builder Bun', 'C#Script compiler',
        'Bun 14.0', 'Bun 15.0', '40.4', '"Bun 14.0"', 'Bun "15.0"', '"40.4"', '1.40', '140', '40-4',
      ]) {
        await search(term);
        misses.push({
          term, text: dialog.innerText,
          hits: (await guarded.search(term)).results.length,
          rows: dialog.querySelectorAll('.pagefind-ui__result').length,
        });
      }
      return JSON.stringify({ empty, matching, multiword, prefix, links, compounds, symbols, misses });
    })()`, 150_000);
    const { empty, matching, multiword, prefix, links, compounds, symbols, misses } = JSON.parse(result);
    expect(empty.text).toContain("No results for zzznonexistentquery123");
    expect(empty.hits).toBe(0);
    expect(empty.live).toBe(true);
    expect(matching).toContain("Routing and handlers");
    expect(matching).not.toContain("No results");
    expect(multiword).toContain("No results for qxywuwoewqa guards");
    expect(prefix).toContain("Routing and handlers");
    expect(links["appendQuer"]).toContain("/lugas/api-reference/");
    expect(links["appendQuery"]).toContain("/lugas/api-reference/");
    expect(links["routing & handlers"]).toContain("/lugas/routing/");
    expect(links["cookies & auth"]).toContain("/lugas/cookies/");
    expect(links["rou,"]).toContain("/lugas/routing/");
    expect(links["hand."]).toContain("/lugas/routing/");
    expect(links["rou, hand."]).toContain("/lugas/routing/");
    expect(links["unsubscr"]).toContain("/lugas/sse/");
    expect(links["routed"]).toContain("/lugas/routing/");
    for (const query of compounds) {
      expect(query.expectedIds.length, query.term).toBeGreaterThan(0);
      expect(query.ids, query.term).toEqual(query.expectedIds);
      expect(query.visible, query.term).toBe(true);
    }
    for (const query of symbols) {
      expect(query.expectedIds.length, query.term).toBeGreaterThan(0);
      expect(query.ids, query.term).toEqual(query.expectedIds);
      expect(query.links, query.term).toEqual(query.expectedLinks);
    }
    for (const query of misses) {
      expect(query.hits, query.term).toBe(0);
      expect(query.rows, query.term).toBe(0);
      expect(query.text, query.term).toContain("No results for " + query.term);
    }
  } finally {
    server.stop(true);
    await browser?.close();
  }
}, 160_000);
