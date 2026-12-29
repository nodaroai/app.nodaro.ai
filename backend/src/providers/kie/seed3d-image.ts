/**
 * Seed3D 3.0 image to 3D on KIE's market lane (the Image to 3D node): one to
 * six photos of an object in, one 3D model file out.
 *
 *   input = { front_image_url, back_/left_/right_/top_/bottom_image_url?,
 *             geometry_quality, face_count?, geometry_detail?, texture,
 *             texture_resolution?, file_format }
 *   poll  → JSON.parse(resultJson) = { resultUrls: [<one temporary ZIP link>] }
 *
 * The body is allow-listed: only these keys are ever sent (the model refuses
 * an unknown key), each optional one only when set. The settings that only go
 * together (a geometry detail from high quality up, STL without a texture, a
 * face count inside the quality's range) are refused before the run is held
 * (`imageModel3dProblem`, @nodaro/render-rules), so this module never sends
 * a combination the model answers with a parameter error.
 *
 * The package holds the model in the format asked for; the link is temporary,
 * so the node's delivery fetches it at completion (lib/model3d-store.ts).
 *
 * The model's moderation refusal names the photos, so it is thrown as a
 * content refusal with a sentence of our own: the generic one tells a person
 * to rephrase a prompt this node does not have.
 */
import type { ImageModel3dDetail, ImageModel3dQuality, ImageModel3dTexture, ImageModel3dView } from "@nodaro/render-rules"
import type { Model3dFormat } from "@nodaro/shared/media"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import { checkKieSend, kieSendInert } from "../../lib/content-check-send.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { createKieTask, createSanitizedError, createUpstreamFailureError, pollKieTask, retryOnProviderTaskTimeout } from "./client.js"
import { CHECKED_BY_CALLER_SEND, kieSendContext, type KieSendCheck } from "./content-check-fields.js"
import { kieTaskCreditsConsumed } from "./image-cost.js"
import { KIE_CREDIT_USD, SEED3D_IMAGE_KIE_HUNDREDTHS, SEED3D_IMAGE_MODEL_KEY, SEED3D_IMAGE_WIRE_MODEL } from "./models.js"

const CONTEXT = "3D model"

/** What one run asks for. */
export interface Seed3dImageRequest {
  /** The photos, by view: the front one always. */
  readonly images: Partial<Record<ImageModel3dView, string>> & { readonly front: string }
  readonly quality: ImageModel3dQuality
  readonly texture: ImageModel3dTexture
  readonly format: Model3dFormat
  readonly faceCount?: number
  readonly geometryDetail?: ImageModel3dDetail
}

/**
 * The provider documents no format or size for its photos beyond "a publicly
 * accessible image", so each is sent as a PNG or JPEG of at most 10 MB — what
 * every picture model on this provider takes — converted first when it is
 * anything else (decided 2026-12-27, the conservative reading; unproven on a
 * real run). The texturing model's photos are held to the same.
 */
export const SEED3D_PHOTO_INPUT = { acceptedFormats: new Set(["png", "jpeg"]), maxBytes: 10 * 1024 * 1024 } as const

/** The model's key for each view (the texturing model, seed3d-texture.ts, names its photos the same). */
export const SEED3D_VIEW_KEYS: Readonly<Record<ImageModel3dView, string>> = {
  front: "front_image_url",
  back: "back_image_url",
  left: "left_image_url",
  right: "right_image_url",
  top: "top_image_url",
  bottom: "bottom_image_url",
}

/** The photos given, each under the model's key for its view: only the ones set. */
export function seed3dViewInputs(images: Partial<Record<ImageModel3dView, string>>): Record<string, string> {
  const views = (Object.keys(SEED3D_VIEW_KEYS) as ImageModel3dView[]).flatMap((view) => {
    const url = images[view]
    return typeof url === "string" && url !== "" ? [[SEED3D_VIEW_KEYS[view], url] as const] : []
  })
  return Object.fromEntries(views)
}

/** The request body's `input` (pure, allow-listed): every optional key only when set; no texture sends no resolution. */
export function seed3dImageInput(req: Seed3dImageRequest): Record<string, unknown> {
  return {
    ...seed3dViewInputs(req.images),
    geometry_quality: req.quality,
    ...(req.faceCount !== undefined ? { face_count: req.faceCount } : {}),
    ...(req.geometryDetail !== undefined ? { geometry_detail: req.geometryDetail } : {}),
    texture: req.texture !== "none",
    ...(req.texture !== "none" ? { texture_resolution: req.texture } : {}),
    file_format: req.format,
  }
}

/** What a run sends: its photos, and no text (the content check's request hook). */
const SEED3D_IMAGE_SEND: KieSendCheck = { check: { texts: [], images: Object.values(SEED3D_VIEW_KEYS) } }

