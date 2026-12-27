/**
 * What an estimate prices an image node's run as. Both estimates read it, the
 * server's and the editor's, so neither quotes an image run without the
 * pictures wired into it.
 */
import { imageReferenceLimit, T2I_TO_I2I_VARIANT } from "@nodaro/shared/models"
import { isKlingImage4, pricedEstimatedImages, priceReadsInputImages } from "@nodaro/shared/model-catalog"
import type { WiredImageGraph } from "./wired-entity-pictures"
import { wiredItemsLeftOut } from "./wired-images"

/** The graph around an image node, for a model that counts its input items (Kling Image 4.0). */
export interface ImageRunGraph extends WiredImageGraph {
  readonly nodeId: string
}

export interface EstimatedImageRun {
  /** The model the run goes to, whose price id is asked. */
  readonly model: string
  /** The input images that id counts. */
  readonly images: number
}

/**
 * The model an image node's run goes to and the input images its price counts,
 * read off the node and its wires (`wiredImages`: `wiredImageCount`):
 *
 * - a model whose price reads the images (`priceReadsInputImages`) is counted by
 *   `pricedEstimatedImages`;
 * - FLUX.2 is priced by the references a run sends, on a Modify Image its source
 *   too, on a Reference Board all its pictures;
 * - any other text-to-image model leaves for its edit id once a Generate Image
 *   sends it an image (`T2I_TO_I2I_VARIANT`), at that id's own price.
 *
 * On the last two a base image is no reference (`pricedSentImages`), and a
 * moodboard fills the places the node's own references leave free. A Modify Image
 * runs on the edit id whichever of the two it names. A Character or a Location
 * sends its source image alone; a node of another type keeps its model, with the
 * images listed on it. Like the count it reads, this may quote over what a run
 * sends, never under.
 *
 * `ownRun`: the node's own Run, which leaves out the references past the model's
 * limit (`imageReferenceLimit`) and is priced without them. A workflow run is
 * priced with every one, and so is any run of a Reference Board.
 */
export function estimatedImageRun(
  nodeType: string | undefined,
  named: string,
  data: Record<string, unknown>,
  wiredImages: number,
  graph?: ImageRunGraph,
  ownRun = false,
): EstimatedImageRun {
  const model = nodeType === "modify-image" ? T2I_TO_I2I_VARIANT[named] ?? named : named
  if (priceReadsInputImages(model)) {
    const leftOut = graph && isKlingImage4(model) ? wiredItemsLeftOut({ id: graph.nodeId, type: nodeType, data }, graph) : 0
    return { model, images: pricedEstimatedImages(model, data, wiredImages, graph) + leftOut }
  }
  if (nodeType === "character" || nodeType === "location") {
    return { model, images: typeof data.sourceImageUrl === "string" && data.sourceImageUrl.length > 0 ? 1 : 0 }
  }
  if (nodeType !== "generate-image" && nodeType !== "modify-image" && nodeType !== "reference-board") {
    return { model, images: Array.isArray(data.referenceImageUrls) ? data.referenceImageUrls.length : 0 }
  }
  const listed = pricedEstimatedImages(model, { ...data, baseImageUrl: undefined, sourceImageUrl: undefined, direction: undefined }, wiredImages)
  if (nodeType === "reference-board") return { model, images: listed }
  const own = ownRun ? Math.min(listed, imageReferenceLimit(model)) : listed
  if (nodeType === "modify-image") return { model, images: own + 1 }
  const moodboard = pricedEstimatedImages(model, { direction: data.direction }, 0)
  const images = own + Math.min(moodboard, Math.max(0, imageReferenceLimit(model) - own))
  return { model: images > 0 ? T2I_TO_I2I_VARIANT[model] ?? model : model, images }
}
