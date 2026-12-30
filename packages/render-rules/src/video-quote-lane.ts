/**
 * The lane a Generate Video node is QUOTED in: the one its run takes, by the
 * run's own rule (`resolveVideoModeForInputs`) over what it starts from
 * (`videoRunStarts`). One reading for every surface that quotes the node or
 * shows the size it renders: the server's estimate, the node's price pill, its
 * settings strip and its panel.
 *
 * And the clip that run makes of what the node stores: its size
 * (`videoRunSize`) and its length (`videoRunLength`), by the rules the request
 * is sent and priced by. Every menu shows these, never the stored value alone
 * and never the first option of a list.
 */
import { pricedVideoSelection, videoToVideoSentResolution } from "@nodaro/shared/credits"
import { isAutoVideoDuration, normalizeVideoRequestParams, VIDEO_DURATION_AUTO, videoRunLevers } from "@nodaro/shared/model-catalog"
import {
  applyDefaultVideoSelection,
  canonicalVideoProvider,
  FRAMES_WITH_REFERENCES_APART_PROVIDERS,
  grokImagineResolution,
  hailuoRender,
  isGrokExtendSourceModel,
  isHailuoSizedProvider,
  isKling3Provider,
  isSeedanceV1Provider,
  isSeedanceVideoEditProvider,
  kling3RenderMode,
  type Kling3Mode,
  normalizeWan27VideoResolution,
  pricesFramesWithReferencesApart,
  resolveVideoModeForInputs,
  resolveVideoProviderForMode,
  seedanceV1RenderResolution,
  sendsFramesWithReferences,
  snapToNearestDuration,
  supportsAutoVideoDuration,
  videoDefaultDurationSec,
  videoDurationCappedAt,
  type VideoRunPictureCounts,
  wanRun,
} from "@nodaro/shared/models"
import { SETTINGS_INPUT_HANDLE } from "@nodaro/shared/nodes"
import { uiResolutionFill } from "@nodaro/shared/video"
import type { FanOutGraphEdge } from "./clip-fan-out"
import type { GraphRuns, VideoRunStart } from "./video-run-start"
import type { VideoStartGraphNode } from "./video-start-outputs"

export type VideoQuoteLane = "image-to-video" | "text-to-video"

/**
 * Whether the node runs from an image or from text. The two are priced apart
 * where a model renders another clip in each (Grok Imagine, Seedance v1, Wan
 * 2.6 and Wan 2.2 Turbo when no size is named, Hailuo 02 Standard always). A
 * start that is not known is quoted as text, the dearer of the two, so a quote
 * is never below the charge.
 */
export function generateVideoQuoteLane(provider: string | undefined, start: VideoRunStart | undefined): VideoQuoteLane {
  return resolveVideoModeForInputs(provider, { hasStartFrame: start === "frame", hasImageRefs: start === "images" })
}

/**
 * Whether the run of a video node on `row` is quoted at the price of one that
 * sends its frames together with reference images, on a model that has one for it
 * (`sendsFramesWithReferences`). Without a row it is asked of all the runs of the
 * node: whether any of them may. Wires that are not known are quoted at the
 * dearer price of the two.
 */
export function quotesFramesWithReferences(
  provider: string | undefined,
  { id, type, data }: { readonly id?: string; readonly type?: string | null; readonly data?: unknown },
  picturesSent: GraphRuns["picturesSent"],
  row?: number,
): boolean {
  if (!pricesFramesWithReferencesApart(provider)) return false
  const sent = picturesSent(id, row)
  if (!sent) return true
  const { frameDelivery } = (data ?? {}) as { readonly frameDelivery?: unknown }
  // A Generate Video on such a model starts from a frame, or its run is refused: one that is charged has a frame, wherever it comes from.
  const framesOf = (frames: number): number => (type === "generate-video" ? Math.max(frames, 1) : frames)
  return sent.some((run) => sendsFramesWithReferences(provider, { ...run, frames: framesOf(run.frames), frameDelivery }))
}

