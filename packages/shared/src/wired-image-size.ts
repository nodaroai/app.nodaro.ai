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
import { PARAMETER_NODE_TYPES } from "./parameter-node-value.js"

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

/**
 * The size of the stored FILE the node sends, where the node states it. No
 * node does today, so this answers `undefined` for every node, and an
 * estimate that asks quotes the larger size the run holds (the run reads the
 * stored bytes itself and settles on them). Nothing a node carries now is
 * that size (decided 2026-12-29):
 *
 *  - a result's `width` and `height` are filled from the copy the editor
 *    draws, resized for the screen: a 4K file reads as a small picture;
 *  - an upload's `metadata` is the size its upload measured, but it is not
 *    tied to the picture the node sends: a link pasted in, a picture wired
 *    into the upload, or an app input replaces the url both engines send and
 *    leaves `metadata` as it was, and a picture placed from the Library
 *    carries whatever metadata it was saved with;
 *  - a `width` and `height` on the node itself are written by no editor step.
 *
 * A size may be answered here only from a field written together with the
 * url it describes, from a measurement of the stored bytes, and only while
 * that url is the one the node sends.
 */
export function ownFileImageSize(_node: SizedGraphNode | undefined): SourceImageSize | undefined {
  return undefined
}

/** The inputs of an image node whose wires bring it pictures as plain references. */
const PICTURE_HANDLES: ReadonlySet<string> = new Set(["image", "references"])

/** True when the node's look names something that can add pictures of its own (a moodboard). */
function looksAddPictures(direction: unknown): boolean {
  if (direction === null || typeof direction !== "object") return false
  const style = (direction as Record<string, unknown>).style
  return style !== undefined && style !== null && style !== ""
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
 *  - a mask on the node with no base image: the run edits the node's own
 *    current result, which is then the first picture;
 *  - the node's own reference pictures, pictures added from the prompt, a
 *    look that can add pictures, or an order of its own, sit beside the wires
 *    in an order the graph does not state;
 *  - anything else is wired into the node that can bring a picture: a
 *    Character, a Location, a list or a sheet on any input (its picture can
 *    go ahead of the plain wires), or any node this rule does not know. Only
 *    one-picture nodes on `image` / `references`, a mask, and parameter nodes
 *    (read, never run, no picture) leave the first picture certain;
 *  - the first wire into `image` / `references` brings a picture whose FILE
 *    size its node does not state (`ownFileImageSize`: none does today, so
 *    every estimate that asks quotes the larger size). A later wire is never
 *    read in its place;
 *  - the wired node runs again in the same run (`rerunIds`): its picture is
 *    not made yet.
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
  // A mask with no base: the run edits the node's own current result, sent first.
  if (typeof data?.maskUrl === "string" && data.maskUrl.length > 0) return undefined
  if (manualReferenceImages(data).length > 0) return undefined
  if (Array.isArray(data?.extraRefs) && data.extraRefs.length > 0) return undefined
  if (looksAddPictures(data?.direction)) return undefined
  if (ORDER_KEYS.some((key) => Array.isArray(data?.[key]) && (data[key] as unknown[]).length > 0)) return undefined
  const byId = new Map(nodes.map((n) => [n.id, n] as const))
  let first: SizedGraphNode | undefined
  let firstId: string | undefined
  for (const e of edges) {
    if (e.target !== nodeId || !e.source) continue
    const handle = e.targetHandle ?? "image"
    const source = byId.get(e.source)
    const type = source?.type
    if (PICTURE_HANDLES.has(handle)) {
      // Something that is not one picture (a character, a list), or a node this rule cannot name.
      if (!source || type === undefined || !ONE_PICTURE_NODE_TYPES.has(type)) return undefined
      if (!first) { first = source; firstId = e.source }
      continue
    }
    // A mask is no reference, and a parameter node brings no picture: neither can go ahead of the first wire.
    if (handle === "mask" || (type !== undefined && PARAMETER_NODE_TYPES.has(type))) continue
    return undefined
  }
  if (!first || firstId === undefined) return undefined
  // A node that makes its picture again in this run: the size it records is the last run's.
  if (rerunIds?.has(firstId) && first.type !== "upload-image") return undefined
  return ownFileImageSize(first)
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
