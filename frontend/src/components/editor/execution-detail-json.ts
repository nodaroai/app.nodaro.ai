import type { Job } from "@/lib/api"
import type { NodeState } from "./execution-utils"

/**
 * What the execution detail's JSON views show (and copy). A deployment that
 * hides its provider details shows nobody, its admins included, which provider
 * ran a job, what it cost the platform in dollars, or the provider's own words
 * about a failure, so the record it prints leaves out the fields that carry
 * them; the server leaves them out of its answer there too, and a field that is
 * already absent is simply not printed. Every other deployment prints the
 * record as it came: the same object.
 */

/** A job's fields that name its provider, a dollar cost, or the provider's words. */
export const JOB_FIELDS_HIDDEN_WITH_PROVIDER_DETAILS = [
  "provider",
  "provider_cost",
  "display_cost",
  "cost",
  "error_detail",
] as const satisfies ReadonlyArray<keyof Job>

/** A node state's fields that carry the provider's words. */
export const NODE_STATE_FIELDS_HIDDEN_WITH_PROVIDER_DETAILS = ["errorDetail"] as const satisfies ReadonlyArray<keyof NodeState>

type HiddenJobField = (typeof JOB_FIELDS_HIDDEN_WITH_PROVIDER_DETAILS)[number]
type HiddenNodeStateField = (typeof NODE_STATE_FIELDS_HIDDEN_WITH_PROVIDER_DETAILS)[number]

/** `record` without `keys`, its other fields in their order; a new object. */
function without<T extends object, K extends keyof T & string>(record: T, keys: readonly K[]): Omit<T, K> {
  const dropped = new Set<string>(keys)
  return Object.fromEntries(Object.entries(record).filter(([key]) => !dropped.has(key))) as Omit<T, K>
}

/** The job as its JSON view prints it. */
export function shownJobRecord(job: Job, providerDetailsHidden: boolean): Job | Omit<Job, HiddenJobField> {
  return providerDetailsHidden ? without(job, JOB_FIELDS_HIDDEN_WITH_PROVIDER_DETAILS) : job
}

/** A node's state as its JSON view prints it. */
export function shownNodeState(state: NodeState, providerDetailsHidden: boolean): NodeState | Omit<NodeState, HiddenNodeStateField> {
  return providerDetailsHidden ? without(state, NODE_STATE_FIELDS_HIDDEN_WITH_PROVIDER_DETAILS) : state
}
