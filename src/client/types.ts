/**
 * Method-specific path and input lookup types for the typed client (M3-002).
 *
 * Derives, per HTTP method, the set of supported literal paths and the exact
 * structured input fields (path params, query, headers, body) a client call
 * must supply. Lookups are indexed per method/path pair instead of distributing
 * over the whole contract.
 */
import type { AppContract } from "../core/contract";
import type { HttpMethod } from "../core/types";
import type { FormBodyInput } from "../core/form";
import type { NormalizedValidationIssue } from "../internal/validation-issues";
import type { ClientFailure, ClientResult, ClientSuccess } from "./parse-response";

/**
 * Extracts path params segment-exactly (#523), mirroring the runtime
 * template grammar (`src/client/path.ts`, `src/internal/path.ts`):
 * a whole `:name` segment (name: letter/`_` then word chars) is a param,
 * a final `*` segment is the required wildcard key, and anything the
 * runtime rejects — a colon inside a segment (`/a/b:c`, `/time/12:30`;
 * Bun's router captures garbage params for those and throws for digit
 * names), a digit-start or malformed param name, a duplicate param, a
 * non-final/embedded wildcard — resolves to `never`, making the typed
 * call uncallable instead of promising params the runtime refuses.
 */
type ParamNameChar = "a"|"b"|"c"|"d"|"e"|"f"|"g"|"h"|"i"|"j"|"k"|"l"|"m"|"n"|"o"|"p"|"q"|"r"|"s"|"t"|"u"|"v"|"w"|"x"|"y"|"z"
  | "A"|"B"|"C"|"D"|"E"|"F"|"G"|"H"|"I"|"J"|"K"|"L"|"M"|"N"|"O"|"P"|"Q"|"R"|"S"|"T"|"U"|"V"|"W"|"X"|"Y"|"Z" | "_";
type ParamWordChar = ParamNameChar | "0"|"1"|"2"|"3"|"4"|"5"|"6"|"7"|"8"|"9";
type IsParamName<Name extends string> = Name extends `${infer First}${infer Rest}`
  ? First extends ParamNameChar
    ? Rest extends "" ? true
      : Rest extends `${infer C}${infer Tail}`
        ? C extends ParamWordChar ? IsParamName<`a${Tail}`> : false
        : false
    : false
  : false;

type SegmentParams<Segment extends string, Seen extends string> =
  Segment extends `:${infer Name}`
    ? IsParamName<Name> extends true
      ? Name extends Seen ? never : { readonly [K in Name]: string }
      : never
    : Segment extends `${string}:${string}` ? never
    : Segment extends `${string}*${string}` ? never
    : {};

type PathParamsFrom<Rest extends string, Seen extends string> =
  Rest extends `${infer Segment}/${infer Tail}`
    ? Segment extends "*"
      ? never // wildcard must be the final segment
      : SegmentParams<Segment, Seen> & PathParamsFrom<Tail, Seen | (Segment extends `:${infer Name}` ? Name : never)>
    : Rest extends "*"
    ? { readonly "*": string | readonly string[] }
    : SegmentParams<Rest, Seen>;

export type PathParams<TPath extends string> = PathParamsFrom<TPath, never>;

/**
 * An entry is usable only when it is concrete and required in every
 * variant of the method map (#523 residual), mirroring `routeTree()`:
 * a `never`-valued or optional method entry does not prove the route
 * answers that verb, and an explicit unusable entry in any variant blocks
 * the `ALL`/HEAD-from-GET fallbacks instead of silently widening to them.
 * Key requiredness is checked independently of the value type, so an
 * optional opaque entry (`GET?: unknown`) is excluded while a required
 * opaque shorthand (`GET: unknown`, hand-written contracts) stays callable
 * — a deliberate difference from `routeTree()`, which has no opaque
 * shorthand to preserve.
 */
type UsableValue<Entry> = [Entry] extends [never]
  ? false
  : unknown extends Entry
  ? true
  : undefined extends Entry
  ? false
  : true;
type VariantKeys<Map> = Map extends unknown ? keyof Map : never;
type Declared<Map, K extends string> = K extends VariantKeys<Map> ? true : false;
type UsableInVariant<Map, K extends string> = K extends keyof Map
  ? {} extends Pick<Map, K>
    ? false // optional key: not proof the route answers this verb
    : UsableValue<Map[K]>
  : false;
