import { toast } from "sonner"
import { layerSplitRunSettings } from "@nodaro/render-rules"
import { isNodeOf } from "@/lib/workflow-node"
import type { UnitExecKit, UnitExecutor } from "../exec-kit"
import { splitIntoLayersApi } from "./api"
import { definition } from "./definition.generated"

// The editor's DAG executor: one image in → a video-queue job → the base
// picture as the take, its layers and layer data landed beside it by the kit
// (runProcessingNode lands a unit's side outputs). The settings go through the
// same render-rules helpers as the route and the server payload, so the request
// a canvas run sends is the one a server run sends.
export const executor: UnitExecutor = {
  execute(node, kit: UnitExecKit) {
    // Run only for a split-into-layers node (UNIT_EXECUTORS is keyed by type).
    if (!isNodeOf(node, "split-into-layers")) return Promise.reject(new Error("Not a split-into-layers node"))
    const d = node.data
    // A list fan-out's item wins, then the wired image, then an upload on the node.
    const imageUrl = kit.overrideMediaUrl ?? kit.inputs.imageUrl ?? d.imageUrl
    if (!imageUrl) {
      toast.error(kit.nodeRunError("nodeRun.noSourceImageFoundWire"))
      return Promise.reject(new Error("No image"))
    }
    // Seedream 5.5: Max layers and the size; Nano Banana 3: `provider` and the resolution, with its
    // layer count and layer descriptions when set (never on a Seedream node). Never an aspect ratio.
    const request = { imageUrl, ...layerSplitRunSettings(d) }
    return kit.runProcessingNode(() => splitIntoLayersApi(request, kit.userId), "generatedImageUrl", definition.label)
  },
}
