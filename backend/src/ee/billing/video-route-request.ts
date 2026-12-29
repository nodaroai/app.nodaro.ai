import { buildPixverseV7Request } from "../../providers/kie/pixverse-v7.js"
import { pixverseV7RoutedBody } from "../../providers/kie/routed-bodies.js"
import { applyVideoNegativePrompt, isGeminiOmniPerSecondProvider, isGrokVideo15Provider, isKling4RunnerProvider, isMagi2Provider, isMinimaxH3Provider, isMuseVideo2Provider, pricedOutputDurationSec, snapToNearestDuration, speaksWan3Request, supportsAutoVideoDuration } from "@nodaro/shared/models"
import { SEEDANCE_LIP_SYNC_SECONDS, seedanceLipSyncResolution, tailExtendResolution } from "@nodaro/shared/credits"
import { isHappyWanExtendProvider, isSeedanceExtendProvider, type HappyWanExtendProvider, type SeedanceExtendProvider } from "@nodaro/shared/models"
import { isSeedanceDraftCapable } from "@nodaro/shared/model-catalog"
import { isRouteOnlyModel, routeRequestSettings, routeRequestTaskType, routeRequestVoiced, routeTakesReferenceTaskType, type RouteTaskTypeSwitches } from "@nodaro/render-rules"
import { buildMagi2Request } from "../../providers/kie/magi-2.js"
import { buildMuseVideo2Request, museVideo2DurationSec } from "../../providers/kie/muse-video-2.js"
import { buildWan3Request, WAN_3_AUTO_DURATION, WAN_3_DEFAULT_DURATION_SEC } from "../../providers/kie/wan-3.js"
import { kling45Request } from "../../providers/kie/kling45.js"
import { buildKling4Request } from "../../providers/kie/kling4.js"
import { buildGeminiOmni12RequestWith, geminiOmni12AsksAuto, geminiOmni12DurationSec, geminiOmni12FixedAspect, geminiOmni12Resolution } from "../../providers/kie/gemini-omni-12-request.js"
import { buildGrokVideo15Request } from "../../providers/kie/grok-video-15.js"
import { buildMinimaxH3Body, MINIMAX_H3_DEFAULT_DURATION_SEC } from "../../providers/kie/minimax-h3-request.js"
import { geminiOmni12RoutedBody, grokVideo15RoutedBody, kling4RoutedBody, museVideo2RoutedBody, wan3RequestRoutedBody } from "../../providers/kie/routed-bodies.js"
import { routedAdmissionLink, routedFrameAdmissionLink } from "../../providers/kie/routed-media.js"
import { alternateRouteRequestOf } from "../../lib/alternate-route-request.js"
import { KIE_VIDEO_MODELS, KIE_TEXT_TO_VIDEO_MODELS } from "../../providers/kie/models.js"
import { tailRecipeSeconds, TAIL_RECIPES } from "../../lib/extend-recipe.js"
import { videoRequestReferencePictureCount, videoRequestSendsPicture } from "../../lib/video-request-norm.js"
import { resolveSeedance2Inputs } from "@nodaro/prompts/assembly"
import { SEEDANCE_2_REF_LIMITS, VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import type { AlternateRouteJobType } from "../../lib/alternate-route-request.js"
import type { PluginAlternateRouteRequest } from "../../lib/private-plugins/types.js"
import { seedanceSentAspect } from "../../lib/seedance-request-shape.js"

export const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined)
export const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((u): u is string => typeof u === "string" && u.length > 0) : [])
export const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN
  return Number.isFinite(n) ? n : undefined
}

/**
 * The Extend Video providers whose run a route may take: the tail recipes
 * generated on a routable model (Seedance's, and HappyWan's since
 * 2026-12-10), each listed as an `extend` price head of its model
 * (`ROUTABLE_VIDEO_MODELS`, @nodaro/render-rules). A tail recipe whose
 * model lists no `extend` head (Seedance 2.0's `seedance-2-0-extend`, Kling
 * 4.0's; `routeTakesExtend`, decided 2026-12-24) runs on the default provider
 * whatever the routing says, so no admission read reaches it here.
 */
