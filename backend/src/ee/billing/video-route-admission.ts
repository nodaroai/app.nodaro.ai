import { kling45NeedsRoute } from "../../lib/kling45-inputs.js"
import { routeOnlyEntryOf, routeOnlyVideoRefusals } from "../../lib/route-only-levers.js"
import { routedWorkflowVideoAddonBase } from "../../lib/loop-trim-addon.js"
import { applyServiceMarkup } from "./service-margin.js"
/**
 * ADMISSION of a routable video job (docs/design/alternate-routes.md,
 * "Routing per model"): the one place a job's route is decided, priced and
 * stored, right before its credits are held.
 *
 * Every job-creating lane holds its credits through `reserveCreditsForJob`
 * (routes and the plugin toolkit) or the orchestrator's node reservation, and
 * both ask {@link admitRoutedVideo} first. It answers null — "hold as
 * always" — unless the admin routed the job's model for its service and this
 * process's route takes the request; then it stores the decision on the job
 * (`input_data.__videoRoute`) and returns the hold: the route's quote × the
 * key's correction factor, marked up at the platform price id.
 *
 * With nothing routed it returns before any read.
 */
import { EXTEND_VIDEO_ROUTE_SERVICE, modelOfPriceId, routedFactorKey } from "./video-route-listing.js"
import { supabase } from "../../lib/supabase.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { probeRefVideoDurations } from "../../lib/ref-video-probe.js"
import { probeMagi2FrameAspect } from "../../providers/kie/magi-2-frame-aspect.js"
import { probeMuseVideo2FrameAspect } from "../../providers/kie/muse-video-2-frame-aspect.js"
import { admissionRouteRequest, isRoutableExtendProvider, jobRequestVoiced, routedRequestTaskType, routedRunCannotCarry, routeTakesRequestTaskType, seatedLikeTheProvider, str, strList, num } from "./video-route-request.js"
export { admissionRouteRequest, VOICE_TRACK_STAND_IN } from "./video-route-request.js"
import { seedanceExtendSentSec } from "@nodaro/shared/credits"
import { isAutoVideoDuration, seedanceDraftFinalizeResolutionOf } from "@nodaro/shared/model-catalog"
import { explicitFourKOf, isMagi2Provider, isMuseVideo2Provider } from "@nodaro/shared/models"
import { finalizeHiddenRouteChoice, routeIgnoresSeed, routeTakesResolution, routedRunBillsReferenceVideoSeconds } from "@nodaro/render-rules"
import { tailCutSec } from "../../lib/extend-recipe.js"
import { seedance2RefVideoQuoteBasis } from "./seedance2-ref-video-quote.js"
import { referenceClipCandidates } from "./reference-clip-candidates.js"
import { pricePlannedVideo, routedProRunCredits } from "./video-route-planned.js"
import { getVideoRouteSettings } from "./video-route-settings.js"
import type { getAppSettings } from "../../lib/app-settings.js"
import { getPluginServices, pluginServicesLoaded } from "../../lib/private-plugins/services-registry.js"
import { currentRouteView } from "../../lib/alternate-route-prices.js"
import { ALTERNATE_ROUTE_JOB_TYPES, alternateRouteRecordOf, alternateRouteTaskRefOf, type AlternateRouteJobType } from "../../lib/alternate-route-request.js"
import type { PluginAlternateRouteRequest } from "../../lib/private-plugins/types.js"
import { anyModelRouted, isRoutableVideoModel, priceFactorKey, videoRouteChoiceFor } from "../../lib/video-route-policy.js"
import {
  foreignVideoRouteStamp, VIDEO_ROUTE_STAMP_KEY,
  decideVideoRoute,
  guardedAccepts,
  videoRouteServiceOf,
  videoRouteRequestKey,
  videoRouteStamp,
  videoRouteStampOf,
  type RouteView,
  type VideoRouteDecision,
  type VideoRouteStamp,
} from "../../lib/video-route-decision.js"
import { firstRouteFault, routedPriceIdOf, routedQuote, type RouteLookupLog, type RoutedPriceId, type RoutedQuote } from "./video-route-pricing.js"
import { config } from "../../lib/config.js"
import { loopbackFetch } from "../../services/workflow-engine/loopback-fetch.js"
import { PriceNotConfiguredError } from "./price-not-configured.js"
import { RouteCannotTakeRequestError, hiddenChoiceRefusal, isRouteCannotTakeRequestError, routeRefusalFromBody, routeRefusalOf } from "../../lib/video-route-refusal.js"
import { draftFinishRequest, routeFinishSizeRefusal } from "../../lib/route-draft-finish.js"
import { routeChoicesNow, type RouteChoicesNow } from "../../lib/route-choices.js"
import { hiddenChoiceOfRequest } from "./video-route-choices.js"
import { registerRoutedNodeEstimators, type RoutedNodeEstimateArgs, type RoutedNodeEstimators } from "./routed-node-estimators.js"
import { stampSeedanceReferenceTaskType } from "../../lib/seedance-task-type-stamp.js"
import { videoNodeRunOf } from "../../lib/video-run-levers.js"
import { routeTaskTypeSwitchesHere } from "../../lib/video-route-task-type-switches.js"
import type { RouteTaskTypeSwitches } from "@nodaro/render-rules"

/** Why the route a setting names cannot run a model at all, in an operator's words (by refusal reason). */
const ROUTE_UNAVAILABLE_WORDS: Readonly<Record<string, string>> = {
  "no-route": "no alternate route is loaded in this environment",
  "route-v1": "the alternate route loaded here predates per-model routing",
  "not-capable": "the alternate route loaded here does not take this model",
}

export interface RoutedAdmission {
  readonly stamp: VideoRouteStamp
  /** The post-markup credits to hold (the reservation's override). */
  readonly holdCredits: number
}

interface AdmissionJobRow {
  job_type: string | null
  parent_job_id: string | null
  input_data: Record<string, unknown> | null
}

/**
 * What admission decided for a job whose model the admin routed, kept on the
 * job (server-only) so Admin → Video route can count, per model and service,
 * how many requests the route took and why selected requests were refused. Display only: nothing runs or prices from it.
 */
export const VIDEO_ROUTE_OUTCOME_KEY = "__videoRouteOutcome"

export interface VideoRouteOutcome {
  readonly route: "alternate" | "default" | "refused"
  /** "platform": run on the route at the platform's own price (video-route-platform.ts). */
  readonly priceMode?: "platform"
  /** Why admission refused a selected request (`decideVideoRoute`'s reason). */
  readonly why?: string
  readonly model: string
  readonly service: string
  /** The environment that admitted the job: each counts only its own. */
  readonly env: string
  readonly at: string
}

async function recordOutcome(jobId: string, input: Record<string, unknown>, outcome: VideoRouteOutcome): Promise<void> {
  // Best effort: a count is never worth failing an admission for.
  const { error } = await supabase.from("jobs").update({ input_data: { ...input, [VIDEO_ROUTE_OUTCOME_KEY]: outcome } }).eq("id", jobId)
  if (error) console.warn(`[video-route] job ${jobId}: the routing outcome was not recorded: ${error.message}`)
}

function extendSentSeconds(provider: unknown, seconds: number): number {
  return isRoutableExtendProvider(provider) ? tailCutSec(provider, seconds) : seedanceExtendSentSec(seconds)
}

/**
 * A request setting the host never sends to a route (a seed where the route
 * ignores none, web search): its code, else undefined. A model served only by
 * a route is judged by its own table (lib/route-only-levers.ts): a setting it
 * does not offer is dropped at its send, never a refusal, and one it offers
 * that its route request cannot carry is refused.
 */
export function unsupportedSetting(jobType: AlternateRouteJobType, input: Record<string, unknown>, model: string): string | undefined {
  const routeOnly = routeOnlyEntryOf(model)
  if (routeOnly) return routeOnlyVideoRefusals(routeOnly, input).length > 0 ? "unsupported-setting" : undefined
  const plainVideo = jobType === "image-to-video" || jobType === "text-to-video"
  if (plainVideo && (input.webSearch === true || input.nsfwChecker === true)) return "unsupported-setting"
  // A model whose route ignores a seed (MAGI-2: offered without one, `routeIgnoresSeed` in the
  // shared routable list) is never refused for one a request still carries. Read on the PRICED
  // model (the price id's), never the input's `provider` field, which may be absent or spelled otherwise.
  if ((plainVideo || jobType === "voiced-video") && typeof input.seed === "number" && !routeIgnoresSeed(model)) return "seed-set"
  // A bespoke runner's setting the route's request has no field for (a wired character, HDR, …).
  if (routedRunCannotCarry({ jobType, model, input })) return "unsupported-setting"
  return undefined
}

const JOB_TYPES: ReadonlySet<string> = new Set(ALTERNATE_ROUTE_JOB_TYPES)

/** What a routed consult decided for a request, and its quote when it routes. No write. */
export interface RoutedConsult {
  readonly decision: VideoRouteDecision
  readonly request: PluginAlternateRouteRequest
  readonly factorKey?: string
  /** Absent when the request is not routed, or the route took it and gave no quote. */
  readonly quote?: RoutedQuote
  /** This process measured the request's reference clips and could not read every one. */
  readonly referenceUnreadable?: boolean
}

