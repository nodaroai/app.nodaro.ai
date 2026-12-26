/**
 * A route at the PLATFORM's price (lib/private-plugins/types.ts
 * `platformRoute`): a job held exactly as a default-provider run may still be
 * sent to the route, when the route service itself chooses to take it. The
 * person's hold and charge never change; only where the run goes does.
 *
 * Asked once per job, right after its credits are held (both reservation
 * lanes: ee/lib/credit-guard-impl.ts and the workflow orchestrator), with the
 * base that hold is built on. A yes is stored on the job as a signed decision
 * with `priceMode: "platform"`, which the run obeys like any routed decision
 * (lib/alternate-route.ts) and every settlement reads as an ordinary job's
 * (video-route-settlement.ts, `stampSettlesOnRoute`).
 *
 * The saved routing policy comes first: a model it routes for the service is
 * priced on the route by admission (video-route-admission.ts) and never asked
 * here. With no route service, or one without `platformRoute`, nothing is read;
 * nor for a model its `platformRouteWanted` says it never takes.
 * Best effort throughout: anything that fails leaves the run on the default
 * provider, held and charged as it already is.
 *
 * The route may instead refuse the request (`{ refuse: true }`): the job is
 * failed with the platform's "try again later" sentence through the failure
 * funnel (lib/job-failure.ts), its hold released through the refund funnel
 * (lib/credits-job-lifecycle.ts), and the caller is handed that refusal
 * (`RouteCannotTakeRequestError`, reason `unavailable`) to answer or raise.
 *
 * Or it may keep the run on the default provider and ask to hear how it ends
 * (`{ default: true, watch: { key } }`, lib/platform-run-watch.ts): the run is
 * the null answer's, and only a signed record is kept on the job, under the
 * same compare-and-set as a decision.
 */
import { kling45NeedsRoute } from "../../lib/kling45-inputs.js"
import { hasNoDefaultProvider } from "../../lib/route-only-models.js"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { supabase } from "../../lib/supabase.js"
import { getPluginServices, pluginServicesLoaded } from "../../lib/private-plugins/services-registry.js"
import { config } from "../../lib/config.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { deliveredTask, readRouteLedger } from "../../lib/video-route-ledger.js"
import { settledCharge, type UsageAmountRow } from "../../lib/usage-amount.js"
import { loopbackFetch } from "../../services/workflow-engine/loopback-fetch.js"
import type { PluginAlternateRoutesService, PluginAlternateRouteRequest, PluginPlatformSettledReport } from "../../lib/private-plugins/types.js"
import { ALTERNATE_ROUTE_JOB_TYPES, type AlternateRouteJobType } from "../../lib/alternate-route-request.js"
import { priceFactorKey, videoRouteChoiceFor } from "../../lib/video-route-policy.js"
import { routeTakesReferenceTaskType } from "@nodaro/render-rules"
import { routeTaskTypeSwitchesHere } from "../../lib/video-route-task-type-switches.js"
import { routedRequestTaskType } from "./video-route-request.js"
import { markJobFailedDetailed } from "../../lib/job-failure.js"
import { refundJobHoldsConfirmed } from "../../lib/credits-job-lifecycle.js"
import { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES, isRouteCannotTakeRequestError, routeRefusalFromBody } from "../../lib/video-route-refusal.js"
import {
  VIDEO_ROUTE_STAMP_KEY,
  foreignVideoRouteStamp,
  platformRouteWaitSec,
  videoRouteRequestKey,
  videoRouteServiceOf,
  videoRouteStamp,
  videoRouteStampOf,
  type VideoRouteStamp,
} from "../../lib/video-route-decision.js"
import { PLATFORM_RUN_WATCH_KEY, platformRunWatch, platformRunWatchOf, watchKeyOfAnswer } from "../../lib/platform-run-watch.js"
import { applyServiceMarkup } from "./service-margin.js"
import { routedPriceIdOf, type RoutedPriceId } from "./video-route-pricing.js"
import { routedFactorKey } from "./video-route-listing.js"
import { getVideoRouteSettings } from "./video-route-settings.js"
import {
  VIDEO_ROUTE_OUTCOME_KEY,
  adjustedRouteRequest,
  draftFinalizeAskOf,
  draftFinalizeRouteRequest,
  measuredRouteRequest,
  readParent,
  unsupportedSetting,
  type VideoRouteOutcome,
} from "./video-route-admission.js"

