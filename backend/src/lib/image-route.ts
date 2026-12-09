/**
 * The image send hook (docs/design/alternate-routes.md, "Images"). The default
 * provider calls {@link takeImageRoute} with its fully prepared request right
 * before each image send. It answers null — "send the default request,
 * unchanged" — or the route's result:
 *
 *   - No job stated on the call (`imageRouteJob`, the handler's explicit
 *     opt-in), or not a credits edition ⇒ null at once: no read, no log, no
 *     write.
 *   - Otherwise the job is read once, even where this process has no image
 *     route service (`startImage` / `pollImage`): a decision may be on it.
 *     None (`__imageRoute`, lib/image-route-decision.ts) ⇒ null.
 *   - A decision this process cannot honour never runs on the default
 *     provider at a price it was not held at: one that does not verify fails
 *     the job, refunded (whatever price mode it names); with no image route
 *     service here a route-priced one fails, refunded, and a platform-priced
 *     one takes the default provider (its price is the same either way).
 *   - The prepared send is not the request the decision was made for (a
 *     setting the request cannot carry, another model, changed inputs): a
 *     platform-priced job takes the default provider; a route-priced one
 *     fails and is refunded.
 *   - The job is CLAIMED before `startImage` (a compare-and-set on
 *     `provider_task_id IS NULL`); the task reference replaces the claim. From
 *     then on a re-pick finds a task id and goes to the recovery
 *     (lib/reconcile/image-route.ts), which never starts a task.
 *   - A start the route refused before anything existed: a platform-priced job
 *     releases its claim and takes the default provider; a route-priced one
 *     fails, refunded. A start with no answer may have made a task: never
 *     resent, the job fails and is refunded (an alert names it).
 *   - A task the route ended without a result fails the job, refunded. A task
 *     still running at the end of the budget, or that cannot be read here, is
 *     left to the recovery (`AlternateRoutePendingError`): the default request
 *     is never sent beside it.
 *   - A platform-priced run that waits for room (its decision's `waitSec`,
 *     the route's `waitMinutes`): a start the route refused before anything
 *     existed, or a task it ended `busy` (never billed), is no room. The job is
 *     freed and, after a wait, started again on the route, until the wait has
 *     passed since the first such answer (kept on the run's record, so a
 *     re-pick never waits longer); then it fails, refunded, with
 *     `ROUTED_IMAGE_BUSY_MESSAGE`. The same mechanism as video
 *     (lib/alternate-route.ts, lib/routed-busy.ts).
 *
 * The result's `cost` is the route's own reported figure (the job's
 * `provider_cost`), and it goes through `finalizeJobWithMedia` like any
 * other image (watermark, stored format, result gate).
 */
import type { ProviderResult, ReconcileOpts } from "../providers/provider.interface.js"
import type { PluginAlternateImagePoll, PluginAlternateImageRequest } from "./private-plugins/types.js"
import { getPluginServices } from "./private-plugins/services-registry.js"
import { supabase } from "./supabase.js"
import { hasCredits } from "./config.js"
import { IN_FLIGHT_JOB_STATUSES, isParkedJobStatus } from "./job-status.js"
import { throwIfJobCancelled } from "./job-cancellation.js"
import { sleep } from "./sleep.js"
import { DrainAbortError, isWorkerDraining } from "./worker-drain.js"
import { redactProviderDetail } from "./provider-error-detail.js"
import { AlternateRouteJobEndedError, AlternateRoutePendingError, type SendDefault } from "./alternate-route.js"
import { routedProviderUsed } from "./alternate-route-request.js"
import { isRouteContentRefusal, RoutedContentRefusalError } from "./routed-content-refusal.js"
import { CheckedRouteSend, type RouteSendMemo } from "./content-check-routes.js"
import { jobRequestTextReplaced } from "./content-check-replaced.js"
import { isRouteBusy, ROUTE_BUSY_BACKOFF_MS } from "./routed-busy.js"
import { carriesImageRouteStamp, foreignImageRouteStamp, imageRouteRequestKey, imageRouteStampOf, type ImageRouteStamp } from "./image-route-decision.js"
import {
  IMAGE_ROUTE_CLAIM_REF,
  IMAGE_ROUTE_PROVIDER_KIND,
  imageRouteReference,
  imageRouteRequestOfSend,
  imageRouteRunOf,
  imageRouteServiceOf,
  imageRouteTaskRefOf,
  withImageRouteRun,
  type ImageRouteRunRecord,
  type ImageRouteSend,
  type ImageRouteService,
} from "./image-route-request.js"

