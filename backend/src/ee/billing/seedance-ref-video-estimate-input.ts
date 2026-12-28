import {
  applyDefaultVideoSelection,
  audioSoundtrackActive,
  audioSoundtrackClipSec,
  billsReferenceVideoSeconds,
  isSeedanceVideoEditProvider,
  videoToVideoProviderOf,
  pricedOutputDurationSec,
  SEEDANCE_VIDEO_EDIT_TASK_TYPE,
} from "@nodaro/shared/models"
import {
  referenceModalityForHandle,
} from "@nodaro/shared/workflow"
import {
  VIDEO_DURATION_AUTO,
} from "@nodaro/shared/model-catalog"
import {
  withWiredSettings,
} from "@nodaro/shared/nodes"
import { videoCharacterClipsBilledAsReferenceVideo, wiredCharacterSubjectClips } from "@nodaro/shared/video"
import { routedRunBillsReferenceVideoSeconds } from "@nodaro/render-rules"
import { videoNodeAsRun } from "../../lib/video-run-levers.js"
import type { ChargedPriceTable, EstimateEdge, EstimateNode } from "./credits.js"
import { knownClipUrl } from "./upload-clip-lengths.js"

/**
 * How the server's workflow estimates read a node's reference clips: which
 * request a reference-video run makes, which upstream nodes are its clips,
 * and which of their lengths the estimate knows. Only the reading — the
 * pricing of it lives in `seedance-ref-video-estimate.ts`.
 *
 * A leaf of the price table on purpose: it imports nothing from `credits.ts`
 * but types, so a module the price table loads (`routed-estimate-inputs.ts`)
 * reads a node's clips without importing the price table back.
 */

const VIDEO_GENERATION_TYPES = new Set(["generate-video", "image-to-video", "text-to-video"])

export interface RefVideoEstimateRequest {
  provider: string
  resolution?: string
  duration?: number | string
  draft: boolean
  /**
   * The reference task type the run's payload requests, as the workflow
   * builder sets it (`payload-builder.ts`): a generation node's payload
   * requests the node's own setting as stored, and Video to Video's Seedance
   * edit lane requests `edit` (its request is already in the edit's shape, so
   * that declaration moves nothing priced). Unvalidated: the quote declares it
   * on the clips by the run's own rule and prices the length the run is sent
   * at, with the resolved type sizing the hold.
   */
  referenceTaskType: unknown
  /** One entry per clip wire: the upstream node, when the estimate has it. */
  clipSources: ReadonlyArray<EstimateNode | undefined>
  /**
   * Kling 4.0 audio soundtrack (`audioSoundtrackActive`): the first audio clip
   * goes as one more reference video, as long as the audio within [2 s, the
   * output] — `source` is its upstream node, when the estimate has it.
   */
  soundtrack?: { readonly source: EstimateNode | undefined }
  /** The node's trim of its source clip (Gemini Omni Video and Flash 1.2: it decides what is billed). */
  videoTrim: { start: unknown; end: unknown }
}

/**
 * Which price a reading of a node's reference clips is for:
 *  - `default`: the model's own price — read only where it follows reference
 *    clips (`billsReferenceVideoSeconds`);
 *  - `routed`: a routed run's price — read too where the model's ROUTED run
 *    bills its clips (`routedRunBillsReferenceVideoSeconds`, the shared
 *    routable list; not MAGI-2, whose route bills its output only).
 */
export type RefVideoPricing = "default" | "routed"

/** `node` as its run reads it: the settings other nodes give it, and the model it runs on. */
const asRun = (node: EstimateNode, nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge> | undefined): EstimateNode =>
  videoNodeAsRun(withWiredSettings(node, nodes, edges) as EstimateNode)

