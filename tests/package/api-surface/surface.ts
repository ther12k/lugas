import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../../..");
const transpiler = new Bun.Transpiler({ loader: "ts" });

export const updateInstructions =
  "Update tests/package/api-surface/snapshot.json and docs/api-freeze.md in the same PR " +
  "with the rationale for the surface change. Never auto-update in CI.";

function readSource(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

export function readPackage() {
  const pkg = JSON.parse(readSource("package.json")) as {
    exports?: Record<string, Record<string, string | Record<string, string>>>;
    bin?: Record<string, string>;
  };
  // Arrays retain manifest order in deep equality, including condition precedence.
  return {
    exports: Object.entries(pkg.exports ?? {}).map(([subpath, conditions]) => ({
      subpath,
      // Flatten nested conditions (bun[types]/bun[default]) so precedence
      // and targets stay pinned exactly as declared.
      conditions: Object.entries(conditions ?? {}).flatMap(([key, target]) =>
        typeof target === "string"
          ? [[key, target]]
          : Object.entries(target).map(([nested, nestedTarget]) => [`${key}[${nested}]`, nestedTarget])),
    })),
    bin: pkg.bin ?? {},
  };
}

const identifier = /^[$_\p{ID_Start}][$\p{ID_Continue}\u200c\u200d]*$/u;

// Keywords after which an expression (and therefore a regex literal) can
// start. Every other word ends an expression, so a following slash divides.
const regexPrefixWords = new Set([
  "return", "typeof", "case", "yield", "await", "void", "delete", "in", "of",
  "instanceof", "new", "throw", "else", "do",
]);

type Token = { text: string; kind: "word" | "literal" | "punct"; endsExpr?: boolean; ambiguous?: boolean };

// Scan a template literal as one unit, tracking ${} nesting so braces and
// backticks inside substitutions cannot desynchronise the outer scan.
function scanTemplate(source: string, start: number): number {
  let i = start + 1;
  let depth = 0;
  while (i < source.length) {
    const char = source[i]!;
    if (char === "\\") { i += 2; continue; }
    if (depth === 0 && char === "`") return i + 1;
    if (char === "$" && source[i + 1] === "{") { depth++; i += 2; continue; }
    if (depth > 0) {
      if (char === "{") depth++;
      if (char === "}") depth--;
      if (char === '"' || char === "'") {
        const quoted = new RegExp(`^${char}(?:\\\\.|[^${char}\\\\]|\\n)*${char}`).exec(source.slice(i))?.[0];
        if (quoted === undefined) break;
        i += quoted.length; continue;
      }
      if (char === "`") { i = scanTemplate(source, i); continue; }
    }
    i++;
  }
  throw new Error("unterminated template literal in API surface scan");
}

// Lexical scan treating comments, quoted text, templates and regex literals
// as units, so braces inside them cannot hide a later top-level export.
// A slash opens a regex unless the previous token can end an expression
// (identifier, literal, ), ], }, ++, --, postfix !), in which case it
// divides. This inverse rule covers unary/binary operators (+, -, ~, *,
// comparisons, ...) without enumerating them. Anything the scan cannot
// classify safely fails closed: unterminated literals/comments and
// unbalanced brace depth throw instead of yielding a partial inventory.
function tokenize(source: string): string[] {
  const tokens: Token[] = [];
  // Context stacks: a ")" closing a control-flow condition (if/while/for/
  // with/catch/switch) and a "}" closing a block start a statement, so a
  // following slash opens a regex; expression ")" and object "}" divide.
  let lineTerminatorSinceToken = false;
  const parenControl: boolean[] = [];
  const braceObject: (boolean | "ambiguous")[] = [];
  const push = (token: Token) => {
    const prev = tokens.at(-1);
    if (token.text === "(") {
      parenControl.push(
        prev?.kind === "word" && ["if", "while", "for", "with", "catch", "switch"].includes(prev.text) &&
        tokens.at(-2)?.text !== "." && tokens.at(-2)?.text !== "?.",
      );
    } else if (token.text === ")") {
      token.endsExpr = !(parenControl.pop() ?? false);
    } else if (token.text === "{") {
      // ":" (object/ternary vs label/case block) and ">" (comparison vs
      // generic class/interface body) cannot be classified lexically.
      braceObject.push(
        prev?.text === ":" || prev?.text === ">" ? "ambiguous" :
        prev !== undefined && prev.text !== "=>" &&
        ((prev.kind === "punct" && !"{}();)]".includes(prev.text)) ||
          (prev.kind === "word" && regexPrefixWords.has(prev.text) &&
            !["else", "do"].includes(prev.text))),
      );
    } else if (token.text === "}") {
      braceObject.pop();
      // Conservative: object-vs-block brace classification has too many
      // lexical corners (label/case colon, nested generics >>, ...).
      // A slash directly after "}" is rejected rather than guessed;
      // entrypoint/CLI sources contain no such division.
      token.ambiguous = true;
    }
    tokens.push(token);
    lineTerminatorSinceToken = false;
  };
  const canEnd = (index: number): boolean => {
    const token = tokens[index];
    if (token === undefined) return false;
    if (token.ambiguous) throw new Error("ambiguous slash context in API surface scan");
    if (token.endsExpr !== undefined) return token.endsExpr;
    if (token.kind === "literal") return true;
    if (token.kind === "word") {
      // A keyword-named property (c.in / 60) ends an expression.
      const before = tokens[index - 1]?.text;
      return before === "." || before === "?." || !regexPrefixWords.has(token.text);
    }
    if (token.text === "!" ) return canEnd(index - 1); // postfix assertion vs prefix not
    return [")", "]", "}", "++", "--"].includes(token.text);
  };
  let i = 0;
  const noteSkip = (text: string) => {
    if (/[\n\r\u2028\u2029]/.test(text)) lineTerminatorSinceToken = true;
  };
  while (i < source.length) {
    const rest = source.slice(i);
    const skip = /^\s+|^\/\/[^\r\n\u2028\u2029]*/.exec(rest)?.[0];
    if (skip !== undefined) { noteSkip(skip); i += skip.length; continue; }
    if (rest.startsWith("/*")) {
      const end = rest.indexOf("*/", 2);
      if (end === -1) throw new Error("unterminated block comment in API surface scan");
      noteSkip(rest.slice(0, end + 2)); i += end + 2; continue;
    }
    if (rest.startsWith("`")) {
      const end = scanTemplate(source, i);
      push({ text: source.slice(i, end), kind: "literal" }); i = end; continue;
    }
    const quoted = /^"(?:\\.|[^"\\\r\n])*"|^'(?:\\.|[^'\\\r\n])*'/.exec(rest)?.[0];
    if (quoted !== undefined) { push({ text: quoted, kind: "literal" }); i += quoted.length; continue; }
    // "/=" divides only after an expression-ending token; elsewhere a regex
    // may legitimately start with "=" (e.g. /=[{]/). A slash starting a new
    // line after an expression-ending token is ambiguous (ASI regex
    // statement vs division continuation) and fails closed.
    if (rest.startsWith("/") && canEnd(tokens.length - 1) &&
        lineTerminatorSinceToken) {
      throw new Error("ambiguous slash context in API surface scan");
    }
    if (rest.startsWith("/") && !canEnd(tokens.length - 1)) {
      const regex = /^\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^\/\\\r\n\u2028\u2029])+\/[a-z]*/.exec(rest)?.[0];
      if (regex !== undefined) { push({ text: regex, kind: "literal" }); i += regex.length; continue; }
      throw new Error("unterminated regex literal in API surface scan");
    }
    const word = /^[$_\p{ID_Start}][$\p{ID_Continue}\u200c\u200d]*/u.exec(rest)?.[0];
    if (word !== undefined) { push({ text: word, kind: "word" }); i += word.length; continue; }
    const number = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)?(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?n?)/.exec(rest)?.[0];
    if (number !== undefined && number !== "" && /[\d.]/.test(rest[0]!)) {
      push({ text: number, kind: "literal" }); i += number.length; continue;
    }
    const operator = /^(?:>>>=|===|!==|\*\*=|<<=|>>=|&&=|\|\|=|\?\?=|\.\.\.|=>|\+\+|--|&&|\|\||\?\?|\?\.|\*\*|<<|>>>|>>|<=|>=|==|!=|\+=|-=|\*=|\/=|%=|&=|\|=|\^=)/.exec(rest)?.[0];
    if (operator !== undefined) { push({ text: operator, kind: "punct" }); i += operator.length; continue; }
    push({ text: rest[0]!, kind: "punct" }); i++;
  }
  // Fail closed: a misclassified regex/division that swallows or invents a
  // brace must never silently produce an incomplete inventory.
  let braces = 0;
  for (const { text } of tokens) {
    if (text === "{") braces++;
    if (text === "}" && --braces < 0) throw new Error("unbalanced braces in API surface scan");
  }
  if (braces !== 0) throw new Error("unbalanced braces in API surface scan");
  return tokens.map(({ text }) => text);
}

