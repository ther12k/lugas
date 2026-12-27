/**
 * Application lifecycle coordinator (M7-004, ADR-0020).
 *
 * Ordered shutdown: stop accepting → drain in-flight requests and tracked
 * tasks under a deadline → reverse-order disposal → report. Three outcomes
 * are reported distinctly and never collapse into one "stopped" boolean.
 * When the deadline expires with work remaining, the outcome is unsuccessful
 * (`cooperated: false`): connections are force-closed but services in use by
 * continuing work are deliberately NOT disposed — no fabricated success and
 * no resource closed underneath live work. The guarantee covers tracked work
 * only (in-flight requests plus tasks registered through `track`); detached
 * application work is the application's or supervisor's responsibility.
 */
import type { ServiceDescriptor } from "../core/service";

export type LifecycleService = {
  /** Descriptor name, for diagnostics/telemetry only (CA-22). */
  readonly name: string;
  /** Services-map key the resolved value fills in the handler view (CA-22). */
  readonly slot: string;
  readonly value: unknown;
  readonly init: ((value: unknown) => void | Promise<void>) | undefined;
  readonly dispose: ((value: unknown) => void | Promise<void>) | undefined;
};

export type ShutdownOutcome = {
  /** Phase 1 completed: the server stopped accepting new work. */
  readonly connectionsClosed: boolean;
  /** Phase 2 completed within the deadline: requests and tracked tasks settled. */
  readonly trackedWorkCompleted: boolean;
  /**
   * Every initialized service was disposed without failure, in reverse
   * initialization order. `false` when disposal was withheld, a dispose
   * threw/rejected/never settled, a service was not attempted, or startup
   * rollback disposal failed — the failures are itemized below, never
   * silently skipped (#517).
   */
  readonly disposalCompleted: boolean;
  /** `false` only when the deadline expired with tracked work remaining. */
  readonly cooperated: boolean;
  readonly deadlineExpired: boolean;
  readonly disposalFailures: ReadonlyArray<{ readonly service: string; readonly message: string }>;
};

export type LugasLifecycle = {
  /** Resolves when all service `init` hooks completed; rejects after startup failure. */
  readonly ready: Promise<void>;
  /** Idempotent: every call resolves with the SAME outcome object. */
  readonly shutdown: (reason?: string) => Promise<ShutdownOutcome>;
  /** Registers application work the drain must wait for. */
  /** The drain waits for every tracked task (ADR-0020); passing the request (M9-006, ADR-0032) additionally correlates it with that request's telemetry end event. */
  readonly track: (task: Promise<unknown>, request?: Request) => void;
};

export type ShutdownOptions = {
  /**
   * Drain deadline in milliseconds. Default 10_000. Must be a
   * non-negative safe integer (`serve()` rejects anything else with
   * LUGAS_SERVE_006 — a NaN/Infinity deadline would never expire). The
   * same budget bounds startup-rollback disposal after an init failure.
   */
  readonly drainDeadlineMs?: number;
  /** Opt-in SIGINT/SIGTERM handling; off by default, never on import. */
  readonly signals?: boolean;
};

const DEFAULT_DRAIN_DEADLINE_MS = 10_000;
const DRAIN_POLL_MS = 15;

function pendingRequestCount(server: Bun.Server<unknown> | undefined): number {
  const count = (server as unknown as { pendingRequests?: unknown } | undefined)?.pendingRequests;
  return typeof count === "number" ? count : 0;
}

/** Error text that cannot throw, even for null-prototype rejection values. */
function errorMessage(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error);
  } catch {
    return "unprintable error value";
  }
}

/**
 * Races `promise` against an absolute deadline timestamp. On timeout the
 * result is `onDeadline()` and the underlying operation is left running —
 * a race only stops waiting, it does not terminate work; the process
 * supervisor remains the final boundary. The timer is cleared when the
 * promise settles first, so no dangling timer outlives the race.
 */
