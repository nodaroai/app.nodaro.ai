import { layerSplitHoldCreditId, layerSplitNb3Problem, layerSplitNb3ProblemText, layerSplitRunSettings } from "@nodaro/render-rules"
import type { UnitPayload } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"
import { layerSplitProviderModelKey } from "./recover.js"

// The orchestrator payload: the video-queue job worker.ts runs, holding the row
// the route holds for the same settings (layerSplitHoldCreditId). The wired image
// wins over the node's own (an upload on the node). `model` names the provider
// model to the pickup's safety check, as the route's queue job does. Nano Banana
// 3 layer descriptions the route would refuse (too few or too many, a blank or
// over-long one, a layer count that is not their number) fail the node with the
// route's sentence, before anything is held: this path bypasses the route.
export const payload: UnitPayload = (kit) => {
  const problem = layerSplitNb3Problem(kit.data)
  if (problem) throw new Error(layerSplitNb3ProblemText(problem))
  const run = {
    imageUrl: kit.resolvedInputs.imageUrl || kit.data.imageUrl,
    ...layerSplitRunSettings(kit.data),
  }
  return kit.ffmpegResult(
    descriptor.type,
    { jobId: kit.jobId, ...run, model: layerSplitProviderModelKey(run), usageLogId: kit.usageLogId },
    layerSplitHoldCreditId(descriptor.type, run),
  )
}
