/**
 * JSON serialization-honest response typing (M6R7–M6R9).
 *
 * `json()` serializes with `JSON.stringify`, so the response brand carries
 * `Jsonify<B>` — the shape that actually reaches the wire — not the raw
 * in-memory body type. Runtime serialization is untouched; these are
 * compile-time facts only.
 */
import type { Jsonify, TypedResponse } from "../../src/core/response";
import { json } from "../../src/core/response";
import type { AppContract } from "../../src/core/contract";
import { defineApp } from "../../src/core/app";
import { route } from "../../src/core/route";
import { createClient } from "../../src/client/create-client";
import type { ClientOutcomes } from "../../src/client/types";

type Expect<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

class Reported {
  constructor(readonly id: string) {}
  toJSON() {
    return { id: this.id, ts: "2026-01-01T00:00:00.000Z" };
  }
}

interface Dropping {
  toJSON(): undefined;
}

// 1. JSON-safe bodies round-trip unchanged — except that a general `number`
//    widens to `number | null` (NaN/±Infinity serialize as null, M6R9).
type _t1 = Expect<
  Equal<Jsonify<{ a: string; b: number; c: boolean; d: null }>, { a: string; b: number | null; c: boolean; d: null }>
>;
type _t2 = Expect<Equal<Jsonify<string[]>, string[]>>;
type _t3 = Expect<Equal<Jsonify<[string, number]>, [string, number | null]>>;
type _t4 = Expect<Equal<Jsonify<readonly number[]>, readonly (number | null)[]>>;

// 2. Finite numeric literals stay exact (M6R9).
type _t2b = Expect<Equal<Jsonify<{ lit: 42 }>, { lit: 42 }>>;
type _t2c = Expect<Equal<Jsonify<{ mixed: 1 | 2 }>, { mixed: 1 | 2 }>>;

// 3. `toJSON` is unwrapped: Date and friends arrive as their serialized shape.
type _t5 = Expect<Equal<Jsonify<Date>, string>>;
type _t6 = Expect<Equal<Jsonify<{ at: Date }>, { at: string }>>;
type _t7 = Expect<Equal<Jsonify<Reported>, { id: string; ts: string }>>;

// 4. Members that always serialize to undefined (undefined/function/symbol/
//    void) are dropped by JSON.stringify and vanish from the brand. Members
//    that only MAY drop become optional properties (M6R9): the decoded value
//    can be `{}`, so a required key would lie structurally.
type _t8 = Expect<Equal<Jsonify<{ keep: string; drop: undefined }>, { keep: string }>>;
type _t9 = Expect<Equal<Jsonify<{ keep: string; drop: () => void }>, { keep: string }>>;
type _t10 = Expect<Equal<Jsonify<{ keep: string; drop: symbol }>, { keep: string }>>;
type _t11 = Expect<Equal<Jsonify<{ v: number | undefined }>, { v?: number | null }>>;

// 5. Map/Set serialize to an empty object; a bigint body makes stringify
//    throw, so no usable value is promised (`never` — documented throw-signal).
type _t12 = Expect<Equal<Jsonify<Set<string>>, Record<string, never>>>;
type _t13 = Expect<Equal<Jsonify<Map<string, number>>, Record<string, never>>>;
type _t14 = Expect<Equal<Jsonify<{ id: bigint }>, { id: never }>>;

// 6. Array elements that serialize to undefined arrive as null — including
//    function/symbol elements (M6R8) and toJSON chains ending in undefined
//    (M6R9).
type _t15 = Expect<Equal<Jsonify<Array<string | undefined>>, Array<string | null>>>;
type _t20 = Expect<Equal<Jsonify<[() => void]>, [null]>>;
type _t21 = Expect<Equal<Jsonify<[symbol]>, [null]>>;
type _t22 = Expect<Equal<Jsonify<[string, () => void]>, [string, null]>>;
type _t23 = Expect<Equal<Jsonify<readonly (string | (() => void))[]>, readonly (string | null)[]>>;
type _t28 = Expect<Equal<Jsonify<[Dropping]>, [null]>>;

