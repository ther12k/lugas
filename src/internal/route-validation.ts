import { diagnostic } from "./diagnostics";

/** Validate route settings shared by descriptor creation and composition. */
export function validateIdleTimeoutSeconds(value: unknown): void {
  if (value !== undefined && (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255)) {
    throw diagnostic("LUGAS_ROUTE_006", "route(): 'idleTimeoutSeconds' must be an integer from 0 through 255", {
      hint: "use an integer number of seconds from 0 through 255; 0 disables the request idle timeout",
      context: { key: "idleTimeoutSeconds" },
    });
  }
}
