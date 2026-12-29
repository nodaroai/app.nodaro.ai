/**
 * The displayed size of the image wired into a node's `image` input, as the
 * node it comes from records it: the result it shows (`generatedResults` at
 * `activeResultIndex`, its `width` and `height`), else its own `width` and
 * `height` (an upload). What an estimate that cannot read the file (the
 * editor's badge, a workflow estimate) knows of a photo's size. `undefined`
 * when no wired node records one.
 */
import type { SourceImageSize } from "./model-catalog.js"
import { manualReferenceImages } from "./manual-reference-images.js"

export interface SizedGraphNode {
  id?: string
  type?: string
  data?: Record<string, unknown> | null
}

export interface SizedGraphEdge {
  source?: string
  target?: string | null
  targetHandle?: string | null
}

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0

export function recordedImageSize(data: Record<string, unknown> | null | undefined): SourceImageSize | undefined {
  if (!data) return undefined
  const results = Array.isArray(data.generatedResults) ? (data.generatedResults as Array<Record<string, unknown> | null>) : []
  const index = typeof data.activeResultIndex === "number" ? data.activeResultIndex : 0
  const shown = results[index] ?? results[0]
  if (shown && positive(shown.width) && positive(shown.height)) return { width: shown.width, height: shown.height }
  if (positive(data.width) && positive(data.height)) return { width: data.width, height: data.height }
  return undefined
}

export function wiredImageSize(
  nodeId: string,
  nodes: ReadonlyArray<SizedGraphNode>,
  edges: ReadonlyArray<SizedGraphEdge>,
): SourceImageSize | undefined {
  for (const edge of edges) {
    if (edge.target !== nodeId || !edge.source || (edge.targetHandle ?? "image") !== "image") continue
    const size = recordedImageSize(nodes.find((n) => n.id === edge.source)?.data)
    if (size) return size
  }
  return undefined
}

/** The nodes whose output is one picture: the sources the workflow run zips wired reference urls with. */
const ONE_PICTURE_NODE_TYPES: ReadonlySet<string> = new Set([
  "upload-image", "generate-image", "edit-image", "image-to-image", "modify-image", "upscale-image", "remove-background", "extract-frame",
])
/** A node's own ordering of the pictures it sends: with one set, the first sent is not the first wire. */
const ORDER_KEYS = ["connectedMediaOrder", "referenceImageOrder", "referenceOrder"] as const

/**
 * The size of the FIRST picture a run of this node sends, when the graph
 * makes that picture certain: what an edit on "auto" is priced by on a model
 * that renders its source at the source's own size (the run reads the base
 * image, else the first reference it assembled). An estimate may name a size
 * only for that picture, so this answers `undefined`, and the estimate quotes
 * the larger size the run holds, whenever it is not sure which one it is:
 *
 *  - a base image on the node is sent first, and records no size;
 *  - the node's own reference pictures, or an order of its own, sit beside
 *    the wires in an order the graph does not state;
 *  - the first wire into `image` / `references` brings something that is not
 *    one picture (a character, a list), or a picture whose node records no
 *    size. A later wire is never read in its place;
 *  - the wired node runs again in the same run (`rerunIds`): its picture is
 *    not made yet. An upload makes nothing, so its size always stands.
 */
export function firstSentImageSize(
  nodeId: string,
  data: Record<string, unknown> | null | undefined,
  nodes: ReadonlyArray<SizedGraphNode>,
  edges: ReadonlyArray<SizedGraphEdge>,
  /** The nodes the run executes, when the caller knows them (a whole-run estimate). */
  rerunIds?: ReadonlySet<string>,
): SourceImageSize | undefined {
  if (typeof data?.baseImageUrl === "string" && data.baseImageUrl.length > 0) return undefined
  if (manualReferenceImages(data).length > 0) return undefined
  if (ORDER_KEYS.some((key) => Array.isArray(data?.[key]) && (data[key] as unknown[]).length > 0)) return undefined
  const first = edges.find((e) => {
    const handle = e.targetHandle ?? "image"
    return e.target === nodeId && !!e.source && (handle === "image" || handle === "references")
  })
  if (!first) return undefined
  const source = nodes.find((n) => n.id === first.source)
  if (!source || (source.type !== undefined && !ONE_PICTURE_NODE_TYPES.has(source.type))) return undefined
  // A node that makes its picture again in this run: the size it records is the last run's.
  if (rerunIds?.has(first.source!) && source.type !== "upload-image") return undefined
  return recordedImageSize(source.data)
}

/** True when a node carries an inpainting mask: its own `maskUrl`, or a wire into its `mask` input. */
export function nodeIsMasked(
  nodeId: string,
  data: Record<string, unknown> | null | undefined,
  edges: ReadonlyArray<SizedGraphEdge> | undefined,
): boolean {
  if (typeof data?.maskUrl === "string" && data.maskUrl.length > 0) return true
  return (edges ?? []).some((e) => e.target === nodeId && e.targetHandle === "mask")
}