// 7. toJSON results that serialize to undefined propagate the drop through
//    member and element positions (M6R9).
type _t29 = Expect<Equal<Jsonify<{ value: Dropping }>, {}>>;
type _t30 = Expect<Equal<Jsonify<{ value: Dropping | string }>, { value?: string }>>;

// 8. Union members that may serialize to undefined become optional properties
//    (M6R9) — the decoded value can be `{}`, which is not assignable to a
//    required-property type.
type _t24 = Expect<Equal<Jsonify<{ value: string | (() => void) }>, { value?: string }>>;
type _t25 = Expect<Equal<Jsonify<{ value: string | symbol }>, { value?: string }>>;
type _t26 = Expect<Equal<Jsonify<{ value: { id: string } | undefined | (() => void) }>, { value?: { id: string } }>>;

// 9. void-only members are always dropped by serialization.
type _t27 = Expect<Equal<Jsonify<{ value: void }>, {}>>;

// 10. Non-JSON slots pass through honestly instead of lying.
type _t16 = Expect<Equal<Jsonify<unknown>, unknown>>;
// `any` may be undefined, so the key is possibly absent (M6R12 sentinel model).
type _t17 = Expect<Equal<Jsonify<{ any: any }>, { any?: any }>>;

// 11. The helper's brand reflects the wire shape end-to-end.
const res = json(200, { at: new Date() });
type _t18 = Expect<Equal<typeof res, TypedResponse<200, { at: string }>>>;

const reportApp = defineApp({
  routes: {
    "/report": {
      GET: route({
        handler: () => json(200, { at: new Date(), name: "r", note: undefined as string | undefined }),
      }),
    },
  },
});
type ReportOutcomes = ClientOutcomes<AppContract<typeof reportApp>["/report"]["GET"]>;
type ReportBody = Extract<ReportOutcomes, { status: 200 }>["body"];
type _t19 = Expect<Equal<ReportBody, { at: string; name: string; note?: string }>>;

interface Note {
  title: string;
  externalId?: string;
}

type _optionalNote = Expect<Equal<Jsonify<Note>, { title: string; externalId?: string }>>;
type _optionalNumber = Expect<Equal<Jsonify<{ score?: number }>, { score?: number | null }>>;
type _optionalObject = Expect<Equal<Jsonify<{ meta?: { at: Date } }>, { meta?: { at: string } }>>;
type _optionalUndefinedOnly = Expect<Equal<Jsonify<{ title: string; absent?: undefined }>, { title: string }>>;
type _explicitOptionalUndefined = Expect<Equal<Jsonify<{ id?: string | undefined }>, { id?: string }>>;
type _nestedOptional = Expect<Equal<Jsonify<{ note: Note }>, { note: { title: string; externalId?: string } }>>;
type _readonlyRequired = Expect<Equal<Jsonify<{ readonly title: string }>, { title: string }>>;
type _readonlyOptional = Expect<Equal<Jsonify<{ readonly id?: string }>, { id?: string }>>;

const note: Note = { title: "Note", externalId: "id-1" };
const noteApp = defineApp({
  routes: {
    "/note": { GET: route({ handler: () => json(200, note) }) },
  },
});
const noteClient = createClient<AppContract<typeof noteApp>>({ baseUrl: "https://example.com" });

async function checkNoteResponse() {
  const result = await noteClient.get("/note");
  if (result.ok) {
    const externalId = result.data.externalId;
    type _clientNote = Expect<Equal<typeof result.data, { title: string; externalId?: string }>>;
    type _clientExternalId = Expect<Equal<typeof externalId, string | undefined>>;
  }
}

interface MetadataNote {
  title: string;
  metadata?: unknown;
}

type _optionalUnknown = Expect<Equal<Jsonify<MetadataNote>, { title: string; metadata?: unknown }>>;

const metadataNote: MetadataNote = { title: "Note" };
const metadataApp = defineApp({
  routes: {
    "/metadata": { GET: route({ handler: () => json(200, metadataNote) }) },
  },
});
const metadataClient = createClient<AppContract<typeof metadataApp>>({ baseUrl: "https://example.com" });