/** How long the worker reads a running task before leaving it to the recovery. */
export const IMAGE_ROUTE_BUDGET_MS = 20 * 60_000
/** The read cadence when the route names none, and its bounds when it does. */
export const IMAGE_ROUTE_POLL_MS = 5_000
const MIN_POLL_MS = 1_000
const MAX_POLL_MS = 30_000
/** Status reads that may fail in a row before the worker leaves the task to the recovery. */
export const IMAGE_ROUTE_MAX_READ_FAILURES = 5
/** `unreadable` answers accepted in a row before the task is left to the recovery. */
export const IMAGE_ROUTE_MAX_UNREADABLE_READS = 4

/** What a person reads when a routed image fails: refunded, and nothing about where it ran. */
export const ROUTED_IMAGE_FAILURE_MESSAGE = "This image couldn't be generated. Your credits have been returned."

/** What a person reads when a run that waited for room found none within its wait: refunded, try again later. */
export const ROUTED_IMAGE_BUSY_MESSAGE = "The image model is busy right now. Your credits have been returned. Please try again in a few minutes."

const PENDING_MESSAGE = "The image is still being made; it will be checked again."

/**
 * Raised inside a run that waits for room when the route had none: a start it
 * refused before anything existed (`taskRef` empty, the claim held), or a task
 * it ended busy. Never the job's final error: the run frees the job and starts
 * again, or fails it with `ROUTED_IMAGE_BUSY_MESSAGE` once its wait is over.
 */
class ImageRouteNoRoom extends Error {
  constructor(
    /** The busy task's reference; empty for a refused start. */
    readonly taskRef: string,
    /** The `provider_task_id` the job holds for this try (the claim, or the reference). */
    readonly held: string,
  ) {
    super("The image route had no room.")
    this.name = "ImageRouteNoRoom"
  }
}

/** The statuses a claim or a reference may be written on: in flight and not parked. */
const LIVE_STATUSES: readonly string[] = IN_FLIGHT_JOB_STATUSES.filter((s) => !isParkedJobStatus(s))

export interface ImageRouteRun extends ImageRouteSend {
  readonly reconcileOpts?: ReconcileOpts
  /**
   * The default provider's prepared body, about to be sent: its `prompt` is
   * this send's `prompt`. A platform-priced run that goes to the default
   * provider after the content check answered its prompt is sent this body
   * with the answered prompt ({@link SendDefault}), never its own.
   */
  readonly body: Readonly<Record<string, unknown>>
}

interface JobRow {
  status?: string
  provider_kind: string | null
  provider_task_id: string | null
  input_data: Record<string, unknown> | null
}

/** A figure a route reported (its bill in USD, its time in ms): a finite, non-negative number, or undefined. */
export function routeReportedFigure(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined
}

function errText(err: unknown): string {
  const words = err instanceof Error ? err.message : typeof (err as { message?: unknown } | null)?.message === "string" ? (err as { message: string }).message : String(err)
  return redactProviderDetail(words) ?? "(no words)"
}

/**
 * The upstream options of a send, with the route's opt-in taken off: the
 * image route key never rides on to an upstream call.
 */
export function withoutImageRouteJob(reconcileOpts: ReconcileOpts | undefined): ReconcileOpts | undefined {
  if (!reconcileOpts?.imageRouteJob) return reconcileOpts
  const { imageRouteJob: _job, ...rest } = reconcileOpts
  return rest
}

/** A routed image result names the supplier its plugin names for its route id (like `kie` or `fal` on any other job). */
export function withImageRouteProvider<R extends { routedVia?: string; providerUsed?: string }>(result: R): R {
  return result.routedVia ? { ...result, providerUsed: routedProviderUsed(getPluginServices().alternateRoutes, result.routedVia) } : result
}

