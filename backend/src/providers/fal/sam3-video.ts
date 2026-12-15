/**
 * fal.ai SAM 3 / SAM 3.1 video segmentation — text-prompted, per-frame masks.
 *
 * Endpoints `fal-ai/sam-3/video-rle` and `fal-ai/sam-3-1/video-rle` (same
 * request and answer; 3.1 tracks several objects per pass, measured 4.2 min
 * against 6.8 min for 1,800 frames of 1080p). Verified 2026-10-12 against live runs
 * (the published schema lists a `video` File output; the endpoint actually
 * answers `{ rle: string[], metadata, scores, boxes, boundingbox_frames_zip }`):
 *   - `rle[i]` is frame i's mask, "" when nothing matched on that frame;
 *   - each string is space-separated (start, length) pairs over the frame's
 *     pixels in ROW-MAJOR order with a ONE-BASED start (start = y·width + x + 1
 *     — see `decodeMaskRle`), union of every object the prompt matched;
 *   - `apply_mask: true` is REQUIRED for a usable mask: with `false` the same
 *     clip tracked only one object and dropped the first 59 of 90 frames,
 *     reproducibly, on both `sam-3/video` and `sam-3-1/video`. With `true` the
 *     RLE matched the masked-video output on 99.3 % of pixels.
 *
 * SAM 3.1 also takes two inputs SAM 3 does not (`VIDEO_MASK_OBJECT_PROVIDERS`),
 * sent only when the job asks for them, so a request without them is exactly
 * the one above (from the published schema, NOT yet seen in a live answer):
 *   - `max_num_objects` (1–128, the model's default 16): the most objects it
 *     tracks (`maxObjects`);
 *   - `return_object_rles: true` (`objectMasks`): the answer also carries
 *     `objects`, per frame a list of `{ object_id, rle, box? }` — each tracked
 *     object's own mask, in the merged `rle`'s encoding, with an id the object
 *     keeps for the whole request — or a File (`{ url }`) of a JSON file holding
 *     that list, or null. See `readSam3ObjectMasks`.
 *
 * The request is NOT registered with the reconcile cron: a finished request is
 * an RLE the worker renders locally, which the generic fal finalize cannot do.
 * A worker crash re-runs the job on its BullMQ retry; the pre-task sweep is the
 * backstop (the `voiced-video` pattern).
 */

import { videoMaskTakesObjectFields, type VideoMaskProvider } from "@nodaro/shared/media"
import { runFalRequest } from "./client.js"
import { falCostUsd } from "./pricing.js"
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"
import { boundedPublicChunks } from "../../lib/safe-fetch-bytes.js"
import { DEFAULT_DOWNLOAD_LIMITS } from "../../lib/transfer-watchdog.js"

/** Per model: its fal endpoint and its `FAL_PRICING` key. */
export const SAM3_VIDEO_MODELS: Readonly<Record<VideoMaskProvider, { readonly endpoint: string; readonly priceId: string }>> = {
  "sam-3.1": { endpoint: "fal-ai/sam-3-1/video-rle", priceId: "sam-3.1-video" },
  "sam-3": { endpoint: "fal-ai/sam-3/video-rle", priceId: "sam-3-video" },
}

export interface Sam3VideoParams {
  readonly model: VideoMaskProvider
  readonly videoUrl: string
  readonly prompt: string
  /** Detection confidence 0.05–0.95. */
  readonly threshold: number
  /** Frames in the clip — prices the anomaly/display cost only (the charge is the reserved row). */
  readonly frameCount?: number
  /** The most objects the model tracks (`max_num_objects`). Only a model that takes it (`VIDEO_MASK_OBJECT_PROVIDERS`). */
  readonly maxObjects?: number
  /** Also ask for each object's own mask (`return_object_rles`). Only a model that takes it. */
  readonly objectMasks?: boolean
}