async function checkMetadataResponse() {
  const result = await metadataClient.get("/metadata");
  if (result.ok) {
    type _clientMetadataNote = Expect<Equal<typeof result.data, { title: string; metadata?: unknown }>>;
    type _clientMetadata = Expect<Equal<typeof result.data.metadata, unknown>>;
    if (!("metadata" in result.data)) {
      const title: string = result.data.title;
    }
  }
}

// Inherited Object names must use their declared modifiers, even for unknown.
type InheritedNames = { title: string; constructor?: unknown; toString?: unknown; valueOf?: unknown; hasOwnProperty?: unknown; __proto__?: unknown; prototype?: unknown; length?: unknown; name?: unknown };
type _inheritedOptional = Expect<Equal<Jsonify<InheritedNames>, InheritedNames>>;
type RequiredNames = { constructor: unknown; toString: unknown; valueOf: unknown; hasOwnProperty: unknown; __proto__: unknown; prototype: unknown; length: unknown; name: unknown };
type _inheritedRequired = Expect<Equal<Jsonify<RequiredNames>, RequiredNames>>;
type RequiredKey<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? never : K }[keyof T];
type _requiredKeyControl = Expect<Equal<RequiredKey<Jsonify<InheritedNames>>, "title">>;
type _requiredUnknownIndex = Expect<Equal<Jsonify<Record<string, unknown>>, Record<string, unknown>>>;
type _requiredUnknownNumberIndex = Expect<Equal<Jsonify<Record<number, unknown>>, Record<number, unknown>>>;
type _requiredUnknownPatternIndex = Expect<Equal<Jsonify<Record<`data-${string}`, unknown>>, Record<`data-${string}`, unknown>>>;
type _requiredUnknownPropertyKeyIndex = Expect<Equal<Jsonify<Record<PropertyKey, unknown>>, Record<string | number, unknown>>>;
type _requiredUndefined = Expect<Equal<Jsonify<{ value: string | undefined }>, { value?: string }>>;
type _optionalFunction = Expect<Equal<Jsonify<{ value?: () => void }>, {}>>;

const inheritedNote = { title: "Note" } as InheritedNames;
const inheritedApp = defineApp({ routes: { "/inherited": { GET: route({ handler: () => json(200, inheritedNote) }) } } });
const inheritedClient = createClient<AppContract<typeof inheritedApp>>({ baseUrl: "https://example.com" });
async function checkInheritedResponse() {
  const result = await inheritedClient.get("/inherited");
  if (result.ok) {
    type _clientInherited = Expect<Equal<typeof result.data, InheritedNames>>;
    type _clientRequired = Expect<Equal<RequiredKey<typeof result.data>, "title">>;
  }
}

const parent = Symbol("parent");
interface RecursiveSymbolNote { title: string; externalId?: string; [parent]?: RecursiveSymbolNote }
const recursiveSymbolNote: RecursiveSymbolNote = { title: "Note" };
recursiveSymbolNote[parent] = recursiveSymbolNote;
const recursiveSymbolApp = defineApp({ routes: { "/recursive-symbol": { GET: route({ handler: () => json(200, recursiveSymbolNote) }) } } });
const recursiveSymbolClient = createClient<AppContract<typeof recursiveSymbolApp>>({ baseUrl: "https://example.com" });
async function checkRecursiveSymbolResponse() {
  const result = await recursiveSymbolClient.get("/recursive-symbol");
  if (result.ok) {
    type _clientRecursive = Expect<Equal<typeof result.data, { title: string; externalId?: string }>>;
    type _clientNoSymbol = Expect<Equal<Extract<keyof typeof result.data, symbol>, never>>;
  }
}
type _recursiveSymbol = Expect<Equal<Jsonify<RecursiveSymbolNote>, { title: string; externalId?: string }>>;

const optionalHidden = Symbol("optional");
const requiredHidden = Symbol("required");
interface SymbolNote {
  title: string;
  externalId?: string;
  [optionalHidden]?: string;
  [requiredHidden]: string;
}

