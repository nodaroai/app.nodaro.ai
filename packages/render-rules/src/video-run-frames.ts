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
  readonly provider: string | undefined
}

/** An end frame with no start stays the end where the model can end a clip on a picture alone; elsewhere the clip starts from it. */
export function framesOfVideoRun({ start, end, main, pickedStart, pickedEnd, stored, provider }: VideoRunFramesGiven): { readonly startFrameUrl?: string; readonly endFrameUrl?: string } {
  const startFrameUrl = start || pickedStart || main || stored || undefined
  const endFrameUrl = end || pickedEnd || undefined
  if (startFrameUrl || !endFrameUrl) return { startFrameUrl, endFrameUrl }
  const endsAlone = provider !== undefined && (videoProviderTakesLoneEndFrame(provider) || videoProviderFoldsLoneEndFrame(provider))
  return endsAlone ? { startFrameUrl: undefined, endFrameUrl } : { startFrameUrl: endFrameUrl, endFrameUrl: undefined }
}
