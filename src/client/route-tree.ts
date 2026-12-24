import type { RouteEntryForMethod, ClientCallResult, MethodCallInput } from "./types";
import { CLIENT_HTTP_METHODS, type LugasClient } from "./create-client";

type Verb = Lowercase<(typeof CLIENT_HTTP_METHODS)[number]>;
type VerbList = readonly [Verb, ...Verb[]];
type Descriptor = Readonly<Record<string, VerbList>>;

type AllowedVerbs<C, P extends string> = {
  [V in Verb]: [RouteEntryForMethod<C, P, Uppercase<V>>] extends [never] ? never : V;
}[Verb];

type IsUnion<T, Whole = T> = T extends unknown ? ([Whole] extends [T] ? false : true) : never;

// Each slot must represent one actual verb. Consuming it from Allowed checks
// duplicates and bounds validation to the seven possible verbs (plus a failure).
type ValidVerbs<List, Allowed> = true extends IsUnion<List> ? false
  : List extends readonly [infer First, ...infer Rest]
    ? true extends IsUnion<First> ? false
    : [First] extends [Allowed] ? ValidVerbs<Rest, Exclude<Allowed, First>> : false
  : List extends readonly [] ? true : false;

type CheckDescriptor<C, D extends Descriptor> = true extends IsUnion<D> ? never
  : keyof D extends never ? never
  : string extends keyof D ? never
  : { [P in keyof D]: P extends string
      ? ValidVerbs<D[P], AllowedVerbs<C, P>> extends true ? unknown : never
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
type Tail<P extends string, S extends string> = P extends `/${S}/${infer Rest}` ? `/${Rest}` : never;

type ParamBranch<C, D extends Descriptor, Prefix extends string, Paths extends string,
  S = Extract<Segment<Paths>, `:${string}`>> = [S] extends [never] ? {}
  : S extends `:${infer Name}`
    ? (params: { readonly [K in Name]: string }) => Node<C, D, `${Prefix}/${S}`, Tail<Paths, S>>
    : never;

// Recurse one segment at a time, passing only the current branch's suffixes.
// Methods and results are indexed by the exact terminal path, never by a
// union of the application's route entries.
type Node<C, D extends Descriptor, Prefix extends string, Paths extends string> =
  Leaves<C, D, Prefix extends "" ? "/" : Prefix> &
  { readonly [S in Exclude<Segment<Paths>, `:${string}`>]: Node<C, D, `${Prefix}/${S}`, Tail<Paths, S>> } &
  ParamBranch<C, D, Prefix, Paths>;

/** The callable/property tree for the paths and verbs in an explicit descriptor. */
export type RouteTree<API, D extends Descriptor> = Node<API, D, "", Extract<keyof D, string>>;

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
    if (path.includes("*")) invalid(`wildcard not supported in path ${JSON.stringify(path)}`);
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
    for (const segment of path === "/" ? [] : path.slice(1).split("/")) {
      if (segment.startsWith(":")) {
        const name = segment.slice(1);
        if (name === "" || /[^A-Za-z0-9_]/.test(name)) {
          invalid(`invalid param token ${JSON.stringify(segment)} in path ${JSON.stringify(path)}`);
        }
        if (names.has(name)) invalid(`duplicate param ':${name}' in path ${JSON.stringify(path)}`);
        names.add(name);
        if (branch.param === undefined) branch.param = { name, branch: buildBranch() };
        if (branch.param.name !== name) {
          invalid(`conflicting param siblings ':${branch.param.name}' and ':${name}' in path ${JSON.stringify(path)}`);
        }
        branch = branch.param.branch;
      } else {
        if (isVerb(segment)) invalid(`reserved segment '${segment}' in path ${JSON.stringify(path)}`);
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
type Dispatch = Record<Verb, (path: string, input?: UnboundInput & { params?: Readonly<Record<string, string>> }) => Promise<unknown>>;

function own(node: object, key: string, value: unknown): void {
  // Define (don't assign): '__proto__', 'name', and 'length' can be real
  // segments, including on a callable node, without changing its prototype.
  Object.defineProperty(node, key, { value, enumerable: true, writable: false, configurable: false });
}

function materialize(client: Dispatch, branch: Branch, params?: Readonly<Record<string, string>>): object {
  const param = branch.param;
  const node = param === undefined ? {} : (value: unknown) => {
    const binding = typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)[param.name] : undefined;
    if (typeof binding !== "string") invalid(`expected a string for param ':${param.name}'`);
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
  descriptor: D & CheckDescriptor<NoInfer<API>, D>,
): RouteTree<API, D> {
  // The runtime contract is erased. CheckDescriptor proves the path/method
  // pairs to TS; buildTree validates their runtime shape before any binding.
  // Keep the assertions here, where the runtime and type representations meet.
  return materialize(client as unknown as Dispatch, buildTree(descriptor)) as RouteTree<API, D>;
}