export type RoutableExtendProvider = SeedanceExtendProvider | HappyWanExtendProvider

/** Whether `provider` is an Extend Video provider a route may take ({@link RoutableExtendProvider}). */
export function isRoutableExtendProvider(provider: unknown): provider is RoutableExtendProvider {
  return isSeedanceExtendProvider(provider) || isHappyWanExtendProvider(provider)
}

/**
 * The reference task type a job's request declares, as admission reads it: a
 * routable extension's recipe type (Seedance's and HappyWan's `extend`), else
 * the type its reference pictures make it (`routeRequestTaskType`,
 * @nodaro/render-rules: Kling 4.5 Preview's), else the input's own
 * `referenceTaskType` (the type the run route resolved and stored).
 * Undefined: none declared.
 * Every gate that keeps a request off the route by its type
 * (`routeTakesReferenceTaskType`, decided 2026-12-10) reads it here, so the
 * gate and the request admission builds read one type.
 */
export function routedRequestTaskType(args: { jobType: string; model: string; input: Record<string, unknown> }): string | undefined {
  const i = args.input
  const provider = str(i.provider) ?? (args.jobType === "extend-video" ? args.model + "-extend" : args.model)
  const extend = args.jobType === "extend-video" && isRoutableExtendProvider(provider) ? provider : undefined
  const recipe = extend ? TAIL_RECIPES[extend] : undefined
  if (recipe?.referenceTaskType) return recipe.referenceTaskType
  // A model whose reference pictures make its request a type of its own (Kling 4.5 Preview's
  // `reference`, decided 2026-12-27): read off the pictures the job sends, a quote's
  // not-yet-assembled connected references included.
  return str(routeRequestTaskType(args.model, str(i.referenceTaskType), videoRequestReferencePictureCount(i)))
}

/**
 * Whether the route takes a request by the reference task type its input
 * declares (`routedRequestTaskType`, `routeTakesReferenceTaskType`): a type
 * it does not take (HappyWan's edit, where this environment's switch is off)
 * runs on the default provider whatever the routing says (decided 2026-12-10).
 * The ONE gate admission and its quote ask of a job's stored input, and the
 * workflow estimates ask of the input the run will write (the executor's own
 * stamp on the clips they enumerate), so a type the run drops for its media
 * (an Edit with no clip wired) is routed on all of them alike. `switches`:
 * this environment's switches of the route's switchable task types
 * (`routeTaskTypeSwitchesHere`); none handed in is every switch off.
 */
export function routeTakesRequestTaskType(args: { jobType: string; model: string; input: Record<string, unknown> }, switches?: RouteTaskTypeSwitches): boolean {
  return routeTakesReferenceTaskType(args.model, routedRequestTaskType(args), switches)
}

/**
 * Whether a job's request speaks dialogue in its characters' voices
 * (`routeRequestVoiced` of its input). A model served only by a route
 * (`routeOnly`) speaks it only on the voiced-video lane: on any other lane
 * its send carries no dialogue track, so its request is not read as voiced
 * (the same reading its send makes, providers/route-only).
 */
export function jobRequestVoiced(jobType: string, model: string, input: Readonly<Record<string, unknown>>): boolean {
  return routeRequestVoiced(input) && (!isRouteOnlyModel(model) || jobType === "voiced-video")
}

/**
 * The request as it is known at admission, from the job's input (the request
 * body as the route stored it). Media URLs are the person's, before any
 * re-encoding; reference lengths are the measured ones when the route
 * already probed them (`refVideoDurationsSec`), else left out.
 */
