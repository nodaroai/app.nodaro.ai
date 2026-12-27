// The free-credit video limits, as the backend refuses with them. The rule
// itself is `@nodaro/shared/free-video-limits` (re-exported by
// `@nodaro/render-rules`) — the editor, and any app on the SDK, locks options
// with the SAME function, so the two can never disagree. This file
// adds the backend's two pieces: reading a request body / node payload, and
// the English refusal message (worded in `lib/stated-credit-messages.ts`,
// where the advice to pay rides only where self-serve is on).
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { videoRunReferenceInputsOf } from "@nodaro/shared/models"
import { freeVideoLimitMessage } from "../../lib/stated-credit-messages.js"
import {
  freeVideoEntry,
  freeVideoLock,
  freeVideoModelLock,
  type FreeVideoLimits,
  type FreeVideoLock,
  type FreeVideoRequest as SharedFreeVideoRequest,
} from "@nodaro/render-rules"

export {
  FREE_BLOCKED_VIDEO_MODELS,
  FREE_BLOCKED_VIDEO_SERIES,
  FREE_OPEN_VIDEO_MODELS,
  FREE_VIDEO_LIMITS_DEFAULTS,
  lowestResolution,
  resolutionHeight,
  type FreeVideoLimits,
  type FreeVideoLock,
} from "@nodaro/render-rules"

/** A run's video parameters as the server judges them: the shared rule's, and what only the lane that runs it knows. */
export interface FreeVideoRequest extends SharedFreeVideoRequest {
  /**
   * The caller has no resolution setting for this run (an entity motion clip,
   * a film's shot): a refusal on its resolution names the limit and does not
   * ask them to set one.
   */
  resolutionFixed?: boolean
}

export interface FreeVideoRefusal {
  readonly reason: "free_video"
  readonly error: string
}

/** The English refusal for a lock, on the run it was asked of. */
export function freeVideoLockMessage(lock: FreeVideoLock, run?: Pick<FreeVideoRequest, "resolutionFixed">): string {
  return freeVideoLimitMessage(lock, run)
}

/** Why this request cannot run on free credits, or null when it can (or is not video at all). */
export function freeVideoRefusal(req: FreeVideoRequest, limits: FreeVideoLimits): FreeVideoRefusal | null {
  const lock = freeVideoLock(req, limits)
  return lock ? { reason: "free_video", error: freeVideoLockMessage(lock, req) } : null
}

/**
 * The MODEL-level refusal only (blocked series, upscale, extend, a shortest
 * clip over the limit), for a caller that knows the model but not the
 * request's length or resolution — a reserved model id, a pinned model.
 */
export function freeVideoModelRefusal(provider: string, limits: FreeVideoLimits): FreeVideoRefusal | null {
  const lock = freeVideoModelLock(provider, limits)
  return lock ? { reason: "free_video", error: freeVideoLockMessage(lock) } : null
}

/**
 * Whether a RESERVED model id (a composite's base) is itself a catalog video
 * model. Direct ids only, never an alias twin: `grok` is also the IMAGE model's
 * id, and `minimax` names a music provider too, so a bare id outside a video
 * lane must not be read as video.
 */
export function isVideoModelId(provider: string): boolean {
  const entry = (MODEL_CATALOG as Record<string, { kind?: string } | undefined>)[provider]
  return entry?.kind === "video"
}

/** Job types that generate video from the `provider` their payload names. */
const VIDEO_JOB_NAMES: ReadonlySet<string> = new Set([
  "image-to-video", "text-to-video", "generate-video", "extend-video", "video-upscale",
  "lip-sync", "motion-transfer", "video-to-video", "generate-video-pro", "edit-video-pro",
])

/**
 * A job's video request to judge, or undefined when the job is no video run:
 * a video job type, or a job reserving under a video model / wrapper id. A
 * music job whose provider is `minimax` is not a Hailuo video. An Extend Video
 * job is always a request, marked an extension: LTX 2.3 Pro extends under its
 * generation model's id, which the catalog alone would judge as a generation,
 * and a provider no catalog entry knows (a retired id that reached the job
 * unmapped, a new lane ahead of its catalog entry) is still an extension —
 * judged by the provider it names, else by the id it reserves under.
 *
 * `renderedSec`: the seconds the run renders where the server measured them and
 * the length asked says nothing of them (a Gemini Omni edit of its source clip,
 * `geminiOmniEditedSec`). Judged in place of the length asked.
 */
export function freeVideoRequestForJob(jobName: string, reservedId: string, raw: Record<string, unknown> | null | undefined, renderedSec?: number): FreeVideoRequest | undefined {
  const base = reservedId.split(":")[0] ?? ""
  if (jobName === "extend-video") {
    const named = typeof raw?.provider === "string" && raw.provider !== "" ? raw.provider : base
    return { ...videoParamsOf(named, raw), extend: true }
  }
  // The lane a job runs on decides how its references are sent (a text-to-video job reads its pictures alone).
  const video = VIDEO_JOB_NAMES.has(jobName) || readsVideoBody(base) ? freeVideoRequestOf(raw, jobName === "text-to-video" ? "text-to-video" : "image-to-video") : undefined
  return video && renderedSec !== undefined ? { ...video, duration: renderedSec } : video
}

/**
 * Lanes that reserve under their own id but run a video model named in the
 * body's `provider` (Generate / Edit Video Pro run the underlying model).
 */
const VIDEO_WRAPPER_IDS: ReadonlySet<string> = new Set(["generate-video-pro", "edit-video-pro"])

/**
 * Whether a route reserving under this id generates video, so its body's
 * `provider` / `duration` / `resolution` are a video request to judge. A text
 * route that merely names a target video model (Prompt Helper) is not one.
 */
export function readsVideoBody(reservedBase: string): boolean {
  return isVideoModelId(reservedBase) || VIDEO_WRAPPER_IDS.has(reservedBase)
}

/** The video parameters of a request body or node payload, or undefined when it names no video model. */
export function freeVideoRequestOf(
  raw: Record<string, unknown> | null | undefined,
  lane: "image-to-video" | "text-to-video" = "image-to-video",
): FreeVideoRequest | undefined {
  const provider = typeof raw?.provider === "string" ? raw.provider : null
  if (!provider || !freeVideoEntry(provider)) return undefined
  return videoParamsOf(provider, raw, lane)
}

function videoParamsOf(provider: string, raw: Record<string, unknown> | null | undefined, lane: "image-to-video" | "text-to-video" = "image-to-video"): FreeVideoRequest {
  // Never audio-driven: a body or payload cannot claim an audio-to-video run. That request is built only
  // from the server's own measurement (`drivingAudioFreeVideoRequest`, lib/driving-audio-measure.ts).
  return {
    provider,
    duration: raw?.duration as FreeVideoRequest["duration"],
    resolution: typeof raw?.resolution === "string" ? raw.resolution : null,
    videoSize: typeof raw?.videoSize === "string" ? raw.videoSize : null,
    // What the body or payload sends as references: a reference run its model renders at one length is judged on that length.
    referenceRun: videoRunReferenceInputsOf(raw, lane),
  }
}
