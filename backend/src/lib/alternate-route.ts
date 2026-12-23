/**
 * Alternate routes (docs/design/alternate-routes.md): a deployment's plugin may
 * run a prepared video generation through another upstream it owns, at the
 * same price to the person. The plugin owns the rule and the upstream
 * (`PluginAlternateRoutesService`); this module owns the job.
 *
 * `takeAlternateRoute` is called by the video provider once the default
 * route's request is fully prepared, right before it is sent. It answers null
 * — "send the default request, unchanged" — the run's result, or a
 * {@link SendDefault}: "send the default request, with this body", the request
 * whose texts the content check answered (see the fallback below):
 *
 *   - No service registered ⇒ null: no job read, no log, no write (with a
 *     content checker registered, a routable model's job is first looked up
 *     in the check's record, `refuseIfTextReplaced`).
 *   - No `routeJob` on the call ⇒ null: the route is an explicit opt-in of the
 *     handler that owns the job, never read from ambient job context.
 *   - The body has a key the request table does not map, or the plugin's
 *     `accepts` says no ⇒ null.
 *   - The job is CLAIMED before `start` (a compare-and-set on
 *     `provider_task_id IS NULL`, the default request saved with the claim);
 *     the task reference replaces the claim. From then on a queue re-pick finds
 *     a task id and goes to the recovery (lib/reconcile/alternate-route.ts),
 *     which never starts a task.
 *   - Fallback (`start` refused, no answer, or the task failed or expired
 *     without being charged) is ONE compare-and-set that clears the claim and
 *     records the decision; only when it lands does the default request go out.
 *     A job that records a fallback never tries the route again. Every send
 *     is content-checked once, BEFORE its claim (lib/content-check-routes.ts:
 *     a claim takes the check's answer as its proof): a blocked request is
 *     never claimed, so it leaves no saved default request to send, and the
 *     run fails with the block's sentence, refunded. When the check answered
 *     the request's texts, the default request saved with the claim carries
 *     them (`defaultBodyAnswered`, marked `answered`, with the texts it was
 *     asked): the fallback here and the recovery's resend send that body; a
 *     re-pick of the job sends the request it prepares again, with the
 *     answered texts in it; a later send of the job (texts of its own) is
 *     checked as its own request first. None of them sends the job's own
 *     texts after the check answered others. Nor does a send with no route to
 *     ask (`refuseIfTextReplaced`): such a run fails, refunded.
 *   - A task still running when the budget runs out, a status that cannot be
 *     read here, or a fallback write that did not land ⇒
 *     `AlternateRoutePendingError`: the run is checked again by the recovery,
 *     and the default request is NOT sent.
 */
import { stopsAtSegmentBoundary } from "./stop-rule.js"
import { getPluginServices, pluginServicesLoaded } from "./private-plugins/services-registry.js"
import type {
  PluginAlternateRoutePoll,
  PluginAlternateRouteRequest,
  PluginAlternateRoutesService,
} from "./private-plugins/types.js"
import { supabase } from "./supabase.js"
import { IN_FLIGHT_JOB_STATUSES, isParkedJobStatus } from "./job-status.js"
import { beginPlannedVideoSegment } from "./video-send-start.js"
import { getJobId, throwIfJobCancelled } from "./job-cancellation.js"
import { readRouteLedger, recordDroppedRouteResult, recordRouteStart, recordRouteStartRef, recordRouteTask, recordRouteTaskOutcome, routeCompletedAtOf, routeCostBasisOf, verifiedReportedUsd, withdrawRouteStart, type RouteCostBasis } from "./video-route-ledger.js"
import { DrainAbortError, isWorkerDraining } from "./worker-drain.js"
import { redactProviderDetail } from "./provider-error-detail.js"
import { jobCostColumns } from "./job-cost-columns.js"
import {
  ALTERNATE_ROUTE_CLAIM_REF,
  ALTERNATE_ROUTE_DRAFT_MESSAGE,
  ALTERNATE_ROUTE_KEY,
  ALTERNATE_ROUTE_PROVIDER_KIND,
  ROUTE_TEXT_BODY_KEYS,
  alternateRouteRecordOf,
  alternateRouteReference,
  alternateRouteRequestOf,
  alternateRouteTaskRefOf,
  answeredTextsOnto,
  defaultBodyAnswered,
  routeTextsOf,
  withAlternateRouteRecord,
  type AlternateRouteRecord,
  type SavedDefaultRequest,
} from "./alternate-route-request.js"
import type { ProviderResult, ReconcileOpts } from "../providers/provider.interface.js"
import { hasCredits } from "./config.js"
import { isRoutableVideoModel } from "./video-route-policy.js"
import { isRouteSwitchableTaskType, routedOnlyByPolicy } from "@nodaro/render-rules"
import { hasNoDefaultProvider } from "./route-only-models.js"
import { randomUUID } from "node:crypto"
import { getRuntimeEnv } from "./runtime-env.js"
import { videoRouteRetryHere } from "./video-route-retry.js"
import { routeTakesTaskTypeHere } from "./video-route-task-type-switches.js"
import { foreignVideoRouteStamp, VIDEO_ROUTE_STAMP_KEY, rowlessRouteTaskId, rowlessRunTokenFor, videoRouteRequestKey, videoRouteStamp, videoRouteStampOf, type VideoRouteStamp } from "./video-route-decision.js"
import { getAppSettings, settingsReadFailed } from "./app-settings.js"
import { noteRouteFailure } from "./video-route-failures.js"
import { probeRefVideoDurations } from "./ref-video-probe.js"
import { isRouteContentRefusal, ROUTE_CONTENT_REFUSED_CODE, RoutedContentRefusalError } from "./routed-content-refusal.js"
import { CheckedRouteSend, type RouteSendMemo } from "./content-check-routes.js"
import { answeredTextsMayExist, jobRequestTextReplaced } from "./content-check-replaced.js"
import { isRouteBusy, ROUTE_BUSY_BACKOFF_MS, ROUTE_BUSY_CODE, ROUTE_BUSY_RESENDS, ROUTED_BUSY_MESSAGE, RouteBusyError } from "./routed-busy.js"
import { seedanceDraftFinalizeResolutionOfCreditId } from "@nodaro/shared/model-catalog"
import { routedReadDeadline } from "./route-finish-budget.js"

/**
 * How long the worker reads a running task before leaving it to the recovery,
 * per attempt. A route-made draft's 4K finish reads for one longer window from
 * its task's start instead (lib/route-finish-budget.ts, decided 2026-12-22).
 */
export const ALTERNATE_ROUTE_BUDGET_MS = 20 * 60_000
/** The read cadence when the plugin names none, and its bounds when it does. */
export const ALTERNATE_ROUTE_POLL_MS = 10_000
const MIN_POLL_MS = 1_000
const MAX_POLL_MS = 60_000
/** Status reads that may fail in a row before the worker leaves the task to the recovery. */
export const ALTERNATE_ROUTE_MAX_READ_FAILURES = 5
/**
 * `unreadable` answers the worker accepts in a row, one read cadence apart
 * (~40 s), before leaving its task to the recovery: a read right after the
 * task was created can miss it for a moment.
 */
export const ALTERNATE_ROUTE_MAX_UNREADABLE_READS = 4

/** The statuses a claim, a reference or a fallback may be written on: in flight and not parked. */
const LIVE_STATUSES: readonly string[] = IN_FLIGHT_JOB_STATUSES.filter((s) => !isParkedJobStatus(s))

/**
 * A run left to the recovery: its task may still be running (or its status
 * cannot be read here), so the default request is not sent. NOT final: on a
 * non-final queue attempt the re-pick goes to the recovery (the row holds a
 * task id); on the final attempt the worker leaves the row for the reconcile
 * cron (workers/video-worker.ts).
 */
export class AlternateRoutePendingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AlternateRoutePendingError"
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

export function isAlternateRoutePending(err: unknown): boolean {
  return err instanceof AlternateRoutePendingError
}

/**
 * The job was ended (or taken) by someone else while `start` ran: nothing may
 * be sent, and the row is left as it is. Final.
 */
