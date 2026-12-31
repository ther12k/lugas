import * as pagefind from "./pagefind-core.js";

export * from "./pagefind-core.js";

export function options(config) {
  return pagefind.options({ basePath: new URL(".", import.meta.url).href, ...config });
}

function fold(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function tokens(text) {
  return text.match(/(?:(?<![\p{L}\p{N}\p{Pc}])\p{L}(?:\+\+|#)|[\p{L}\p{M}\p{N}\p{Pc}/:'’\u2010\u2011-]|\.\$?|(?<=\p{L})(?:\+\+|#)(?!\p{L}))+/gu) ?? [];
}

function parts(token) {
  return token.match(/[\p{L}\p{N}+#]+(?:(?<=\p{N})[./:'’\u2010\u2011-]\p{N}+)*|\p{Pc}+/gu) ?? [];
}

function checkPrefixes(content, missing) {
  for (const token of tokens(content)) {
    const segments = parts(token);
    const compound = segments.join("");
    let offset = 0;
    for (const part of segments) {
      for (const word of missing) {
        if (compound.startsWith(word, offset)) missing.delete(word);
      }
      if (!missing.size) return;
      offset += part.length;
    }
  }
}

function containsLiteral(content, literal) {
  if (literal.startsWith(".")) return content.includes(literal);
  for (let index = content.indexOf(literal); index !== -1; index = content.indexOf(literal, index + 1)) {
    if (!index || !/[\p{L}\p{N}]/u.test(content[index - 1])) return true;
  }
  return false;
}

function compoundTerms(text) {
  const terms = [];
  let offset = 0;
  for (const { 0: head, index } of text.matchAll(/[\p{L}\p{N}\p{Pc}.$]+/gu)) {
    if (index < offset) continue;
    let end = index + head.length;
    if (!/^(?:[[(]|–\p{N})/u.test(text.slice(end, end + 2))) continue;
    terms.push(...tokens(text.slice(offset, index)));
    let depth = 0;
    while (end < text.length) {
      const char = text[end];
      if (char === "(" || char === "[") depth++;
      else if (depth && (char === ")" || char === "]")) depth--;
      else if (!depth && !/[\p{L}\p{N}\p{Pc}.$–]/u.test(char)) break;
      end++;
    }
    terms.push(text.slice(index, end));
    offset = end;
  }
  return terms.concat(tokens(text.slice(offset)));
}

async function verifiedSearch(terms, phrase, options) {
  const matches = await pagefind.search(phrase ?? terms.join(" "), options);
  if (!matches.results.length) return matches;

  const required = [];
  const literals = [];
  for (const token of terms.map(fold)) {
    const word = parts(token).join("");
    if (!word) continue;
    if (token.startsWith(".") || /[$[(–]/u.test(token)) literals.push(token);
    else required.push(word);
  }

  const quoted = new Map();
  for (const result of matches.results) {
    const content = fold((await result.data()).content);
    if (!literals.every(literal => containsLiteral(content, literal))) continue;
    const missing = new Set(required);
    if (missing.size) checkPrefixes(content, missing);
    for (const word of missing) {
      if (/[\p{N}.+#]/u.test(word)) break;
      if (!quoted.has(word)) {
        const exact = await pagefind.search(`"${word}"`, options);
        quoted.set(word, new Set(exact.results.map(hit => hit.id)));
      }
      if (!quoted.get(word).has(result.id)) break;
      missing.delete(word);
    }
    if (!missing.size) return matches;
  }
  return null;
}

export async function search(term, options) {
  if (!term) return pagefind.search(term, options);
  const phrase = /^\s*".+"\s*$/.test(term) ? term : null;
  const literal = fold(phrase ? term.trim().slice(1, -1) : term.trim());
  const structured = /[\p{L}\p{N}\p{Pc}](?:[[(]|–\p{N})/u.test(literal);
  const compound = !/\s/u.test(literal) && /[\p{L}\p{N}][^\p{L}\p{N}\p{Pc}]/u.test(literal);
  if (structured || compound) {
    const native = await pagefind.search(term, options);
    for (const result of native.results) {
      if (containsLiteral(fold((await result.data()).content), literal)) return native;
    }
  }
  if (structured) {
    const matches = await verifiedSearch(compoundTerms(term), phrase, options);
    if (matches?.results.length) return matches;
  }
  return await verifiedSearch(tokens(term), phrase, options) ?? pagefind.search("", options);
}