/** One tracked object's own mask on one frame. */
export interface Sam3ObjectMask {
  /** The model's id for the object: the same on every frame of one request. */
  readonly objectId: number
  /** Its mask, in the merged `rle`'s encoding (`decodeMaskRle`); "" = nothing on this frame. */
  readonly rle: string
}

/** Per frame of a request (as many as its `rle`), the objects it tracked there. */
export type Sam3ObjectFrames = ReadonlyArray<ReadonlyArray<Sam3ObjectMask>>

export interface Sam3VideoResult {
  /** One entry per frame: row-major (start, length) pairs, "" = empty frame. */
  readonly rle: readonly string[]
  /**
   * Asked for (`objectMasks`): each frame's objects, or null when the model
   * answered without them (or their file could not be fetched). Not asked:
   * absent.
   */
  readonly objects?: Sam3ObjectFrames | null
  readonly requestId: string
  readonly cost: number | null
}

/** A value as a short quote for an error (`undefined` included). */
const quote = (value: unknown): string => String(JSON.stringify(value)).slice(0, 200)

/** Narrow the endpoint's answer to the per-frame RLE list, refusing any other shape loudly. */
export function parseSam3VideoOutput(output: unknown): string[] {
  const rle = (output as { rle?: unknown } | null)?.rle
  if (!Array.isArray(rle) || rle.some((r) => typeof r !== "string")) {
    throw new DeterministicJobError(`SAM 3 returned an unexpected shape (no per-frame rle list): ${quote(output)}`)
  }
  if (rle.length === 0) throw new DeterministicJobError("SAM 3 returned no frames for this video.")
  return rle as string[]
}

/** Where an answer's per-object masks are: inline, in a file to fetch, or nowhere (`objects` absent or null). */
export type Sam3ObjectMasksSource = { readonly inline: unknown } | { readonly url: string } | null

/**
 * Where the answer's `objects` are, refusing any shape but the documented
 * ones loudly: a list (inline), a File object with a `url` (the masks in a
 * JSON file), or absent / null (none). The list itself is read by
 * `parseSam3ObjectFrames`.
 */
export function locateSam3ObjectMasks(output: unknown): Sam3ObjectMasksSource {
  const objects = (output as { objects?: unknown } | null)?.objects
  if (objects === undefined || objects === null) return null
  if (Array.isArray(objects)) return { inline: objects }
  const url = typeof objects === "object" ? (objects as { url?: unknown }).url : undefined
  if (typeof url === "string" && /^https?:\/\//i.test(url)) return { url }
  throw new DeterministicJobError(`SAM 3.1 returned per-object masks in an unexpected shape: ${quote(objects)}`)
}

/**
 * The per-frame object list, refusing any other shape loudly: exactly
 * `frames` entries (the merged `rle`'s count), each a list of objects whose
 * `object_id` is a whole number ≥ 0, once per frame, and whose `rle` is a
 * string. `box` and any other key are not read.
 */
export function parseSam3ObjectFrames(value: unknown, frames: number): Sam3ObjectFrames {
  const refuse = (what: string): never => {
    throw new DeterministicJobError(`SAM 3.1 returned per-object masks in an unexpected shape: ${what}`)
  }
  if (!Array.isArray(value)) return refuse(`not a per-frame list: ${quote(value)}`)
  if (value.length !== frames) return refuse(`${value.length} frames of objects for ${frames} frames of masks`)
  return value.map((frame, f): Sam3ObjectMask[] => {
    if (!Array.isArray(frame)) return refuse(`frame ${f} is not a list of objects`)
    const seen = new Set<number>()
    return frame.map((entry): Sam3ObjectMask => {
      const objectId = (entry as { object_id?: unknown } | null)?.object_id
      const rle = (entry as { rle?: unknown } | null)?.rle
      if (typeof objectId !== "number" || !Number.isSafeInteger(objectId) || objectId < 0) {
        return refuse(`frame ${f} has an object without a whole-number object_id: ${quote(entry)}`)
      }
      if (typeof rle !== "string") return refuse(`frame ${f}, object ${objectId} has no rle string`)
      if (seen.has(objectId)) return refuse(`frame ${f} lists object ${objectId} twice`)
      seen.add(objectId)
      return { objectId, rle }
    })
  })
}

/** The most a per-object masks file may be: the public download's own ceiling. */
const OBJECT_MASKS_FILE_MAX_BYTES = 500 * 1024 * 1024
/** How long the file's host has to answer (the body is held to `DEFAULT_DOWNLOAD_LIMITS`). */
const OBJECT_MASKS_FILE_RESPONSE_MS = 60_000

async function fetchObjectMasksFile(url: string): Promise<Buffer> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of boundedPublicChunks(url, {
    maxBytes: OBJECT_MASKS_FILE_MAX_BYTES,
    timeoutMs: OBJECT_MASKS_FILE_RESPONSE_MS,
    label: "File",
    rate: DEFAULT_DOWNLOAD_LIMITS,
  })) {
    chunks.push(chunk)
    length += chunk.length
  }
  return Buffer.concat(chunks, length)
}

