/**
 * All-settled cleanup for the browser lane: every task is attempted
 * even when another fails, and rejections are returned as named errors
 * instead of being silently dropped by a bare `Promise.allSettled`.
 * The caller decides how to surface them (and must not let them mask
 * a primary test failure).
 */
export async function settleCleanup(
  tasks: readonly (readonly [name: string, run: () => Promise<unknown> | unknown])[],
): Promise<Error[]> {
  // Wrap in an async thunk so a synchronous throw also settles as a
  // rejection instead of aborting the remaining tasks.
  const results = await Promise.allSettled(tasks.map(async ([, run]) => run()));
  const errors: Error[] = [];
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      const name = tasks[index]![0];
      const reason = result.reason;
      errors.push(
        new Error(
          `cleanup ${name} failed: ${reason instanceof Error ? reason.message : String(reason)}`,
          { cause: reason },
        ),
      );
    }
  });
  return errors;
}
