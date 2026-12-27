import { describe, it, expect, vi, beforeEach } from "vitest"
import type { UnitExecKit } from "../../exec-kit"
import type { WorkflowNode } from "@/types/nodes"

const m = vi.hoisted(() => ({ toastError: vi.fn(), sunoRemoveFxApi: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: m.toastError } }))
vi.mock("../api", () => ({ sunoRemoveFxApi: m.sunoRemoveFxApi }))

import { executor } from "../exec"

const node = (data: Record<string, unknown> = {}) =>
  ({ id: "n1", type: "suno-remove-fx", position: { x: 0, y: 0 }, data: { label: "Remove FX", fieldMappings: {}, ...data } }) as unknown as WorkflowNode

function kit(over: Partial<UnitExecKit> = {}): UnitExecKit {
  return {
    inputs: {},
    overrideMediaUrl: undefined,
    userId: "user-1",
    runProcessingNode: vi.fn(async (start: () => Promise<{ jobId: string }>) => { await start(); return "https://r2.test/dry.mp3" }),
    nodeRunError: vi.fn((key: string) => `Node "Remove FX": ${key}`),
    setUserPromptTemplate: vi.fn(),
    nodeData: () => undefined,
    updateNodeData: vi.fn(),
    ...over,
  } as UnitExecKit
}

beforeEach(() => {
  m.toastError.mockReset()
  m.sunoRemoveFxApi.mockReset().mockResolvedValue({ jobId: "job-1" })
})

describe("Remove FX executor", () => {
  it("starts a job on the wired audio's file and polls it into generatedAudioUrl", async () => {
    const k = kit({ inputs: { audioUrl: "https://media.test/wired.mp3" } })
    await expect(executor.execute(node({ audioUrl: "https://media.test/own.mp3" }), k)).resolves.toBe("https://r2.test/dry.mp3")
    expect(m.sunoRemoveFxApi).toHaveBeenCalledWith("https://media.test/wired.mp3", "user-1")
    expect(k.runProcessingNode).toHaveBeenCalledWith(expect.any(Function), "generatedAudioUrl", "Remove FX")
  })

  it("a list fan-out's media URL wins over the wired audio; with neither, the node's own audio", async () => {
    await executor.execute(node(), kit({ inputs: { audioUrl: "https://media.test/wired.mp3" }, overrideMediaUrl: "https://media.test/item.mp3" }))
    expect(m.sunoRemoveFxApi).toHaveBeenLastCalledWith("https://media.test/item.mp3", "user-1")
    await executor.execute(node({ audioUrl: "https://media.test/own.mp3" }), kit())
    expect(m.sunoRemoveFxApi).toHaveBeenLastCalledWith("https://media.test/own.mp3", "user-1")
  })

  it("no audio: a toast in the node's name, and the run is refused before any request", async () => {
    const k = kit()
    await expect(executor.execute(node(), k)).rejects.toThrow("sunoRemoveFx.noAudio")
    expect(k.nodeRunError).toHaveBeenCalledWith("sunoRemoveFx.noAudio")
    expect(m.toastError).toHaveBeenCalledWith('Node "Remove FX": sunoRemoveFx.noAudio')
    expect(m.sunoRemoveFxApi).not.toHaveBeenCalled()
  })
})