/**
 * The decision and quote for one request, as admission and `/v1/quote` both
 * ask it: the request shaped as the default provider would send it, its
 * reference clips measured, then `decideVideoRoute`, then the route's quote
 * (absent when the route took the request and gave none). Reads and probes;
 * writes nothing.
 */
export async function consultRoute(args: {
  jobId: string
  jobType: AlternateRouteJobType
  parent: { jobId: string; jobType: string } | null
  service: string
  input: Record<string, unknown>
  priceId: string
  parsed: RoutedPriceId
  settings: Awaited<ReturnType<typeof getAppSettings>>
  view: RouteView | null
  /** This environment's switches of the route's switchable task types, as the caller's own gate read them; absent: every switch off. */
  switches?: RouteTaskTypeSwitches
}): Promise<RoutedConsult> {
  return consultMeasuredRoute({ ...args, ...(await measuredRouteRequest(args)) })
}

/**
 * The request a route is asked with at admission: shaped as the default
 * provider would send it, its reference clips measured HERE (never read from
 * the job's input), before the measured step's own adjustments
 * ({@link adjustedRouteRequest}). Probes; writes nothing.
 */
export async function measuredRouteRequest(args: {
  jobId: string
  jobType: AlternateRouteJobType
  parent: { jobId: string; jobType: string } | null
  service: string
  input: Record<string, unknown>
  parsed: RoutedPriceId
}): Promise<{ request: PluginAlternateRouteRequest; referenceUnreadable: boolean }> {
  const { parsed } = args
  const asked = admissionRouteRequest({ jobId: args.jobId, jobType: args.jobType, model: parsed.model, parent: args.parent, service: args.service, input: args.input, ...(parsed.seconds !== undefined ? { pricedSec: parsed.seconds } : {}) })
  // MAGI-2 or Muse Video 2.0 naming no shape follows its frame's (a frame or one delivered as a
  // reference): measured with the send's own call, so the aspect ratio asked is the one sent.
  const frameAspectRatio = isMagi2Provider(parsed.model) ? await probeMagi2FrameAspect(asked.firstFrameUrl ?? asked.lastFrameUrl, asked.aspectRatio)
    : isMuseVideo2Provider(parsed.model) ? await probeMuseVideo2FrameAspect(asked.firstFrameUrl, asked.aspectRatio)
    : undefined
  let request = seatedLikeTheProvider(asked, { frameAspectRatio })
  // A request with reference clips is asked with the clips' lengths: probed here
  // when the route did not keep its own probe on the job (an unreadable clip
  // is left unmeasured, and the route then gives no quote: 503, never a guess).
  // Always measured HERE, never read from the job's input (a value there could
  // have come from a request body or a node's data).
  let referenceUnreadable = false
  if (request.referenceVideoUrls.length > 0) {
    const { referenceVideoDurationsSec: _fromInput, ...withoutInputLengths } = request
    request = withoutInputLengths
    const probed = await probeRefVideoDurations({ provider: parsed.model, referenceVideoUrls: request.referenceVideoUrls })
    if (probed.length === request.referenceVideoUrls.length && probed.every((d) => Number.isFinite(d) && d > 0)) {
      request = { ...request, referenceVideoDurationsSec: probed }
    }
    // A clip measured and not read: gone (a deleted file the CDN answers with a page) or not a video.
    // (Fewer lengths than clips is a request over the model's cap, not an unreadable clip.)
    referenceUnreadable = probed.some((d) => !(Number.isFinite(d) && d > 0))
  }
  return { request, referenceUnreadable }
}

/**
 * A measured request as the run counts it: an extend sends the source's last
 * seconds only (at most its window); an edit's output is its source's
 * measured length. Pure.
 */
export function adjustedRouteRequest(jobType: AlternateRouteJobType, input: Record<string, unknown>, measured: PluginAlternateRouteRequest): PluginAlternateRouteRequest {
  let request = measured
  if (jobType === "extend-video" && request.referenceVideoDurationsSec) {
    request = { ...request, referenceVideoDurationsSec: request.referenceVideoDurationsSec.map((d) => extendSentSeconds(input.provider, d)) }
  }
  if (request.referenceTaskType === "edit" && request.outputSec === undefined && request.referenceVideoDurationsSec?.[0] !== undefined) {
    request = { ...request, outputSec: request.referenceVideoDurationsSec[0] }
  }
  return request
}

/**
 * {@link consultRoute} once the request's reference clips are measured — the
 * part with no I/O, which a run estimate runs on the request its node's run
 * sends (`estimateRoutedNode`), so the estimate and admission decide and
 * price one request by one function: the extend's window, the edit's output,
 * the unsupported settings, the route's decision and its quote.
 */
function consultMeasuredRoute(args: {
  jobType: AlternateRouteJobType
  service: string
  input: Record<string, unknown>
  priceId: string
  parsed: RoutedPriceId
  settings: Awaited<ReturnType<typeof getAppSettings>>
  view: RouteView | null
  request: PluginAlternateRouteRequest
  referenceUnreadable: boolean
  switches?: RouteTaskTypeSwitches
  /** A price lookup's request (`routedQuote`'s `lookup`): a request the route does not quote is not logged. */
  lookup?: RouteLookupLog
}): RoutedConsult {
  const { parsed, referenceUnreadable } = args
  const request = adjustedRouteRequest(args.jobType, args.input, args.request)
  const unread = referenceUnreadable ? { referenceUnreadable } : {}
  const unsupported = unsupportedSetting(args.jobType, args.input, parsed.model)
  if (unsupported) return { decision: { route: "refused", why: "not-accepted", detail: unsupported }, request, ...unread }
  const decision = decideVideoRoute(args.settings.video_route_policy, args.view, { model: parsed.model, service: args.service, request, ...(args.switches ? { switches: args.switches } : {}) })
  if (decision.route !== "alternate") return { decision, request, ...unread }
  // Taken, but not quoted (no `quote`): the caller refuses it (`routedConsultRefusal`), never at the default price.
  return { decision, request, ...quoteMeasuredRequest({ ...args, request }), ...unread }
}

/** The route's quote of a measured request, with its price-factor key; no `quote` when the route gives none. */
function quoteMeasuredRequest(args: {
  service: string
  priceId: string
  parsed: RoutedPriceId
  settings: Awaited<ReturnType<typeof getAppSettings>>
  request: PluginAlternateRouteRequest
  lookup?: RouteLookupLog
}): { factorKey: string; quote?: RoutedQuote } {
  const { parsed, request } = args
  // The key every price of this id reads its factor under (video-route-listing.ts `routedFactorKey`).
  const factorKey = routedFactorKey(parsed, { resolution: request.resolution, hasRefVideo: request.referenceVideoUrls.length > 0 })
  try {
    const quote = routedQuote({
      service: getPluginServices().alternateRoutes,
      request: { ...request, service: args.service, kind: "generate" },
      priceId: args.priceId,
      factorKey,
      factors: args.settings.video_route_price_factors,
      settings: args.settings,
      ...(args.lookup ? { lookup: args.lookup } : {}),
    })
    return { factorKey, quote }
  } catch (err) {
    if (!(err instanceof PriceNotConfiguredError)) throw err
    return { factorKey }
  }
}

/**
 * The refusal of a consult that did not route with a quote: the decision's
 * reason in the platform's words (lib/video-route-refusal.ts), or
 * `unavailable` for a request the route took and could not quote.
 */
function routedConsultRefusal(priceId: string, consult: RoutedConsult): RouteCannotTakeRequestError {
  const { decision, referenceUnreadable } = consult
  return routeRefusalOf(priceId, decision.route === "refused" ? decision : { why: "no-quote" }, { referenceUnreadable })
}

/**
 * Whether the route DECLINED a request for its own settings (its `accepts`, or a
 * setting the host never sends it): not a route that is gone, predates
 * per-model routing, does not know the model or took the request without a
 * quote, and not a reference clip this process could not read. Such a decline
 * runs on the default provider where the route says it does not take the
 * model exclusively (`fallsBackToDefault`, lib/route-choices.ts).
 */
export function routeDeclinedRequest(consult: Pick<RoutedConsult, "decision" | "referenceUnreadable">): boolean {
  return consult.decision.route === "refused" && consult.decision.why === "not-accepted" && consult.referenceUnreadable !== true
}

/**
 * The choice a request makes that its model is not offered right now, read as
 * {@link refuseHiddenChoice} reads it (the one rule its refusal and a price
 * lookup's share), or null. Writes nothing.
 */
function hiddenChoiceOfAdmission(args: {
  jobId: string
  parsed: RoutedPriceId
  jobType: AlternateRouteJobType
  parent: { jobId: string; jobType: string } | null
  service: string
  input: Record<string, unknown>
  choices: RouteChoicesNow
}): ReturnType<typeof hiddenChoiceOfRequest> {
  const hidden = args.choices.hiddenFor(args.parsed.model, args.service)
  if (!hidden) return null
  const request = admissionRouteRequest({
    jobId: args.jobId, jobType: args.jobType, model: args.parsed.model, parent: args.parent, service: args.service, input: args.input,
    ...(args.parsed.seconds !== undefined ? { pricedSec: args.parsed.seconds } : {}),
  })
  return hiddenChoiceOfRequest(hidden, request, jobRequestVoiced(args.jobType, args.parsed.model, args.input))
}

