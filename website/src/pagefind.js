import * as pagefind from "./pagefind-core.js";

export * from "./pagefind-core.js";

export function options(config) {
  return pagefind.options({ basePath: new URL(".", import.meta.url).href, ...config });
}

const plainQuery = /^[\p{L}\p{M}\p{N}\p{Pc}]+(?:\s+[\p{L}\p{M}\p{N}\p{Pc}]+)*$/u;

function fold(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function checkPrefixes(content, missing) {
  for (const [segment] of content.matchAll(/[\p{L}\p{N}\p{Pc}]+/gu)) {
    const boundaries = Array.from(segment.matchAll(/\p{Pc}|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/gu),
      boundary => boundary.index + boundary[0].length);
    for (const word of missing) {
      if (segment.startsWith(word) || boundaries.some(offset => segment.startsWith(word, offset))) {
        missing.delete(word);
      }
    }
    if (!missing.size) return;
  }
  for (const [grouped] of content.matchAll(/\p{Nd}+(?:,\p{Nd}+)+/gu)) {
    if (!/^\p{Nd}{1,3}(?:,\p{Nd}{3})+$/u.test(grouped)) continue;
    const segment = grouped.replaceAll(",", "");
    for (const word of missing) {
      if (segment.startsWith(word)) missing.delete(word);
    }
    if (!missing.size) return;
  }
}

export async function search(term, options) {
  const text = term?.trim();
  if (!text || !plainQuery.test(text)) return pagefind.search(term, options);

  const matches = await pagefind.search(term, options);
  if (!matches.results.length) return matches;

  const words = new Set(text.split(/\s+/u).map(fold));
  if (words.has("")) return pagefind.search("", options);

  const quoted = new Map();
  for (const result of matches.results) {
    const missing = new Set(words);
    checkPrefixes(fold((await result.data()).content), missing);
    for (const word of missing) {
      if (!/^\p{L}+$/u.test(word)) break;
      if (!quoted.has(word)) {
        const exact = await pagefind.search(`"${word}"`, options);
        quoted.set(word, new Set(exact.results.map(hit => hit.id)));
      }
      if (!quoted.get(word).has(result.id)) break;
      missing.delete(word);
    }
    if (!missing.size) return matches;
  }
  return pagefind.search("", options);
}
