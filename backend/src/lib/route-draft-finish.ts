/**
 * A finish of a draft the alternate route made, as the route is asked about
 * it: ONE request shape and ONE reading of "the route does not finish its
 * drafts at this size", for the admission that refuses such a finish by name
 * before anything is held (ee/billing/video-route-admission.ts) and for the
 * editor's availability answer, which withholds that size where this
 * deployment's drafts are made on the route (routes/surface-availability.ts,
 * decided 2026-12-22). Where the route finishes at a size only drafts up to
 * some length, that length is read from the same answer at each length a
 * finish is sent with, and named by the refusal and the availability answer
 * alike (decided 2026-12-23).
 */
import {
  SEEDANCE_DRAFT_FINALIZE_MAX_SEC,
  SEEDANCE_DRAFT_FINALIZE_MIN_SEC,
  SEEDANCE_DRAFT_FINALIZE_RESOLUTION,
  type SeedanceDraftFinalizeSize,
} from "@nodaro/shared/model-catalog"
import type { PluginAlternateRouteRequest, PluginAlternateRoutesService } from "./private-plugins/types.js"
import { draftFinishTooLongRefusal, hiddenChoiceRefusal, type RouteCannotTakeRequestError } from "./video-route-refusal.js"

/** What a finish request is made of: the job, the draft it finishes on the route, and the size. */
export interface DraftFinishAsk {
  readonly jobId: string
  readonly model: string
  readonly parent: PluginAlternateRouteRequest["parent"]
  readonly service: string
  /** The draft's task on the route. */
  readonly draftRouteTaskRef: string
  /** The route the draft was made on, where it is known. */
  readonly draftRouteId?: string
  readonly size: SeedanceDraftFinalizeSize
  /** The draft's own output length, in seconds. */
  readonly outputSec: number
  /** The draft's reference clips, beside their lengths (index-aligned). */
  readonly references?: { readonly referenceVideoUrls: readonly string[]; readonly referenceVideoDurationsSec: readonly number[] }
}

/** The request the route is started (and asked) with for a draft's finish. */
export function draftFinishRequest(ask: DraftFinishAsk): PluginAlternateRouteRequest {
  return {
    jobId: ask.jobId,
    jobType: "video-upscale",
    model: ask.model,
    parent: ask.parent,
    service: ask.service,
    kind: "draft-finalize",
    draftRouteTaskRef: ask.draftRouteTaskRef,
    ...(ask.draftRouteId ? { draftRouteId: ask.draftRouteId } : {}),
    prompt: "",
    draft: false,
    resolution: ask.size,
    referenceImageUrls: [],
    referenceVideoUrls: [...(ask.references?.referenceVideoUrls ?? [])],
    referenceAudioUrls: [],
    outputSec: ask.outputSec,
    ...(ask.references ? { referenceVideoDurationsSec: [...ask.references.referenceVideoDurationsSec] } : {}),
  }
}

/**
 * Whether the route does not finish its drafts at the request's size while it
 * does finish them at 1080p: the size is a choice not offered, refused before
 * anything is held. False at 1080p itself, and for a route that takes no
 * finish at all (the same request at 1080p refused too), which keeps its own
 * refusal. `accepts` is a local capability check: no task is started.
 */
export function routeRefusesFinishSize(service: Pick<PluginAlternateRoutesService, "accepts">, request: PluginAlternateRouteRequest): boolean {
  return request.resolution !== SEEDANCE_DRAFT_FINALIZE_RESOLUTION &&
    !service.accepts(request) &&
    !!service.accepts({ ...request, resolution: SEEDANCE_DRAFT_FINALIZE_RESOLUTION })
}

/**
 * The longest draft the route finishes at the request's size (decided
 * 2026-12-23), read from the route's own `accepts` (the reading admission
 * refuses by, so the two cannot disagree): the request asked again at each
 * whole-second length a finish is sent with (`SEEDANCE_DRAFT_FINALIZE_MIN_SEC`
 * to `_MAX_SEC`, the lengths `seedanceDraftFinalizeBillableSec` lands on).
 *
 *   - `undefined`: the route refuses the size at no length it finishes at 1080p
 *     (a route that finishes every draft at the size, or takes no finish at all);
 *   - `"never"`: refused already at the shortest length it finishes at 1080p;
 *   - a number: the last length before the first one refused. A length the
 *     route does not finish even at 1080p says nothing about the size and is
 *     passed over; a size taken again past a refused length is not offered (the
 *     limit stops at the first refusal), so nothing is offered that is refused.
 *
 * Pure and synchronous: `accepts` is a local capability check, no task is started.
 */
export function routeFinishLongestSec(service: Pick<PluginAlternateRoutesService, "accepts">, request: PluginAlternateRouteRequest): number | "never" | undefined {
  let longest: number | undefined
  for (let sec = SEEDANCE_DRAFT_FINALIZE_MIN_SEC; sec <= SEEDANCE_DRAFT_FINALIZE_MAX_SEC; sec++) {
    const atLength = { ...request, outputSec: sec }
    if (routeRefusesFinishSize(service, atLength)) return longest ?? "never"
    if (service.accepts(atLength)) longest = sec
  }
  return undefined
}

/**
 * The route's refusal codes (`explain`) for a finish size it does not take,
 * each with the refusal the platform says it with: the code is never shown.
 * Any other code (or none) is the size refused as a choice not offered.
 */
const FINISH_SIZE_REFUSALS: Readonly<Record<string, (priceId: string, service: Pick<PluginAlternateRoutesService, "accepts">, request: PluginAlternateRouteRequest) => RouteCannotTakeRequestError | undefined>> = {
  // A 4K finish of a draft longer than the route finishes at 4K: said with the longest it does.
  "finalize-4k-draft-too-long": (priceId, service, request) => {
    const longest = routeFinishLongestSec(service, request)
    return typeof longest === "number" && request.outputSec !== undefined && request.outputSec > longest
      ? draftFinishTooLongRefusal(priceId, request.resolution ?? SEEDANCE_DRAFT_FINALIZE_RESOLUTION, longest)
      : undefined
  },
}

/**
 * The refusal of a finish the route does not take at the request's size while
 * it does at 1080p (`routeRefusesFinishSize`), or null when it is not one: the
 * size as a choice not offered (`choice_not_offered`, naming it), said in the
 * words of the route's reason where the platform has them — a 4K finish of a
 * draft over the longest the route finishes at 4K names that length.
 */
export function routeFinishSizeRefusal(
  service: Pick<PluginAlternateRoutesService, "accepts" | "explain">,
  request: PluginAlternateRouteRequest,
  priceId: string,
): RouteCannotTakeRequestError | null {
  if (!routeRefusesFinishSize(service, request)) return null
  const code = explainOf(service, request)
  const said = code ? FINISH_SIZE_REFUSALS[code]?.(priceId, service, request) : undefined
  return said ?? hiddenChoiceRefusal(priceId, { setting: "resolution", value: request.resolution ?? SEEDANCE_DRAFT_FINALIZE_RESOLUTION })
}

/** The route's reason for refusing `request`; undefined when it gives none (an older route) or its answer throws. */
function explainOf(service: Pick<PluginAlternateRoutesService, "explain">, request: PluginAlternateRouteRequest): string | undefined {
  try {
    const code = service.explain?.(request)
    return typeof code === "string" && code !== "" ? code : undefined
  } catch {
    return undefined
  }
}
