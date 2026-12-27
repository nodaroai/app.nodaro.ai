import { toast } from "sonner"
import type { UnitExecKit, UnitExecutor } from "../exec-kit"
import { sunoRemoveFxApi } from "./api"
import { definition } from "./definition.generated"

// The editor's DAG executor: the wired audio's file (any audio: an upload, a
// Suno track, a separated stem), else the node's own → one job → two dry
// files. A run with no audio stops here, before anything is sent.
export const executor: UnitExecutor = {
  execute(node, kit: UnitExecKit) {
    const own = typeof node.data.audioUrl === "string" && node.data.audioUrl.trim() !== "" ? node.data.audioUrl : undefined
    const audioUrl = kit.overrideMediaUrl ?? kit.inputs.audioUrl ?? own
    if (!audioUrl) {
      const message = kit.nodeRunError("sunoRemoveFx.noAudio")
      toast.error(message)
      return Promise.reject(new Error(message))
    }
    return kit.runProcessingNode(() => sunoRemoveFxApi(audioUrl, kit.userId), "generatedAudioUrl", definition.label)
  },
}
