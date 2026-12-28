/**
 * The start and the end frame one run of a video sends, from what its wires, its
 * panel and the node itself hold. Both run engines and the prices asked before a
 * run read them here.
 */
import { videoProviderFoldsLoneEndFrame, videoProviderTakesLoneEndFrame } from "@nodaro/shared/models"

export interface VideoRunFramesGiven {
  /** What the wires on Start Frame and End Frame bring. */
  readonly start?: string
  readonly end?: string
  /** A picture on an input that names no place for it. */
  readonly main?: string
  /** The nodes chosen for the frames in the panel. */
  readonly pickedStart?: string
  readonly pickedEnd?: string
  /** The picture stored in an older node. */
  readonly stored?: string
  /** The node sends its frames as reference pictures (Delivery = Reference), each named by its place, on a model that takes them. */
  readonly sentAsReferences?: boolean
  readonly provider: string | undefined
}

/** An end frame with no start stays the end where the model can end a clip on a picture alone, or is told so of a reference; elsewhere the clip starts from it. */
export function framesOfVideoRun({ start, end, main, pickedStart, pickedEnd, stored, sentAsReferences, provider }: VideoRunFramesGiven): { readonly startFrameUrl?: string; readonly endFrameUrl?: string } {
  const startFrameUrl = start || pickedStart || main || stored || undefined
  const endFrameUrl = end || pickedEnd || undefined
  if (startFrameUrl || !endFrameUrl) return { startFrameUrl, endFrameUrl }
  const endsAlone = sentAsReferences || (provider !== undefined && (videoProviderTakesLoneEndFrame(provider) || videoProviderFoldsLoneEndFrame(provider)))
  return endsAlone ? { startFrameUrl: undefined, endFrameUrl } : { startFrameUrl: endFrameUrl, endFrameUrl: undefined }
}
