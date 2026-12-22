/**
 * Whether a run of a model served only by a route (`routeOnly`, decided
 * 2026-12-21; lib/route-only-models.ts) may be held at all: asked before any
 * credit is held, on every lane that holds under a price id (the run routes'
 * credit guard, a workflow node's reservation, a pipeline stage's job, the
 * internal reserve endpoint). Such a model runs only where
 * its route request carries the run, so a hold its send can only fail is
 * refused here, in words the person can act on:
 *
 *  - a step the model is not run on (a lip sync, an extend, an edit, a
 *    Generate Video Pro segment, a character's or a location's picture, a hold
 *    no route's admission sees: a metered or covered hold, a pre-admitted
 *    run): `step_not_offered`;
 *  - a length no route takes: Auto on a run that is not an edit (no route
 *    takes a generation at Auto length, `offersAutoLengthGeneration`; an
 *    edit's length is its clip's, and an edit whose clip does not fit its
 *    window is not declared as one, so it is refused here too):
 *    `size_or_length`;
 *  - a setting the model offers that its route request has no field for (web
 *    search on, HDR, a GIF): `setting_not_offered`, naming it
 *    (lib/route-only-levers.ts; a setting the model does not offer at all,
 *    another model's left on the node, is dropped at the send instead);
 *  - reference audio with nothing to see, on a model whose route takes none
 *    alone (`audioNeedsVisual`): a voiced run with no picture, whose dialogue
 *    track would be its only reference, or reference audio alone:
 *    `setting_not_offered`, naming it.
 *
 * Pure past its inputs: the caller reads the job (and only for a price id
 * whose head is such a model, `routeOnlyModelOfPriceId`).
 */
import { routeOnlyKindOf, routeOnlyRunsOnJobType } from "@nodaro/render-rules"
import { isAutoVideoDuration } from "@nodaro/shared/model-catalog"
import { getVideoAudioCapability, VIDEO_REF_LIMITS_BY_PROVIDER } from "@nodaro/shared/models"
import { ROUTE_ONLY_IMAGE_KEYS, routeOnlyEntryOf, routeOnlyImageInput, routeOnlyVideoRefusals } from "./route-only-levers.js"
import { RouteCannotTakeRequestError, settingNotOfferedRefusal } from "./video-route-refusal.js"

/** The model a hold's price id runs (its head, as every routed price id names it), when it is one served only by a route. */
export function routeOnlyModelOfPriceId(priceId: unknown): string | undefined {
  if (typeof priceId !== "string" || priceId.length === 0) return undefined
  const head = priceId.split(":")[0]!
  return routeOnlyKindOf(head) !== undefined ? head : undefined
}

/**
 * A hold no route's admission sees: a metered hold, a step a pack covers, a
 * run admitted before its job (a pro segment's), a hold made straight on the
 * credits service (a pipeline stage's job, the internal reserve endpoint).
 */
export type RouteOnlyUnseenHold = "metered" | "covered" | "pre-admitted" | "unadmitted"

/** The refusal of a step a model served only by a route is not run on. */
function stepRefusal(priceId: string, why: string): RouteCannotTakeRequestError {
  return new RouteCannotTakeRequestError(priceId, "step_not_offered", `route-only:${why}`)
}

/**
 * The refusal of a hold under `priceId` for a job of `jobType` with `input`,
 * when `priceId` runs a model served only by a route and the run can only
 * fail; null otherwise (any other price id, or a run its route request
 * carries). `unseen`: the hold is one no route's admission sees.
 */
