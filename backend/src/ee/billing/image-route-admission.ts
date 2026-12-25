/**
 * Admission of an image job to a route (lib/image-route.ts,
 * docs/design/alternate-routes.md "Images"). The route service decides; the
 * host prices, stores the signed decision and honours it. Two price modes:
 *
 *   - "route" ({@link admitRoutedImage}): asked BEFORE credits are held, and
 *     only where the deployment turned it on (`IMAGE_ROUTE_QUOTE_PRICING`, off
 *     by default: a worker built before the send hook would run such a job on
 *     the default provider at the route's price). A `acceptsImage` yes with a
 *     usable `quoteImage` makes the quote — turned into base credits by the
 *     platform's one USD rule and marked up as the host marks up any base at
 *     the job's price id — the job's hold override. The job is charged as held
 *     (an image is priced per image: no metering).
 *   - "platform" ({@link admitPlatformImageRoute}): asked right AFTER credits
 *     were held as a default run's, never for a job already priced on the
 *     route, and never for a model `platformRouteImageWanted` says the route
 *     never takes (asked before anything is read). A `platformRouteImage` yes
 *     sends the run to the route; the hold and the charge stay the default ones
 *     and the route's bill is a cost only. A yes with `waitMinutes` is kept on
 *     the decision (`waitSec`, at most 30 minutes, as for video): the send waits
 *     that long for the route to have room (lib/image-route.ts). A
 *     `{ refuse: true }` fails the job with the platform's "try again later"
 *     sentence through the failure funnel (lib/job-failure.ts), releases its
 *     hold through the refund funnel (lib/credits-job-lifecycle.ts), and hands
 *     the caller that refusal (`RouteCannotTakeRequestError`, reason
 *     `unavailable`) to answer or raise, as video does
 *     (video-route-platform.ts). A refusal that says why (`reason`, one of
 *     {@link IMAGE_ROUTE_REFUSAL_REASONS}; any other reads as `other`) is
 *     said with that reason's sentence and status: `choice_not_offered` is a
 *     422, as video's.
 *
 * A request whose default charge is settled at the commit from the default
 * provider's own task, or a set settled on the images it stores, is never
 * offered (lib/image-route-request.ts). Nothing is read for a price id that
 * names no image model the send hook sends. A decision is stored by a
 * compare-and-set on a job that has not started, merged into its inputs as
 * they are then.
 *
 * After the commit, {@link reportImageRouteSettled} tells the route what was
 * charged and what it billed. With no image route service — or one without
 * the member a step asks — nothing is read or written and every default path
 * is exactly as it was. Best effort throughout: anything that fails leaves the
 * job on the default path, held and charged as it already is.
 */
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { usdToCredits } from "@nodaro/shared/credits"
import { supabase } from "../../lib/supabase.js"
import { settledCharge, type UsageAmountRow } from "../../lib/usage-amount.js"
import { config } from "../../lib/config.js"
import { getAppSettings, settingsReadFailed } from "../../lib/app-settings.js"
import { getPluginServices, pluginServicesLoaded } from "../../lib/private-plugins/services-registry.js"
import type { PluginAlternateImageRequest, PluginAlternateRoutesService, PluginImageRouteSettledReport } from "../../lib/private-plugins/types.js"
import { loopbackFetch } from "../../services/workflow-engine/loopback-fetch.js"
import { markJobFailedDetailed } from "../../lib/job-failure.js"
import { refundJobHoldsConfirmed } from "../../lib/credits-job-lifecycle.js"
import { platformRouteWaitSec } from "../../lib/video-route-decision.js"
import { hasNoDefaultProvider } from "../../lib/route-only-models.js"
import {
  ROUTE_REFUSAL_MESSAGES,
  RouteCannotTakeRequestError,
  type RouteRefusalReason,
  isRouteCannotTakeRequestError,
  routeRefusalFromBody,
} from "../../lib/video-route-refusal.js"
import {
  imageRouteCodeOf,
  imageRouteRequestOfInput,
  imageRouteRunOf,
  imageRouteServiceOf,
  isImageRouteJobType,
} from "../../lib/image-route-request.js"
import {
  IMAGE_ROUTE_STAMP_KEY,
  carriesImageRouteStamp,
  imageRouteRequestKey,
  imageRouteStamp,
  imageRouteStampOf,
  type ImageRouteStamp,
  type SignedImageRouteStamp,
} from "../../lib/image-route-decision.js"
import { imageRouteFormatSendable, imageRouteMaskSendable, imageRoutePriceIdSizeSendable, imageRouteSendable, imageRouteSizeSendable, kieImageSendModel } from "../../providers/kie/image-route-scope.js"
import { PLATFORM_RUN_WATCH_KEY, platformRunWatch, platformRunWatchOf, watchKeyOfAnswer, type SignedPlatformRunWatch } from "../../lib/platform-run-watch.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { applyServiceMarkup } from "./service-margin.js"
import { baseOfCharged } from "./video-route-platform.js"

