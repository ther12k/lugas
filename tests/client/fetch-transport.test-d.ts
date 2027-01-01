import type {} from "bun";
import { createClient, subscribeSse, type ClientFetch } from "../../src/client/index";
import { bunFetchSession } from "../../src/client/bun";

const baseUrl = "http://127.0.0.1:3000";
const client = createClient({
  baseUrl,
  fetch: async (input, init) => globalThis.fetch(input, init),
});
subscribeSse(baseUrl, {
  onEvent: () => {},
  fetch: async (input, init) => globalThis.fetch(input, init),
});

const nativeFetch: ClientFetch = globalThis.fetch;
const sessionFetch: ClientFetch = bunFetchSession().fetch;
createClient({ baseUrl, fetch: nativeFetch });
subscribeSse(baseUrl, { onEvent: () => {}, fetch: sessionFetch });

// The exposed transport may be a wrapper without Bun's extra property.
// @ts-expect-error ClientFetch promises only the callable fetch interface
client.fetch.preconnect;
// @ts-expect-error a transport must return a Response
const badReturn: ClientFetch = async () => "not a response";
// @ts-expect-error a transport must accept fetch inputs, not only numbers
const badInput: ClientFetch = async (_input: number) => new Response();
void [badReturn, badInput];
