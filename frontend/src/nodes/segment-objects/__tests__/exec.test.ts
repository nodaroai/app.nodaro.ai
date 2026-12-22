import { describe, it, expect, vi, beforeEach } from "vitest"
import type { UnitExecKit } from "../../exec-kit"
import type { WorkflowNode } from "@/types/nodes"

const m = vi.hoisted(() => ({ toastError: vi.fn(), segmentObjectsApi: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: m.toastError } }))
vi.mock("../api", () => ({ segmentObjectsApi: m.segmentObjectsApi }))

import { executor } from "../exec"
import { definition } from "../definition.generated"

const node = (data: Record<string, unknown> = {}) =>
  ({ id: "n1", type: definition.type, position: { x: 0, y: 0 }, data: { ...definition.defaultData, ...data } }) as unknown as WorkflowNode

function kit(over: Partial<UnitExecKit> = {}): UnitExecKit {
  return {
    inputs: {},
    overrideMediaUrl: undefined,
    userId: "user-1",
    runProcessingNode: vi.fn(async (start: () => Promise<{ jobId: string }>) => { await start(); return "https://r2.test/cut-1.png" }),
    runJsonNode: vi.fn(),
    nodeRunError: vi.fn((key: string, vars?: Record<string, unknown>) => `Node "Segment Objects": ${key}${vars ? ` ${JSON.stringify(vars)}` : ""}`),
    setUserPromptTemplate: vi.fn(),
    nodeData: () => undefined,
    updateNodeData: vi.fn(),
    ...over,
  } as UnitExecKit
}

beforeEach(() => {
  m.toastError.mockReset()
  m.segmentObjectsApi.mockReset().mockResolvedValue({ jobId: "job-1" })
})

describe("segment-objects executor", () => {
  it("starts a job on the wired image with the names trimmed and the defaults, and polls its first cutout into generatedImageUrl", async () => {
    const k = kit({ inputs: { imageUrl: "https://media.test/wired.png" } })
    await expect(executor.execute(node({ imageUrl: "https://media.test/own.png", objects: [" the red mug ", "the laptop"] }), k)).resolves.toBe("https://r2.test/cut-1.png")
    expect(m.segmentObjectsApi).toHaveBeenCalledWith({ imageUrl: "https://media.test/wired.png", objects: ["the red mug", "the laptop"], placement: "original", resolution: "1K" }, "user-1")
    expect(k.runProcessingNode).toHaveBeenCalledWith(expect.any(Function), "generatedImageUrl", definition.label)
  })

  it("a list fan-out's item wins over the wired image; with neither, the image uploaded on the node", async () => {
    await executor.execute(node({ objects: ["a"] }), kit({ inputs: { imageUrl: "https://media.test/wired.png" }, overrideMediaUrl: "https://media.test/item.png" }))
    expect(m.segmentObjectsApi).toHaveBeenLastCalledWith(expect.objectContaining({ imageUrl: "https://media.test/item.png" }), "user-1")
    await executor.execute(node({ imageUrl: "https://media.test/own.png", objects: ["a"] }), kit())
    expect(m.segmentObjectsApi).toHaveBeenLastCalledWith(expect.objectContaining({ imageUrl: "https://media.test/own.png" }), "user-1")
  })

  it("sends a wired marked copy, alone or with names, and the placement, resolution and prompt", async () => {
    await executor.execute(node({ imageUrl: "https://media.test/own.png", placement: "centered", resolution: "8K", prompt: " keep the shadow " }), kit({ inputs: { unitInputs: { marked: "https://media.test/marked.png" } } }))
    expect(m.segmentObjectsApi).toHaveBeenLastCalledWith({ imageUrl: "https://media.test/own.png", markedImageUrl: "https://media.test/marked.png", placement: "centered", resolution: "8K", prompt: "keep the shadow" }, "user-1")
  })

  it.each([
    ["no names and no marked image", { objects: [] }, {}, "segmentObjects.problemNothingToCut"],
    ["a blank name", { objects: ["a", " "] }, {}, "segmentObjects.problemBlank"],
    ["seven names", { objects: ["a", "b", "c", "d", "e", "f", "g"] }, {}, "segmentObjects.problemCount"],
    ["a marked input that made no picture", { objects: ["a"] }, { unitInputs: { marked: "" } }, "segmentObjects.problemMarkedEmpty"],
  ])("refuses %s in the person's language, before any job starts", async (_name, data, inputs, key) => {
    const k = kit({ inputs })
    await expect(executor.execute(node({ imageUrl: "https://media.test/own.png", ...data }), k)).rejects.toThrow(key)
    expect(m.toastError).toHaveBeenCalledWith(expect.stringContaining(key))
    expect(m.segmentObjectsApi).not.toHaveBeenCalled()
  })

  it("no image at all: the source-image toast, no job", async () => {
    await expect(executor.execute(node({ objects: ["a"] }), kit())).rejects.toThrow("No image")
    expect(m.toastError).toHaveBeenCalledWith(expect.stringContaining("nodeRun.noSourceImageFoundWire"))
    expect(m.segmentObjectsApi).not.toHaveBeenCalled()
  })
})