type MethodUsable<Map, K extends string> = [Map] extends [never]
  ? false // a never-valued path map proves no verb (distribution is vacuous)
  : false extends (Map extends unknown ? UsableInVariant<Map, K> : never)
  ? false
  : true;
type EntryValue<Map, K extends string> = Map extends unknown
  ? K extends keyof Map
    ? Map[K]
    : never
  : never;

/** Union of paths that support the given method (including `ALL` handlers). */
export type PathsForMethod<TContract, TMethod extends HttpMethod> = TContract extends Record<string, unknown>
  ? {
      [P in keyof TContract]: TContract[P] extends Record<string, unknown>
        ? Declared<TContract[P], TMethod> extends true
          ? MethodUsable<TContract[P], TMethod> extends true
            ? P & string
            : never
          : Declared<TContract[P], "ALL"> extends true
          ? MethodUsable<TContract[P], "ALL"> extends true
            ? P & string
            : never
          : TMethod extends "HEAD"
          ? MethodUsable<TContract[P], "GET"> extends true
            ? P & string // #523: Bun answers HEAD from the GET handler
            : never
          : never
        : never;
    }[keyof TContract]
  : never;

export type ClientInput<TEntry> = TEntry extends { readonly input: infer I }
  ? {
      readonly params: I extends { readonly params?: infer P } ? (P extends undefined ? undefined : P) : undefined;
      readonly query: I extends { readonly query?: infer Q } ? (Q extends undefined ? undefined : Q) : undefined;
      readonly headers: I extends { readonly headers?: infer H } ? (H extends undefined ? undefined : H) : undefined;
      readonly body: I extends { readonly body?: infer B } ? (B extends undefined ? undefined : B) : undefined;
    }
  : {
      readonly params: undefined;
      readonly query: undefined;
      readonly headers: undefined;
      readonly body: undefined;
    };

export type RouteEntryForMethod<
  TContract,
  TPath extends string,
  TMethod extends HttpMethod,
> = TContract extends Record<string, unknown>
  ? TPath extends keyof TContract
    ? TContract[TPath] extends Record<string, unknown>
      ? Declared<TContract[TPath], TMethod> extends true
        ? MethodUsable<TContract[TPath], TMethod> extends true
          ? EntryValue<TContract[TPath], TMethod>
          : never
        : Declared<TContract[TPath], "ALL"> extends true
        ? MethodUsable<TContract[TPath], "ALL"> extends true
          ? EntryValue<TContract[TPath], "ALL">
          : never
        : TMethod extends "HEAD"
        ? MethodUsable<TContract[TPath], "GET"> extends true
          ? EntryValue<TContract[TPath], "GET"> // #523: HEAD is served by the GET entry
          : never
        : never
      : never
    : never
  : never;

export type ClientCallInput<
  TContract,
  TPath extends string,
  TMethod extends HttpMethod,
> = ClientInput<RouteEntryForMethod<TContract, TPath, TMethod>> & {
  readonly pathParams: PathParams<TPath>;
};

/**
 * Status-discriminated client outcome for a single response (M3-003).
 * Raw (unbranded) Responses widen conservarily to `{ status: number; body: unknown }`.
 */
export type ClientOutcome<TResponse> = TResponse extends import("../core/response").TypedResponse<
  infer S extends number,
  infer B
>
  ? { readonly status: S; readonly body: B }
  : never;

/**
 * Full union of client outcomes for a route entry's responses (M3-003).
 * Supports conditional handler returns and async handlers via `Awaited`.
 */
export type ClientOutcomes<TEntry> = TEntry extends { readonly responses: infer R }
  ? ClientOutcome<Awaited<R>>
  : never;

/**
 * Per-method/path client outcome union (M3-004).
 *
 * Merges ordered guard short-circuit responses with handler responses through
 * the single indexed `RouteEntryForMethod` lookup, so guard statuses (e.g.
 * 401/403) and handler statuses appear in one discriminated union without
 * re-expanding the whole contract per client method.
 *
 * Framework-generated failures (RF-3): routes that declare schemas can fail
 * before any user code runs — those outcomes join the union so a frontend can
 * branch on them without casts (see `FrameworkFailureOutcomes`).
 */
/**
 * #523: a HEAD exchange carries headers only — the decoder always yields
 * `undefined` (parse-response), whatever body the handler declared. Every
 * HEAD outcome (handler, guard, framework failure) therefore types its
 * payload as `undefined`; status discrimination is unchanged.
 */
