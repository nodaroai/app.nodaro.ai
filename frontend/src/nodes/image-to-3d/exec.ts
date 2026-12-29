import { toast } from "sonner"
import {
  imageModel3dProblem,
  imageModel3dRequestImages,
  imageModel3dRunSettings,
  imageModel3dWiredImages,
  type ImageModel3dImagesProblem,
  type ImageModel3dProblem,
  type ImageModel3dQuality,
  type ImageModel3dView,
} from "@nodaro/render-rules"
import { tx, type MessageKey } from "@/lib/i18n"
import { isNodeOf } from "@/lib/workflow-node"
import type { UnitExecKit, UnitExecutor } from "../exec-kit"
import { imageTo3dApi, type ImageTo3dRequest } from "./api"
import { definition } from "./definition.generated"

/** A message in the person's language: its key and the values it names (a value that is itself a key is translated first). */
export interface ProblemMessage {
  readonly key: MessageKey
  readonly vars?: Record<string, string | number>
  /** Values of `vars` that are message keys of their own. */
  readonly varKeys?: Record<string, MessageKey>
}

/** Each view's name, as its pip says it. */
export const VIEW_KEYS: Readonly<Record<ImageModel3dView, MessageKey>> = {
  front: "imageTo3d.pipFront",
  back: "imageTo3d.pipBack",
  left: "imageTo3d.pipLeft",
  right: "imageTo3d.pipRight",
  top: "imageTo3d.pipTop",
  bottom: "imageTo3d.pipBottom",
}

/** Each quality's name. */
export const QUALITY_KEYS: Readonly<Record<ImageModel3dQuality, MessageKey>> = {
  low: "imageTo3d.qualityLow",
  medium: "imageTo3d.qualityMedium",
  high: "imageTo3d.qualityHigh",
  xhigh: "imageTo3d.qualityXhigh",
  ultra: "imageTo3d.qualityUltra",
}

const grouped = (n: number): string => n.toLocaleString("en-US")

/**
 * Why a run cannot be sent, as the editor says it in the person's language —
 * the config panel under its fields, the executor in its toast. The route's
 * 400 and the workflow node's error say the same in English
 * (`imageModel3dProblemText`).
 */
export function problemMessage(problem: ImageModel3dProblem): ProblemMessage {
  switch (problem.code) {
    case "detail-needs-high":
      return { key: "imageTo3d.problemDetailNeedsHigh" }
    case "detail-unknown":
      return { key: "imageTo3d.problemDetailUnknown" }
    case "stl-textured":
      return { key: "imageTo3d.problemStlTextured" }
    case "face-count-whole":
      return { key: "imageTo3d.problemFaceCountWhole" }
    case "face-count-range":
      return { key: "imageTo3d.problemFaceCountRange", vars: { min: grouped(problem.min), max: grouped(problem.max) }, varKeys: { quality: QUALITY_KEYS[problem.quality] } }
  }
}

/** Why the wired photos cannot be sent, in the person's language. */
export function imagesProblemMessage(code: ImageModel3dImagesProblem, view: ImageModel3dView | undefined): ProblemMessage {
  if (code === "front-missing" || view === undefined) return { key: "imageTo3d.problemFrontMissing" }
  return { key: code === "view-empty" ? "imageTo3d.problemViewEmpty" : "imageTo3d.problemViewNotImage", varKeys: { view: VIEW_KEYS[view] } }
}

/** A problem message's values, the ones that are keys of their own translated. */
export function problemVars(m: ProblemMessage, say: (key: MessageKey) => string = tx): Record<string, string | number> {
  return { ...m.vars, ...Object.fromEntries(Object.entries(m.varKeys ?? {}).map(([name, key]) => [name, say(key)])) }
}

// The editor's DAG executor: the wired photos and the node's settings → a
// video-queue job → the model landed as a file on the node (the kit's model
// landing). The photos and the settings go through the same render-rules
// helpers as the route and the server payload, so the request a canvas run
// sends is the one a server run sends; a run the server would refuse stops
// here with its sentence, before anything is sent.
export const executor: UnitExecutor = {
  execute(node, kit: UnitExecKit) {
    // Run only for an image-to-3d node (UNIT_EXECUTORS is keyed by type).
    if (!isNodeOf(node, "image-to-3d")) return Promise.reject(new Error("Not an image-to-3d node"))
    const d = node.data
    const wired = imageModel3dWiredImages(kit.inputs.unitInputs)
    const problem = imageModel3dProblem(d)
    const refusal = wired.code ? imagesProblemMessage(wired.code, wired.view) : problem ? problemMessage(problem) : undefined
    if (refusal) {
      const message = kit.nodeRunError(refusal.key, problemVars(refusal))
      toast.error(message)
      return Promise.reject(new Error(message))
    }
    const request = { ...imageModel3dRequestImages(wired.images), ...imageModel3dRunSettings(d) } as ImageTo3dRequest
    return kit.runModelNode(() => imageTo3dApi(request, kit.userId), definition.label)
  },
}