/** Whether a video node may run on a model that charges a run with frames and reference images apart: its own, one of several, or one that a wire names. */
export function mayPriceFramesWithReferences({ data }: { readonly data?: unknown }, wiresIn: readonly FanOutGraphEdge[]): boolean {
  const { provider, providers, fieldMappings } = (data ?? {}) as { readonly provider?: unknown; readonly providers?: unknown; readonly fieldMappings?: Readonly<Record<string, unknown>> | null }
  if (fieldMappings?.provider || wiresIn.some(({ targetHandle }) => targetHandle === "field-provider" || targetHandle === SETTINGS_INPUT_HANDLE)) return true
  return [provider, ...(Array.isArray(providers) ? providers : [])].some((name) => typeof name === "string" && pricesFramesWithReferencesApart(canonicalVideoProvider(name)))
}

/** Tells apart the runs of a video by the models that charge what they send (`sent`, by row) at another price. */
export const framesWithReferencesBy = (video: VideoStartGraphNode, sent: (row: number | undefined) => readonly VideoRunPictureCounts[]) => (row: number | undefined): string =>
  [...FRAMES_WITH_REFERENCES_APART_PROVIDERS].map((provider) => Number(quotesFramesWithReferences(provider, video, () => sent(row)))).join("")

/**
 * The size a run on `lane` renders, and is priced at, when the node names none,
 * for a model whose default differs by lane. Undefined for every other model:
 * its own fill applies (`uiResolutionFill`).
 */
export function laneDefaultResolution(provider: string, lane: VideoQuoteLane): string | undefined {
  if (isSeedanceV1Provider(provider)) return seedanceV1RenderResolution(provider, lane, undefined)
  if (isGrokExtendSourceModel(provider)) return grokImagineResolution(lane, undefined)
  return wanRun(resolveVideoProviderForMode(provider, lane), lane, {})?.resolution
}

/** What a video node stores of its clip's size and length, as its run reads them. */
export interface VideoRunSettings {
  readonly resolution?: unknown
  readonly duration?: unknown
  readonly fps?: unknown
  readonly draft?: unknown
  /** Kling 3.0's quality, which its run reads before the size; `kling3Mode` is the older name of the same setting. */
  readonly mode?: unknown
  readonly kling3Mode?: unknown
}

/** The size each Kling 3.0 quality renders, as the model's own list spells it. */
const KLING_3_SIZES: Readonly<Record<Kling3Mode, string>> = { std: "720P", pro: "1080P", "4K": "4K" }

/** The model a run on `lane` sends the node to: the default one for a node that stores none, the lane's own id of a model that has two. */
const runModelOf = (provider: string | undefined, lane: VideoQuoteLane): string =>
  resolveVideoProviderForMode(applyDefaultVideoSelection({ provider }).provider, lane)

/**
 * The size a run on `lane` renders, and is charged at, for what the node
 * stores: a size the model lists as it is; one it does not list at the size it
 * renders instead; none at the model's default there. Kling 3.0 reads its
 * quality first, so a node set to Pro is 1080P whatever size it stores.
 * Undefined for a model with no size setting.
 */
export function videoRunSize(provider: string | undefined, lane: VideoQuoteLane, node: VideoRunSettings): string | undefined {
  const id = runModelOf(provider, lane)
  const sizes = videoRunLevers(id).resolutions
  if (!sizes?.length) return undefined
  // The request's own reading: any JSON value is read as text there.
  const stored = (node.resolution ?? uiResolutionFill(id)) as string | undefined
  const named = normalizeVideoRequestParams(id, { resolution: stored, draft: node.draft === true }).resolution
  if (isKling3Provider(id)) return KLING_3_SIZES[kling3RenderMode(node.mode ?? node.kling3Mode, named)]
  if (isHailuoSizedProvider(id)) return hailuoRender(id, { resolution: named, textOnly: lane === "text-to-video" }).resolution
  return named ?? laneDefaultResolution(id, lane) ?? pricedVideoSelection({ provider: id }).resolution ?? sizes[0]
}

/**
 * The size a Video to Video run on `provider` renders, and is charged at, for
 * the size the node stores (`v2vResolution`, its one size field for every
 * model): one the model offers as it is, one another model left at the size it
 * renders instead, none at the model's default. An edit on a Seedance or
 * HappyWan model is a clip made from text in the edit's shape, so its size is
 * read as one. Undefined for a model with no size setting.
 */
