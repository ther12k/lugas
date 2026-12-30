/**
 * Deterministic routeTree descriptor generation from lugas-manifest-v1
 * (ADR-0041, issue #524).
 *
 * The manifest is runtime truth captured by prepareApp(); this module never
 * invents runtime facts from TypeScript types. Explicit method rows are
 * emitted, plus one derived verb: a representable explicit GET row also
 * emits "head", mirroring the #523 HEAD-from-GET rule (Bun answers HEAD
 * from the GET handler; the canonical client and hand descriptors expose
 * the same leaf). Any-method ("*") rows are not expanded: manifest v1 cannot tell a
 * bare lugas descriptor (contract ALL) from a bare native Response (contract
 * GET) or a websocket upgrade, so guessing verbs would manufacture leaves the
 * contract may reject or the HTTP client must not call. Unrepresentable rows
 * are reported as skipped; strict mode turns any skip into a failure.
 */

const VERB_ORDER = ["get", "post", "put", "patch", "delete", "head", "options"] as const;
type Verb = (typeof VERB_ORDER)[number];
const VERBS = new Set<string>(VERB_ORDER);

export type ClientTreeSkippedRoute = {
  readonly method: string;
  readonly path: string;
  readonly reason: string;
};

export type ClientTreeGeneration = {
  /** Generated TypeScript module source, newline-terminated. */
  readonly source: string;
  readonly descriptor: Readonly<Record<string, readonly Verb[]>>;
  readonly skipped: readonly ClientTreeSkippedRoute[];
};

export type ClientTreeOptions = {
  /** Exact paths to select; omitted means every representable explicit row. */
  readonly only?: readonly string[] | undefined;
  /** Fail instead of skipping unrepresentable rows in the selected scope. */
  readonly strict?: boolean | undefined;
  /**
   * Derive the HEAD-from-GET leaf for explicit GET rows (default true).
   * Set false for explicit-rows-only generation: contracts declaring
   * type-level `never`/optional `HEAD`/`ALL` entries beside a usable GET
   * block the fallback in descriptor validation, and manifest v1 cannot
   * see that distinction. The mode is recorded in the generated header,
   * so `--check` must use the same setting.
   */
  readonly deriveHead?: boolean | undefined;
};

type ManifestRoute = { readonly method: string; readonly path: string };

function fail(message: string): never {
  throw new Error(`client-tree: ${message}`);
}

function parseManifest(manifestJson: string): readonly ManifestRoute[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestJson);
  } catch {
    fail("manifest is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    fail("manifest must be a lugas-manifest-v1 object");
  }
  const manifest = parsed as Record<string, unknown>;
  if (manifest.format !== "lugas-manifest-v1" || !Array.isArray(manifest.routes)) {
    fail("manifest must be a lugas-manifest-v1 object with a routes array");
  }
  const routes: ManifestRoute[] = [];
  const seen = new Set<string>();
  for (const [index, row] of manifest.routes.entries()) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      fail(`manifest routes[${index}] must be an object`);
    }
    const { method, path } = row as Record<string, unknown>;
    if (typeof method !== "string" || method === "" || typeof path !== "string" || path === "") {
      fail(`manifest routes[${index}] must carry non-empty string method and path`);
    }
    const key = `${method} ${path}`;
    if (!seen.has(key)) {
      seen.add(key);
      routes.push({ method, path });
    }
  }
  return routes;
}

/** Mirror of the routeTree() construction rules for one concrete path. */
function unrepresentableReason(path: string): string | undefined {
  if (!path.startsWith("/")) return "path does not start with '/'";
  if (path.includes("*")) return "wildcard paths are not representable in routeTree";
  if (path.includes("//")) return "empty path segment";
  if (path !== "/" && path.endsWith("/")) return "trailing slash";
  const segments = path === "/" ? [] : path.slice(1).split("/");
  const names = new Set<string>();
  for (const [index, segment] of segments.entries()) {
    if (segment.startsWith(":")) {
      const name = segment.slice(1);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return `invalid param token ':${name}'`;
      if (names.has(name)) return `duplicate param ':${name}'`;
      names.add(name);
    } else {
      if (segment.includes(":")) return `malformed segment '${segment}'`; // #523 literal colon
      if (VERBS.has(segment)) return `reserved verb segment '${segment}'`;
      if (segment === "then" && segments[index + 1]?.startsWith(":")) {
        return "callable 'then' segment would make its parent thenable";
      }
    }
  }
  return undefined;
}

/**
 * Two selected paths that place differently named params at the same node
 * cannot coexist in one tree. Fail closed naming both instead of silently
 * dropping one; --only can select a compatible subset.
 */
function assertNoParamSiblingConflicts(paths: readonly string[]): void {
  type Node = {
    param?: { readonly name: string; readonly path: string; readonly child: Node };
    readonly statics: Map<string, Node>;
  };
  const root: Node = { statics: new Map() };
  for (const path of paths) {
    let node = root;
    const segments = path === "/" ? [] : path.slice(1).split("/");
    for (const segment of segments) {
      if (segment.startsWith(":")) {
        const name = segment.slice(1);
        if (node.param === undefined) {
          node.param = { name, path, child: { statics: new Map() } };
        }
        if (node.param.name !== name) {
          fail(
            `conflicting param siblings ':${node.param.name}' (${node.param.path}) and ':${name}' (${path}); select a compatible subset with --only or use the explicit client`,
          );
        }
        node = node.param.child;
      } else {
        let child = node.statics.get(segment);
        if (child === undefined) {
          child = { statics: new Map() };
          node.statics.set(segment, child);
        }
        node = child;
      }
    }
  }
}