/**
 * The answer's per-object masks (asked for with `objectMasks`), `frames` of
 * them: read inline, or fetched from their file and read. Null when the model
 * answered without them, or when their file could not be fetched (logged): the
 * job goes on without them rather than pay the model again on a retry. A file
 * that is not JSON, or a list of any other shape, is refused loudly. The file's
 * JSON is the per-frame list itself, or an object carrying it as `objects`.
 */
export async function readSam3ObjectMasks(output: unknown, frames: number, requestId: string): Promise<Sam3ObjectFrames | null> {
  const source = locateSam3ObjectMasks(output)
  if (!source) {
    console.warn(`[fal:sam3Video] ${requestId}: per-object masks asked for, none in the answer`)
    return null
  }
  if ("inline" in source) return parseSam3ObjectFrames(source.inline, frames)
  let body: Buffer
  try {
    body = await fetchObjectMasksFile(source.url)
  } catch (err) {
    console.warn(`[fal:sam3Video] ${requestId}: could not fetch the per-object masks file: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(body.toString("utf8"))
  } catch {
    throw new DeterministicJobError(`SAM 3.1 returned a per-object masks file that is not JSON (${body.length} bytes)`)
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { objects?: unknown } | null)?.objects
  return parseSam3ObjectFrames(list, frames)
}

export async function runSam3Video(params: Sam3VideoParams): Promise<Sam3VideoResult> {
  const model = SAM3_VIDEO_MODELS[params.model]
  const objectMasks = params.objectMasks === true
  if ((objectMasks || params.maxObjects !== undefined) && !videoMaskTakesObjectFields(params.model)) {
    // The route refuses these with another model; a job that carries them anyway is never sent.
    throw new DeterministicJobError(`${params.model} takes neither objectMasks nor maxObjects`)
  }
  const { output, requestId } = await runFalRequest({
    endpoint: model.endpoint,
    input: {
      video_url: params.videoUrl,
      prompt: params.prompt,
      apply_mask: true,
      detection_threshold: params.threshold,
      // Each only when asked for: without them the request is exactly the one SAM 3 / SAM 3.1 were always sent.
      ...(params.maxObjects !== undefined ? { max_num_objects: params.maxObjects } : {}),
      ...(objectMasks ? { return_object_rles: true } : {}),
    },
    label: "[fal:sam3Video]",
    contentCheck: { exempt: "draws a mask, not a picture" },
  })
  const rle = parseSam3VideoOutput(output)
  const cost = falCostUsd(model.priceId, { frames: params.frameCount ?? rle.length })
  if (!objectMasks) return { rle, requestId, cost }
  return { rle, objects: await readSam3ObjectMasks(output, rle.length, requestId), requestId, cost }
}