/**
 * Whether a route-priced admission can be asked here: the deployment turned
 * the route's own price on (`IMAGE_ROUTE_QUOTE_PRICING`) and the route service
 * has every member it needs. Pure.
 */
export function imageRouteAdmissionMayAsk(): boolean {
  // The service first: an install with none (every job's reservation asks) reads nothing more.
  const service = imageRouteServiceOf(getPluginServices().alternateRoutes)
  if (typeof service?.acceptsImage !== "function" || typeof service.quoteImage !== "function") return false
  return config.IMAGE_ROUTE_QUOTE_PRICING === true
}

/**
 * Whether a platform-priced admission can be asked here: the route service has
 * the member (what the internal door answers as `served`); and, given the
 * price id a job was held under, that the id names an image model the send
 * hook sends and the service wants one of the models such a job is sent as
 * ({@link platformImageRouteWanted}). Pure and synchronous, so a reservation
 * lane spends nothing more on any other job.
 */
export function platformImageRouteMayAsk(priceId?: string): boolean {
  const service = imageRouteServiceOf(getPluginServices().alternateRoutes)
  if (typeof service?.platformRouteImage !== "function") return false
  if (priceId === undefined) return true
  return imageRoutePriceIdMayRoute(priceId) && platformImageRouteWanted(priceId)
}

/** The models a job held under `priceId` may be sent as: the priced one, and its image-to-image sibling. Pure. */
function sendModelsOf(priceId: string): string[] {
  const model = priceId.split(":")[0]!
  return [...new Set([model, kieImageSendModel(model, true)])].filter(imageRouteSendable)
}

/** The service's `platformRouteImageWanted` for one model: absent = wanted, a throw = not. */
function wantsModel(service: PluginAlternateRoutesService | undefined, model: string): boolean {
  if (typeof service?.platformRouteImageWanted !== "function") return true
  try {
    return service.platformRouteImageWanted(model) === true
  } catch {
    return false
  }
}

/**
 * Whether the route service wants a platform-priced image run held under
 * `priceId` at all: it has no `platformRouteImageWanted` (every model is
 * asked, as before), or that says yes for one of the models such a job may be
 * sent as. Pure; never throws (a throw reads as no).
 */
export function platformImageRouteWanted(priceId: string): boolean {
  const service = getPluginServices().alternateRoutes
  if (typeof service?.platformRouteImageWanted !== "function") return true
  return sendModelsOf(priceId).some((model) => wantsModel(service, model))
}

/**
 * Whether a job priced under `priceId` may be one an image route runs: the id
 * names an image model the default provider sends through the hook (as
 * priced, or as its image-to-image sibling), at a size not kept to the
 * default provider (`imageRoutePriceIdSizeSendable`: Seedream 5.5's 3K). Pure:
 * asked before any read, at admission and at the settlement report.
 */
export function imageRoutePriceIdMayRoute(priceId: unknown): boolean {
  if (typeof priceId !== "string" || priceId.length === 0) return false
  const model = priceId.split(":")[0]!
  return (imageRouteSendable(model) || imageRouteSendable(kieImageSendModel(model, true))) && imageRoutePriceIdSizeSendable(priceId)
}

/** Whether an admission of this job can matter at all (its price id, and its lane when the caller names it). Pure. */
function mayMatter(args: { priceId: string; jobType?: string }): boolean {
  return (args.jobType === undefined || isImageRouteJobType(args.jobType)) && imageRoutePriceIdMayRoute(args.priceId)
}

/** Whether the asker's deadline has passed (a decision then is never stored: the asker went on without it). */
function pastDeadline(deadlineAt: number | undefined): boolean {
  return deadlineAt !== undefined && Date.now() >= deadlineAt
}

interface JobRead {
  readonly jobType: string
  readonly input: Record<string, unknown>
}