/** The final error of a routed image: the job fails and is refunded (deterministic: never retried, never sent to the default provider). */
export function routedImageFailure(jobId: string, why: string): Error {
  console.warn(`[image-route] job ${jobId}: routed image failed: ${why}`)
  return Object.assign(new Error(ROUTED_IMAGE_FAILURE_MESSAGE), { deterministic: true as const, routedFailure: true as const })
}

/** The final error of a routed image the route refused for its content: the platform's own content-refusal sentence. */
export function routedImageContentRefusal(jobId: string, words: string): RoutedContentRefusalError {
  console.warn(`[image-route] job ${jobId}: routed image refused for its content: ${redactProviderDetail(words) ?? "(no words)"}`)
  const err = new RoutedContentRefusalError(words)
  Object.defineProperty(err, "internalDetails", { value: `The image model refused this for its content (${err.contentPolicyClass}).` })
  return err
}

async function readJob(jobId: string): Promise<JobRow | null> {
  // trash-read: a run's own lifecycle — what the job holds right now, deleted or not.
  const { data, error } = await supabase
    .from("jobs")
    .select("status, provider_kind, provider_task_id, input_data")
    .eq("id", jobId)
    .maybeSingle()
  if (error) {
    // A failed read is not "no decision": the run is left for a re-pick, never sent on a guess.
    console.warn(`[image-route] job ${jobId}: reading the job failed; leaving the run for a re-pick: ${error.message}`)
    throw new AlternateRoutePendingError(PENDING_MESSAGE)
  }
  return (data as JobRow | null) ?? null
}

/**
 * The default provider's image send asks here first (see the module doc).
 * Answers the routed result, null ("send your prepared body"), or a
 * {@link SendDefault} ("send this body": the prepared one with the prompt the
 * content check answered). Throws `AlternateRoutePendingError` when the run
 * must be left to the recovery, `DrainAbortError` on a drain once the
 * reference is saved, and a deterministic error when a routed image fails.
 */
export async function takeImageRoute(run: ImageRouteRun): Promise<ProviderResult | SendDefault | null> {
  const job = run.reconcileOpts?.imageRouteJob
  // Only a credits edition prices a job on a route, so only there can a job carry a decision.
  if (!job || !hasCredits()) return null
  // Read even with no image route service here: a decision on the job must be honoured or refused, never ignored.
  const row = await readJob(job.jobId)
  if (!row || !carriesImageRouteStamp(row.input_data)) return null
  // Another environment's decision: its processes own the run, never this one's default provider.
  if (foreignImageRouteStamp(row.input_data)) throw new AlternateRoutePendingError(PENDING_MESSAGE)
  const service = imageRouteServiceOf(getPluginServices().alternateRoutes)
  const stamp = imageRouteStampOf(row.input_data, job.jobId)
  let current = row
  if (current.provider_task_id && current.provider_kind === IMAGE_ROUTE_PROVIDER_KIND) {
    const taskRef = imageRouteTaskRefOf(current.provider_task_id)
    // A claim with no reference may have a start in flight; a task this process cannot read (no image
    // route service, or a decision that no longer verifies here) is the recovery's, which reads it by
    // the run's own record. Never started again, never sent to the default provider beside it.
    if (!taskRef || !service || !stamp) throw new AlternateRoutePendingError(PENDING_MESSAGE)
    try {
      return await pollToResult(service, { jobId: job.jobId, stamp, taskRef, held: current.provider_task_id, input: current.input_data, saved: true })
    } catch (err) {
      // A run that waits for room: the held task ended busy, so the job was freed to start again below.
      if (!(err instanceof ImageRouteNoRoom)) throw err
      current = await afterNoRoom(job.jobId, stamp, err)
    }
  }
  // A decision that does not verify names no price this process can trust: never the default provider.
  if (!stamp) throw routedImageFailure(job.jobId, "its image route decision does not verify here")
  if (current.provider_task_id) {
    // Already on the default provider's task: a platform-priced run is its at the same price; a
    // route-priced one was held at the route's price and is never sent there again.
    if (stamp.priceMode === "platform") return null
    throw routedImageFailure(job.jobId, "a route-priced run already holds the default provider's task")
  }
  if (!service) {
    if (stamp.priceMode === "platform") {
      await refuseIfTextReplaced(job.jobId, "this process has no image route service to send it to")
      console.warn(`[image-route] job ${job.jobId}: no image route service is loaded in this process; the default provider runs it at the same price`)
      return null
    }
    throw routedImageFailure(job.jobId, "no image route service is loaded in this process")
  }

  const built = imageRouteRequestOfSend(job, run)
  const mismatch = "uncarried" in built
    ? `its send carries settings the route request cannot (${built.uncarried.join(", ")})`
    : run.model !== stamp.model ? `its send names ${run.model}, not ${stamp.model}`
    : imageRouteRequestKey(current.input_data) !== stamp.requestKey ? "its priced inputs changed after the decision"
    : undefined
  if (mismatch || "uncarried" in built) {
    if (stamp.priceMode === "platform") {
      await refuseIfTextReplaced(job.jobId, "a step aside to the default request is not checked")
      console.warn(`[image-route] job ${job.jobId}: ${mismatch}; the default provider runs it at the same price`)
      return null
    }
    throw routedImageFailure(job.jobId, mismatch ?? "not offered")
  }
  return startRouted(service, job.jobId, stamp, built.request, current, run.body)
}

