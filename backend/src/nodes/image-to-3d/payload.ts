import { imageModel3dHoldCreditId, imageModel3dProblem, imageModel3dProblemText, imageModel3dRequestImages, imageModel3dRunSettings, imageModel3dWiredImages } from "@nodaro/render-rules"
import { SEED3D_IMAGE_MODEL_KEY } from "../../providers/kie/models.js"
import type { UnitPayload } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

// The orchestrator payload: the video-queue job worker.ts runs, holding the row
// the route holds for the same settings (imageModel3dHoldCreditId). The photos
// come only from the node's view inputs (the image lane, `unitInputs`). A run
// the route would refuse — no front photo, a view wired to nothing or to
// something that is not a picture, a geometry detail below High quality, STL
// with a texture, a face count outside the quality's range — fails the node
// with the route's sentence, before anything is held: this path bypasses the
// route. `model` names the provider model to the pickup's safety check, as the
// route's queue job does.
export const payload: UnitPayload = (kit) => {
  const wired = imageModel3dWiredImages(kit.resolvedInputs.unitInputs)
  if (wired.problem) throw new Error(wired.problem)
  const problem = imageModel3dProblem(kit.data)
  if (problem) throw new Error(imageModel3dProblemText(problem))
  const run = { ...imageModel3dRequestImages(wired.images), ...imageModel3dRunSettings(kit.data) }
  return kit.ffmpegResult(
    descriptor.type,
    { jobId: kit.jobId, ...run, model: SEED3D_IMAGE_MODEL_KEY, usageLogId: kit.usageLogId },
    imageModel3dHoldCreditId(descriptor.type, run),
  )
}