/** The request `node` (already as its run reads it, {@link asRun}) makes, or undefined when its price (`pricing`) does not follow reference clips. */
function refVideoEstimateRequest(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  pricing: RefVideoPricing,
): RefVideoEstimateRequest | undefined {
  const isGeneration = VIDEO_GENERATION_TYPES.has(node.type)
  if (!isGeneration && node.type !== "video-to-video") return undefined
  // Video to Video's edit lane always sends exactly one clip, its source — so
  // an estimate without the wiring still knows it is a reference-video run
  // (one unknown clip). A generation's reference clips are a graph fact only.
  const clipEdges = edges && node.id
    ? edges.filter((e) => e.target === node.id && (
      isGeneration ? referenceModalityForHandle(e.targetHandle) === "video" : e.targetHandle === "video"
    ))
    : []
  const clipSourceIds: Array<string | undefined> = clipEdges.length > 0
    ? clipEdges.map((e) => e.source)
    : isGeneration ? [] : [undefined]
  const data = node.data ?? {}
  const audioEdges = isGeneration && edges && node.id
    ? edges.filter((e) => e.target === node.id && referenceModalityForHandle(e.targetHandle) === "audio")
    : []
  const selectedProvider = applyDefaultVideoSelection({ provider: data.provider as string | undefined, duration: data.duration as number | string | undefined }).provider
  const soundtrack = isGeneration && audioSoundtrackActive({
    provider: selectedProvider,
    audioSoundtrack: typeof data.audioSoundtrack === "boolean" ? data.audioSoundtrack : undefined,
    audioRefCount: audioEdges.length,
  })
  // Video subjects: a wired Character's own clip rides as one more reference
  // video (`seatCharacterVideos`), priced as one only on a model that bills it
  // as reference video (none today).
  const subjectClips = node.type === "generate-video" ? characterSubjectClipSources(node, nodes, edges, selectedProvider, clipEdges.map((e) => e.source)) : []
  // On Kling 4.0 and Flash a video subject is priced like an image subject
  // (decided 2026-11-14): a wired clip that is also a character's clip goes to
  // the model as the character only, so it leaves the price.
  const pricedSourceIds = clipSourceIds.filter((id) => !unpricedWiredClip(node, nodes, edges, id))
  if (pricedSourceIds.length === 0 && !soundtrack && subjectClips.length === 0) return undefined
  let provider: string
  let resolution: string | undefined
  let duration: number | string | undefined
  let referenceTaskType: RefVideoEstimateRequest["referenceTaskType"]
  if (isGeneration) {
    const sel = applyDefaultVideoSelection({ provider: data.provider as string | undefined, duration: data.duration as number | string | undefined })
    provider = sel.provider
    resolution = data.resolution as string | undefined
    duration = sel.duration
    referenceTaskType = data.referenceTaskType
  } else {
    // A node that stores no model runs the default (Seedance 2.5 edit).
    provider = videoToVideoProviderOf(data.provider)
    if (!isSeedanceVideoEditProvider(provider)) return undefined
    resolution = data.v2vResolution as string | undefined
    duration = VIDEO_DURATION_AUTO
    referenceTaskType = SEEDANCE_VIDEO_EDIT_TASK_TYPE
  }
  if (!billsReferenceVideoSeconds(provider) && !(pricing === "routed" && routedRunBillsReferenceVideoSeconds(provider))) return undefined
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return {
    provider, resolution, duration, draft: data.draft === true, referenceTaskType,
    videoTrim: { start: data.videoTrimStart, end: data.videoTrimEnd },
    clipSources: [...pricedSourceIds.map((id) => (id === undefined ? undefined : byId.get(id))), ...subjectClips],
    ...(soundtrack ? { soundtrack: { source: byId.get(audioEdges[0]!.source) } } : {}),
  }
}

/**
 * The clips a Generate Video run sends as its characters' video subjects on
 * `provider` (`wiredCharacterSubjectClips`: Kling 4.0 / Flash only, a character
 * that gives an image, the run's first `characters` of them), each as the
 * upload it is — a file the run sends as it is, so the pre-pass probes it —
 * keyed by its Character node (an app input the user replaces stays the worst
 * case). A clip that is also one of the wired clips (an upload's file, or a
 * generation's current result) is that seat, not one more, as the run seats it
 * (`seatCharacterVideos`). Only Generate Video carries video subjects: the
 * older Image to Video / Text to Video nodes never do (decided 2026-11-13).
 */
function characterSubjectClipSources(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  provider: string,
  wiredSourceIds: ReadonlyArray<string | undefined>,
): EstimateNode[] {
  if (!node.id || !edges) return []
  // Priced as reference video only where the model bills a video subject as one
  // (`videoCharactersBillAsReferenceVideo`, set on no model today); on Kling 4.0
  // and Flash it is priced like an image subject (decided 2026-11-14), so it
  // moves no price here.
  if (!videoCharacterClipsBilledAsReferenceVideo(provider)) return []
  const graphNodes = nodes.flatMap((n) => (n.id === undefined ? [] : [{ ...n, id: n.id }]))
  const graphEdges = edges.flatMap((e) => (e.source === undefined ? [] : [{ ...e, source: e.source }]))
  const clips = wiredCharacterSubjectClips(node.id, graphNodes, graphEdges, provider)
  if (clips.length === 0) return []
  const byId = new Map(graphNodes.map((n) => [n.id, n]))
  const wiredUrls = new Set(wiredSourceIds.flatMap((id) => {
    const source = id === undefined ? undefined : byId.get(id)
    const url = knownClipUrl(source) ?? activeResultUrl(source?.data)
    return typeof url === "string" && url ? [url.trim()] : []
  }))
  const owner = (url: string) =>
    graphNodes.find((n) => n.type === "character" && String((n.data as { subjectVideoUrl?: unknown } | undefined)?.subjectVideoUrl ?? "").trim() === url)?.id
  return clips
    .filter((url) => !wiredUrls.has(url))
    .map((url) => ({ id: owner(url), type: "upload-video", data: { url } }))
}