const symbolNote: SymbolNote = {
  title: "Note",
  externalId: "id-1",
  [optionalHidden]: "optional",
  [requiredHidden]: "required",
};
type SymbolPayload = Jsonify<typeof symbolNote>;
type _symbolPayload = Expect<Equal<SymbolPayload, { title: string; externalId?: string }>>;
type _optionalSymbolAbsent = Expect<Equal<typeof optionalHidden extends keyof SymbolPayload ? true : false, false>>;
type _requiredSymbolAbsent = Expect<Equal<typeof requiredHidden extends keyof SymbolPayload ? true : false, false>>;
type _symbolIndexAbsent = Expect<Equal<Extract<keyof Jsonify<{ [key: symbol]: string; title: string }>, symbol>, never>>;
type _throwingSymbolValue = Expect<Equal<Jsonify<{ [requiredHidden]: bigint; title: string }>, { title: string }>>;
type _mixedIndexKeys = Expect<Equal<keyof Jsonify<Record<PropertyKey, string>>, string | number>>;
type _patternAndSymbolIndexes = Expect<
  Equal<Jsonify<{ [key: `data-${string}`]: number; [key: symbol]: string }>, Record<`data-${string}`, number | null>>
>;

const symbolApp = defineApp({
  routes: {
    "/symbols": { GET: route({ handler: () => json(200, symbolNote) }) },
  },
});
const symbolClient = createClient<AppContract<typeof symbolApp>>({ baseUrl: "https://example.com" });

async function checkSymbolResponse() {
  const result = await symbolClient.get("/symbols");
  if (result.ok) {
    type _clientSymbolPayload = Expect<Equal<typeof result.data, { title: string; externalId?: string }>>;
    type _clientSymbolKeys = Expect<Equal<Extract<keyof typeof result.data, symbol>, never>>;
  }
}

type _optionalAny = Expect<Equal<Jsonify<{ value?: any }>, { value?: any }>>;
type _optionalBigint = Expect<Equal<Jsonify<{ value?: bigint }>, {}>>;
type _optionalHook = Expect<Equal<Jsonify<{ value?: { toJSON(): string | undefined } }>, { value?: string }>>;
type _optionalUnknownHook = Expect<Equal<Jsonify<{ value?: { toJSON(): unknown } }>, { value?: unknown }>>;
type _optionalThrowingHook = Expect<Equal<Jsonify<{ value?: { toJSON(): bigint } }>, {}>>;
type _numericKeys = Expect<Equal<Jsonify<{ 12: string; 13?: number }>, { 12: string; 13?: number | null }>>;
type _stringIndex = Expect<Equal<Jsonify<Record<string, string>>, Record<string, string>>>;
type _numericIndex = Expect<Equal<Jsonify<Record<number, string>>, Record<number, string>>>;
type _optionalStringIndex = Expect<Equal<Jsonify<Record<string, string | undefined>>, Record<string, string | undefined>>>;
type _optionalNumericIndex = Expect<Equal<Jsonify<Record<number, string | undefined>>, Record<number, string | undefined>>>;
type _patternIndex = Expect<Equal<Jsonify<Record<`data-${string}`, string>>, Record<`data-${string}`, string>>>;
type _optionalPatternIndex = Expect<
  Equal<Jsonify<Record<`data-${string}`, string | undefined>>, Record<`data-${string}`, string | undefined>>
>;
type _patternWithOptionalUnknown = Expect<
  Equal<
    Jsonify<{ [key: `data-${string}`]: string; title: string; metadata?: unknown }>,
    { [key: `data-${string}`]: string; title: string; metadata?: unknown }
  >
>;

interface PrototypeNote {
  title: string;
  constructor?: unknown;
  toString?: unknown;
  propertyIsEnumerable?: unknown;
}

type _optionalConstructorUnknown = Expect<
  Equal<Jsonify<{ title: string; constructor?: unknown }>, { title: string; constructor?: unknown }>
>;
type _optionalToStringUnknown = Expect<
  Equal<Jsonify<{ title: string; toString?: unknown }>, { title: string; toString?: unknown }>
>;
type _optionalPropertyIsEnumerableUnknown = Expect<
  Equal<Jsonify<{ title: string; propertyIsEnumerable?: unknown }>, { title: string; propertyIsEnumerable?: unknown }>
