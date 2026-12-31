import * as pagefind from "./pagefind-core.js";

export * from "./pagefind-core.js";

export function options(config) {
  return pagefind.options({ basePath: new URL(".", import.meta.url).href, ...config });
}

function normalize(text) {
  return text.toLowerCase().normalize("NFD").replace(/[\p{M}\p{Pd}\p{Pe}\p{Pf}\p{Pi}\p{Po}\p{Ps}]/gu, "");
}

async function containsWord(results, word) {
  for (const result of results) {
    const { content } = await result.data();
    if (normalize(content).includes(word)) return true;
  }
  return false;
}

export async function search(term, options) {
  const matches = await pagefind.search(term, options);
  if (!matches.results.length || !term || /^\s*".+"\s*$/.test(term)) return matches;

  const [first, ...others] = matches.results;
  const text = normalize((await first.data()).content);
  for (const word of new Set(normalize(term).match(/\S+/g))) {
    if (text.includes(word)) continue;
    const exact = await pagefind.search(`"${word}"`, options);
    if (!exact.results.length && !(await containsWord(others, word))) return exact;
  }
  return matches;
}
