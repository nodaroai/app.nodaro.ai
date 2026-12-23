/**
 * How a saved task id says that the alternate route made a job: `alt:<ref>`
 * in `jobs.provider_task_id`, and in a generation node's `kieTaskId` for the
 * take it made. This is the ONE reading of it. The backend's route modules
 * (lib/alternate-route-request.ts re-exports these) and the editor's 4K-finish
 * menu, which applies the route's length limit only to a take the route made
 * (decided 2026-12-23), both ask here, so the two cannot disagree on which
 * take a finish is sent to the route with.
 */

/** `jobs.provider_task_id` prefix of an alternate route's task reference. */
export const ALTERNATE_ROUTE_REF_PREFIX = "alt:"

/** `jobs.provider_task_id` of a job claimed for an alternate route whose task reference is not saved yet. Never a reference. */
export const ALTERNATE_ROUTE_CLAIM_REF = `${ALTERNATE_ROUTE_REF_PREFIX}claimed`

/**
 * `jobs.provider_task_id` prefix of a job whose recovery is sending the default
 * request. The resend's claim writes a fresh, never-repeated value under it, so
 * every compare-and-set keyed on the task id the row held before misses from
 * then on (a worker's fallback, its reference save, a second resend). Never a
 * reference.
 */
export const ALTERNATE_ROUTE_RESENDING_PREFIX = `${ALTERNATE_ROUTE_REF_PREFIX}resending:`

/** True for a saved task id that marks a resend in progress. */
export function isAlternateRouteResending(saved: unknown): boolean {
  return typeof saved === "string" && saved.startsWith(ALTERNATE_ROUTE_RESENDING_PREFIX)
}

/** The task reference saved for `taskRef`. */
export function alternateRouteReference(taskRef: string): string {
  return `${ALTERNATE_ROUTE_REF_PREFIX}${taskRef}`
}

/** The plugin's task reference inside a saved `provider_task_id`, or undefined for the claim, another kind's id, or nothing. */
export function alternateRouteTaskRefOf(saved: unknown): string | undefined {
  if (typeof saved !== "string" || !saved.startsWith(ALTERNATE_ROUTE_REF_PREFIX) || saved === ALTERNATE_ROUTE_CLAIM_REF || isAlternateRouteResending(saved)) return undefined
  const ref = saved.slice(ALTERNATE_ROUTE_REF_PREFIX.length)
  return ref.length > 0 ? ref : undefined
}
