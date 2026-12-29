// @test-watches frontend/src/nodes/** backend/src/nodes/**
/**
 * The first input that takes a 3D model (decided 2026-12-27): a node that
 * makes a 3D model connects to it, and nothing else does. The photo inputs
 * take pictures only, and the node's own output is a 3D model, which goes
 * where any 3D model goes.
 */
import { describe, expect, it } from "vitest"
import { isValidWorkflowConnection } from "@/lib/connection-validation"
import { HANDLE_OUTPUT_TYPES } from "@/lib/handle-output-types"
import { getCompatibleNodes } from "@/lib/node-compatibility"
import { getNodeOptions } from "@/lib/node-options"
import { NODE_DEFINITIONS } from "@/types/nodes"
import { MODEL3D_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { IMAGE_MODEL3D_IMAGE_INPUTS, MESH_TEXTURE_MODEL_INPUT } from "@nodaro/render-rules"
import { definition } from "../definition.generated"

const TYPE = definition.type
const OUT = "model-out"
const connect = (sourceType: string, sourceHandle: string, targetType: string, targetHandle: string | null) =>
  isValidWorkflowConnection({ source: "s", target: "t", sourceHandle, targetHandle }, (id) => (id === "s" ? sourceType : targetType))

describe("the 3D model input", () => {
  it("is declared to take a 3D model and nothing else, with no data field", () => {
    const input = definition.handles.inputs.find((h) => h.id === MESH_TEXTURE_MODEL_INPUT)
    expect(input?.accepts).toEqual(["model3d"])
    expect(input).not.toHaveProperty("field")
    expect(definition.handles.inputs.map((h) => h.id)).toEqual([MESH_TEXTURE_MODEL_INPUT, ...IMAGE_MODEL3D_IMAGE_INPUTS])
  })

  it("takes the 3D model of every node that makes one", () => {
    expect([...MODEL3D_PRODUCER_TYPES].sort()).toEqual(["image-to-3d", TYPE].sort())
    expect(connect("image-to-3d", "model", TYPE, MESH_TEXTURE_MODEL_INPUT)).toBe(true)
    // A textured model can be textured again.
    expect(connect(TYPE, OUT, TYPE, MESH_TEXTURE_MODEL_INPUT)).toBe(true)
  })

  it.each([
    ["an image", "upload-image", "image"],
    ["a generated image", "generate-image", "image"],
    ["a video", "upload-video", "video"],
    ["a generated video", "generate-video", "video"],
    ["a sound", "upload-audio", "audio"],
    ["a text", "text-prompt", "text"],
    ["a 3D scene render", "pro-3d-render", "video"],
  ])("refuses %s", (_name, sourceType, sourceHandle) => {
    expect(connect(sourceType, sourceHandle, TYPE, MESH_TEXTURE_MODEL_INPUT)).toBe(false)
  })

  it("is taken by no node that does not make a 3D model: swept over every node's every output", () => {
    const accepted: string[] = []
    for (const def of NODE_DEFINITIONS) {
      if (MODEL3D_PRODUCER_TYPES.has(def.type)) continue
      for (const handle of def.outputs) if (connect(def.type, handle, TYPE, MESH_TEXTURE_MODEL_INPUT)) accepted.push(`${def.type}:${handle}`)
    }
    expect(accepted).toEqual([])
  })

  it("the add-node popup offers exactly the nodes that make a 3D model for it, and this node for a 3D model output", () => {
    const options = getNodeOptions()
    const forInput = getCompatibleNodes(MESH_TEXTURE_MODEL_INPUT, "target", options, TYPE)
    expect(forInput.direct.map((o) => o.type)).toEqual(["image-to-3d"])
    expect(forInput.compatible).toEqual([])
    const forOutput = getCompatibleNodes("model", "source", options, "image-to-3d")
    expect(forOutput.direct.map((o) => o.type)).toEqual([TYPE])
    expect(forOutput.compatible).toEqual([])
  })
})

describe("the photo inputs", () => {
  it.each(IMAGE_MODEL3D_IMAGE_INPUTS)("%s takes a picture", (view) => {
    expect(connect("upload-image", "image", TYPE, view)).toBe(true)
    expect(connect("generate-image", "image", TYPE, view)).toBe(true)
  })

  it.each(IMAGE_MODEL3D_IMAGE_INPUTS)("%s refuses a video, a sound, a text and a 3D model", (view) => {
    expect(connect("upload-video", "video", TYPE, view)).toBe(false)
    expect(connect("upload-audio", "audio", TYPE, view)).toBe(false)
    expect(connect("text-prompt", "text", TYPE, view)).toBe(false)
    expect(connect("image-to-3d", "model", TYPE, view)).toBe(false)
  })
})

describe("the textured 3D model output", () => {
  it("is the node's one output, typed model3d", () => {
    expect(definition.handles.outputs.map((o) => o.id)).toEqual([OUT])
    expect(HANDLE_OUTPUT_TYPES[TYPE]).toEqual({ [OUT]: "model3d" })
    expect(MODEL3D_PRODUCER_TYPES.has(TYPE)).toBe(true)
  })

  it("connects exactly where Image to 3D's 3D model connects: swept over every node's every input", () => {
    const takers = (sourceType: string, sourceHandle: string): string[] => {
      const accepted: string[] = []
      for (const def of NODE_DEFINITIONS) {
        for (const handle of [...def.inputs, null] as ReadonlyArray<string | null>) {
          if (connect(sourceType, sourceHandle, def.type, handle)) accepted.push(`${def.type}:${handle}`)
        }
      }
      return accepted
    }
    expect(takers(TYPE, OUT)).toEqual(takers("image-to-3d", "model"))
    expect(takers(TYPE, OUT)).toEqual([`${TYPE}:${MESH_TEXTURE_MODEL_INPUT}`])
  })

  it.each(["preview", "save-to-storage", "webhook-output", "generate-image", "generate-video", "pro-3d-render", "edit-3d-scene", "generate-3d-scene", "render-3d-scene", "llm-chat"])("is refused by %s, whatever handle it is dropped on", (target) => {
    expect(connect(TYPE, OUT, target, "in")).toBe(false)
    expect(connect(TYPE, OUT, target, null)).toBe(false)
  })
})
