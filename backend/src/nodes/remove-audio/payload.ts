import { fileAddress } from "@nodaro/render-rules"
import type { UnitPayload } from "../kit.js"

// The orchestrator payload: the video-queue job worker.ts runs, reserving the "remove-audio" row.
// The address of a clip that a Text or a List of words holds is the clip too.
export const payload: UnitPayload = (kit) =>
  kit.ffmpegResult("remove-audio", {
    jobId: kit.jobId,
    videoUrl: kit.resolvedInputs.videoUrl || fileAddress(kit.resolvedInputs.prompt) || kit.data.videoUrl,
    usageLogId: kit.usageLogId,
  })
