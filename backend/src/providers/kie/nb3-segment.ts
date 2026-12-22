/**
 * Nano Banana 3 Segment on KIE's market lane (the Segment Objects node): one
 * picture in, one transparent PNG per object out.
 *
 *   input = { image_url, objects?, marked_image_url?, placement, resolution, prompt? }
 *   poll  → JSON.parse(resultJson) = { resultUrls: [...] }
 *
 * `image_url` is one public PNG or JPEG of at most 50 MB (the worker converts
 * anything else first). `objects` (1 to 6 names of 1 to 200 characters) names
 * what to cut out, one cutout per name in the names' order; `marked_image_url`
 * is a copy of the picture, the same width and height, with a red box or
 * circle around what to cut (the worker converts it like the picture, never
 * changing its pixel size, so it stays aligned with the picture). At least one
 * of the two is sent; with
 * both, the names describe the marked objects. `placement` is `original` (the
 * picture's own shape, the object in its place, the rest transparent) or
 * `centered` (cropped tightly, redrawn); `resolution` (1K to 8K) applies to
 * every cutout; `prompt` (at most 500 characters) adds instructions.
 *
 * The body is allow-listed: only these keys are ever sent (KIE refuses an
 * unknown key on a strict schema), each optional one only when set.
 *
 * KIE bills every returned image at the resolution sent (image-cost.ts
 * `nb3SegmentCostUsd`).
 */
import { OBJECT_SEGMENT_OBJECTS, type ObjectSegmentPlacement, type ObjectSegmentResolution } from "@nodaro/render-rules"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { createKieTask, createSanitizedError, pollKieTask, retryOnProviderTaskTimeout } from "./client.js"
import { CHECKED_BY_CALLER_SEND, kieSendContext, type KieSendCheck } from "./content-check-fields.js"
import { checkKieSend, kieSendInert } from "../../lib/content-check-send.js"
import { kieTaskCreditsConsumed } from "./image-cost.js"
import { NB3_SEGMENT_MODEL_KEY, NB3_SEGMENT_WIRE_MODEL } from "./models.js"
import { nb3ResultUrls } from "./nb3-layer-decomposition.js"

/** What one segment run asks for. */
export interface Nb3SegmentRequest {
  readonly imageUrl: string
  /** The objects to cut out, in order (1 to 6); absent when a marked copy alone says what. */
  readonly objects?: readonly string[]
  /** A copy of the picture with what to cut marked on it; absent when the names alone say what. */
  readonly markedImageUrl?: string
  readonly placement: ObjectSegmentPlacement
  readonly resolution: ObjectSegmentResolution
  /** Extra instructions; absent when none. */
  readonly prompt?: string
}

/** The request body's `input` (pure, allow-listed): the names, the marked copy and the prompt only when set. */
export function nb3SegmentInput(req: Nb3SegmentRequest): Record<string, unknown> {
  return {
    image_url: req.imageUrl,
    ...(req.objects && req.objects.length > 0 ? { objects: [...req.objects] } : {}),
    ...(req.markedImageUrl ? { marked_image_url: req.markedImageUrl } : {}),
    placement: req.placement,
    resolution: req.resolution,
    ...(req.prompt ? { prompt: req.prompt } : {}),
  }
}

/**
 * What a segment run sends: the picture and its marked copy, the object names
 * (a list of strings, one text per item of at most 200 characters) and the
 * extra instructions (the content check's request hook).
 */
const NB3_SEGMENT_SEND: KieSendCheck = {
  check: { texts: ["objects", "prompt"], images: ["image_url", "marked_image_url"], maxChars: { objects: OBJECT_SEGMENT_OBJECTS.maxChars } },
}

/** A finished segment task: its cutouts in order, and what the task reported. */
export interface Nb3SegmentResult {
  readonly taskId: string
  /** One URL per cutout, in the names' order (deduplicated, web addresses only); never empty. */
  readonly urls: readonly string[]
  readonly kieCredits?: number
  readonly providerMs?: number
}

/** Cut the objects out and poll the task to its end. Every failure is the client's sanitized error (refunded by the worker's failure path). */
export async function runNb3Segment(req: Nb3SegmentRequest, reconcileOpts?: ReconcileOpts): Promise<Nb3SegmentResult> {
  const input = nb3SegmentInput(req)
  // Checked once, before the first send: a resend after a task KIE timed out sends the same request.
  const sendInput = kieSendInert(NB3_SEGMENT_SEND) ? input : await checkKieSend(input, NB3_SEGMENT_SEND, kieSendContext(NB3_SEGMENT_MODEL_KEY, NB3_SEGMENT_WIRE_MODEL, { reconcileOpts }))
  return retryOnProviderTaskTimeout("Segment objects", async () => {
    const { taskId } = await createKieTask(NB3_SEGMENT_WIRE_MODEL, sendInput, CHECKED_BY_CALLER_SEND, {
      modelKey: NB3_SEGMENT_MODEL_KEY,
      dimensions: { resolution: req.resolution, ...reconcileOpts?.dimensions },
    })
    await fireOnTaskCreated(reconcileOpts, taskId, "[KIE.ai NB3 segment]")
    const { resultJson, providerMs, rawRecordInfo } = await pollKieTask(taskId)
    return nb3SegmentResultOf({ taskId, resultJson, kieCredits: kieTaskCreditsConsumed(rawRecordInfo), providerMs })
  })
}

/** A finished task as its poll (or the reconcile's saved task) read it. */
export interface Nb3SegmentTask {
  readonly taskId: string
  readonly resultJson: unknown
  readonly kieCredits?: number
  readonly providerMs?: number
}

/**
 * The run's result from its finished task: its cutouts in order. The ONE
 * assembly for the worker's run and a recovery of the same task. A task that
 * returned no image fails (never an empty success).
 */
export function nb3SegmentResultOf(task: Nb3SegmentTask): Nb3SegmentResult {
  const urls = nb3ResultUrls(task.resultJson)
  if (urls.length === 0) throw createSanitizedError("segmentation succeeded but returned no image", "Segment objects")
  return {
    taskId: task.taskId,
    urls,
    ...(task.kieCredits !== undefined ? { kieCredits: task.kieCredits } : {}),
    ...(task.providerMs !== undefined ? { providerMs: task.providerMs } : {}),
  }
}