const JOB_TYPES: ReadonlySet<string> = new Set(ALTERNATE_ROUTE_JOB_TYPES)

/** How long the commit's tail waits for the route service to hear a settled report. */
const REPORT_TIMEOUT_MS = 5_000

/** The settings a markup reads (any settings object that carries the markup and the service margins). */
type Settings = Parameters<typeof applyServiceMarkup>[1]

/**
 * The largest base whose marked-up price fits in `charged` at `priceId`: the
 * base a hold of `charged` credits was built on, never above it (a markup
 * that rounds up is taken off whole). Pure.
 */
export function baseOfCharged(charged: number, settings: Settings, priceId: string): number {
  if (!(charged > 0)) return 0
  const fits = (base: number) => applyServiceMarkup(base, settings, priceId) <= charged
  let lo = 0
  let hi = Math.floor(charged)
  if (!fits(lo)) return 0
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

interface PlatformAsk {
  readonly jobId: string
  readonly priceId: string
  /** The credits just held for the job (after markup), as the reservation reports them. */
  readonly heldCredits: number
  /** The part of that hold that is the run's add-ons (a voice track, a loop trim), marked up as held. */
  readonly addonCredits?: number
  /**
   * When the caller stops waiting (ms since the epoch): the internal door sets
   * it below its caller's timeout. Past it nothing is decided (no route, no
   * refusal, nothing written): the run stays on the default provider.
   */
  readonly deadlineAt?: number
}

/** The statuses a job has before a worker takes it: the only ones a decision (or a refusal) is written on. */
const NOT_STARTED: readonly string[] = ["pending", "queued"]

const pastDeadline = (args: PlatformAsk): boolean => args.deadlineAt !== undefined && Date.now() > args.deadlineAt

/**
 * Whether a job held under `priceId` may be asked about at all: a route
 * service that makes platform choices is loaded here, the id is a routable
 * video run's (a draft finalize follows its draft's route instead), and the
 * service wants that model (`platformRouteWanted`; absent = every model, a
 * throw = no). Pure and synchronous, so a reservation lane spends nothing
 * more on any other job.
 */
export function platformRouteMayAsk(priceId: string): boolean {
  const service = getPluginServices().alternateRoutes
  if (typeof service?.platformRoute !== "function") return false
  const parsed = routedPriceIdOf(priceId)
  if (parsed === undefined) return false
  // A draft's full render is asked only of a service that takes drafts at the platform's price and binds their
  // render to the supplier that made them (`platformRouteDrafts`); any other finalize follows its draft's route.
  if (parsed.kind === "draft-finalize" && service.platformRouteDrafts !== true) return false
  if (typeof service.platformRouteWanted !== "function") return true
  try {
    return service.platformRouteWanted(parsed.model) === true
  } catch {
    return false
  }
}

/**
 * What a platform ask settled on: the stored decision; the route's refusal
 * (the job already failed and its hold released: answer or raise it); or null,
 * the run stays on the default provider.
 */
export type PlatformRouteAdmission = VideoRouteStamp | RouteCannotTakeRequestError | null

/**
 * The route's platform-priced decision for a job whose credits were just
 * held as a default run's (see {@link PlatformRouteAdmission}). Never throws.
 */
export async function admitPlatformRoute(args: PlatformAsk): Promise<PlatformRouteAdmission> {
  const service = getPluginServices().alternateRoutes
  if (!platformRouteMayAsk(args.priceId) || !service) return null
  const parsed = routedPriceIdOf(args.priceId)!
  const held = args.heldCredits - Math.max(0, args.addonCredits ?? 0)
  // A model served only by a route has no default provider to take a run the route was not
  // decided for: refused, failed and refunded (lib/route-only-models.ts, `platform-admission-no-route`).
  const noDefault = hasNoDefaultProvider(parsed.model)
  if (!(held > 0)) return noDefault ? refusePlatformRun(args, { model: parsed.model, service: "unknown" }) : null
  try {
    return await decidePlatformRoute(service, args, parsed, held)
  } catch (err) {
    console.error(`[video-route] job ${args.jobId}: the platform-priced route was not decided; ${noDefault ? "a model served only by a route is refused" : "the run takes the default provider"}: ${err instanceof Error ? err.message : String(err)}`)
    return noDefault ? refusePlatformRun(args, { model: parsed.model, service: "unknown" }) : null
  }
}

async function decidePlatformRoute(service: PluginAlternateRoutesService, args: PlatformAsk, parsed: RoutedPriceId, held: number): Promise<PlatformRouteAdmission> {
  // trash-read: the job whose credits were just held.
  const { data, error } = await supabase.from("jobs").select("job_type, parent_job_id, input_data, user_id").eq("id", args.jobId).maybeSingle()
  if (error || !data) return null
  const row = data as { job_type: string | null; parent_job_id: string | null; input_data: Record<string, unknown> | null; user_id?: string | null }
  if (foreignVideoRouteStamp(row.input_data)) return null
  // A replayed reservation keeps the decision already made for it; one priced on the route is admission's.
  const existing = videoRouteStampOf(row.input_data, args.jobId)
  if (existing) return existing.priceMode === "platform" ? existing : null
  // A replayed reservation of a watched run stays the default run it was.
  if (platformRunWatchOf(row.input_data, args.jobId)) return null
  const jobType = row.job_type ?? (typeof row.input_data?.type === "string" ? row.input_data.type : "")
  // A model served only by a route: every way the run would stay on the default provider below
  // refuses it instead (failed and refunded), since it has none (lib/route-only-models.ts,
  // `platform-admission-no-route`). A job another path owns (another environment's decision, one
  // already made, a job that moved on) is left to that path, as for every model.
  const noDefault = hasNoDefaultProvider(parsed.model)
  const noRoute = (svcName: string): Promise<PlatformRouteAdmission> | null =>
    noDefault ? refusePlatformRun(args, { model: parsed.model, service: svcName }) : null
  if (!JOB_TYPES.has(jobType)) return noRoute(jobType || "unknown")
  const parent = row.parent_job_id ? await readParent(row.parent_job_id) : null
  const svc = videoRouteServiceOf({ jobType, parentJobType: parent?.jobType })
  const settings = await getVideoRouteSettings(args.priceId)
  const input = row.input_data ?? {}
  // A draft's full render follows its draft, whatever the policy says now.
  if (parsed.kind === "draft-finalize") return decidePlatformFinalize(service, args, parsed, held, { input, parent, jobType, userId: row.user_id ?? null, settings })
  // A request whose reference task type the route does not take (HappyWan's edit, where this
  // environment's switch is off) runs on the default provider whatever the routing says: the
  // platform route is never asked for it (decided 2026-12-10).
  const taskType = routedRequestTaskType({ jobType, model: parsed.model, input })
  const switches = await routeTaskTypeSwitchesHere([parsed.model])
  if (!routeTakesReferenceTaskType(parsed.model, taskType, switches)) return noRoute(svc)
  // A run the saved routing prices on the route is the route-priced admission's, made before the
  // hold. One that reaches here undecided was declined there: a model served only by a route has
  // nothing else to run it, so it is refused now rather than failed at its send.
  if (videoRouteChoiceFor(settings.video_route_policy, parsed.model, svc, taskType, switches) === "alternate") return noRoute(svc)
  // A draft is taken at the platform's price only by a service that binds its full render to the
  // supplier that made it (`platformRouteDrafts`): a route draft can then always be rendered at the
  // platform's price, or is refused, never stranded. Any other service never gets a draft, as before.
  if (input.draft === true && service.platformRouteDrafts !== true) return noRoute(svc)
  if (unsupportedSetting(jobType as AlternateRouteJobType, input, parsed.model)) return noRoute(svc)
  const measured = await measuredRouteRequest({ jobId: args.jobId, jobType: jobType as AlternateRouteJobType, parent, service: svc, input, parsed })
  // A reference clip this process could not read is never priced or sent on a guess.
  if (measured.referenceUnreadable) return noRoute(svc)
  const request: PluginAlternateRouteRequest = { ...adjustedRouteRequest(jobType as AlternateRouteJobType, input, measured.request), service: svc, kind: "generate" }
  const base = baseOfCharged(held, settings, args.priceId)
  if (!(base > 0)) return noRoute(svc)

  if (pastDeadline(args)) return lateDecision(args)
  const answer = askPlatformRoute(service, args.jobId, request, base, held, args.priceId)
  // Only a run on the route can serve this request: no answer, or a watch on a default run, refuses it.
  if ((noDefault || (parsed.model === "kling-4-5-preview" && kling45NeedsRoute(input))) && (!answer || "watchKey" in answer)) {
    return refusePlatformRun(args, { model: parsed.model, service: svc })
  }
  if (!answer) return null
  // The caller stopped waiting while this was decided: nothing is written, the run is its default one.
  if (pastDeadline(args)) return lateDecision(args)
  if ("refuse" in answer) return refusePlatformRun(args, { model: parsed.model, service: svc })
  if ("watchKey" in answer) return keepWatch(args.jobId, platformRunWatch(args.jobId, { kind: "video", model: parsed.model, key: answer.watchKey, service: svc, payerId: row.user_id ?? null, baseCredits: base }))
  const { routeId, waitSec } = answer
  const quote = quoteOf(service, request)
  const stamp = videoRouteStamp(args.jobId, { route: "alternate", routeId, service: svc }, {
    model: parsed.model,
    priceId: args.priceId,
    requestKey: videoRouteRequestKey(input),
    quotedUsd: quote?.usd ?? 0,
    quotedSec: quote?.billedSeconds ?? 0,
    factor: 1,
    factorKey: routedFactorKey(parsed, { resolution: request.resolution, hasRefVideo: request.referenceVideoUrls.length > 0 }),
    ...(request.referenceVideoDurationsSec ? { referenceVideoDurationsSec: request.referenceVideoDurationsSec } : {}),
    ...(request.outputSec !== undefined ? { outputSec: request.outputSec } : {}),
    priceMode: "platform",
    ...(waitSec !== undefined ? { waitSec } : {}),
  })
  const outcome: VideoRouteOutcome & { baseCredits: number } = {
    route: "alternate", priceMode: "platform", model: parsed.model, service: svc, env: stamp.env, at: stamp.decidedAt, baseCredits: base,
  }
  const stored = await storeDecision(args.jobId, { [VIDEO_ROUTE_STAMP_KEY]: stamp, [VIDEO_ROUTE_OUTCOME_KEY]: outcome })
  if (stored !== "stored") {
    const why = stored === "moved" ? "the job started, or was decided, meanwhile" : "it could not be stored"
    console.warn(`[video-route] job ${args.jobId}: the platform-priced decision was not kept (${why}); the run takes the default provider`)
    return null
  }
  console.warn(`[video-route] job ${args.jobId}: ${parsed.model} for ${svc} on route ${routeId} at the platform's price (base ${base} credits${waitSec !== undefined ? `, waits up to ${waitSec} s for room` : ""})`)
  return stamp
}

/**
 * A draft's full render, held as a default finalize at its HD price (the
 * `seedance-2-5-hd` row of its size). A draft the default provider made, or one the route
 * made at the route's own price (admission prices that one), is left as it is:
 * null. A draft the route made at the PLATFORM's price can only be rendered by
 * the supplier that made it: the route is asked at this price (the service binds
 * the render to that supplier and judges it against this base), and a run it
 * takes is stored like any platform decision. Anything else — a refusal, no
 * route, a draft that cannot be finalized here — refuses the job (failed and
 * refunded): the default provider cannot render the route's draft.
 */
async function decidePlatformFinalize(
  service: PluginAlternateRoutesService,
  args: PlatformAsk,
  parsed: RoutedPriceId,
  held: number,
  ctx: { input: Record<string, unknown>; parent: { jobId: string; jobType: string } | null; jobType: string; userId: string | null; settings: Settings },
): Promise<PlatformRouteAdmission> {
  let resolved: Awaited<ReturnType<typeof draftFinalizeRouteRequest>>
  try {
    resolved = await draftFinalizeRouteRequest(draftFinalizeAskOf({ jobId: args.jobId, priceId: args.priceId, parsed, input: ctx.input, parent: ctx.parent, jobType: ctx.jobType }))
  } catch (err) {
    console.warn(`[video-route] job ${args.jobId}: a draft the route made at the platform's price cannot be finalized here: ${err instanceof Error ? err.message : String(err)}`)
    return refusePlatformRun(args, { model: parsed.model, service: "draft-finalize" })
  }
  if (!resolved || resolved.draftPriceMode !== "platform") return null
  const { request, service: svc } = resolved
  const base = baseOfCharged(held, ctx.settings, args.priceId)
  if (pastDeadline(args)) return lateDecision(args)
  const answer = base > 0 ? askPlatformRoute(service, args.jobId, request, base, held, args.priceId) : undefined
  if (pastDeadline(args)) return lateDecision(args)
  // Only a run on the route renders the route's draft: a refusal, a watch or no answer all refuse it.
  if (!answer || !("routeId" in answer)) return refusePlatformRun(args, { model: parsed.model, service: svc })
  const quote = quoteOf(service, request)
  const stamp = videoRouteStamp(args.jobId, { route: "alternate", routeId: answer.routeId, service: svc }, {
    model: parsed.model,
    priceId: args.priceId,
    requestKey: videoRouteRequestKey(ctx.input),
    quotedUsd: quote?.usd ?? 0,
    quotedSec: quote?.billedSeconds ?? 0,
    factor: 1,
    factorKey: priceFactorKey({ model: parsed.model, resolution: request.resolution, hasRefVideo: parsed.hasRefVideo, kind: "draft-finalize" }),
    outputSec: request.outputSec!,
    draftRouteTaskRef: request.draftRouteTaskRef!,
    ...(request.referenceVideoDurationsSec ? { referenceVideoDurationsSec: request.referenceVideoDurationsSec } : {}),
    priceMode: "platform",
    ...(answer.waitSec !== undefined ? { waitSec: answer.waitSec } : {}),
  })
  const outcome: VideoRouteOutcome & { baseCredits: number } = {
    route: "alternate", priceMode: "platform", model: parsed.model, service: svc, env: stamp.env, at: stamp.decidedAt, baseCredits: base,
  }
  const stored = await storeDecision(args.jobId, { [VIDEO_ROUTE_STAMP_KEY]: stamp, [VIDEO_ROUTE_OUTCOME_KEY]: outcome })
  if (stored !== "stored") {
    // Not kept: the job started or was decided meanwhile (its own path settles it), or the write failed.
    console.warn(`[video-route] job ${args.jobId}: the platform-priced decision for a draft's full render was not kept (${stored})`)
    return stored === "moved" ? null : refusePlatformRun(args, { model: parsed.model, service: svc })
  }
  console.warn(`[video-route] job ${args.jobId}: the full render of a platform-priced draft on route ${answer.routeId} at the platform's price (base ${base} credits)`)
  return stamp
}

/**
 * A watched run (`{ default: true, watch }`): the run stays on the default
 * provider (null, as a null answer), and its signed record is kept on the job
 * under the decision's own compare-and-set, so it is never written on a job
 * that started or was decided meanwhile. Best effort: a record not kept only
 * means its end is not reported.
 */
async function keepWatch(jobId: string, watch: ReturnType<typeof platformRunWatch>): Promise<null> {
  const stored = await storeDecision(jobId, { [PLATFORM_RUN_WATCH_KEY]: watch })
  if (stored !== "stored") console.warn(`[video-route] job ${jobId}: the watch on its default run was not kept (${stored}); its end is not reported`)
  return null
}

function lateDecision(args: PlatformAsk): null {
  console.warn(`[video-route] job ${args.jobId}: the platform-priced route was decided after its caller stopped waiting; nothing is kept, the run takes the default provider`)
  return null
}

/**
 * Writes the decision's keys onto the job, merged into its inputs as they are
 * NOW (read again here: an input another writer added meanwhile is kept), and
 * only while no worker has taken the job, it holds no task and no decision was
 * written meanwhile: a compare-and-set on all three. "moved" when the job no
 * longer qualifies (the decision is then dropped, never written late).
 */
async function storeDecision(jobId: string, keys: Record<string, unknown>): Promise<"stored" | "moved" | "error"> {
  // trash-read: the job whose credits were just held, as it is now.
  const { data, error } = await supabase.from("jobs").select("input_data")
    .eq("id", jobId).in("status", [...NOT_STARTED]).is("provider_task_id", null).maybeSingle()
  if (error) return "error"
  const current = ((data as { input_data?: Record<string, unknown> | null } | null)?.input_data ?? null)
  if (!data || current?.[VIDEO_ROUTE_STAMP_KEY] !== undefined) return "moved"
  const { data: written, error: writeError } = await supabase
    .from("jobs")
    .update({ input_data: { ...(current ?? {}), ...keys } })
    .eq("id", jobId)
    .in("status", [...NOT_STARTED])
    .is("provider_task_id", null)
    .is(`input_data->${VIDEO_ROUTE_STAMP_KEY}`, null)
    .select("id")
  if (writeError) return "error"
  return Array.isArray(written) && written.length > 0 ? "stored" : "moved"
}

/**
 * The route refused a request it was asked to take at the platform's price:
 * the job fails with the platform's "try again later" sentence (the failure
 * funnel, from a status no worker has taken yet: a compare-and-set), giving the
 * request's Idempotency-Key back in the same write (nothing was started, so the
 * same request sent again later is a new one), its hold is released (the refund
 * funnel), and the refusal is counted for the admin.
 * A job that started or ended meanwhile is not refused (its own path settles
 * it): null, the run goes on as it is. A failure write that did not answer
 * still releases the hold: the caller never queues a refused job. The refusal
 * returned is what the caller answers or raises.
 */
async function refusePlatformRun(args: PlatformAsk, who: { model: string; service: string }): Promise<RouteCannotTakeRequestError | null> {
  const failed = await markJobFailedDetailed(args.jobId, { error_message: ROUTE_REFUSAL_MESSAGES.unavailable, error_detail: null, from: NOT_STARTED, extra: { idempotency_key: null } })
  if (failed === "missed") {
    console.warn(`[video-route] job ${args.jobId}: the route refused it at the platform's price, but it had started or ended meanwhile; not refused`)
    return null
  }
  if (!(await refundJobHoldsConfirmed(args.jobId))) {
    console.error(`[ALERT] job ${args.jobId}: refused by the route at the platform's price, and its hold could not be confirmed released; the reserved-hold sweep must return it.`)
  }
  if (failed === "error") console.error(`[ALERT] job ${args.jobId}: refused by the route at the platform's price, and could not be marked failed; its hold was released and it is never queued.`)
  await countRefusal(args.jobId, { route: "refused", priceMode: "platform", why: "platform-refused", model: who.model, service: who.service, env: getRuntimeEnv(), at: new Date().toISOString() })
  console.warn(`[video-route] job ${args.jobId}: ${who.model} for ${who.service} refused by the route at the platform's price; failed and refunded`)
  return new RouteCannotTakeRequestError(args.priceId, "unavailable", "platform-refused")
}

/** The refusal's outcome for Admin → Video route's coverage, merged into the job's inputs as they are now. Best effort. */
async function countRefusal(jobId: string, outcome: VideoRouteOutcome): Promise<void> {
  // trash-read: the refused job, as it is now.
  const { data } = await supabase.from("jobs").select("input_data").eq("id", jobId).maybeSingle()
  const current = (data as { input_data?: Record<string, unknown> | null } | null)?.input_data ?? {}
  const { error } = await supabase.from("jobs").update({ input_data: { ...current, [VIDEO_ROUTE_OUTCOME_KEY]: outcome } }).eq("id", jobId)
  if (error) console.warn(`[video-route] job ${jobId}: the refusal was not counted: ${error.message}`)
}

/**
 * After a job's charge is committed (workers/shared.ts `commitJobCredits`):
 * when the job ran on the route at the platform's price, tells the route
 * service what the person was charged and what the route billed for the send
 * they received (`platformSettled`). Reads nothing when no route service
 * listens. Best effort, and may run again for the same job (a reconcile, an
 * approval replay): the report is keyed by the job. Never throws.
 */
export async function reportPlatformSettled(args: { jobId: string; usageLogId: string }): Promise<void> {
  const service = getPluginServices().alternateRoutes
  if (typeof service?.platformSettled !== "function") return
  try {
    // trash-read: a settled job's own decision.
    const { data: job } = await supabase.from("jobs")
      .select(`input_data->${VIDEO_ROUTE_STAMP_KEY}, outcome:input_data->${VIDEO_ROUTE_OUTCOME_KEY}, watch:input_data->${PLATFORM_RUN_WATCH_KEY}`).eq("id", args.jobId).maybeSingle()
    const row = (job ?? {}) as Record<string, unknown>
    const raw = row[VIDEO_ROUTE_STAMP_KEY]
    if (raw === undefined || raw === null) return await reportWatchedSettled(service, args, row.watch)
    const stamp = videoRouteStampOf({ [VIDEO_ROUTE_STAMP_KEY]: raw }, args.jobId)
    if (stamp?.priceMode !== "platform" || stamp.env !== getRuntimeEnv()) return
    const { data: log } = await supabase.from("usage_logs").select("status, credits_charged, credits_used").eq("id", args.usageLogId).maybeSingle()
    const committed = log as UsageAmountRow | null
    if (committed?.status !== "committed") return
    // What the person was charged, through the one charge reader (never the hold).
    const charged = settledCharge(committed)
    if (charged === null) return
    const outcome = row.outcome as { baseCredits?: unknown } | null | undefined
    const baseCredits = typeof outcome?.baseCredits === "number" && outcome.baseCredits >= 0
      ? outcome.baseCredits
      : baseOfCharged(charged, await getVideoRouteSettings(stamp.priceId), stamp.priceId)
    // The send the person received: the last delivered one. None: the route
    // never delivered (a start it refused before any task left the run to the
    // default provider), and the report says the default provider did.
    const delivered = (await readRouteLedger(args.jobId)).tasks.filter(deliveredTask).slice().sort((a, b) => a.send - b.send).at(-1)
    await sendSettled(service, args.jobId, {
      jobId: args.jobId,
      model: stamp.model,
      service: stamp.service,
      routeId: stamp.routeId,
      chargedCredits: charged,
      baseCredits,
      billedUsd: delivered?.billedUsd ?? null,
      deliveredBy: delivered ? "route" : "default",
    })
  } catch (err) {
    console.warn(`[video-route] job ${args.jobId}: the platform-priced settlement was not reported to the route: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * A watched default run (lib/platform-run-watch.ts) whose charge was
 * committed: the default provider delivered it. Reported with its key, only by
 * the environment that admitted it. A job with no record says nothing.
 */
async function reportWatchedSettled(service: PluginAlternateRoutesService, args: { jobId: string; usageLogId: string }, rawWatch: unknown): Promise<void> {
  if (rawWatch === undefined || rawWatch === null) return
  const watch = platformRunWatchOf({ [PLATFORM_RUN_WATCH_KEY]: rawWatch }, args.jobId)
  if (watch?.kind !== "video" || watch.env !== getRuntimeEnv()) return
  const { data: log } = await supabase.from("usage_logs").select("status, credits_charged, credits_used").eq("id", args.usageLogId).maybeSingle()
  const committed = log as UsageAmountRow | null
  if (committed?.status !== "committed") return
  const charged = settledCharge(committed)
  if (charged === null) return
  await sendSettled(service, args.jobId, {
    jobId: args.jobId,
    model: watch.model,
    service: watch.service ?? "",
    routeId: "",
    chargedCredits: charged,
    baseCredits: watch.baseCredits,
    billedUsd: null,
    deliveredBy: "default",
    watchKey: watch.key,
  })
}

/** One settled report, never holding the commit up: its tail waits at most REPORT_TIMEOUT_MS. Throws what the service throws (the caller logs it). */
async function sendSettled(service: PluginAlternateRoutesService, jobId: string, report: PluginPlatformSettledReport): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.resolve(service.platformSettled!(report)),
    new Promise<void>((_, reject) => { timer = setTimeout(() => reject(new Error(`the route service did not answer in time (job ${jobId})`)), REPORT_TIMEOUT_MS) }),
  ]).finally(() => clearTimeout(timer))
}

/** How long the standalone orchestrator waits for the API's platform admission. */
export const PLATFORM_ADMISSION_LOOPBACK_TIMEOUT_MS = 10_000
const LOOPBACK_TIMEOUT_MS = PLATFORM_ADMISSION_LOOPBACK_TIMEOUT_MS
/**
 * The API's own deadline for that admission, well inside the caller's wait:
 * a decision it reaches later is dropped (nothing written), so the caller,
 * which has already queued the job as a default run, is never contradicted.
 */
export const PLATFORM_ADMISSION_SERVER_DEADLINE_MS = 7_000

/**
 * How long the standalone orchestrator stops asking the API about the platform
 * route after it learned none is served there (`served: false`), or after an
 * answer that was neither a decision nor a refusal, or no answer at all.
 */
export const PLATFORM_ROUTE_UNSERVED_TTL_MS = 5 * 60_000
let unservedUntil = 0

/** Test-only: forget a pause. */
export function _resetPlatformRouteServedForTests(): void {
  unservedUntil = 0
}

function pauseAsking(): void {
  unservedUntil = Date.now() + PLATFORM_ROUTE_UNSERVED_TTL_MS
}

/** Whether this process serves a platform route at all (what the internal door answers as `served`). */
export function platformRouteServed(): boolean {
  return typeof getPluginServices().alternateRoutes?.platformRoute === "function"
}

/**
 * {@link admitPlatformRoute} from any process: a process that loaded the
 * plugins decides here; the standalone orchestrator, which loads none, asks
 * this container's API (`/v1/video-route/internal/admit-platform`), and stops
 * asking for {@link PLATFORM_ROUTE_UNSERVED_TTL_MS} once the API says it
 * serves no platform route, or its answer is no decision and no refusal, or it
 * does not answer. The route's refusal (the job already failed and refunded
 * where it was decided), or null: the run is queued as always. Any failure to
 * ask leaves the run on the default provider. Never throws.
 */
export async function admitPlatformRouteAnywhere(args: PlatformAsk): Promise<RouteCannotTakeRequestError | null> {
  if (pluginServicesLoaded()) {
    const admitted = await admitPlatformRoute(args)
    return isRouteCannotTakeRequestError(admitted) ? admitted : null
  }
  // A draft's full render is asked too: the API decides whether its service takes drafts (`platformRouteMayAsk`).
  const parsed = routedPriceIdOf(args.priceId)
  if (!parsed || !(args.heldCredits > 0)) return null
  // A model served only by a route is always asked: a pause would leave its run with no decision,
  // and the send then fails it (lib/route-only-models.ts, `orchestrator-admission-not-asked`).
  if (Date.now() < unservedUntil && !hasNoDefaultProvider(parsed.model)) return null
  try {
    const port = process.env.BACKEND_PORT || process.env.PORT || "8000"
    const res = await loopbackFetch(
      `http://localhost:${port}/v1/video-route/internal/admit-platform`,
      {
        method: "POST",
        headers: { "X-Internal-Orchestrator-Secret": config.INTERNAL_ORCHESTRATOR_SECRET, "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: args.jobId, priceId: args.priceId, heldCredits: args.heldCredits, ...(args.addonCredits ? { addonCredits: args.addonCredits } : {}) }),
        signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
      },
      { label: "platform route admission", delaysMs: [500] },
    )
    const body = await res.json().catch(() => null)
    if (res.ok) {
      if ((body as { served?: unknown } | null)?.served === false) pauseAsking()
      return null
    }
    const refusal = routeRefusalFromBody(args.priceId, body)
    if (refusal) return refusal
    pauseAsking()
    console.warn(`[video-route] job ${args.jobId}: the platform route admission answered ${res.status}; the run takes the default provider, and the API is not asked for ${PLATFORM_ROUTE_UNSERVED_TTL_MS / 60_000} minutes`)
  } catch (err) {
    pauseAsking()
    console.warn(`[video-route] job ${args.jobId}: the platform route admission could not be asked; the run takes the default provider, and the API is not asked for ${PLATFORM_ROUTE_UNSERVED_TTL_MS / 60_000} minutes: ${err instanceof Error ? err.message : String(err)}`)
  }
  return null
}

/** The route service's answer, made safe: a run on a non-empty route id (with any wait it asked for), a refusal, else undefined. */
function askPlatformRoute(
  service: PluginAlternateRoutesService,
  jobId: string,
  request: PluginAlternateRouteRequest,
  base: number,
  charged: number,
  priceId: string,
): { routeId: string; waitSec?: number } | { refuse: true } | { watchKey: string } | undefined {
  try {
    const answer = service.platformRoute?.({ request, platformBase: { credits: base, usd: base * CREDIT_BASE_USD }, chargedCredits: charged, priceId }) as
      { routeId?: unknown; waitMinutes?: unknown; refuse?: unknown } | null | undefined
    if (answer?.refuse === true) return { refuse: true }
    const watchKey = watchKeyOfAnswer(answer)
    if (watchKey !== undefined) return { watchKey }
    const routeId = answer?.routeId
    if (typeof routeId !== "string" || routeId.length === 0) return undefined
    const waitSec = platformRouteWaitSec(answer?.waitMinutes)
    return waitSec !== undefined ? { routeId, waitSec } : { routeId }
  } catch (err) {
    console.warn(`[video-route] job ${jobId}: platformRoute threw; the run takes the default provider: ${err instanceof Error ? err.message : String(err)}`)
    return undefined
  }
}

/** The route's own quote of the request, kept on the decision for its records; null when it gives none. */
function quoteOf(service: PluginAlternateRoutesService, request: PluginAlternateRouteRequest): { usd: number; billedSeconds: number } | null {
  try {
    const q = typeof service.quote === "function" ? service.quote(request) : null
    return q && Number.isFinite(q.usd) && q.usd >= 0 && Number.isFinite(q.billedSeconds) && q.billedSeconds >= 0 ? q : null
  } catch {
    return null
  }
}
