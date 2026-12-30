import { toast } from "sonner"
import { LAYER_MERGE_MAX_ENTRIES, LAYER_MERGE_MAX_LAYERS, layerMergePlan, layerMergeRunSettings, type LayerMergeProblem } from "@nodaro/render-rules"
import { generateIdempotencyKey } from "@/lib/idempotency-key"
import type { MessageKey } from "@/lib/i18n"
import { isNodeOf } from "@/lib/workflow-node"
import type { UnitExecKit, UnitExecutor } from "../exec-kit"
import { mergeLayersApi } from "./api"
import { definition } from "./definition.generated"

/** The input the layer data is wired into (unit.json): read off the JSON lane, never off the node's data. */
export const LAYER_DATA_INPUT = "layerData"

/** A message in the person's language: its key and the values it names. */
export interface ProblemMessage {
  readonly key: MessageKey
  readonly vars?: Record<string, string | number>
}

/**
 * Why a run cannot be sent, as the editor says it in the person's language.
 * The route's 400 and the workflow node's error say the same in English
 * (`layerMergeProblemText`).
 */
export function problemMessage(problem: LayerMergeProblem): ProblemMessage {
  switch (problem.code) {
    case "data-unreadable":
      return { key: "mergeLayers.problemDataUnreadable" }
    case "data-too-long":
      return { key: "mergeLayers.problemDataTooLong", vars: { count: problem.count, max: LAYER_MERGE_MAX_ENTRIES } }
    case "no-layers":
      return { key: "mergeLayers.problemNoLayers" }
    case "too-many-layers":
      return { key: "mergeLayers.problemTooMany", vars: { count: problem.count, max: LAYER_MERGE_MAX_LAYERS } }
    case "selection-invalid":
      return { key: "mergeLayers.problemSelectionInvalid", vars: { max: LAYER_MERGE_MAX_LAYERS } }
    case "selection-missing":
      return { key: "mergeLayers.problemSelectionMissing", vars: { n: problem.position, count: problem.count } }
    case "box-invalid":
      return { key: "mergeLayers.problemBoxInvalid", vars: { n: problem.position } }
    case "box-out-of-range":
      return { key: "mergeLayers.problemBoxOutOfRange", vars: { n: problem.position } }
    case "layer-unmatched":
      return { key: "mergeLayers.problemLayerUnmatched", vars: { n: problem.position } }
  }
}

/** The wired layer data (the JSON text a wire carries) as the list a request sends; empty when it is not one. */
export function layerDataList(wired: unknown): readonly unknown[] {
  if (typeof wired !== "string" || wired.trim() === "") return []
  try {
    const parsed = JSON.parse(wired) as unknown
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

// The editor's DAG executor: the base picture and the wired layer data in → a
// video-queue job → the merged picture as the take. The request is read by the
// same rule as the route and the server payload (layerMergePlan), so a run the
// server would refuse stops here with its sentence.
export const executor: UnitExecutor = {
  execute(node, kit: UnitExecKit) {
    // Run only for a merge-layers node (UNIT_EXECUTORS is keyed by type).
    if (!isNodeOf(node, "merge-layers")) return Promise.reject(new Error("Not a merge-layers node"))
    const d = node.data
    // The wired base (a list's run: its own row's), then the node's own picture.
    const imageUrl = kit.inputs.imageUrl ?? d.imageUrl
    if (!imageUrl) {
      toast.error(kit.nodeRunError("mergeLayers.problemNoBase"))
      return Promise.reject(new Error("No base picture"))
    }
    const wired = kit.inputs.unitInputs?.[LAYER_DATA_INPUT]
    const settings = layerMergeRunSettings(d)
    // The text as wired, so layer data that is not a list is refused as such, never read as none.
    const plan = layerMergePlan({ baseUrl: imageUrl, layerData: typeof wired === "string" ? wired : undefined, layersToMerge: settings.layersToMerge })
    if ("problem" in plan) {
      const { key, vars } = problemMessage(plan.problem)
      const message = kit.nodeRunError(key, vars)
      toast.error(message)
      return Promise.reject(new Error(message))
    }
    const request = { imageUrl, layerData: layerDataList(wired), ...settings }
    // One key per press: a request sent again (a retry after a lost answer) is answered with the job the first one started.
    const idempotencyKey = generateIdempotencyKey()
    return kit.runProcessingNode(() => mergeLayersApi(request, kit.userId, idempotencyKey), "generatedImageUrl", definition.label)
  },
}
