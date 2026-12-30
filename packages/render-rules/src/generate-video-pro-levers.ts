/**
 * What a Generate Video Pro run is priced on, read off the node's data as a
 * workflow run sends it: a run started in the editor reads its price from the same
 * levers, so neither can read a setting, or its default, another way.
 */
import { GVP_DEFAULT_PROVIDER, resolveGvpAnchorWire, supportsExtendRender } from "@nodaro/shared/models"
import { GENERATE_VIDEO_PRO_DEFAULT_DURATION_SEC, videoProSeconds } from "./generated-video-length"

type Fields = Readonly<Record<string, unknown>>

/** The size a Generate Video Pro run that names none renders at. */
const GENERATE_VIDEO_PRO_DEFAULT_RESOLUTION = "720p"

const segmentModeOf = (value: unknown): "short" | "long" | "max" | undefined =>
  value === "short" || value === "long" || value === "max" ? value : undefined

/** The levers of a Generate Video Pro node its price reads, as the run's payload carries them. */
export function generateVideoProLevers(data: Fields) {
  const provider = (data.provider as string | undefined) ?? GVP_DEFAULT_PROVIDER
  return {
    provider,
    duration: videoProSeconds(data.duration),
    aspectRatio: (data.aspectRatio as string | undefined) ?? "adaptive",
    resolution: (data.resolution as string | undefined) ?? GENERATE_VIDEO_PRO_DEFAULT_RESOLUTION,
    generateAudio: data.generateAudio as boolean | undefined,
    planOnly: data.planOnly === true ? true : undefined,
    contextTailSec: typeof data.contextTailSec === "number" ? data.contextTailSec : undefined,
    segmentMode: segmentModeOf(data.segmentMode),
    sourceSegmentDurations: Array.isArray(data.sourceSegmentDurations) ? data.sourceSegmentDurations : undefined,
    preferredSegmentSec: typeof data.preferredSegmentSec === "number" ? data.preferredSegmentSec : undefined,
    // EXPLICIT scene-aligned durations (2026-08-03) — passed VERBATIM; the
    // reserve (node-executor override) and the plugin route both validate
    // the same array, so quote/reserve/plan cannot drift. Non-number
    // entries are left for the money-side validator to reject loudly.
    segmentDurations:
      Array.isArray(data.segmentDurations) && data.segmentDurations.length > 0
        ? (data.segmentDurations as number[])
        : undefined,
    // Render method (2026-08-03): only the "keyframes" opt-in rides the
    // wire — absent/"extend" emits undefined (dropped by JSON
    // serialization), keeping pre-renderMethod payloads byte-identical.
    // COERCE, don't fail (2026-08-05): `renderMethod` defaults to "extend",
    // but extend sends the previous segment's tail as a reference VIDEO,
    // which only the r2v family accepts — pricing refuses the combination
    // rather than reserve credits for a run that cannot render. A provider
    // that cannot extend has exactly ONE method available, so it resolves
    // to it here, at the single point where node data becomes the wire
    // payload. Without this, every workflow using a provider blessed on
    // 2026-08-05 fails on first run unless its panel happened to be opened
    // (the editor's fail-safe snap) — imported workflows and API callers
    // had no such chance.
    renderMethod: data.renderMethod === "keyframes" || !supportsExtendRender(provider) ? "keyframes" as const : undefined,
    // ANCHOR MODE — how much a keyframes run pins its shots to
    // pre-generated stills. Goes through the SAME shared resolver the
    // canvas Run path uses, so a workflow run and the Run button request
    // the identical mode. "auto"/absent → undefined (dropped by JSON
    // serialization), keeping pre-anchorMode payloads byte-identical.
    anchorMode: resolveGvpAnchorWire(typeof data.anchorMode === "string" ? data.anchorMode : undefined, provider),
  }
}

/** What `computeGenerateVideoProPricing` is asked for a Generate Video Pro payload (or the levers it carries). */
export function generateVideoProPricingArgs(payload: Fields) {
  const segmentMode = segmentModeOf(payload.segmentMode)
  return {
    provider: String(payload.provider ?? GVP_DEFAULT_PROVIDER),
    resolution: String(payload.resolution ?? GENERATE_VIDEO_PRO_DEFAULT_RESOLUTION),
    durationSec: Number(payload.duration ?? GENERATE_VIDEO_PRO_DEFAULT_DURATION_SEC),
    // Context-tail override (helper clamps to [2,5]; undefined → default 2).
    ...(typeof payload.contextTailSec === "number" ? { tailSec: payload.contextTailSec } : {}),
    // Segment levers (2026-08-03): the DAG path must forward BOTH, or its
    // reserve diverges from the plugin route's for the same payload
    // (preferredSegmentSec was silently dropped here before — levered DAG
    // runs over-reserved at the maxSeg padding).
    ...(segmentMode ? { segmentMode } : {}),
    ...(Array.isArray(payload.sourceSegmentDurations) ? { sourceSegmentDurations: payload.sourceSegmentDurations as number[] } : {}),
    ...(payload.segmentMode ? { aspectRatio: typeof payload.aspectRatio === "string" && payload.aspectRatio !== "adaptive" ? payload.aspectRatio : "16:9", ...(payload.anchorMode === "none" ? { anchorsSeeded: true } : {}) } : {}),
    ...(typeof payload.preferredSegmentSec === "number" ? { preferredSegmentSec: payload.preferredSegmentSec } : {}),
    ...(Array.isArray(payload.segmentDurations) && payload.segmentDurations.length > 0
      ? { segmentDurations: payload.segmentDurations as number[] }
      : {}),
    // Render method (2026-08-03): only the "keyframes" opt-in is forwarded —
    // absent/"extend" must leave the pricing args (and thus the reserve)
    // byte-identical to pre-renderMethod runs.
    ...(payload.renderMethod === "keyframes" ? { renderMethod: "keyframes" as const } : {}),
    // The audio the run sends each segment: each is priced at the audio its
    // model renders from it (gvpSegmentAudio).
    ...(typeof payload.generateAudio === "boolean" ? { generateAudio: payload.generateAudio } : {}),
  }
}
