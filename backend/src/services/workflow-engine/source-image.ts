/**
 * Which photo an image node's "auto" aspect ratio keeps the shape of, read
 * from the run's graph — shared by the payload builder, which sends it, and
 * the size read ahead of the synchronous build (`source-size-build.ts`). One
 * definition, so the size the run reads is always the size of the image the
 * provider is sent.
 *
 * A source-image node (image-to-image / modify-image / edit-image) transforms
 * its wired or stored image, known before the build. Generate Image's photo is
 * the first image its references ASSEMBLE to (or its inpaint / refine base),
 * known only once the build has run — `generateImageMayUsePhotoSize` says when
 * it is worth finding.
 */
import { modifyImageSources, type WiredPicture } from "@nodaro/render-rules"
import { SOURCE_IMAGE_NODE_TYPES, nodeAspectRatio } from "@nodaro/shared/nodes"
import { defaultImageModel, sourceImageSizeNeeded } from "@nodaro/shared/model-catalog"
import { imageGenAutoAspectNeedsSourceImage } from "@nodaro/shared/credits"
import { savedOutputFor } from "./output-extractor.js"
import type { NodeExecutionState, ResolvedInputs, SimpleEdge, SimpleNode } from "./types.js"

/** The slice of the run's graph these helpers read (a `PayloadBuildContext` satisfies it). */
export interface SourceImageGraph {
  nodes?: SimpleNode[]
  edges?: SimpleEdge[]
  nodeStates?: Record<string, NodeExecutionState>
}

/** `items` in the user's `order` (ids it names first, the rest after, in their original order). */
export function applyOrder<T extends { id: string }>(
  items: readonly T[],
  order: readonly string[],
): T[] {
  if (!order.length) return [...items]
  const ordered: T[] = []
  const seen = new Set<string>()
  for (const id of order) {
    const item = items.find((i) => i.id === id)
    if (item) {
      ordered.push(item)
      seen.add(id)
    }
  }
  for (const item of items) {
    if (!seen.has(item.id)) {
      ordered.push(item)
    }
  }
  return ordered
}

/** Get image URL from execution state, falling back to saved node data (matches frontend) — only for a node this run did not run or gate. */
export function getNodeImageUrl(
  node: SimpleNode,
  nodeStates: Record<string, NodeExecutionState>,
): string | undefined {
  return nodeStates[node.id]?.output?.imageUrl ?? savedOutputFor(node, nodeStates[node.id])?.imageUrl
}

/** The model an image-to-image / modify-image / edit-image node runs on: its
 *  own `provider`, else the default each of those branches applies. */
export function sourceImageNodeProvider(type: string, data: Record<string, unknown>): string {
  return (data.provider as string)
    ?? (type === "edit-image" ? "recraft-upscale" : defaultImageModel("edit", data.aspectRatio as string | undefined))
}

/** The model a Generate Image node runs on: its own `provider`, else the
 *  platform's general default for its ratio — the default the generate-image
 *  branch applies. */
export function generateImageNodeProvider(data: Record<string, unknown>): string {
  return (data.provider as string) ?? defaultImageModel("general", data.aspectRatio as string | undefined)
}

/**
 * True when a Generate Image node asks for "auto" on a model that can lack a
 * native auto — the only case where its photo's size can change what the build
 * sends, and so the only case worth building to find the photo. Before its
 * references assemble the build may snap against the node's model or the i2i
 * sibling references swap it to, so this asks about both; the build step then
 * asks again with the references it assembled (`generateImageAutoNeedsPhotoSize`).
 */
export function generateImageMayUsePhotoSize(node: SimpleNode): boolean {
  return node.type === "generate-image" &&
    imageGenAutoAspectNeedsSourceImage({
      provider: generateImageNodeProvider(node.data),
      aspectRatio: nodeAspectRatio(node.type, node.data.aspectRatio),
      // At the node's size: Seedream 5.5's edit takes no "auto" at 3K.
      resolution: node.data.resolution,
    })
}

/**
 * Whether a built Generate Image payload's "auto" needs its photo's size: the
 * model the build snapped against — `normalizedImageGenModelId` with the
 * ASSEMBLED reference count, the same inputs the build's
 * `resolveNormalizedImageGen` call took — has no native auto.
 */
export function generateImageAutoNeedsPhotoSize(node: SimpleNode, assembledRefCount: number): boolean {
  return imageGenAutoAspectNeedsSourceImage({
    provider: generateImageNodeProvider(node.data),
    aspectRatio: nodeAspectRatio(node.type, node.data.aspectRatio),
    refCount: assembledRefCount,
    resolution: node.data.resolution,
  })
}

/** What the wires brought this run, with the input each picture is on. A caller that hands plain inputs has one on Image and the others beside it. */
const picturesOf = ({ wiredPictures, imageUrl, referenceImageUrls }: ResolvedInputs): readonly WiredPicture[] =>
  wiredPictures ?? [
    ...(imageUrl ? [{ wireId: "", sourceId: "", targetHandle: "image", url: imageUrl }] : []),
    ...(referenceImageUrls ?? []).map((url) => ({ wireId: "", sourceId: "", targetHandle: null, url })),
  ]

/** The image a source-image node transforms (`main`) and the wired pictures that go
 *  along (`rest`), as `modifyImageSources` (@nodaro/render-rules) says: the run's
 *  own row on Image first, else an order set by hand, the first picture on Image,
 *  the one stored in the node, then a picture on another input. */
export function orderedSourceImages(node: SimpleNode, resolvedInputs: ResolvedInputs): { main: string | undefined; rest: readonly string[] } {
  const { source, references } = modifyImageSources(
    picturesOf(resolvedInputs),
    node.data.connectedMediaOrder as string[] | undefined,
    (node.data.imageUrl as string | undefined) || undefined,
    resolvedInputs.drivingWires,
  )
  return { main: source, rest: references }
}

/**
 * The url whose size decides this node's "auto" aspect ratio, or a masked
 * edit's ratio and size on a model that follows its photo; undefined when the
 * build will not use a size: only a source-image node
 * (`SOURCE_IMAGE_NODE_TYPES`) asking for "auto" that keeps the photo's shape
 * at the node's size, or carrying a mask on such a model
 * (`sourceImageSizeNeeded`). The caller
 * reads the size (the builder is synchronous) and hands it back as
 * `PayloadBuildContext.sourceImage`.
 */
export function autoAspectSourceImageUrl(
  node: SimpleNode,
  resolvedInputs: ResolvedInputs,
): string | undefined {
  if (!SOURCE_IMAGE_NODE_TYPES.has(node.type)) return undefined
  const masked = Boolean(resolvedInputs.maskUrl || node.data.maskUrl)
  if (!sourceImageSizeNeeded(sourceImageNodeProvider(node.type, node.data), nodeAspectRatio(node.type, node.data.aspectRatio), masked, node.data.resolution)) return undefined
  const { main } = orderedSourceImages(node, resolvedInputs)
  return typeof main === "string" && main.length > 0 ? main : undefined
}
