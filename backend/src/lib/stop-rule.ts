/**
 * The stop rule for a job whose paid call already went out to its provider
 * ("finish it, deliver it, charge it", decided 2026-12-05 for every job, not
 * only video): no cancel refunds it — a job's own cancel, Cancel all, a
 * workflow Stop, an app run's cancel, an MCP cancel, a node's timeout. The
 * provider bills us for that call whatever we do, so the job keeps running,
 * its result lands in the owner's library, and it is charged as any finished
 * run is (a run that then fails is refunded, as every failure is). The node
 * reads as stopped on the canvas (`STOPPED_FINISHING_CODE`); nothing reaches
 * the nodes after it.
 *
 * Before its call goes out, a stop cancels the job and returns its credits,
 * as always.
 *
 * A measured call (a metered LLM call) is not held here: what it billed is
 * never refunded either (D10, `settleMeteredHoldsBeforeCancel`), and a stop
 * still ends the job between its calls.
 *
 * Pure, no I/O. ONE predicate decides what a stop leaves running,
 * {@link finishesWhenStopped}, and ONE set of filters keeps every cancel's
 * write to the rows it may still cancel, {@link withUnsentFilters}.
 */
import { isDraftFinalizeProvider } from "@nodaro/shared/model-catalog"
import { stopFinishesStartedRun } from "@nodaro/render-rules"
import { ALTERNATE_ROUTE_JOB_TYPES } from "./alternate-route-request.js"
import { isTailRecipeProvider, TAIL_RECIPES } from "./extend-recipe.js"

/** A node stopped while its job was already at the model: it finishes in the library, charged. */
export const STOPPED_FINISHING_CODE = "stopped_finishing"

/** The same when the node stopped waiting (a timeout): the run itself goes on. */
export const TIMED_OUT_FINISHING_CODE = "timed_out_finishing"

/** The node's error for a Stop (English; the editor shows `nodeRun.stoppedFinishing`). */
export const STOPPED_FINISHING_MESSAGE = "Stopped. This step had already been sent to the model, so it will finish in My Library and be charged."

/** The node's error when it stopped waiting (a timeout; the editor shows `nodeRun.timedOutFinishing`). */
export const TIMED_OUT_FINISHING_MESSAGE = "Stopped waiting. This step had already been sent to the model, so it will finish in My Library and be charged."

/**
 * The models whose video lanes run through a route that follows a started run
 * to its end — every model on the shared routable list
 * (`stopFinishesStartedRun`, true for each of them), every Extend Video
 * provider whose continuation such a model makes through its own send
 * ({@link extendFollowsItsModel}), and the Seedance draft-finalize lane. Every
 * job follows the stop rule itself ({@link finishesWhenStopped}); this marks
 * the lanes a RESUMED run leaves to finish when it finds them started, instead
 * of cancelling and re-running them — adopted by the node or fan-out iteration
 * they belong to, which waits for them (`cancelInFlightChildJobs`, decided
 * 2026-12-09).
 */
export function followsStartedRunToEnd(model: unknown): boolean {
  return stopFinishesStartedRun(model) || extendFollowsItsModel(model) || isDraftFinalizeProvider(model)
}

/**
 * Whether an Extend Video provider's started run is followed: its recipe's
 * generation model is on the routable list and generates through that model's
 * send (no `transport` of its own), which marks the job before its task exists
 * on either route — so the extend job carries the same mark as that model's
 * own runs (decided 2026-12-09). Read from the recipe table (`TAIL_RECIPES`),
 * never a list of ids: every Seedance 2.x extend, HappyWan's, HappyWan
 * Prime's and Kling 4.0's answer true; Gemini Omni Flash 1.2's, generated on
 * its own lane where nothing marks the send, answers false, so a Stop there
 * still cancels and refunds. A retired id is not a recipe's key and answers
 * false.
 */
function extendFollowsItsModel(model: unknown): boolean {
  if (typeof model !== "string" || !isTailRecipeProvider(model)) return false
  const recipe = TAIL_RECIPES[model]
  return recipe.transport === undefined && stopFinishesStartedRun(recipe.genModel)
}

const VIDEO_LANES: ReadonlySet<string> = new Set(ALTERNATE_ROUTE_JOB_TYPES)

/** The columns the rule reads: `model` is the job's `input_data->>provider` (never `jobs.provider`, a different column). */
export interface StopRuleRow {
  readonly status?: unknown
  readonly job_type?: unknown
  readonly inputType?: unknown
  readonly provider_task_id?: unknown
  readonly provider_kind?: unknown
  readonly provider_call_started_at?: unknown
  readonly video_send_started_at?: unknown
  readonly model?: unknown
}