export function readExports(source: string, path: string) {
  const values = transpiler.scan(source).exports.sort();
  // Bun scans the runtime exports. Tokenize the explicit TS forms that it erases,
  // treating comments and quoted text as units instead of searching for substrings.
  const tokens = tokenize(source);
  const types = new Set<string>();
  const unsupported = (detail: string): never => {
    throw new Error(`${path}: ${detail}. Extend the guard or use explicit named exports. ${updateInstructions}`);
  };
  let braces = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "{") braces++;
    if (token === "}") braces--;
    if (token !== "export" || braces !== 0 || tokens[i - 1] === ".") continue;

    const kind = tokens[i + 1];
    const typeClause = kind === "type";
    const clause = i + (typeClause ? 2 : 1);
    if (tokens[clause] === "*" && (typeClause || tokens[clause + 1] !== "as")) {
      unsupported("wildcard re-exports can hide type-only names");
    }
    if (kind === "declare" || kind === "import" || kind === "=") {
      unsupported(`untracked export syntax: export ${kind}`);
    }
    if (tokens[clause] === "{") {
      let j = clause + 1;
      while (j < tokens.length && tokens[j] !== "}") {
        const start = j;
        while (j < tokens.length && tokens[j] !== "," && tokens[j] !== "}") j++;
        const inlineType = tokens[start] === "type" && j - start > 1 && tokens[start + 1] !== "as";
        const name = tokens[j - 1];
        if (typeClause || inlineType) {
          if (name === undefined || !identifier.test(name)) {
            unsupported("untracked type-only export name");
          } else {
            types.add(name);
          }
        } else if (name === undefined || !values.includes(name)) {
          unsupported("mark type-only named exports explicitly");
        }
        if (tokens[j] === ",") j++;
      }
      i = j;
    } else if (kind === "default" && tokens[i + 2] === "interface") {
      types.add("default");
    } else if (typeClause || kind === "interface") {
      const name = tokens[i + 2];
      if (name === undefined || !identifier.test(name)) {
        unsupported("untracked type declaration");
      } else {
        types.add(name);
      }
    }
  }
  return { values, types: [...types].sort() };
}

