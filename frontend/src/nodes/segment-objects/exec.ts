import { toast } from "sonner"
import {
  OBJECT_SEGMENT_OBJECTS,
  OBJECT_SEGMENT_PROMPT_MAX,
  objectSegmentProblem,
  objectSegmentRunSettings,
  objectSegmentWiredMarkedImage,
  type ObjectSegmentMarkedProblem,
  type ObjectSegmentProblem,
} from "@nodaro/render-rules"
import type { MessageKey } from "@/lib/i18n"
import { isNodeOf } from "@/lib/workflow-node"
import type { UnitExecKit, UnitExecutor } from "../exec-kit"
import { segmentObjectsApi } from "./api"
import { definition } from "./definition.generated"

/** The input a marked copy is wired into (unit.json): read off the image lane, never off the node's data. */
export const MARKED_INPUT = "marked"

/** A message in the person's language: its key and the values it names. */
export interface ProblemMessage {
  readonly key: MessageKey
  readonly vars?: Record<string, string | number>
}

/**
 * Why a run cannot be sent, as the editor says it in the person's language —
 * the config panel under its fields, the executor in its toast. The route's
 * 400 and the workflow node's error say the same in English
 * (`objectSegmentProblemText`).
 */
export function problemMessage(problem: ObjectSegmentProblem | ObjectSegmentMarkedProblem): ProblemMessage {
  const { max, maxChars } = OBJECT_SEGMENT_OBJECTS
  if (problem === "marked-empty") return { key: "segmentObjects.problemMarkedEmpty" }
  if (problem === "marked-not-image") return { key: "segmentObjects.problemMarkedNotImage" }
  switch (problem.code) {
    case "nothing-to-cut":
      return { key: "segmentObjects.problemNothingToCut" }
    case "object-count":
      return { key: "segmentObjects.problemCount", vars: { max, count: problem.count } }
    case "object-blank":
      return { key: "segmentObjects.problemBlank", vars: { n: problem.index + 1 } }
    case "object-too-long":
      return { key: "segmentObjects.problemTooLong", vars: { n: problem.index + 1, max: maxChars } }
    case "prompt-too-long":
      return { key: "segmentObjects.problemPromptTooLong", vars: { max: OBJECT_SEGMENT_PROMPT_MAX } }
  }
}

// The editor's DAG executor: one picture in → a video-queue job → the first
// cutout as the take, every cutout landed beside it on Objects by the kit
// (runProcessingNode lands a unit's side outputs). The settings go through the
// same render-rules helpers as the route and the server payload, so the request
// a canvas run sends is the one a server run sends; a run the server would
// refuse stops here with its sentence.
export const executor: UnitExecutor = {
  execute(node, kit: UnitExecKit) {
    // Run only for a segment-objects node (UNIT_EXECUTORS is keyed by type).
    if (!isNodeOf(node, "segment-objects")) return Promise.reject(new Error("Not a segment-objects node"))
    const d = node.data
    // A list fan-out's item wins, then the wired image, then an upload on the node.
    const imageUrl = kit.overrideMediaUrl ?? kit.inputs.imageUrl ?? d.imageUrl
    if (!imageUrl) {
      toast.error(kit.nodeRunError("nodeRun.noSourceImageFoundWire"))
      return Promise.reject(new Error("No image"))
    }
    // The marked copy comes only from its own input (the image lane).
    const marked = objectSegmentWiredMarkedImage(kit.inputs.unitInputs, MARKED_INPUT)
    const problem = marked.code ?? objectSegmentProblem(d, marked.url !== undefined)
    if (problem) {
      const { key, vars } = problemMessage(problem)
      const message = kit.nodeRunError(key, vars)
      toast.error(message)
      return Promise.reject(new Error(message))
    }
    const request = { imageUrl, ...(marked.url ? { markedImageUrl: marked.url } : {}), ...objectSegmentRunSettings(d) }
    return kit.runProcessingNode(() => segmentObjectsApi(request, kit.userId), "generatedImageUrl", definition.label)
  },
}
