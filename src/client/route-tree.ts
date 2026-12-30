import type { ClientCallResult, MethodCallInput } from "./types";
import { CLIENT_HTTP_METHODS, type LugasClient } from "./create-client";

type Verb = Lowercase<(typeof CLIENT_HTTP_METHODS)[number]>;
type VerbList = readonly [Verb, ...Verb[]];
type Descriptor = Readonly<Record<string, VerbList>>;

// Filter the original keys: a literal may match an index signature without
// being declared. Filtering before keyof also keeps literals beside an index.
type ConcreteKeys<T> = keyof { [K in keyof T as {} extends Record<K, unknown> ? never : K]: unknown };
type VariantKeys<T> = T extends unknown ? keyof T : never;
type Usable<Entry> = [Entry] extends [never] ? false : undefined extends Entry ? false : true;
type IsUnion<T, Whole = T> = T extends unknown ? ([Whole] extends [T] ? false : true) : never;

// Filter values before taking common keys so a never-valued override in one
// variant cannot disappear into the union of the other variants' values.
type UsableMethodKeys<Entry> = keyof {
  [K in keyof Entry as K extends Uppercase<Verb> | "ALL"
    ? Usable<Entry[K]> extends true ? K : never
    : never]: unknown;
} & keyof Entry;

// Canonical lookup uses common keys within each method map. An explicit
// method must be concrete and usable in every variant. ALL fills only slots
// absent in every variant, even when the variants are mutually assignable.
type EntryVerbs<Entry> = [Entry] extends [never] ? never
  : [Entry] extends [Record<string, unknown>]
    ? Lowercase<Extract<UsableMethodKeys<Entry>, Uppercase<Verb>>> | ("ALL" extends UsableMethodKeys<Entry>
        ? Exclude<Verb, Lowercase<Extract<Uppercase<Verb>, VariantKeys<Entry>>>>
        : never)
      // #523: Bun answers HEAD from GET; offer `head` for a GET-only entry
      // unless an explicit HEAD/ALL key (even unusable) overrides it.
      | ("HEAD" extends VariantKeys<Entry> ? never
        : "ALL" extends VariantKeys<Entry> ? never
        : "GET" extends UsableMethodKeys<Entry> ? "head" : never)
    : never;

// Unlike the method-map lookup, canonical lookup distributes over contracts.
// Intersect support without an IsUnion shortcut (assignability can hide variants).
type RejectedContractVerbs<C, P extends string> = C extends Record<string, unknown>
  ? P extends keyof C ? Exclude<Verb, EntryVerbs<C[P]>> : Verb
  : Verb;
type AllowedVerbs<C, P extends string> = [C] extends [never]
  ? never : Exclude<Verb, RejectedContractVerbs<C, P>>;

// Each slot must represent one actual verb. Consuming it from Allowed checks
// duplicates and bounds validation to the seven possible verbs (plus a failure).
type ValidVerbs<List, Allowed> = true extends IsUnion<List> ? false
  : List extends readonly [infer First, ...infer Rest]
    ? true extends IsUnion<First> ? false
    : [First] extends [Allowed] ? ValidVerbs<Rest, Exclude<Allowed, First>> : false
  : List extends readonly [] ? true : false;

// Index signatures and optional/never entries don't guarantee a leaf. Keep
// the filtered path union separate from D so leaf verb lookup stays indexed
// into the original descriptor, not a remapped copy of the entire object.
type DescriptorPaths<D extends Descriptor> = keyof {
  [P in keyof D as P extends string
    ? [D[P]] extends [never] ? never : undefined extends D[P] ? never : {} extends Record<P, unknown> ? never : P
    : never]-?: unknown;
} & string;


// Sibling param/wildcard conflicts throw at construction, so reject them
// at the type level too: paths conflict when, walking segment by segment
// over a shared prefix, a node carries two differently named param-like
// segments (`:name` or `*`). Group entries by segment once per node (the
// same trie shape Groups uses below) instead of comparing every path pair:
// pairwise rescans made large descriptors quadratic in type instantiations,
// while grouping is linear in total segments. Each entry keeps its original
// path beside the unconsumed suffix so a conflict marks exactly the paths
// in the offending param branches, as the pairwise check did.
type PathEntry = readonly [path: string, rest: string];
type RestSegment<Rest> = Rest extends `/${infer Segment}/${string}` ? Segment
  : Rest extends `/${infer Segment}` ? Exclude<Segment, ""> : never;
