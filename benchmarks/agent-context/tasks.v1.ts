export const version = 1;

function task<const Id extends string>(id: Id, prompt: string) {
  return {
    id,
    prompt: `Using Lugas and strict TypeScript, write only benchmarks/agent-context/submission.ts. Default-export ${prompt}`,
    acceptance: {
      typecheck: "bun run typecheck:root",
      tests: `BENCH_TASK=${id} bun test ./benchmarks/agent-context/checks.ts`,
    },
    rubric: { typecheck: 1, positive: 1, negative: 1, required: 3 },
  } as const;
}

export const tasks = [
  task("crud-resource",
    "a factory returning a fresh in-memory notes app. POST /notes accepts {id:string,title:string} and returns the note (201). At /notes/:id, GET returns the note, PATCH replaces its title from {title:string} and returns the updated note (both 200), and DELETE returns 204. Missing notes return 404."),
  task("validation-errors",
    "an app factory for POST /orders. Validate a JSON body with a positive integer quantity using a route schema. Echo {quantity} with 201. Return framework Problem Details for invalid quantities (422) and malformed JSON (400)."),
  task("guarded-mutation",
    "an app factory taking record:(user:string)=>void. Guard POST /publish: only Authorization: Bearer demo enriches context with user 'editor'. Record that user once and return 204. Missing or wrong credentials must return 401 without recording anything."),
  task("service-injection",
    "an app factory taking find:(id:string)=>string|null. Inject find via app services and use the typed handler services for GET /items/:id. Look up the requested id once; return {name} with 200 for a hit or 404 for null."),
  task("browser-typed-client",
    "a browser-safe async function (id:string, transport:typeof fetch):Promise<string|null>. Use the typed Lugas client with the app contract from ../../tests/docs/fixtures/llms/app (type-only), base URL https://api.example.test and the supplied fetch. GET /users/:id and return the response id on success or null for 404."),
  task("streaming-cleanup",
    "a function (cleanup:()=>void) returning {response:Response, close:()=>void}. Use Lugas SSE to emit one 'ready' data frame and stay open. Run cleanup exactly once on close or reader cancellation, even if close is called again."),
] as const;
