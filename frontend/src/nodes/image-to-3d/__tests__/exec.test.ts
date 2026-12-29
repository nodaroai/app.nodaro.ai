import { describe, it, expect, vi, beforeEach } from "vitest"
import type { UnitExecKit } from "../../exec-kit"
import type { WorkflowNode } from "@/types/nodes"

const m = vi.hoisted(() => ({ toastError: vi.fn(), imageTo3dApi: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: m.toastError } }))
vi.mock("../api", () => ({ imageTo3dApi: m.imageTo3dApi }))

import { executor } from "../exec"
import { staleSettingsPatch } from "../config"
import { creditId } from "../price-id"
import { definition } from "../definition.generated"

const FRONT = "https://media.test/front.png"
const node = (data: Record<string, unknown> = {}) =>
  ({ id: "n1", type: definition.type, position: { x: 0, y: 0 }, data: { ...definition.defaultData, ...data } }) as unknown as WorkflowNode

function kit(over: Partial<UnitExecKit> = {}): UnitExecKit {
  return {
    inputs: { unitInputs: { front: FRONT } },
    overrideMediaUrl: undefined,
    userId: "user-1",
    runProcessingNode: vi.fn(),
    runJsonNode: vi.fn(),
    runModelNode: vi.fn(async (start: () => Promise<{ jobId: string }>) => { await start(); return "https://r2.test/models/j1.glb" }),
    nodeRunError: vi.fn((key: string, vars?: Record<string, unknown>) => `Node "Image to 3D": ${key}${vars ? ` ${JSON.stringify(vars)}` : ""}`),
    setUserPromptTemplate: vi.fn(),
    nodeData: () => undefined,
    updateNodeData: vi.fn(),
    ...over,
  } as UnitExecKit
}

beforeEach(() => {
  m.toastError.mockReset()
  m.imageTo3dApi.mockReset().mockResolvedValue({ jobId: "job-1" })
})

describe("image-to-3d executor", () => {
  it("starts a job on the front photo with the defaults, and lands the model through the kit's model landing", async () => {
    const k = kit()
    await expect(executor.execute(node(), k)).resolves.toBe("https://r2.test/models/j1.glb")
    expect(m.imageTo3dApi).toHaveBeenCalledWith({ frontImageUrl: FRONT, geometryQuality: "medium", texture: "4k", fileFormat: "glb" }, "user-1")
    expect(k.runModelNode).toHaveBeenCalledWith(expect.any(Function), definition.label)
    expect(k.runProcessingNode).not.toHaveBeenCalled()
  })

  it("sends every wired view under its own field, and the face count and geometry detail only when set", async () => {
    const views = { front: FRONT, back: "https://media.test/back.png", left: "https://media.test/left.png", right: "https://media.test/right.png", top: "https://media.test/top.png", bottom: "https://media.test/bottom.png" }
    await executor.execute(node({ geometryQuality: "high", texture: "none", fileFormat: "stl", faceCount: 500_000, geometryDetail: "micro" }), kit({ inputs: { unitInputs: views } }))
    expect(m.imageTo3dApi).toHaveBeenLastCalledWith({
      frontImageUrl: FRONT, backImageUrl: views.back, leftImageUrl: views.left, rightImageUrl: views.right, topImageUrl: views.top, bottomImageUrl: views.bottom,
      geometryQuality: "high", texture: "none", fileFormat: "stl", faceCount: 500_000, geometryDetail: "micro",
    }, "user-1")
  })

  it.each([
    ["no front photo", {}, { unitInputs: {} }, "imageTo3d.problemFrontMissing"],
    ["a view wired to a node that made no picture", {}, { unitInputs: { front: FRONT, back: "" } }, "imageTo3d.problemViewEmpty"],
    ["a geometry detail below High quality", { geometryQuality: "medium", geometryDetail: "micro" }, undefined, "imageTo3d.problemDetailNeedsHigh"],
    ["STL with a texture", { fileFormat: "stl", texture: "4k" }, undefined, "imageTo3d.problemStlTextured"],
    ["a face count outside the quality's range", { geometryQuality: "low", faceCount: 600_000 }, undefined, "imageTo3d.problemFaceCountRange"],
    ["a face count that is not a whole number", { faceCount: 40_000.5 }, undefined, "imageTo3d.problemFaceCountWhole"],
  ])("refuses %s in the person's language, before any job starts", async (_name, data, inputs, key) => {
    const k = kit(inputs ? { inputs } : {})
    await expect(executor.execute(node(data), k)).rejects.toThrow(key)
    expect(m.imageTo3dApi).not.toHaveBeenCalled()
    expect(k.runModelNode).not.toHaveBeenCalled()
    expect(m.toastError).toHaveBeenCalledTimes(1)
  })
})

describe("the settings a stored node drops (staleSettingsPatch)", () => {
  it("clears a geometry detail below High quality, and keeps it from High up", () => {
    expect(staleSettingsPatch({ geometryQuality: "medium", geometryDetail: "micro" })).toEqual({ geometryDetail: undefined })
    expect(staleSettingsPatch({ geometryQuality: "low", geometryDetail: "smooth" })).toEqual({ geometryDetail: undefined })
    for (const q of ["high", "xhigh", "ultra"]) expect(staleSettingsPatch({ geometryQuality: q, geometryDetail: "micro", texture: "none" })).toEqual({})
  })

  it("moves STL back to GLB when a texture is on, and keeps it with no texture", () => {
    expect(staleSettingsPatch({ fileFormat: "stl", texture: "4k" })).toEqual({ fileFormat: "glb" })
    expect(staleSettingsPatch({ fileFormat: "stl", texture: "8k" })).toEqual({ fileFormat: "glb" })
    // No texture stored reads as the default (4K): STL does not go with it.
    expect(staleSettingsPatch({ fileFormat: "stl" })).toEqual({ fileFormat: "glb" })
    expect(staleSettingsPatch({ fileFormat: "stl", texture: "none" })).toEqual({})
  })

  it("changes nothing on the defaults", () => {
    expect(staleSettingsPatch(definition.defaultData)).toEqual({})
  })
})

describe("the Run price's id", () => {
  it.each([
    [{}, "image-to-3d:medium:4k"],
    [{ geometryQuality: "low", texture: "none" }, "image-to-3d:low:none"],
    [{ geometryQuality: "ultra", texture: "8k", fileFormat: "obj", faceCount: 3_000_000 }, "image-to-3d:ultra:8k"],
    [{ geometryQuality: "nonsense", texture: "16k" }, "image-to-3d:medium:4k"],
  ])("%j is priced at %s", (data, id) => {
    expect(creditId(data)).toBe(id)
  })
})