type RestTail<Rest> = Rest extends `/${string}/${infer Tail}` ? `/${Tail}` : "/";
type EntrySegment<Entry> = Entry extends readonly [string, infer Rest] ? RestSegment<Rest> : never;
type ParamLike<S> = S extends "*" ? true : S extends `:${string}` ? true : false;
type Advance<Entry, Segment> = Entry extends readonly [infer Path, infer Rest]
  ? [RestSegment<Rest>] extends [Segment] ? readonly [Path, RestTail<Rest>] : never
  : never;
type GroupEntries<Entries, Segment> = Entries extends unknown ? Advance<Entries, Segment> : never;
type ParamNames<Entries> = Entries extends unknown
  ? EntrySegment<Entries> extends infer Segment
    ? ParamLike<Segment> extends true ? Segment : never
    : never
  : never;
type StaticSegments<Entries> = Entries extends unknown
  ? EntrySegment<Entries> extends infer Segment
    ? ParamLike<Segment> extends true ? never : Segment
    : never
  : never;
type ParamEntries<Entries> = Entries extends unknown
  ? [ParamLike<EntrySegment<Entries>>] extends [true] ? Entries : never
  : never;
type EntryPaths<Entries> = Entries extends readonly [infer Path, string] ? Path : never;
type ConflictingEntries<Entries> =
  // Deeper conflicts inside each static branch.
  | (StaticSegments<Entries> extends infer Segment
      ? Segment extends string ? ConflictingEntries<GroupEntries<Entries, Segment>> : never
      : never)
  // Two param names at this node conflict every path under either branch;
  // a single param name recurses into its branch for deeper conflicts.
  | ([IsUnion<ParamNames<Entries>>] extends [true]
      ? EntryPaths<ParamEntries<Entries>>
      : [ParamNames<Entries>] extends [never]
        ? never
        : ConflictingEntries<GroupEntries<Entries, ParamNames<Entries>>>);
type ConflictingPaths<Paths extends string> = ConflictingEntries<
  Paths extends string ? readonly [Paths, Paths] : never
>;

// Compute the concrete path intersection once per descriptor. Index into
// each original contract variant for canonical input/result compatibility.
type CheckDescriptor<C, D extends Descriptor, Paths = ConcreteKeys<C>> = true extends IsUnion<D> ? never
  : DescriptorPaths<D> extends never ? never
  : { [P in keyof D]: P extends string
      // An open template key (or string) doesn't require any of its paths.
      ? {} extends Record<P, unknown> ? never
        // Mutable tuples can lose an element via pop() without TS noticing.
        // For an optional entry, check the verb list if present.
        : Exclude<D[P], undefined> extends unknown[] ? never
        : [P] extends [ConflictingPaths<DescriptorPaths<D>>] ? never
        : ValidVerbs<Exclude<D[P], undefined>, P extends Paths ? AllowedVerbs<C, P> : never> extends true
          ? unknown : never
      : never };

type LeafInput<C, P extends string, V extends Verb> =
  Omit<MethodCallInput<C, P, Uppercase<V>>, "params"> & { readonly params?: never };

type Leaf<C, P extends string, V extends Verb> = (
  ...args: {} extends LeafInput<C, P, V> ? [input?: LeafInput<C, P, V>] : [input: LeafInput<C, P, V>]
) => Promise<ClientCallResult<C, P, Uppercase<V>>>;

type Leaves<C, D extends Descriptor, P extends string> = P extends keyof D
  ? { readonly [V in D[P][number]]: Leaf<C, P, V> }
  : {};

type Segment<P extends string> = P extends `/${infer First}/${string}` ? First
  : P extends `/${infer Only}` ? Exclude<Only, ""> : never;
type Tail<P> = P extends `/${string}/${infer Rest}` ? `/${Rest}` : "/";