export function routeOnlyHoldRefusal(args: {
  priceId: string
  jobType: string | undefined
  input: Readonly<Record<string, unknown>> | undefined
  unseen?: RouteOnlyUnseenHold
  /** What the send carries to hear and to see, where the caller knows it by its wiring rather than its URLs (a workflow estimate's node); otherwise read from `input`. */
  media?: RouteOnlySendMedia
}): RouteCannotTakeRequestError | null {
  const model = routeOnlyModelOfPriceId(args.priceId)
  if (!model) return null
  if (args.unseen) return stepRefusal(args.priceId, `${args.unseen}-hold`)
  if (!routeOnlyRunsOnJobType(model, args.jobType)) return stepRefusal(args.priceId, `job-type:${args.jobType ?? "unknown"}`)
  const entry = routeOnlyEntryOf(model)
  if (!entry) return stepRefusal(args.priceId, "no-entry")
  const input = args.input ?? {}
  if (routeOnlyKindOf(model) === "video") {
    // A voiced run's send carries its dialogue track as reference audio (providers/route-only):
    // only a model that takes the track that way is voiced on its route.
    if (args.jobType === "voiced-video" && getVideoAudioCapability(model).mode !== "audio_driven") {
      return stepRefusal(args.priceId, "voiced-not-audio-driven")
    }
    // No route takes a generation at Auto length (`offersAutoLengthGeneration`): only an edit, whose length is its clip's.
    if (isAutoVideoDuration(input.duration) && input.referenceTaskType !== "edit") {
      return new RouteCannotTakeRequestError(args.priceId, "size_or_length", "route-only:auto-length")
    }
    const refused = routeOnlyVideoRefusals(entry, input)
    if (refused[0]) return settingNotOfferedRefusal(args.priceId, refused[0].label, `route-only:setting:${refused[0].key}`)
    const audioAlone = audioWithNothingToSee(model, args.jobType, args.media ?? sendMediaOf(args.jobType, input))
    return audioAlone ? settingNotOfferedRefusal(args.priceId, audioAlone, "route-only:audio-alone") : null
  }
  const refused = routeOnlyImageInput(entry, input).refused[0]
  if (!refused) return null
  // A picture to edit or a mask makes the run an edit, a step of its own.
  if (IMAGE_MEDIA_KEYS.has(refused.key)) return stepRefusal(args.priceId, `media:${refused.key}`)
  return settingNotOfferedRefusal(args.priceId, refused.label, `route-only:setting:${refused.key}`)
}

/** Whether a video run's send carries reference audio, and anything to see (a frame, a reference image or a clip). */
export interface RouteOnlySendMedia {
  readonly audio: boolean
  readonly visual: boolean
}

const sentUrls = (v: unknown): number => (Array.isArray(v) ? v.filter((u) => typeof u === "string" && u.length > 0).length : 0)
const sentUrl = (v: unknown): boolean => typeof v === "string" && v.length > 0

/**
 * What a video job's send carries, read from its input. A voiced run's send
 * carries its dialogue track as its reference audio, its start frame and its
 * reference images and clips, never an end frame (workers/handlers/video-ai.ts);
 * any other run's send carries its frames too, an end frame alone joining the
 * reference images once any reference is sent (`resolveSeedance2Inputs`).
 * Blank entries are not sent.
 */
function sendMediaOf(jobType: string | undefined, input: Readonly<Record<string, unknown>>): RouteOnlySendMedia {
  const voiced = jobType === "voiced-video"
  return {
    audio: voiced || sentUrls(input.referenceAudioUrls) > 0,
    visual: sentUrl(input.imageUrl) || (!voiced && sentUrl(input.endFrameUrl)) || sentUrls(input.referenceImageUrls) > 0 || sentUrls(input.referenceVideoUrls) > 0,
  }
}

/**
 * The setting to name when `model`'s route takes no reference audio alone
 * (`audioNeedsVisual`) and the send would carry audio with nothing to see;
 * undefined otherwise.
 */
function audioWithNothingToSee(model: string, jobType: string | undefined, media: RouteOnlySendMedia): string | undefined {
  if (!VIDEO_REF_LIMITS_BY_PROVIDER[model]?.audioNeedsVisual || !media.audio || media.visual) return undefined
  return jobType === "voiced-video" ? "Dialogue with no picture" : "Reference audio with no picture or video"
}

/** The image inputs that make a run an edit (lib/route-only-levers.ts `media`). */
const IMAGE_MEDIA_KEYS: ReadonlySet<string> = new Set(ROUTE_ONLY_IMAGE_KEYS.filter((k) => k.rule.kind === "media").map((k) => k.input))