/**
 * A platform-priced run going to the default provider before any check of
 * this send (no image route service here, or a send the route cannot take as
 * decided): a job whose request the route's check answered with other texts —
 * its record says so, whichever process wrote it — is never sent with texts
 * the check did not answer. Final and refunded. Nothing is read until the
 * database may hold such a request (`content-check-replaced.ts`); a record
 * that cannot be read lets the send go.
 */
async function refuseIfTextReplaced(jobId: string, why: string): Promise<void> {
  if (!(await jobRequestTextReplaced(jobId, "alternate-route"))) return
  console.error(`[ALERT] job ${jobId}: the content check answered texts of this job and ${why}; failing the job (refunded) rather than sending texts it did not answer.`)
  throw routedImageFailure(jobId, "the default request would carry texts its check did not answer")
}

/**
 * What a platform-priced run sends to the default provider after its content
 * check: its prepared body as it is (null) when the check answered its own
 * prompt, else that body with the answered prompt. A body whose prompt is not
 * the request's cannot carry it: the run fails, refunded, rather than sending
 * the job's own prompt after the check answered another.
 */
function defaultAfterCheck(
  jobId: string,
  body: Readonly<Record<string, unknown>>,
  request: PluginAlternateImageRequest,
  sent: CheckedRouteSend<PluginAlternateImageRequest>,
): SendDefault | null {
  if (!sent.textsAnswered) return null
  if (body.prompt !== request.prompt) {
    console.error(`[ALERT] job ${jobId}: the content check answered this image's prompt and the default request cannot carry it; failing the job (refunded) rather than sending its own prompt.`)
    throw routedImageFailure(jobId, "the default request cannot carry the prompt its check answered")
  }
  return { defaultBody: { ...body, prompt: sent.request.prompt } }
}

/**
 * The routed send, started again while a run that waits for room finds none
 * ({@link ImageRouteNoRoom}): the job is freed, and after a wait the same
 * request starts again, until the wait is over ({@link afterNoRoom}).
 */
async function startRouted(
  service: ImageRouteService,
  jobId: string,
  stamp: ImageRouteStamp,
  request: PluginAlternateImageRequest,
  row: JobRow,
  body: Readonly<Record<string, unknown>>,
): Promise<ProviderResult | SendDefault | null> {
  // The send's content-check verdict: every turn of this loop sends what the first one was answered.
  const checked: RouteSendMemo<PluginAlternateImageRequest> = {}
  let current = row
  for (;;) {
    try {
      return await startRoutedOnce(service, jobId, stamp, request, current, checked, body)
    } catch (err) {
      if (!(err instanceof ImageRouteNoRoom)) throw err
      current = await afterNoRoom(jobId, stamp, err)
    }
  }
}

/** A waiting run's tries and the end of its wait, from its record, carried onto the next record (nothing for any other run). */
function waitKept(input: Record<string, unknown> | null): Pick<ImageRouteRunRecord, "busyResends" | "waitUntil"> {
  const r = imageRouteRunOf(input)
  return { ...(r?.busyResends ? { busyResends: r.busyResends } : {}), ...(r?.waitUntil ? { waitUntil: r.waitUntil } : {}) }
}