type HeadOutcome<O> = O extends { readonly status: infer S }
  ? { readonly status: S; readonly body: undefined }
  : never;

export type ClientOutcomesFor<
  TContract,
  TPath extends string,
  TMethod extends HttpMethod,
> = RouteEntryForMethod<TContract, TPath, TMethod> extends infer TEntry
  ? TMethod extends "HEAD"
    ? HeadOutcome<ClientOutcomes<TEntry> | FrameworkFailureOutcomes<TEntry>>
    : ClientOutcomes<TEntry> | FrameworkFailureOutcomes<TEntry>
  : never;

/**
 * Wire shape of the Problem Details documents the framework itself emits for
 * request validation/decoding failures (M2-009, `src/internal/validation-problem.ts`).
 * `code` and `status` are literal per failure kind; `issues` carries
 * adapter-specific fields beyond the normalized core.
 */
export type FrameworkProblemBody<Code extends string = string, Status extends number = number> = {
  readonly type: string;
  readonly title: string;
  readonly status: Status;
  readonly code: Code;
  readonly detail?: string | undefined;
  readonly source?: "params" | "query" | "headers" | "body" | undefined;
  readonly issues?: ReadonlyArray<NormalizedValidationIssue> | undefined;
};

/** A schema slot is "declared" in the contract when it is not `undefined`. */
type SlotDeclared<T> = [T] extends [undefined] ? false : true;

type ValidationFailedOutcome = {
  readonly status: 422;
  readonly body: FrameworkProblemBody<"VALIDATION_FAILED", 422>;
};

/**
 * JSON-body route failures, in execution order: media type (415), budget
 * (413), parse (400), then validate (422). SEC-001: a framework-parsed
 * JSON body always has an
 * effective byte budget (route `budget` ?? app `bodyBudget` ?? 1 MiB
 * default, clamped by the serve ceiling), so 413 is a declared-capability
 * outcome like the multipart one. The payload is ABSENTABLE for the same
 * reason: Bun's transport ceiling can bare-413 the request before the
 * framework sees it (`docs/body-limits.md`). Narrow before reading Problem
 * fields; the decoder never manufactures a body.
 */
type JsonBodyFailureOutcomes =
  | ValidationFailedOutcome
  | { readonly status: 415; readonly body: FrameworkProblemBody<"UNSUPPORTED_MEDIA_TYPE", 415> }
  | { readonly status: 400; readonly body: FrameworkProblemBody<"MALFORMED_JSON", 400> }
  | { readonly status: 413; readonly body: FrameworkProblemBody<"BODY_BUDGET_EXCEEDED", 413> | undefined };

/**
 * Multipart (`form()`) route failures: media type (415), platform parse
 * (400 MALFORMED_MULTIPART), and 413. The 413 payload is ABSENTABLE: the
 * Lugas-level 413s always carry a Problem Details body (FORM_LIMIT via the
 * unconditional form() defaults; BODY_BUDGET via the always-effective
 * parser budget, 1 MiB by default since SEC-001),
 * but the transport ceiling can reject the same request with a BARE 413 and
 * no body before the framework sees it (`docs/body-limits.md`) — declaring
 * `form()` does not exclude that path. Consumers MUST narrow before reading
 * Problem fields off a 413 (CA-7); the decoder never manufactures a body.
 */
type MultipartFailureOutcomes =
  | { readonly status: 415; readonly body: FrameworkProblemBody<"UNSUPPORTED_MEDIA_TYPE", 415> }
  | { readonly status: 400; readonly body: FrameworkProblemBody<"MALFORMED_MULTIPART", 400> }
  | { readonly status: 413; readonly body: FrameworkProblemBody<"FORM_LIMIT_EXCEEDED" | "BODY_BUDGET_EXCEEDED", 413> | undefined };

/**
 * Framework failures derivable from a route entry's DECLARED capabilities
 * (RF-3, dogfood findings): schema slots make the framework's own rejection
 * outcomes possible regardless of handler code.
 *
 * - any declared schema slot (params/query/headers/body) → 422 VALIDATION_FAILED
 * - a declared standard-schema body additionally → 415 UNSUPPORTED_MEDIA_TYPE,
 *   400 MALFORMED_JSON, and 413 BODY_BUDGET_EXCEEDED (the framework parses
 *   the body before validating, always under an effective byte budget —
 *   1 MiB by default since SEC-001; the budget VALUE is runtime
 *   configuration, its existence is not)
 * - a `form()` body → the multipart failure set above (no 422: a form body
 *   has no schema to validate against; params/query/headers schemas on the
 *   same route still contribute 422 through their own branches)
 *
 * Both 413 branches type their payload as absentable: the transport ceiling
 * emits a BARE 413 with no Problem document (`docs/body-limits.md`), which
 * the decoder surfaces as `body: undefined` rather than manufacturing one.
 */