export function admissionRouteRequest(args: {
  jobId: string
  jobType: AlternateRouteJobType
  model: string
  parent: { jobId: string; jobType: string } | null
  service: string
  input: Record<string, unknown>
  /** The output seconds the job's price id names (`:8s:`), used when the input asks for none (Auto, or a lane with a fixed length). */
  pricedSec?: number
}): PluginAlternateRouteRequest {
  const i = args.input
  const lipSync = args.jobType === "lip-sync"
  const provider = str(i.provider) ?? (args.jobType === "extend-video" ? args.model + "-extend" : args.model)
  const extend = args.jobType === "extend-video" && isRoutableExtendProvider(provider) ? provider : undefined
  const recipe = extend ? TAIL_RECIPES[extend] : undefined
  const source = str(i.videoUrl) ?? str(i.video)
  const referenceVideoUrls = strList(i.referenceVideoUrls)
    .concat(str(i.referenceVideoUrl) ? [str(i.referenceVideoUrl)!] : [])
    .concat(extend && source ? [source] : [])
  const voiced = jobRequestVoiced(args.jobType, args.model, i)
  const taskType = routedRequestTaskType({ jobType: args.jobType, model: args.model, input: i })
  // The request's settings with every unset one filled by the ONE rule every
  // check before the run reads too (`routeRequestSettings`, @nodaro/render-rules):
  // a draft's size; a model that renders one size (MAGI-2: 1080p) at it; a 4K
  // spelling (`2160p`, `UHD`) as `4k`, so a job input written past the HTTP
  // pre-check quotes and keys its factor exactly as `4k` does; else the input's
  // value, else the model's own default request (`routeRequestDefaultsOf`).
  // Whether the request sends a picture, as the send reads it: a ratio its model
  // renders only from one (Seedance 2.6's "adaptive") is asked as sent.
  const asked = routeRequestSettings({
    model: args.model, resolution: i.resolution, duration: i.duration, aspectRatio: i.aspectRatio,
    generateAudio: i.generateAudio, sound: i.sound, draft: i.draft, referenceTaskType: taskType,
    voiced: lipSync || voiced, pricedSec: args.pricedSec,
    pictured: videoRequestSendsPicture(i),
  })
  const duration = lipSync ? SEEDANCE_LIP_SYNC_SECONDS
    : extend ? tailRecipeSeconds(extend, i.duration)
    : asked.durationSec
  const drafting = i.draft === true && isSeedanceDraftCapable(args.model)
  const resolution = drafting || (!lipSync && !extend) ? asked.resolution
    : lipSync ? seedanceLipSyncResolution(args.model, i.resolution)
    : tailExtendResolution(extend!, i.resolution)
  const generateAudio = asked.generateAudio
  const aspect = args.model === "kling-4-5-preview" && !i.aspectRatio && (i.imageUrl || i.startFrameUrl || drafting || generateAudio === false) ? "16:9" : asked.aspectRatio
  // A model served only by a route is sent its negative prompt folded into the prompt, as the
  // default request folds it (providers/route-only): asked the same way here.
  const stated = typeof i.prompt === "string" ? i.prompt : ""
  const prompt = isRouteOnlyModel(args.model) ? applyVideoNegativePrompt(stated, str(i.negativePrompt), args.model).prompt ?? "" : stated
  const firstFrame = str(i.startFrameUrl) ?? str(i.imageUrl) ?? str(i.sourceImageUrl) ?? (recipe?.startImage ? "https://frame.invalid/last.png" : undefined)
  return {
    jobId: args.jobId,
    jobType: args.jobType,
    model: args.model,
    parent: args.parent,
    service: args.service,
    kind: "generate",
    prompt: recipe && duration !== undefined ? recipe.prompt(prompt, duration) : lipSync ? prompt || "A person speaking naturally" : prompt,
    draft: i.draft === true,
    referenceImageUrls: strList(i.referenceImageUrls),
    referenceVideoUrls,
    referenceAudioUrls: voiced
      ? [VOICE_TRACK_STAND_IN]
      : strList(i.referenceAudioUrls).concat(str(i.audioUrl) && args.jobType === "lip-sync" ? [str(i.audioUrl)!] : []),
    ...(taskType ? { referenceTaskType: taskType } : {}),
    ...(resolution ? { resolution } : {}),
    ...(i.outputFormat === "mov" ? { outputFormat: "mov" as const } : {}),
    ...(aspect ? { aspectRatio: aspect } : {}),
    ...(duration !== undefined ? { durationSec: duration } : {}),
    // The length asked for; an edit's output is its source's length, which the
    // route reads from the measured clips (`referenceVideoDurationsSec`).
    ...(duration !== undefined && duration > 0 && taskType !== "edit" ? { outputSec: duration } : {}),
    ...(generateAudio !== undefined ? { generateAudio } : {}),
    ...(firstFrame ? { firstFrameUrl: firstFrame } : {}),
    ...(str(i.endFrameUrl) ? { lastFrameUrl: str(i.endFrameUrl) } : {}),
  }
}

