import * as pagefind from "./pagefind-core.js";

export * from "./pagefind-core.js";

export function options(config) {
  return pagefind.options({ basePath: new URL(".", import.meta.url).href, ...config });
}

function fold(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function words(text) {
  return text.replace(/[\p{Pd}\p{Pe}\p{Pf}\p{Pi}\p{Po}\p{Ps}]/gu, "").split(/\s+/);
}

function candidateTokens(content) {
  const text = fold(content);
  return words(text).concat(text.split(/[^\p{L}\p{N}\p{Pc}]+/u));
}

async function hasMatchingToken(results, matchesToken) {
  for (const result of results) {
    const { content } = await result.data();
    if (candidateTokens(content).some(matchesToken)) return true;
  }
  return false;
}

export async function search(term, options) {
  const matches = await pagefind.search(term, options);
  if (!matches.results.length || !term || /^\s*".+"\s*$/.test(term)) return matches;

  const [first, ...others] = matches.results;
  const firstTokens = candidateTokens((await first.data()).content);
  for (const word of new Set(words(fold(term)))) {
    if (!/[\p{L}\p{N}\p{Pc}]/u.test(word)) continue;
    const matchesToken = token => token.startsWith(word);
    if (firstTokens.some(matchesToken)) continue;
    const exact = await pagefind.search(`"${word}"`, options);
    if (!exact.results.length && !(await hasMatchingToken(others, matchesToken))) return exact;
  }
  return matches;
}
