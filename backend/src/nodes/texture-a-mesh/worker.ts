// The video-queue handler: paint a texture onto a 3D model from one to six
// photos of the same object (Seed3D 3.0, providers/kie/seed3d-texture.ts),
// then deliver the provider's package through the one delivery (recover.ts
// `deliverTextureAMesh`), which stores the model and files it in the Library.
// A job whose delivery failed, or whose worker died after the provider
// finished, is finished from its saved task by the reconcile through that same
// delivery (recover.ts).
//
// The model the provider is sent is a file on the deployment's own storage.
// One that is already there is judged and sent as it is. A link to anywhere
// else is copied HERE, after the hold (decided 2026-12-28: a copy can take
// minutes, past what a request may wait), through the outside-link lane
// (lib/model3d-input.ts: the content restrictions, the link-import switch,
// the address-checked and size-capped download, the GLB check, the upload
// policy) into this job's scratch folder. The video worker empties that
// folder when the job ends in its hands, on success, failure and cancel; a
// job the reconcile finishes later leaves it to the scratch sweep. A retried
// job finds the earlier attempt's copy by listing that folder, so it copies
// once; the queue payload is never written (the pickup may have rewritten it
// in memory with short-lived links). A link that cannot be used fails the job
// for good with its sentence; the failure funnel refunds the hold in full. A
// cancel or a deploy stops the wait and the copy.
import { IMAGE_MODEL3D_IMAGE_INPUTS, MESH_TEXTURE_LINK_MAX_BYTES, MESH_TEXTURE_MODEL_FIELD, imageModel3dImagesOfRequest, meshTextureRunSettings, type ImageModel3dView } from "@nodaro/render-rules"
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"
import { throwIfJobCancelled } from "../../lib/job-cancellation.js"
import { jobScratchPrefix } from "../../lib/job-scratch-keys.js"
import { glbInputOnStorage, glbInputRefusal } from "../../lib/model3d-input.js"
import { OutsideInputBusyError, OutsideInputFailedError } from "../../lib/outside-input-copy.js"
import { isOwnStoredFileUrl } from "../../lib/own-storage-url.js"
import { listObjectsByPrefix, r2Url } from "../../lib/storage.js"
import { UploadBlockedError } from "../../lib/upload-policy.js"
import { workerDrainSignal } from "../../lib/worker-drain.js"
import { makeOnTaskCreated } from "../../lib/reconcile/persistence.js"
import { SEED3D_TEXTURE_MODEL_KEY } from "../../providers/kie/models.js"
import { SEED3D_PHOTO_INPUT } from "../../providers/kie/seed3d-image.js"
import { runSeed3dTexture } from "../../providers/kie/seed3d-texture.js"
import { ensureImageForProvider } from "../../providers/kie/video.js"
import { setJobProgress, startProgressRamp } from "../../workers/shared.js"
import type { UnitWorker } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"
import { deliverTextureAMesh } from "./recover.js"

/**
 * How long a job waits, in all, for one of its owner's download slots (two at
 * a time for one account: a list run's other jobs copy first) before it gives
 * up. Each ask already waits 30 seconds inside the lane. Five minutes: with
 * the copy's own five, the provider's polling and one resend, a run stays
 * well inside the 90-minute ceiling of a workflow node.
 */
export const MESH_COPY_SLOT_WAIT_MS = 5 * 60_000

/**
 * The copy an earlier attempt of this job stored, or undefined: the lane names
 * a job's copy `<the job's scratch folder>outside-input-<random>.glb`, and a
 * copy is stored only after every check of the lane passed. Found on storage,
 * never taken from the queue payload, which a caller's request fills.
 */
async function earlierCopy(jobId: string): Promise<string | undefined> {
  const keys = await listObjectsByPrefix(`${jobScratchPrefix(jobId)}outside-input-`)
  const key = keys.filter((k) => k.endsWith(".glb")).sort()[0]
  return key ? r2Url(key) : undefined
}

/**
 * The model as a file on our storage: judged where it already is, else copied
 * into this job's scratch folder. A full download queue is waited out; any
 * refusal of the file (a read past the lane's own time limit and the upload
 * policy's refusal included) is final: the job fails with its sentence and is
 * refunded. A cancel is asked before each ask and after the copy, and a
 * deploy stops the wait and the download through the drain signal; both go on
 * unchanged, as does storage failing (the queue's own retry).
 */
