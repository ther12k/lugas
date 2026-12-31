import * as pagefind from "./pagefind-core.js";

export * from "./pagefind-core.js";

export function options(config) {
  return pagefind.options({ basePath: new URL(".", import.meta.url).href, ...config });
}

function separateTerms(text) {
  return text.replace(/[^\p{L}\p{M}\p{N}\p{Pc}./:'’\u2010\u2011-]+/gu, " ");
}

function* compounds(text) {
  const folded = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  for (const token of folded.split(/\s+/)) {
    const parts = token.match(/[\p{L}\p{N}]+|\p{Pc}+/gu);
    if (parts) yield parts;
  }
}

function checkPrefixes(content, missing) {
  for (const parts of compounds(separateTerms(content))) {
    const compound = parts.join("");
    let offset = 0;
    for (const part of parts) {
      for (const word of missing) {
        if (compound.startsWith(word, offset)) missing.delete(word);
      }
      if (!missing.size) return;
      offset += part.length;
    }
  }
}

export async function search(term, options) {
  if (!term || /^\s*".+"\s*$/.test(term)) return pagefind.search(term, options);
  const query = separateTerms(term);
  const matches = await pagefind.search(query, options);
  if (!matches.results.length) return matches;

  const missing = new Set(Array.from(compounds(query), parts => parts.join("")));
  const [first, ...others] = matches.results;
  checkPrefixes((await first.data()).content, missing);
  if (!missing.size) return matches;

  const candidateIds = new Set(matches.results.map(result => result.id));
  for (const word of missing) {
    const exact = await pagefind.search(`"${word}"`, options);
    if (exact.results.some(result => candidateIds.has(result.id))) missing.delete(word);
  }
  for (const result of others) {
    if (!missing.size) break;
    checkPrefixes((await result.data()).content, missing);
  }
  return missing.size ? pagefind.search("", options) : matches;
}
