import * as pagefind from "./pagefind-core.js";

export * from "./pagefind-core.js";

export function options(config) {
  return pagefind.options({ basePath: new URL(".", import.meta.url).href, ...config });
}

function fold(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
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
  if (/^[.\[?]/.test(literal)) return content.includes(literal);
  for (let index = content.indexOf(literal); index !== -1; index = content.indexOf(literal, index + 1)) {
    if (!index || !/[\p{L}\p{N}]/u.test(content[index - 1])) return true;
  }
  return false;
}

const closingDelimiter = { "(": ")", "[": "]", "{": "}" };
const closingQuote = { '"': '"', "'": "'", "`": "`", "“": "”", "‘": "’" };

function startsTypeArguments(text, index) {
  if (text[index] !== "<") return false;
  if (/^<[^<>=,]*[,>]/.test(text.slice(index))) return true;
  return /[\p{L}\p{N}\p{Pc}$]/u.test(text[index - 1] ?? "") &&
    /[\p{L}\p{Pc}${\[('"“‘`]/u.test(text[index + 1] ?? "");
}

function isGeneric(token) {
  return startsTypeArguments(token, token.indexOf("<"));
}

function expressionEnd(text, start) {
  let end = start;
  const stack = [];
  let quote;
  while (end < text.length) {
    const char = text[end];
    if (quote) {
      if (char === "\\" && end + 1 < text.length) end++;
      else if (char === quote) quote = undefined;
    } else if ((stack.length || end === start) && closingQuote[char]) quote = closingQuote[char];
    else if (closingDelimiter[char]) stack.push(closingDelimiter[char]);
    else if (startsTypeArguments(text, end)) stack.push(">");
    else if (char === stack.at(-1)) stack.pop();
    else if (!stack.length && text.startsWith("?.", end)) end++;
    else if (!stack.length && !/[\p{L}\p{N}\p{Pc}.$/]/u.test(char)) break;
    end++;
  }
  return end;
}

const packageSpec = /(?:@[\w.-]+\/[\w./-]+|(?<![\w.-])[\w.-]+(?=@))(?:@[~^<>=]*[\w.*+/#|-]*)?/;
const assignment = /\??[\w.-]+\s*=(?![=>])\s*[\w.%~+&=:/?#@*-]*(?:,\d+)*/;
const plusSuffix = /(?:[\w.-]+\/[\w.*-]+|v?\d+(?:\.\d+)+(?:-[\w.-]+)?)\++[\w*-][\w.*+/-]*/;
const groupedNumber = /\d+(?:,\d+)+(?:\.\d+)?(?:[-/][\w-]+)?/;
const identifier = /(?<identifier>[\p{L}\p{N}\p{Pc}.$]+)(?:\s+(?=<[^<>,]*,[^<>]*>))?/u;
const arrayHead = /\[(?=\s*(?:["'“‘`\[{]|(?:[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)\s*,))/;
const objectHead = /\{(?=\s*(?:["'“‘]|[\w$]+\s*:))/;
const spanPattern = [packageSpec, assignment, plusSuffix, groupedNumber, identifier, arrayHead, objectHead]
  .map(pattern => pattern.source).join("|");

function* structuredSpans(text) {
  const heads = new RegExp(spanPattern, "gu");
  for (let match; (match = heads.exec(text));) {
    const [head] = match;
    let end = heads.lastIndex;
    const quotedValue = /[=@]\s*$/.test(head) && closingQuote[text[end]];
    if (head === "[" || head === "{") end = expressionEnd(text, match.index);
    else if (quotedValue || text[end] === "[" || text[end] === "(" || startsTypeArguments(text, end) || text.startsWith("?.", end)) {
      end = expressionEnd(text, end);
    } else if (/\p{N}$/u.test(head) && text[end] === "–") {
      const range = /^–\p{N}+(?:[.,]\p{N}+)*/u.exec(text.slice(end));
      if (!range) continue;
      end += range[0].length;
    } else if (match.groups.identifier && !/^\$./.test(head)) continue;

    const literal = text.slice(match.index, end).replace(/\.+$/, "");
    if (/^\p{L}+\[\p{L}+\]$/u.test(literal)) continue;
    heads.lastIndex = end;
    yield { index: match.index, end, literal };
  }
}

function queryTerms(text) {
  const terms = [];
  const required = [];
  const literals = [];
  function addWords(fragment) {
    for (const raw of tokens(fragment)) {
      const token = raw.replace(/\.+$/, "");
      if (!token) continue;
      terms.push(token);
      const normalized = fold(token);
      const word = parts(normalized).join("");
      if (!word) continue;
      if (token.startsWith(".") || token.includes("$")) literals.push(normalized);
      else required.push(word);
    }
  }

  let offset = 0;
  for (const { index, end, literal } of structuredSpans(text)) {
    addWords(text.slice(offset, index));
    terms.push(literal.replace(/^\$/, ""));
    literals.push(fold(literal));
    offset = end;
  }
  addWords(text.slice(offset));
  return { terms, required, literals };
}

export async function search(term, options) {
  if (!term) return pagefind.search(term, options);
  const phrase = /^\s*".+"\s*$/.test(term);
  const text = phrase ? term.trim().slice(1, -1) : term.trim();
  const { terms, required, literals } = queryTerms(text);
  const query = phrase ? term : terms.join(" ");
  const compound = !/\s/u.test(text) && /[\p{L}\p{N}][^\p{L}\p{N}\p{Pc}]/u.test(text);
  if (query !== term && (literals.length || compound)) {
    const native = await pagefind.search(term, options);
    const literal = fold(text);
    for (const result of native.results) {
      if (containsLiteral(fold((await result.data()).content), literal)) return native;
    }
  }
  const matches = await pagefind.search(query, options);
  if (await hasWitness(matches, literals, required, options)) return matches;

  if (!phrase && terms.some(isGeneric)) {
    const split = terms.flatMap(token => isGeneric(token) ? tokens(token) : token).join(" ");
    const fallback = await pagefind.search(split, options);
    if (await hasWitness(fallback, literals, required, options)) return fallback;
  }
  return matches.results.length ? pagefind.search("", options) : matches;
}

async function hasWitness(matches, literals, required, options) {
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
    if (!missing.size) return true;
  }
  return false;
}
