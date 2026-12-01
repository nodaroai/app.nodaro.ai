/**
 * The routed wait: how long a ROUTED video run (an admin's routing policy put
 * it on a plugin's alternate route, lib/alternate-route.ts) is waited for
 * while the route still reads its task as running.
 *
 * The route has no cancel, so a task we stop waiting on may still finish and
 * be billed. A run is therefore never given up on while its task runs: it
 * stays `processing` with its hold reserved for up to {@link ROUTED_WAIT_MS}
 * from the task's start (the row's `provider_call_started_at`, stamped when
 * its reference is saved), and is failed and refunded only when the route
 * says the task failed or expired, or when the window ends. A task that
 * finishes inside it is delivered and settled like every routed run.
 *
 * Only the two plain generation lanes wait. A routed run of a lane whose
 * handler post-processes the clip (extend, voiced video, lip sync, entity
 * motion, upscale) cannot be delivered once its worker is gone
 * (lib/reconcile/alternate-route.ts), so waiting longer would not deliver it.
 *
 * Every clock that would end such a run earlier reads this module: the
 * recovery (lib/reconcile/alternate-route.ts), a workflow node's poll
 * (services/workflow-engine/node-executor.ts `pollJobToCompletion`) and the
 * execution-level clocks that rebuild a run's budget from rows
 * (lib/execution-budget.ts). No I/O here.
 */
import { ALTERNATE_ROUTE_KEY, ALTERNATE_ROUTE_PROVIDER_KIND } from "./alternate-route-request.js"

/** How long a routed run whose task still runs is waited for, from the task's start. */
export const ROUTED_WAIT_MS = 24 * 60 * 60_000

/**
 * The budget a waiting routed run gives the clocks that wait on it from
 * outside: the window plus an hour for what comes before the task's start
 * (the queue, the worker's preparation) and for the recovery tick that ends it.
 */
export const ROUTED_WAIT_BUDGET_MS = ROUTED_WAIT_MS + 60 * 60_000

/** The job types (the worker's job names) whose routed runs wait. */
export const ROUTED_WAIT_JOB_TYPES: ReadonlySet<string> = new Set(["image-to-video", "text-to-video"])

/** The `jobs` select that {@link waitsOnRoute} reads: the route's kind, the lane, and the record's routed mark. */
export const ROUTED_WAIT_COLUMNS = `provider_kind, job_type, routed_wait:input_data->${ALTERNATE_ROUTE_KEY}->routed`

/** A row read with {@link ROUTED_WAIT_COLUMNS}. */
export interface RoutedWaitRow {
  readonly provider_kind?: unknown
  readonly job_type?: unknown
  readonly routed_wait?: unknown
}

/** Whether the row is a routed run of a waiting lane, held by its route. */
export function waitsOnRoute(row: RoutedWaitRow | null | undefined): boolean {
  return !!row &&
    row.provider_kind === ALTERNATE_ROUTE_PROVIDER_KIND &&
    typeof row.job_type === "string" && ROUTED_WAIT_JOB_TYPES.has(row.job_type) &&
    row.routed_wait === true
}

/** Whether the routed wait of a task started at `startedAt` (an ISO stamp) has ended. A missing or unreadable stamp has. */
export function routedWaitEnded(startedAt: string | null | undefined, now = Date.now()): boolean {
  const t = startedAt ? Date.parse(startedAt) : NaN
  return !Number.isFinite(t) || now - t >= ROUTED_WAIT_MS
}