async function modelOnStorage(link: string, userId: string, jobId: string): Promise<string> {
  const drain = workerDrainSignal()
  const giveUpAt = Date.now() + MESH_COPY_SLOT_WAIT_MS
  for (;;) {
    await throwIfJobCancelled()
    drain.throwIfAborted()
    try {
      const stored = await glbInputOnStorage(link, { userId, maxBytes: MESH_TEXTURE_LINK_MAX_BYTES, jobId, signal: drain })
      await throwIfJobCancelled()
      return stored.url
    } catch (err) {
      if (err instanceof OutsideInputBusyError && Date.now() < giveUpAt) continue
      // Storage failing is not the file's fault: left as it is, for the queue's own retry.
      if (err instanceof OutsideInputFailedError) throw err
      if (err instanceof UploadBlockedError) throw new DeterministicJobError(err.message)
      const refusal = glbInputRefusal(err)
      if (refusal) throw new DeterministicJobError(refusal.message)
      throw err
    }
  }
}

export const worker: UnitWorker = async function handleTextureAMesh(job, ctx) {
  const source = job.data as Record<string, unknown>
  // The settings as the route and the workflow payload sent them (meshTextureRunSettings), so what is asked for is what was held.
  const run = meshTextureRunSettings(source)
  const given = imageModel3dImagesOfRequest(source)
  const link = source[MESH_TEXTURE_MODEL_FIELD]
  if (typeof link !== "string" || link === "") throw new DeterministicJobError("Texture a Mesh: the run has no 3D model")
  if (!given.front) throw new DeterministicJobError("Texture a Mesh: the run has no front photo")
  if (!ctx.jobUserId) throw new DeterministicJobError("Texture a Mesh: the run has no owner to fetch its 3D model for")
  // A link to somewhere else: the copy an earlier attempt of this job left, else a new one.
  await throwIfJobCancelled()
  const meshUrl = (isOwnStoredFileUrl(link) ? undefined : await earlierCopy(ctx.jobId)) ?? await modelOnStorage(link, ctx.jobUserId, ctx.jobId)
  // The backstop: what is sent is a file on the deployment's own storage.
  if (!isOwnStoredFileUrl(meshUrl)) throw new DeterministicJobError("Texture a Mesh: the 3D model was not brought into storage before the run")
  console.log(`[worker] ${descriptor.type} ${ctx.jobId} (texture ${run.textureResolution}, ${run.fileFormat}, ${Object.keys(given).length} photo(s))`)

  await setJobProgress(job, ctx.jobId, 5)
  // A format, size or file the model would refuse is fixed (or refused by name) before the call.
  const images: Partial<Record<ImageModel3dView, string>> = {}
  for (const view of IMAGE_MODEL3D_IMAGE_INPUTS) {
    const url = given[view]
    if (url) images[view] = await ensureImageForProvider(url, SEED3D_TEXTURE_MODEL_KEY, { context: "Texture a Mesh", inputLabel: `${view} photo`, ...SEED3D_PHOTO_INPUT })
  }
  await setJobProgress(job, ctx.jobId, 10)
  const ramp = startProgressRamp(job, ctx.jobId, { start: 10, cap: 80 })
  let result
  try {
    result = await runSeed3dTexture({
      meshUrl,
      images: { ...images, front: images.front! },
      resolution: run.textureResolution,
      format: run.fileFormat,
      ...(run.preserveUv !== undefined ? { preserveUv: run.preserveUv } : {}),
    }, { onTaskCreated: makeOnTaskCreated(ctx.jobId, "kie-standard"), modelKey: SEED3D_TEXTURE_MODEL_KEY })
  } finally {
    ramp.stop()
  }
  await setJobProgress(job, ctx.jobId, 85)
  console.log(`[worker] ${descriptor.type} ${ctx.jobId}: package returned${result.kieCredits !== undefined ? ` (task: ${result.kieCredits} KIE credits)` : ""}`)

  // A package that cannot be stored throws a refundable error here; on a
  // retry the stall re-pick finishes the job from the saved task (recover.ts).
  const outcome = await deliverTextureAMesh({ jobId: ctx.jobId, result, settings: source, claimant: "worker" })
  if (!outcome.ok) return
  await setJobProgress(job, ctx.jobId, 100)
}