export function readEntrypoints(pkg: ReturnType<typeof readPackage>) {
  const entrypoints: Record<string, ReturnType<typeof readExports>> = {};
  for (const { subpath, conditions } of pkg.exports) {
    const source = conditions.find(([condition]) => condition === "bun[default]")?.[1];
    if (source !== undefined) entrypoints[subpath] = readExports(readSource(source), source);
  }
  return entrypoints;
}

export function readCliSource(cliSource: string) {
  // Inspect parser branches, not the help copy (which omits -h and --help).
  const source = transpiler.transformSync(cliSource);
  const parser = /^function parseArgs\([^\n]*\) \{\n([\s\S]*?)^\}/m.exec(source)?.[1];
  if (parser === undefined) throw new Error(`Cannot locate CLI parseArgs. ${updateInstructions}`);
  const commands = new Set<string>();
  const flags = new Set<string>();
  const add = (name: string) => (name.startsWith("-") ? flags : commands).add(name);
  const unquote = (token: string | undefined) =>
    token !== undefined && token.startsWith('"') ? token.slice(1, -1) : undefined;
  // Token-aware scan: only direct `arg` comparisons count (not previous.arg),
  // and case labels count only at the top level of a switch (arg) body.
  const tokens = tokenize(parser);
  const switchStack: { argSwitch: boolean; depth: number }[] = [];
  let braces = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === "{") braces++;
    if (token === "}") {
      braces--;
      while (switchStack.length > 0 && switchStack.at(-1)!.depth > braces) switchStack.pop();
    }
    if (token === "switch" && tokens[i + 1] === "(") {
      // Find matching close paren, then the body brace.
      let parens = 0; let j = i + 1;
      for (; j < tokens.length; j++) {
        if (tokens[j] === "(") parens++;
        if (tokens[j] === ")" && --parens === 0) break;
      }
      const argSwitch = j === i + 3 && tokens[i + 2] === "arg";
      if (tokens[j + 1] === "{") switchStack.push({ argSwitch, depth: braces + 1 });
      continue;
    }
    if (token === "case" && switchStack.at(-1)?.argSwitch && braces === switchStack.at(-1)!.depth) {
      const name = unquote(tokens[i + 1]);
      if (name !== undefined) add(name);
      continue;
    }
    // Symmetric equality: "--json" === arg (direct arg, not arg.foo).
    const literal = unquote(token);
    if (literal !== undefined && ["==", "===", "!=", "!=="].includes(tokens[i + 1] ?? "") &&
        tokens[i + 2] === "arg" && tokens[i + 3] !== "." && tokens[i + 3] !== "?.") {
      add(literal);
      continue;
    }
    if (token !== "arg" || tokens[i - 1] === "." || tokens[i - 1] === "?.") continue;
    if (["==", "===", "!=", "!=="].includes(tokens[i + 1] ?? "")) {
      const name = unquote(tokens[i + 2]);
      if (name !== undefined) add(name);
    }
    if (tokens[i + 1] === "." && tokens[i + 2] === "startsWith" && tokens[i + 3] === "(") {
      const name = unquote(tokens[i + 4]);
      if (name !== undefined && name.endsWith("=")) add(name.slice(0, -1));
    }
  }
  // Literal membership lists: ["--json"].includes(arg). Token-aware so a
  // computed lookup allowedValues["--timeout"].includes(arg) does not count:
  // the opening bracket must not follow an identifier, ] or ).
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== "[") continue;
    const prev = tokens[i - 1];
    if (prev !== undefined && ((identifier.test(prev) && !regexPrefixWords.has(prev)) || prev === "]" || prev === ")" || prev === "." || prev === "?.")) continue;
    const names: string[] = [];
    let j = i + 1;
    while (j < tokens.length && tokens[j] !== "]") {
      const name = unquote(tokens[j]);
      if (name !== undefined) names.push(name);
      else if (tokens[j] !== ",") { names.length = 0; break; }
      j++;
    }
    if (tokens[j] === "]" && tokens[j + 1] === "." && tokens[j + 2] === "includes" &&
        tokens[j + 3] === "(" && tokens[j + 4] === "arg" && tokens[j + 5] === ")") {
      for (const name of names) add(name);
    }
  }
  return { commands: [...commands].sort(), flags: [...flags].sort() };
}