function raceDeadline<T>(promise: PromiseLike<T>, deadline: number, onDeadline: () => T): Promise<T> {
  return new Promise<T>((resolve) => {
    // Arm in chunks: a delay above 2^31-1 ms overflows the platform timer
    // and fires after 1ms, which would falsely expire a long deadline.
    let timer: ReturnType<typeof setTimeout> | undefined;
    // An initially-elapsed budget (zero deadline) lets microtask-settling
    // work win; a budget that was live at arm time does not: settlement
    // observed after the absolute deadline is expiry, even if the work
    // blocked the event loop so the timer could not fire first.
    const initiallyElapsed = deadline - Date.now() <= 0;
    const arm = (initial: boolean): void => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        // An initially-elapsed budget (zero deadline) defers expiry to a
        // zero timer so already-settled / microtask-settling work (a sync
        // dispose) still wins. Expiry reached by an armed positive timer
        // resolves directly: an extra timer turn would let overdue work
        // that settled during an event-loop stall falsely win the race.
        if (initial) timer = setTimeout(() => resolve(onDeadline()), 0);
        else resolve(onDeadline());
        return;
      }
      timer = setTimeout(() => arm(false), Math.min(remaining, 2_147_483_647));
    };
    arm(true);
    const settle = (value: T): void => {
      if (timer !== undefined) clearTimeout(timer);
      resolve(!initiallyElapsed && Date.now() > deadline ? onDeadline() : value);
    };
    Promise.resolve(promise).then(settle, (error: unknown) => {
      // Both call sites pre-map rejections into values; reaching here means
      // that mapping has a bug. Resolve the race (never leave it pending)
      // and re-surface the error asynchronously so it is not swallowed.
      settle(onDeadline());
      queueMicrotask(() => {
        throw error;
      });
    });
  });
}

export type CoordinatorInput = {
  /**
   * Mutable reference to the Bun server. `serveApp()` fills it immediately
   * after `Bun.serve()` returns; shutdown only ever runs afterwards, so the
   * reference is always present when read.
   */
  readonly serverRef: { current: Bun.Server<unknown> | undefined };
  readonly services: ReadonlyArray<LifecycleService>;
  /** Slot map handlers read from; entries are filled as each init resolves. */
  readonly serviceSlots: Record<string, unknown>;
  readonly options: ShutdownOptions | undefined;
  readonly onStopAccepting: (() => void) | undefined;
  readonly onStartupFailure: (error: unknown) => void;
};

