import { layerSplitHoldCreditId, layerSplitRunSettings } from "@nodaro/render-rules"
import type { UnitPayload } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"
import { layerSplitProviderModelKey } from "./recover.js"

// The orchestrator payload: the video-queue job worker.ts runs, holding the row
// the route holds for the same settings (layerSplitHoldCreditId). The wired image
// wins over the node's own (an upload on the node). `model` names the provider
// model to the pickup's safety check, as the route's queue job does.
export const payload: UnitPayload = (kit) => {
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
