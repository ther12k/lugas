---
type: API Freeze Dossier
title: S13 Public API Freeze
status: stable
tags:
- api-freeze
- s13
---

# S13 Public API Freeze

Baseline: `e246bf4aaeec45e1f9aa8fe88088f8f4fef6a4ac` (S12, PR #536).
This is the export-name and resolution inventory since that baseline,
not a claim about what is published. The [API reference](api-reference.md)
describes usage; the [beta compatibility policy](beta-compatibility-policy.md)
governs compatibility within its stated scope. This dossier neither extends
that policy's release guarantees nor authorizes an API change.

Removing or renaming a public name, moving it to another subpath, or turning
a value export into a type-only export breaks consumers of the original
surface. Removing a subpath, bin, command, or flag is also breaking. A
retargeted or reordered condition can change which artifact consumers load
and must be evaluated for compatibility. Additions still need an intentional
snapshot and dossier update. An unchanged name does not guarantee compatible
signatures, types, or behavior.

## Review Procedure

1. Assess the change against the compatibility policy. For a breaking change
   in that policy's scope, follow its ADR, migration, versioning, and applicable
   deprecation requirements.
2. Review the diff from `bun run test tests/package/api-surface`. In the same
   PR, update the [snapshot](../tests/package/api-surface/snapshot.json) and the
   inventory below, and explain the change and its compatibility impact.
   Never auto-update in CI.
3. Rerun the guard plus the package and docs suites. For changes to emitted
   artifacts, also verify the packed consumer surface.

To print candidates for manual review without writing files:

```sh
bun -e 'import { readPackage, readCli, readEntrypoints } from "./tests/package/api-surface/surface"; const pkg = readPackage(); console.log(JSON.stringify({ package: pkg, cli: readCli(), entrypoints: readEntrypoints(pkg) }, null, 2));'
bun -e 'import { formatInventory } from "./tests/package/api-surface/surface"; console.log(formatInventory());'
```

## Scope And Limits

- #607 adds a `browser` condition only to `./client` in the git manifest.
  Browser bundlers can load the committed TypeScript without `dist/`.
  `lugas-dist` and `bun` retain precedence. Release staging removes this
  condition so published browser imports still select compiled JavaScript.
- #606 adds the root type `WebSocketServeOptions` for `serve({ websocket })`.
  The previously untyped option now accepts listener limits, not event callbacks.
  No runtime export, package condition, or subpath changes.
- Package subpaths and conditions are listed in manifest order. `./client/browser`
  has only a `default` bundle target: no `types` condition or `bun` source
  entrypoint. The guard checks that mapping but does not build or import the
  browser artifact or inspect emitted `dist` files.
- The five source entrypoints are read from the `bun` conditions. Bun scans
  value exports and cross-checks them through the public package specifiers
  without calling exported functions. The type-only list comes from explicit
  TypeScript export declarations and named re-exports; it tracks public names,
  not type shapes, inferred types, or what a re-export points to. Names with
  a runtime value (including classes) are in the value list. There are no
  wildcard re-exports at the baseline; unexpanded wildcard forms fail closed
  rather than silently omit names. Use explicit `type` modifiers for
  named type-only re-exports.
- Commands and flags come from literal `arg` comparisons in `parseArgs` in
  `src/cli/main.ts`. `--help`/`-h` and `--version`/`-v` are flags, not
  subcommands; `--check`, `--no-derived-head`, `--only`, `--out`, and
  `--strict` belong to `client-tree` (`--no-derived-head` added 2026-12-30,
  PR #554: explicit-only descriptor generation for contracts whose
  type-level HEAD/ALL entries block the HEAD-from-GET fallback). The guard checks spelling and presence, not option arity,
  defaults, aliases' behavior, or exit codes. If the parser is refactored to
  take tokens from another source, adapt the extractor in the same PR.

<!-- api-freeze:inventory:start -->
## Package Exports

| Subpath | Condition | Target |
| --- | --- | --- |
| `.` | `lugas-dist` | `./dist/index.js` |
| `.` | `bun[types]` | `./src/index.ts` |
| `.` | `bun[default]` | `./src/index.ts` |
| `.` | `types` | `./dist/index.d.ts` |
| `.` | `import` | `./dist/index.js` |
| `.` | `default` | `./dist/index.js` |
| `./client` | `lugas-dist` | `./dist/client/index.js` |
| `./client` | `bun[types]` | `./src/client/index.ts` |
| `./client` | `bun[default]` | `./src/client/index.ts` |
| `./client` | `browser` | `./src/client/index.ts` |
| `./client` | `types` | `./dist/client/index.d.ts` |
| `./client` | `import` | `./dist/client/index.js` |
| `./client` | `default` | `./dist/client/index.js` |
| `./client/browser` | `default` | `./build/lugas-client.esm.js` |
| `./client/bun` | `lugas-dist` | `./dist/client/bun.js` |
| `./client/bun` | `bun[types]` | `./src/client/bun.ts` |
| `./client/bun` | `bun[default]` | `./src/client/bun.ts` |
| `./client/bun` | `types` | `./dist/client/bun.d.ts` |
| `./client/bun` | `import` | `./dist/client/bun.js` |
| `./client/bun` | `default` | `./dist/client/bun.js` |
| `./drizzle` | `lugas-dist` | `./dist/drizzle/index.js` |
| `./drizzle` | `bun[types]` | `./src/drizzle/index.ts` |
| `./drizzle` | `bun[default]` | `./src/drizzle/index.ts` |
| `./drizzle` | `types` | `./dist/drizzle/index.d.ts` |
| `./drizzle` | `import` | `./dist/drizzle/index.js` |
| `./drizzle` | `default` | `./dist/drizzle/index.js` |
| `./testing` | `lugas-dist` | `./dist/testing/index.js` |
| `./testing` | `bun[types]` | `./src/testing/index.ts` |
| `./testing` | `bun[default]` | `./src/testing/index.ts` |
| `./testing` | `types` | `./dist/testing/index.d.ts` |
| `./testing` | `import` | `./dist/testing/index.js` |
| `./testing` | `default` | `./dist/testing/index.js` |

## CLI

| Item | Surface |
| --- | --- |
| Bin: `lugas` | `./dist/cli/main.js` |
| Commands | `client-tree`, `inspect`, `routes` |
| Flags and aliases | `--check`, `--help`, `--no-derived-head`, `--only`, `--out`, `--strict`, `--timeout`, `--version`, `-h`, `-v` |

## Source Entrypoints

### `.`

| Kind | Exported names |
| --- | --- |
| Value | `RATE_LIMIT_PROBLEM_TYPE`, `base64UrlToBytes`, `bindServices`, `bytesToBase64Url`, `cookie`, `createMemoryChallengeStore` |
| Value | `createMemoryRateLimitStore`, `createMemorySessionStore`, `createPasskeyManager`, `createSessionManager`, `csrfGuard`, `defineApp` |
| Value | `defineModule`, `empty`, `form`, `formatSseEvent`, `guard`, `json` |
| Value | `parseCookies`, `problem`, `rateLimit`, `redirect`, `route`, `service` |
| Value | `sse`, `text`, `websocket`, `websocketOriginGuard` |
| Type-only | `AppConfig`, `AppContract`, `AuthenticatedSession`, `AuthenticationResponse`, `CeremonyBinding`, `ChallengeStore` |
| Type-only | `CompiledLogging`, `CompiledOpenApi`, `CompressionConfig`, `CompressionEncoding`, `CookieAttrs`, `CorsConfig` |
| Type-only | `CorsOriginDecision`, `CorsOriginInput`, `EtagConfig`, `FlattenPathMethods`, `FormConfig`, `FormDescriptor` |
| Type-only | `GuardConfig`, `GuardDescriptor`, `GuardHandler`, `HealthConfig`, `HttpMethod`, `IssuedSession` |
| Type-only | `Jsonify`, `LogSink`, `LoggingConfig`, `LugasApp`, `LugasAppInstance`, `LugasLifecycle` |
| Type-only | `LugasLogEntry`, `LugasLogFields`, `LugasLogLevel`, `ModuleConfig`, `ModuleDescriptor`, `MultipartBody` |
| Type-only | `OpenApiConfig`, `OpenApiDocumentInfo`, `OpenApiRouteMetadata`, `OpenApiUiConfig`, `PasskeyConfig`, `PasskeyCredential` |
| Type-only | `PasskeyManager`, `ProblemFields`, `RateLimitBlockedResponse`, `RateLimitConfig`, `RateLimitInfo`, `RateLimitKeyContext` |
| Type-only | `RateLimitSnapshot`, `RateLimitStore`, `RedirectStatus`, `RegistrationResponse`, `RouteConfig`, `RouteContract` |
| Type-only | `RouteDescriptor`, `RouteHandler`, `RouteInputContract`, `SchemaLike`, `SecureHeadersConfig`, `ServerWebSocketLike` |
| Type-only | `ServiceBound`, `ServiceConfig`, `ServiceDescriptor`, `SessionConfig`, `SessionGuardResult`, `SessionManager` |
| Type-only | `SessionRecord`, `SessionStore`, `ShutdownOptions`, `ShutdownOutcome`, `SpaConfig`, `SseConfig` |
| Type-only | `SseEventInput`, `SseWriter`, `TelemetryConfig`, `TelemetryErrorClass`, `TelemetryRequestEnd`, `TelemetryRequestStart` |
| Type-only | `TrustedOriginsConfig`, `TypedResponse`, `WebSocketConfig`, `WebSocketEventContext`, `WebSocketMessage`, `WebSocketServeOptions` |

### `./client`

| Kind | Exported names |
| --- | --- |
| Value | `CLIENT_DECODE_ERROR_CODE`, `CLIENT_HTTP_METHODS`, `ClientDecodeError`, `ClientPathError`, `ClientQueryError`, `ClientRequestError` |
| Value | `appendQuery`, `buildRequestInit`, `createClient`, `formBody`, `interpolatePath`, `joinUrl` |
| Value | `normalizeBaseUrl`, `parseResponse`, `passkeyAuthenticationOptions`, `passkeyAuthenticationResponse`, `passkeyRegistrationOptions`, `passkeyRegistrationResponse` |
| Value | `routeTree`, `serializeQuery`, `subscribeSse`, `uploadFile` |
| Type-only | `BuildRequestOptions`, `BuiltRequest`, `ClientCallResult`, `ClientConfig`, `ClientCredentials`, `ClientDefaultHeaders` |
| Type-only | `ClientFailure`, `ClientFetch`, `ClientHeadersProvider`, `ClientPathErrorCode`, `ClientPathParamValue`, `ClientPathParams` |
| Type-only | `ClientQueryInput`, `ClientQueryValue`, `ClientRequestErrorCode`, `ClientResult`, `ClientResultForOutcome`, `ClientSuccess` |
| Type-only | `ClientWildcardValue`, `FormBodyInput`, `FormBodyValue`, `FormBodyValues`, `LugasClient`, `MethodBodyInput` |
| Type-only | `MethodCallInput`, `MethodHeadersInput`, `MethodParamsInput`, `MethodPlatformInit`, `MethodQueryInput`, `NormalizedBaseUrl` |
| Type-only | `PasskeyAuthenticationResponse`, `PasskeyCreationOptions`, `PasskeyCredentialDescriptor`, `PasskeyRegistrationResponse`, `PasskeyRequestOptions`, `PasskeyTransport` |
| Type-only | `RouteTree`, `SseClientEvent`, `SseSubscribeOptions`, `SseSubscription`, `StatusBranch`, `UploadOptions` |
| Type-only | `UploadProgress`, `UploadResult`, `UploadTransport` |

### `./client/bun`

| Kind | Exported names |
| --- | --- |
| Value | `bunFetchSession` |
| Type-only | `BunFetchSession`, `BunFetchSessionOptions`, `BunFetchSessionTls` |

### `./drizzle`

| Kind | Exported names |
| --- | --- |
| Value | `drizzleService` |
| Type-only | `DrizzleDbLike`, `DrizzleServiceConfig` |

### `./testing`

| Kind | Exported names |
| --- | --- |
| Value | `createTestServer` |
| Type-only | `TestServer`, `TestServerOptions` |
<!-- api-freeze:inventory:end -->