function renderSource(
  descriptor: Readonly<Record<string, readonly Verb[]>>,
  skipped: readonly ClientTreeSkippedRoute[],
  deriveHead: boolean,
): string {
  const lines = [
    "// Generated by `lugas client-tree` from lugas-manifest-v1. Do not edit by hand.",
    "// Regenerate after route changes; `lugas client-tree <entry> --check <this file>`",
    "// (with the same --only/--strict/--no-derived-head flags) fails in CI when this file drifts.",
  ];
  if (!deriveHead) {
    // Record the mode in the checked bytes: checking an explicit-only file
    // without --no-derived-head (or vice versa) is drift, not a silent pass.
    lines.push("// Derived HEAD-from-GET leaves disabled (--no-derived-head): explicit rows only.");
  }
  if (skipped.length > 0) {
    // Keep skipped identity in the checked bytes so adding/removing an
    // unrepresentable route is drift too, not a silent no-op. Escape the
    // comment terminator inside JSON strings.
    const encoded = JSON.stringify(skipped)
      .replaceAll("*/", "*\\/")
      .replaceAll("\u2028", "\\u2028")
      .replaceAll("\u2029", "\\u2029");
    lines.push(`// Skipped unrepresentable routes: ${encoded}`);
  }
  lines.push("export const generatedRouteTreeDescriptor = {");
  for (const path of Object.keys(descriptor)) {
    const verbs = descriptor[path]!.map((verb) => JSON.stringify(verb)).join(", ");
    lines.push(`  ${JSON.stringify(path)}: [${verbs}],`);
  }
  lines.push(
    "} as const;",
    "",
    "export type GeneratedRouteTreeDescriptor = typeof generatedRouteTreeDescriptor;",
    "",
  );
  return lines.join("\n");
}

export function generateClientTreeDescriptor(
  manifestJson: string,
  options: ClientTreeOptions = {},
): ClientTreeGeneration {
  const routes = parseManifest(manifestJson);
  const only = options.only === undefined ? undefined : [...new Set(options.only)];
  if (only !== undefined) {
    if (only.length === 0) fail("--only must name at least one path");
    const known = new Set(routes.map((route) => route.path));
    const unknown = only.filter((path) => !known.has(path));
    if (unknown.length > 0) {
      fail(`--only path(s) not in the manifest: ${unknown.map((p) => JSON.stringify(p)).join(", ")}`);
    }
  }
  const selected = only === undefined ? routes : routes.filter((route) => only.includes(route.path));

  const verbsByPath = new Map<string, Set<Verb>>();
  const skipped: ClientTreeSkippedRoute[] = [];
  for (const { method, path } of selected) {
    if (method === "*") {
      skipped.push({
        method,
        path,
        reason:
          "any-method row is not expanded (manifest v1 cannot distinguish ALL from GET-only or websocket); declare explicit methods or use the explicit client",
      });
      continue;
    }
    const verb = method.toLowerCase();
    if (!VERBS.has(verb) || method !== method.toUpperCase()) {
      skipped.push({ method, path, reason: `unsupported method '${method}'` });
      continue;
    }
    const reason = unrepresentableReason(path);
    if (reason !== undefined) {
      skipped.push({ method, path, reason });
      continue;
    }
    let verbs = verbsByPath.get(path);
    if (verbs === undefined) {
      verbs = new Set();
      verbsByPath.set(path, verbs);
    }
    verbs.add(verb as Verb);
  }

  // Derive the HEAD-from-GET leaf (#523) for every representable explicit
  // GET row. An explicit HEAD row already emitted the verb (set add is
  // idempotent); skipped rows never reach verbsByPath, so unrepresentable
  // or any-method paths derive nothing.
  const deriveHead = options.deriveHead !== false;
  if (deriveHead) {
    for (const verbs of verbsByPath.values()) {
      if (verbs.has("get")) verbs.add("head");
    }
  }

  // A selected path whose every row was skipped is a selection error, not a
  // partial success: the caller asked for that path by name.
  if (only !== undefined) {
    const missing = only.filter((path) => !verbsByPath.has(path));
    if (missing.length > 0) {
      const detail = skipped
        .filter((row) => missing.includes(row.path))
        .map((row) => `${row.method} ${row.path}: ${row.reason}`)
        .join("; ");
      fail(`--only path(s) have no representable explicit-method route: ${detail}`);
    }
  }
  if (options.strict === true && skipped.length > 0) {
    const detail = skipped.map((row) => `${row.method} ${row.path}: ${row.reason}`).join("; ");
    fail(`--strict: ${skipped.length} unrepresentable route(s): ${detail}`);
  }
  if (verbsByPath.size === 0) {
    fail("no representable explicit-method routes; routeTree() requires at least one path");
  }

  const paths = [...verbsByPath.keys()].sort();
  assertNoParamSiblingConflicts(paths);
  const descriptor: Record<string, readonly Verb[]> = {};
  for (const path of paths) {
    descriptor[path] = VERB_ORDER.filter((verb) => verbsByPath.get(path)!.has(verb));
  }
  const frozenDescriptor = Object.freeze(descriptor);
  const frozenSkipped = Object.freeze(
    [...skipped].sort((a, b) =>
      a.path === b.path ? (a.method < b.method ? -1 : 1) : a.path < b.path ? -1 : 1,
    ),
  );
  return {
    source: renderSource(frozenDescriptor, frozenSkipped, deriveHead),
    descriptor: frozenDescriptor,
    skipped: frozenSkipped,
  };
}