/**
 * The frames and references seated as the default provider's Seedance path
 * seats them (`resolveSeedance2Inputs`, the one resolver it uses): with any
 * reference present the frames ride as reference images, so a lip-sync
 * (portrait + voice) or a voiced run is judged as the reference run it
 * really is, never as frames combined with references. Every frame, image and
 * reference audio clip is then asked in the format the routed send gives it
 * (`routedAdmissionLink`, the decision the send reads too: an M4A voice or a
 * WebP frame as a stand-in naming its copy's format), so the route never
 * refuses a format the send would have converted; reference videos (a Video
 * Remake MOV included) are asked exactly as they are.
 *
 * MAGI-2 is asked as its ROUTED send is built ({@link seatedLikeMagi2Route}),
 * at the shape its frame was measured at when the caller measured it
 * (`frameAspectRatio`, `probeMagi2FrameAspect`); so is Muse Video 2.0, through
 * its bespoke body (`probeMuseVideo2FrameAspect`).
 */
export function seatedLikeTheProvider(req: PluginAlternateRouteRequest, opts: { readonly frameAspectRatio?: string } = {}): PluginAlternateRouteRequest {
  if (isMagi2Provider(req.model)) return seatedLikeMagi2Route(req, opts.frameAspectRatio)
  if (hasBespokeRoutedBody(req.model)) return seatedLikeBespokeRoute(req, opts.frameAspectRatio)
  const limits = { ...SEEDANCE_2_REF_LIMITS, ...(VIDEO_REF_LIMITS_BY_PROVIDER[req.model] ?? {}) }
  const r = resolveSeedance2Inputs({
    prompt: req.prompt,
    firstFrameUrl: req.firstFrameUrl,
    lastFrameUrl: req.lastFrameUrl,
    refImageUrls: req.referenceImageUrls,
    refVideoUrls: req.referenceVideoUrls,
    refAudioUrls: req.referenceAudioUrls,
    limits,
  })
  const { firstFrameUrl: _f, lastFrameUrl: _l, aspectRatio: _a, ...rest } = req
  // The aspect it is sent at, decided after the seating as the provider decides it.
  const aspectRatio = seedanceSentAspect(req.model, req.aspectRatio, {
    ...(r.firstFrameUrl ? { firstFrameUrl: r.firstFrameUrl } : {}),
    ...(r.lastFrameUrl ? { lastFrameUrl: r.lastFrameUrl } : {}),
    referenceImageCount: r.referenceImageUrls.length,
    referenceVideoCount: r.referenceVideoUrls.length,
  })
  return {
    ...rest,
    prompt: r.promptSuffix ? [req.prompt, r.promptSuffix].filter(Boolean).join("\n\n") : req.prompt,
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    referenceImageUrls: r.referenceImageUrls.map((u, i) => routedAdmissionLink(u, "image", i)),
    referenceVideoUrls: r.referenceVideoUrls,
    referenceAudioUrls: r.referenceAudioUrls.map((u, i) => routedAdmissionLink(u, "audio", i)),
    ...(r.firstFrameUrl ? { firstFrameUrl: routedFrameAdmissionLink(r.firstFrameUrl, "first") } : {}),
    ...(r.lastFrameUrl ? { lastFrameUrl: routedFrameAdmissionLink(r.lastFrameUrl, "last") } : {}),
    // Measured lengths stay index-aligned only while the clip list is unchanged.
    ...(req.referenceVideoDurationsSec && r.referenceVideoUrls.length === req.referenceVideoUrls.length ? { referenceVideoDurationsSec: req.referenceVideoDurationsSec } : {}),
  }
}