export class AlternateRouteJobEndedError extends Error {
  readonly deterministic = true
  constructor(message: string) {
    super(message)
    this.name = "AlternateRouteJobEndedError"
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/**
 * A platform-priced run's later send that the route will not take, raised
 * before any claim of that send: the default provider runs it at the same
 * price. Never escapes `takeAlternateRoute`.
 */
class PlatformRouteStepsAside extends Error {
  constructor(
    message: string,
    /** This send was checked in this process (and its texts passed as they are): its own texts may go. */
    readonly checkedHere: boolean,
  ) {
    super(message)
    this.name = "PlatformRouteStepsAside"
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

const PENDING_MESSAGE = "The video is still being made; it will be checked again."

export interface AlternateRouteRun {
  /** The catalog model id the run was priced on. */
  readonly provider: string
  /** The default upstream's task model. */
  readonly taskModel: string
  /** The default route's prepared request: read, never changed. What a legacy consult offers and falls back to. */
  readonly body: Readonly<Record<string, unknown>>
  /**
   * The request a ROUTED send is built from, when the route takes the inputs
   * differently from the default upstream (MAGI-2: no frame, so a wired frame
   * joins the reference images, and images go as JPEG or PNG). Asked only for
   * a send on the route (a job's stored decision, or a rowless segment's
   * token), never for the legacy consult or a fallback. Absent: `body`.
   */
  readonly routedBody?: () => Promise<Readonly<Record<string, unknown>>>
  readonly reconcileOpts?: ReconcileOpts
}

/** The body a routed send is built from (see `AlternateRouteRun.routedBody`). */
async function routedBodyOf(run: AlternateRouteRun): Promise<Readonly<Record<string, unknown>>> {
  return run.routedBody ? run.routedBody() : run.body
}

/**
 * "Send the default request, with this body": the answer of a fallback whose
 * saved default request carries texts the content check answered
 * (`SavedDefaultRequest.answered`). The runner sends `defaultBody`, never its
 * own prepared request.
 */
export interface SendDefault {
  readonly defaultBody: Readonly<Record<string, unknown>>
}

export function isSendDefault(v: ProviderResult | SendDefault | null): v is SendDefault {
  return v !== null && "defaultBody" in v
}

/** What a fallback sends: the saved default request when it carries answered texts, else the runner's own (null). */
function defaultAfter(saved: SavedDefaultRequest | undefined): SendDefault | null {
  return saved?.answered === true ? { defaultBody: saved.body } : null
}

/**
 * What a job that already fell back sends now (a re-pick of the job, or a
 * later send of it) — the route is never tried again:
 *
 *  - its fallback carried no answered texts (its check passed the job's
 *    texts, or none ran): the runner's own request (null), not checked here —
 *    a later send with texts of its own included;
 *  - the request the check answered (its texts the ones the check was asked):
 *    the request prepared now — its media prepared by this process — with the
 *    answered texts in it (`answeredTextsOnto`);
 *  - any other request after an answered fallback (a later send, with texts
 *    of its own): checked as its own request, once, and sent as the check
 *    answers it. One that cannot be checked fails, refunded.
 *
 * A route record that never fell back but saved an answered request (its
 * route send was answered, then the run lost its task) fails, refunded: the
 * job's own texts never go in its place.
 */
async function fellBackSend(run: AlternateRouteRun, routeJob: NonNullable<ReconcileOpts["routeJob"]>, row: JobRead): Promise<SendDefault | null> {
  const record = alternateRouteRecordOf(row.input_data)
  if (record?.state !== "fell-back") {
    if (answeredOnRecord(row)) throw answeredTextsUncarried(routeJob.jobId, "its route record saved an answered request that never fell back")
    return null
  }
  const saved = record.fallback
  if (saved?.answered !== true) return null
  const carried = answeredTextsOnto(run.body, saved)
  if (carried) return carried === run.body ? null : { defaultBody: carried }
  const { jobId, jobType } = routeJob
  const req = alternateRouteRequestOf(run.body, { jobId, jobType, model: run.provider, parent: await readParent(row.parent_job_id) })
  if (!req) throw answeredTextsUncarried(jobId, "a later request of the job cannot be checked")
  const sent = await CheckedRouteSend.video({}, req, { jobId })
  await throwIfJobCancelled()
  const body = defaultBodyAnswered(run.body, sent.request)
  return body === run.body ? null : { defaultBody: body }
}

/** Whether the job's own route record saved a default request with the texts the check answered. */
function answeredOnRecord(row: JobRead | null): boolean {
  return alternateRouteRecordOf(row?.input_data)?.fallback?.answered === true
}

/**
 * A send to the default provider with no route to ask (no route service in
 * this process, or a platform-priced run that steps aside before its check):
 * a job whose request the route's check answered with other texts is never
 * sent with texts the check did not answer. Final and refunded. The job's own
 * route record decides first (`row`, when the caller read it); only a job
 * with no such evidence asks the check's record, which a send whose record
 * cannot be read goes past. Nothing is read until the database may hold such
 * a request (`content-check-replaced.ts`): then the row too, when the caller
 * did not read it (docs/design/content-check.md, "Where a run goes on
 * unchecked").
 */
async function refuseIfTextReplaced(jobId: string, where: string, row?: JobRead | null): Promise<void> {
  if (row !== undefined && answeredOnRecord(row)) throw answeredTextsUncarried(jobId, where)
  if (!(await answeredTextsMayExist())) return
  const own = row === undefined ? await readJob(jobId) : row
  if (answeredOnRecord(own) || await jobRequestTextReplaced(jobId, "alternate-route")) throw answeredTextsUncarried(jobId, where)
}

/**
 * A run whose job's texts the content check answered, about to go to the
 * default upstream with texts it did not answer: final and refunded instead.
 */
function answeredTextsUncarried(jobId: string, why: string): Error {
  console.error(`[ALERT] job ${jobId}: the content check answered texts of this job and ${why}; failing the job (refunded) rather than sending texts it did not answer.`)
  return Object.assign(new Error(ROUTED_FAILURE_MESSAGE), { deterministic: true as const, routedFailure: true as const })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

function usd(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined
}

function errText(err: unknown): string {
  return redactProviderDetail(err instanceof Error ? err.message : typeof err === "object" && err !== null && typeof (err as { message?: unknown }).message === "string" ? (err as { message: string }).message : String(err)) ?? "(no words)"
}

/** What a `start` rejection says about the upstream: only an explicit "none" is "nothing was created". */
function createdOf(err: unknown): "none" | "unknown" {
  return typeof err === "object" && err !== null && (err as { created?: unknown }).created === "none" ? "none" : "unknown"
}

interface JobRead {
  status?: string
  parent_job_id: string | null
  provider_kind: string | null
  provider_task_id: string | null
  input_data: Record<string, unknown> | null
  /** Set when the person asked the run to stop (lib/stop-rule.ts): a stopped run is never retried. */
  stop_requested_at?: string | null
}

async function readJob(jobId: string): Promise<JobRead | null> {
  // trash-read: a run's own lifecycle — what the job holds right now, deleted or not.
  const { data, error } = await supabase
    .from("jobs")
    .select("status, parent_job_id, provider_kind, provider_task_id, input_data, stop_requested_at")
    .eq("id", jobId)
    .maybeSingle()
  if (error) {
    console.warn(`[alternate-route] job ${jobId}: reading the job failed: ${error.message}`)
    return null
  }
  return (data as JobRead | null) ?? null
}

async function readParent(parentId: string | null): Promise<{ jobId: string; jobType: string } | null> {
  if (!parentId) return null
  // trash-read: the parent's type is part of the route's rule, whatever its state.
  const { data } = await supabase.from("jobs").select("job_type").eq("id", parentId).maybeSingle()
  const jobType = (data as { job_type?: unknown } | null)?.job_type
  return { jobId: parentId, jobType: typeof jobType === "string" ? jobType : "" }
}

/**
 * The one write before a fallback: the claim (or reference) this run holds is
 * cleared, the row goes back to the pickup kind with a fresh stamp, and the
 * decision is recorded. A compare-and-set on the exact value this run wrote:
 * true only when it landed — anything else and the default request must not go out.
 */
async function recordFallback(
  jobId: string,
  held: string,
  inputData: Record<string, unknown> | null,
  record: AlternateRouteRecord,
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .update({
        provider_kind: "pre-task",
        provider_task_id: null,
        provider_call_started_at: new Date().toISOString(),
        input_data: withAlternateRouteRecord(inputData, record),
        // A planned figure saved with the reference is not the default route's.
        ...(await jobCostColumns(null)),
      })
      .eq("id", jobId)
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", held)
      // Belt and braces: a recovery's resend claim already changed the task id
      // this compares on, and its record says so too.
      .neq(`input_data->${ALTERNATE_ROUTE_KEY}->>state`, "resubmitting")
      .in("status", [...LIVE_STATUSES])
      .select("id")
    if (error) {
      console.warn(`[alternate-route] job ${jobId}: recording the fallback failed: ${error.message}`)
      return false
    }
    return Array.isArray(data) && data.length > 0
  } catch (err) {
    console.warn(`[alternate-route] job ${jobId}: recording the fallback failed: ${errText(err)}`)
    return false
  }
}

/**
 * Records, once per job, that the route's task read done with no result file:
 * `done` means charged, so the run is never fallen back from; it stays the
 * recovery's until the age bound ends it. True when this caller recorded it
 * (and so should raise the one alert). A compare-and-set on the held task id.
 */
export async function noteDoneWithoutResult(
  jobId: string,
  held: string,
  inputData: Record<string, unknown> | null,
  record: AlternateRouteRecord,
): Promise<boolean> {
  if (record.doneWithoutResultAt !== undefined) return false
  try {
    const { data } = await supabase
      .from("jobs")
      .update({ input_data: withAlternateRouteRecord(inputData, { ...record, doneWithoutResultAt: Date.now() }) })
      .eq("id", jobId)
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", held)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    return Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}

/** Saves the task reference over the claim. "not-live": the row no longer holds this run's claim. */
async function saveReference(
  jobId: string,
  taskRef: string,
  plannedCostUsd: number | undefined,
  inputData: Record<string, unknown>,
): Promise<"saved" | "not-live" | "error"> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .update({
        provider_task_id: alternateRouteReference(taskRef),
        provider_call_started_at: new Date().toISOString(),
        input_data: inputData,
        ...(plannedCostUsd !== undefined ? await jobCostColumns(plannedCostUsd) : {}),
      })
      .eq("id", jobId)
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", ALTERNATE_ROUTE_CLAIM_REF)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    if (error) {
      console.warn(`[alternate-route] job ${jobId}: saving the task reference failed: ${error.message}`)
      return "error"
    }
    return Array.isArray(data) && data.length > 0 ? "saved" : "not-live"
  } catch (err) {
    console.warn(`[alternate-route] job ${jobId}: saving the task reference failed: ${errText(err)}`)
    return "error"
  }
}

/**
 * The default route's request, or the alternate route's result (see the
 * module doc). Throws `AlternateRoutePendingError` when the run must be left to
 * the recovery, `DrainAbortError` on a drain once the reference is saved, and
 * the cancel path's error on a cancel.
 */
export async function takeAlternateRoute(run: AlternateRouteRun): Promise<ProviderResult | SendDefault | null> {
  const routeJob = run.reconcileOpts?.routeJob
  // A plugin's segment sent inside its parent, with its run's signed decision.
  if (!routeJob && run.reconcileOpts?.routeToken !== undefined && isRoutableVideoModel(run.provider)) {
    return runRowlessRouted(run)
  }
  if (!routeJob) return null
  const { jobId, jobType } = routeJob
  const service = getPluginServices().alternateRoutes
  // A routable model's job may carry the admin's routing decision, stored at
  // admission (lib/video-route-decision.ts): such a job runs on the route or
  // not at all — it was priced there. Only a Cloud install can route.
  // Environments share the job database. Even before this environment's first
  // policy save, another environment may already own this signed send.
  const routable = isRoutableVideoModel(run.provider) && hasCredits() && pluginServicesLoaded()
  let row: JobRead | null = null
  if (routable) {
    row = await readJobStrict(jobId)
    const stamp = row ? routedOf(row, jobId) : undefined
    if (stamp && row) {
      // A run sent once on the default supplier already is never routed again, whatever
      // the switch says now (one retry at most, ever): a re-pick or a later send of it is
      // the default supplier's, as a job that fell back is; while the recovery's resend
      // holds the row, that resend's.
      if (routedRetryOf(row.input_data, jobId)?.outcome === "retried-on-default") {
        if (row.provider_kind === ALTERNATE_ROUTE_PROVIDER_KIND && row.provider_task_id) throw new AlternateRoutePendingError(PENDING_MESSAGE)
        return fellBackSend(run, routeJob, row)
      }
      if (!service) {
        // Priced at the platform's own price: the default provider runs it at that same price,
        // unless a task of the route's already exists (never a second run beside it).
        if (stamp.priceMode === "platform") {
          if (row.provider_task_id) throw new AlternateRoutePendingError(PENDING_MESSAGE)
          await refuseIfTextReplaced(jobId, "this process has no route service to send it to", row)
          console.warn(`[alternate-route] job ${jobId}: no route service in this process; the platform-priced run takes the default provider`)
          return null
        }
        throw routedFailure(jobId, stamp, "no alternate route service is loaded in this process")
      }
      try {
        return await runRoutedSend(service, run, row, stamp)
      } catch (err) {
        // A platform-priced later send the route will not take: the default provider runs it, same price.
        if (err instanceof PlatformRouteStepsAside) {
          // A send this process did not check: an earlier check's answered texts are never dropped.
          if (!err.checkedHere) await refuseIfTextReplaced(jobId, "a step aside to the default request is not checked", row)
          console.warn(`[alternate-route] job ${jobId}: ${err.message}; the platform-priced run takes the default provider`)
          return null
        }
        throw err
      }
    }
    if (!row?.provider_task_id && await routingSettingSaved()) return row ? fellBackSend(run, routeJob, row) : null
  }
  // A model only the admin's setting routes (MAGI-2, `routedOnlyByPolicy`) is never
  // offered to the legacy consult below: with no stored decision it takes the default route.
  if (routedOnlyByPolicy(run.provider)) return null
  if (!service) {
    if (isRoutableVideoModel(run.provider)) await refuseIfTextReplaced(jobId, "this process has no route service to send it to", routable ? row : undefined)
    return null
  }

  // The legacy consult: only the two lanes an older plugin knows, with
  // exactly the request it always saw (no service, no kind).
  if (jobType !== "image-to-video" && jobType !== "text-to-video") return null

  // Not offered at all: nothing (more) read — but a routable model's job whose texts the check
  // answered on an earlier send never goes on with a request the check cannot read.
  if (!alternateRouteRequestOf(run.body, { jobId, jobType, model: run.provider, parent: null })) {
    if (isRoutableVideoModel(run.provider)) await refuseIfTextReplaced(jobId, "a later request of the job cannot be checked", routable ? row : undefined)
    return null
  }

  row ??= await readJob(jobId)
  if (!row) return null
  const record = alternateRouteRecordOf(row.input_data)
  // A job that fell back never tries the route again (and sends the request its check answered, when it did).
  if (record?.state === "fell-back") return fellBackSend(run, routeJob, row)
  if (row.provider_task_id) return resumeHeld(service, jobId, row, record)

  const req = alternateRouteRequestOf(run.body, { jobId, jobType, model: run.provider, parent: await readParent(row.parent_job_id) })
  if (!req) return null
  let routeId: string | undefined
  try {
    routeId = service.accepts(req)?.routeId
  } catch (err) {
    console.warn(`[alternate-route] job ${jobId}: accepts threw; taking the default route: ${errText(err)}`)
    return null
  }
  if (typeof routeId !== "string" || routeId.length === 0) return null

  // The content check, once and before the claim: a blocked request writes nothing here.
  const sent = await CheckedRouteSend.video({}, req, { jobId })
  // A job cancelled while it was checked is never started.
  await throwIfJobCancelled()
  // The default request a fallback sends is the request the check answered: its texts in the
  // default body (never the job's own texts after the check answered others), with the texts it was asked.
  const defaultBody = defaultBodyAnswered(run.body, sent.request)
  const fallback: SavedDefaultRequest = {
    taskModel: run.taskModel,
    modelKey: run.provider,
    body: defaultBody,
    ...(defaultBody !== run.body ? { answered: true as const, askedTexts: routeTextsOf(run.body) } : {}),
    ...(sent.checkedIn ? { checkedIn: sent.checkedIn } : {}),
  }
  const claimedInput = withAlternateRouteRecord(row.input_data, { state: "claimed", at: Date.now(), routeId, fallback })
  const claimed = await claim(jobId, claimedInput, sent)
  // Nothing claimed (a write that failed, a row with no task that another run holds): the default request, as the check answered it.
  if (claimed === "error") return defaultAfter(fallback)
  if (claimed === "lost") {
    const now = await readJob(jobId)
    if (!now?.provider_task_id) return defaultAfter(fallback)
    return resumeHeld(service, jobId, now, alternateRouteRecordOf(now.input_data))
  }

  let started: { taskRef?: unknown; plannedCostUsd?: unknown } | undefined
  try {
    started = await service.start(routeId, sent.request, { jobId })
  } catch (err) {
    const created = createdOf(err)
    if (created === "unknown") {
      console.error(`[ALERT] job ${jobId}: alternate route ${routeId} start got no answer; a paid task may exist upstream (possible orphan paid task). Falling back to the default route.`)
    } else {
      console.warn(`[alternate-route] job ${jobId}: route ${routeId} refused the run before creating a task; falling back: ${errText(err)}`)
    }
    return fallBack(jobId, ALTERNATE_ROUTE_CLAIM_REF, claimedInput, { state: "fell-back", at: Date.now(), routeId, reason: created === "none" ? "start-refused" : "start-unanswered", fallback })
  }
  const taskRef = typeof started?.taskRef === "string" && started.taskRef.length > 0 ? started.taskRef : undefined
  if (!taskRef) {
    console.error(`[ALERT] job ${jobId}: alternate route ${routeId} start resolved without a task reference; a paid task may exist upstream (possible orphan paid task). Falling back to the default route.`)
    return fallBack(jobId, ALTERNATE_ROUTE_CLAIM_REF, claimedInput, { state: "fell-back", at: Date.now(), routeId, reason: "start-without-reference", fallback })
  }
  const plannedCostUsd = usd(started?.plannedCostUsd)
  const runningInput = withAlternateRouteRecord(row.input_data, { state: "running", at: Date.now(), routeId, taskRef, fallback })
  let save = await saveReference(jobId, taskRef, plannedCostUsd, runningInput)
  if (save === "error") save = await saveReference(jobId, taskRef, plannedCostUsd, runningInput)
  if (save === "not-live") return refuseNotLive(jobId, routeId, taskRef)
  const saved = save === "saved"
  if (!saved) {
    console.error(`[ALERT] job ${jobId}: alternate route ${routeId} task ${taskRef} is running but its reference could not be saved yet; retrying the save while it is read.`)
  }
  return pollToResult(service, {
    jobId,
    routeId,
    taskRef,
    held: saved ? alternateRouteReference(taskRef) : ALTERNATE_ROUTE_CLAIM_REF,
    inputData: saved ? runningInput : claimedInput,
    saved,
    plannedCostUsd,
    fallback,
    ...(saved ? {} : { unsaved: { runningInput } }),
  })
}

/** Whether a routing setting was ever saved here (cached settings; no row read). Unreadable settings count as saved. */
async function routingSettingSaved(): Promise<boolean> {
  try {
    const settings = await getAppSettings()
    return settingsReadFailed(settings) || Boolean(settings.video_route_policy)
  } catch {
    return true
  }
}

/**
 * The task reference could not be saved because the row no longer holds this
 * run's claim. An ended job is final (nothing to deliver to); a job something
 * else now holds (a recovery resent it) is left to that holder — never failed
 * from here under a task that may be running.
 */
async function refuseNotLive(jobId: string, routeId: string, taskRef: string): Promise<never> {
  console.error(`[ALERT] job ${jobId}: the job was ended or taken while alternate route ${routeId} started task ${taskRef}; the task is not read and the row is left as it is (possible orphan paid task).`)
  const now = await readJob(jobId)
  if (now?.status && LIVE_STATUSES.includes(now.status)) throw new AlternateRoutePendingError(PENDING_MESSAGE)
  throw new AlternateRouteJobEndedError("This run was ended while it was being started.")
}

/**
 * A task this run started but could never record: no recovery can read it, so
 * leaving the run "for later" would have the recovery send the default request
 * beside it. Final instead — the job fails and is refunded — with an alert.
 */
function unrecordedTaskError(jobId: string, taskRef: string, why: string): Error {
  console.error(`[ALERT] job ${jobId}: alternate route task ${taskRef} ${why}, and its reference was never saved; failing the job rather than sending the default request beside it (possible orphan paid task).`)
  return Object.assign(new Error("This video could not be finished, and it will not be retried."), { deterministic: true as const })
}

/**
 * The claim: a compare-and-set on a live row with no task id yet. Taken only
 * for a send the content check answered (`_checked`, which only the check
 * makes): nothing is claimed for a request that was not checked.
 */
async function claim(jobId: string, inputData: Record<string, unknown>, _checked: CheckedRouteSend<PluginAlternateRouteRequest>): Promise<"claimed" | "lost" | "error"> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .update({
        provider_kind: ALTERNATE_ROUTE_PROVIDER_KIND,
        provider_task_id: ALTERNATE_ROUTE_CLAIM_REF,
        provider_call_started_at: new Date().toISOString(),
        input_data: inputData,
      })
      .eq("id", jobId)
      .is("provider_task_id", null)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    if (error) {
      console.warn(`[alternate-route] job ${jobId}: claiming the job failed; taking the default route: ${error.message}`)
      return "error"
    }
    return Array.isArray(data) && data.length > 0 ? "claimed" : "lost"
  } catch (err) {
    console.warn(`[alternate-route] job ${jobId}: claiming the job failed; taking the default route: ${errText(err)}`)
    return "error"
  }
}

/**
 * A job that already holds a task id when the route is reached (a second run of
 * the lane in this process, or a lost claim): another kind's task is not this
 * module's (null — today's behaviour); this route's saved reference is read,
 * never started again; this route's claim with no reference may have a start
 * in flight, so it is left to the recovery.
 */
async function resumeHeld(
  service: PluginAlternateRoutesService,
  jobId: string,
  row: JobRead,
  record: AlternateRouteRecord | undefined,
  opts: { busyResendable?: true } = {},
): Promise<ProviderResult | SendDefault | null> {
  if (row.provider_kind !== ALTERNATE_ROUTE_PROVIDER_KIND) return null
  const taskRef = alternateRouteTaskRefOf(row.provider_task_id)
  // A routed record carries no saved default request (a routed run never falls back): only an
  // unrouted one needs it to be read on.
  if (!taskRef || !record?.routeId || (!record.routed && !record.fallback)) throw new AlternateRoutePendingError(PENDING_MESSAGE)
  console.warn(`[alternate-route] job ${jobId}: already started; reading task ${taskRef} instead of starting another`)
  return pollToResult(service, {
    ...(record.routed ? { routed: routedOf(row, jobId), send: record.send ?? 1, ...(opts.busyResendable ? { busyResendable: true as const } : {}) } : {}),
    jobId,
    routeId: record.routeId,
    taskRef,
    held: row.provider_task_id as string,
    inputData: row.input_data,
    saved: true,
    plannedCostUsd: undefined,
    ...(record.fallback ? { fallback: record.fallback } : {}),
  })
}

/**
 * The one way a run falls back: once the fallback is recorded, the default
 * request saved with the claim — as the content check answered it, when it
 * did (`defaultAfter`), else the runner's own (null).
 */
async function fallBack(
  jobId: string,
  held: string,
  inputData: Record<string, unknown> | null,
  record: AlternateRouteRecord,
): Promise<SendDefault | null> {
  if (await recordFallback(jobId, held, inputData, record)) {
    console.warn(`[alternate-route] job ${jobId}: taking the default route (${record.reason ?? "fallback"})`)
    return defaultAfter(record.fallback)
  }
  // Not recorded: the row moved (a recovery, a cancel) or the write failed. The
  // default request must not go out beside whatever holds the row now.
  console.warn(`[alternate-route] job ${jobId}: the fallback could not be recorded; leaving the run to the recovery`)
  throw new AlternateRoutePendingError(PENDING_MESSAGE)
}

interface Polling {
  jobId: string
  routeId: string
  taskRef: string
  /** The `provider_task_id` this run holds (the reference, or the claim when the save failed). */
  held: string
  inputData: Record<string, unknown> | null
  saved: boolean
  plannedCostUsd: number | undefined
  /**
   * The default request an unrouted run falls back to. A routed run at the
   * platform's price carries it too, for its retry on the default supplier
   * (taken by `runRoutedSend`, never here); one priced on the route has none.
   */
  fallback?: SavedDefaultRequest
  /** Set while the reference is not saved: the save is retried on every read. */
  unsaved?: { runningInput: Record<string, unknown> }
  /** An admin-routed run: an ended task fails the job (refunded), never falls back. */
  routed?: VideoRouteStamp
  /** Which send of the job the task belongs to (its route ledger row). */
  send?: number
  /** A routed run that starts its send again when the model is at capacity: a busy task raises `RouteBusyError`. */
  busyResendable?: true
}

function nextPollMs(polled: PluginAlternateRoutePoll | undefined): number {
  const asked = polled?.state === "running" ? polled.nextPollMs : undefined
  if (typeof asked !== "number" || !Number.isFinite(asked)) return ALTERNATE_ROUTE_POLL_MS
  return Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, asked))
}

