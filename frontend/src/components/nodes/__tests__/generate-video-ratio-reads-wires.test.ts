import { describe, it, expect } from "vitest"
import { getQuickConfigs, quickConfigSnapPatch, resolveQuickConfigOptions, type NodeQuickConfigControl, type QuickConfigContext } from "../node-quick-configs"
import type { WorkflowEdge } from "@/types/nodes"

/**
 * Generate Video's registry ratio control (the one the prompt editor's strip and a published app's card
 * render): Seedance 2.6 renders "Adaptive" from a wired picture only, and a run with none at 16:9 (decided
 * 2026-12-21). Where the strip sees the wires it offers "Adaptive" only with a picture wired and shows 16:9
 * without one, never writing over the value the node holds; an app card, which has no graph, is unchanged,
 * and so is every other model.
 */
const ratio = (): NodeQuickConfigControl => {
  const c = getQuickConfigs("generate-video").find((q) => q.field === "aspectRatio")
  if (!c) throw new Error("generate-video has no aspectRatio control")
  return c
}
const edge = (targetHandle: string): WorkflowEdge => ({ id: `e-${targetHandle}`, source: "src", target: "gv", sourceHandle: null, targetHandle } as WorkflowEdge)
const ctx = (...edges: WorkflowEdge[]): QuickConfigContext => ({ nodeId: "gv", nodes: [], edges })
const values = (data: Record<string, unknown>, c?: QuickConfigContext) => resolveQuickConfigOptions(ratio(), data, c).map((o) => o.value)

describe("Generate Video ratio control — Seedance 2.6 with and without a wired picture", () => {
  it("reads the wires and stays exposable (not a graph-only control)", () => {
    expect(ratio().readsWires).toBe(true)
    expect(ratio().needsGraph).toBeUndefined()
  })

  it("offers Adaptive only with a picture wired; with no graph to read, the menu is unchanged", () => {
    for (const provider of ["seedance-2-6", "seedance-2-6-flash"]) {
      expect(values({ provider }, ctx()), provider).not.toContain("adaptive")
      expect(values({ provider }, ctx(edge("startFrame"))), provider).toContain("adaptive")
      expect(values({ provider }, ctx(edge("endFrame"))), provider).toContain("adaptive")
      expect(values({ provider }), provider).toContain("adaptive")
    }
  })

  it("shows 16:9 for a held or unset Adaptive with no picture wired, and the held value otherwise", () => {
    const shown = ratio().shown!
    expect(shown("adaptive", { provider: "seedance-2-6" }, ctx())).toBe("16:9")
    expect(shown("", { provider: "seedance-2-6-flash" }, ctx())).toBe("16:9")
    expect(shown("adaptive", { provider: "seedance-2-6" }, ctx(edge("startFrame")))).toBe("adaptive")
    expect(shown("adaptive", { provider: "seedance-2-6" })).toBe("adaptive")
    expect(shown("9:16", { provider: "seedance-2-6" }, ctx())).toBe("9:16")
    expect(shown("adaptive", { provider: "seedance-2-5" }, ctx())).toBe("adaptive")
    expect(shown("", { provider: "seedance-2-5" }, ctx())).toBe("")
  })

  it("never writes over a held Adaptive: the fail-safe keeps it", () => {
    const data = { provider: "seedance-2-6", aspectRatio: "adaptive" }
    const c = ctx()
    expect(quickConfigSnapPatch(ratio(), "adaptive", resolveQuickConfigOptions(ratio(), data, c), data, c)).toBeUndefined()
  })

  it("HappyWan Prime's 4K-only ratio still moves to 16:9 at another size", () => {
    const data = { provider: "happywan-prime", resolution: "1080p", aspectRatio: "UHD" }
    const c = ctx()
    expect(quickConfigSnapPatch(ratio(), "UHD", resolveQuickConfigOptions(ratio(), data, c), data, c)).toEqual({ aspectRatio: "16:9" })
  })
})