/**
 * A MAGI-2 request as its routed send is built, by the very calls the send
 * makes (providers/kie/video.ts `runMagi2`): the default provider's builder
 * with frames seated as references (`buildMagi2Request` with
 * `framesAsReferences` — the route takes no frame, so a wired first or last
 * frame joins the reference images and is named in the prompt), then the
 * route's own request table (`alternateRouteRequestOf`). So what is decided
 * and priced here is what is sent: 1080p always, the snapped whole-second
 * length, the aspect ratio on the six the model takes, no frame. Every image
 * and reference audio clip is asked in the format the send gives it
 * (`routedAdmissionLink`, the decision the send reads too): one the send
 * converts (a WebP frame, an M4A clip) as a stand-in naming its copy's format,
 * so the route never refuses a format the send would have converted; reference
 * videos as they are. A run that names no shape follows its frame's measured
 * shape (`frameAspectRatio`, measured by admission with the send's own call,
 * `probeMagi2FrameAspect`); a run estimate measures nothing and asks the 16:9
 * default — the price does not depend on it.
 */
function seatedLikeMagi2Route(req: PluginAlternateRouteRequest, frameAspectRatio: string | undefined): PluginAlternateRouteRequest {
  const { input } = buildMagi2Request({
    prompt: req.prompt,
    durationSec: pricedOutputDurationSec(req.model, req.durationSec),
    aspectRatio: req.aspectRatio,
    frameAspectRatio,
    startFrameUrl: req.firstFrameUrl,
    endFrameUrl: req.lastFrameUrl,
    referenceImageUrls: req.referenceImageUrls,
    referenceVideoUrls: req.referenceVideoUrls,
    referenceAudioUrls: req.referenceAudioUrls,
    generateAudio: req.generateAudio,
    framesAsReferences: true,
  })
  const sent = alternateRouteRequestOf(input, { jobId: req.jobId, jobType: req.jobType, model: req.model, parent: req.parent })
  // Unreachable while the builder writes only keys the request table maps (held by the parity test).
  if (!sent) throw new Error("magi-2: the routed request has a setting the route cannot carry")
  const { firstFrameUrl: _f, lastFrameUrl: _l, referenceVideoDurationsSec: _d, ...rest } = req
  return {
    ...rest,
    ...sent,
    referenceImageUrls: sent.referenceImageUrls.map((u, i) => routedAdmissionLink(u, "image", i)),
    referenceAudioUrls: sent.referenceAudioUrls.map((u, i) => routedAdmissionLink(u, "audio", i)),
    service: req.service,
    kind: req.kind,
    ...(sent.durationSec !== undefined ? { outputSec: sent.durationSec } : {}),
    // Measured lengths stay index-aligned only while the clip list is unchanged.
    ...(req.referenceVideoDurationsSec && sent.referenceVideoUrls.length === req.referenceVideoUrls.length ? { referenceVideoDurationsSec: req.referenceVideoDurationsSec } : {}),
  }
}

/**
 * The voice track a voiced run synthesises only after admission: its shape (an
 * MP3, one reference audio) is what the route judges and prices, so it stands
 * in for the file the run will send.
 */
export const VOICE_TRACK_STAND_IN = "https://voice-track.invalid/track.mp3"

// ── Bespoke runners: Wan 3.0 and HappyWan, Kling 4.0, Gemini Omni Flash 1.2, Grok Imagine Video 1.5, Muse Video 2.0; MiniMax H3's own body ──

/**
 * Whether `model`'s routed send is built from its own default body: a bespoke
 * runner's (providers/kie/routed-bodies.ts), or MiniMax H3's, which the shared
 * runner builds with its own pure builder (providers/kie/minimax-h3-request.ts)
 * already in the route request's words.
 */
export function hasBespokeRoutedBody(model: string): boolean {
  return model === "kling-4-5-preview" || model === "pixverse-v7" || speaksWan3Request(model) || isKling4RunnerProvider(model) || isGeminiOmniPerSecondProvider(model) || isGrokVideo15Provider(model) || isMinimaxH3Provider(model) || isMuseVideo2Provider(model)
}

