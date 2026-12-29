import type { UnitPayload } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"
import { mergeLayersRun } from "./quote.js"

// The orchestrator payload: the video-queue job worker.ts runs, reserving the
// row of the unit's type. The base is the wired picture, else the node's own;
// the layers are the ones the wired Layer data names (its JSON text, read by
// the same rule the route reads a request with). A request the route would
// refuse — no layer data, none that names a layer's file, a place that is not
// in the list — fails the node with the route's sentence, before anything is
// held: this path bypasses the route.
export const payload: UnitPayload = (kit) => {
  const imageUrl = kit.resolvedInputs.imageUrl || kit.data.imageUrl
  const wired = kit.resolvedInputs.unitInputs?.layerData
  const result = mergeLayersRun({
    imageUrl: typeof imageUrl === "string" ? imageUrl : "",
    layerData: typeof wired === "string" ? wired : undefined,
    layersToMerge: kit.data.layersToMerge,
    format: kit.data.format,
  })
  if ("message" in result) throw new Error(result.message)
  return kit.ffmpegResult(descriptor.type, { jobId: kit.jobId, ...result.run, usageLogId: kit.usageLogId })
}
