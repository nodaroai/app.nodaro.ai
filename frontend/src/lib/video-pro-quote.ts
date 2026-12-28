/**
 * The price of a Generate Video Pro run, asked of the server (`POST
 * /v1/credits/video-pro-estimate`): the run holds a fee, every segment and the
 * stills between them, which no single price row names. The question is a price
 * id like any other, `video-pro-quote:` plus the request as JSON, so one answer
 * serves the node's own Run button, its confirm, the Execute total and a
 * published app's Run button, drawn node or not.
 */
import { GENERATE_VIDEO_PRO_DEFAULT_DURATION_SEC, videoProSeconds } from "@nodaro/render-rules"
import { GVP_DEFAULT_PROVIDER, resolveGvpAnchorWire, supportsExtendRender } from "@nodaro/shared/models"
import type { VideoProEstimateInput } from "@/lib/api"
import type { GenerateVideoProNodeData } from "@/types/nodes"

export const VIDEO_PRO_QUOTE_PREFIX = "video-pro-quote:"

/**
 * What a run of a node with these settings is priced on. A node's own Run and a
 * workflow's run of it differ in two cases. With no model saved, its own Run
 * sends keyframes, a workflow's run the default model's method. With no segment
 * mode saved, a workflow's run is priced without its aspect ratio (`workflowRun`).
 */
function videoProEstimateInput(data: GenerateVideoProNodeData, hasOpeningVideo: boolean, workflowRun: boolean): VideoProEstimateInput {
  const provider = data.provider || GVP_DEFAULT_PROVIDER
  const named = workflowRun ? provider : data.provider
  return {
    provider,
    ...(hasOpeningVideo ? { hasOpeningVideo: true } : {}),
    resolution: data.resolution || "720p",
    duration: videoProSeconds(data.duration) ?? GENERATE_VIDEO_PRO_DEFAULT_DURATION_SEC,
    aspectRatio: data.aspectRatio,
    segmentMode: data.segmentMode,
    preferredSegmentSec: data.preferredSegmentSec,
    segmentDurations: data.segmentDurations,
    sourceSegmentDurations: data.sourceSegmentDurations,
    renderMethod: data.renderMethod === "keyframes" || !supportsExtendRender(named) ? "keyframes" : "extend",
    anchorMode: resolveGvpAnchorWire(data.anchorMode, named),
    contextTailSec: data.contextTailSec,
    planOnly: data.planOnly,
    generateAudio: data.generateAudio,
    ...(workflowRun && !data.segmentMode ? { workflowRun: true } : {}),
  }
}

/** The price id of a run of a node with these settings: its own Run's, or a workflow run's. */
export function videoProQuoteKey(data: GenerateVideoProNodeData, hasOpeningVideo = false, workflowRun = false): string {
  return VIDEO_PRO_QUOTE_PREFIX + JSON.stringify(videoProEstimateInput(data, hasOpeningVideo, workflowRun))
}

export function isVideoProQuoteKey(key: string): boolean {
  return key.startsWith(VIDEO_PRO_QUOTE_PREFIX)
}

/** The request a quote key names, or undefined for any other id. */
export function parseVideoProQuoteKey(key: string): VideoProEstimateInput | undefined {
  if (!isVideoProQuoteKey(key)) return undefined
  try {
    const parsed = JSON.parse(key.slice(VIDEO_PRO_QUOTE_PREFIX.length)) as VideoProEstimateInput
    return parsed && typeof parsed.provider === "string" ? parsed : undefined
  } catch {
    return undefined
  }
}