export function videoEditRunSize(provider: string, node: { readonly v2vResolution?: unknown; readonly draft?: unknown }): string | undefined {
  if (isSeedanceVideoEditProvider(provider)) return videoRunSize(provider, "text-to-video", { resolution: node.v2vResolution, draft: node.draft })
  if (provider === "wan-videoedit") return normalizeWan27VideoResolution(node.v2vResolution)
  if (provider === "happyhorse-edit") return videoToVideoSentResolution(provider, node.v2vResolution)
  return wanRun(provider, "video-to-video", { resolution: node.v2vResolution })?.resolution
}

/**
 * The seconds a run on `lane` renders, and is charged for, for what the node
 * stores: a length the model takes as it is (one stored as text included), any
 * other at the nearest it does take at that size and frame rate, none at the
 * model's own default. Auto stays Auto on a model that takes it: the model
 * picks the length. Undefined for a model with no length setting.
 */
export function videoRunLength(provider: string | undefined, lane: VideoQuoteLane, node: VideoRunSettings): number | undefined {
  const id = runModelOf(provider, lane)
  const lengths = videoRunLevers(id).durations
  if (!lengths?.length) return undefined
  const { duration } = applyDefaultVideoSelection({ provider, duration: node.duration })
  const read = typeof duration === "string" ? parseInt(duration, 10) : duration
  if (isAutoVideoDuration(read) && supportsAutoVideoDuration(id)) return VIDEO_DURATION_AUTO
  const asked = typeof read === "number" && read > 0 ? read : undefined
  const at = { resolution: videoRunSize(provider, lane, node), fps: node.fps }
  return pricedVideoSelection({ provider: id, duration: asked, ...at }).duration
    ?? videoDurationCappedAt(id, snapToNearestDuration(asked ?? videoDefaultDurationSec(id), lengths), at)
}

/**
 * The size a menu shows for the node: the one its run from `start` renders.
 * Where the start is not known (a component being published, or its settings
 * before the published version is read), a
 * stored size a run from a picture renders as named is shown as it is (Hailuo
 * 02 Standard's 512P), and a node that stores none shows its model's default
 * only when it is the same from text and from a picture.
 */
export function videoSizeShown(provider: string | undefined, start: VideoRunStart | undefined, node: VideoRunSettings): string | undefined {
  const size = videoRunSize(provider, generateVideoQuoteLane(provider, start), node)
  if (start !== undefined) return size
  const fromPicture = videoRunSize(provider, "image-to-video", node)
  if (node.resolution == null) return fromPicture === size ? size : undefined
  return fromPicture === node.resolution ? fromPicture : size
}

/**
 * Whether a menu offers `size` on a node whose run starts from `start`: the
 * size a run from there renders as named. Hailuo 02 Standard renders 512P from
 * a picture only. Where the start is not known, a size either run renders is
 * offered.
 */
export function offersVideoSize(provider: string | undefined, start: VideoRunStart | undefined, size: string): boolean {
  return (videoSizeShown(provider, start, { resolution: size }) ?? size) === size
}

/**
 * Whether a menu offers `seconds` on a node whose run is on `lane`: a clip at
 * the node's size and frame rate is made that long. LTX 2.3 Fast renders more
 * than 10 s at 1080p only, Hailuo 2.3 no more than 6 s at 1080P.
 */
export function offersVideoLength(provider: string | undefined, lane: VideoQuoteLane, node: VideoRunSettings, seconds: number): boolean {
  return (videoRunLength(provider, lane, { ...node, duration: seconds }) ?? seconds) === seconds
}

/**
 * What choosing the size `resolution` writes on a video node: the size, and on
 * Kling 3.0 the quality that renders it too, which its run reads first. So the
 * size chosen is the size that runs, whatever quality the node held.
 */
export function videoSizeChoice(provider: string | undefined, resolution: string): { resolution: string; mode?: Kling3Mode } {
  return isKling3Provider(provider) ? { resolution, mode: kling3RenderMode(undefined, resolution) } : { resolution }
}
