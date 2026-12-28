import { toast } from "sonner"
import { fileAddress } from "@nodaro/render-rules"
import type { UnitExecKit, UnitExecutor } from "../exec-kit"
import { removeAudioApi } from "./api"
import { definition } from "./definition.generated"

// The editor's DAG executor: one video in → a video-queue job → silent video out.
export const executor: UnitExecutor = {
  execute(_node, kit: UnitExecKit) {
    // An address in a text is the video too, as in a workflow run.
    const videoUrl = kit.inputs.videoUrl ?? fileAddress(kit.inputs.prompt)
    if (!videoUrl) {
      toast.error(kit.nodeRunError("nodeRun.noVideoInput"))
      return Promise.reject(new Error("No video"))
    }
    kit.setUserPromptTemplate(undefined)
    return kit.runProcessingNode(() => removeAudioApi(videoUrl, kit.userId), "generatedVideoUrl", definition.label)
  },
}