async function pollToResult(service: PluginAlternateRoutesService, polling: Polling): Promise<ProviderResult | SendDefault | null> {
  let p = polling
  // A route-made draft's 4K finish: one window from its task's start, whichever
  // attempt reads (lib/route-finish-budget.ts); every other run: 20 minutes from now.
  const deadline = routedReadDeadline(p.routed, alternateRouteRecordOf(p.inputData)?.at, Date.now(), ALTERNATE_ROUTE_BUDGET_MS)
  let readFailures = 0
  let unreadableReads = 0
  let doneWithoutResultNoted = false
  /** Leave the run to the recovery — or, when the reference was never saved, end it (see `unrecordedTaskError`). */
  const leave = (why: string): Error =>
    p.unsaved ? unrecordedTaskError(p.jobId, p.taskRef, why) : new AlternateRoutePendingError(PENDING_MESSAGE)
  for (;;) {
    if (p.unsaved) {
      const save = await saveReference(p.jobId, p.taskRef, p.plannedCostUsd, p.unsaved.runningInput)
      if (save === "saved") {
        p = { ...p, held: alternateRouteReference(p.taskRef), inputData: p.unsaved.runningInput, saved: true, unsaved: undefined }
      } else if (save === "not-live") {
        return refuseNotLive(p.jobId, p.routeId, p.taskRef)
      }
    }
    // A cancel ends the job through the cancel path (refunded there).
    await throwIfJobCancelled()
    // A drain hands the job back once a re-pick can find the task.
    if (p.saved && isWorkerDraining()) throw new DrainAbortError()
    let polled: PluginAlternateRoutePoll | undefined
    try {
      polled = await service.poll(p.routeId, p.taskRef)
      readFailures = 0
    } catch (err) {
      readFailures++
      console.warn(`[alternate-route] job ${p.jobId}: status read ${readFailures} of task ${p.taskRef} failed: ${errText(err)}`)
      if (readFailures >= ALTERNATE_ROUTE_MAX_READ_FAILURES) throw leave("stopped answering")
    }
    if (polled?.state === "done") {
      const url = typeof polled.resultUrl === "string" && polled.resultUrl.length > 0 ? polled.resultUrl : undefined
      if (!url) {
        // `done` means charged: never fall back from it. Keep reading (the file
        // may yet appear); the recovery's age bound ends a run that never has one.
        if (!doneWithoutResultNoted) {
          doneWithoutResultNoted = true
          const record = alternateRouteRecordOf(p.inputData) ?? { state: "running" as const, at: Date.now(), routeId: p.routeId, taskRef: p.taskRef, ...(p.fallback ? { fallback: p.fallback } : {}), ...(p.routed ? { routed: true as const } : {}) }
          if (!p.saved || await noteDoneWithoutResult(p.jobId, p.held, p.inputData, record)) {
            console.error(`[ALERT] job ${p.jobId}: alternate route ${p.routeId} task ${p.taskRef} reads done without a result file (it was charged); not falling back, still reading.`)
          }
        }
        if (Date.now() >= deadline) throw leave("read done without a result file")
        await sleep(ALTERNATE_ROUTE_POLL_MS)
        continue
      }
      // Where a retry could follow it, the job's one decision is taken for the route before it
      // is delivered; a result read after the run was sent on the default supplier is dropped.
      if (p.routed) {
        const delivery = await claimRouteDelivery(p.jobId, p.held, p.inputData, "worker")
        if (delivery === "dropped") {
          lateRouteResultDropped(p.jobId, p.routeId, p.taskRef, usd(polled.providerCostUsd))
          // What the route billed for it is the platform's own cost: on its send's ledger row, never as a delivery.
          await recordDroppedRouteResult(p.jobId, p.send ?? 1, p.taskRef, polled, "worker")
        }
        if (delivery !== "deliver") throw new AlternateRoutePendingError(PENDING_MESSAGE)
      }
      const providerMs = usd(polled.providerMs)
      // (A platform-priced run's quote is a record only, often absent: never compared.)
      if (p.routed && p.routed.priceMode !== "platform" && polled.billedSec !== undefined && polled.billedSec > p.routed.quotedSec) {
        console.error(`[ALERT] job ${p.jobId}: route ${p.routeId} billed ${polled.billedSec}s for ${p.routed.model} (${p.routed.factorKey}); it quoted ${p.routed.quotedSec}s.`)
      }
      // A routed run's cost is the one the route REPORTED, recorded on its route
      // ledger (what its settlement charges): its verified bill, with what it
      // is (a money receipt, or billed seconds at the agreed rate). None reported
      // stays none — never the planned figure or an estimate, which would hide it.
      const reported = usd(polled.providerCostUsd)
      if (p.routed) await recordRouteTask(p.jobId, p.send ?? 1, p.taskRef, reported ?? null, "", usd(polled.estimatedCostUsd), routeCostBasisOf(polled), routeCompletedAtOf(polled))
      return {
        url,
        cost: p.routed ? verifiedReportedUsd(polled) : (reported ?? p.plannedCostUsd ?? null),
        ...(providerMs !== undefined ? { providerMs } : {}),
        routedVia: p.routeId,
      }
    }
    if (polled?.state === "failed" || polled?.state === "expired") {
      console.warn(`[alternate-route] job ${p.jobId}: task ${p.taskRef} ${polled.state}: ${redactProviderDetail(polled.message) ?? "(no words)"}`)
      // A task existed: a routed run is never started again, nor sent to the default route.
      // How it ended goes on the ledger (not billed), so its settlement never waits on it.
      // A model at capacity: the task was not billed, and the routed run starts the send again (its own ledger start).
      if (p.routed && p.busyResendable && polled.state === "failed" && isRouteBusy(polled)) throw new RouteBusyError(p.taskRef, p.send ?? 1, p.held)
      const refused = polled.state === "failed" && isRouteContentRefusal(polled)
      if (p.routed && (polled.state === "failed" || polled.state === "expired")) await recordRouteTaskOutcome(p.jobId, p.send ?? 1, "", p.taskRef, polled.state, refused ? contentRefusalDetail(polled.message) : undefined)
      if (p.routed && refused) throw routedContentRefusal(p.jobId, p.routed.model, polled.message)
      if (p.routed) throw withRetryTag(routedFailure(p.jobId, p.routed, `its task ${polled.state}`), { kind: polled.state, held: p.held })
      // (An unrouted run always carries its default request; one without it is left to the recovery, never resent blind.)
      if (!p.fallback) throw new AlternateRoutePendingError(PENDING_MESSAGE)
      return fallBack(p.jobId, p.held, p.inputData, { state: "fell-back", at: Date.now(), routeId: p.routeId, taskRef: p.taskRef, reason: polled.state, fallback: p.fallback })
    }
    if (polled?.state === "unreadable") {
      unreadableReads++
      if (unreadableReads >= ALTERNATE_ROUTE_MAX_UNREADABLE_READS || Date.now() >= deadline) {
        console.warn(`[alternate-route] job ${p.jobId}: task ${p.taskRef} cannot be read in this process; leaving it to the recovery`)
        throw leave("cannot be read in this process")
      }
      await sleep(ALTERNATE_ROUTE_POLL_MS)
      continue
    }
    unreadableReads = 0
    if (Date.now() >= deadline) throw leave("did not finish within the read budget")
    await sleep(nextPollMs(polled))
  }
}