/**
 * Whether the wired clip from `sourceId` leaves `node`'s price: on a Generate
 * Video model that takes video subjects but does not bill them as reference
 * video (Kling 4.0 and Flash, decided 2026-11-14), a wired clip that is also one
 * of the run's character clips (`wiredCharacterSubjectClips`) goes to the
 * model as the character only. Read by this estimate and by the static
 * estimate's `-ref` decision (`videoRefWired` in credits.ts), so the two agree.
 */
export function unpricedWiredClip(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  sourceId: string | undefined,
): boolean {
  if (node.type !== "generate-video" || !node.id || !edges || sourceId === undefined) return false
  const data = node.data ?? {}
  const provider = applyDefaultVideoSelection({ provider: data.provider as string | undefined, duration: data.duration as number | string | undefined }).provider
  if (videoCharacterClipsBilledAsReferenceVideo(provider)) return false
  const source = nodes.find((n) => n.id === sourceId)
  const url = knownClipUrl(source) ?? activeResultUrl(source?.data)
  if (!url) return false
  const graphNodes = nodes.flatMap((n) => (n.id === undefined ? [] : [{ ...n, id: n.id }]))
  const graphEdges = edges.flatMap((e) => (e.source === undefined ? [] : [{ ...e, source: e.source }]))
  return wiredCharacterSubjectClips(node.id, graphNodes, graphEdges, provider).includes(url.trim())
}

/** A node's current result (its active one in `generatedResults`), when it has one. */
function activeResultUrl(data: Record<string, unknown> | undefined): string | undefined {
  const results = Array.isArray(data?.generatedResults) ? (data.generatedResults as unknown[]) : []
  const index = typeof data?.activeResultIndex === "number" ? data.activeResultIndex : 0
  const url = (results[index] as { url?: unknown } | null | undefined)?.url
  return typeof url === "string" && url ? url : undefined
}

/**
 * What one run of `node` sends when its price follows reference clips, as an
 * estimate knows it, else undefined: the request's levers, the clips whose
 * length the estimate knows (`prices.uploadClipSec`, what the pre-pass
 * probed), and how many it does not (each the worst case). The one reading
 * of a node's clips every estimate of its run shares — its own price, the
 * price of a Seedance 2.5 HD finalize of the draft it makes
 * (`seedanceDraftFinalizeEstimateCredits`), and (`pricing: "routed"`) its
 * price on the alternate route, where that route bills the clips.
 */
export function seedanceRefVideoEstimateInput(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: Pick<ChargedPriceTable, "uploadClipSec">,
  pricing: RefVideoPricing = "default",
): (Omit<RefVideoEstimateRequest, "clipSources" | "soundtrack"> & { durationsSec: number[]; unknownClips: number }) | undefined {
  const request = refVideoEstimateRequest(asRun(node, nodes, edges), nodes, edges, pricing)
  if (!request) return undefined
  const durationsSec: number[] = []
  let unknownClips = 0
  for (const source of request.clipSources) {
    const url = knownClipUrl(source)
    const sec = url === undefined ? undefined : prices.uploadClipSec?.get(url)
    if (sec === undefined) unknownClips += 1
    else durationsSec.push(sec)
  }
  if (request.soundtrack) {
    // Known whatever the audio: an unread one is as long as the output, the longest the clip can be.
    const url = knownClipUrl(request.soundtrack.source)
    const audioSec = url === undefined ? undefined : prices.uploadClipSec?.get(url)
    durationsSec.push(audioSoundtrackClipSec(audioSec ?? Number.NaN, pricedOutputDurationSec(request.provider, request.duration)))
  }
  const { clipSources: _clips, soundtrack: _soundtrack, ...levers } = request
  return { ...levers, durationsSec, unknownClips }
}

/**
 * The upstream nodes wired as reference clips of every reference-video node in
 * the graph — what the estimate's pre-pass probes (`withUploadClipLengths`
 * keeps only the uploads among them). Read as a routed run reads them, since
 * the pre-pass cannot know which route a node takes. A model whose clips
 * neither route bills (MAGI-2) has none measured.
 */
export function refVideoClipSources(
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
): Array<EstimateNode | undefined> {
  return nodes.flatMap((node) => {
    const request = refVideoEstimateRequest(asRun(node, nodes, edges), nodes, edges, "routed")
    return request ? [...request.clipSources, ...(request.soundtrack ? [request.soundtrack.source] : [])] : []
  })
}