/**
 * How many times a task is polled before the run gives up (the client backs
 * off to about ten seconds a poll): about 30 minutes for every quality but
 * ultra — the model's usual time is a few minutes — and about two hours for
 * ultra, which the provider says is much slower. Unmeasured on a real run.
 */
export const SEED3D_IMAGE_POLL_ATTEMPTS = { standard: 190, ultra: 760 } as const

/** The provider's listed figure for one model of `quality` and `texture`, in USD (recorded as a job's provider cost only). */
export function seed3dImageCostUsd(quality: ImageModel3dQuality, texture: ImageModel3dTexture): number {
  return (SEED3D_IMAGE_KIE_HUNDREDTHS[texture][quality] / 100) * KIE_CREDIT_USD
}

/** A finished run: the provider's temporary link to its ZIP package, and what the task reported. */
export interface Seed3dImageResult {
  readonly taskId: string
  readonly packageUrl: string
  readonly kieCredits?: number
  readonly providerMs?: number
}

const MODERATION_RE = /content moderation|flagged/i
const MODERATION_MESSAGE = "The photos or the 3D model made from them were flagged by content moderation (for example a real person, or copyrighted or sensitive content). Try other photos."

/** The model's moderation refusal as a content refusal in our own words; undefined for every other failure (the client's own error). */
export function seed3dModerationRefusal(failCode: string, failMsg: string): Error | undefined {
  if (!MODERATION_RE.test(failMsg)) return undefined
  return createUpstreamFailureError(`task failed: [${failCode}] ${failMsg}`, CONTEXT, {
    contentPolicy: true,
    contentPolicyClass: "safety",
    userMessage: MODERATION_MESSAGE,
    upstreamStatus: failCode,
  })
}

/** Make the model and poll the task to its end. Every failure is the client's sanitized error (refunded by the worker's failure path). */
export async function runSeed3dImage(req: Seed3dImageRequest, reconcileOpts?: ReconcileOpts): Promise<Seed3dImageResult> {
  const input = seed3dImageInput(req)
  // Checked once, before the first send: a resend after a task the provider timed out sends the same request.
  const sendInput = kieSendInert(SEED3D_IMAGE_SEND) ? input : await checkKieSend(input, SEED3D_IMAGE_SEND, kieSendContext(SEED3D_IMAGE_MODEL_KEY, SEED3D_IMAGE_WIRE_MODEL, { reconcileOpts }))
  const attempts = req.quality === "ultra" ? SEED3D_IMAGE_POLL_ATTEMPTS.ultra : SEED3D_IMAGE_POLL_ATTEMPTS.standard
  return retryOnProviderTaskTimeout(CONTEXT, async () => {
    const { taskId } = await createKieTask(SEED3D_IMAGE_WIRE_MODEL, sendInput, CHECKED_BY_CALLER_SEND, {
      modelKey: SEED3D_IMAGE_MODEL_KEY,
      dimensions: { quality: req.quality, texture: req.texture, ...reconcileOpts?.dimensions },
    })
    await fireOnTaskCreated(reconcileOpts, taskId, "[KIE.ai Seed3D image]")
    const { resultJson, providerMs, rawRecordInfo } = await pollKieTask(taskId, attempts, undefined, { onFail: seed3dModerationRefusal })
    return seed3dImageResultOf({ taskId, resultJson, kieCredits: kieTaskCreditsConsumed(rawRecordInfo), providerMs })
  })
}

/** A finished task as its poll (or the reconcile's saved task) read it. */
export interface Seed3dImageTask {
  readonly taskId: string
  readonly resultJson: unknown
  readonly kieCredits?: number
  readonly providerMs?: number
}

/**
 * The run's result from its finished task: the package link. The ONE assembly
 * for the worker's run and a recovery of the same task. A task that names no
 * package fails (never an empty success).
 */
export function seed3dImageResultOf(task: Seed3dImageTask): Seed3dImageResult {
  let root: unknown = task.resultJson
  if (typeof root === "string") {
    try {
      root = JSON.parse(root)
    } catch {
      root = undefined
    }
  }
  const list = typeof root === "object" && root !== null ? (root as { resultUrls?: unknown }).resultUrls : undefined
  const packageUrl = Array.isArray(list) ? list.find((u): u is string => typeof u === "string" && /^https?:\/\//i.test(u)) : undefined
  if (!packageUrl) throw createSanitizedError("the task succeeded but returned no model", CONTEXT)
  return {
    taskId: task.taskId,
    packageUrl,
    ...(task.kieCredits !== undefined ? { kieCredits: task.kieCredits } : {}),
    ...(task.providerMs !== undefined ? { providerMs: task.providerMs } : {}),
  }
}
