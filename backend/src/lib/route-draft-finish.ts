/**
 * A finish of a draft the alternate route made, as the route is asked about
 * it: ONE request shape and ONE reading of "the route does not finish its
 * drafts at this size", for the admission that refuses such a finish by name
 * before anything is held (ee/billing/video-route-admission.ts) and for the
 * editor's availability answer, which withholds that size where this
 * deployment's drafts are made on the route (routes/surface-availability.ts,
 * decided 2026-12-22).
 */
import { SEEDANCE_DRAFT_FINALIZE_RESOLUTION, type SeedanceDraftFinalizeSize } from "@nodaro/shared/model-catalog"
import type { PluginAlternateRouteRequest, PluginAlternateRoutesService } from "./private-plugins/types.js"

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