>;
type _optionalOtherPrototypeKeys = Expect<
  Equal<
    Jsonify<{ hasOwnProperty?: unknown; isPrototypeOf?: unknown; valueOf?: unknown; toLocaleString?: unknown }>,
    { hasOwnProperty?: unknown; isPrototypeOf?: unknown; valueOf?: unknown; toLocaleString?: unknown }
  >
>;
type _optionalPrototypeUnknown = Expect<Equal<Jsonify<PrototypeNote>, PrototypeNote>>;
type _requiredPrototypeUnknown = Expect<
  Equal<
    Jsonify<{ title: string; constructor: unknown; toString: unknown; propertyIsEnumerable: unknown }>,
    { title: string; constructor: unknown; toString: unknown; propertyIsEnumerable: unknown }
  >
>;
type _optionalProtoUnknown = Expect<Equal<Jsonify<{ __proto__?: unknown }>, { __proto__?: unknown }>>;
type _requiredProtoUnknown = Expect<Equal<Jsonify<{ __proto__: unknown }>, { __proto__: unknown }>>;
type _readonlyOptionalConstructor = Expect<Equal<Jsonify<{ readonly constructor?: unknown }>, { constructor?: unknown }>>;
type _optionalConstructorAny = Expect<Equal<Jsonify<{ constructor?: any }>, { constructor?: any }>>;
type _optionalConstructorBigint = Expect<Equal<Jsonify<{ constructor?: bigint }>, {}>>;
type _requiredConstructorBigint = Expect<Equal<Jsonify<{ constructor: bigint }>, { constructor: never }>>;
type _optionalConstructorHook = Expect<Equal<Jsonify<{ constructor?: { toJSON(): unknown } }>, { constructor?: unknown }>>;
type _optionalConstructorUndefined = Expect<Equal<Jsonify<{ constructor?: undefined }>, {}>>;
type _requiredConstructorMayDrop = Expect<Equal<Jsonify<{ constructor: string | undefined }>, { constructor?: string }>>;
type _prototypeAndPatternIndex = Expect<
  Equal<
    Jsonify<{ [key: `data-${string}`]: string; constructor?: unknown }>,
    { [key: `data-${string}`]: string; constructor?: unknown }
  >
>;
type _prototypeAndNumericIndex = Expect<
  Equal<Jsonify<{ [key: number]: string; constructor?: unknown }>, { [key: number]: string; constructor?: unknown }>
>;
type _unknownStringIndex = Expect<Equal<Jsonify<Record<string, unknown>>, Record<string, unknown>>>;
type _unknownNumericIndex = Expect<Equal<Jsonify<Record<number, unknown>>, Record<number, unknown>>>;
type _unknownPatternIndex = Expect<Equal<Jsonify<Record<`data-${string}`, unknown>>, Record<`data-${string}`, unknown>>>;
type _anyStringIndex = Expect<Equal<Jsonify<Record<string, any>>, Record<string, any>>>;
type _anyNumericIndex = Expect<Equal<Jsonify<Record<number, any>>, Record<number, any>>>;
type _anyPatternIndex = Expect<Equal<Jsonify<Record<`data-${string}`, any>>, Record<`data-${string}`, any>>>;

const prototypeNote: PrototypeNote = { title: "Note" };
const prototypeApp = defineApp({
  routes: {
    "/prototype": { GET: route({ handler: () => json(200, prototypeNote) }) },
  },
});
const prototypeClient = createClient<AppContract<typeof prototypeApp>>({ baseUrl: "https://example.com" });

async function checkPrototypeResponse() {
  const result = await prototypeClient.get("/prototype");
  if (result.ok) {
    type _clientPrototypeNote = Expect<Equal<typeof result.data, PrototypeNote>>;
    type _clientCannotRequireConstructor = Expect<Equal<typeof result.data extends { constructor: unknown } ? true : false, false>>;
    type _clientCannotRequireToString = Expect<Equal<typeof result.data extends { toString: unknown } ? true : false, false>>;
    type _clientCannotRequirePropertyIsEnumerable = Expect<
      Equal<typeof result.data extends { propertyIsEnumerable: unknown } ? true : false, false>
    >;
  }
}
