import { describe, it, expect, vi, beforeEach } from "vitest"
import type { UnitExecKit } from "../../exec-kit"
import type { WorkflowNode } from "@/types/nodes"

const m = vi.hoisted(() => ({ toastError: vi.fn(), textureAMeshApi: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: m.toastError } }))
vi.mock("../api", () => ({ textureAMeshApi: m.textureAMeshApi }))

import { MESH_TEXTURE_FORMATS, MESH_TEXTURE_RESOLUTIONS } from "@nodaro/render-rules"
import { executor, runRefusal } from "../exec"
import { creditId } from "../price-id"
import { definition } from "../definition.generated"

const GLB = "https://r2.test/models/j0.glb"
const FRONT = "https://media.test/front.png"
const node = (data: Record<string, unknown> = {}) =>
  ({ id: "n1", type: definition.type, position: { x: 0, y: 0 }, data: { ...definition.defaultData, ...data } }) as unknown as WorkflowNode

function kit(over: Partial<UnitExecKit> = {}): UnitExecKit {
  return {
    inputs: { unitInputs: { model: GLB, front: FRONT } },
    overrideMediaUrl: undefined,
    userId: "user-1",
    runProcessingNode: vi.fn(),
    runJsonNode: vi.fn(),
    runModelNode: vi.fn(async (start: () => Promise<{ jobId: string }>) => { await start(); return "https://r2.test/models/j1.glb" }),
    nodeRunError: vi.fn((key: string, vars?: Record<string, unknown>) => `Node "Texture a Mesh": ${key}${vars ? ` ${JSON.stringify(vars)}` : ""}`),
    setUserPromptTemplate: vi.fn(),
    nodeData: () => undefined,
    updateNodeData: vi.fn(),
    ...over,
  } as UnitExecKit
}

beforeEach(() => {
  m.toastError.mockReset()
  m.textureAMeshApi.mockReset().mockResolvedValue({ jobId: "job-1" })
})

