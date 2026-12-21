// @test-units-by-name checks the estimate of a Still to Video node wired to an audio upload.
import { describe, it, expect, vi } from "vitest"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { estimateNodeCredits } from "../types"
import { estimateRunCredits } from "../estimate-run-credits"

vi.mock("@/ee/hooks/use-model-credits", () => ({
  getCachedCredits: () => 2,
  getCachedVideoProCredits: vi.fn(),
}))

describe("Still to Video quote", () => {
  it("scales both the cached minute rate and the fallback by the wired length", () => {
    const video = { id: "v", type: "still-to-video", data: { resolution: "4K" } } as WorkflowNode
    const audio = { id: "a", type: "upload-audio", data: { url: "https://m.test/a.mp3", metadata: { durationSeconds: 25 } } } as WorkflowNode
    const edge = { source: "a", target: "v", targetHandle: "audio" } as WorkflowEdge
    expect(estimateNodeCredits(video, [edge], [video, audio])).toBe(5)
    expect(estimateRunCredits([video], [video, audio], [edge], () => undefined)).toBe(5)
    expect(estimateRunCredits([video], [video, audio], [edge], () => 3)).toBe(8)
    expect(estimateRunCredits([video], [video], [], () => 2)).toBe(12)
  })
})
