// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * A 3D model is a kind of its own (decided 2026-12-27): its output connects
 * only to an input declared to take a 3D model (the texturing node's, the one
 * such input today), and the node's photo inputs take pictures only.
 */
import { describe, expect, it } from "vitest"
import { isValidWorkflowConnection } from "@/lib/connection-validation"
import { HANDLE_OUTPUT_TYPES } from "@/lib/handle-output-types"
import { HANDLE_COLORS } from "@/lib/handle-colors"
import { NODE_DEFINITIONS } from "@/types/nodes"
import { MODEL3D_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { IMAGE_MODEL3D_IMAGE_INPUTS } from "@nodaro/render-rules"
import { definition } from "../definition.generated"

const TYPE = definition.type
const connect = (sourceType: string, sourceHandle: string, targetType: string, targetHandle: string | null) =>
  isValidWorkflowConnection({ source: "s", target: "t", sourceHandle, targetHandle }, (id) => (id === "s" ? sourceType : targetType))

describe("the 3D model output", () => {
  it("is the node's one output, typed model3d, with a colour of its own", () => {
    expect(definition.handles.outputs.map((o) => o.id)).toEqual(["model"])
    expect(HANDLE_OUTPUT_TYPES[TYPE]).toEqual({ model: "model3d" })
    expect(MODEL3D_PRODUCER_TYPES.has(TYPE)).toBe(true)
    const colours = HANDLE_COLORS as Record<string, string>
    expect(colours.model3d).toBeTruthy()
    expect(Object.entries(colours).filter(([kind, c]) => kind !== "model3d" && c === colours.model3d)).toEqual([])
  })

  it("connects only to an input declared to take a 3D model: Texture a Mesh's model input, and nothing else", () => {
    const accepted: string[] = []
    for (const def of NODE_DEFINITIONS) {
      for (const handle of [...def.inputs, null] as ReadonlyArray<string | null>) {
        if (connect(TYPE, "model", def.type, handle)) accepted.push(`${def.type}:${handle}`)
      }
    }
    expect(accepted).toEqual(["texture-a-mesh:model"])
    // The sweep is over real inputs: the node's own photo inputs are among them.
    expect(NODE_DEFINITIONS.find((d) => d.type === TYPE)?.inputs).toEqual([...IMAGE_MODEL3D_IMAGE_INPUTS])
  })

  it.each(["preview", "save-to-storage", "webhook-output", "generate-image", "generate-video", "pro-3d-render", "llm-chat"])("is refused by %s, whatever handle it is dropped on", (target) => {
    expect(connect(TYPE, "model", target, "in")).toBe(false)
    expect(connect(TYPE, "model", target, null)).toBe(false)
  })
})

describe("the photo inputs", () => {
  it.each(IMAGE_MODEL3D_IMAGE_INPUTS)("%s takes a picture", (view) => {
    expect(connect("upload-image", "image", TYPE, view)).toBe(true)
    expect(connect("generate-image", "image", TYPE, view)).toBe(true)
  })

  it.each(IMAGE_MODEL3D_IMAGE_INPUTS)("%s refuses a video, a sound and a text", (view) => {
    expect(connect("upload-video", "video", TYPE, view)).toBe(false)
    expect(connect("upload-audio", "audio", TYPE, view)).toBe(false)
    expect(connect("text-prompt", "text", TYPE, view)).toBe(false)
  })

  it("a 3D model does not feed another Image to 3D's photos", () => {
    for (const view of IMAGE_MODEL3D_IMAGE_INPUTS) expect(connect(TYPE, "model", TYPE, view)).toBe(false)
  })
})
