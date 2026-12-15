/**
 * Video Mask's per-object masks (`objectMasks`): each subject the model
 * tracked, with its OWN mask on every frame, beside the merged mask video.
 *
 * The model answers them per request (`Sam3ObjectFrames`, one list per frame
 * of the request); this module places them on the mask video's frames, reports
 * each subject the way the mask's `tracks` are reported (its frames, and where
 * to look at it, by the one rule `maskSubjectView`; capped by
 * `reportedMaskTracks`), and writes them all into one gzipped JSON file
 * (`VideoMaskObjectMasksFile`) a later job can read without asking the model
 * again.
 *
 * The masks are the model's raw answer: the merged mask's own processing (the
 * size and zone filters, the hold, the steady pass) is not applied to them.
 * Pure apart from writing the file and yielding to the event loop.
 */

import { createWriteStream } from "node:fs"
import { stat } from "node:fs/promises"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { createGzip } from "node:zlib"
import type { VideoMaskObjectInfo, VideoMaskObjectMasksFile } from "@nodaro/shared/media"
import type { Sam3ObjectFrames } from "../fal/sam3-video.js"
import { maskRegionsOf, maskRleCoveredPixels, yieldIfDue, type MaskRegionBox } from "./video-mask.js"
import { maskSubjectView, reportedMaskTracks, type MaskSubjectFrame } from "./video-mask-tracks.js"

/** Every subject of a job: its id → frame of the mask video → its mask there (frames it covers no pixel on left out). */
export type JobObjectMasks = ReadonlyMap<number, ReadonlyMap<number, string>>

/** One model request's share of the objects: what it answered, and how many of the mask video's frames it holds. */
export interface ObjectMaskRequest {
  /** Absent or null: the request answered without them. */
  readonly objects: Sam3ObjectFrames | null | undefined
  /**
   * The frames this request holds in the mask video, in request order: the
   * frames its masks were joined at (its planned frames where the job fits each
   * request to its plan, else the frames it answered). A frame of the answer
   * past them is not in the mask video, and is dropped here too; a frame the
   * fit added to a short answer (a repeat of its last mask) has no objects.
   */
  readonly length: number
}

/**
 * The job's subjects on the mask video's frames, from its requests in order:
 * request i's frame f is the mask's frame (the lengths of the requests before
 * it) + f. Null when any request answered without them: a subject missing on
 * part of the clip would read as absent there.
 *
 * Ids: the model's own on the first request; it tracks within one request
 * only, so each later request's are numbered on after the highest id so far
 * (id + the first free number), and no two subjects share one. With one
 * request, every id is the model's.
 */
export function collectObjectMasks(requests: readonly ObjectMaskRequest[]): Map<number, Map<number, string>> | null {
  if (requests.some((r) => !r.objects)) return null
  const byId = new Map<number, Map<number, string>>()
  let offset = 0
  let firstFreeId = 0
  for (const { objects, length } of requests) {
    let highest = -1
    for (let f = 0; f < Math.min(length, objects!.length); f++) {
      for (const { objectId, rle } of objects![f]!) {
        highest = Math.max(highest, objectId)
        if (maskRleCoveredPixels(rle) === 0) continue
        const id = firstFreeId + objectId
        let frames = byId.get(id)
        if (!frames) byId.set(id, (frames = new Map()))
        frames.set(offset + f, rle)
      }
    }
    // Ids seen only past the request's frames still take their numbers: the next request's never depend on a fit.
    for (let f = length; f < objects!.length; f++) for (const { objectId } of objects![f]!) highest = Math.max(highest, objectId)
    firstFreeId += highest + 1
    offset += length
  }
  return byId
}

const unionBox = (a: MaskRegionBox, b: MaskRegionBox): MaskRegionBox => ({
  top: Math.min(a.top, b.top),
  bottom: Math.max(a.bottom, b.bottom),
  left: Math.min(a.left, b.left),
  right: Math.max(a.right, b.right),
})

/**
 * The `objects` a job reports: each subject's first and last frame, the frames
 * it has a mask on, and where to look at it — its regions on each frame read
 * by the labelling every region filter uses (`maskRegionsOf`, which refuses a
 * run that leaves the frame) and the frame chosen by the tracks' own rule
 * (`maskSubjectView`). In the order they start; at most
 * `MASK_TRACKS_MAX_REPORTED`, the ones on the most frames, with `omitted`
 * counting the rest (`reportedMaskTracks`). Yields to the event loop.
 */
export async function reportedObjectMasks(
  objects: JobObjectMasks,
  width: number,
  height: number,
): Promise<{ readonly objects: VideoMaskObjectInfo[]; readonly omitted: number }> {
  const all: VideoMaskObjectInfo[] = []
  let sliceStart = performance.now()
  for (const [id, masks] of objects) {
    const frames: MaskSubjectFrame[] = []
    for (const frame of [...masks.keys()].sort((a, b) => a - b)) {
      const { boxes } = maskRegionsOf(masks.get(frame)!, width, height)
      if (boxes.length > 0) frames.push({ frame, box: boxes.reduce(unionBox), regions: boxes.length })
      sliceStart = await yieldIfDue(sliceStart)
    }
    if (frames.length === 0) continue
    all.push({
      id,
      fromFrame: frames[0]!.frame,
      toFrame: frames[frames.length - 1]!.frame,
      frames: frames.length,
      ...maskSubjectView(frames, width, height),
    })
  }
  all.sort((a, b) => a.fromFrame - b.fromFrame || a.id - b.id)
  const { tracks, omitted } = reportedMaskTracks(all)
  return { objects: tracks, omitted }
}

/**
 * The file's JSON, piece by piece (`VideoMaskObjectMasksFile`): subjects by
 * id, each one's frames in order. Never one string of the whole file.
 */
function* objectMasksFileJson(objects: JobObjectMasks, header: Omit<VideoMaskObjectMasksFile, "objects">): Generator<string> {
  yield `${JSON.stringify(header).slice(0, -1)},"objects":{`
  let first = true
  for (const id of [...objects.keys()].sort((a, b) => a - b)) {
    const masks = objects.get(id)!
    yield `${first ? "" : ","}"${id}":{`
    first = false
    let firstFrame = true
    for (const frame of [...masks.keys()].sort((a, b) => a - b)) {
      yield `${firstFrame ? "" : ","}"${frame}":${JSON.stringify(masks.get(frame))}`
      firstFrame = false
    }
    yield "}"
  }
  yield "}}"
}

/**
 * Write the job's object masks file to `path`, gzipped JSON
 * (`VideoMaskObjectMasksFile`: `{ v: 1, width, height, frames, objects }`),
 * streamed so no whole-file string is held. Returns its size in bytes.
 */
export async function writeObjectMasksFile(
  path: string,
  objects: JobObjectMasks,
  file: { readonly width: number; readonly height: number; readonly frames: number },
): Promise<number> {
  const header = { v: 1, width: file.width, height: file.height, frames: file.frames } as const
  await pipeline(Readable.from(objectMasksFileJson(objects, header)), createGzip(), createWriteStream(path))
  return (await stat(path)).size
}