/** What the default request carries that the route's request has no field for, read from the job's input when it is known. */
interface BespokeExtras {
  readonly keepOriginalSound?: boolean
  readonly dynamicRange?: string
  /** Muse Video 2.0: the declared ratio nearest its start frame, measured by admission (`probeMuseVideo2FrameAspect`). */
  readonly frameAspectRatio?: string
}

/** The model's lengths on the lane the run takes (the runner snaps to the same list). */
function laneDurations(req: Pick<PluginAlternateRouteRequest, "model" | "jobType">): number[] {
  const lane = req.jobType === "text-to-video" ? KIE_TEXT_TO_VIDEO_MODELS : KIE_VIDEO_MODELS
  return [...(lane[req.model]?.allowedDurations ?? KIE_VIDEO_MODELS[req.model]?.allowedDurations ?? KIE_TEXT_TO_VIDEO_MODELS[req.model]?.allowedDurations ?? [])]
}

/** The length a runner sends for an asked one: its default when none (or 0, or the -1 sentinel) is asked, snapped to the lane's lengths. */
function snappedSec(req: Pick<PluginAlternateRouteRequest, "model" | "jobType" | "durationSec">, fallbackSec: number): number {
  const asked = req.durationSec !== undefined && req.durationSec > 0 ? req.durationSec : fallbackSec
  const allowed = laneDurations(req)
  return allowed.length > 0 ? snapToNearestDuration(asked, allowed) : asked
}

/**
 * The body a bespoke runner builds for `req` (the same pure builder and the
 * same normalizations its runner applies), in the route request's words
 * (routed-bodies.ts); null when the builder refuses the request, undefined for
 * a model with no bespoke runner. `extras` hands the builder what the route's
 * request has no field for, so a setting the route cannot carry shows in the
 * body (and the request table refuses it).
 *
 * Measured here only as the request knows it: Gemini Omni Flash 1.2 asking
 * "auto" beside real frames is sent at its frame's measured shape, asked here
 * as the frame's shape ("adaptive") — the decision and the price are the same.
 */
