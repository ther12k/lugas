import type { LugasAppInstance, WebSocketServeOptions } from "../../src";

type ServeOptions = NonNullable<Parameters<LugasAppInstance["serve"]>[0]>;
type Expect<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

type _Tls = Expect<Equal<ServeOptions["tls"], Bun.TLSOptions | Bun.TLSOptions[] | undefined>>;
type _Key = Expect<Equal<ServeOptions["key"], Bun.TLSOptions["key"]>>;
type _Cert = Expect<Equal<ServeOptions["cert"], Bun.TLSOptions["cert"]>>;
type _Http1 = Expect<Equal<ServeOptions["http1"], boolean | undefined>>;
type _Http3 = Expect<Equal<ServeOptions["http3"], boolean | undefined>>;
type _Http2 = Expect<Equal<ServeOptions["http2"], boolean | undefined>>;
type _Development = Expect<Equal<ServeOptions["development"], boolean | undefined>>;
type _WebSocket = Expect<Equal<ServeOptions["websocket"], WebSocketServeOptions | undefined>>;
type _Limits = Expect<{ idleTimeout: number; maxPayloadLength: number; sendPings: boolean } extends WebSocketServeOptions ? true : false>;
type _NoHandler = Expect<{ idleTimeout: number; message: () => void } extends WebSocketServeOptions ? false : true>;
type _NoStringLimit = Expect<{ maxPayloadLength: string } extends WebSocketServeOptions ? false : true>;
