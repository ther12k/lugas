---
type: Architecture Decision Record
title: 'ADR-0042 — Observability Level 2 (Proposed, design-only, #461)'
status: proposed
tags:
- adr
- architecture
- observability
- '0042'
---

# ADR-0042 (PROPOSED, design-only) — Observability Level 2: successor instrumentation boundaries (#461)

Status: **Proposed — not accepted.** Issue #461 is BLOCKED for implementation
until stable 0.1.0 closure, prerequisite #460, and explicit owner dispatch;
its own text allows design/evidence preparation only. This draft is that
preparation. Nothing here authorizes code, a public API, a dependency, or a
package boundary change. Owner acceptance is a separate decision.

Baseline: main `d983c3594f69273bba56f0f60681cb144148b134` (merge of #531).

## 1. Inventory — what exists today (Level 1)

Verified by reading the baseline tree (plain text inspection):

- **Structured logging (ADR-0024)** — `defineApp({ logging })`, opt-in,
  scalar-only closed entry schema, pluggable sink, access log
  (method/path/route/status/durationMs/requestId), request-id generation +
  `x-request-id` response header. CORS preflight is intentionally not
  access-logged. Docs: `docs/logging.md`.
- **Telemetry hooks (ADR-0032)** — `defineApp({ telemetry })`, two explicit
  callbacks `onRequestStart` / `onRequestEnd`, scalar-only events
  (method/path/route/requestId; end adds status/durationMs/errorClass).
  End boundary = response produced **and** `track(task, request)` work
  settled (the drain boundary, ADR-0020). Correlation is a contained
  `WeakMap<Request, state>`; no globals, no AsyncLocalStorage.
  Config is fail-closed (`LUGAS_TELEMETRY_001`). A throwing callback is
  caught (`safeEmit`) so observability cannot break the response.
  Implementation: `src/internal/telemetry.ts`. Docs: `docs/telemetry.md`
  with an application-owned OpenTelemetry recipe.
- **Diagnostics catalog** — stable `LUGAS_*` codes (`docs/diagnostics.md`),
  including `LUGAS_TELEMETRY_001`.
- **Health/readiness + lifecycle** — drain boundary and disposal outcome
  (#517/#526/#528 slices); not an instrumentation surface.

Level 1 contract summary: **the framework emits scalar facts; the
application owns shipping** (exporter, sampler, propagation, histograms).
Zero runtime dependencies. Redaction by construction for headers, bodies,
cookies, params, and query.

## 2. Gaps in Level 1 (evidence, not speculation)

Each gap is reachable from the baseline code/docs as read:

1. **Raw `path` is high-cardinality and can carry secrets.**
   Both telemetry events and the access log carry the concrete pathname
   (`new URL(request.url).pathname`). A path segment can be a token, an
   email, or an unbounded id space. The redaction claim covers
   headers/bodies/cookies/params/query — but a secret *in the path* still
   reaches every sink/exporter, and using `path` as a metric/span label
   explodes cardinality. `route` (the pattern) is the low-cardinality
   identity; `path` is not.
2. **No correlation token in the event.** The OTel recipe in
   `docs/telemetry.md` keys spans by `holderFor(e)`, which is never
   defined — the reader must invent it. `requestId` exists only when
   `logging.requestIds` is on, so with telemetry alone there is no stable
   per-request key joining start→end in application code. The recipe as
   written does not run.
3. **End boundary excludes response-body lifetime.** `request.end` fires
   when the `Response` object exists and tracked work settles. For SSE /
   streaming / large downloads, `durationMs` therefore excludes body
   production and client consumption, and there is no cancellation signal
   (client disconnect) in the event set. Span closure for streams — an
   explicit #461 acceptance item — is not demonstrable today.
4. **Handler rejection path is unproven.** `wrapTelemetryHandler` attaches
   only a fulfillment handler (`Promise.resolve(handler(...)).then(...)`).
   Whether every rejection is converted to a `Response` by an inner layer
   before this wrap is a pipeline-ordering fact that must be pinned by a
   test before anyone claims "end always fires exactly once" for the
   error path. (Design question, not an asserted bug.)
5. **Callback failure semantics are thinner than documented.**
   `safeEmit` catches synchronous throws, but: (a) the comment says
   "reported to stderr once" while the code reports **every** throw —
   a permanently broken exporter spams stderr per request; (b) the error
   message is interpolated into stderr, so a callback error containing
   sensitive text leaks to logs; (c) an `async` callback's rejection is
   unhandled (the type says `void`, nothing stops an async function);
   (d) a slow synchronous callback blocks the request path — there is no
   documented budget or drop policy.
6. **No trace-context propagation surface.** Deliberate in ADR-0032
   (read `traceparent` in a guard), but the guard has no sanctioned way
   to hand the parsed context to the telemetry callbacks, so parent-span
   linkage requires application side-channels keyed by — again — a
   correlation token that does not exist (gap 2).
7. **Error classification is coarse.** `errorClassFor` maps 429 (rate
   limit), 405, 409, 501 etc. to `"handler"`. For alerting, "we throttled
   the client" and "the handler crashed" are different facts.
8. **No metrics surface.** Deliberate (reduce events yourself), but the
   reduction is only correct if the event set is complete (gaps 3–4) and
   low-cardinality (gap 1). Today neither is guaranteed, so the
   "build your own histogram" story is weaker than documented.
9. **No timestamps.** Events carry `durationMs` but no start timestamp;
   exporters must use callback receipt time, which for the end event is
   after tracked work settles — span start times reconstructed from
   `end - duration` drift under load. (The recipe uses `Date.now()` at
   callback time for both start and end.)

## 3. Decision proposed (Level 2 boundaries)

If the owner later dispatches implementation, Level 2 should be bound by:

1. **Level 1 stays.** ADR-0024 logging and ADR-0032 hooks remain the
   public floor; Level 2 extends, never replaces, and never turns the
   internal pipeline into a public hook interface (ODR-0019 separation).
2. **Low-cardinality by construction.** Span/metric identity is
   `method + route pattern + status class + errorClass`. Raw `path`
   remains available to the *logging* sink (operator's own choice) but
   Level 2 span/metric attributes must not include it by default; any
   opt-in raw-path attribute is explicitly named as high-cardinality.
   Secrets, bodies, headers, cookies, params, query: excluded by
   construction, same as Level 1 — no allowlist configuration that can
   re-enable them per-field.
3. **A real correlation token.** Start and end events for one request
   share an opaque, framework-minted correlation id present regardless of
   `logging.requestIds` (which continues to control only the
   `x-request-id` header/log identity). The OTel recipe must be runnable
   as written and covered by a test against `@opentelemetry/api`
   (devDependency only, per ADR-0032 packaging).
4. **Span closure semantics, enumerated.** Exactly one terminal event per
   request across: success, guard/framework/handler error, unmatched
   (404), client cancellation/disconnect, SSE/stream completion and
   stream error, WebSocket upgrade (terminal at upgrade or at close —
   owner picks, but it is specified and tested), and shutdown drain.
   The terminal event states *why* it terminated (an enumerated
   `endReason`), so a cancelled stream is distinguishable from a
   completed one. Duration semantics per case are defined (body-lifetime
   included for streams, or explicitly excluded with a separate
   body-duration field — not silently ambiguous).
5. **Propagation is explicit and app-owned.** Level 2 may *carry* an
   opaque trace-context value the application supplies (e.g. parsed from
   `traceparent` in a guard and attached through a named, typed channel),
   but Lugas does not parse, generate, or validate W3C headers itself,
   and adds no AsyncLocalStorage implicit context.
6. **Exporter failure cannot break HTTP.** Callback/exporter throws and
   async rejections are contained; reporting is rate-limited (first
   failure + periodic summary, no per-request stderr, no interpolated
   error text from user callbacks beyond a fixed framework string);
   a slow callback's effect on the request path is documented with a
   measured budget, and the drop/queue policy is explicit — never an
   unbounded in-memory queue.
7. **Sampling is the application's.** Lugas emits facts for every request
   when hooks are configured; head/tail sampling lives in the exporter.
   If a framework-side sampler is ever proposed, it needs its own ADR
   amendment with the dropped-event accounting specified.
8. **Zero runtime dependencies preserved.** No OTel SDK/API dependency in
   the framework, no vendor agent, no mandatory exporter. Any future
   `@opentelemetry/api` use stays in examples/tests (devDependency).
9. **Overhead is measured before claims.** Disabled (no telemetry
   configured) must remain the current zero-wrap path; enabled overhead
   is measured with the equivalent-raw benchmark discipline (#519/#525:
   same protocol, same build identity, host-labelled, non-counting
   sessions labelled as such) and published with the slice, not asserted.
10. **Package boundary unchanged.** No new subpath export is proposed by
    this ADR. If implementation later needs one, that is a separate
    owner decision (protected shared files discipline applies).

## 4. Alternatives considered

- **Adopt `@opentelemetry/api` in core:** rejected, same as ADR-0032 —
  dependency and version churn for facts the framework can emit itself.
- **EventEmitter / hook bus:** rejected, same as ADR-0032 — two named
  callbacks are statically searchable; Level 2 adds fields/reasons, not a
  subscription vocabulary.
- **AsyncLocalStorage implicit context:** rejected — globals contradict
  explicitness; the correlation token is a plain value.
- **Fix only the docs recipe (gap 2) and stop:** viable minimal slice,
  but leaves cardinality (gap 1) and stream closure (gap 3) — the two
  items #461 acceptance explicitly names — unaddressed. Recorded as the
  fallback if the owner wants the smallest possible step.
- **Do nothing until stable:** the current state; this draft exists so
  the post-stable dispatch starts from an inventory instead of folklore.

## 5. Acceptance mapping for a future implementation slice

| #461 criterion | This draft | Future slice must prove |
|---|---|---|
| ADR distinguishes Level 1 / Level 2 | §1 vs §3 | Owner accepts ADR |
| No secrets/bodies/high-cardinality by default | §3.2 | Redaction + cardinality tests incl. secret-in-path |
| Span closure success/error/cancel/stream; exporter cannot break HTTP | §3.4, §3.6 | Enumerated terminal-event tests; throwing/async/slow exporter tests |
| Overhead + package boundaries reviewed; implementation separate | §3.9, §3.10 | Equivalent-raw bench archive; no new export without owner GO |

## 6. Limitations of this draft

- Design/evidence only; no code, tests, or benchmarks were run for it.
  Gap 4 is explicitly unproven either way and must be pinned by a test
  in the implementation slice, not assumed.
- Inventory is from reading baseline `d983c35` text; runtime behavior
  (e.g. exact wrap ordering vs CORS/error policy) was not executed.
- WebSocket terminal semantics (§3.4) and stream duration semantics are
  owner choices flagged, not decided here.

## 7. Revision after Astra R1 (76/100, 3 P2 + 3 P3) — binding amendments

These amendments supersede conflicting wording above.

### 7.1 Instrumented population + terminal precedence (P2 closure)
- Instrumented population must be enumerated before implementation:
  prepared routes, native function handlers, method maps, not-found
  fallback, SPA/assets, CORS preflight, custom fetch fallback, WebSocket
  upgrade. Each is either instrumented or explicitly excluded with
  reason; today CORS preflight/native/custom-fetch do not uniformly
  traverse telemetry wrappers, so no completeness claim until pinned.
- Terminal precedence: first terminal cause wins and is recorded as
  `endReason` (completed | handler-error | guard | framework | not-found
  | client-cancelled | stream-error | shutdown-deadline | upgraded).
  Exactly one terminal event is *generated* per instrumented request.
- Tracked work still pending at shutdown deadline: terminal event fires
  at deadline with `endReason: shutdown-deadline` and a pending-tracked
  count; late settlement after that generates **no** second terminal
  event (at most a separately-named late-settlement fact, if owner
  wants it). Lifecycle already permits shutdown with unfinished tracked
  work, so this case is reachable, not theoretical.
- Stream semantics distinguish three instants: response produced,
  observable stream completion/error/cancel (server-side), and client
  consumption (not observable by the framework — never claimed).
  Duration fields name which instants they span.

### 7.2 Propagation ordering (P2)
- `request.start` fires before the handler pipeline, so a guard cannot
  supply parent context in time for span creation. Therefore Level 2
  propagation design is **explicitly deferred**: either (a) a
  pre-pipeline, app-supplied context extractor hook (new public surface,
  owner decision, scalar/opaque value only), or (b) spans start
  parentless and link later (span links, not parentage). This ADR does
  not choose; implementation dispatch must. Correlation id (§3.3) is
  internal bookkeeping joining start/end, distinct from public
  `requestId` identity, and is never a metric/span label.

### 7.3 Exporter isolation honesty (P2)
- Framework guarantee is terminal-event *generation*, not exporter
  delivery. Arbitrary synchronous application code cannot be isolated:
  a 500ms blocking callback delays HTTP, and the docs must say so.
  Non-blocking expectation is contractual (callbacks must return
  promptly; heavy work is the app's queue).
- If any framework-side buffering is ever added: bounded admission,
  paired start/end handling (dropping an end must not orphan a span —
  drop the pair or synthesize a dropped-end marker), async rejection
  containment, and dropped-event accounting exposed as a counter the
  app can read. No unbounded queue, ever.
- Failure reporting: rate-limited fixed-string summary; no interpolated
  callback error text; periodic summary is a proposal, not an #461
  requirement.

### 7.4 Attribute allowlist (P3)
- Permitted span/metric attributes, exhaustive: normalized method
  (bounded set, unknown → `OTHER`), route pattern (already includes
  method in Level 1 — do not duplicate), unmatched sentinel `"-"`,
  status class, errorClass, endReason. Correlation id and requestId are
  bookkeeping, never labels/attributes. Raw-path opt-in, if ever
  offered, must warn about **secret exposure**, not only cardinality.

### 7.5 Evidence precision (P3)
- Raw path reaches configured callbacks/sinks; whether it reaches an
  exporter is the application's choice — the risk is that the framework
  hands it over by default.
- A route-only histogram correctly measures the existing
  response-plus-tracked-work boundary; gap is stream/cancel/error-path
  completeness, not histogram impossibility.
- `durationMs` includes tracked work; timestamp gap is about absolute
  start-time reconstruction, stated as such.
- Handler-rejection ordering is partly inspectable statically; runtime
  pinning test still required, no claim ordinary rejection escapes.

### 7.6 Minimal fallback + acceptance (P3)
- Docs-only fallback = correct the recipe and explicitly limit
  supported correlation (no general correlation without a shared key;
  unmatched fallback currently gets no request-id factory; existing
  recipe test does not prove concurrent-request correlation). It does
  not "fix gap 2".
- #461 future path: owner-authorized internal prototype → span closure
  proof → disabled **and** enabled overhead measurement → package
  boundary review → separately dispatched implementation. WebSocket
  terminal policy, new public fields (`endReason`, correlation id),
  and failure summaries are proposals in this ADR, not issue mandates.

### 7.8 Terminal cause vs emission eligibility (Astra R2 P2)
- Two separate state transitions: **cause selection** (first terminal
  cause wins, recorded as `endReason`, never overwritten) and
  **emission eligibility** (terminal event generated when response/body
  terminal AND correlated tracked work settled, OR shutdown deadline
  forces finalization).
- Combined scenario resolved: SSE + tracked work pending + client
  disconnect → cause = `client-cancelled` selected immediately;
  emission waits for tracked settlement; shutdown deadline forces
  emission with `endReason: client-cancelled` retained plus
  `forcedBy: shutdown-deadline` and pending-tracked count. The
  `shutdown-deadline` endReason applies only when no earlier cause was
  selected (still-open request). Late settlement: no second event.
- Prototype verification must include this combined scenario verbatim.