export function bespokeRoutedBody(req: PluginAlternateRouteRequest, extras: BespokeExtras = {}): Record<string, unknown> | null | undefined {
  const refs = {
    referenceImageUrls: req.referenceImageUrls,
    referenceVideoUrls: req.referenceVideoUrls,
    referenceAudioUrls: req.referenceAudioUrls,
  }
  try {
    if (req.model === "pixverse-v7") {
      const { input } = buildPixverseV7Request(req.prompt, req.durationSec, req.aspectRatio, req.firstFrameUrl, {
        referenceImageUrls: [...refs.referenceImageUrls], referenceVideoUrls: [...refs.referenceVideoUrls],
        referenceAudioUrls: [...refs.referenceAudioUrls], resolution: req.resolution, sound: req.generateAudio,
      })
      return pixverseV7RoutedBody(input)
    }
    if (speaksWan3Request(req.model)) {
      // HappyWan's automatic length is sent as asked (`runWan3` keeps it too).
      const auto = req.durationSec === WAN_3_AUTO_DURATION && supportsAutoVideoDuration(req.model)
      const { input } = buildWan3Request({
        modelKey: req.model,
        prompt: req.prompt,
        durationSec: auto ? WAN_3_AUTO_DURATION : snappedSec(req, WAN_3_DEFAULT_DURATION_SEC),
        resolution: req.resolution,
        aspectRatio: req.aspectRatio,
        firstFrameUrl: req.firstFrameUrl,
        lastFrameUrl: req.lastFrameUrl,
        ...refs,
        ...(req.generateAudio !== undefined ? { audio: { sound: req.generateAudio } } : {}),
        omitSeed: true,
        // A declared task type is built as `runWan3` builds it: HappyWan's extension is
        // sent as one, and so is an edit, which is admitted to the route only where this
        // environment's switch takes it (`routeSwitchableTaskTypes`, @nodaro/render-rules).
        ...(req.referenceTaskType ? { referenceTaskType: req.referenceTaskType } : {}),
        // HDR, as `runWan3` sends it (HappyWan Prime at 4K): the route's request has no
        // field for it, so such a run is never offered to the route (its 4K price id is
        // no routed run's either, `routeResolutions`).
        ...(extras.dynamicRange !== undefined ? { dynamicRange: extras.dynamicRange } : {}),
      })
      return wan3RequestRoutedBody(req.model, input)
    }
    if (req.model === "kling-4-5-preview") return kling45Request(req).routed
    if (isKling4RunnerProvider(req.model)) {
      const { model, input } = buildKling4Request({
        provider: req.model,
        prompt: req.prompt,
        durationSec: snappedSec(req, 5),
        resolution: req.resolution,
        aspectRatio: req.aspectRatio,
        startFrameUrl: req.firstFrameUrl,
        endFrameUrl: req.lastFrameUrl,
        ...refs,
        ...(extras.keepOriginalSound !== undefined ? { keepOriginalSound: extras.keepOriginalSound } : {}),
        ...(extras.dynamicRange !== undefined ? { dynamicRange: extras.dynamicRange } : {}),
      })
      return kling4RoutedBody(model, input)
    }
    if (isGeminiOmniPerSecondProvider(req.model)) {
      const { input } = buildGeminiOmni12RequestWith({
        // The schema refuses an empty prompt; the runner sends its stand-in for one.
        prompt: req.prompt.trim() ? req.prompt : "smooth cinematic motion",
        durationSec: geminiOmni12DurationSec(req.durationSec, laneDurations(req)),
        resolution: geminiOmni12Resolution(req.model, req.resolution),
        aspectRatio: geminiOmni12AsksAuto(req.aspectRatio) ? "auto" : geminiOmni12FixedAspect(req.model, req.aspectRatio),
        startFrameUrl: req.firstFrameUrl,
        endFrameUrl: req.lastFrameUrl,
        referenceImageUrls: req.referenceImageUrls,
        ...(req.referenceVideoUrls[0] ? { sourceVideoUrl: req.referenceVideoUrls[0] } : {}),
      })
      // The runner refuses a second source clip: so does the route's request.
      return req.referenceVideoUrls.length > 1 ? { ...geminiOmni12RoutedBody(input), video_list: req.referenceVideoUrls } : geminiOmni12RoutedBody(input)
    }
    if (isGrokVideo15Provider(req.model)) {
      const { input } = buildGrokVideo15Request({
        prompt: req.prompt,
        durationSec: snappedSec(req, 8),
        resolution: req.resolution,
        aspectRatio: req.aspectRatio,
        startFrameUrl: req.firstFrameUrl,
        endFrameUrl: req.lastFrameUrl,
        inBetweenFrameUrls: req.referenceImageUrls,
      })
      return grokVideo15RoutedBody(input)
    }
    if (isMuseVideo2Provider(req.model)) {
      // A start frame rides as a reference image named in the prompt; an end frame is not sent (`runMuseVideo2`).
      const { input } = buildMuseVideo2Request({
        prompt: req.prompt,
        durationSec: museVideo2DurationSec(req.durationSec, laneDurations(req)),
        aspectRatio: req.aspectRatio,
        frameAspectRatio: extras.frameAspectRatio,
        startFrameUrl: req.firstFrameUrl,
        endFrameUrl: req.lastFrameUrl,
        ...refs,
      })
      return museVideo2RoutedBody(input)
    }
    if (isMinimaxH3Provider(req.model)) {
      // Its three shapes (text, first and last frame, references) come from the one builder the runner uses.
      return buildMinimaxH3Body({
        prompt: req.prompt,
        durationSec: snappedSec(req, MINIMAX_H3_DEFAULT_DURATION_SEC),
        resolution: req.resolution,
        aspectRatio: req.aspectRatio,
        firstFrameUrl: req.firstFrameUrl,
        lastFrameUrl: req.lastFrameUrl,
        ...refs,
      })
    }
  } catch {
    return null
  }
  return undefined
}

