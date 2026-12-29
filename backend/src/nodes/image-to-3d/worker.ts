// The video-queue handler: make a 3D model from one to six photos of an object
// (Seed3D 3.0, providers/kie/seed3d-image.ts), then deliver the provider's
// package through the one delivery (recover.ts `deliverImageTo3d`), which
// stores the model and files it in the Library. A job whose delivery failed,
// or whose worker died after the provider finished, is finished from its saved
// task by the reconcile through that same delivery (recover.ts).
import { imageModel3dImagesOfRequest, imageModel3dRunSettings, IMAGE_MODEL3D_IMAGE_INPUTS, type ImageModel3dView } from "@nodaro/render-rules"
import { makeOnTaskCreated } from "../../lib/reconcile/persistence.js"
import { SEED3D_IMAGE_MODEL_KEY } from "../../providers/kie/models.js"
import { runSeed3dImage } from "../../providers/kie/seed3d-image.js"
import { ensureImageForProvider } from "../../providers/kie/video.js"
import { setJobProgress, startProgressRamp } from "../../workers/shared.js"
import type { UnitWorker } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"
import { deliverImageTo3d } from "./recover.js"

/**
 * The provider documents no format or size for its photos beyond "a publicly
 * accessible image", so each is sent as a PNG or JPEG of at most 10 MB — what
 * every picture model on this provider takes — converted first when it is
 * anything else (decided 2026-12-27, the conservative reading; unproven on a
 * real run).
 */
const PHOTO_INPUT = { acceptedFormats: new Set(["png", "jpeg"]), maxBytes: 10 * 1024 * 1024 } as const

export const worker: UnitWorker = async function handleImageTo3d(job, ctx) {
  const source = job.data as Record<string, unknown>
  // The settings as the route and the workflow payload sent them (imageModel3dRunSettings), so what is asked for is what was held.
  const run = imageModel3dRunSettings(source)
  const given = imageModel3dImagesOfRequest(source)
  if (!given.front) throw new Error("Image to 3D: the run has no front photo")
  console.log(`[worker] ${descriptor.type} ${ctx.jobId} (${run.geometryQuality}, texture ${run.texture}, ${run.fileFormat}, ${Object.keys(given).length} photo(s))`)

  await setJobProgress(job, ctx.jobId, 5)
  // A format, size or file the model would refuse is fixed (or refused by name) before the call.
  const images: Partial<Record<ImageModel3dView, string>> = {}
  for (const view of IMAGE_MODEL3D_IMAGE_INPUTS) {
    const url = given[view]
    if (url) images[view] = await ensureImageForProvider(url, SEED3D_IMAGE_MODEL_KEY, { context: "Image to 3D", inputLabel: `${view} photo`, ...PHOTO_INPUT })
  }
  await setJobProgress(job, ctx.jobId, 10)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 80 })
  let result
  try {
    result = await runSeed3dImage({
      images: { ...images, front: images.front! },
      quality: run.geometryQuality,
      texture: run.texture,
      format: run.fileFormat,
      ...(run.faceCount !== undefined ? { faceCount: run.faceCount } : {}),
      ...(run.geometryDetail !== undefined ? { geometryDetail: run.geometryDetail } : {}),
      // An ultra model outlasts the standard recovery clock: its task is saved under the long one (lib/reconcile/types.ts).
    }, { onTaskCreated: makeOnTaskCreated(ctx.jobId, run.geometryQuality === "ultra" ? "kie-long-video" : "kie-standard"), modelKey: SEED3D_IMAGE_MODEL_KEY })
  } finally {
    ramp.stop()
  }
  await setJobProgress(job, ctx.jobId, 85)
  console.log(`[worker] ${descriptor.type} ${ctx.jobId}: package returned${result.kieCredits !== undefined ? ` (task: ${result.kieCredits} KIE credits)` : ""}`)

  // A package that cannot be stored throws a refundable error here; on a
  // retry the stall re-pick finishes the job from the saved task (recover.ts).
  const outcome = await deliverImageTo3d({ jobId: ctx.jobId, result, settings: source, claimant: "worker" })
  if (!outcome.ok) return
  await setJobProgress(job, ctx.jobId, 100)
}
