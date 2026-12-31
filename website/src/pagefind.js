import * as pagefind from "./pagefind-core.js";

export * from "./pagefind-core.js";

export function options(config) {
  return pagefind.options({ basePath: new URL(".", import.meta.url).href, ...config });
}

export async function search(term, options) {
  const matches = await pagefind.search(term, options);
  if (!matches.results.length || !term || /^\s*".+"\s*$/.test(term)) return matches;

  const { content } = await matches.results[0].data();
  const text = content.toLowerCase();
  for (const word of new Set(term.trim().toLowerCase().split(/\s+/))) {
    if (text.includes(word)) continue;
    const exact = await pagefind.search(`"${word}"`, options);
    if (!exact.results.length) return exact;
  }
  return matches;
}
