/**
 * The editor's Run refuses a 4K extend of a source the graph knows is not 4K
 * for that model, with a sentence that states that model's rule: Seedance 2.5's
 * short side, or HappyWan Prime's own 4K shapes and pixels (decided 2026-12-19).
 */
import { describe, it, expect } from "vitest"
import { estimateRunCreditLines } from "../estimate-run-credits"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

function graph(provider: string, width: number, height: number): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const nodes = [
    { id: "up", type: "upload-video", position: { x: 0, y: 0 }, data: { label: "Clip", url: "https://cdn/clip.mp4", metadata: { width, height } } },
    { id: "ext", type: "extend-video", position: { x: 0, y: 0 }, data: { label: "Extend", provider, resolution: "4k", duration: 4, prompt: "she walks on" } },
  ] as unknown as WorkflowNode[]
  const edges = [{ id: "e", source: "up", target: "ext", targetHandle: "video" }] as unknown as WorkflowEdge[]
  return { nodes, edges }
}

const refusal = (provider: string, width: number, height: number): string | undefined => {
  const { nodes, edges } = graph(provider, width, height)
  return estimateRunCreditLines([nodes[1]!], nodes, edges, () => 100).find((l) => l.nodeId === "ext")?.unpricedMessage
}

describe("the editor's 4K extend refusal", () => {
  it("HappyWan Prime: a strip as many pixels as 4K but outside its 4K shapes, in the words of its own rule", () => {
    const message = refusal("happywan-prime-extend", 8000, 1040)
    expect(message).toContain("9:16")
    expect(message).toContain("21:9")
    expect(message).toContain("3840×2160")
    expect(message).toContain("8000×1040")
  })

  it("HappyWan Prime: its own 21:9 4K clip is not refused", () => {
    expect(refusal("happywan-prime-extend", 4410, 1890)).toBeUndefined()
  })

  it("Seedance 2.5 keeps the short-side sentence", () => {
    const message = refusal("seedance-2-5-extend", 1920, 1080)
    expect(message).toContain("2160")
    expect(message).toContain("1920×1080")
    expect(message).not.toContain("21:9")
  })
})