type FrameworkFailureOutcomes<TEntry> = TEntry extends { readonly input: infer I }
  ? (I extends { readonly body?: infer B }
      ? B extends FormBodyInput
        ? MultipartFailureOutcomes
        : SlotDeclared<B> extends true
        ? JsonBodyFailureOutcomes
        : never
      : never)
      | (I extends { readonly params?: infer P } ? (SlotDeclared<P> extends true ? ValidationFailedOutcome : never) : never)
      | (I extends { readonly query?: infer Q } ? (SlotDeclared<Q> extends true ? ValidationFailedOutcome : never) : never)
      | (I extends { readonly headers?: infer H } ? (SlotDeclared<H> extends true ? ValidationFailedOutcome : never) : never)
  : never;

/**
 * Explicit lower-case client method bound to one HTTP verb (M3-007).
 * The path parameter is restricted to the literal paths whose contract entry
 * supports that verb (including `ALL` entries); unsupported combinations are
 * compile errors.
 *
 * Since M3-008 the method accepts an optional input object whose `params`
 * field is required exactly when the chosen path declares `:name` segments;
 * values are interpolated and encoded before dispatch.
 */
export type MethodParamsInput<TPath extends string> =
  keyof PathParams<TPath> extends never
    ? { readonly params?: undefined }
    : { readonly params: PathParams<TPath> };

/**
 * Query input slot for a method call (M3-009): required exactly when the
 * route entry declares a `query` schema with a required field (S33: an
 * all-optional query schema makes the key itself optional); values mirror the schema's wire
 * input type (M6R7) and are serialized as repeated scalar keys.
 */
/**
 * True only when EVERY branch of a (possibly union) slot input accepts
 * `{}` — one all-optional branch must not make omission typecheck when
 * another branch requires fields (S33, Luna P2).
 */
type SlotAcceptsEmpty<T> = [T] extends [never]
  ? false
  : false extends (T extends unknown ? ({} extends T ? true : false) : never)
    ? false
    : true;

export type MethodQueryInput<TContract, TPath extends string, TMethod extends HttpMethod> =
  ClientInput<RouteEntryForMethod<TContract, TPath, TMethod>>["query"] extends infer Q
    ? [Q] extends [undefined]
      ? { readonly query?: undefined }
      : SlotAcceptsEmpty<Exclude<Q, undefined>> extends true
        ? { readonly query?: Exclude<Q, undefined> } // all-optional schema: key itself optional (S33)
        : { readonly query: Exclude<Q, undefined> }
    : never;

/**
 * Headers slot for a method call (M3-010): required exactly when the route
 * entry declares a `headers` schema with a required field (S33); values mirror the schema's wire input
 * type (M6R7).
 */
export type MethodHeadersInput<TContract, TPath extends string, TMethod extends HttpMethod> =
  ClientInput<RouteEntryForMethod<TContract, TPath, TMethod>>["headers"] extends infer H
    ? [H] extends [undefined]
      ? { readonly headers?: undefined }
      : SlotAcceptsEmpty<Exclude<H, undefined>> extends true
        ? { readonly headers?: Exclude<H, undefined> } // all-optional schema: key itself optional (S33)
        : { readonly headers: Exclude<H, undefined> }
    : never;

/**
 * Body slot for a method call (M3-010): required exactly when the route entry
 * declares a `body` schema; values mirror the schema's wire input type
 * (M6R7) and are serialized as JSON.
 */
export type MethodBodyInput<TContract, TPath extends string, TMethod extends HttpMethod> =
  ClientInput<RouteEntryForMethod<TContract, TPath, TMethod>>["body"] extends infer B
    ? [B] extends [undefined]
      ? { readonly body?: undefined }
      : { readonly body: Exclude<B, undefined> }
    : never;

/** Platform options that stay owned by the caller (M3-010). */
export type MethodPlatformInit = {
  readonly init?: Omit<RequestInit, "method" | "body" | "headers">;
};

