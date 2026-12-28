import { estimateLoopTrimAddonCredits } from "@nodaro/shared/credits"
import { videoRunDurationSec, videoRunReferenceInputsOf, type VideoRunReferenceInputs } from "@nodaro/shared/models"

/**
 * The Loop Trim a request asks for: its `loopTrim`, else what its older on/off
 * switch means (`autoLoopTrim`: 8 frames, precise). One reading for the price,
 * the run and a recovered run, whose charge gives back a trim it never got.
 */
export function loopTrimOf<T extends { enabled?: boolean }>(
  request: { loopTrim?: T; autoLoopTrim?: boolean },
): T | { enabled: true; framesToTest: 8; quality: "precise" } | { enabled: false } | undefined {
  if (request.autoLoopTrim === undefined) return request.loopTrim
  return request.loopTrim ?? (request.autoLoopTrim ? { enabled: true, framesToTest: 8, quality: "precise" } : { enabled: false })
}

/**
 * The Loop Trim add-on for ONE image-to-video run, sized on the seconds the
 * model RENDERS (the catalog funnel: its own default when unset, the nearest
 * legal length when off-ladder, its ceiling for Auto). The route's reservation,
 * the worker's settlement and the stale-job reconcile all call this, so the
 * credits held, charged and refunded for a trim can never disagree.
 *
 * `referenceRun`: what the run sends as references. A model that renders a
 * reference run at one length whatever length is asked (catalog
 * `referenceRunDurationSec`, VEO 3.1 Lite: 8 s) is sized on that length, the
 * clip the trim works on (decided 2026-12-25). Required, so no caller sizes a
 * trim without saying what its run sends.
 */
export function loopTrimAddonCreditsFor(
  loopTrim: { enabled?: boolean; framesToTest?: number } | undefined,
  provider: string,
  duration: number | string | undefined,
  referenceRun: VideoRunReferenceInputs,
): number {
  return estimateLoopTrimAddonCredits(loopTrim, videoRunDurationSec(provider, duration, referenceRun))
}

/** The routed workflow hold includes only the add-ons its actual worker will run.
 * The DAG produces ordinary text/image video jobs. A voiced worker payload
 * carries its precomputed speech amount from the dispatching route. */
export function routedWorkflowVideoAddonBase(jobType: string, payload: Record<string, unknown>): number {
  if (jobType !== "image-to-video" && jobType !== "voiced-video") return 0
  const trim = payload.loopTrim as { enabled?: boolean; framesToTest?: number } | undefined
  const loop = trim?.enabled && typeof payload.provider === "string"
    ? loopTrimAddonCreditsFor(trim, payload.provider, payload.duration as number | string | undefined, videoRunReferenceInputsOf(payload, "image-to-video")) : 0
  const voiced = jobType === "voiced-video" && typeof payload.voicedAudioAddon === "number" && Number.isFinite(payload.voicedAudioAddon)
    ? Math.max(0, payload.voicedAudioAddon) : 0
  return loop + voiced
}