/** The job's inputs and type (the lane's own name for it when the caller knows it: a workflow node's job). */
async function readJob(jobId: string, laneJobType?: string): Promise<JobRead | null> {
  // trash-read: the job whose credits are being held.
  const { data, error } = await supabase.from("jobs").select("job_type, input_data").eq("id", jobId).maybeSingle()
  if (error || !data) return null
  const row = data as { job_type: string | null; input_data: Record<string, unknown> | null }
  const input = row.input_data ?? {}
  return { jobType: laneJobType ?? row.job_type ?? (typeof input.type === "string" ? input.type : ""), input }
}

/**
 * The request a job states, when a route may be offered it at all (never at a
 * size kept to the default provider: Seedream 5.5's 3K; never for a file kept
 * to it: Nano Banana 3's PNG and WebP; never with a mask kept to it: Nano
 * Banana 3's mask edit).
 */
function offeredRequest(jobId: string, job: JobRead): PluginAlternateImageRequest | null {
  if (!isImageRouteJobType(job.jobType)) return null
  const request = imageRouteRequestOfInput(jobId, job.jobType, job.input, kieImageSendModel)
  return request
    && imageRouteSendable(request.model)
    && imageRouteSizeSendable(request.model, request.resolution)
    && imageRouteFormatSendable(request.model, request.outputFormat)
    && imageRouteMaskSendable(request.model, request.maskUrl)
    ? request
    : null
}