async function startRoutedOnce(
  service: ImageRouteService,
  jobId: string,
  stamp: ImageRouteStamp,
  request: PluginAlternateImageRequest,
  row: JobRow,
  /** The send's content-check verdict, kept by its loop (`startRouted`). */
  checked: RouteSendMemo<PluginAlternateImageRequest>,
  /** The default provider's prepared body (see `ImageRouteRun.body`). */
  body: Readonly<Record<string, unknown>>,
): Promise<ProviderResult | SendDefault | null> {
  // The content check, once per send and before its claim: a start after a
  // wait for room sends the first answer, and a blocked request claims nothing.
  const sent = await CheckedRouteSend.image(checked, request, { jobId })
  // A job cancelled while it was checked is never started.
  await throwIfJobCancelled()
  const waitsForRoom = stamp.waitSec !== undefined
  const kept = waitsForRoom ? waitKept(row.input_data) : {}
  const claimedInput = withImageRouteRun(row.input_data, { state: "claimed", at: Date.now(), routeId: stamp.routeId, ...kept })
  const claimed = await claim(jobId, claimedInput, sent)
  if (claimed === "error") {
    // The default provider's send, with the prompt the check answered.
    if (stamp.priceMode === "platform") return defaultAfterCheck(jobId, body, request, sent)
    throw new AlternateRoutePendingError(PENDING_MESSAGE)
  }
  if (claimed === "lost") {
    const now = await readJob(jobId)
    const taskRef = now?.provider_kind === IMAGE_ROUTE_PROVIDER_KIND ? imageRouteTaskRefOf(now.provider_task_id) : undefined
    if (!now || !taskRef) throw new AlternateRoutePendingError(PENDING_MESSAGE)
    return pollToResult(service, { jobId, stamp, taskRef, held: now.provider_task_id as string, input: now.input_data, saved: true })
  }

  let started: { taskRef?: unknown } | undefined
  try {
    started = await service.startImage(stamp.routeId, sent.request, { jobId })
  } catch (err) {
    const createdNone = typeof err === "object" && err !== null && (err as { created?: unknown }).created === "none"
    if (!createdNone) {
      console.error(`[ALERT] job ${jobId}: image route ${stamp.routeId} start got no answer; a paid task may exist upstream (possible orphan paid task). Not resent; the job fails and is refunded.`)
      throw routedImageFailure(jobId, "the start got no answer")
    }
    console.warn(`[image-route] job ${jobId}: route ${stamp.routeId} refused the image before creating a task: ${errText(err)}`)
    // Nothing was created: a run that waits for room starts again after a wait (`startRouted`), until its wait is over.
    if (waitsForRoom) throw new ImageRouteNoRoom("", IMAGE_ROUTE_CLAIM_REF)
    if (stamp.priceMode === "platform" && await releaseClaim(jobId, row.input_data)) return defaultAfterCheck(jobId, body, request, sent)
    throw routedImageFailure(jobId, "the start was refused")
  }
  const taskRef = typeof started?.taskRef === "string" && started.taskRef.length > 0 ? started.taskRef : undefined
  if (!taskRef) {
    console.error(`[ALERT] job ${jobId}: image route ${stamp.routeId} start resolved without a task reference; a paid task may exist upstream (possible orphan paid task). Not resent.`)
    throw routedImageFailure(jobId, "the start gave no task reference")
  }
  const runningInput = withImageRouteRun(row.input_data, { state: "running", at: Date.now(), routeId: stamp.routeId, taskRef, ...kept })
  let save = await saveReference(jobId, taskRef, runningInput)
  if (save === "error") save = await saveReference(jobId, taskRef, runningInput)
  if (save === "not-live") {
    console.error(`[ALERT] job ${jobId}: the job was ended or taken while image route ${stamp.routeId} started task ${taskRef}; the row is left as it is (possible orphan paid task).`)
    const now = await readJob(jobId)
    if (now?.status && LIVE_STATUSES.includes(now.status)) throw new AlternateRoutePendingError(PENDING_MESSAGE)
    throw new AlternateRouteJobEndedError("This run was ended while it was being started.")
  }
  const saved = save === "saved"
  if (!saved) console.error(`[ALERT] job ${jobId}: image route task ${taskRef} is running but its reference could not be saved yet; retrying the save while it is read.`)
  return pollToResult(service, {
    jobId,
    stamp,
    taskRef,
    held: saved ? imageRouteReference(taskRef) : IMAGE_ROUTE_CLAIM_REF,
    input: saved ? runningInput : claimedInput,
    saved,
    ...(saved ? {} : { unsaved: runningInput }),
  })
}