describe("texture-a-mesh executor", () => {
  it("starts a job on the wired model and front photo with the defaults, and lands the model through the kit's model landing", async () => {
    const k = kit()
    await expect(executor.execute(node(), k)).resolves.toBe("https://r2.test/models/j1.glb")
    expect(m.textureAMeshApi).toHaveBeenCalledWith({ meshUrl: GLB, frontImageUrl: FRONT, textureResolution: "4k", fileFormat: "glb" }, "user-1", expect.stringMatching(/^[0-9a-f-]{36}$/))
    expect(k.runModelNode).toHaveBeenCalledWith(expect.any(Function), definition.label)
    expect(k.runProcessingNode).not.toHaveBeenCalled()
  })

  it("sends every wired view under its own field, and the UV setting only when set", async () => {
    const views = { model: GLB, front: FRONT, back: "https://media.test/back.png", left: "https://media.test/left.png", right: "https://media.test/right.png", top: "https://media.test/top.png", bottom: "https://media.test/bottom.png" }
    await executor.execute(node({ textureResolution: "8k", fileFormat: "fbx", preserveUv: true }), kit({ inputs: { unitInputs: views } }))
    expect(m.textureAMeshApi).toHaveBeenLastCalledWith({
      meshUrl: GLB, frontImageUrl: FRONT, backImageUrl: views.back, leftImageUrl: views.left, rightImageUrl: views.right, topImageUrl: views.top, bottomImageUrl: views.bottom,
      textureResolution: "8k", fileFormat: "fbx", preserveUv: true,
    }, "user-1", expect.any(String))
  })

  it("one press is one Idempotency-Key: a start repeated inside the run sends the same key, the next press a new one", async () => {
    const k = kit({ runModelNode: vi.fn(async (start: () => Promise<{ jobId: string }>) => { await start(); await start(); return "https://r2.test/models/j1.glb" }) })
    await executor.execute(node(), k)
    await executor.execute(node(), k)
    const keys = m.textureAMeshApi.mock.calls.map((c) => c[2] as string)
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).toBe(keys[3])
    expect(keys[0]).not.toBe(keys[2])
  })

  it("uses the node's link when no model is wired, and the wired model ahead of it", async () => {
    await executor.execute(node({ meshUrl: "https://files.test/chair.glb" }), kit({ inputs: { unitInputs: { front: FRONT } } }))
    expect(m.textureAMeshApi.mock.calls[0]![0].meshUrl).toBe("https://files.test/chair.glb")
    await executor.execute(node({ meshUrl: "https://files.test/chair.glb" }), kit())
    expect(m.textureAMeshApi.mock.calls[1]![0].meshUrl).toBe(GLB)
  })

  it.each([
    ["no model", {}, { unitInputs: { front: FRONT } }, "textureMesh.problemModelMissing"],
    ["a model input wired to a node that made a package, or nothing", {}, { unitInputs: { model: "", front: FRONT } }, "textureMesh.problemModelEmpty"],
    ["a wired USDZ model", {}, { unitInputs: { model: "https://r2.test/models/j0.usdz", front: FRONT } }, "textureMesh.problemModelFormat"],
    ["a wired STL model", {}, { unitInputs: { model: "https://r2.test/models/j0.stl", front: FRONT } }, "textureMesh.problemModelFormat"],
    ["a link to a ZIP package", { meshUrl: "https://r2.test/models/j0.zip" }, { unitInputs: { front: FRONT } }, "textureMesh.problemModelFormat"],
    ["a link that is not a web address", { meshUrl: "chair.glb" }, { unitInputs: { front: FRONT } }, "textureMesh.problemModelNotLink"],
    ["no front photo", {}, { unitInputs: { model: GLB } }, "textureMesh.problemFrontMissing"],
    ["a view wired to a node that made no picture", {}, { unitInputs: { model: GLB, front: FRONT, back: "" } }, "textureMesh.problemViewEmpty"],
    ["a view wired to something that is not a picture", {}, { unitInputs: { model: GLB, front: FRONT, top: "a chair" } }, "textureMesh.problemViewNotImage"],
    ["STL as the file format", { fileFormat: "stl" }, undefined, "textureMesh.problemStlFormat"],
    ["a texture size off the list", { textureResolution: "2k" }, undefined, "textureMesh.problemResolution"],
    ["a file format off the list", { fileFormat: "ply" }, undefined, "textureMesh.problemFormat"],
    ["a UV setting that is neither on nor off", { preserveUv: "maybe" }, undefined, "textureMesh.problemPreserveUv"],
  ])("refuses %s with its sentence, and sends nothing", async (_name, data, inputs, key) => {
    const k = kit(inputs ? { inputs } : {})
    await expect(executor.execute(node(data), k)).rejects.toThrow(key)
    expect(m.toastError).toHaveBeenCalledTimes(1)
    expect(m.textureAMeshApi).not.toHaveBeenCalled()
    expect(k.runModelNode).not.toHaveBeenCalled()
  })

  it("names the format of a model it refuses", () => {
    expect(runRefusal({ model: "https://r2.test/models/j0.3mf", front: FRONT }, {})).toEqual({ key: "textureMesh.problemModelFormat", vars: { format: "3MF" } })
  })

  it("refuses a node of another type", async () => {
    await expect(executor.execute({ ...node(), type: "image-to-3d" } as unknown as WorkflowNode, kit())).rejects.toThrow("Not a texture-a-mesh node")
  })
})

describe("the price the editor shows", () => {
  it("is the row of the node's texture size, whatever the format and the UV setting", () => {
    expect(creditId(definition.defaultData)).toBe("texture-a-mesh:4k")
    for (const textureResolution of MESH_TEXTURE_RESOLUTIONS) {
      for (const fileFormat of MESH_TEXTURE_FORMATS) {
        for (const preserveUv of [undefined, true, false]) {
          expect(creditId({ textureResolution, fileFormat, preserveUv })).toBe(`texture-a-mesh:${textureResolution}`)
        }
      }
    }
  })

  it("has a price row for every id it can name, at the decided prices", () => {
    expect(definition.priceRows).toEqual({ "texture-a-mesh": 130, "texture-a-mesh:4k": 130, "texture-a-mesh:8k": 195 })
  })
})