function safely<T>(jobId: string, member: string, call: () => T): T | null {
  try {
    return call()
  } catch (err) {
    console.warn(`[image-route] job ${jobId}: ${member} threw; the default path is kept: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

function routeIdOf(answer: { routeId?: unknown } | null | undefined): string | undefined {
  return typeof answer?.routeId === "string" && answer.routeId.length > 0 ? answer.routeId : undefined
}

function quotedUsdOf(service: PluginAlternateRoutesService, jobId: string, request: PluginAlternateImageRequest): number | undefined {
  const q = safely(jobId, "quoteImage", () => (typeof service.quoteImage === "function" ? service.quoteImage(request) : null))
  return q && typeof q.usd === "number" && Number.isFinite(q.usd) && q.usd > 0 ? q.usd : undefined
}

interface JobNow {
  status: string | null
  provider_task_id: string | null
  usage_log_id: string | null
  input_data: Record<string, unknown> | null
}

/**
 * A watched run (`{ default: true, watch }`, lib/platform-run-watch.ts): the
 * default provider runs it as a null answer leaves it, and only its signed
 * record is added to the job's inputs as they are now, under the same
 * compare-and-set as a decision (pending, no task id, no decision, the
 * last checked again in the write itself, so a decision another admission
 * stored meanwhile is never overwritten). The record names the payer only by
 * its opaque tag. Best effort: a record not kept only means its end is not
 * reported. Always null.
 */
async function keepImageWatch(jobId: string, fields: Omit<Parameters<typeof platformRunWatch>[1], "payerId">, deadlineAt: number | undefined): Promise<null> {
  // trash-read: the job whose watch is being stored, as it is now.
  const { data, error } = await supabase.from("jobs").select("status, provider_task_id, input_data, user_id").eq("id", jobId).maybeSingle()
  const now = data as (Pick<JobNow, "status" | "provider_task_id" | "input_data"> & { user_id?: string | null }) | null
  if (error || !now || now.status !== "pending" || (now.provider_task_id ?? null) !== null || carriesImageRouteStamp(now.input_data) || pastDeadline(deadlineAt)) {
    console.warn(`[image-route] job ${jobId}: the watch on its default run was not kept; its end is not reported`)
    return null
  }
  const watch: SignedPlatformRunWatch = platformRunWatch(jobId, { ...fields, payerId: now.user_id ?? null })
  const { data: rows, error: writeError } = await supabase
    .from("jobs")
    .update({ input_data: { ...(now.input_data ?? {}), [PLATFORM_RUN_WATCH_KEY]: watch } })
    .eq("id", jobId)
    .eq("status", "pending")
    .is("provider_task_id", null)
    .is(`input_data->${IMAGE_ROUTE_STAMP_KEY}`, null)
    .select("id")
  if (writeError || !Array.isArray(rows) || rows.length === 0) {
    console.warn(`[image-route] job ${jobId}: the watch on its default run was not kept (${writeError ? writeError.message : "the job moved on"}); its end is not reported`)
  }
  return null
}

/**
 * Stores a decision on the job as a compare-and-set: it lands only while the
 * job has not started (still pending, no task id) and, for the route's price,
 * before any hold; and only the decision key is added, to the job's inputs as
 * they are NOW, never to a copy read earlier. Answers the decision the job
 * carries after it: this one, one an earlier ask of the same job stored first
 * (same price mode and price id), or null for the default path.
 */
async function storeStamp(jobId: string, stamp: SignedImageRouteStamp, deadlineAt: number | undefined): Promise<ImageRouteStamp | null> {
  // trash-read: the job whose decision is being stored, as it is now.
  const { data, error } = await supabase.from("jobs").select("status, provider_task_id, usage_log_id, input_data").eq("id", jobId).maybeSingle()
  if (error || !data) {
    console.error(`[image-route] job ${jobId}: the job could not be read to store its decision${error ? ` (${error.message})` : ""}; the default path is kept`)
    return null
  }
  const now = data as JobNow
  if (carriesImageRouteStamp(now.input_data)) {
    const first = imageRouteStampOf(now.input_data, jobId)
    return first && first.priceMode === stamp.priceMode && first.priceId === stamp.priceId ? first : null
  }
  const beforeHold = stamp.priceMode === "route"
  const started = now.status !== "pending" || (now.provider_task_id ?? null) !== null || (beforeHold && (now.usage_log_id ?? null) !== null)
  if (started || pastDeadline(deadlineAt)) {
    console.warn(`[image-route] job ${jobId}: ${started ? "the job moved on" : "the asker's deadline passed"} before its decision could be stored; the default path is kept`)
    return null
  }
  const cas = supabase
    .from("jobs")
    .update({ input_data: { ...(now.input_data ?? {}), [IMAGE_ROUTE_STAMP_KEY]: stamp } })
    .eq("id", jobId)
    .eq("status", "pending")
    .is("provider_task_id", null)
  const { data: rows, error: writeError } = await (beforeHold ? cas.is("usage_log_id", null) : cas).select("id")
  if (writeError) {
    console.error(`[image-route] job ${jobId}: the decision could not be stored (${writeError.message}); the default path is kept`)
    return null
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    console.warn(`[image-route] job ${jobId}: the job moved on while its decision was stored; the default path is kept`)
    return null
  }
  return stamp
}

/**
 * The route-priced decision for an image job, asked before its credits are
 * held: the hold override, or null for the default path. A replayed
 * reservation holds what the stored decision held. `deadlineAt`: the asker's
 * own deadline (a loopback's), after which nothing is decided. Never throws.
 */
export async function admitRoutedImage(args: { jobId: string; priceId: string; jobType?: string; deadlineAt?: number }): Promise<{ holdCredits: number } | null> {
  if (!imageRouteAdmissionMayAsk() || !mayMatter(args) || pastDeadline(args.deadlineAt)) return null
  const service = getPluginServices().alternateRoutes!
  try {
    const job = await readJob(args.jobId, args.jobType)
    if (!job || !isImageRouteJobType(job.jobType)) return null
    if (carriesImageRouteStamp(job.input)) {
      const existing = imageRouteStampOf(job.input, args.jobId)
      return existing?.priceMode === "route" && existing.priceId === args.priceId ? { holdCredits: existing.heldCredits } : null
    }
    const request = offeredRequest(args.jobId, job)
    if (!request) return null
    const routeId = routeIdOf(safely(args.jobId, "acceptsImage", () => service.acceptsImage!(request)))
    if (!routeId) {
      const code = imageRouteCodeOf(safely(args.jobId, "explainImage", () => service.explainImage?.(request) ?? null))
      if (code) console.info(`[image-route] job ${args.jobId}: ${request.model} not taken at the route's price (${code})`)
      return null
    }
    const usd = quotedUsdOf(service, args.jobId, request)
    if (usd === undefined) {
      console.warn(`[image-route] job ${args.jobId}: route ${routeId} took ${request.model} but gave no quote; the default path is kept`)
      return null
    }
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return null
    const baseCredits = usdToCredits(usd)
    const heldCredits = applyServiceMarkup(baseCredits, settings, args.priceId)
    const stamp = imageRouteStamp(args.jobId, {
      routeId, model: request.model, priceMode: "route", priceId: args.priceId,
      requestKey: imageRouteRequestKey(job.input), quotedUsd: usd, baseCredits, heldCredits,
    })
    const kept = await storeStamp(args.jobId, stamp, args.deadlineAt)
    if (!kept) return null
    console.warn(`[image-route] job ${args.jobId}: ${request.model} on route ${kept.routeId} at the route's price (${kept.heldCredits} credits held)`)
    return { holdCredits: kept.heldCredits }
  } catch (err) {
    console.error(`[image-route] job ${args.jobId}: the route-priced admission failed; the default path is kept: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * The refusal reasons an image route may give: the video ones that can be said
 * of an image. Any other reason it gives (a reference video, a draft) reads as
 * `other`, so no sentence a person reads speaks of a video.
 */
export const IMAGE_ROUTE_REFUSAL_REASONS = ["choice_not_offered", "size_or_length", "unavailable", "other"] as const satisfies readonly RouteRefusalReason[]

/**
 * What a platform ask of an image route answered, made safe: a run on a route
 * (with any wait it asked for), a refusal (with the reason it gave, one of
 * {@link IMAGE_ROUTE_REFUSAL_REASONS}; any other string reads as `other`, no
 * reason as none), else undefined.
 */
function platformAnswerOf(answer: unknown): { routeId: string; waitSec?: number } | { refuse: true; reason?: RouteRefusalReason } | { watchKey: string } | undefined {
  const a = answer as { routeId?: unknown; waitMinutes?: unknown; refuse?: unknown; reason?: unknown } | null | undefined
  const watchKey = watchKeyOfAnswer(answer)
  if (watchKey !== undefined && a?.refuse !== true) return { watchKey }
  if (a?.refuse === true) {
    if (typeof a.reason !== "string" || a.reason === "") return { refuse: true }
    const reason = (IMAGE_ROUTE_REFUSAL_REASONS as readonly string[]).includes(a.reason) ? (a.reason as RouteRefusalReason) : "other"
    return { refuse: true, reason }
  }
  const routeId = routeIdOf(a)
  if (!routeId) return undefined
  const waitSec = platformRouteWaitSec(a?.waitMinutes)
  return waitSec !== undefined ? { routeId, waitSec } : { routeId }
}

/** The statuses a job has before a worker takes it: the only ones a refusal is written on (as video's). */
const NOT_STARTED: readonly string[] = ["pending", "queued"]

/**
 * What a platform ask of an image route settled on: the stored decision; the
 * route's refusal (the job already failed and its hold released: answer or
 * raise it); or null, the run stays on the default provider.
 */
export type PlatformImageRouteAdmission = ImageRouteStamp | RouteCannotTakeRequestError | null

/**
 * The platform-priced decision for an image job whose credits were just held
 * as a default run's (see {@link PlatformImageRouteAdmission}). `deadlineAt`
 * as for {@link admitRoutedImage}: past it nothing is decided (no route, no
 * refusal, nothing written). Never throws.
 */
export async function admitPlatformImageRoute(args: { jobId: string; priceId: string; heldCredits: number; jobType?: string; deadlineAt?: number }): Promise<PlatformImageRouteAdmission> {
  if (!platformImageRouteMayAsk() || !(args.heldCredits > 0) || !mayMatter(args) || pastDeadline(args.deadlineAt)) return null
  // Asked before anything is read: a model the route never takes costs no read.
  if (!platformImageRouteWanted(args.priceId)) return null
  const service = getPluginServices().alternateRoutes!
  // A model served only by a route has no default provider to run a job the route was not
  // decided for: every way below the run would stay on the default provider refuses it instead,
  // failed and refunded (lib/route-only-models.ts, `image-platform-admission-no-route`). A job
  // another path owns (a decision already made, a job that moved on) is left to that path.
  const pricedModel = pricedModelOf(args.priceId)
  const noRoute = (): Promise<RouteCannotTakeRequestError | null> | null =>
    hasNoDefaultProvider(pricedModel) ? refusePlatformImageRun(args, pricedModel, "unavailable") : null
  try {
    const job = await readJob(args.jobId, args.jobType)
    if (!job) return null
    if (!isImageRouteJobType(job.jobType)) return noRoute()
    // A replayed reservation keeps the decision already made; one priced on the route is admission's.
    if (carriesImageRouteStamp(job.input)) {
      const existing = imageRouteStampOf(job.input, args.jobId)
      return existing?.priceMode === "platform" ? existing : null
    }
    // A replayed reservation of a watched run stays the default run it was.
    if (platformRunWatchOf(job.input, args.jobId)) return noRoute()
    const request = offeredRequest(args.jobId, job)
    // The model the send will name, asked again now that the job is read.
    if (!request || !wantsModel(service, request.model)) return noRoute()
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return noRoute()
    const baseCredits = baseOfCharged(args.heldCredits, settings, args.priceId)
    if (!(baseCredits > 0)) return noRoute()
    if (pastDeadline(args.deadlineAt)) return lateDecision(args.jobId)
    const answer = platformAnswerOf(safely(args.jobId, "platformRouteImage", () => service.platformRouteImage!({
      request,
      platformBase: { credits: baseCredits, usd: baseCredits * CREDIT_BASE_USD },
      chargedCredits: args.heldCredits,
      priceId: args.priceId,
    })))
    if (!answer) return noRoute()
    // The asker stopped waiting while this was decided: nothing is written, the run is its default one.
    if (pastDeadline(args.deadlineAt)) return lateDecision(args.jobId)
    if ("refuse" in answer) return refusePlatformImageRun(args, request.model, answer.reason ?? "unavailable")
    // Only a run on the route can serve a model served only by a route: a watch on a default run refuses it.
    if ("watchKey" in answer && hasNoDefaultProvider(request.model)) return noRoute()
    if ("watchKey" in answer) return keepImageWatch(args.jobId, { kind: "image", model: request.model, key: answer.watchKey, baseCredits }, args.deadlineAt)
    const stamp = imageRouteStamp(args.jobId, {
      routeId: answer.routeId, model: request.model, priceMode: "platform", priceId: args.priceId,
      requestKey: imageRouteRequestKey(job.input), quotedUsd: quotedUsdOf(service, args.jobId, request) ?? 0,
      baseCredits, heldCredits: args.heldCredits,
      ...(answer.waitSec !== undefined ? { waitSec: answer.waitSec } : {}),
    })
    const kept = await storeStamp(args.jobId, stamp, args.deadlineAt)
    if (!kept) return null
    console.warn(`[image-route] job ${args.jobId}: ${request.model} on route ${kept.routeId} at the platform's price (base ${kept.baseCredits} credits${kept.waitSec !== undefined ? `, waits up to ${kept.waitSec} s for room` : ""})`)
    return kept
  } catch (err) {
    console.error(`[image-route] job ${args.jobId}: the platform-priced admission failed; ${hasNoDefaultProvider(pricedModel) ? "a model served only by a route is refused" : "the default provider runs it"}: ${err instanceof Error ? err.message : String(err)}`)
    return noRoute()
  }
}

function lateDecision(jobId: string): null {
  console.warn(`[image-route] job ${jobId}: the platform-priced route was decided after its asker stopped waiting; nothing is kept, the default provider runs it`)
  return null
}

/**
 * The route refused a request it was asked to take at the platform's price:
 * the job fails with the sentence of the reason it gave (none: `unavailable`,
 * the platform's "try again later"; `choice_not_offered`: the setting is not
 * offered, a 422 as video's) (the failure
 * funnel, from a status no worker has taken yet: a compare-and-set), giving the
 * request's Idempotency-Key back in the same write (nothing was started, so the
 * same request sent again later is a new one), and its hold is released (the
 * refund funnel). A job that started or ended meanwhile
 * is not refused (its own path settles it): null, the run goes on as it is. A
 * failure write that did not answer still releases the hold: the caller never
 * queues a refused job. The refusal returned is what the caller answers or
 * raises. Nothing is ever sent for it, so nothing is ever charged.
 */
async function refusePlatformImageRun(args: { jobId: string; priceId: string }, model: string, reason: RouteRefusalReason): Promise<RouteCannotTakeRequestError | null> {
  const failed = await markJobFailedDetailed(args.jobId, { error_message: ROUTE_REFUSAL_MESSAGES[reason], error_detail: null, from: NOT_STARTED, extra: { idempotency_key: null } })
  if (failed === "missed") {
    console.warn(`[image-route] job ${args.jobId}: the route refused it at the platform's price, but it had started or ended meanwhile; not refused`)
    return null
  }
  if (!(await refundJobHoldsConfirmed(args.jobId))) {
    console.error(`[ALERT] job ${args.jobId}: refused by the image route at the platform's price, and its hold could not be confirmed released; the reserved-hold sweep must return it.`)
  }
  if (failed === "error") console.error(`[ALERT] job ${args.jobId}: refused by the image route at the platform's price, and could not be marked failed; its hold was released and it is never queued.`)
  console.warn(`[image-route] job ${args.jobId}: ${model} refused by the route at the platform's price (${reason}); failed and refunded`)
  return new RouteCannotTakeRequestError(args.priceId, reason, `platform-refused:${reason}`)
}

/**
 * After a job's charge is committed (workers/shared.ts `commitJobCredits`):
 * when a route ran the job's image, tells the route service what the person
 * was charged and what the route billed (`platformSettledImage`). Reads
 * nothing when no route service listens. Best effort; may run again for the
 * same job (keyed by the job). Never throws.
 */
/** The longest a commit's tail waits on the route service's settled report. */
const IMAGE_REPORT_TIMEOUT_MS = 5_000

export async function reportImageRouteSettled(args: { jobId: string; usageLogId: string }): Promise<void> {
  const service = getPluginServices().alternateRoutes
  if (typeof service?.platformSettledImage !== "function") return
  try {
    // trash-read: a settled job's own decision.
    const { data: job } = await supabase.from("jobs").select("input_data").eq("id", args.jobId).maybeSingle()
    const input = (job as { input_data?: Record<string, unknown> | null } | null)?.input_data ?? null
    const stamp = imageRouteStampOf(input, args.jobId)
    const run = imageRouteRunOf(input)
    // A watched default run (lib/platform-run-watch.ts): the default provider
    // delivered it; told with its key, by the environment that admitted it.
    const watch = stamp ? undefined : platformRunWatchOf(input, args.jobId)
    if (watch) {
      if (watch.kind !== "image" || watch.env !== getRuntimeEnv()) return
      const charged = await committedChargeOf(args.usageLogId)
      if (charged === null) return
      await sendImageSettled(service, {
        jobId: args.jobId, model: watch.model, routeId: "", priceMode: "platform", chargedCredits: charged,
        baseCredits: watch.baseCredits, billedUsd: null, deliveredBy: "default", watchKey: watch.key,
      })
      return
    }
    // Only a run the route delivered: a decision the send did not take is the default provider's job.
    if (!stamp || run?.state !== "done" || run.routeId !== stamp.routeId) return
    const charged = await committedChargeOf(args.usageLogId)
    if (charged === null) return
    await sendImageSettled(service, {
      jobId: args.jobId,
      model: stamp.model,
      routeId: stamp.routeId,
      priceMode: stamp.priceMode,
      chargedCredits: charged,
      baseCredits: stamp.baseCredits,
      billedUsd: run.billedUsd ?? null,
      deliveredBy: "route",
    })
  } catch (err) {
    console.warn(`[image-route] job ${args.jobId}: the settlement was not reported to the route: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** What the person was charged on a committed usage log, through the one charge reader (never the hold); null when not committed. */
async function committedChargeOf(usageLogId: string): Promise<number | null> {
  const { data: log } = await supabase.from("usage_logs").select("status, credits_charged, credits_used").eq("id", usageLogId).maybeSingle()
  const committed = log as UsageAmountRow | null
  if (committed?.status !== "committed") return null
  return settledCharge(committed)
}

/** One settled report, never holding the commit up: its tail waits at most IMAGE_REPORT_TIMEOUT_MS. */
async function sendImageSettled(service: PluginAlternateRoutesService, report: PluginImageRouteSettledReport): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.resolve(service.platformSettledImage!(report)),
    new Promise<void>((_, reject) => { timer = setTimeout(() => reject(new Error("the route service did not answer in time")), IMAGE_REPORT_TIMEOUT_MS) }),
  ]).finally(() => clearTimeout(timer))
}

// ── From the standalone orchestrator (it loads no plugins) ──

/** How long the orchestrator waits on one of the API's image route doors. */
export const IMAGE_ROUTE_LOOPBACK_TIMEOUT_MS = 10_000
/**
 * How long the API's door gives an admission (ee/routes/image-route-internal.ts):
 * shorter than the orchestrator's wait, so no decision is stored after the
 * orchestrator went on without it.
 */
export const IMAGE_ROUTE_ADMIT_DEADLINE_MS = 7_000
/** After a door serves nothing, answers with an error or cannot be reached, the orchestrator stops asking it for this long. */
export const IMAGE_ROUTE_UNSERVED_TTL_MS = 5 * 60_000

type Door = "admit" | "admit-platform"
let unservedUntil: Readonly<Partial<Record<Door, number>>> = {}
/**
 * Priced models the API's platform door said its route never takes
 * (`wanted: false`, the route's `platformRouteImageWanted`), until when: the
 * orchestrator does not ask the door for a node of one of them meanwhile.
 */
let unwantedUntil: Readonly<Record<string, number>> = {}

/** Test-only: forget every door's pause, and every model the platform door said it does not want. */
export function _resetImageRouteServedForTests(): void {
  unservedUntil = {}
  unwantedUntil = {}
}

function pauseDoor(door: Door): void {
  unservedUntil = { ...unservedUntil, [door]: Date.now() + IMAGE_ROUTE_UNSERVED_TTL_MS }
}

const pricedModelOf = (priceId: string): string => priceId.split(":")[0]!

/**
 * One door's answer: its body when it answered OK; a refusal the door
 * answered (`refusalOf`: a refusal is an answer of a served door, so no pause);
 * else null, and the door is paused.
 */
async function askApi<T>(
  door: Door,
  body: Record<string, unknown>,
  jobId: string,
  refusalOf?: (answer: unknown) => RouteCannotTakeRequestError | null,
  opts: { throughPause?: boolean } = {},
): Promise<T | RouteCannotTakeRequestError | null> {
  if (!opts.throughPause && Date.now() < (unservedUntil[door] ?? 0)) return null
  try {
    const port = process.env.BACKEND_PORT || process.env.PORT || "8000"
    const res = await loopbackFetch(
      `http://localhost:${port}/v1/image-route/internal/${door}`,
      {
        method: "POST",
        headers: { "X-Internal-Orchestrator-Secret": config.INTERNAL_ORCHESTRATOR_SECRET, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(IMAGE_ROUTE_LOOPBACK_TIMEOUT_MS),
      },
      { label: "image route admission", delaysMs: [500] },
    )
    if (!res.ok) {
      const refusal = refusalOf?.(await res.json().catch(() => null)) ?? null
      if (refusal) return refusal
      // A 404 while a deploy swaps the API, a 403, a 5xx: every node would wait on it again.
      pauseDoor(door)
      console.warn(`[image-route] job ${jobId}: the image route ${door} answered ${res.status}; the default path is kept, and it is not asked again for a while`)
      return null
    }
    const answer = (await res.json()) as T & { served?: unknown }
    if (answer.served === false) pauseDoor(door)
    return answer
  } catch (err) {
    pauseDoor(door)
    console.warn(`[image-route] job ${jobId}: the image route ${door} could not be asked; the default path is kept, and it is not asked again for a while: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * {@link admitRoutedImage} from any process: a process that loaded the
 * plugins decides here; the standalone orchestrator asks this container's
 * API (`/v1/image-route/internal/admit`). Never throws.
 */
export async function admitRoutedImageAnywhere(args: { jobId: string; priceId: string; jobType: string }): Promise<{ holdCredits: number } | null> {
  if (!isImageRouteJobType(args.jobType) || !mayMatter(args)) return null
  if (pluginServicesLoaded()) return admitRoutedImage(args)
  const answer = await askApi<{ admitted?: { holdCredits?: unknown } | null }>("admit", { jobId: args.jobId, priceId: args.priceId, jobType: args.jobType }, args.jobId)
  const hold = isRouteCannotTakeRequestError(answer) ? undefined : answer?.admitted?.holdCredits
  return typeof hold === "number" && Number.isInteger(hold) && hold >= 0 ? { holdCredits: hold } : null
}

/**
 * {@link admitPlatformImageRoute} from any process: a process that loaded the
 * plugins decides here; the standalone orchestrator asks this container's API
 * (`/v1/image-route/internal/admit-platform`), and does not ask it again for a
 * while about a priced model it said its route never takes (`wanted: false`).
 * The route's refusal (the job already failed and refunded where it was
 * decided), or null: the run is queued as always. Any failure to ask leaves
 * the run on the default provider. Never throws.
 */
export async function admitPlatformImageRouteAnywhere(args: { jobId: string; priceId: string; heldCredits: number; jobType: string }): Promise<RouteCannotTakeRequestError | null> {
  if (!isImageRouteJobType(args.jobType) || !(args.heldCredits > 0) || !mayMatter(args)) return null
  if (pluginServicesLoaded()) {
    const admitted = await admitPlatformImageRoute(args)
    return isRouteCannotTakeRequestError(admitted) ? admitted : null
  }
  const model = pricedModelOf(args.priceId)
  // A model served only by a route is always asked: a pause would leave its run with no decision,
  // and the send then fails it (lib/route-only-models.ts, `image-orchestrator-admission-not-asked`).
  const noDefault = hasNoDefaultProvider(model)
  if (!noDefault && Date.now() < (unwantedUntil[model] ?? 0)) return null
  const answer = await askApi<{ wanted?: unknown }>(
    "admit-platform",
    { jobId: args.jobId, priceId: args.priceId, heldCredits: args.heldCredits, jobType: args.jobType },
    args.jobId,
    (body) => routeRefusalFromBody(args.priceId, body),
    { throughPause: noDefault },
  )
  if (isRouteCannotTakeRequestError(answer)) return answer
  if (answer?.wanted === false) unwantedUntil = { ...unwantedUntil, [model]: Date.now() + IMAGE_ROUTE_UNSERVED_TTL_MS }
  return null
}