/**
 * The claim: a compare-and-set on a live row with no task id yet. Taken only
 * for a send the content check answered (`_checked`, which only the check
 * makes): nothing is claimed for a request that was not checked.
 */
async function claim(jobId: string, inputData: Record<string, unknown>, _checked: CheckedRouteSend<PluginAlternateImageRequest>): Promise<"claimed" | "lost" | "error"> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .update({
        provider_kind: IMAGE_ROUTE_PROVIDER_KIND,
        provider_task_id: IMAGE_ROUTE_CLAIM_REF,
        provider_call_started_at: new Date().toISOString(),
        input_data: inputData,
      })
      .eq("id", jobId)
      .is("provider_task_id", null)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    if (error) {
      console.warn(`[image-route] job ${jobId}: claiming the job failed: ${error.message}`)
      return "error"
    }
    return Array.isArray(data) && data.length > 0 ? "claimed" : "lost"
  } catch (err) {
    console.warn(`[image-route] job ${jobId}: claiming the job failed: ${errText(err)}`)
    return "error"
  }
}

/** Gives a claim back after a start that made nothing (a compare-and-set on the claim): true when it landed. */
async function releaseClaim(jobId: string, inputData: Record<string, unknown> | null): Promise<boolean> {
  return freeHeld(jobId, IMAGE_ROUTE_CLAIM_REF, inputData)
}

/** Frees the job from what it holds for this route (a compare-and-set on it), so a send can start again: true when it landed. */
async function freeHeld(jobId: string, held: string, inputData: Record<string, unknown> | null): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .update({ provider_kind: "pre-task", provider_task_id: null, provider_call_started_at: new Date().toISOString(), input_data: inputData ?? {} })
      .eq("id", jobId)
      .eq("provider_kind", IMAGE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", held)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    return !error && Array.isArray(data) && data.length > 0
  } catch {
    return false
  }
}

/** The waits before each try of a run that waits for room (a test shortens them). */
let roomBackoffMs: readonly number[] = ROUTE_BUSY_BACKOFF_MS

/** Test-only: the waits before each try of a run that waits for room (null: the real ones). */
export function _setImageRouteRoomBackoffForTests(ms: readonly number[] | null): void {
  roomBackoffMs = ms ?? ROUTE_BUSY_BACKOFF_MS
}

/** The final error of a run that found no room within its wait: refunded, and it says to try again later. */
function routedImageBusyFailure(jobId: string, why: string): Error {
  console.warn(`[image-route] job ${jobId}: routed image failed: ${why}`)
  return Object.assign(new Error(ROUTED_IMAGE_BUSY_MESSAGE), { deterministic: true as const, routedFailure: true as const, routeBusy: true as const })
}

/**
 * After the route had no room for a run that waits for it: the job freed for
 * its next try once the wait step is over, or — its wait over, from the first
 * time it found none — the busy failure (refunded). A refused start's claim is
 * given back even then, so nothing reads as a start in flight.
 */