// Key remapping groups suffixes by their first segment once per node. A
// lookup then narrows to a single group before taking tails: no sibling
// rescans, and paths sharing a param produce one call signature. A remaining
// suffix of "/" marks a leaf at that node, not a child segment.
type Groups<Paths extends string> = { [P in Paths as P extends "/" ? "/" : Segment<P>]: P };
type ParamBranch<C, D extends Descriptor, Prefix extends string, G,
  S extends keyof G = Extract<keyof G, `:${string}` | "*">> = [S] extends [never] ? {}
  : S extends "*"
    ? (params: { readonly "*": string | readonly string[] }) =>
        Node<C, D, `${Prefix}/*`, Groups<Tail<G[S]>>>
    : S extends `:${infer Name}`
      ? (params: { readonly [K in Name]: string }) => Node<C, D, `${Prefix}/${S}`, Groups<Tail<G[S]>>>
      : never;

type Node<C, D extends Descriptor, Prefix extends string, G> =
  ("/" extends keyof G ? Leaves<C, D, Prefix extends "" ? "/" : Prefix> : {}) &
  { readonly [S in Exclude<keyof G & string, "/" | `:${string}` | "*">]: Node<C, D, `${Prefix}/${S}`, Groups<Tail<G[S]>>> } &
  ParamBranch<C, D, Prefix, G>;

/** The callable/property tree for the paths and verbs in an explicit descriptor. */
export type RouteTree<API, D extends Descriptor> = Node<API, D, "", Groups<DescriptorPaths<D>>>;

type Branch = {
  readonly statics: Map<string, Branch>;
  param?: { readonly name: string; readonly branch: Branch };
  leaf?: { readonly path: string; readonly verbs: readonly Verb[] };
};

const VERBS = new Set<string>(CLIENT_HTTP_METHODS.map((method) => method.toLowerCase()));
function isVerb(value: unknown): value is Verb {
  return typeof value === "string" && VERBS.has(value);
}

function invalid(message: string): never {
  throw new Error(`routeTree(): ${message}`);
}

function buildBranch(): Branch {
  return { statics: new Map() };
}

function buildTree(descriptor: unknown): Branch {
  if (typeof descriptor !== "object" || descriptor === null || Array.isArray(descriptor)) {
    invalid("descriptor must be a non-empty path-to-verbs object");
  }
  const prototype = Object.getPrototypeOf(descriptor);
  if (prototype !== Object.prototype && prototype !== null) {
    invalid("descriptor must be a plain path-to-verbs object");
  }
  const keys = Reflect.ownKeys(descriptor);
  if (keys.length === 0) invalid("descriptor must list at least one path");

  const root = buildBranch();
  for (const path of keys) {
    if (typeof path !== "string" || !path.startsWith("/")) {
      invalid(`path must start with '/': ${JSON.stringify(String(path))}`);
    }
    if (path.includes("//")) invalid(`empty segment in path ${JSON.stringify(path)}`);
    if (path !== "/" && path.endsWith("/")) invalid(`trailing slash in path ${JSON.stringify(path)}`);

    const entry = Object.getOwnPropertyDescriptor(descriptor, path);
    if (!entry?.enumerable || !("value" in entry)) {
      invalid(`path ${JSON.stringify(path)} must be an enumerable data property`);
    }
    const list: unknown = entry.value;
    if (!Array.isArray(list) || list.length === 0) {
      invalid(`verbs for ${JSON.stringify(path)} must be a non-empty array`);
    }
    const verbs = new Set<Verb>();
    for (let i = 0; i < list.length; i++) {
      const verb: unknown = list[i];
      if (!isVerb(verb)) invalid(`unknown verb at index ${i} for ${JSON.stringify(path)}; expected ${[...VERBS].join(", ")}`);
      if (verbs.has(verb)) invalid(`duplicate verb '${verb}' for ${JSON.stringify(path)}`);
      verbs.add(verb);
    }

    let branch = root;
    const names = new Set<string>();
    const segments = path === "/" ? [] : path.slice(1).split("/");
    for (const [i, segment] of segments.entries()) {
      if (segment === "*" || segment.startsWith(":")) {
        if (segment === "*" && i !== segments.length - 1) {
          invalid(`wildcard must be the final segment in path ${JSON.stringify(path)}`);
        }
        const name = segment === "*" ? "*" : segment.slice(1);
        if (segment !== "*" && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
          invalid(`invalid param token ${JSON.stringify(segment)} in path ${JSON.stringify(path)}`);
        }
        if (names.has(name)) invalid(`duplicate param '${name === "*" ? "*" : `:${name}`}' in path ${JSON.stringify(path)}`);
        names.add(name);
        if (branch.param === undefined) branch.param = { name, branch: buildBranch() };
        if (branch.param.name !== name) {
          invalid(`conflicting param siblings '${branch.param.name === "*" ? "*" : `:${branch.param.name}`}' and '${name === "*" ? "*" : `:${name}`}' in path ${JSON.stringify(path)}`);
        }
        branch = branch.param.branch;
      } else {
        if (segment.includes(":")) invalid(`malformed segment '${segment}' in path ${JSON.stringify(path)}`); // #523 literal colon
        if (segment.includes("*")) invalid(`malformed segment '${segment}' in path ${JSON.stringify(path)}`);
        if (isVerb(segment)) invalid(`reserved segment '${segment}' in path ${JSON.stringify(path)}`);
        // Promise resolution calls a function-valued .then at any depth.
        if (segment === "then" && (segments[i + 1]?.startsWith(":") || segments[i + 1] === "*")) {
          invalid(`callable segment 'then' is not supported in path ${JSON.stringify(path)}`);
        }
        let child = branch.statics.get(segment);
        if (child === undefined) {
          child = buildBranch();
          branch.statics.set(segment, child);
        }
        branch = child;
      }
    }
    branch.leaf = { path, verbs: [...verbs] };
  }
  return root;
}