export function startLifecycle(input: CoordinatorInput): LugasLifecycle {
  const slots = input.serviceSlots as Record<string, unknown>;
  // Snapshot primitives once: later mutation of the caller's options
  // object must not change the deadline or leak signal listeners (#517).
  const deadlineMs = input.options?.drainDeadlineMs ?? DEFAULT_DRAIN_DEADLINE_MS;
  const signalsEnabled = input.options?.signals === true;

  let initialized: LifecycleService[] = [];
  // Startup-rollback disposal failures (#517): collected, never swallowed.
  // They reject `ready` (AggregateError, init error first) and are carried
  // into the shutdown outcome's disposalFailures.
  let rollbackFailures: Array<{ service: string; message: string }> = [];
  const initPromise = (async (): Promise<void> => {
    for (const svc of input.services) {
      try {
        await svc.init?.(svc.value);
      } catch (error) {
        // Reverse-order disposal of already-initialized services, bounded
        // by the same deadline budget as shutdown: a dispose that throws,
        // rejects, or never settles is recorded and the remaining services
        // are still attempted (or recorded as not attempted once the
        // budget expires) — no silent skip, no hanging `ready`.
        // Record incrementally into rollbackFailures so a concurrent
        // shutdown that times out mid-rollback still reports the failures
        // already observed, not an empty list.
        const failures = rollbackFailures;
        const rollbackDeadline = Date.now() + deadlineMs;
        let rollbackExpired = false;
        for (let i = initialized.length - 1; i >= 0; i -= 1) {
          const done = initialized[i]!;
          // A positive budget exhausted by an earlier phase/disposer is
          // not the zero-deadline exemption: do not invoke further
          // disposers, record them as not attempted.
          if (!rollbackExpired && deadlineMs > 0 && Date.now() >= rollbackDeadline) rollbackExpired = true;
          if (rollbackExpired) {
            failures.push({ service: done.name, message: "dispose not attempted: rollback deadline expired" });
            continue;
          }
          const result = await raceDeadline(
            Promise.resolve().then(() => done.dispose?.(done.value)).then(
              () => ({ expired: false, failure: null as { service: string; message: string } | null }),
              (disposeError: unknown) => ({
                expired: false,
                failure: { service: done.name, message: errorMessage(disposeError) },
              }),
            ),
            rollbackDeadline,
            () => ({
              expired: true,
              failure: { service: done.name, message: "dispose did not settle within the rollback deadline" },
            }),
          );
          if (result.failure !== null) failures.push(result.failure);
          if (result.expired) rollbackExpired = true;
        }
        initialized = []; // rolled back; a later shutdown must not dispose twice
        if (failures.length > 0) {
          const initMessage = errorMessage(error);
          const aggregate = new AggregateError(
            [error, ...failures.map((f) => new Error(`dispose ${f.service}: ${f.message}`))],
            `${initMessage}; rollback disposal failed: ${failures.map((f) => `${f.service} (${f.message})`).join(", ")}`,
          );
          // Report the aggregate (init + rollback failures), not just the
          // init error, so the failure log cannot silently skip disposal.
          input.onStartupFailure(aggregate);
          throw aggregate;
        }
        input.onStartupFailure(error);
        throw error;
      }
      // defineProperty: a "__proto__" slot key must become an own entry,
      // never mutate the view's prototype chain.
      Object.defineProperty(slots, svc.slot, { value: svc.value, writable: true, enumerable: true, configurable: true });
      initialized = initialized.concat(svc);
    }
  })();
  // When initialization (incl. rollback) actually settled, recorded
  // directly so a stall-delayed shutdown observation cannot falsely
  // report a timely-settled init as a deadline expiry.
  let initSettledAt = 0;
  void initPromise.then(
    () => {
      initSettledAt = Date.now();
    },
    () => {
      initSettledAt = Date.now();
    },
  );

  const tracked = new Set<Promise<unknown>>();
  // When the most recent tracked task actually settled, recorded in its
  // settlement callback — drain classification uses this, not the (possibly
  // stall-delayed) polling observation time.
  let lastTrackedSettledAt = 0;
  let outcome: ShutdownOutcome | undefined;
  let shutdownPromise: Promise<ShutdownOutcome> | undefined;

  const signalHandler = (): void => {
    void lifecycle.shutdown("signal");
  };

  const lifecycle: LugasLifecycle = {
    ready: initPromise,

    track(task: Promise<unknown>): void {
      if (outcome !== undefined) return; // shutdown already finished; nothing new is accounted
      tracked.add(task);
      // Direct settlement callback on the original promise: a derived
      // .catch().then() chain would timestamp one microtask late, after
      // another subscriber could block the loop past the deadline.
      const settled = (): void => {
        tracked.delete(task);
        lastTrackedSettledAt = Math.max(lastTrackedSettledAt, Date.now());
      };
      void task.then(settled, settled);
    },

    shutdown(_reason?: string): Promise<ShutdownOutcome> {
      if (shutdownPromise !== undefined) return shutdownPromise;
      // Reserve the shared promise before transport close callbacks can re-enter shutdown.
      const shutdown = Promise.withResolvers<ShutdownOutcome>();
      shutdownPromise = shutdown.promise;
      void (async (): Promise<ShutdownOutcome> => {
        // Capture pending-request state synchronously at entry, before
        // stop-accepting and before awaiting initialization: a request
        // that finishes after the deadline but before the first drain
        // observation must not masquerade as no work.
        const pendingAtEntry = pendingRequestCount(input.serverRef.current);
        // Opt-in signal listeners ride the same path; remove them at shutdown.
        if (signalsEnabled) {
          process.off("SIGINT", signalHandler);
          process.off("SIGTERM", signalHandler);
        }
        // Phase 1: stop accepting new work.
        input.serverRef.current?.stop();
        input.onStopAccepting?.();
        const connectionsClosed = true;

        // The deadline is ONE budget over the whole shutdown: waiting for
        // initialization, draining, and disposal. A hanging initializer or
        // disposer must still produce an honest outcome instead of a
        // shutdown that never returns (ADR-0020 deadline invariant).
        const deadline = Date.now() + deadlineMs;

        // Never dispose while initialization is still in flight; a startup
        // failure surfaces through `ready` (and its rollback disposal).
        const initRace = await raceDeadline(
          initPromise.then(() => true, () => true),
          deadline,
          () => false,
        );
        const initSettled = initRace || (initSettledAt !== 0 && initSettledAt <= deadline);
        if (!initSettled) {
          // Initialization never settled within the budget: force-close and
          // report — a half-initialized service set cannot be disposed
          // honestly (which services finished is unknowable).
          input.serverRef.current?.stop(true);
          outcome = Object.freeze({
            connectionsClosed,
            trackedWorkCompleted: false,
            disposalCompleted: false,
            cooperated: false,
            deadlineExpired: true,
            disposalFailures: Object.freeze([...rollbackFailures]),
          });
          return outcome;
        }

        // Phase 2: drain in-flight requests and tracked tasks under the deadline.
        let drained = false;
        let sawRequests = pendingAtEntry > 0;
        let requestsDoneAt = 0;
        for (;;) {
          const requestsDone = pendingRequestCount(input.serverRef.current) === 0;
          const tasksDone = tracked.size === 0;
          if (!requestsDone) {
            sawRequests = true;
            requestsDoneAt = 0;
          } else if (sawRequests && requestsDoneAt === 0) {
            // Observed transition pending -> none: request completion is
            // known by this time, even if final drain observation is
            // stall-delayed past the deadline.
            requestsDoneAt = Date.now();
          }
          if (requestsDone && tasksDone) {
            // Work that only finished after the deadline is expiry, not
            // cooperation. Tracked-task completion is judged by its
            // recorded settlement time, so a stall-delayed polling
            // observation cannot falsely expire timely work — and overdue
            // work that settled before the first drain observation cannot
            // masquerade as no work. Both timestamps default to zero, so
            // the no-work / zero-deadline case stays successful. Request
            // completion is judged at its observed transition to none.
            const completedAt = Math.max(requestsDoneAt, lastTrackedSettledAt);
            drained = completedAt <= deadline;
            break;
          }
          const remaining = deadline - Date.now();
          if (remaining <= 0) break;
          await Bun.sleep(Math.min(DRAIN_POLL_MS, remaining));
        }

        if (!drained) {
          // Deadline expired: force-close connections, keep resources intact.
          input.serverRef.current?.stop(true);
          outcome = Object.freeze({
            connectionsClosed,
            trackedWorkCompleted: false,
            disposalCompleted: false,
            cooperated: false,
            deadlineExpired: true,
            disposalFailures: Object.freeze([...rollbackFailures]),
          });
          return outcome;
        }

        // Phase 3: reverse-order disposal; report every failure. Each
        // dispose runs against whatever budget remains; one that never
        // settles is reported, remaining services are recorded as not
        // disposed, and the outcome stays honest.
        const disposalFailures: Array<{ service: string; message: string }> = [...rollbackFailures];
        let disposalExpired = false;
        for (let i = initialized.length - 1; i >= 0; i -= 1) {
          const svc = initialized[i]!;
          if (!disposalExpired && deadlineMs > 0 && Date.now() >= deadline) disposalExpired = true;
          if (disposalExpired) {
            disposalFailures.push({ service: svc.name, message: "dispose not attempted: shutdown deadline expired" });
            continue;
          }
          const result = await raceDeadline(
            // CA-22: defer the call so a synchronous dispose throw maps to a
            // disposal failure instead of aborting the remaining disposals.
            Promise.resolve().then(() => svc.dispose?.(svc.value)).then(
              () => ({ expired: false, failure: null as { service: string; message: string } | null }),
              (error: unknown) => ({
                expired: false,
                failure: { service: svc.name, message: errorMessage(error) },
              }),
            ),
            deadline,
            () => ({
              expired: true,
              failure: { service: svc.name, message: "dispose did not settle within the shutdown deadline" },
            }),
          );
          if (result.failure !== null) disposalFailures.push(result.failure);
          if (result.expired) disposalExpired = true;
        }
        outcome = Object.freeze({
          connectionsClosed,
          trackedWorkCompleted: true,
          disposalCompleted: !disposalExpired && disposalFailures.length === 0,
          cooperated: !disposalExpired,
          deadlineExpired: disposalExpired,
          disposalFailures: Object.freeze(disposalFailures),
        });
        return outcome;
      })().then(shutdown.resolve, shutdown.reject);
      return shutdownPromise;
    },
  };

  // Signal handling is opt-in per ADR-0020; importing Lugas installs nothing.
  if (signalsEnabled) {
    process.on("SIGINT", signalHandler);
    process.on("SIGTERM", signalHandler);
  }

  return lifecycle;
}

export type { ServiceDescriptor };
