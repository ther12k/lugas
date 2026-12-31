/**
 * Public `lugas/client` surface (M3-018).
 *
 * The client and its contract/result types only: internal helper modules are
 * implementation details and are not exposed as package subpaths.
 */
export {
  CLIENT_HTTP_METHODS,
  createClient,
  joinUrl,
  normalizeBaseUrl,
} from "./create-client";
export type {
  ClientConfig,
  ClientCredentials,
  ClientDefaultHeaders,
  ClientFetch,
  ClientHeadersProvider,
  LugasClient,
  NormalizedBaseUrl,
} from "./create-client";

export { routeTree } from "./route-tree";
export type { RouteTree } from "./route-tree";

export { ClientDecodeError, CLIENT_DECODE_ERROR_CODE } from "./errors";

export { ClientPathError, interpolatePath } from "./path";
export type {
  ClientPathErrorCode,
  ClientPathParams,
  ClientPathParamValue,
  ClientWildcardValue,
} from "./path";

export { appendQuery, serializeQuery, ClientQueryError } from "./query";
export type { ClientQueryInput, ClientQueryValue } from "./query";

export { buildRequestInit, ClientRequestError } from "./request";
export type {
  BuildRequestOptions,
  BuiltRequest,
  ClientRequestErrorCode,
} from "./request";

export { formBody } from "./form-body";
export type { FormBodyInput, FormBodyValue, FormBodyValues } from "../core/form";

export { parseResponse } from "./parse-response";
export type {
  ClientFailure,
  ClientResult,
  ClientSuccess,
} from "./parse-response";

export type {
  ClientCallResult,
  ClientResultForOutcome,
  MethodBodyInput,
  MethodCallInput,
  MethodHeadersInput,
  MethodParamsInput,
  MethodPlatformInit,
  MethodQueryInput,
  StatusBranch,
} from "./types";

export { subscribeSse } from "./sse";
export type { SseClientEvent, SseSubscribeOptions, SseSubscription } from "./sse";

export { uploadFile } from "./upload";
export type { UploadOptions, UploadProgress, UploadResult, UploadTransport } from "./upload";

export {
  passkeyAuthenticationOptions,
  passkeyAuthenticationResponse,
  passkeyRegistrationOptions,
  passkeyRegistrationResponse,
} from "./passkey";
export type {
  PasskeyAuthenticationResponse,
  PasskeyCreationOptions,
  PasskeyCredentialDescriptor,
  PasskeyRegistrationResponse,
  PasskeyRequestOptions,
  PasskeyTransport,
} from "./passkey";