export function readCli() {
  return readCliSource(readSource("src/cli/main.ts"));
}

export function formatInventory(pkg = readPackage()): string {
  const code = (value: string) => `\`${value}\``;
  const names = (values: string[]) => values.map(code).join(", ");
  const cli = readCli();
  const lines = [
    "## Package Exports", "",
    "| Subpath | Condition | Target |", "| --- | --- | --- |",
    ...pkg.exports.flatMap(({ subpath, conditions }) =>
      conditions.map(([key, target]) => `| ${code(subpath)} | ${code(key!)} | ${code(target!)} |`)),
    "", "## CLI", "",
    "| Item | Surface |", "| --- | --- |",
    ...Object.entries(pkg.bin).sort().map(([bin, path]) => `| Bin: ${code(bin)} | ${code(path)} |`),
    `| Commands | ${names(cli.commands)} |`,
    `| Flags and aliases | ${names(cli.flags)} |`,
    "", "## Source Entrypoints",
  ];
  for (const [subpath, { values, types }] of Object.entries(readEntrypoints(pkg))) {
    lines.push("", `### ${code(subpath)}`, "", "| Kind | Exported names |", "| --- | --- |");
    for (const [label, list] of [["Value", values], ["Type-only", types]] as const) {
      for (let i = 0; i < list.length; i += 6) {
        lines.push(`| ${label} | ${names(list.slice(i, i + 6))} |`);
      }
    }
  }
  return lines.join("\n");
}
