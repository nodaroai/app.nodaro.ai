import { referenceModalityForHandle } from "@nodaro/shared/workflow"
import { withWiredSettings } from "@nodaro/shared/nodes"
import { videoRunSendsPicture } from "@nodaro/shared/model-catalog"
import { countVideoReferencePictureWires } from "@nodaro/shared/models"
import { extendSourceEstimateSec, isRoutablePriceId } from "@nodaro/render-rules"
import { tailExtendRunLevers, videoNodeAsRun, videoNodeRunOf, type VideoNodeRun } from "../../lib/video-run-levers.js"
import type { ChargedPriceTable, EstimateEdge, EstimateNode } from "./credits.js"
import { seedanceRefVideoEstimateInput } from "./seedance-ref-video-estimate-input.js"
import { uploadClipSec } from "./upload-clip-lengths.js"

/** Structural inputs available before execution produces the frame URLs.
 * These mirror input-resolver's typed handles and selected-node fallbacks;
 * reference images alone never occupy a Seedance start-frame slot. */
export function routedEstimateData(
  node: EstimateNode,
  nodes: readonly EstimateNode[],
  edges: readonly EstimateEdge[] | undefined,
  unknownReferenceVideos = 0,
): Record<string, unknown> {
  const data = node.data ?? {}
  const ids = new Set(nodes.map(n => n.id).filter(Boolean))
  const selected = (key: string) => typeof data[key] === "string" && ids.has(data[key])
  const wired = (handles: readonly string[]) => edges?.some(edge =>
    edge.target === node.id && edge.source && ids.has(edge.source) && handles.includes(edge.targetHandle ?? ""),
  ) === true
  const url = (key: string) => typeof data[key] === "string" && data[key].trim().length > 0
  return {
    ...data,
    hasStartFrame: wired(["startFrame", "image"]) || selected("selectedStartFrameNodeId") || url("startFrameUrl") || url("imageUrl"),
    hasEndFrame: wired(["endFrame"]) || selected("selectedEndFrameNodeId") || url("endFrameUrl"),
    unknownReferenceVideos,
  }
}

/** What a routed node's estimate asks its route about (`estimateRoutedNode`): the run, and what is wired into it. */
export interface RoutedRunEstimateArgs {
  /** The run the node makes (`videoNodeRunOf`, the workflow run's own levers). */
  readonly run: VideoNodeRun
  /** The measured lengths of the clips the run sends as reference videos, in order (an extend: its source); NaN = unreadable. */
  readonly clipsSec: readonly number[]
  /** Clips the run sends whose length the estimate does not know (not produced yet): each at the worst case. */
  readonly unknownClips: number
  /** Reference images and reference audio clips wired into the node (the media a route judges by count). */
  readonly imageRefCount: number
  readonly audioRefCount: number
}

/**
 * The run a node of a routable model makes, as its estimate reads it — the
 * levers from the builder the workflow run sends (lib/video-run-levers.ts),
 * the frames and references wired into it, and its reference clips' lengths
 * (an upload the estimate's pre-pass probed; any other clip unknown) — or
 * undefined for a node that makes no video run a route may take.
 */
export function routedEstimateRun(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: Pick<ChargedPriceTable, "uploadClipSec">,
  rerunIds: ReadonlySet<string>,
): RoutedRunEstimateArgs | undefined {
  const priced = videoNodeAsRun(withWiredSettings(node, nodes, edges) as EstimateNode)
  const flags = routedEstimateData(priced, nodes, edges)
  const into = (modality: "image" | "audio") => (edges ?? []).filter((e) => e.target === node.id && referenceModalityForHandle(e.targetHandle) === modality).length
  const runWith = (referenceImages: number) => videoNodeRunOf(node.type, priced.data ?? {}, {
    hasStartFrame: flags.hasStartFrame === true,
    hasEndFrame: flags.hasEndFrame === true,
    hasImageRefs: referenceImages > 0,
    // Whether it sends a picture (a ratio its model renders only from one, Seedance 2.6's "adaptive").
    sendsPicture: videoRunSendsPicture({ frame: flags.hasStartFrame === true || flags.hasEndFrame === true, referenceImages }),
  })
  // The pictures the run attaches: its reference handles' and each wired
  // Character, Location, Object or Creature's that carries a picture
  // (`countVideoReferencePictureWires`, the count the editor reads too), on
  // the model the run resolves to. An asset with no picture yet attaches none,
  // unless this run makes it first (it is among the nodes the run executes). A count
  // of the reference handles alone would estimate a run with a wired Character
  // as one that sends no picture (decided 2026-12-27).
  const onHandles = into("image")
  const first = runWith(onHandles)
  if (!first) return undefined
  const imageRefCount = countVideoReferencePictureWires(first.provider, edges, node.id, nodes, rerunIds)
  const run = imageRefCount === onHandles ? first : runWith(imageRefCount)
  if (!run) return undefined
  const counts = { imageRefCount, audioRefCount: into("audio") }
  if (run.jobType === "extend-video") {
    const sec = extendSourceSec(node, nodes, edges, prices, rerunIds)
    return { run, ...counts, clipsSec: sec === undefined ? [] : [sec], unknownClips: sec === undefined ? 1 : 0 }
  }
  // The reference clips a routed run bills, read as the node's own estimate reads them.
  const clips = seedanceRefVideoEstimateInput(node, nodes, edges, prices, "routed")
  return { run, ...counts, clipsSec: clips?.durationsSec ?? [], unknownClips: clips?.unknownClips ?? 0 }
}

/** The source an Extend Video node continues: its `video` wire's upstream node, else its first input's. */
export function extendVideoSource(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
): EstimateNode | undefined {
  if (node.id === undefined || !edges) return undefined
  const inputs = edges.filter((e) => e.target === node.id)
  const wire = inputs.find((e) => e.targetHandle === "video") ?? inputs[0]
  return wire && nodes.find((n) => n.id === wire.source)
}

/**
 * The source the estimate's pre-pass probes for an Extend Video node a route
 * may take (a tail-recipe model on the shared routable list): its upload,
 * which admission measures before it holds the run. Undefined for any other node.
 */
export function routableExtendSource(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
): EstimateNode | undefined {
  if (node.type !== "extend-video") return undefined
  const levers = tailExtendRunLevers(withWiredSettings(node, nodes, edges).data ?? {})
  return levers && isRoutablePriceId(levers.provider) ? extendVideoSource(node, nodes, edges) : undefined
}

/** An extend's source length: an upload as probed, else the length the graph records for it (`extendSourceEstimateSec`); undefined while unknown. */
function extendSourceSec(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: Pick<ChargedPriceTable, "uploadClipSec">,
  rerunIds: ReadonlySet<string>,
): number | undefined {
  const probed = uploadClipSec(prices as ChargedPriceTable, extendVideoSource(node, nodes, edges))
  if (probed !== undefined) return probed
  if (!edges || !node.id) return undefined
  const graphNodes = nodes.flatMap((n) => (n.id === undefined ? [] : [{ ...n, id: n.id }]))
  const graphEdges = edges.flatMap((e) => (e.source === undefined ? [] : [{ ...e, source: e.source }]))
  const recorded = extendSourceEstimateSec({ id: node.id }, graphNodes, graphEdges, rerunIds)
  return recorded !== undefined && Number.isFinite(recorded) && recorded > 0 ? recorded : undefined
}