async function afterNoRoom(jobId: string, stamp: ImageRouteStamp, noRoom: ImageRouteNoRoom): Promise<JobRow> {
  const waitSec = stamp.waitSec ?? 0
  const now = await readJob(jobId)
  const record = now ? imageRouteRunOf(now.input_data) : undefined
  const done = record?.busyResends ?? 0
  const waitUntil = record?.waitUntil ?? Date.now() + waitSec * 1000
  const freedInput = withImageRouteRun(now?.input_data ?? null, {
    state: "failed", at: Date.now(), routeId: stamp.routeId, ...(noRoom.taskRef ? { taskRef: noRoom.taskRef } : {}), reason: "busy", busyResends: done + 1, waitUntil,
  })
  if (!now || Date.now() >= waitUntil) {
    if (now && !noRoom.taskRef) await freeHeld(jobId, noRoom.held, freedInput)
    throw routedImageBusyFailure(jobId, `the route had no room within its ${waitSec} s wait (${done + 1} tries)`)
  }
  if (!(await freeHeld(jobId, noRoom.held, freedInput))) throw new AlternateRoutePendingError(PENDING_MESSAGE)
  const step = roomBackoffMs[done] ?? roomBackoffMs[roomBackoffMs.length - 1] ?? 0
  const waitMs = Math.min(step, Math.max(0, waitUntil - Date.now()))
  const what = noRoom.taskRef ? `task ${noRoom.taskRef} found no room` : "the start was refused with no task created"
  console.warn(`[image-route] job ${jobId}: routed ${stamp.model}: ${what}; starting it again in ${Math.round(waitMs / 1000)} s (try ${done + 2}, waiting until ${new Date(waitUntil).toISOString()})`)
  await waitForRoom(waitMs)
  const next = await readJob(jobId)
  if (!next) throw new AlternateRoutePendingError(PENDING_MESSAGE)
  return next
}

/** Waits before the next try in short steps: a cancel ends the job, a drain hands it back (it holds no task now). */
async function waitForRoom(ms: number): Promise<void> {
  const until = Date.now() + ms
  for (;;) {
    await throwIfJobCancelled()
    if (isWorkerDraining()) throw new DrainAbortError()
    const left = until - Date.now()
    if (left <= 0) return
    await sleep(Math.min(left, 5_000))
  }
}

/** Saves the task reference over the claim. "not-live": the row no longer holds this run's claim. */
async function saveReference(jobId: string, taskRef: string, inputData: Record<string, unknown>): Promise<"saved" | "not-live" | "error"> {
  try {
    const { data, error } = await supabase
      .from("jobs")
      .update({ provider_task_id: imageRouteReference(taskRef), provider_call_started_at: new Date().toISOString(), input_data: inputData })
      .eq("id", jobId)
      .eq("provider_kind", IMAGE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", IMAGE_ROUTE_CLAIM_REF)
      .in("status", [...LIVE_STATUSES])
      .select("id")
    if (error) {
      console.warn(`[image-route] job ${jobId}: saving the task reference failed: ${error.message}`)
      return "error"
    }
    return Array.isArray(data) && data.length > 0 ? "saved" : "not-live"
  } catch (err) {
    console.warn(`[image-route] job ${jobId}: saving the task reference failed: ${errText(err)}`)
    return "error"
  }
}

/** Records how the task ended on the job (best effort; a compare-and-set on the task it holds). */
export async function recordImageRouteEnd(jobId: string, held: string, input: Record<string, unknown> | null, record: ImageRouteRunRecord): Promise<void> {
  try {
    await supabase
      .from("jobs")
      .update({ input_data: withImageRouteRun(input, record) })
      .eq("id", jobId)
      .eq("provider_kind", IMAGE_ROUTE_PROVIDER_KIND)
      .eq("provider_task_id", held)
      .select("id")
  } catch {
    // The record serves the report after the charge; the result does not wait on it.
  }
}

interface Polling {
  jobId: string
  stamp: ImageRouteStamp
  taskRef: string
  /** The `provider_task_id` this run holds (the reference, or the claim while the save has not landed). */
  held: string
  input: Record<string, unknown> | null
  saved: boolean
  /** Set while the reference is not saved: the save is retried on every read. */
  unsaved?: Record<string, unknown>
}

/** The wait between reads (a test shortens it). */
let pollWaitMs: number | null = null

/** Test-only: the wait between reads (null: the real cadence). */
export function _setImageRoutePollWaitForTests(ms: number | null): void {
  pollWaitMs = ms
}

/** The wait between two reads of a routed image task (the recovery reads on the same cadence). */
export function imageRouteReadWaitMs(): number {
  return nextPollMs(undefined)
}

function nextPollMs(polled: PluginAlternateImagePoll | undefined): number {
  if (pollWaitMs !== null) return pollWaitMs
  const asked = polled?.state === "running" ? polled.nextPollMs : undefined
  if (typeof asked !== "number" || !Number.isFinite(asked)) return IMAGE_ROUTE_POLL_MS
  return Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, asked))
}

