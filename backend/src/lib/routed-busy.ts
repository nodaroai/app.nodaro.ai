/**
 * A routed task the route ended because its model was AT CAPACITY (the
 * route's poll answered `failed` with `code: "busy"`): the task failed within
 * seconds of its create and the route did not bill it, so the same send is
 * started again after a wait — at most `ROUTE_BUSY_RESENDS` times — instead of
 * failing the job on the first try. When every try finds the model busy, the
 * job fails with `ROUTED_BUSY_MESSAGE` (final and refunded, like every routed
 * failure), which tells the person to try again later.
 *
 * A platform-priced run whose route asked to wait for room (its decision's
 * `waitSec`) is started again for as long as that wait lasts instead of a fixed
 * number of times, and a start the route refused before any task existed is
 * one more sign of no room (raised as a `RouteBusyError` with no task).
 */

/** The route's failure code for a model at capacity (the plugin contract's `PluginAlternateRoutePoll`). */
export const ROUTE_BUSY_CODE = "busy"

/** Sends after the first that a busy model gets; the wait before each, in order. */
export const ROUTE_BUSY_BACKOFF_MS: readonly number[] = [20_000, 40_000]
export const ROUTE_BUSY_RESENDS = ROUTE_BUSY_BACKOFF_MS.length

/** What a person reads when the model stayed busy through every try. */
export const ROUTED_BUSY_MESSAGE = "The video model is busy right now. Your credits have been returned. Please try again in a few minutes."

/** True when a routed poll's failure is a model at capacity. */
export function isRouteBusy(polled: { readonly code?: unknown } | null | undefined): boolean {
  return polled?.code === ROUTE_BUSY_CODE
}

/**
 * Raised by the routed read when its task ended busy, for the routed run to
 * start the send again. Never the job's final error: the routed run turns it
 * into a resend or into its busy failure.
 */
export class RouteBusyError extends Error {
  constructor(
    readonly taskRef: string,
    /** The send the busy task belonged to (its route ledger start). */
    readonly send: number,
    /** The `provider_task_id` the job holds for it. */
    readonly held: string,
    /** No task existed: the route refused the start itself (a run that waits for room; `taskRef` is empty). */
    readonly startRefused: boolean = false,
  ) {
    super("The video model is at capacity.")
    this.name = "RouteBusyError"
    Object.setPrototypeOf(this, new.target.prototype)
  }
}