// ── Admin-routed runs (docs/design/alternate-routes.md, "Routing per model") ──

/** What a person reads when a routed run fails: it was refunded, and nothing about where it ran. */
export const ROUTED_FAILURE_MESSAGE = "This video couldn't be generated. Your credits have been returned."

/**
 * The final error of a routed run: the job fails and is refunded through the
 * worker's normal path (deterministic: never retried by the queue, never sent
 * to the default route). Counted toward the model's failure alert.
 */
function routedFailure(jobId: string, stamp: VideoRouteStamp, why: string): Error {
  console.warn(`[alternate-route] job ${jobId}: routed ${stamp.model} run failed: ${why}`)
  void noteRouteFailure(stamp.model)
  // Only the platform's own words travel with the error: the route's text stays in the admin logs.
  return Object.assign(new Error(ROUTED_FAILURE_MESSAGE), { deterministic: true as const, routedFailure: true as const })
}

/**
 * The final error of a routed run the route refused for its CONTENT
 * (`code: "content_refused"`): the platform's own content-refusal sentence,
 * class and hint (lib/routed-content-refusal.ts), final and refunded like any
 * routed failure. The person's content, not a fault of the route: never
 * counted toward the model's failure alert. The route's words go to this one
 * log line (redacted) and the route's ledger, never to the job's answers.
 */
function routedContentRefusal(jobId: string, model: string, words: string): RoutedContentRefusalError {
  console.warn(`[alternate-route] job ${jobId}: routed ${model} run refused for its content: ${redactProviderDetail(words) ?? "(no words)"}`)
  return new RoutedContentRefusalError(words)
}

/** What the route's ledger keeps of a content refusal (admin-only): the code and the route's words, redacted. */
function contentRefusalDetail(words: string): Record<string, unknown> {
  return { refusal: { code: ROUTE_CONTENT_REFUSED_CODE, words: redactProviderDetail(words) ?? "" } }
}

/**
 * The job's row for the routing decision; a read that FAILED is not "no
 * decision" — the run is left for a re-pick (`AlternateRoutePendingError`),
 * never sent to the default upstream on a guess.
 */
async function readJobStrict(jobId: string): Promise<JobRead | null> {
  // trash-read: a run's own lifecycle — what the job holds right now, deleted or not.
  const { data, error } = await supabase
    .from("jobs")
    .select("status, parent_job_id, provider_kind, provider_task_id, input_data")
    .eq("id", jobId)
    .maybeSingle()
  if (error) {
    console.warn(`[alternate-route] job ${jobId}: reading the job failed; leaving the run for a re-pick: ${error.message}`)
    throw new AlternateRoutePendingError(PENDING_MESSAGE)
  }
  return (data as JobRead | null) ?? null
}

function routedOf(row: JobRead, jobId: string): VideoRouteStamp | undefined {
  if (foreignVideoRouteStamp(row.input_data)) throw new AlternateRoutePendingError(PENDING_MESSAGE)
  const stamp = videoRouteStampOf(row.input_data, jobId)
  if (row.input_data?.[VIDEO_ROUTE_STAMP_KEY] !== undefined && !stamp) throw new AlternateRouteJobEndedError("The video routing decision could not be verified.")
  return stamp
}

/** The measured lengths of the request's reference clips, from the job's own probe, when they cover every clip. */
function measuredReferenceSec(input: Record<string, unknown> | null, clips: number): number[] | undefined {
  const raw = input?.refVideoDurationsSec
  if (!Array.isArray(raw) || clips === 0) return undefined
  const sec = raw.filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d > 0)
  return sec.length === clips ? sec : undefined
}

/** The measured lengths of the clips a run sends, or undefined when any cannot be read. */
async function measuredSentSec(urls: readonly string[], provider: string): Promise<number[] | undefined> {
  if (urls.length === 0) return undefined
  try {
    const probed = await probeRefVideoDurations({ provider, referenceVideoUrls: urls })
    return probed.length === urls.length && probed.every((d) => Number.isFinite(d) && d > 0) ? probed : undefined
  } catch {
    return undefined
  }
}

