import {
  MESH_TEXTURE_MODEL_FIELD,
  imageModel3dRequestImages,
  imageModel3dWiredImages,
  meshTextureHoldCreditId,
  meshTextureModel,
  meshTextureProblem,
  meshTextureProblemText,
  meshTextureRunSettings,
} from "@nodaro/render-rules"
import { linkImportRefusal } from "../../lib/link-imports.js"
import { SEED3D_TEXTURE_MODEL_KEY } from "../../providers/kie/models.js"
import type { UnitPayload } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

// The orchestrator payload: the video-queue job worker.ts runs, holding the row
// the route holds for the same settings (meshTextureHoldCreditId). The model
// comes from the node's model input (the model lane, `unitInputs`), else from
// the link in its data; the photos only from the node's view inputs (the image
// lane). A run the route would refuse — no model, a model input that holds no
// GLB file, a link to another kind of file, no front photo, a view wired to
// nothing or to something that is not a picture, STL as the file format, a
// texture size or a file format off the model's lists — fails the node with
// the route's sentence, before anything is held: this path bypasses the
// route. Nothing is fetched here: the job copies an outside link after the
// hold and judges the file (worker.ts). A deployment that fetches no outside
// link refuses one here, by its switch (a setting read, no fetch); the worker
// asks again as the backstop. `model` names the provider model to the pickup's
// safety check, as the route's queue job does.
export const payload: UnitPayload = (kit) => {
  const model = meshTextureModel(kit.resolvedInputs.unitInputs, kit.data)
  if (model.problem || !model.url) throw new Error(model.problem ?? "Connect a 3D model (a GLB file), or give a link to one.")
  const linksOff = linkImportRefusal(model.url)
  if (linksOff) throw new Error(linksOff.message)
  const wired = imageModel3dWiredImages(kit.resolvedInputs.unitInputs)
  if (wired.problem) throw new Error(wired.problem)
  const problem = meshTextureProblem(kit.data)
  if (problem) throw new Error(meshTextureProblemText(problem))
  const run: Record<string, unknown> = { [MESH_TEXTURE_MODEL_FIELD]: model.url, ...imageModel3dRequestImages(wired.images), ...meshTextureRunSettings(kit.data) }
  return kit.ffmpegResult(
    descriptor.type,
    { jobId: kit.jobId, ...run, model: SEED3D_TEXTURE_MODEL_KEY, usageLogId: kit.usageLogId },
    meshTextureHoldCreditId(descriptor.type, run),
  )
}