/**
 * Throws the refusal of a request that makes a choice its model is not offered
 * right now (lib/route-choices.ts, `choice_not_offered`), read on the request
 * as admission knows it (`admissionRouteRequest`: the person's own inputs) by
 * the shared rule (video-route-choices.ts). Nothing hidden for the model and
 * service: nothing happens. Pure past the choices it is handed.
 */
export function refuseHiddenChoice(args: {
  jobId: string
  priceId: string
  parsed: RoutedPriceId
  jobType: AlternateRouteJobType
  parent: { jobId: string; jobType: string } | null
  service: string
  input: Record<string, unknown>
  choices: RouteChoicesNow
}): void {
  const choice = hiddenChoiceOfAdmission(args)
  if (!choice) return
  console.warn(`[route-choices] job ${args.jobId}: ${args.parsed.model} for ${args.service} asks ${choice.setting}=${choice.value}, which it is not offered right now: refused before any hold`)
  throw hiddenChoiceRefusal(args.priceId, choice)
}

/** A fixed-price request goes through the platform decision after its regular hold.
 * Unsupported requests must never become ordinary generations on the default path. */
function offersPreviewAtPlatformPrice(): boolean {
  const service = getPluginServices().alternateRoutes
  return service?.platformRouteDrafts === true && service.platformRouteWanted?.("kling-4-5-preview") === true
}

/**
 * The routed hold for job `jobId`, priced on `priceId`, or null for "hold as
 * always". Throws `RouteCannotTakeRequestError` when the selected route cannot
 * take the request, or took it and gives no quote: the caller refuses the job
 * with the reason (lib/video-route-refusal.ts), never holding the default
 * price for a routed run. `view` is this process's route (tests pass their own).
 */
