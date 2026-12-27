/**
 * The lane a Generate Video node is QUOTED in: the one its run takes, read from
 * its wires by the run's own rule (`resolveVideoModeForInputs`). One reading for
 * every surface that quotes the node or shows the size it renders: the server's
 * estimate, the node's price pill, its settings strip and its panel.
 */
import {
  grokImagineResolution,
  isGrokExtendSourceModel,
  isSeedanceV1Provider,
  resolveVideoModeForInputs,
  seedanceV1RenderResolution,
} from "./model-constants.js"
import type { WiredVideoStart } from "./node-refs.js"

export type VideoQuoteLane = "image-to-video" | "text-to-video"

/**
 * From its wires, whether the node runs from an image or from text. The two are
 * priced apart where a model renders another clip in each (Grok Imagine and
 * Seedance v1 when no size is named, Hailuo 02 Standard always). Wires that are
 * not known are quoted as text, the dearer of the two, so a quote is never
 * below the charge.
 */
export function generateVideoQuoteLane(provider: string | undefined, start: WiredVideoStart | undefined): VideoQuoteLane {
  return resolveVideoModeForInputs(provider, { hasStartFrame: start === "frame", hasImageRefs: start === "images" })
}

/**
 * The size a run on `lane` renders, and is priced at, when the node names none,
 * for a model whose default differs by lane. Undefined for every other model:
 * its own fill applies (`uiResolutionFill`).
 */
export function laneDefaultResolution(provider: string, lane: VideoQuoteLane): string | undefined {
  if (isSeedanceV1Provider(provider)) return seedanceV1RenderResolution(provider, lane, undefined)
  if (isGrokExtendSourceModel(provider)) return grokImagineResolution(lane, undefined)
  return undefined
}