/** Saves a routed run's next start attempt on its claim (a compare-and-set on the claim it holds). */
async function recordAttempt(jobId: string, inputData: Record<string, unknown>): Promise<boolean> {
  try {
    const { data } = await supabase
      .from("jobs")
      .update({ input_data: inputData })
      .eq("id", jobId)
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", ALTERNATE_ROUTE_CLAIM_REF)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    return Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}

/**
 * Runs a job the admin routed, by its stored decision. Never consults
 * `accepts` again and never falls back:
 *   - a job already holding this route's task is read, never started again;
 *   - a claim with no reference (a start may be in flight) is left to the recovery;
 *   - a `start` refused before anything was created (`created: "none"`, an
 *     empty account included) is retried ONCE — the attempt is recorded on the
 *     claim first, so a re-pick never makes a third;
 *   - a second refusal, an unanswered start (a task may exist: never resent),
 *     or a task that failed after it existed fails the job, refunded.
 */
/**
 * One send of a routed job. A later send of the same job (`routeJob.send`:
 * text-to-video's rewrite after a refusal, voiced video's plain clip after its
 * voice chain failed) runs on the SAME route, freshly quoted, once the earlier
 * send's task ended in failure. A failure is recorded on the job's route
 * record with its send number, so a later send knows the earlier one is over.
 */
async function runRoutedSend(service: PluginAlternateRoutesService, run: AlternateRouteRun, row: JobRead, stamp: VideoRouteStamp): Promise<ProviderResult | SendDefault | null> {
  const { jobId, jobType } = run.reconcileOpts!.routeJob!
  const send = run.reconcileOpts?.routeJob?.send ?? 1
  let current = row
  let requote = false
  const record = alternateRouteRecordOf(row.input_data)
  if (row.provider_task_id && record?.routed && send > (record.send ?? 1)) {
    // A later send is its own start (its own ledger key), decided by what the
    // earlier send left: a task that existed and ended (failed, or delivered a
    // clip its lane could not finish) frees the job for the next start; a start
    // that got no answer (no task reference) is final — never resent.
    const earlier = record.send ?? 1
    let ledger: Awaited<ReturnType<typeof readRouteLedger>>
    try {
      ledger = await readRouteLedger(jobId)
    } catch {
      throw new AlternateRoutePendingError(PENDING_MESSAGE)
    }
    const earlierEnded = record.state === "failed" || ledger.tasks.some((t) => t.send === earlier)
    if (record.reason === "start-unanswered") throw routedFailure(jobId, stamp, `send ${earlier}'s start got no answer; a later send is never started beside it`)
    if (!earlierEnded) throw new AlternateRoutePendingError(PENDING_MESSAGE)
    const freed = await freeForNextSend(jobId, row.provider_task_id, row.input_data)
    if (!freed) throw new AlternateRoutePendingError(PENDING_MESSAGE)
    current = { ...row, provider_kind: "pre-task", provider_task_id: null, input_data: freed }
    requote = true
  }
  try {
    return await runRouted(service, run, current, stamp, undefined, { send, requote })
  } catch (err) {
    if ((err as { routedFailure?: unknown } | null)?.routedFailure === true) {
      // The route accepted the run and ended it for a reason of its own: sent once on the default
      // supplier where the retry runs (the job's one decision, `retryRoutedRunOnDefault`).
      const tag = retryTagOf(err)
      if (tag) {
        const answer = await retryRoutedRunOnDefault({ jobId, jobType, inputData: row.input_data, held: tag.held, kind: tag.kind, by: { where: "worker" } })
        // The lane sends it next: the request saved with the claim, as the content check answered it.
        if (answer.retry === true) return defaultAfter(answer.fallback)
        // Another process took the job's one retry: the job is that retry's.
        if (answer.retry === "taken" && answer.decision === "retried-on-default") throw new AlternateRoutePendingError(PENDING_MESSAGE)
        // A delivery claimed for this send that never finished, its task now ended: as before (below).
      }
      const reason = (err as { startUnanswered?: unknown }).startUnanswered === true
        ? "start-unanswered"
        : err instanceof RoutedContentRefusalError ? ROUTE_CONTENT_REFUSED_CODE
        : (err as { routeBusy?: unknown }).routeBusy === true ? ROUTE_BUSY_CODE : undefined
      await noteSendFailed(jobId, send, reason)
    }
    throw err
  }
}

/** Clears the job's failed earlier send (a compare-and-set on the task it held) so the next send can start. The new input, or null when the row moved. */
async function freeForNextSend(jobId: string, held: string, inputData: Record<string, unknown> | null): Promise<Record<string, unknown> | null> {
  try {
    const { data } = await supabase
      .from("jobs")
      // Restamped as `recordFallback` does: back on the sentinel, the row's worker
      // is the one that freed it, alive now — an old stamp would read as a dead
      // send to the resume and as stale to the sweep (decided 2026-12-09).
      .update({ provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: new Date().toISOString() })
      .eq("id", jobId)
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", held)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    return Array.isArray(data) && data.length > 0 ? (inputData ?? {}) : null
  } catch {
    return null
  }
}

/** Records on the job's route record that send `send` failed (best effort: a later send reads it). */
async function noteSendFailed(jobId: string, send: number, reason?: string): Promise<void> {
  try {
    const now = await readJob(jobId)
    if (!now || now.provider_kind !== ALTERNATE_ROUTE_PROVIDER_KIND || !now.provider_task_id) return
    const record = alternateRouteRecordOf(now.input_data)
    if (!record) return
    await supabase
      .from("jobs")
      .update({ input_data: withAlternateRouteRecord(now.input_data, { ...record, state: "failed", at: Date.now(), send, ...(reason ? { reason } : {}) }) })
      .eq("id", jobId)
      .eq("provider_task_id", now.provider_task_id)
      .select("id")
  } catch {
    // The next send then reads the task it held and fails the same way: no second start.
  }
}

/**
 * One routed send, started again while its model is at capacity: a task the
 * route ended busy (`RouteBusyError`, never billed) has its ledger start
 * withdrawn and the job freed, and after a wait the same send starts again —
 * at most `ROUTE_BUSY_RESENDS` times, counted on the job's route record so a
 * re-pick never adds tries. Still busy after the last: the job fails with
 * `ROUTED_BUSY_MESSAGE`, refunded. A platform-priced run that waits for room
 * (`waitSec` on its decision) also takes a start the route refused before any
 * task existed as no room, and starts again until its wait is over instead.
 */
async function runRouted(
  service: PluginAlternateRoutesService,
  run: AlternateRouteRun,
  row: JobRead,
  stamp: VideoRouteStamp,
  /** A request built by its lane instead of from a prepared body (a draft finalize). */
  prepared?: PluginAlternateRouteRequest,
  /** Which send of the job this is, and whether it is quoted afresh (a later send). */
  sendOf: { send: number; requote: boolean } = { send: 1, requote: false },
): Promise<ProviderResult> {
  const { jobId } = run.reconcileOpts!.routeJob!
  // The send's content-check verdict: every turn of this loop sends what the first one was answered.
  const checked: RouteSendMemo<PluginAlternateRouteRequest> = {}
  let current = row
  for (;;) {
    try {
      return await runRoutedOnce(service, run, current, stamp, prepared, sendOf, checked)
    } catch (err) {
      if (!(err instanceof RouteBusyError)) throw err
      current = await afterBusyTask(jobId, stamp, err)
    }
  }
}

/** The job freed for its next try after a busy task, once the wait is over; throws the busy failure when no try is left. */
async function afterBusyTask(jobId: string, stamp: VideoRouteStamp, busy: RouteBusyError): Promise<JobRead> {
  const now = await readJob(jobId)
  const record = now ? alternateRouteRecordOf(now.input_data) : undefined
  const sameSend = record?.send === busy.send
  const done = sameSend ? (record?.busyResends ?? 0) : 0
  // A run that waits for room: until its wait is over, from the first time this send found none (kept on the record).
  const waitUntil = stamp.waitSec !== undefined ? ((sameSend ? record?.waitUntil : undefined) ?? Date.now() + stamp.waitSec * 1000) : undefined
  const final = async (why: string): Promise<never> => {
    // A refused start created no task: its start is withdrawn, so nothing waits on it. A busy task is recorded failed.
    if (busy.startRefused) await withdrawRouteStart(jobId, busy.send)
    else await recordRouteTaskOutcome(jobId, busy.send, "", busy.taskRef, "failed", { busy: true, tries: done + 1 })
    throw withRetryTag(routedBusyFailure(jobId, stamp, why), { kind: "busy", held: busy.held })
  }
  const triesLeft = waitUntil === undefined ? done < ROUTE_BUSY_RESENDS : Date.now() < waitUntil
  if (!now || !triesLeft) return final(waitUntil === undefined ? `the model was at capacity on ${done + 1} tries` : `the route had no room within its ${stamp.waitSec} s wait (${done + 1} tries)`)
  // The busy task was never billed: its start is withdrawn so the next try records its own.
  if (!(await withdrawRouteStart(jobId, busy.send))) return final("its start could not be withdrawn for another try")
  const freedInput = withAlternateRouteRecord(now.input_data, {
    state: "failed", at: Date.now(), routeId: stamp.routeId, ...(busy.taskRef ? { taskRef: busy.taskRef } : {}), routed: true, send: busy.send, reason: ROUTE_BUSY_CODE, busyResends: done + 1,
    ...(waitUntil !== undefined ? { waitUntil } : {}),
  })
  if (!(await freeBusyTask(jobId, busy.held, freedInput))) throw new AlternateRoutePendingError(PENDING_MESSAGE)
  const step = routeBusyBackoffMs[done] ?? routeBusyBackoffMs[routeBusyBackoffMs.length - 1] ?? 0
  const waitMs = waitUntil === undefined ? step : Math.min(step, Math.max(0, waitUntil - Date.now()))
  const what = busy.startRefused ? `the start of send ${busy.send} was refused with no task created` : `task ${busy.taskRef} found the model at capacity`
  const tries = waitUntil === undefined ? `try ${done + 2} of ${ROUTE_BUSY_RESENDS + 1}` : `try ${done + 2}, waiting until ${new Date(waitUntil).toISOString()}`
  console.warn(`[alternate-route] job ${jobId}: routed ${stamp.model}: ${what}; starting send ${busy.send} again in ${Math.round(waitMs / 1000)} s (${tries})`)
  await waitForBusyResend(waitMs)
  const next = await readJobStrict(jobId)
  if (!next) throw new AlternateRoutePendingError(PENDING_MESSAGE)
  return next
}

/** The waits before each busy resend (a test shortens them). */
let routeBusyBackoffMs: readonly number[] = ROUTE_BUSY_BACKOFF_MS

/** Test-only: the waits before each busy resend. */
export function _setRouteBusyBackoffForTests(ms: readonly number[] | null): void {
  routeBusyBackoffMs = ms ?? ROUTE_BUSY_BACKOFF_MS
}

/** Waits for a busy resend in short steps: a cancel ends the job, a drain hands it back (it holds no task now). */
async function waitForBusyResend(ms: number): Promise<void> {
  const until = Date.now() + ms
  for (;;) {
    await throwIfJobCancelled()
    if (isWorkerDraining()) throw new DrainAbortError()
    const left = until - Date.now()
    if (left <= 0) return
    await sleep(Math.min(left, 5_000))
  }
}

/** Clears the job's busy task (a compare-and-set on the task it held) so the send can start again. */
async function freeBusyTask(jobId: string, held: string, inputData: Record<string, unknown>): Promise<boolean> {
  try {
    const { data } = await supabase
      .from("jobs")
      // Restamped as `recordFallback` does (see freeForNextSend).
      .update({ provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: new Date().toISOString(), input_data: inputData })
      .eq("id", jobId)
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", held)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    return Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}

/** The final error of a routed run whose model stayed at capacity: refunded, and it says to try again later. Counted toward the model's failure alert. */
function routedBusyFailure(jobId: string, stamp: VideoRouteStamp, why: string): Error {
  console.warn(`[alternate-route] job ${jobId}: routed ${stamp.model} run failed: ${why}`)
  void noteRouteFailure(stamp.model)
  return Object.assign(new Error(ROUTED_BUSY_MESSAGE), { deterministic: true as const, routedFailure: true as const, routeBusy: true as const })
}

// ── The retry on the default supplier ──
//
// A routed run charged at the PLATFORM's price (`priceMode: "platform"`) is held,
// charged and refunded exactly as a default-provider job (`stampSettlesOnRoute`).
// When the route accepted it and then ended it with no result, for a reason of
// the route's own (a `RoutedRetryKind`), and the environment's switch lists the
// run's own environment (`videoRouteRetryHere`, lib/video-route-retry.ts), the
// run is sent ONCE on the default supplier: the default request saved with its
// claim, under the same job and the same hold. Never for a content refusal (by
// the route or by the content check), a cancel, a request the route cannot carry,
// or a run charged at the route's own price: those end as they always did. The
// switch off, every case ends as it always did.

/**
 * `input_data` key of a routed send's ONE decision once its route has answered:
 * sent once more on the default supplier (`retried-on-default`), or delivered by
 * the route (`delivered-by-route`). Written only by a compare-and-set on the
 * decision the writer read (none, or an earlier send's delivery: a later send of
 * the job decides again), so of every process acting on the job, one decides
 * each send: a job is retried at most once, ever (after a retry nothing is
 * decided again, and the route never gets the job again), and a route result
 * read after its retry was taken is never delivered. A server-only key (`__`):
 * dropped from every caller body and from what a job's owner reads
 * (lib/server-only-keys.ts).
 */
export const ROUTED_RETRY_KEY = "__videoRouteRetried"

/** The decision's column, and its own id's (`attempt`), as filters name them: typed, so a renamed key fails to compile. */
const DECISION_COLUMN: `input_data->${typeof ROUTED_RETRY_KEY}` = "input_data->__videoRouteRetried"
const DECISION_ATTEMPT_COLUMN: `input_data->${typeof ROUTED_RETRY_KEY}->>attempt` = "input_data->__videoRouteRetried->>attempt"


/** Why a routed run is sent on the default supplier: the route accepted it, then ended it with no result, for a reason of its own. */
export type RoutedRetryKind = "start-refused" | "start-unanswered" | "failed" | "expired" | "busy"

const RETRY_KINDS: ReadonlySet<string> = new Set<RoutedRetryKind>(["start-refused", "start-unanswered", "failed", "expired", "busy"])

/** The job's one decision after its route answered ({@link ROUTED_RETRY_KEY}). */
export interface RoutedRetryRecord {
  readonly outcome: "retried-on-default" | "delivered-by-route"
  readonly at: number
  /** The job it was written for: a copy on another job's input is not that job's decision. */
  readonly jobId: string
  /** The environment whose process wrote it. */
  readonly env: string
  readonly by: "worker" | "recovery"
  /** The writer's own id for this write, so a write whose answer was lost is still known as its own. */
  readonly attempt: string
  /** Which send of the job it is about. */
  readonly send: number
  readonly routeId?: string
  /** With `retried-on-default`: why the route's run ended. */
  readonly reason?: RoutedRetryKind
}

/** Job `jobId`'s decision ({@link ROUTED_RETRY_KEY}), or undefined when it has none (or another job's). */
export function routedRetryOf(inputData: unknown, jobId: string): RoutedRetryRecord | undefined {
  const raw = (inputData as Record<string, unknown> | null | undefined)?.[ROUTED_RETRY_KEY]
  if (typeof raw !== "object" || raw === null) return undefined
  const r = raw as Record<string, unknown>
  if (r.jobId !== jobId || (r.outcome !== "retried-on-default" && r.outcome !== "delivered-by-route")) return undefined
  return {
    outcome: r.outcome,
    at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0,
    jobId,
    env: typeof r.env === "string" ? r.env : "",
    by: r.by === "recovery" ? "recovery" : "worker",
    attempt: typeof r.attempt === "string" ? r.attempt : "",
    send: typeof r.send === "number" && Number.isInteger(r.send) && r.send > 0 ? r.send : 1,
    ...(typeof r.routeId === "string" && r.routeId ? { routeId: r.routeId } : {}),
    ...(typeof r.reason === "string" && RETRY_KINDS.has(r.reason) ? { reason: r.reason as RoutedRetryKind } : {}),
  }
}

/**
 * What the job's decision leaves to send `send`:
 *   - `taken: "retried"`: the job's one retry was taken (by any send): nothing
 *     is decided again, and a route result is never delivered;
 *   - `taken: "delivered"`: this send (or a later one) was delivered by the route;
 *   - `open`: this send is undecided. `replaces` is an earlier send's delivery
 *     the decision writes over (its compare-and-set requires exactly that one).
 */
type SendDecision = { readonly taken: "retried" | "delivered" } | { readonly open: true; readonly replaces?: RoutedRetryRecord }

function decisionFor(inputData: unknown, jobId: string, send: number): SendDecision {
  const decided = routedRetryOf(inputData, jobId)
  if (!decided) return { open: true }
  if (decided.outcome === "retried-on-default") return { taken: "retried" }
  return decided.send >= send ? { taken: "delivered" } : { open: true, replaces: decided }
}

/** Reads the job, never throwing: a read that fails is no answer (null). */
async function readJobQuiet(jobId: string): Promise<JobRead | null> {
  try {
    return await readJob(jobId)
  } catch (err) {
    console.warn(`[alternate-route] job ${jobId}: reading the job failed: ${errText(err)}`)
    return null
  }
}

/** What a send's decision writes with it (`writeDecision`). */
type DecisionWrite =
  /** The worker's retry: its lane sends the default request next. */
  | { readonly kind: "retry-worker"; readonly input: Record<string, unknown> }
  /** The recovery's retry, under its resend token. */
  | { readonly kind: "retry-recovery"; readonly input: Record<string, unknown>; readonly token: string }
  /** The route's delivery: the decision only. */
  | { readonly kind: "delivery"; readonly input: Record<string, unknown> }

/**
 * The one write of a send's decision: a compare-and-set on the row as the
 * writer read it — this route's kind holding `held`, a live status, and the
 * decision it read (none, or the earlier send's it replaces). True when it landed.
 */
async function writeDecision(jobId: string, held: string, replaces: RoutedRetryRecord | undefined, write: DecisionWrite): Promise<boolean> {
  try {
    const update = write.kind === "retry-worker"
      ? supabase.from("jobs").update({
        // Back on the pickup kind, restamped, as `recordFallback` writes it: the lane's
        // default send takes it from here (its gate, its send mark, its task id), and
        // until that send is marked a cancel can still take the job (the stop rule).
        provider_kind: "pre-task",
        provider_task_id: null,
        provider_call_started_at: new Date().toISOString(),
        input_data: write.input,
        // A planned figure saved with the route's reference is not the default supplier's.
        ...(await jobCostColumns(null)),
      })
      : write.kind === "retry-recovery"
        // The recovery's resend claim, as its resend of an unrouted run writes it: from now
        // on every compare-and-set keyed on the task id held before misses.
        //
        // A user's cancel is refused from here on (as it was before, while the row held the
        // route's task): the token is a task id, and any task id is a paid call out (the stop
        // rule, lib/stop-rule.ts), so the cancel answers in flight and the run goes on — one
        // default send, delivered and charged. The row is NOT released (to `pre-task`, no task
        // id) so that a cancel could take it: the recovery acts on a row its worker left, and
        // that job's queue entry can still be re-picked (a stalled job); a re-pick that found
        // the row released, with this retry's decision on it, would send the default request
        // itself beside this one. The token keeps that re-pick waiting (`takeAlternateRoute`)
        // until the default task is on the row. Pinned step by step:
        // lib/reconcile/__tests__/alternate-route-retry-cancel.test.ts.
        ? supabase.from("jobs").update({ provider_task_id: write.token, input_data: write.input })
        : supabase.from("jobs").update({ input_data: write.input })
    const onHeldTask = update
      .eq("id", jobId)
      .eq("provider_kind", ALTERNATE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", held)
      .in("status", [...LIVE_STATUSES])
    // A retry lands only on a run nobody asked to stop: a stop between the caller's read and this write makes it miss.
    const live = write.kind === "delivery" ? onHeldTask : onHeldTask.is("stop_requested_at", null)
    const undecided = replaces ? live.eq(DECISION_ATTEMPT_COLUMN, replaces.attempt) : live.is(DECISION_COLUMN, null)
    const { data, error } = await undecided.select("id")
    if (error) {
      console.warn(`[alternate-route] job ${jobId}: recording the route's decision failed: ${error.message}`)
      return false
    }
    return Array.isArray(data) && data.length > 0
  } catch (err) {
    console.warn(`[alternate-route] job ${jobId}: recording the route's decision failed: ${errText(err)}`)
    return false
  }
}

/**
 * The lanes whose routed run the RECOVERY can deliver from the default
 * supplier (`finalizeRecoveredMedia` delivers a generation as it is). Every
 * other lane finishes its provider's clip in its own handler (an extend
 * stitches it, a voiced video lays its voice on it), so only its worker retries
 * it: the recovery ends such a run as it always did.
 */
export const ROUTED_RECOVERY_DELIVERS_JOB_TYPES: ReadonlySet<string> = new Set(["image-to-video", "text-to-video"])

/** The retry a routed failure carries: why the route ended the run, and the task id the row held then. Set where the error is made. */
interface RetryTag {
  readonly kind: RoutedRetryKind
  readonly held: string
}

function withRetryTag<E extends Error>(err: E, tag: RetryTag): E {
  return Object.assign(err, { retryOnDefault: tag })
}

function retryTagOf(err: unknown): RetryTag | undefined {
  const tag = (err as { retryOnDefault?: unknown } | null)?.retryOnDefault as Partial<RetryTag> | undefined
  return tag && typeof tag.kind === "string" && RETRY_KINDS.has(tag.kind) && typeof tag.held === "string" ? (tag as RetryTag) : undefined
}

/** A run charged at the platform's price, decided in this environment: the only runs a retry is ever asked about. */
function platformStampHere(inputData: Record<string, unknown> | null, jobId: string): VideoRouteStamp | undefined {
  const stamp = videoRouteStampOf(inputData, jobId)
  return stamp?.priceMode === "platform" && stamp.env === getRuntimeEnv() ? stamp : undefined
}

export interface RoutedRetryAsk {
  readonly jobId: string
  readonly jobType: string | null
  /** The job's input as the caller read it: its signed decision says whether a retry may ever apply. */
  readonly inputData: Record<string, unknown> | null
  /** The task id the caller holds (the route's claim or reference): the retry lands only while the row still holds it. */
  readonly held: string
  readonly kind: RoutedRetryKind
  /**
   * Who sends the default request. The worker: its lane sends it next, so the
   * row goes back to the pickup kind with no task id (a cancel can still take
   * it until the lane marks its send). The recovery: under its resend token
   * (`alt:resending:<uuid>`), as its resend of an unrouted run is.
   */
  readonly by: { readonly where: "worker" } | { readonly where: "recovery"; readonly token: string }
}

export type RoutedRetryAnswer =
  /** Not a run the retry is for, the switch is off here, or the person asked the run to stop: the run ends as it always did. */
  | { readonly retry: false }
  /**
   * The send's one decision was taken already, and which:
   *   - `retried-on-default`: the job's retry (any process's): the caller writes
   *     nothing and leaves the job to it;
   *   - `delivered-by-route`: this send's result was claimed for delivery, and
   *     the delivery never finished (its task now reads ended): the caller ends
   *     the run as it always did — failed and refunded, only while the row still
   *     holds the task (`held`) — so the hold is never left behind.
   */
  | { readonly retry: "taken"; readonly decision: RoutedRetryRecord["outcome"] }
  /** The retry is this caller's: send `fallback` once on the default supplier. `input` is what the row now holds. */
  | { readonly retry: true; readonly fallback: SavedDefaultRequest; readonly input: Record<string, unknown> }

/**
 * THE retry decision of a routed run, for both places a routed run can end:
 * the worker (`runRoutedSend`) and the recovery (lib/reconcile/alternate-route.ts).
 * Asked only after the route ended a send with no result (`ask.kind`). Takes the
 * send's one decision with ONE compare-and-set on the row as the caller holds it
 * — this route's kind and task id, a live status, and the decision it read
 * (`writeDecision`) — so of every process acting on the job, at most one retries
 * it, once. Writes no credit: the hold stays as it is, and the run is charged or
 * refunded at its end as any default-provider run is.
 *
 * A decision already taken is read first, whatever the switch says now: the job
 * is its retry's, never failed beside it; or its send was claimed for the
 * route's delivery, never retried after it ("taken", naming which). A run the
 * person asked to stop (`stop_requested_at`) is never retried: it ends as
 * before, and the retry's write misses a stop that lands after this read.
 */
export async function retryRoutedRunOnDefault(ask: RoutedRetryAsk): Promise<RoutedRetryAnswer> {
  const { jobId } = ask
  if (!RETRY_KINDS.has(ask.kind) || !platformStampHere(ask.inputData, jobId)) return { retry: false }
  // A model served only by a route is never sent to a default provider (lib/route-only-models.ts, `routed-retry-on-default`).
  if (hasNoDefaultProvider(platformStampHere(ask.inputData, jobId)?.model)) return { retry: false }
  if (ask.by.where === "recovery" && !ROUTED_RECOVERY_DELIVERS_JOB_TYPES.has(ask.jobType ?? "")) return { retry: false }
  const row = await readJobQuiet(jobId)
  if (!row) return { retry: false }
  const record = alternateRouteRecordOf(row.input_data)
  const send = record?.send ?? 1
  const decision = decisionFor(row.input_data, jobId, send)
  if ("taken" in decision) return takenAnswer(decision.taken)
  // A run the person asked to stop is not sent again: it ends as it always did.
  if (row.stop_requested_at) return { retry: false }
  // The environment's switch, read through the kept settings: off (no row), the run ends as it always did.
  if (!(await videoRouteRetryHere())) return { retry: false }
  if (row.provider_kind !== ALTERNATE_ROUTE_PROVIDER_KIND || row.provider_task_id !== ask.held || !row.status || !LIVE_STATUSES.includes(row.status)) return { retry: false }
  const fallback = record?.fallback
  if (record?.routed !== true || !fallback || (record.env !== undefined && record.env !== getRuntimeEnv())) return { retry: false }
  const stamp = platformStampHere(row.input_data, jobId)
  if (!stamp) return { retry: false }

  const attempt = randomUUID()
  const taskRef = alternateRouteTaskRefOf(ask.held) ?? record.taskRef
  const mark: RoutedRetryRecord = { outcome: "retried-on-default", at: Date.now(), jobId, env: getRuntimeEnv(), by: ask.by.where, attempt, send, routeId: stamp.routeId, reason: ask.kind }
  const routeRecord: AlternateRouteRecord = {
    state: ask.by.where === "worker" ? "fell-back" : "resubmitting",
    at: Date.now(),
    routeId: stamp.routeId,
    ...(taskRef ? { taskRef } : {}),
    reason: ask.kind,
    routed: true,
    send,
    fallback,
  }
  const input: Record<string, unknown> = { ...withAlternateRouteRecord(row.input_data, routeRecord), [ROUTED_RETRY_KEY]: mark }
  const write: DecisionWrite = ask.by.where === "worker" ? { kind: "retry-worker", input } : { kind: "retry-recovery", input, token: ask.by.token }
  if (await writeDecision(jobId, ask.held, decision.replaces, write)) {
    console.warn(`[alternate-route] job ${jobId}: routed ${stamp.model} send ${send} ended (${ask.kind}); sending it once on the default supplier (${ask.by.where})`)
    return { retry: true, fallback, input }
  }
  // Not written, or its answer lost: what the row holds now says whose decision it is.
  const now = await readJobQuiet(jobId)
  if (routedRetryOf(now?.input_data, jobId)?.attempt === attempt && now?.input_data) return { retry: true, fallback, input: now.input_data }
  const after = decisionFor(now?.input_data, jobId, send)
  if ("taken" in after) return takenAnswer(after.taken)
  return { retry: false }
}

function takenAnswer(taken: "retried" | "delivered"): RoutedRetryAnswer {
  return { retry: "taken", decision: taken === "retried" ? "retried-on-default" : "delivered-by-route" }
}

/**
 * Before a routed send's route result is delivered (the worker's read, or the
 * recovery's): where a retry could follow it, the send's one decision is taken
 * for the route first, by the same compare-and-set the retry needs, so no retry
 * can follow a delivery, and no delivery a retry.
 *   - "deliver": deliver it, as before — a run no retry is for (charged at the
 *     route's price, or saving no default request), the switch off here, or a
 *     decision for the route already taken;
 *   - "dropped": the job was sent on the default supplier first. This result is
 *     a late one: never delivered, never charged to the person (the route may
 *     bill for it: that cost is the platform's). The caller raises the alert;
 *   - "unknown": the decision could not be written or read: delivered by a
 *     later read, never now.
 * A retry already taken is read first, whatever the switch says now.
 */
export async function claimRouteDelivery(
  jobId: string,
  held: string,
  inputData: Record<string, unknown> | null,
  by: "worker" | "recovery",
): Promise<"deliver" | "dropped" | "unknown"> {
  const stamp = platformStampHere(inputData, jobId)
  if (!stamp) return "deliver"
  const row = await readJobQuiet(jobId)
  if (!row) return (await videoRouteRetryHere()) ? "unknown" : "deliver"
  const record = alternateRouteRecordOf(row.input_data)
  const send = record?.send ?? 1
  const decision = decisionFor(row.input_data, jobId, send)
  if ("taken" in decision) return decision.taken === "retried" ? "dropped" : "deliver"
  // A send that saved no default request (no retry can follow it), a row that moved on
  // with no decision (it ended, or holds another task), or the switch off here: as before.
  if (!record?.fallback || row.provider_kind !== ALTERNATE_ROUTE_PROVIDER_KIND || row.provider_task_id !== held) return "deliver"
  if (!(await videoRouteRetryHere())) return "deliver"
  const mark: RoutedRetryRecord = { outcome: "delivered-by-route", at: Date.now(), jobId, env: getRuntimeEnv(), by, attempt: randomUUID(), send, routeId: stamp.routeId }
  if (await writeDecision(jobId, held, decision.replaces, { kind: "delivery", input: { ...(row.input_data ?? {}), [ROUTED_RETRY_KEY]: mark } })) return "deliver"
  const now = await readJobQuiet(jobId)
  if (!now) return "unknown"
  const after = decisionFor(now.input_data, jobId, send)
  if ("taken" in after) return after.taken === "retried" ? "dropped" : "deliver"
  // Still held, live, and undecided: the write itself failed. A retry could still land, so not now.
  if (now.provider_kind === ALTERNATE_ROUTE_PROVIDER_KIND && now.provider_task_id === held && now.status && LIVE_STATUSES.includes(now.status)) return "unknown"
  return "deliver"
}

/** The alert of a route result read after its run was sent on the default supplier: dropped, never delivered or charged. */
function lateRouteResultDropped(jobId: string, routeId: string, taskRef: string, reportedUsd: number | undefined): void {
  console.error(`[ALERT] job ${jobId}: alternate route ${routeId} task ${taskRef} delivered after the run was sent on the default supplier; its late result is dropped, never delivered or charged to the person${reportedUsd !== undefined ? ` (the route reported ${reportedUsd.toFixed(4)} USD for it, a cost of the platform's)` : ""}.`)
}

async function runRoutedOnce(
  service: PluginAlternateRoutesService,
  run: AlternateRouteRun,
  row: JobRead,
  stamp: VideoRouteStamp,
  /** A request built by its lane instead of from a prepared body (a draft finalize). */
  prepared?: PluginAlternateRouteRequest,
  /** Which send of the job this is, and whether it is quoted afresh (a later send). */
  sendOf: { send: number; requote: boolean } = { send: 1, requote: false },
  /** The send's content-check verdict, kept by its loop (`runRouted`). */
  checked: RouteSendMemo<PluginAlternateRouteRequest> = {},
): Promise<ProviderResult> {
  const { jobId, jobType } = run.reconcileOpts!.routeJob!
  // Priced at the platform's own price, before any claim of this send and with no
  // task of the route's: a send the route cannot take as decided goes to the
  // default provider, at that same price (as a later send it declines does, below).
  const priorOfSend = alternateRouteRecordOf(row.input_data)
  const stepsAside = stamp.priceMode === "platform" && !row.provider_task_id && priorOfSend?.send !== sendOf.send
  // A turn after the content check answered this send's texts (a start again after a wait for room)
  // never steps aside: the default provider would be sent the job's own texts. It fails, refunded.
  const stepAside = (why: string): Error => checked.last?.textsAnswered === true
    ? answeredTextsUncarried(jobId, "a step aside to the default request cannot carry them")
    : new PlatformRouteStepsAside(why, checked.last !== undefined)
  // The decision priced THESE inputs: a job whose priced inputs changed since
  // (an edit after admission) is not run against a hold made for others.
  if (videoRouteRequestKey(row.input_data) !== stamp.requestKey) {
    if (stepsAside) throw stepAside("its inputs changed after the route was chosen")
    throw routedFailure(jobId, stamp, "its priced inputs changed after admission")
  }
  if (row.provider_task_id) {
    if (row.provider_kind !== ALTERNATE_ROUTE_PROVIDER_KIND) throw routedFailure(jobId, stamp, `the job holds another kind's task (${row.provider_kind ?? "none"})`)
    const held = await resumeHeld(service, jobId, row, alternateRouteRecordOf(row.input_data), { busyResendable: true })
    // (A routed record saves no default request, so it never falls back.)
    if (!held || isSendDefault(held)) throw routedFailure(jobId, stamp, "the held task could not be read")
    return held
  }
  const base = prepared ?? alternateRouteRequestOf(await routedBodyOf(run), { jobId, jobType, model: run.provider, parent: await readParent(row.parent_job_id) })
  if (!base) {
    if (stepsAside) throw stepAside("the prepared request has a setting the route cannot carry")
    throw routedFailure(jobId, stamp, "the prepared request has a setting the route cannot carry")
  }
  // A task type the route takes only where an environment's switch says so (a HappyWan
  // edit) is asked about again right before the send, by the rule admission asked
  // (`routeTakesTaskTypeHere`): switched off here since the run was admitted, it never
  // reaches the route. A run at the platform's price goes to the default provider at that
  // price, before anything is checked or claimed; one priced on the route cannot, and fails,
  // refunded. The switch is read for a switchable pair only: every other run is never asked.
  if (!prepared && !(await routeTakesTaskTypeHere(stamp.model, base.referenceTaskType))) {
    const why = isRouteSwitchableTaskType(stamp.model, base.referenceTaskType)
      ? `the route takes ${base.referenceTaskType} runs of ${stamp.model} only where its switch is on, and it is off here`
      : `the route does not take ${base.referenceTaskType} runs of ${stamp.model}`
    if (stamp.priceMode === "platform") throw stepAside(why)
    throw switchedOffFailure(jobId, stamp, why)
  }
  // The lengths of the clips this run really sends: a finalize's are the
  // draft's (signed with the decision); a generation's are measured here,
  // after preparation (an extend sends a cut of its source, an edit a
  // re-encode), else the job's own probe.
  // The lengths the hold was quoted on (measured at admission, signed with the
  // decision — an extend's already as the shared rule sends its cut) are the
  // lengths the route is asked with, so the send is the request that was
  // priced; only a decision without them (or for a different clip count) measures here.
  const signed = stamp.referenceVideoDurationsSec && stamp.referenceVideoDurationsSec.length === base.referenceVideoUrls.length && base.referenceVideoUrls.length > 0
    ? [...stamp.referenceVideoDurationsSec]
    : undefined
  const durations = prepared
    ? (stamp.referenceVideoDurationsSec ? [...stamp.referenceVideoDurationsSec] : undefined)
    : signed ?? await measuredSentSec(base.referenceVideoUrls, run.provider) ?? measuredReferenceSec(row.input_data, base.referenceVideoUrls.length)
  const outputSec = stamp.outputSec
    ?? (base.referenceTaskType === "edit" ? durations?.[0] : base.durationSec !== undefined && base.durationSec > 0 ? base.durationSec : undefined)
  const req = {
    ...base,
    service: stamp.service,
    kind: base.kind ?? ("generate" as const),
    ...(durations ? { referenceVideoDurationsSec: durations } : {}),
    ...(outputSec !== undefined ? { outputSec } : {}),
  }

  await throwIfJobCancelled()
  // A later send is quoted afresh, and the decision re-signed with that quote
  // (its hold is not moved: a run billed above it is collected at settlement).
  if (sendOf.requote) {
    const platformPriced = stamp.priceMode === "platform"
    const accepted = service.accepts(req)
    if (!accepted?.routeId) {
      // (Before any claim of this send: the job holds no task, so the default send can go.)
      if (platformPriced) throw stepAside("the route declined the next prepared send")
      throw routedFailure(jobId, stamp, "the supplier declined the next prepared send")
    }
    let fresh: { billedSeconds: number; usd: number } | null = null
    try {
      fresh = typeof service.quote === "function" ? service.quote(req) : null
    } catch {
      fresh = null
    }
    // A platform-priced run is charged the platform's price whatever the route quotes: its quote is a record only.
    if ((!fresh || !(fresh.usd > 0)) && !platformPriced) throw routedFailure(jobId, stamp, "the route gave no quote for the next send")
    const resigned = videoRouteStamp(jobId, { route: "alternate", routeId: accepted.routeId, service: stamp.service }, {
      ...stamp,
      quotedUsd: fresh && fresh.usd > 0 ? fresh.usd : stamp.quotedUsd,
      quotedSec: fresh && fresh.usd > 0 ? fresh.billedSeconds : stamp.quotedSec,
      ...(stamp.referenceVideoDurationsSec ? { referenceVideoDurationsSec: stamp.referenceVideoDurationsSec } : {}),
    })
    stamp = resigned
    row = { ...row, input_data: { ...(row.input_data ?? {}), [VIDEO_ROUTE_STAMP_KEY]: resigned } }
  }
  // A routed record carries a default request only for a run charged at the platform's price
  // (`savedDefaultOf`, below): what the retry on the default supplier sends. A run priced on the
  // route saves none: it is never sent to the default upstream, and a host that does not know
  // routed runs (an older build reading the same database) finds nothing to resend — it can only
  // fail and refund the job.
  // The busy resends this send already had (lib/routed-busy.ts), and the end of its wait for
  // room, stay on its record, so a re-pick never adds tries or waits longer.
  const priorRecord = alternateRouteRecordOf(row.input_data)
  const sameSend = priorRecord?.send === sendOf.send
  const busyResends = {
    ...(sameSend && priorRecord?.busyResends ? { busyResends: priorRecord.busyResends } : {}),
    ...(sameSend && priorRecord?.waitUntil ? { waitUntil: priorRecord.waitUntil } : {}),
  }
  // A platform-priced run that waits for room takes a start refused before any task existed as no room.
  const waitsForRoom = stamp.waitSec !== undefined
  // The content check, once per send and before its claim: a later turn of the
  // same send (its second start, a start after a wait for room) sends the first answer.
  const sent = await CheckedRouteSend.video(checked, req, { jobId })
  await throwIfJobCancelled()
  // Saved whatever the switch says now: it may be switched on while the run is out.
  const fallback = !prepared && stamp.priceMode === "platform" ? savedDefaultOf(run, req, sent) : undefined
  const saving = fallback ? { fallback } : {}
  let claimedInput = withAlternateRouteRecord(row.input_data, { state: "claimed", at: Date.now(), routeId: stamp.routeId, routed: true, attempt: 1, send: sendOf.send, ...busyResends, ...saving })
  const claimed = await claim(jobId, claimedInput, sent)
  if (claimed === "error") throw new AlternateRoutePendingError(PENDING_MESSAGE)
  if (claimed === "lost") {
    const now = await readJob(jobId)
    if (!now?.provider_task_id) throw new AlternateRoutePendingError(PENDING_MESSAGE)
    return runRoutedOnce(service, run, now, stamp, prepared, sendOf, checked)
  }

  // The start is recorded on the route ledger BEFORE it goes out: a send whose
  // start is recorded already may have a paid task upstream with no saved
  // reference (a crash between the two) — it is never started again.
  const startRecord = await recordRouteStart(jobId, sendOf.send)
  if (startRecord === "error") throw new AlternateRoutePendingError(PENDING_MESSAGE)
  if (startRecord === "exists") {
    console.error(`[ALERT] job ${jobId}: send ${sendOf.send} of this routed ${stamp.model} run was started before and its task reference was never saved (possible orphan paid task). Not started again; the job fails and is refunded.`)
    throw routedFailure(jobId, stamp, "an earlier start of this send left no task reference")
  }
  let started: { taskRef?: unknown; plannedCostUsd?: unknown } | undefined
  for (let attempt = 1; ; attempt++) {
    try {
      started = await service.start(stamp.routeId, sent.request, { jobId })
      break
    } catch (err) {
      const created = createdOf(err)
      const code = typeof (err as { code?: unknown } | null)?.code === "string" ? (err as { code: string }).code : undefined
      // Said once per send while a run waits for room, not on every try of its wait.
      if (code === "insufficient_balance" && !(waitsForRoom && busyResends.busyResends)) {
        console.error(`[ALERT] job ${jobId}: the alternate route ${stamp.routeId} account cannot hold a ${stamp.model} run (insufficient balance); this is not a model failure.`)
      }
      if (created === "unknown") {
        console.error(`[ALERT] job ${jobId}: alternate route ${stamp.routeId} start got no answer; a paid task may exist upstream (possible orphan paid task). The route does not get it again.`)
        throw withRetryTag(Object.assign(routedFailure(jobId, stamp, "the start got no answer"), { startUnanswered: true as const }), { kind: "start-unanswered", held: ALTERNATE_ROUTE_CLAIM_REF })
      }
      // Nothing was created: a run that waits for room starts again after a wait (`runRouted`), until its wait is over.
      if (waitsForRoom) throw new RouteBusyError("", sendOf.send, ALTERNATE_ROUTE_CLAIM_REF, true)
      if (attempt >= 2) {
        console.warn(`[alternate-route] job ${jobId}: route ${stamp.routeId} refused the run again: ${errText(err)}`)
        throw withRetryTag(routedFailure(jobId, stamp, `the start was refused twice (${code ?? "refused"})`), { kind: "start-refused", held: ALTERNATE_ROUTE_CLAIM_REF })
      }
      console.warn(`[alternate-route] job ${jobId}: route ${stamp.routeId} refused the run before creating a task; trying once more: ${errText(err)}`)
      claimedInput = withAlternateRouteRecord(row.input_data, { state: "claimed", at: Date.now(), routeId: stamp.routeId, routed: true, attempt: 2, send: sendOf.send, ...busyResends, ...saving })
      if (!(await recordAttempt(jobId, claimedInput))) throw new AlternateRoutePendingError(PENDING_MESSAGE)
      await throwIfJobCancelled()
    }
  }
  const taskRef = typeof started?.taskRef === "string" && started.taskRef.length > 0 ? started.taskRef : undefined
  if (!taskRef) {
    console.error(`[ALERT] job ${jobId}: alternate route ${stamp.routeId} start resolved without a task reference; a paid task may exist upstream (possible orphan paid task). Not resent.`)
    throw withRetryTag(routedFailure(jobId, stamp, "the start gave no task reference"), { kind: "start-unanswered", held: ALTERNATE_ROUTE_CLAIM_REF })
  }
  const plannedCostUsd = usd(started?.plannedCostUsd)
  const runningInput = withAlternateRouteRecord(row.input_data, { state: "running", at: Date.now(), routeId: stamp.routeId, taskRef, routed: true, send: sendOf.send, ...busyResends, ...saving })
  let save = await saveReference(jobId, taskRef, plannedCostUsd, runningInput)
  if (save === "error") save = await saveReference(jobId, taskRef, plannedCostUsd, runningInput)
  if (save === "not-live") return refuseNotLive(jobId, stamp.routeId, taskRef)
  const saved = save === "saved"
  const result = await pollToResult(service, {
    jobId,
    routeId: stamp.routeId,
    taskRef,
    held: saved ? alternateRouteReference(taskRef) : ALTERNATE_ROUTE_CLAIM_REF,
    inputData: saved ? runningInput : claimedInput,
    saved,
    plannedCostUsd,
    routed: stamp,
    send: sendOf.send,
    busyResendable: true,
    ...saving,
    ...(saved ? {} : { unsaved: { runningInput } }),
  })
  // A routed run never falls back from here (its retry is `runRoutedSend`'s), so a null cannot happen; never send the default request.
  if (!result || isSendDefault(result)) throw routedFailure(jobId, stamp, "the run ended without a result")
  return result
}

/** A run priced on the route whose task type was switched off here: not sent anywhere, failed and refunded. Not a failure of the route: not counted toward its alert. */
function switchedOffFailure(jobId: string, stamp: VideoRouteStamp, why: string): Error {
  console.warn(`[alternate-route] job ${jobId}: routed ${stamp.model} run not sent: ${why}`)
  return Object.assign(new Error(ROUTED_FAILURE_MESSAGE), { deterministic: true as const, routedFailure: true as const })
}

/**
 * The default request a routed run at the platform's price saves with its
 * claim: the lane's prepared default body, with the texts the route's content
 * check answered (`defaultBodyAnswered`, marked `answered` with the texts it
 * was asked), and the mode that check ran in. Only when the routed request's
 * texts are the default body's own — a route request that words them
 * otherwise (MAGI-2's frame sentence) saves none, since its check never read
 * the default body's texts — and the run then ends as a routed run always did.
 */
function savedDefaultOf(run: AlternateRouteRun, asked: PluginAlternateRouteRequest, sent: CheckedRouteSend<PluginAlternateRouteRequest>): SavedDefaultRequest | undefined {
  // A model served only by a route has no default request to save: nothing can resend one
  // (lib/route-only-models.ts, `saved-default-request`).
  if (hasNoDefaultProvider(run.provider)) return undefined
  for (const [field, key] of Object.entries(ROUTE_TEXT_BODY_KEYS) as Array<[keyof typeof ROUTE_TEXT_BODY_KEYS, string]>) {
    if (asked[field] !== run.body[key]) return undefined
  }
  const body = defaultBodyAnswered(run.body, sent.request)
  return {
    taskModel: run.taskModel,
    modelKey: run.provider,
    body,
    ...(body !== run.body ? { answered: true as const, askedTexts: routeTextsOf(run.body) } : {}),
    ...(sent.checkedIn ? { checkedIn: sent.checkedIn } : {}),
  }
}

/**
 * Finalizes a Seedance draft the alternate route made, on that route
 * (`kind: "draft-finalize"` with the draft's own route reference), by the
 * job's signed decision, at the size its decision was priced at (1080p, or 4K
 * for a `seedance-2-5-hd:<N>s:4k` id, decided 2026-12-19). Same policy as
 * every routed run: one retry of a start that made nothing, never the default
 * upstream, a failure refunded.
 */
export async function finalizeRoutedDraft(jobId: string): Promise<ProviderResult> {
  const service = getPluginServices().alternateRoutes
  const row = await readJob(jobId)
  const stamp = row ? routedOf(row, jobId) : undefined
  if (!row || !stamp?.draftRouteTaskRef || !service) {
    throw Object.assign(new Error(ALTERNATE_ROUTE_DRAFT_MESSAGE), { deterministic: true as const })
  }
  // The draft's own reference clips (the lengths are signed with the decision).
  const sourceJobId = typeof row.input_data?.sourceJobId === "string" ? row.input_data.sourceJobId : null
  const source = sourceJobId ? await readJob(sourceJobId) : null
  const draftRouteId = stamp.model === "kling-4-5-preview" ? alternateRouteRecordOf(source?.input_data)?.routeId : undefined
  if (stamp.model === "kling-4-5-preview" && !draftRouteId) {
    throw Object.assign(new Error(ALTERNATE_ROUTE_DRAFT_MESSAGE), { deterministic: true as const })
  }
  const refUrls = Array.isArray(source?.input_data?.referenceVideoUrls) ? (source!.input_data!.referenceVideoUrls as unknown[]).filter((u): u is string => typeof u === "string") : []
  const request: PluginAlternateRouteRequest = {
    jobId,
    jobType: "video-upscale",
    model: stamp.model,
    parent: null,
    service: stamp.service,
    kind: "draft-finalize",
    ...(draftRouteId ? { draftRouteId } : {}),
    draftRouteTaskRef: stamp.draftRouteTaskRef,
    prompt: "",
    draft: false,
    resolution: seedanceDraftFinalizeResolutionOfCreditId(stamp.priceId),
    referenceImageUrls: [],
    referenceVideoUrls: refUrls.length === (stamp.referenceVideoDurationsSec?.length ?? 0) ? refUrls : [],
    referenceAudioUrls: [],
    ...(stamp.outputSec !== undefined ? { outputSec: stamp.outputSec } : {}),
    ...(stamp.referenceVideoDurationsSec ? { referenceVideoDurationsSec: [...stamp.referenceVideoDurationsSec] } : {}),
  }
  return runRouted(
    service,
    { provider: stamp.model, taskModel: "draft-finalize", body: {}, reconcileOpts: { routeJob: { jobId, jobType: "video-upscale" } } },
    row,
    stamp,
    request,
  )
}

// ── Rowless routed runs (a plugin's segments inside their parent) ──

/**
 * One segment a plugin sends inside its parent job (Generate Video Pro, Edit
 * Video Pro) under its run's signed decision (`routeToken`). There is no row
 * of its own to claim: the route's task reference reaches the plugin's
 * checkpoint through `onTaskCreated` (as `rowlessRouteTaskId`), and a resume
 * reads it through `tk.providers.getVideoTaskStatus`. The same policy as a
 * job's routed run: one retry of a start that made nothing, never the default
 * upstream, a failure is final for the segment.
 */
async function runRowlessRouted(run: AlternateRouteRun): Promise<ProviderResult> {
  const parentJobId = getJobId() ?? undefined
  // Only a run token `reserveRoutedRun` bound to THIS parent job (its user, this
  // environment, not expired) sends a segment: a pricing quote, another job's
  // token or an expired one sends nothing.
  const token = rowlessRunTokenFor(run.reconcileOpts?.routeToken, parentJobId)
  const failure = (why: string): Error => {
    console.warn(`[alternate-route] routed segment of ${run.provider} (job ${parentJobId ?? "?"}) failed: ${why}`)
    if (token) void noteRouteFailure(token.model)
    return Object.assign(new Error(ROUTED_FAILURE_MESSAGE), { deterministic: true as const, routedFailure: true as const })
  }
  if (!token || token.model !== run.provider || !parentJobId) throw failure("its run token does not verify for this job and model")
  const segmentKey = run.reconcileOpts?.routeSegmentKey
  if (!segmentKey) throw failure("it was sent with no segment key")
  const service = getPluginServices().alternateRoutes
  if (!service) throw failure("no alternate route service is loaded in this process")
  const base = alternateRouteRequestOf(await routedBodyOf(run), { jobId: parentJobId, jobType: "image-to-video", model: run.provider, parent: null })
  if (!base) throw failure("the prepared request has a setting the route cannot carry")
  const durations = await measuredSentSec(base.referenceVideoUrls, run.provider)
  const req: PluginAlternateRouteRequest = {
    ...base,
    service: token.service,
    kind: "generate",
    ...(durations ? { referenceVideoDurationsSec: durations } : {}),
    ...(base.durationSec !== undefined && base.durationSec > 0 ? { outputSec: base.durationSec } : {}),
  }
  // Rate keys can change between segments (a continuation sends a reference).
  // The token binds the supplier; that supplier identifies each prepared task.
  const routeId = service.accepts(req)?.routeId
  if (!routeId) throw failure("the supplier declined the prepared segment")
  // Quote the prepared segment at its own price id before submitting it.
  // Settlement compares that quote to the confirmed receipt, and a correction
  // learned from it is saved under the factor key the quote read (kept on its start).
  let quote: { priceId: string; factor: number; factorKey: string; quotedUsd: number; chargedCredits: number }
  try {
    const { quoteRowlessSegment } = await import("../ee/billing/video-route-runs.js")
    quote = await quoteRowlessSegment(token, req)
  } catch {
    throw failure("the route gave no quote for it")
  }
  // The content check, once per segment and before its start is recorded: its
  // second start sends the same answer, and a blocked segment records nothing.
  const sent = await CheckedRouteSend.video({}, req, { jobId: parentJobId })
  // Recorded on the parent's route ledger BEFORE the start: a segment whose
  // start is recorded already may have a paid task with no checkpoint (a crash
  // between the start and `onTaskCreated`) — it is never started again.
  const startRecord = await recordRouteStart(parentJobId, 1, segmentKey, quote)
  if (startRecord === "error") throw new AlternateRoutePendingError(PENDING_MESSAGE)
  if (startRecord === "exists") {
    console.error(`[ALERT] job ${parentJobId}: routed segment ${segmentKey} was started before and never checkpointed (possible orphan paid task); not started again.`)
    throw failure("an earlier start of this segment left no checkpoint")
  }
  let started: { taskRef?: unknown } | undefined
  for (let attempt = 1; ; attempt++) {
    await throwIfJobCancelled()
    if (stopsAtSegmentBoundary({ job_type: token.service })) await beginPlannedVideoSegment(parentJobId, true)
    try {
      started = await service.start(routeId, sent.request, { jobId: parentJobId })
      break
    } catch (err) {
      const created = createdOf(err)
      if (created === "unknown") throw failure("the start got no answer (a task may exist; never resent)")
      if (attempt >= 2) throw failure("the start was refused twice")
    }
  }
  const taskRef = typeof started?.taskRef === "string" && started.taskRef.length > 0 ? started.taskRef : undefined
  if (!taskRef) throw failure("the start gave no task reference")
  // The supplier has already accepted this task. A failed ledger write must
  // still give the parent's checkpoint the reference it needs to resume.
  try {
    await recordRouteStartRef(parentJobId, 1, segmentKey, taskRef)
  } finally {
    await run.reconcileOpts?.onTaskCreated?.(rowlessRouteTaskId(routeId, taskRef, segmentKey))
  }
  const deadline = Date.now() + ALTERNATE_ROUTE_BUDGET_MS
  let readFailures = 0
  for (;;) {
    await throwIfJobCancelled({ finishStartedVideo: true })
    let polled: PluginAlternateRoutePoll | undefined
    try {
      polled = await service.poll(routeId, taskRef)
      readFailures = 0
    } catch {
      if (++readFailures >= ALTERNATE_ROUTE_MAX_READ_FAILURES) throw new AlternateRoutePendingError(PENDING_MESSAGE)
    }
    if (polled?.state === "done" && polled.resultUrl) {
      const receipt = usd(polled.providerCostUsd) ?? null
      return { url: polled.resultUrl, cost: verifiedReportedUsd(polled), routedVia: routeId, routedCredits: await rowlessSegmentDone(parentJobId, segmentKey, taskRef, receipt, usd(polled.estimatedCostUsd), routeCostBasisOf(polled), routeCompletedAtOf(polled)) }
    }
    if (polled?.state === "failed" || polled?.state === "expired") {
      const refused = polled.state === "failed" && isRouteContentRefusal(polled)
      // How the segment ended goes on the parent's ledger (not billed), so the run's settlement never waits on it.
      await recordRouteTaskOutcome(parentJobId, 1, segmentKey, taskRef, polled.state, refused ? contentRefusalDetail(polled.message) : undefined)
      // A refusal of the segment's content carries the platform's content-refusal flags, so the plugin's run can say so.
      if (refused) throw routedContentRefusal(parentJobId ?? "?", run.provider, polled.message)
      throw failure(`its task ${polled.state}`)
    }
    // Past the budget the segment is left for the plugin's own resume (its checkpoint holds the task).
    if (Date.now() >= deadline) throw new AlternateRoutePendingError(PENDING_MESSAGE)
    await sleep(nextPollMs(polled))
  }
}

/**
 * A routed segment whose task read done: its reported billed cost recorded on
 * the parent's route ledger (what the parent's settle charges), and the
 * credits it charges when the route has reported a bill. Shared by the send and a resume's status read.
 */
export async function rowlessSegmentDone(parentJobId: string, segmentKey: string, taskRef: string, costUsd: number | null, estimatedUsd?: number | null, basis?: RouteCostBasis, finished: { completedAt?: string } = {}): Promise<number | null> {
  await recordRouteTask(parentJobId, 1, taskRef, costUsd, segmentKey, estimatedUsd ?? undefined, basis, finished)
  if (!hasCredits()) return null
  try {
    const ledger = await readRouteLedger(parentJobId)
    const seg = ledger.segments.find((s) => s.key === segmentKey)
    if (!seg) return null
    const { rowlessSegmentCharge } = await import("../ee/billing/video-route-runs.js")
    const charge = rowlessSegmentCharge(seg, await getAppSettings())
    if (!charge.reported) console.error(`[ALERT] job ${parentJobId}: routed segment ${segmentKey} reported no verified bill; settlement awaits it.`)
    return charge.reported ? charge.credits : null
  } catch {
    return null
  }
}