export async function admitRoutedVideo(args: {
  jobId: string
  priceId: string
  view?: RouteView | null
}): Promise<RoutedAdmission | null> {
  const parsed = routedPriceIdOf(args.priceId)
  if (!parsed) return null
  const settings = await getVideoRouteSettings(args.priceId)
  const policy = settings.video_route_policy
  // Draft finalizes follow the draft's own route, never the policy. A process
  // with no route that routes per model makes and finalizes no route draft
  // (its gate refuses one, lib/seedance-draft-finalize.ts): nothing read.
  if (parsed.kind === "draft-finalize") {
    return admitRoutedFinalize(args.jobId, args.priceId, parsed, settings)
  }
  // A choice the model is not offered right now (lib/route-choices.ts) is refused here, before
  // anything is held, on whichever route the run would take. Nothing hidden for the model: nothing read.
  const choices = await routeChoicesNow()
  const mayHide = choices.mayHide(parsed.model)
  // The shipped state: nothing routed, nothing hidden, nothing read.
  if (!anyModelRouted(policy) && !mayHide && parsed.model !== "kling-4-5-preview") return null

  // trash-read: a job being admitted right now.
  const { data, error } = await supabase.from("jobs").select("job_type, parent_job_id, input_data").eq("id", args.jobId).maybeSingle()
  if (error || !data) throw new Error(`video route admission: job ${args.jobId} could not be read`)
  const row = data as AdmissionJobRow
  if (foreignVideoRouteStamp(row.input_data)) throw new Error("Video run belongs to another environment")
  const jobType = row.job_type ?? str(row.input_data?.type) ?? ""
  if (!JOB_TYPES.has(jobType)) return null
  const parent = row.parent_job_id ? await readParent(row.parent_job_id) : null
  const service = videoRouteServiceOf({ jobType, parentJobType: parent?.jobType })
  // A request whose reference task type the route does not take (HappyWan's edit, where this
  // environment's switch is off) runs on the default provider at its own price whatever the
  // routing says, and nothing it asks is refused for the route (decided 2026-12-10).
  const switches = await routeTaskTypeSwitchesHere([parsed.model])
  if (!routeTakesRequestTaskType({ jobType, model: parsed.model, input: row.input_data ?? {} }, switches)) return null
  const taskType = routedRequestTaskType({ jobType, model: parsed.model, input: row.input_data ?? {} })
  if (mayHide) refuseHiddenChoice({ jobId: args.jobId, priceId: args.priceId, parsed, jobType: jobType as AlternateRouteJobType, parent, service, input: row.input_data ?? {}, choices })
  const requiresRoute = parsed.model === "kling-4-5-preview" && kling45NeedsRoute(row.input_data ?? {})
  if (videoRouteChoiceFor(policy, parsed.model, service, taskType, switches) !== "alternate") {
    if (requiresRoute && !offersPreviewAtPlatformPrice()) throw new RouteCannotTakeRequestError(args.priceId, "unavailable", "draft-or-silent")
    return null
  }

  // Never a decision already on the row: whatever is there (a replay's, or a
  // value that reached the input some other way) is replaced by this one,
  // decided and priced here, now. A replayed reservation keeps its first hold
  // in the reservation itself (`oncePerJob`).
  const input = row.input_data ?? {}
  const view = args.view === undefined ? currentRouteView(modelOfPriceId) : args.view
  const consult = await consultRoute({
    jobId: args.jobId, jobType: jobType as AlternateRouteJobType, parent, service, input, priceId: args.priceId, parsed, settings, view, switches,
  })
  const { decision, request, quote, factorKey } = consult
  if (decision.route !== "alternate" || !quote || !factorKey) {
    const why = decision.route === "refused" ? (decision.detail ? `${decision.why}:${decision.detail}` : decision.why) : "no-quote"
    // The route declined the request for its own settings, and says it does not take the model
    // exclusively (lib/route-choices.ts): the default provider runs it, held and charged as an
    // unrouted request (no decision stored). A route that is gone or cannot take the model keeps
    // the refusal and its alert below. A model served only by a route never falls back
    // (`fallsBackToDefault`): its declined request is refused here, before anything is held.
    if (!requiresRoute && routeDeclinedRequest(consult) && choices.fallsBackToDefault(parsed.model)) {
      console.warn(`[video-route] job ${args.jobId}: ${parsed.model} is routed for ${service}; the route declined the request (${why}) and falls back: the default provider runs it`)
      await recordOutcome(args.jobId, input, { route: "default", why: `declined-fallback:${why}`, model: parsed.model, service, env: getRuntimeEnv(), at: new Date().toISOString() })
      return null
    }
    console.warn(`[video-route] job ${args.jobId}: ${parsed.model} is routed for ${service}, but the request cannot be admitted (${why})`)
    await recordOutcome(args.jobId, input, { route: "refused", why, model: parsed.model, service, env: getRuntimeEnv(), at: new Date().toISOString() })
    // The route the setting names is gone or cannot take the model at all (not one request it
    // declined): every such job is refused until an admin acts, so say so, and why, once per cause.
    const refusedWhy = decision.route === "refused" ? decision.why : undefined
    const missing = refusedWhy ? ROUTE_UNAVAILABLE_WORDS[refusedWhy] : undefined
    if (missing && refusedWhy) {
      const message = `${parsed.model} is set to the alternate route for ${service}, but ${missing}. Its requests are refused (never sent to the default provider) until the route is back or the setting is changed.`
      console.error(`[ALERT] video route: ${message}`)
      try {
        const { recordVideoRouteAlert } = await import("./video-route-alerts.js")
        await recordVideoRouteAlert({ key: `route-unavailable:${parsed.model}:${refusedWhy}`, kind: "route-unavailable", model: parsed.model, message })
      } catch (err) {
        console.error(`[video-route] recording the unavailable-route alert failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    throw routedConsultRefusal(args.priceId, consult)
  }
  const stamp = videoRouteStamp(args.jobId, decision, {
    priceId: args.priceId,
    requestKey: videoRouteRequestKey(input),
    model: parsed.model,
    quotedUsd: quote.usd,
    quotedSec: quote.billedSeconds,
    factor: quote.factor,
    factorKey,
    ...(request.referenceVideoDurationsSec ? { referenceVideoDurationsSec: request.referenceVideoDurationsSec } : {}),
    ...(request.outputSec !== undefined ? { outputSec: request.outputSec } : {}),
  })
  const { error: writeError } = await supabase
    .from("jobs")
    .update({ input_data: { ...input, [VIDEO_ROUTE_STAMP_KEY]: stamp, [VIDEO_ROUTE_OUTCOME_KEY]: { route: "alternate", model: parsed.model, service, env: stamp.env, at: stamp.decidedAt } } })
    .eq("id", args.jobId)
  if (writeError) throw new Error(`video route admission: job ${args.jobId}: the decision could not be stored: ${writeError.message}`)
  console.warn(`[video-route] job ${args.jobId}: ${parsed.model} for ${service} on route ${decision.routeId}, held at ${quote.chargedCredits} credits (factor ${quote.factor})`)
  return { stamp, holdCredits: quote.chargedCredits }
}

/**
 * A draft finalize is bound to the route that made its draft: a draft the alternate route made (`alt:<ref>`) is finalized on
 * that route — whatever the policy says now — held at the route's quote for
 * the draft's measured length; a default draft finalizes as always (null).
 * A route draft this process cannot finalize is refused (503), never sent to
 * the default upstream.
 */
/** What a routed draft finalize is priced on: the draft's route, reference and measured lengths. */
interface RoutedFinalizeAsk {
  readonly jobId: string
  readonly priceId: string
  readonly parsed: RoutedPriceId
  readonly draftTaskId: string | undefined
  readonly sourceJobId: string | undefined
  readonly outputSec: number | undefined
  readonly refSec: readonly unknown[]
  readonly parent: { jobId: string; jobType: string } | null
  readonly jobType: string
}

/**
 * The route's quote for finalizing a draft it made — the ONE pricing of a
 * routed finalize, shared by its admission and its estimates (`/v1/quote`,
 * `/v1/seedance-hd-estimate`): null for a draft the default provider made;
 * throws `RouteCannotTakeRequestError` (`unavailable`) for a route draft this
 * process cannot finalize or price.
 */
export async function routedFinalizeQuote(ask: RoutedFinalizeAsk, settings: Awaited<ReturnType<typeof getAppSettings>>): Promise<{
  request: PluginAlternateRouteRequest
  routeId: string
  service: string
  draftRef: string
  factorKey: string
  quote: RoutedQuote
} | null> {
  const resolved = await draftFinalizeRouteRequest(ask)
  if (!resolved) return null
  // A draft made on the route at the PLATFORM's price is finalized at the platform's price too: held
  // as a default finalize, and taken by the route at that price (video-route-platform.ts), never here.
  if (resolved.draftPriceMode === "platform") return null
  const { request, draftRef, service: svc } = resolved
  const service = getPluginServices().alternateRoutes!
  const factorKey = priceFactorKey({ model: ask.parsed.model, resolution: request.resolution, hasRefVideo: ask.parsed.hasRefVideo, kind: "draft-finalize" })
  let quote: RoutedQuote
  try {
    quote = routedQuote({ service, request, priceId: ask.priceId, factorKey, factors: settings.video_route_price_factors, settings })
  } catch (err) {
    if (err instanceof PriceNotConfiguredError) throw new RouteCannotTakeRequestError(ask.priceId, "unavailable", "no-quote")
    throw err
  }
  // The supplier that made the draft quotes and starts its own finalize operation.
  const routeId = service.accepts(request)?.routeId
  if (!routeId) throw new RouteCannotTakeRequestError(ask.priceId, "unavailable", "draft-finalize-not-accepted")
  return { request, routeId, service: svc, draftRef, factorKey, quote }
}

/**
 * A draft's full render, as the route is asked it, for a draft the alternate
 * route made (`alt:<ref>`): its draft's route reference and route id, its
 * measured length and its reference clips, and the price mode its draft was
 * made at (`"platform"` when the route took the draft at the platform's price).
 * Null for a draft the default provider made. Throws `RouteCannotTakeRequestError`
 * (`unavailable`) for a route draft this process cannot finalize: one of
 * another environment, or with no route, route id or length to finalize it on.
 * The ONE builder of a finalize request: the routed admission and quote, and the
 * platform-priced finalize (video-route-platform.ts), read it.
 */
export async function draftFinalizeRouteRequest(ask: RoutedFinalizeAsk): Promise<{
  request: PluginAlternateRouteRequest
  draftRef: string
  service: string
  draftPriceMode: "route" | "platform"
} | null> {
  const draftRef = alternateRouteTaskRefOf(ask.draftTaskId)
  if (!draftRef) return null
  // The size the finish renders at, as its price id names it: 1080p, or 4K
  // (`seedance-2-5-hd:<N>s:4k`, decided 2026-12-19).
  const size = seedanceDraftFinalizeResolutionOf(ask.parsed.resolution)
  // Where its model is not offered that size right now (lib/route-choices.ts),
  // it is refused by name before anything is read or held.
  const finalizeChoice = finalizeHiddenRouteChoice((await routeChoicesNow()).hiddenFor(ask.parsed.model), size)
  if (finalizeChoice) throw hiddenChoiceRefusal(ask.priceId, finalizeChoice)
  const service = getPluginServices().alternateRoutes
  // trash-read: the draft names its route whatever became of it since.
  const source = ask.sourceJobId ? (await supabase.from("jobs").select("input_data").eq("id", ask.sourceJobId).maybeSingle()).data as { input_data?: unknown } | null : null
  if (foreignVideoRouteStamp(source?.input_data)) throw new RouteCannotTakeRequestError(ask.priceId, "unavailable", "draft-of-another-environment")
  const sourceRouteId = alternateRouteRecordOf(source?.input_data)?.routeId
  const outputSec = ask.outputSec
  if (typeof service?.prices !== "function" || !sourceRouteId || outputSec === undefined || outputSec <= 0) {
    console.error(`[video-route] job ${ask.jobId}: a draft the alternate route made cannot be finalized here (route ${service ? "v1" : "absent"}, route id ${sourceRouteId ?? "unknown"}, length ${outputSec ?? "unknown"})`)
    throw new RouteCannotTakeRequestError(ask.priceId, "unavailable", "draft-finalize-not-here")
  }
  const sourceInput = (source?.input_data ?? {}) as Record<string, unknown>
  const draftStamp = ask.sourceJobId ? videoRouteStampOf(sourceInput, ask.sourceJobId) : null
  const refSec = ask.refSec.filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d > 0)
  // The draft's own reference clips, beside their lengths (index-aligned, or none).
  const refUrls = strList(sourceInput.referenceVideoUrls)
  const draftRefs = refUrls.length > 0 && refUrls.length === refSec.length ? { referenceVideoUrls: refUrls, referenceVideoDurationsSec: refSec } : undefined
  const svc = videoRouteServiceOf({ jobType: ask.jobType, parentJobType: ask.parent?.jobType })
  const request = draftFinishRequest({
    jobId: ask.jobId,
    model: ask.parsed.model,
    parent: ask.parent,
    service: svc,
    draftRouteTaskRef: draftRef,
    draftRouteId: sourceRouteId,
    size,
    outputSec,
    ...(draftRefs ? { references: draftRefs } : {}),
  })
  // A size the route does not finish its drafts at (a route that does not
  // offer the 4K finish): refused as a choice not offered, before anything is
  // held, whatever price the draft was made at — never sent at another size,
  // never to the default provider, which cannot render the route's draft. Told
  // apart from a route that takes no finish at all (the same request at 1080p
  // refused too), which keeps its own refusal below and in the platform-priced
  // path. The editor withholds the size by the same reading (lib/route-draft-finish.ts).
  // A 4K finish the route takes only for shorter drafts names the longest it does (decided 2026-12-23).
  const sizeRefused = routeFinishSizeRefusal(service, request, ask.priceId)
  if (sizeRefused) {
    console.warn(`[video-route] job ${ask.jobId}: the route does not finish this draft (${outputSec} s) at ${size}: refused before any hold`)
    throw sizeRefused
  }
  return { request, draftRef, service: svc, draftPriceMode: draftStamp?.priceMode === "platform" ? "platform" : "route" }
}

/** What {@link draftFinalizeRouteRequest} is asked with: the finalize job's own draft fields. */
export function draftFinalizeAskOf(args: { jobId: string; priceId: string; parsed: RoutedPriceId; input: Record<string, unknown>; parent: { jobId: string; jobType: string } | null; jobType: string }): RoutedFinalizeAsk {
  const { input } = args
  return {
    jobId: args.jobId, priceId: args.priceId, parsed: args.parsed,
    draftTaskId: str(input.taskId) ?? str(input.kieTaskId),
    sourceJobId: str(input.sourceJobId),
    outputSec: num(input.draftOutputSec),
    refSec: Array.isArray(input.draftRefVideoDurationsSec) ? (input.draftRefVideoDurationsSec as unknown[]) : [],
    parent: args.parent,
    jobType: args.jobType,
  }
}

/**
 * The charged credits of finalizing a resolved draft (`resolveSeedanceDraftFinalize`'s
 * plan) when the route made it; null for a draft the default provider made.
 * What `/v1/quote` and `/v1/seedance-hd-estimate` show, equal to the hold.
 */
export async function routedFinalizeCredits(plan: { draftTaskId: string; sourceJobId: string; outputSec: number; refVideoDurationsSec: readonly unknown[]; creditId: string }): Promise<number | null> {
  if (!alternateRouteTaskRefOf(plan.draftTaskId)) return null
  const parsed = routedPriceIdOf(plan.creditId)
  if (!parsed) return null
  const settings = await getVideoRouteSettings(plan.creditId)
  const priced = await routedFinalizeQuote({
    jobId: "quote", priceId: plan.creditId, parsed, draftTaskId: plan.draftTaskId, sourceJobId: plan.sourceJobId,
    outputSec: plan.outputSec, refSec: plan.refVideoDurationsSec, parent: null, jobType: "video-upscale",
  }, settings)
  return priced ? priced.quote.chargedCredits : null
}

async function admitRoutedFinalize(
  jobId: string,
  priceId: string,
  parsed: RoutedPriceId,
  settings: Awaited<ReturnType<typeof getAppSettings>>,
): Promise<RoutedAdmission | null> {
  // trash-read: a job being admitted right now.
  const { data, error } = await supabase.from("jobs").select("job_type, parent_job_id, input_data").eq("id", jobId).maybeSingle()
  if (error || !data) throw new Error(`video route admission: job ${jobId} could not be read`)
  const row = data as AdmissionJobRow
  if (foreignVideoRouteStamp(row.input_data)) throw new Error("Video run belongs to another environment")
  const input = row.input_data ?? {}
  const parent = row.parent_job_id ? await readParent(row.parent_job_id) : null
  const priced = await routedFinalizeQuote(draftFinalizeAskOf({ jobId, priceId, parsed, input, parent, jobType: row.job_type ?? "video-upscale" }), settings)
  if (!priced) return null
  const { quote, routeId, service: svc, draftRef, factorKey, request } = priced
  const stamp = videoRouteStamp(jobId, { route: "alternate", routeId, service: svc }, {
    priceId,
    requestKey: videoRouteRequestKey(input),
    model: parsed.model,
    quotedUsd: quote.usd,
    quotedSec: quote.billedSeconds,
    factor: quote.factor,
    factorKey,
    outputSec: request.outputSec!,
    draftRouteTaskRef: draftRef,
    ...(request.referenceVideoDurationsSec ? { referenceVideoDurationsSec: request.referenceVideoDurationsSec } : {}),
  })
  const { error: writeError } = await supabase
    .from("jobs")
    .update({ input_data: { ...input, [VIDEO_ROUTE_STAMP_KEY]: stamp, [VIDEO_ROUTE_OUTCOME_KEY]: { route: "alternate", model: parsed.model, service: svc, env: stamp.env, at: stamp.decidedAt } } })
    .eq("id", jobId)
  if (writeError) throw new Error(`video route admission: job ${jobId}: the decision could not be stored: ${writeError.message}`)
  return { stamp, holdCredits: quote.chargedCredits }
}

/**
 * The routed price of a request that has no job yet (`/v1/quote`): the
 * charged credits the admission would hold for it, or null when it would run
 * on the default route. Throws `RouteCannotTakeRequestError` like the admission.
 */
export async function quoteRoutedVideo(args: {
  priceId: string
  parentJobId?: string
  jobType: AlternateRouteJobType
  input: Record<string, unknown>
}): Promise<number | null> {
  const parsed = routedPriceIdOf(args.priceId)
  if (!parsed || parsed.kind === "draft-finalize") return null
  const settings = await getVideoRouteSettings(args.priceId)
  // A choice the model is not offered right now is refused, as its admission refuses it.
  const choices = await routeChoicesNow()
  const mayHide = choices.mayHide(parsed.model)
  if (!anyModelRouted(settings.video_route_policy) && !mayHide && parsed.model !== "kling-4-5-preview") return null
  // The service exactly as admission names it for this request: a request on its own has no parent
  // job, and its job type is the one its run route stores (`ROUTED_QUOTE_JOB_TYPES`, node-quote.ts).
  const parent = args.parentJobId ? await readParent(args.parentJobId) : null
  const service = videoRouteServiceOf({ jobType: args.jobType, parentJobType: parent?.jobType })
  // Quoted at the default price, as its admission holds it (decided 2026-12-10).
  const switches = await routeTaskTypeSwitchesHere([parsed.model])
  if (!routeTakesRequestTaskType({ jobType: args.jobType, model: parsed.model, input: args.input }, switches)) return null
  const taskType = routedRequestTaskType({ jobType: args.jobType, model: parsed.model, input: args.input })
  if (mayHide) refuseHiddenChoice({ jobId: "quote", priceId: args.priceId, parsed, jobType: args.jobType, parent, service, input: args.input, choices })
  const requiresRoute = parsed.model === "kling-4-5-preview" && kling45NeedsRoute(args.input)
  if (videoRouteChoiceFor(settings.video_route_policy, parsed.model, service, taskType, switches) !== "alternate") {
    if (requiresRoute && !offersPreviewAtPlatformPrice()) throw new RouteCannotTakeRequestError(args.priceId, "unavailable", "draft-or-silent")
    return null
  }
  const consult = await consultRoute({
    jobId: "quote", jobType: args.jobType, parent, service, input: args.input, priceId: args.priceId, parsed, settings, view: currentRouteView(modelOfPriceId), switches,
  })
  if (consult.decision.route !== "alternate" || !consult.quote) {
    // Declined by a route that falls back to the default provider: quoted at the default price, as its admission holds it.
    if (!requiresRoute && routeDeclinedRequest(consult) && choices.fallsBackToDefault(parsed.model)) return null
    throw routedConsultRefusal(args.priceId, consult)
  }
  return consult.quote.chargedCredits
}

export async function readParent(parentId: string): Promise<{ jobId: string; jobType: string } | null> {
  // trash-read: the parent's type names the service, whatever its state.
  const { data, error } = await supabase.from("jobs").select("job_type").eq("id", parentId).maybeSingle()
  if (error || !data) throw new Error("Could not verify the parent video service")
  const jobType = (data as { job_type?: unknown } | null)?.job_type
  return { jobId: parentId, jobType: typeof jobType === "string" ? jobType : "" }
}

const LOOPBACK_TIMEOUT_MS = 10_000

/**
 * {@link admitRoutedVideo} from any process. A process that loaded the
 * plugins (the API, the workers) admits here; the standalone orchestrator,
 * which loads none, asks this container's API to admit the job — and when the
 * API cannot answer while the model is routed, the node fails: it is never
 * held at the default price for a run the admin routed.
 */
export async function admitRoutedVideoAnywhere(args: {
  jobId: string
  priceId: string
  /** The node's built payload: a draft finalize names its draft's task there (`kieTaskId`). */
  payload?: Readonly<Record<string, unknown>>
}): Promise<RoutedAdmission | null> {
  if (pluginServicesLoaded()) return admitRoutedVideo({ jobId: args.jobId, priceId: args.priceId })
  const parsed = routedPriceIdOf(args.priceId)
  if (!parsed) return null
  if (parsed.kind === "draft-finalize") {
    // Only a draft the route made is the route's to finalize.
    if (!alternateRouteTaskRefOf(str(args.payload?.kieTaskId) ?? str(args.payload?.taskId))) return null
  } else if (
    !(parsed.model === "kling-4-5-preview" && kling45NeedsRoute(args.payload ?? {})) &&
    !anyModelRouted((await getVideoRouteSettings(args.priceId)).video_route_policy) &&
    // A model that may have choices hidden (lib/route-choices.ts, this environment's published copy):
    // the API's admission judges the request, so a hidden choice is refused before the node's hold.
    !(await routeChoicesNow()).mayHide(parsed.model)
  ) return null
  const port = process.env.BACKEND_PORT || process.env.PORT || "8000"
  const res = await loopbackFetch(
    `http://localhost:${port}/v1/video-route/internal/admit`,
    {
      method: "POST",
      headers: { "X-Internal-Orchestrator-Secret": config.INTERNAL_ORCHESTRATOR_SECRET, "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: args.jobId, priceId: args.priceId }),
      signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
    },
    { label: "video route admission", delaysMs: [500, 1500] },
  )
  const body = (await res.json().catch(() => null)) as { admitted?: RoutedAdmission | null; error?: { code?: string } } | null
  // The API refused the request with its reason: the same refusal here, so the node says why.
  const refused = routeRefusalFromBody(args.priceId, body)
  if (refused) throw refused
  if (res.status === 503 && body?.error?.code === "price_not_configured") throw new PriceNotConfiguredError(args.priceId)
  if (!res.ok || !body || body.admitted === undefined) throw new Error(`video route admission answered ${res.status}`)
  return body.admitted
}

/**
 * Stand-ins for the media a node's run will send but an estimate cannot name
 * yet: one link per wired item, in a format the run's media take, so a route
 * judges the request's shape (which media, how many, how long) as admission
 * will — never a file. The prompt a run composes (hints, mentions, a wired
 * text) is the run's to send: a prompt-specific refusal is the run's to give.
 */
const ESTIMATE_MEDIA = {
  prompt: "The prompt the run composes.",
  startFrame: "https://run-estimate.invalid/start-frame.png",
  endFrame: "https://run-estimate.invalid/end-frame.png",
  portrait: "https://run-estimate.invalid/portrait.png",
  voice: "https://run-estimate.invalid/voice.mp3",
  source: "https://run-estimate.invalid/source-video.mp4",
  image: (i: number) => `https://run-estimate.invalid/reference-image-${i + 1}.png`,
  video: (i: number) => `https://run-estimate.invalid/reference-video-${i + 1}.mp4`,
  audio: (i: number) => `https://run-estimate.invalid/reference-audio-${i + 1}.mp3`,
} as const

/**
 * The job input a node's run writes (its payload: the builder's levers,
 * lib/video-run-levers.ts) with stand-ins for its media, its reference clips
 * at `clipsSec`, and the reference task type it requests resolved on those
 * lengths by the executor's own rule (`stampSeedanceReferenceTaskType`): an
 * edit is declared only on a clip inside the edit's lengths, else the run
 * goes out undeclared, as built. Returns the input and each clip link's length.
 */
function estimateRunInput(args: Pick<RoutedNodeEstimateArgs, "run" | "imageRefCount" | "audioRefCount">, clipsSec: readonly number[]): { input: Record<string, unknown>; lengthOf: ReadonlyMap<string, number> } {
  const { run } = args
  const images = Array.from({ length: args.imageRefCount }, (_, i) => ESTIMATE_MEDIA.image(i))
  const audios = Array.from({ length: args.audioRefCount }, (_, i) => ESTIMATE_MEDIA.audio(i))
  const media: Record<string, unknown> =
    run.jobType === "extend-video" ? { video: ESTIMATE_MEDIA.source }
    : run.jobType === "lip-sync" ? { imageUrl: ESTIMATE_MEDIA.portrait, audioUrl: ESTIMATE_MEDIA.voice }
    : {
        ...(run.startFrame ? { imageUrl: ESTIMATE_MEDIA.startFrame } : {}),
        ...(run.endFrame ? { endFrameUrl: ESTIMATE_MEDIA.endFrame } : {}),
        ...(images.length > 0 ? { referenceImageUrls: images } : {}),
        ...(audios.length > 0 ? { referenceAudioUrls: audios } : {}),
        ...(clipsSec.length > 0 ? { referenceVideoUrls: clipsSec.map((_, i) => ESTIMATE_MEDIA.video(i)) } : {}),
      }
  const links = run.jobType === "extend-video" ? [ESTIMATE_MEDIA.source] : clipsSec.map((_, i) => ESTIMATE_MEDIA.video(i))
  const input = stampSeedanceReferenceTaskType({ ...run.levers, prompt: ESTIMATE_MEDIA.prompt, ...media }, run.jobType === "extend-video" ? undefined : clipsSec)
  return { input, lengthOf: new Map(links.map((link, i) => [link, clipsSec[i]!])) }
}

/**
 * The lengths the clips of a routed node's run are asked at: the measured
 * ones, and each clip not measured yet at the lengths that bound what its run
 * can cost, every one longer than 0 s (`referenceClipCandidates`, the one rule
 * the editor's reference estimate shares). Throws `RouteCannotTakeRequestError`
 * when the measured clips leave no room for the rest.
 */
function estimateClipCandidates(args: RoutedNodeEstimateArgs, model: string, priceId: string): number[][] {
  const known = args.clipsSec.filter((d) => Number.isFinite(d) && d > 0)
  // An unreadable upload is counted at the worst case, as before a clip is measured.
  const unknown = args.unknownClips + args.clipsSec.length - known.length
  return referenceClipCandidates({ model, known, unknown, edit: args.run.levers.referenceTaskType === "edit", refusalId: priceId })
}

/** The host's own refusals of a request's settings (`unsupportedSetting`). */
const HOST_SETTING_REFUSALS: ReadonlySet<string> = new Set(["seed-set", "unsupported-setting"])

/**
 * Whether a routed estimate's refusal is decided by what the estimate knows for
 * certain — the node's own settings and its measured clips — and so is the
 * refusal its admission gives: the model cannot run here at all, or the route
 * took the request and gives no quote (`unavailable`); a length, size or draft
 * the route does not take (`size_or_length`, `draft_edit`: a run sent at Auto
 * length is one); a setting the host refuses (a seed, web search).
 */
function settingsDecideRefusal(refusal: RouteCannotTakeRequestError, consult: RoutedConsult): boolean {
  if (refusal.reason === "unavailable" || refusal.reason === "size_or_length" || refusal.reason === "draft_edit") return true
  const { decision } = consult
  return decision.route === "refused" && decision.why === "not-accepted" && decision.detail !== undefined && HOST_SETTING_REFUSALS.has(decision.detail)
}

/**
 * One request of a routed run's estimate, asked as admission asks it: the
 * input its run writes with its clips at `clips`, seated and measured, then
 * decided and quoted by admission's own measured step
 * (`consultMeasuredRoute`). Undefined where the route does not take the
 * reference task type the run declares with these clips (HappyWan's edit,
 * declared only with its one clip; a type the run drops is the route's,
 * decided 2026-12-10; `switches`: where this environment's switch takes it,
 * it is the route's): that run is the default provider's.
 */
function consultEstimateRequest(
  args: Pick<RoutedNodeEstimateArgs, "run" | "imageRefCount" | "audioRefCount" | "priceId"> & {
    settings: Awaited<ReturnType<typeof getAppSettings>>
    view: RouteView | null
    switches?: RouteTaskTypeSwitches
    lookup?: RouteLookupLog
  },
  parsed: RoutedPriceId,
  service: string,
  clips: readonly number[],
): RoutedConsult | undefined {
  const { jobType } = args.run
  const { input, lengthOf } = estimateRunInput(args, clips)
  if (!routeTakesRequestTaskType({ jobType, model: parsed.model, input }, args.switches)) return undefined
  const seated = seatedLikeTheProvider(admissionRouteRequest({ jobId: "estimate", jobType, model: parsed.model, parent: null, service, input, ...(parsed.seconds !== undefined ? { pricedSec: parsed.seconds } : {}) }))
  // Each clip the request sends, at its length (admission's probe).
  const lengths = seated.referenceVideoUrls.map((url) => lengthOf.get(url))
  const request = lengths.length > 0 && lengths.every((d) => d !== undefined)
    ? { ...seated, referenceVideoDurationsSec: lengths as number[] }
    : seated
  return consultMeasuredRoute({ jobType, service, input, priceId: args.priceId, parsed, settings: args.settings, view: args.view, request, referenceUnreadable: false, ...(args.switches ? { switches: args.switches } : {}), ...(args.lookup ? { lookup: args.lookup } : {}) })
}

/**
 * What an Extend Video run that sends `sentSec` of its source and adds
 * `addedSec` at `resolution` is held at on the route, in BASE credits — for
 * the price lookups' answer to an id that names those seconds
 * (lib/unit-quote-rates.ts `pricedExtendRunQuote`), with no I/O. The request
 * is the one a workflow run of the node sends (`videoNodeRunOf`), with the
 * sound setting the id names (`silent`: `generateAudio: false`; else none
 * sent, as a run that names none), decided
 * under the Extend Video service and quoted by admission's own measured step,
 * so the answer is the run's hold before the markup:
 *   - `{ kind: "route", base }` when the route takes it and quotes it;
 *   - `{ kind: "default" }` when admission keeps it on the default provider
 *     (the service's choice, a task type the route does not take, or a
 *     decline by a route that falls back);
 *   - `{ kind: "refused" }` when the selected route cannot take or quote it,
 *     or the run makes a choice its model is not offered right now (`choices`,
 *     admission's own rule, read before the service's routing as admission
 *     reads it).
 * Null for a rate no route prices as an extend. `log`: the lookup's own, so a
 * route that throws writes one line for a whole batch of ids.
 */
export function routedExtendRunBase(args: {
  run: { readonly rateId: string; readonly provider: string; readonly resolution: string; readonly sentSec: number; readonly addedSec: number; readonly silent?: true }
  settings: Awaited<ReturnType<typeof getAppSettings>>
  view: RouteView | null
  fallsBackToDefault?: (model: string) => boolean
  switches?: RouteTaskTypeSwitches
  choices?: RouteChoicesNow
  log?: RouteLookupLog
}): { kind: "route"; base: number } | { kind: "default" } | { kind: "refused" } | null {
  const { rateId, provider, resolution, sentSec, addedSec, silent } = args.run
  const parsed = routedPriceIdOf(rateId)
  if (!parsed || parsed.kind !== "extend") return null
  const run = videoNodeRunOf("extend-video", { provider, duration: addedSec, resolution, ...(silent ? { generateAudio: false } : {}) }, { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false })
  if (!run) return null
  // The service the run is decided under, the one a units id of the rate is decided under too.
  const service = EXTEND_VIDEO_ROUTE_SERVICE
  const node = { run, imageRefCount: 0, audioRefCount: 0, priceId: rateId }
  // A choice the model is not offered right now: refused as the run's admission refuses it, whatever the routing.
  if (args.choices?.mayHide(parsed.model)) {
    const { input } = estimateRunInput(node, [sentSec])
    const jobType = run.jobType as AlternateRouteJobType
    if (routeTakesRequestTaskType({ jobType, model: parsed.model, input }, args.switches) && hiddenChoiceOfAdmission({ jobId: "lookup", parsed, jobType, parent: null, service, input, choices: args.choices })) return { kind: "refused" }
  }
  if (videoRouteChoiceFor(args.settings.video_route_policy, parsed.model, service, undefined) !== "alternate") return { kind: "default" }
  const log = args.log ?? { logged: new Set<string>() }
  // The route's `accepts`, asked through the lookup's log: a throw writes one line a lookup.
  const routes = getPluginServices().alternateRoutes
  const view = args.view && routes ? { ...args.view, accepts: guardedAccepts(routes, () => firstRouteFault(log, "accepts")) } : args.view
  const consult = consultEstimateRequest({ ...node, settings: args.settings, view, switches: args.switches, lookup: log }, parsed, service, [sentSec])
  if (!consult) return { kind: "default" }
  if (consult.decision.route === "alternate" && consult.quote) return { kind: "route", base: consult.quote.baseCredits }
  if (args.fallsBackToDefault?.(parsed.model) === true && routeDeclinedRequest(consult)) return { kind: "default" }
  return { kind: "refused" }
}

/**
 * A workflow node's routed price for a run estimate — what its admission
 * would hold, with no I/O: the request its run sends (the workflow run's own
 * builder, `routedEstimateRun`), its clips at their measured lengths, decided
 * and quoted by admission's own measured step (`consultMeasuredRoute`):
 *   - `{ kind: "route", credits }` when the route takes it and quotes it (with
 *     a clip not measured yet, the most of the lengths it can have that the
 *     route takes);
 *   - `{ kind: "default" }` when admission would keep it on the default route
 *     (the policy chooses default for its service): price it as the default;
 *   - throws `RouteCannotTakeRequestError` with admission's own reason when the
 *     selected route cannot take it or will not quote it (a run sent at Auto
 *     length is one: the route is asked, as admission asks it).
 * Null for a price id no route prices.
 */
export function estimateRoutedNode(args: RoutedNodeEstimateArgs & {
  settings: Awaited<ReturnType<typeof getAppSettings>>
  view: RouteView | null
  /** Whether the route falls back to the default provider for a request it declines (lib/route-choices.ts). */
  fallsBackToDefault?: (model: string) => boolean
  /** This environment's switches (`routeTaskTypeSwitchesForEveryModel`), read where the estimate starts; absent: every switch off. */
  switches?: RouteTaskTypeSwitches
  /** The service its admission decides it under: a plugin parent's job type for its child. Absent: the run's own job type. */
  service?: string
}): { kind: "route"; credits: number; alsoDefault?: true } | { kind: "default" } | null {
  const parsed = routedPriceIdOf(args.priceId)
  if (!parsed || parsed.kind === "draft-finalize") return null
  const { jobType } = args.run
  // A node's own run has no parent: its service is its job type (a parent's child: the parent's). The
  // service's choice comes first, for no one request (a model kept on the default route is the default's
  // whatever it declares).
  const service = args.service ?? jobType
  if (videoRouteChoiceFor(args.settings.video_route_policy, parsed.model, service, undefined) !== "alternate") return { kind: "default" }
  let credits: number | undefined
  let refusal: RouteCannotTakeRequestError | undefined
  // A request the route declines runs on the default provider where it falls back: priced at the default price.
  const fallsBack = args.fallsBackToDefault?.(parsed.model) === true
  let defaultToo = false
  for (const clips of estimateClipCandidates(args, parsed.model, args.priceId)) {
    const consult = consultEstimateRequest({ run: args.run, imageRefCount: args.imageRefCount, audioRefCount: args.audioRefCount, priceId: args.priceId, settings: args.settings, view: args.view, switches: args.switches }, parsed, service, clips)
    // A task type the route does not take runs on the default provider at the default price.
    if (!consult) {
      defaultToo = true
      continue
    }
    if (consult.decision.route === "alternate" && consult.quote) {
      credits = Math.max(credits ?? 0, consult.quote.chargedCredits)
      continue
    }
    if (fallsBack && routeDeclinedRequest(consult)) {
      defaultToo = true
      continue
    }
    const refused = routedConsultRefusal(args.priceId, consult)
    // A decline the node's settings decide is admission's own answer. One the route gives for the run's media
    // (a frame the run seats from a mention or a character, the references' counts or formats) is priced at the
    // route's quote of the request, as before: the estimate names the media wired into the node, not all the run sends.
    const quote = settingsDecideRefusal(refused, consult) ? undefined : quoteMeasuredRequest({ service, priceId: args.priceId, parsed, settings: args.settings, request: consult.request }).quote
    if (quote) credits = Math.max(credits ?? 0, quote.chargedCredits)
    else refusal = refused
  }
  if (credits === undefined) {
    // Every request the estimate asked runs on the default provider (a type the route does not take, or
    // a decline by a route that falls back): the default price.
    if (defaultToo && !refusal) return { kind: "default" }
    // A clip the estimate has not measured yet (not produced, or an upload it could not read) is never called unreadable.
    const unmeasured = args.unknownClips > 0 || args.clipsSec.some((d) => !(Number.isFinite(d) && d > 0))
    if (refusal!.reason === "reference_unreadable" && unmeasured) throw new RouteCannotTakeRequestError(args.priceId, "other", refusal!.internalWhy)
    throw refusal!
  }
  const addon = routedWorkflowVideoAddonBase(jobType, args.run.levers)
  return { kind: "route", credits: addon > 0 ? credits + applyServiceMarkup(addon, args.settings, args.priceId) : credits, ...(defaultToo ? { alsoDefault: true as const } : {}) }
}

/**
 * `estimateRoutedNode` where no route is loaded to quote (the standalone
 * orchestrator): the admin's choice for the node's own service decides —
 * "default" where admission keeps it on the default route, "listed" (the
 * published listing, the safe figure) where it routes.
 */
export function listedRoutedNode(args: RoutedNodeEstimateArgs & {
  settings: Awaited<ReturnType<typeof getAppSettings>>
  /** As `estimateRoutedNode`'s. */
  switches?: RouteTaskTypeSwitches
}): { kind: "default" } | { kind: "listed" } | null {
  const parsed = routedPriceIdOf(args.priceId)
  if (!parsed || parsed.kind === "draft-finalize") return null
  const { jobType } = args.run
  if (videoRouteChoiceFor(args.settings.video_route_policy, parsed.model, jobType, undefined) !== "alternate") return { kind: "default" }
  // The reference task type the run declares, as `estimateRoutedNode` reads it at each length its clips
  // may have: a run the route takes at none of them runs on the default provider (decided 2026-12-10).
  let candidates: number[][]
  try {
    candidates = estimateClipCandidates(args, parsed.model, args.priceId)
  } catch (err) {
    // Clips longer than the model takes: the listing, as before (no route here to give the refusal).
    if (err instanceof RouteCannotTakeRequestError) return { kind: "listed" }
    throw err
  }
  // A request that names no length the route can price (a generation at Auto length) is never the
  // route's either: its admission sends it at the model's own length, which no route takes.
  return candidates.some((clips) => {
    const { input } = estimateRunInput(args, clips)
    if (!routeTakesRequestTaskType({ jobType, model: parsed.model, input }, args.switches)) return false
    return routedRequestNamesLength(admissionRouteRequest({ jobId: "estimate", jobType, model: parsed.model, parent: null, service: jobType, input, ...(parsed.seconds !== undefined ? { pricedSec: parsed.seconds } : {}) }))
  })
    ? { kind: "listed" }
    : { kind: "default" }
}

/**
 * Whether a routed request names a length the route can price: a length of
 * its own (whole seconds), or an edit's, which is its source clip's. A
 * generation at Auto length names none (it is sent at the model's own length,
 * -1, with no output seconds): no route quotes it, so its run is never priced
 * or held on the route (the default provider's, or refused).
 */
function routedRequestNamesLength(request: Pick<PluginAlternateRouteRequest, "durationSec" | "outputSec" | "referenceTaskType">): boolean {
  if (request.referenceTaskType === "edit") return true
  const sec = request.outputSec ?? request.durationSec
  return typeof sec === "number" && Number.isFinite(sec) && sec > 0
}

/**
 * `tk.http.quoteSeedanceRefVideo` for a model the admin routed: the route's
 * quote of the clip's request (its measured lengths), so a plugin's parent
 * total (Video Remake) shows what each child's admission holds. Null when the
 * model is not routed for the service. A missing quote on a selected route refuses the request.
 */
export async function routedRefVideoHoldQuote(args: {
  provider: string
  resolution?: string
  duration?: number | string
  draft?: boolean
  referenceTaskType?: unknown
  durationsSec: ReadonlyArray<number | null>
  routeService?: string
}): Promise<{ hold: number; expected: number | null } | null> {
  if (!isRoutableVideoModel(args.provider)) return null
  const settings = await getVideoRouteSettings(args.provider)
  if (!anyModelRouted(settings.video_route_policy)) return null
  const service = args.routeService ?? (await ambientJobType())
  if (!service) return null
  // A request whose task type the route does not take (HappyWan's edit, where this environment's
  // switch is off) is the default's, an unreadable clip included: held at its own worst case,
  // never refused here (decided 2026-12-10).
  if (videoRouteChoiceFor(settings.video_route_policy, args.provider, service, args.referenceTaskType, await routeTaskTypeSwitchesHere([args.provider])) !== "alternate") return null
  const secs = args.durationsSec.map((d) => (typeof d === "number" && Number.isFinite(d) && d > 0 ? d : Number.NaN))
  // A clip whose length could not be read (a file that is gone, or not a video): refused, never priced on a guess.
  if (secs.some(Number.isNaN)) throw new RouteCannotTakeRequestError(args.provider, "reference_unreadable", "reference-length-unread")
  try {
    // A generation at the length the model picks (Auto): what its admission does with the run, never a plan's price.
    if (sentWithNoLength(args)) {
      const credits = await autoLengthRoutedCredits({ ...args, durationsSec: secs, unknownClips: 0, service, settings })
      return credits === null ? null : { hold: credits, expected: credits }
    }
    const hold = plannedReferencePrice(args, secs, service, settings)
    return { hold, expected: hold }
  } catch (err) {
    // The route declined the child's request, on a model it does not take exclusively: the
    // child runs on the default provider (lib/route-choices.ts), so it is quoted at the default
    // price (null), as its admission will hold it — the same reading as routedRefVideoEstimate.
    // A route that cannot price at all, or a clip that could not be read, still refuses.
    if (isRouteCannotTakeRequestError(err) && err.reason !== "unavailable" && err.reason !== "reference_unreadable" && (await routeChoicesNow()).fallsBackToDefault(args.provider)) return null
    throw err
  }
}

/**
 * The editor's reference-video estimate (`/v1/credits/seedance-ref-estimate`)
 * of a Generate Video node whose model the admin routed for it: the route's
 * quote of the request as its admission will hold it (every clip measured), or
 * a range over accepted lengths while a clip is not produced yet.
 * Null when the node's model is not routed for it: the default estimate stands.
 */
type ReferencePriceRequest = {
  provider: string
  resolution?: string
  duration?: number | string
  draft?: boolean
  generateAudio?: boolean
  referenceTaskType?: unknown
  durationsSec: ReadonlyArray<number>
  unknownClips: number
  seed?: number
  unsupportedSettings?: boolean
  routeService?: string
}

function plannedReferencePrice(args: Omit<ReferencePriceRequest, "durationsSec" | "unknownClips">, secs: readonly number[], service: string, settings: Awaited<ReturnType<typeof getAppSettings>>): number {
  const { priceArgs, identifier } = seedance2RefVideoQuoteBasis({ ...args, referenceTaskType: args.referenceTaskType }, secs)
  const task = priceArgs.referenceTaskType
  const outputSec = task === "edit" ? Math.max(...secs) : priceArgs.outputDurationSec
  return pricePlannedVideo({
    model: args.provider, service, resolution: priceArgs.resolution, outputSec, referenceVideoDurationsSec: secs,
    draft: args.draft, generateAudio: args.generateAudio,
    ...(task === "edit" || task === "extend" || task === "reference" ? { referenceTaskType: task } : {}),
  }, identifier, settings).credits
}

export async function routedRefVideoEstimate(args: ReferencePriceRequest): Promise<{ credits: number; min: number; exact: boolean } | null> {
  if (!isRoutableVideoModel(args.provider)) return null
  // A size the route does not render the model at (HappyWan Prime's 4K, decided 2026-12-19):
  // the run is held at its default price (`routedPriceIdOf`), so the estimate is the default's.
  if (!routeTakesResolution(args.provider, explicitFourKOf(args.provider, args.resolution) ?? args.resolution)) return null
  const settings = await getVideoRouteSettings(args.provider)
  const service = args.routeService ?? "image-to-video"
  // A request whose task type the route does not take (HappyWan's edit, where this environment's
  // switch is off): the default estimate (decided 2026-12-10).
  if (videoRouteChoiceFor(settings.video_route_policy, args.provider, service, args.referenceTaskType, await routeTaskTypeSwitchesHere([args.provider])) !== "alternate") return null
  // A request the route declines, on a model it does not take exclusively, runs on the default
  // provider (lib/route-choices.ts): the default estimate stands (null).
  const fallsBack = (await routeChoicesNow()).fallsBackToDefault(args.provider)
  // A seed is refused only where the route takes none (MAGI-2's ignores one).
  const seedRefused = args.seed !== undefined && !routeIgnoresSeed(args.provider)
  if (seedRefused || args.unsupportedSettings) {
    if (fallsBack) return null
    throw routeRefusalOf(args.provider, { why: "not-accepted", detail: seedRefused ? "seed-set" : "unsupported-setting" })
  }
  // A model whose routed run bills no reference video (MAGI-2) is priced on its output alone.
  try {
    // A generation at the length the model picks (Auto): what its admission does with it, never a plan's price.
    if (sentWithNoLength(args)) {
      const credits = await autoLengthRoutedCredits({ ...args, service, settings })
      const measured = args.durationsSec.filter((d) => Number.isFinite(d) && d > 0).length
      return credits === null ? null : { credits, min: credits, exact: args.unknownClips === 0 && measured === args.durationsSec.length }
    }
    return plannedReferenceRange(routedRunBillsReferenceVideoSeconds(args.provider) ? args : { ...args, durationsSec: [], unknownClips: 0 }, service, settings)
  } catch (err) {
    // The route declined the plan (not: it cannot price at all, or a clip could not be read): the default estimate.
    if (fallsBack && isRouteCannotTakeRequestError(err) && err.reason !== "unavailable" && err.reason !== "reference_unreadable") return null
    throw err
  }
}

/**
 * Whether a reference request is sent to the route naming no length
 * (`routedRequestNamesLength`): a generation at Auto length. A requested edit
 * names its clip's length, and stays priced from a plan over its clips'
 * lengths (a range while a clip is not produced yet).
 */
function sentWithNoLength(args: { duration?: number | string; referenceTaskType?: unknown }): boolean {
  return isAutoVideoDuration(args.duration) && args.referenceTaskType !== "edit"
}

/**
 * A routed generation at the length the model picks (Auto), on every routable
 * model, read as its admission reads it. Its admission asks the route that
 * length as the model's own (-1, no output seconds), a request no plan
 * (`quotePlan`) carries, so it is never priced from one: the run's own
 * request, decided by the route's answer through the consult a workflow
 * node's estimate uses (`estimateRoutedNode`, `consultMeasuredRoute`), with
 * the reference task type its run declares on these clips. The route's
 * figure where it takes the run; null
 * where the run is the default provider's (the default estimate stands, its
 * reference seconds counted by the default rule the default hold reads), as
 * on a route that falls back to it for a request it declines; the refusal
 * admission gives where it does not. No route takes a generation at Auto
 * length, so such a run is never priced on it.
 */
async function autoLengthRoutedCredits(args: {
  provider: string
  resolution?: string
  duration?: number | string
  draft?: boolean
  generateAudio?: boolean
  referenceTaskType?: unknown
  durationsSec: ReadonlyArray<number>
  unknownClips: number
  service: string
  settings: Awaited<ReturnType<typeof getAppSettings>>
}): Promise<number | null> {
  // The node a run on this lane comes from, as the editor's estimate names it (no frame is known here).
  const nodeType = args.service === "image-to-video" ? "image-to-video" : "text-to-video"
  const data = {
    provider: args.provider, duration: args.duration,
    ...(args.resolution !== undefined ? { resolution: args.resolution } : {}),
    ...(args.draft !== undefined ? { draft: args.draft } : {}),
    ...(args.generateAudio !== undefined ? { generateAudio: args.generateAudio } : {}),
    ...(args.referenceTaskType !== undefined ? { referenceTaskType: args.referenceTaskType } : {}),
  }
  const run = videoNodeRunOf(nodeType, data, { hasStartFrame: false, hasEndFrame: false, hasImageRefs: false })
  if (!run) return null
  const known = args.durationsSec.filter((d) => Number.isFinite(d) && d > 0)
  const { identifier } = seedance2RefVideoQuoteBasis({ ...args, referenceTaskType: args.referenceTaskType }, known)
  const choices = await routeChoicesNow()
  const node = { run, clipsSec: [...args.durationsSec], unknownClips: args.unknownClips, imageRefCount: 0, audioRefCount: 0, priceId: identifier }
  // A choice the model is not offered right now (a route that does not fall back lists the Auto length among
  // them): admission's own refusal, before the route is asked, as a workflow's run estimate gives it too.
  const parsed = routedPriceIdOf(identifier)
  if (parsed && parsed.kind !== "draft-finalize" && choices.mayHide(args.provider)) {
    // Each clip's length does not decide a choice: one not produced yet is asked at 1 s.
    const clips = [...args.durationsSec.map((d) => (Number.isFinite(d) && d > 0 ? d : 1)), ...Array.from({ length: args.unknownClips }, () => 1)]
    refuseHiddenChoice({ jobId: "estimate", priceId: identifier, parsed, jobType: run.jobType as AlternateRouteJobType, parent: null, service: args.service, input: estimateRunInput(node, clips).input, choices })
  }
  const estimate = estimateRoutedNode({
    ...node, settings: args.settings, view: currentRouteView(modelOfPriceId),
    fallsBackToDefault: (model) => choices.fallsBackToDefault(model),
    switches: await routeTaskTypeSwitchesHere([args.provider]),
    // The service admission decides it under (a plugin parent's child: the parent's job type).
    service: args.service,
  })
  return estimate?.kind === "route" ? estimate.credits : null
}

function plannedReferenceRange(args: ReferencePriceRequest, service: string, settings: Awaited<ReturnType<typeof getAppSettings>>) {
  const known = args.durationsSec.filter(d => Number.isFinite(d) && d > 0)
  const unknown = args.unknownClips + args.durationsSec.length - known.length
  // The range is over feasible runs, every clip not measured yet longer than 0 s (`referenceClipCandidates`,
  // the one rule a workflow node's routed estimate shares); the clips already measured leaving no room for
  // the ones still to come is a length the model does not take.
  const candidates = referenceClipCandidates({ model: args.provider, known, unknown, edit: args.referenceTaskType === "edit", refusalId: args.provider })
  const prices = candidates.map((clips) => plannedReferencePrice(args, clips, service, settings))
  return { credits: Math.max(...prices), min: Math.min(...prices), exact: unknown === 0 }
}

/** The type of the job this call runs inside (a plugin's parent), or undefined outside one. */
async function ambientJobType(): Promise<string | undefined> {
  const { getJobId } = await import("../../lib/job-cancellation.js")
  const id = getJobId()
  if (!id) return undefined
  // trash-read: the running job's own type.
  const { data } = await supabase.from("jobs").select("job_type").eq("id", id).maybeSingle()
  const type = (data as { job_type?: unknown } | null)?.job_type
  return typeof type === "string" ? type : undefined
}

export { routedRunPricing, routedEditVideoProPricing, routedContinuationPricing, editVideoProSegmentReferences } from "./video-route-planned.js"

// The price table prices a routed node through these (injected: credits.ts never imports this module).
registerRoutedNodeEstimators({ estimateRoutedNode, listedRoutedNode, routedExtendRunBase, routedProRunCredits } as unknown as RoutedNodeEstimators)
