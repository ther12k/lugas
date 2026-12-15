/**
 * Body budget selection and clamping (ADR-0019, SEC-001).
 *
 * A route override takes precedence over the application default, which
 * takes precedence over the 1 MiB parser default. An explicit serve-time
 * `maxRequestBodySize` clamps the selected budget. `serve()` rejects only
 * explicit budgets above that ceiling at startup (LUGAS_BODY_003).
 */
export const DEFAULT_BODY_BUDGET_BYTES = 1024 * 1024;

export type BudgetsContext = {
  /** Application default budget in bytes (`defineApp({ bodyBudget })`). */
  readonly appDefault: number | undefined;
  /** Explicit ceiling from the most recent successful `serveApp()`. */
  readonly ceilingRef: { current: number | undefined };
  /** Every explicitly configured route budget (startup audit + rejection). */
  readonly routeBudgets: number[];
};

export function createBudgetsContext(appDefault: number | undefined): BudgetsContext {
  return { appDefault, ceilingRef: { current: undefined }, routeBudgets: [] };
}

/**
 * Overflow-safe `Content-Length` pre-read check shared by both parsers
 * (SEC-001): a decimal length beyond JS's finite numeric range must still
 * refuse before reading, so digit strings are compared as text, never via
 * `Number(...)` (which yields `Infinity` and would skip the check).
 * Non-decimal values return false — streamed byte counting is the backstop.
 */
export function contentLengthExceedsBudget(header: string | null, budget: number): boolean {
  if (header === null) return false;
  const digits = header.trim().replace(/^0+(?=\d)/, "");
  if (!/^\d+$/.test(digits)) return false;
  const budgetDigits = String(budget);
  if (digits.length !== budgetDigits.length) return digits.length > budgetDigits.length;
  return digits > budgetDigits;
}

export function resolveEffectiveBudget(
  routeBudget: number | undefined,
  budgets: BudgetsContext | undefined,
): number {
  const selected = routeBudget ?? budgets?.appDefault ?? DEFAULT_BODY_BUDGET_BYTES;
  const ceiling = budgets?.ceilingRef.current;
  return ceiling !== undefined ? Math.min(selected, ceiling) : selected;
}