export type MethodCallInput<TContract, TPath extends string, TMethod extends HttpMethod> =
  MethodParamsInput<TPath> &
    MethodQueryInput<TContract, TPath, TMethod> &
    MethodHeadersInput<TContract, TPath, TMethod> &
    MethodBodyInput<TContract, TPath, TMethod> &
    MethodPlatformInit;

/** True when the path declares at least one `:param` segment. */
type HasParams<TPath extends string> = keyof PathParams<TPath> extends never ? false : true;

/** A slot forces the input object only when `{}` is not a valid slot input. */
type SlotRequired<T> = {} extends T ? false : true;
type QueryRequired<C, P extends string, M extends HttpMethod> = SlotRequired<MethodQueryInput<C, P, M>>;
type HeadersRequired<C, P extends string, M extends HttpMethod> = SlotRequired<MethodHeadersInput<C, P, M>>;
type BodyRequired<C, P extends string, M extends HttpMethod> = SlotRequired<MethodBodyInput<C, P, M>>;

/**
 * Whether a route requires a structured input object: any declared
 * params/query/headers/body slot makes the whole input argument required.
 */
export type RequiresInput<TContract, TPath extends string, TMethod extends HttpMethod> =
  HasParams<TPath> extends true
    ? true
    : [QueryRequired<TContract, TPath, TMethod>, HeadersRequired<TContract, TPath, TMethod>, BodyRequired<TContract, TPath, TMethod>] extends [false, false, false]
    ? false
    : true;

/**
 * Distributed per-path call tuple (#523): a union-typed path keeps its
 * correlation with the input each branch requires — `"/files/*" | "/plain"`
 * cannot be called without the wildcard params the wildcard branch needs.
 */
type ClientCallArgs<TContract, TMethod extends HttpMethod, TPath extends string> =
  TPath extends unknown
    ? RequiresInput<TContract, TPath, TMethod> extends true
      ? [path: TPath, input: MethodCallInput<TContract, TPath, TMethod>]
      : [path: TPath, input?: MethodCallInput<TContract, TPath, TMethod>]
    : never;

export type ClientMethod<TContract, TMethod extends HttpMethod> = <
  TPath extends PathsForMethod<TContract, TMethod>,
>(
  ...args: ClientCallArgs<TContract, TMethod, TPath>
) => Promise<ClientCallResult<TContract, TPath, TMethod>>;

/**
 * Runtime-truth branch for one compile-time outcome (M3-011): 2xx literal
 * statuses become successes, other literals become failures, and widened
 * `number` statuses stay open as either branch with `unknown` payloads.
 */
export type StatusBranch<S> = [S] extends [never]
  ? never
  : number extends S
  ? boolean
  : `${S & number}` extends `2${string}`
  ? true
  : false;

type ResultForStatus<S, B> = [StatusBranch<S>] extends [true]
  ? ClientSuccess<S extends number ? S : number, B>
  : [StatusBranch<S>] extends [false]
  ? ClientFailure<S extends number ? S : number, B>
  : ClientResult<number, unknown>;

export type ClientResultForOutcome<O> = O extends {
  readonly status: infer S;
  readonly body: infer B;
}
  ? ResultForStatus<S, B>
  : never;

/**
 * #523: HEAD payload stays `undefined` through final result construction,
 * including the widened-status raw-Response branch (`unknown` otherwise).
 */
type HeadResult<R> = R extends { readonly ok: true; readonly status: infer S }
  ? { readonly ok: true; readonly status: S; readonly data: undefined; readonly response: Response }
  : R extends { readonly ok: false; readonly status: infer S }
  ? { readonly ok: false; readonly status: S; readonly error: undefined; readonly response: Response }
  : never;

export type ClientCallResult<TContract, TPath extends string, TMethod extends HttpMethod> =
  TMethod extends "HEAD"
    ? HeadResult<ClientResultForOutcome<ClientOutcomesFor<TContract, TPath, TMethod>>>
    : ClientResultForOutcome<ClientOutcomesFor<TContract, TPath, TMethod>>;

/**
 * Generic `request` escape hatch (M3-007). Accepts any path with a supported
 * uppercase verb; it never weakens the canonical methods, which keep
 * method-specific path restrictions and inference.
 */
export type ClientRequestEscapeHatch = (
  method: HttpMethod,
  path: string,
) => Promise<Response>;