async function pollToResult(service: ImageRouteService, polling: Polling): Promise<ProviderResult> {
  let p = polling
  const deadline = Date.now() + IMAGE_ROUTE_BUDGET_MS
  let readFailures = 0
  let unreadable = 0
  /** Leave the run to the recovery — or, when the reference was never saved, end it: no recovery could read it. */
  const leave = (why: string): Error => {
    if (!p.unsaved) return new AlternateRoutePendingError(PENDING_MESSAGE)
    console.error(`[ALERT] job ${p.jobId}: image route task ${p.taskRef} ${why}, and its reference was never saved; failing the job (possible orphan paid task).`)
    return routedImageFailure(p.jobId, `${why}, unrecorded`)
  }
  for (;;) {
    if (p.unsaved) {
      const save = await saveReference(p.jobId, p.taskRef, p.unsaved)
      if (save === "saved") p = { ...p, held: imageRouteReference(p.taskRef), input: p.unsaved, saved: true, unsaved: undefined }
      else if (save === "not-live") throw new AlternateRouteJobEndedError("This run was ended while it was being started.")
    }
    // A cancel ends the job through the cancel path (refunded there).
    await throwIfJobCancelled()
    // A drain hands the job back once a re-pick can find the task.
    if (p.saved && isWorkerDraining()) throw new DrainAbortError()
    let polled: PluginAlternateImagePoll | undefined
    try {
      polled = await service.pollImage(p.stamp.routeId, p.taskRef)
      readFailures = 0
    } catch (err) {
      readFailures++
      console.warn(`[image-route] job ${p.jobId}: status read ${readFailures} of task ${p.taskRef} failed: ${errText(err)}`)
      if (readFailures >= IMAGE_ROUTE_MAX_READ_FAILURES) throw leave("stopped answering")
    }
    if (polled?.state === "done") {
      const url = typeof polled.resultUrl === "string" && polled.resultUrl.length > 0 ? polled.resultUrl : undefined
      if (url) {
        const billedUsd = routeReportedFigure(polled.providerCostUsd) ?? null
        const kept = p.stamp.waitSec !== undefined ? waitKept(p.input) : {}
        await recordImageRouteEnd(p.jobId, p.held, p.input, { state: "done", at: Date.now(), routeId: p.stamp.routeId, taskRef: p.taskRef, billedUsd, ...kept })
        const providerMs = routeReportedFigure(polled.providerMs)
        return { url, cost: billedUsd, ...(providerMs !== undefined ? { providerMs } : {}), routedVia: p.stamp.routeId }
      }
      // `done` means charged: never sent elsewhere. Read on; the recovery's age bound ends a task that never has a file.
      if (Date.now() >= deadline) throw leave("read done without a result file")
      await sleep(nextPollMs(undefined))
      continue
    }
    if (polled?.state === "failed" || polled?.state === "expired") {
      const kept = p.stamp.waitSec !== undefined ? waitKept(p.input) : {}
      await recordImageRouteEnd(p.jobId, p.held, p.input, { state: "failed", at: Date.now(), routeId: p.stamp.routeId, taskRef: p.taskRef, ...kept })
      if (polled.state === "failed" && isRouteContentRefusal(polled)) throw routedImageContentRefusal(p.jobId, polled.message)
      // No room (never billed): a run that waits for room starts again (`startRouted`), until its wait is over.
      if (polled.state === "failed" && p.stamp.waitSec !== undefined && isRouteBusy(polled)) throw new ImageRouteNoRoom(p.taskRef, p.held)
      throw routedImageFailure(p.jobId, `its task ${polled.state}: ${redactProviderDetail(polled.message) ?? "(no words)"}`)
    }
    if (polled?.state === "unreadable") {
      unreadable++
      if (unreadable >= IMAGE_ROUTE_MAX_UNREADABLE_READS || Date.now() >= deadline) throw leave("cannot be read in this process")
      await sleep(nextPollMs(undefined))
      continue
    }
    unreadable = 0
    if (Date.now() >= deadline) throw leave("did not finish within the read budget")
    await sleep(nextPollMs(polled))
  }
}
