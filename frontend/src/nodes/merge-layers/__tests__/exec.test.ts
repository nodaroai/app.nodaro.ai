import { describe, it, expect, vi, beforeEach } from "vitest"
import type { UnitExecKit } from "../../exec-kit"
import type { WorkflowNode } from "@/types/nodes"

const m = vi.hoisted(() => ({ toastError: vi.fn(), mergeLayersApi: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: m.toastError } }))
vi.mock("../api", () => ({ mergeLayersApi: m.mergeLayersApi }))

import { executor, layerDataList, problemMessage } from "../exec"
import { definition } from "../definition.generated"

const BASE = "https://media.test/base.png"
const A = "https://media.test/a.png"
const B = "https://media.test/b.png"
const DATA = [{ url: A, zIndex: 1, boxNormalized: { x1: 0, y1: 0, x2: 500, y2: 500 } }, { url: B, zIndex: 2 }]

const node = (data: Record<string, unknown> = {}) =>
  ({ id: "n1", type: definition.type, position: { x: 0, y: 0 }, data: { ...definition.defaultData, ...data } }) as unknown as WorkflowNode

function kit(over: Partial<UnitExecKit> = {}): UnitExecKit {
  return {
    inputs: {},
    overrideMediaUrl: undefined,
    userId: "user-1",
    runProcessingNode: vi.fn(async (start: () => Promise<{ jobId: string }>) => { await start(); return "https://r2.test/merged.png" }),
    runJsonNode: vi.fn(),
    nodeRunError: vi.fn((key: string) => key),
    setUserPromptTemplate: vi.fn(),
    nodeData: () => undefined,
    updateNodeData: vi.fn(),
    ...over,
  } as UnitExecKit
}
const wired = (entries: unknown, imageUrl: string | undefined = BASE) => ({ imageUrl, unitInputs: { layerData: typeof entries === "string" ? entries : JSON.stringify(entries) } })

beforeEach(() => {
  m.toastError.mockReset()
  m.mergeLayersApi.mockReset().mockResolvedValue({ jobId: "job-1" })
})

describe("merge-layers executor", () => {
  it("sends the wired base and the wired layer data as a list, at the defaults, polled into generatedImageUrl", async () => {
    const k = kit({ inputs: wired(DATA) })
    await expect(executor.execute(node(), k)).resolves.toBe("https://r2.test/merged.png")
    expect(m.mergeLayersApi).toHaveBeenCalledWith({ imageUrl: BASE, layerData: DATA, format: "png" }, "user-1", expect.any(String))
    expect(k.runProcessingNode).toHaveBeenCalledWith(expect.any(Function), "generatedImageUrl", definition.label)
  })

  it("one Idempotency-Key per press: the same key however often the request is sent, a new one on the next press", async () => {
    const k = kit({ inputs: wired(DATA) })
    // The run helper may send the request again (a lost answer): the same press, the same key.
    vi.mocked(k.runProcessingNode).mockImplementation(async (start) => {
      await start()
      await start()
      return "https://r/merged.png"
    })
    await executor.execute(node(), k)
    await executor.execute(node(), k)
    const keys = m.mergeLayersApi.mock.calls.map((c) => c[2] as string)
    expect(keys[0]).toMatch(/\S{8,}/)
    expect(keys[1]).toBe(keys[0])
    expect(keys[3]).toBe(keys[2])
    expect(keys[2]).not.toBe(keys[0])
  })

  it("the node's settings ride along; a list's item is the base, then the wire, then the node's own picture", async () => {
    await executor.execute(node({ layersToMerge: [2], format: "jpeg", imageUrl: "https://media.test/own.png" }), kit({ inputs: wired(DATA), overrideMediaUrl: "https://media.test/item.png" }))
    expect(m.mergeLayersApi).toHaveBeenLastCalledWith({ imageUrl: "https://media.test/item.png", layerData: DATA, layersToMerge: [2], format: "jpeg" }, "user-1", expect.any(String))
    await executor.execute(node({ imageUrl: "https://media.test/own.png" }), kit({ inputs: { unitInputs: { layerData: JSON.stringify(DATA) } } }))
    expect(m.mergeLayersApi).toHaveBeenLastCalledWith({ imageUrl: "https://media.test/own.png", layerData: DATA, format: "png" }, "user-1", expect.any(String))
  })

  it("refuses before any request: no base, no layer data, data that is not a list, a place that is not in the list", async () => {
    for (const [data, inputs, key] of [
      [{}, { unitInputs: { layerData: JSON.stringify(DATA) } }, "mergeLayers.problemNoBase"],
      [{}, { imageUrl: BASE }, "mergeLayers.problemNoLayers"],
      [{}, wired(""), "mergeLayers.problemNoLayers"],
      [{}, wired("{oops"), "mergeLayers.problemDataUnreadable"],
      [{}, wired('{"url":"x"}'), "mergeLayers.problemDataUnreadable"],
      [{ layersToMerge: [5] }, wired(DATA), "mergeLayers.problemSelectionMissing"],
    ] as const) {
      await expect(executor.execute(node(data), kit({ inputs }))).rejects.toThrow()
      expect(m.toastError, key).toHaveBeenLastCalledWith(key)
    }
    expect(m.mergeLayersApi).not.toHaveBeenCalled()
  })

  it("a refusal names what it counted", () => {
    expect(problemMessage({ code: "selection-missing", position: 5, count: 2 })).toEqual({ key: "mergeLayers.problemSelectionMissing", vars: { n: 5, count: 2 } })
    expect(problemMessage({ code: "box-invalid", position: 3 })).toEqual({ key: "mergeLayers.problemBoxInvalid", vars: { n: 3 } })
    expect(problemMessage({ code: "too-many-layers", count: 120 })).toEqual({ key: "mergeLayers.problemTooMany", vars: { count: 120, max: 100 } })
  })

  it("layerDataList reads the wire's text as a list, and anything else as none", () => {
    expect(layerDataList(JSON.stringify(DATA))).toEqual(DATA)
    expect(layerDataList("")).toEqual([])
    expect(layerDataList("{}")).toEqual([])
    expect(layerDataList(undefined)).toEqual([])
  })
})