/**
 * A bespoke runner's request as its routed send is built, by the calls the
 * send makes: its default body ({@link bespokeRoutedBody}), then the route's
 * own request table (`alternateRouteRequestOf`). Every image and reference
 * audio clip is asked in the format the send gives it (`routedAdmissionLink`).
 * A request the table cannot carry is returned as it came: admission refuses
 * it as a setting the route cannot take (`routedRunCannotCarry`).
 */
function seatedLikeBespokeRoute(req: PluginAlternateRouteRequest, frameAspectRatio?: string): PluginAlternateRouteRequest {
  const body = bespokeRoutedBody(req, frameAspectRatio ? { frameAspectRatio } : {})
  const sent = body ? alternateRouteRequestOf(body, { jobId: req.jobId, jobType: req.jobType, model: req.model, parent: req.parent }) : null
  if (!sent) return req
  const {
    firstFrameUrl: _f, lastFrameUrl: _l, referenceVideoDurationsSec: _d, outputSec: _o, referenceTaskType: _t,
    aspectRatio: _a, durationSec: _s, generateAudio: _g, resolution: _r, keyframes: _k, ...rest
  } = req
  return {
    ...rest,
    ...sent,
    referenceImageUrls: sent.referenceImageUrls.map((u, i) => routedAdmissionLink(u, "image", i)),
    referenceAudioUrls: sent.referenceAudioUrls.map((u, i) => routedAdmissionLink(u, "audio", i)),
    ...(sent.firstFrameUrl ? { firstFrameUrl: routedFrameAdmissionLink(sent.firstFrameUrl, "first") } : {}),
    ...(sent.lastFrameUrl ? { lastFrameUrl: routedFrameAdmissionLink(sent.lastFrameUrl, "last") } : {}),
    ...(sent.keyframes ? { keyframes: sent.keyframes.map((k, i) => ({ url: routedAdmissionLink(k.url, "image", i), atSec: k.atSec })) } : {}),
    service: req.service,
    kind: req.kind,
    // The length asked; an edit's is its source's, read from the measured clip
    // (`adjustedRouteRequest`); an automatic length (HappyWan's -1) names none.
    ...(sent.durationSec !== undefined && sent.durationSec > 0 ? { outputSec: sent.durationSec } : {}),
    // Measured lengths stay index-aligned only while the clip list is unchanged.
    ...(req.referenceVideoDurationsSec && sent.referenceVideoUrls.length === req.referenceVideoUrls.length ? { referenceVideoDurationsSec: req.referenceVideoDurationsSec } : {}),
  }
}

/**
 * Whether a bespoke runner's run of `input` carries a setting the route's
 * request cannot: a wired character (a subject, a minted id), HDR, a reference
 * video's kept sound (Kling 4.0's soundtrack clip), Kling 4.0's voices, a cut
 * of a Gemini Omni source clip, or any other key of its default body the
 * request table does not map (a seed is the host's own `seed-set`). Such a run is never
 * offered to the route (admission's `unsupportedSetting`): it stays on the
 * default route, or is refused where the setting names the route alone.
 * False for every other model.
 */
export function routedRunCannotCarry(args: { jobType: AlternateRouteJobType; model: string; input: Record<string, unknown> }): boolean {
  if (!hasBespokeRoutedBody(args.model)) return false
  const i = args.input
  const characters = Array.isArray(i.characterReferences) ? i.characterReferences : []
  if (characters.length > 0) return true
  if (isGeminiOmniPerSecondProvider(args.model) && (num(i.videoTrimStart) !== undefined || num(i.videoTrimEnd) !== undefined)) return true
  const req = admissionRouteRequest({ jobId: "carry-check", jobType: args.jobType, model: args.model, parent: null, service: args.jobType, input: i })
  const body = bespokeRoutedBody(req, {
    ...(typeof i.keepOriginalSound === "boolean" ? { keepOriginalSound: i.keepOriginalSound } : {}),
    ...(str(i.dynamicRange) ? { dynamicRange: str(i.dynamicRange) } : {}),
  })
  if (!body) return true
  return alternateRouteRequestOf(body, { jobId: "carry-check", jobType: args.jobType, model: args.model, parent: null }) === null
}
