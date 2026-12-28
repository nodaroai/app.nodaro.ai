/**
 * What one output of a node hands on: a picture, a clip, a sound, words or data.
 * The one answer for what a price reads off a graph before its run.
 */
import { getOutputType } from "@nodaro/shared/apps"
import { outputPipSourceType } from "@nodaro/shared/entities"
import { IMAGE_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { declaredOutputMediaType } from "@nodaro/shared/video"
import type { EstimateGraphNode } from "./apply-edl-estimate"

/** The nodes that hand on a portrait or a picture of their own. */
export const ENTITY_PICTURE_TYPES: ReadonlySet<string> = new Set(["character", "location", "object", "creature", "face"])

/** The pips that hand on a whole set of pictures, by node type: a run takes the set as references whatever input it is wired into, never as a frame. */
const PICTURE_SET_PIPS: ReadonlyMap<string, string> = new Map([["reference-sheet", "panels"], ["pro-3d-render", "stills"]])

export const isPictureSet = (type: string, pip: string | null | undefined): boolean => !!pip && PICTURE_SET_PIPS.get(type) === pip

export function outputMedium(source: Pick<EstimateGraphNode, "type" | "data">, pip: string | null | undefined): string {
  // A 3D render makes a clip, and its `stills` pip hands on pictures.
  if (isPictureSet(source.type ?? "", pip)) return "image"
  const type = outputPipSourceType(source.type, pip)
  const own = getOutputType(type)
  const makesPicture = IMAGE_PRODUCER_TYPES.has(type) || ENTITY_PICTURE_TYPES.has(type)
  return declaredOutputMediaType(source.type, source.data, pip) ?? (own === "data" && makesPicture ? "image" : own)
}