type UnboundInput = { readonly [K in "query" | "body" | "headers" | "init"]?: unknown };
type Dispatch = Record<Verb, (path: string, input?: UnboundInput & { params?: Readonly<Record<string, string | readonly string[]>> }) => Promise<unknown>>;

function own(node: object, key: string, value: unknown): void {
  // Define (don't assign): '__proto__', 'name', and 'length' can be real
  // segments, including on a callable node, without changing its prototype.
  Object.defineProperty(node, key, { value, enumerable: true, writable: false, configurable: false });
}

function materialize(client: Dispatch, branch: Branch, params?: Readonly<Record<string, string | readonly string[]>>): object {
  const param = branch.param;
  const node = param === undefined ? {} : (value: unknown) => {
    const binding = typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)[param.name] : undefined;
    if (param.name === "*") {
      if (typeof binding !== "string" && !Array.isArray(binding)) {
        invalid("expected a string or string array for wildcard '*'");
      }
    } else if (typeof binding !== "string") {
      invalid(`expected a string for param ':${param.name}'`);
    }
    return materialize(client, param.branch, { ...params, [param.name]: binding });
  };
  for (const [segment, child] of branch.statics) own(node, segment, materialize(client, child, params));
  if (branch.leaf !== undefined) {
    const { path, verbs } = branch.leaf;
    for (const verb of verbs) {
      // Read the canonical slots directly: a structurally typed input may
      // supply them via getters, which an object spread would lose.
      own(node, verb, (input?: UnboundInput) => client[verb](path, params === undefined ? input : {
        query: input?.query, headers: input?.headers, body: input?.body, init: input?.init, params,
      }));
    }
  }
  return Object.freeze(node);
}

/** Bind just the declared route/verb pairs to an existing canonical client. */
export function routeTree<API, const D extends Descriptor>(
  client: LugasClient<API>,
  descriptor: D & NoInfer<CheckDescriptor<API, D>>,
): RouteTree<API, D> {
  // The runtime contract is erased. CheckDescriptor validates the inferred
  // contract and descriptor; buildTree checks their runtime shape.
  // Keep the assertions here, where the runtime and type representations meet.
  return materialize(client as unknown as Dispatch, buildTree(descriptor)) as RouteTree<API, D>;
}
type __Entries = readonly ["/notes", "/notes"] | readonly ["/notes/:id", "/notes/:id"] | readonly ["/health", "/health"];
type __Has<P, T> = [P] extends [T] ? "yes" : "no";
const __s37Probe: [__Has<"/notes", ConflictingEntries<__Entries>>, __Has<"/health", ConflictingEntries<__Entries>>, __Has<"/notes", ConflictingEntries<GroupEntries<__Entries, "notes">>>, __Has<"/notes/:id", ConflictingEntries<GroupEntries<__Entries, "notes">>>] = ["REVEAL","REVEAL","REVEAL","REVEAL"];
void __s37Probe;