/**
 * The `provider_kind` values a call-start stamp can carry when no paid call
 * went out under this rule: the worker's pickup sentinel (`pre-task`, a beat,
 * not a call) and the measured LLM calls, which D10 settles at their actual
 * (`anthropic-sync`, its heartbeat-watched twin `anthropic-sync-heartbeat`,
 * `copilot-turn`). Any other stamped kind is a synchronous
 * call to a provider that bills it whole (`markProviderCallStart`), so a kind
 * added later is held to the rule by default.
 */
const NOT_HELD_CALL_KINDS: readonly string[] = ["pre-task", "anthropic-sync", "anthropic-sync-heartbeat", "copilot-turn"]

/** A synchronous provider call started on this row: a call-start stamp under a kind that bills the call whole. */
function syncCallStarted(row: StopRuleRow): boolean {
  return Boolean(row.provider_call_started_at)
    && typeof row.provider_kind === "string" && row.provider_kind.length > 0
    && !NOT_HELD_CALL_KINDS.includes(row.provider_kind)
}

/** A video lane of a model the rule follows (whether or not its task started yet). */
export function followedLane(row: StopRuleRow): boolean {
  const type = row.job_type ?? row.inputType
  return typeof type === "string" && VIDEO_LANES.has(type) && followsStartedRunToEnd(row.model)
}

/** Jobs that deliver their current render on Stop and suppress any later segments or takes. */
export const VIDEO_SEGMENT_STOP_JOB_TYPES = ["generate-video-pro", "edit-video-pro", "ugc-clip"] as const


export function stopsAtSegmentBoundary(row: StopRuleRow): boolean {
  const type = row.job_type ?? row.inputType
  return VIDEO_SEGMENT_STOP_JOB_TYPES.some(jobType => jobType === type)
}

/** Queued parents with no submit can release their hold immediately. Already processing jobs also read durable checkpoints in the worker. */
export function unstartedSegmentJob(row: StopRuleRow): boolean {
  return stopsAtSegmentBoundary(row) && (row.status === "pending" || row.status === "queued")
    && !row.video_send_started_at && !row.provider_task_id
}

/**
 * THE predicate: whether this job's paid call already went out, so a stop
 * leaves it running to its end — a provider task (any task id, a route's
 * claim included), a video's send mark, or a synchronous call's start.
 */
export function finishesWhenStopped(row: StopRuleRow): boolean {
  return Boolean(row.video_send_started_at)
    || (typeof row.provider_task_id === "string" && row.provider_task_id.length > 0)
    || syncCallStarted(row)
}

/** A cancel's write the rule narrows: the PostgREST filters it adds. */
export interface UnsentFilterable<Q> {
  is(column: string, value: null): Q
  or(filters: string): Q
}

/**
 * The write half of the rule: the filters a cancel's flip carries so it only
 * cancels a row whose paid call has not gone out — no task or claim, no
 * synchronous call started, and no video send marked (`sendMarker`: this
 * database has the column, `videoRouteSchemaReady()`). A row whose call went
 * out between the caller's read and its write is not flipped: it keeps
 * running and keeps its hold. Every cancel that flips rows uses it.
 */
export function withUnsentFilters<Q extends UnsentFilterable<Q>>(query: Q, sendMarker: boolean): Q {
  const narrowed = query
    .is("provider_task_id", null)
    .or(`provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(${NOT_HELD_CALL_KINDS.join(",")})`)
  return sendMarker ? narrowed.is("video_send_started_at", null) : narrowed
}

/**
 * The columns {@link withUnsentFilters}' `or` reads: a write that carries it and
 * returns its rows returns these as well. PostgREST up to 14.3 (the self-host
 * compose file runs 12.2) reads an update's `or` filters a second time, on the
 * rows it returns, and refuses the whole write (42703) when a column is not
 * among them. The same holds for every other `or` on a write.
 */
export const UNSENT_FILTER_COLUMNS = "provider_kind, provider_call_started_at"

/** The columns to select for the rule (one read). */
export const STOP_RULE_COLUMNS = "job_type, provider_task_id, provider_kind, provider_call_started_at, video_send_started_at, model:input_data->>provider, inputType:input_data->>type"

/** The same read on a database that does not have `video_send_started_at` yet (the code is ahead of its migration). */
export const STOP_RULE_COLUMNS_BEFORE_MIGRATION = "job_type, provider_task_id, provider_kind, provider_call_started_at, model:input_data->>provider, inputType:input_data->>type"

/** The node's error for a stopped job that finishes on its own. */
export function stoppedFinishingError(timedOut: boolean): Error & { errorCode: string } {
  return Object.assign(new Error(timedOut ? TIMED_OUT_FINISHING_MESSAGE : STOPPED_FINISHING_MESSAGE), { errorCode: timedOut ? TIMED_OUT_FINISHING_CODE : STOPPED_FINISHING_CODE })
}
