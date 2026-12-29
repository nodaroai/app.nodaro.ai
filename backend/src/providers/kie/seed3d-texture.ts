/**
 * Seed3D 3.0 mesh texturing on KIE's market lane (the Texture a Mesh node):
 * one 3D model (a GLB file) and one to six photos of the same object in, the
 * model textured out.
 *
 *   input = { mesh_url, front_image_url, back_/left_/right_/top_/bottom_image_url?,
 *             texture_resolution, preserve_uv?, file_format }
 *   poll  → JSON.parse(resultJson) = { resultUrls: [<one temporary ZIP link>] }
 *
 * The body is allow-listed: only these keys are ever sent (the model refuses
 * an unknown key, the image-to-3D model's own among them), `preserve_uv` only
 * when set. `mesh_url` must be a direct link to a GLB file: the caller sends a
 * file on the deployment's own storage (lib/model3d-input.ts), never a link a
 * person wrote and never a package.
 *
 * The result is the same package the image-to-3D model returns, so the same
 * parser reads it (`seed3dImageResultOf`) and the node's delivery fetches it at
 * completion (lib/model3d-store.ts). The moderation refusal is the same too.
 */
import type { ImageModel3dView, MeshTextureFormat, MeshTextureResolution } from "@nodaro/render-rules"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import { checkKieSend, kieSendInert } from "../../lib/content-check-send.js"
import type { ReconcileOpts } from "../provider.interface.js"
import { createKieTask, pollKieTask, retryOnProviderTaskTimeout } from "./client.js"
import { CHECKED_BY_CALLER_SEND, kieSendContext, type KieSendCheck } from "./content-check-fields.js"
import { kieTaskCreditsConsumed } from "./image-cost.js"
import { KIE_CREDIT_USD, SEED3D_TEXTURE_KIE_HUNDREDTHS, SEED3D_TEXTURE_MODEL_KEY, SEED3D_TEXTURE_WIRE_MODEL } from "./models.js"
import { SEED3D_VIEW_KEYS, seed3dImageResultOf, seed3dModerationRefusal, seed3dViewInputs, type Seed3dImageResult } from "./seed3d-image.js"

/** What one run asks for. */
export interface Seed3dTextureRequest {
  /** The model to texture: a direct link to a GLB file on the deployment's own storage. */
  readonly meshUrl: string
  /** The photos, by view: the front one always. */
  readonly images: Partial<Record<ImageModel3dView, string>> & { readonly front: string }
  readonly resolution: MeshTextureResolution
  readonly format: MeshTextureFormat
  /** Whether the model's own UV layout is kept; unset leaves it to the model. */
  readonly preserveUv?: boolean
}

/** The request body's `input` (pure, allow-listed): `preserve_uv` only when set. */
export function seed3dTextureInput(req: Seed3dTextureRequest): Record<string, unknown> {
  return {
    mesh_url: req.meshUrl,
    ...seed3dViewInputs(req.images),
    texture_resolution: req.resolution,
    ...(req.preserveUv !== undefined ? { preserve_uv: req.preserveUv } : {}),
    file_format: req.format,
  }
}

/** What a run sends: its photos, and no text (the content check's request hook). The model file is not a picture. */
const SEED3D_TEXTURE_SEND: KieSendCheck = { check: { texts: [], images: Object.values(SEED3D_VIEW_KEYS) } }

/**
 * How many times a task is polled before the run gives up (the client backs
 * off to about ten seconds a poll): about 30 minutes — the model's usual time
 * is a few minutes, an 8K texture longer. Unmeasured on a real run.
 */
export const SEED3D_TEXTURE_POLL_ATTEMPTS = 190

/** The provider's listed figure for one model textured at `resolution`, in USD (recorded as a job's provider cost only). */
export function seed3dTextureCostUsd(resolution: MeshTextureResolution): number {
  return (SEED3D_TEXTURE_KIE_HUNDREDTHS[resolution] / 100) * KIE_CREDIT_USD
}

/** Texture the model and poll the task to its end. Every failure is the client's sanitized error (refunded by the worker's failure path). */
export async function runSeed3dTexture(req: Seed3dTextureRequest, reconcileOpts?: ReconcileOpts): Promise<Seed3dImageResult> {
  const input = seed3dTextureInput(req)
  // Checked once, before the first send: a resend after a task the provider timed out sends the same request.
  const sendInput = kieSendInert(SEED3D_TEXTURE_SEND) ? input : await checkKieSend(input, SEED3D_TEXTURE_SEND, kieSendContext(SEED3D_TEXTURE_MODEL_KEY, SEED3D_TEXTURE_WIRE_MODEL, { reconcileOpts }))
  return retryOnProviderTaskTimeout("3D model", async () => {
    const { taskId } = await createKieTask(SEED3D_TEXTURE_WIRE_MODEL, sendInput, CHECKED_BY_CALLER_SEND, {
      modelKey: SEED3D_TEXTURE_MODEL_KEY,
      dimensions: { texture: req.resolution, ...reconcileOpts?.dimensions },
    })
    await fireOnTaskCreated(reconcileOpts, taskId, "[KIE.ai Seed3D texture]")
    const { resultJson, providerMs, rawRecordInfo } = await pollKieTask(taskId, SEED3D_TEXTURE_POLL_ATTEMPTS, undefined, { onFail: seed3dModerationRefusal })
    return seed3dImageResultOf({ taskId, resultJson, kieCredits: kieTaskCreditsConsumed(rawRecordInfo), providerMs })
  })
}
