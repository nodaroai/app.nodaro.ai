import { toast } from "sonner"
import {
  MESH_TEXTURE_LINK_MAX_LENGTH,
  MESH_TEXTURE_MODEL_FIELD,
  imageModel3dRequestImages,
  imageModel3dWiredImages,
  meshTextureModel,
  meshTextureProblem,
  meshTextureRunSettings,
  type ImageModel3dImagesProblem,
  type ImageModel3dView,
  type MeshTextureModelProblem,
  type MeshTextureProblem,
} from "@nodaro/render-rules"
import { tx, type MessageKey } from "@/lib/i18n"
import { generateIdempotencyKey } from "@/lib/idempotency-key"
import { isNodeOf } from "@/lib/workflow-node"
import type { UnitExecKit, UnitExecutor } from "../exec-kit"
import { textureAMeshApi, type TextureAMeshRequest } from "./api"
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
  front: "textureMesh.pipFront",
  back: "textureMesh.pipBack",
  left: "textureMesh.pipLeft",
  right: "textureMesh.pipRight",
  top: "textureMesh.pipTop",
  bottom: "textureMesh.pipBottom",
}

/**
 * Why a run's settings cannot be sent, as the editor says it in the person's
 * language — the config panel under its fields, the executor in its toast. The
 * route's 400 and the workflow node's error say the same in English
 * (`meshTextureProblemText`).
 */
export function problemMessage(problem: MeshTextureProblem): ProblemMessage {
  switch (problem.code) {
    case "resolution-unknown": return { key: "textureMesh.problemResolution" }
    case "format-unknown": return { key: "textureMesh.problemFormat" }
    case "stl-format": return { key: "textureMesh.problemStlFormat" }
    case "preserve-uv-unknown": return { key: "textureMesh.problemPreserveUv" }
  }
}

/** Why the model to texture cannot be sent, in the person's language. */
export function modelProblemMessage(code: MeshTextureModelProblem, format: string | undefined): ProblemMessage {
  switch (code) {
    case "model-missing": return { key: "textureMesh.problemModelMissing" }
    case "model-empty": return { key: "textureMesh.problemModelEmpty" }
    case "model-not-link": return { key: "textureMesh.problemModelNotLink" }
    case "model-link-long": return { key: "textureMesh.problemModelLinkLong", vars: { max: MESH_TEXTURE_LINK_MAX_LENGTH } }
    case "model-format": return { key: "textureMesh.problemModelFormat", vars: { format: format ?? "" } }
  }
}

/** Why the wired photos cannot be sent, in the person's language. */
export function imagesProblemMessage(code: ImageModel3dImagesProblem, view: ImageModel3dView | undefined): ProblemMessage {
  if (code === "front-missing" || view === undefined) return { key: "textureMesh.problemFrontMissing" }
  return { key: code === "view-empty" ? "textureMesh.problemViewEmpty" : "textureMesh.problemViewNotImage", varKeys: { view: VIEW_KEYS[view] } }
}

/** A problem message's values, the ones that are keys of their own translated. */
export function problemVars(m: ProblemMessage, say: (key: MessageKey) => string = tx): Record<string, string | number> {
  return { ...m.vars, ...Object.fromEntries(Object.entries(m.varKeys ?? {}).map(([name, key]) => [name, say(key)])) }
}

/**
 * Why a run of a node cannot be sent, or undefined: its model first, then its
 * photos, then its settings — the order the server's payload refuses in.
 */
export function runRefusal(unitInputs: Readonly<Record<string, unknown>> | null | undefined, data: Readonly<Record<string, unknown>>): ProblemMessage | undefined {
  const model = meshTextureModel(unitInputs, data)
  if (model.code) return modelProblemMessage(model.code, model.format)
  const wired = imageModel3dWiredImages(unitInputs)
  if (wired.code) return imagesProblemMessage(wired.code, wired.view)
  const problem = meshTextureProblem(data)
  return problem ? problemMessage(problem) : undefined
}

// The editor's DAG executor: the wired model (or the node's link), the wired
// photos and the node's settings → a video-queue job → the textured model
// landed as a file on the node (the kit's model landing). The model, the
// photos and the settings go through the same render-rules helpers as the
// route and the server payload, so the request a canvas run sends is the one a
// server run sends; a run the server would refuse on its settings or its link
// stops here with its sentence, before anything is sent. A linked model's file
// (its bytes and its size) is judged by the job, which copies it after the
// hold and is refunded in full when the file cannot be used. One press is one
// Idempotency-Key, so a request repeated after a lost answer starts no second
// job and holds nothing twice.
export const executor: UnitExecutor = {
  execute(node, kit: UnitExecKit) {
    // Run only for a texture-a-mesh node (UNIT_EXECUTORS is keyed by type).
    if (!isNodeOf(node, "texture-a-mesh")) return Promise.reject(new Error("Not a texture-a-mesh node"))
    const d = node.data
    const refusal = runRefusal(kit.inputs.unitInputs, d)
    if (refusal) {
      const message = kit.nodeRunError(refusal.key, problemVars(refusal))
      toast.error(message)
      return Promise.reject(new Error(message))
    }
    const request = {
      [MESH_TEXTURE_MODEL_FIELD]: meshTextureModel(kit.inputs.unitInputs, d).url,
      ...imageModel3dRequestImages(imageModel3dWiredImages(kit.inputs.unitInputs).images),
      ...meshTextureRunSettings(d),
    } as TextureAMeshRequest
    const idempotencyKey = generateIdempotencyKey()
    return kit.runModelNode(() => textureAMeshApi(request, kit.userId, idempotencyKey), definition.label)
  },
}
