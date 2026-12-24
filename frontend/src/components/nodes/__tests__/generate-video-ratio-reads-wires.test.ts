import { describe, it, expect } from "vitest"
import { getQuickConfigs, quickConfigSnapPatch, resolveQuickConfigOptions, type NodeQuickConfigControl, type QuickConfigContext } from "../node-quick-configs"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"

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

/**
 * A declared Edit or Extend that holds keeps its clip's shape (decided
 * 2026-12-22), and an edit its clip's length: the registry controls (the prompt
 * editor's strip) show what the run sends, fixed, with the config panel's own
 * reason, and never write over what the node holds.
 */
describe("Generate Video ratio and length controls — a declared edit keeps its clip's shape and length", () => {
  const length = (): NodeQuickConfigControl => {
    const c = getQuickConfigs("generate-video").find((q) => q.field === "duration")
    if (!c) throw new Error("generate-video has no duration control")
    return c
  }
  const CLIP = "https://cdn.example/clip.mp4"
  const clip = (sec: number): WorkflowNode =>
    ({ id: "clip", type: "upload-video", position: { x: 0, y: 0 }, data: { label: "Clip", url: CLIP, generatedResults: [{ url: CLIP, duration: sec }] } }) as unknown as WorkflowNode
  const clipCtx = (sec: number): QuickConfigContext => ({
    nodeId: "gv",
    nodes: [clip(sec)],
    edges: [{ id: "e-clip", source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" } as WorkflowEdge],
  })
  const EDIT = { provider: "seedance-2-6-flash", referenceTaskType: "edit", aspectRatio: "16:9", duration: 8 }

  it("an edit with a 6 s clip shows Adaptive and Auto, fixed with the edit's reason", () => {
    const c = clipCtx(6)
    expect(values(EDIT, c)).toContain("adaptive")
    expect(ratio().shown!("16:9", EDIT, c)).toBe("adaptive")
    expect(ratio().shown!("", { ...EDIT, aspectRatio: undefined }, c)).toBe("adaptive")
    expect(ratio().fixedReason!(EDIT, c)).toBe("Edit keeps the video's own shape and length.")
    const lengths = resolveQuickConfigOptions(length(), EDIT, c)
    expect(lengths.map((o) => o.value)).toContain(String(VIDEO_DURATION_AUTO))
    expect(length().shown!("8", EDIT, c)).toBe(String(VIDEO_DURATION_AUTO))
    expect(length().fixedReason!(EDIT, c)).toBe("Edit keeps the video's own shape and length.")
  })

  it("never writes over the held ratio or length while the edit holds", () => {
    const c = clipCtx(6)
    expect(quickConfigSnapPatch(ratio(), "16:9", resolveQuickConfigOptions(ratio(), EDIT, c), EDIT, c)).toBeUndefined()
    expect(quickConfigSnapPatch(length(), "8", resolveQuickConfigOptions(length(), EDIT, c), EDIT, c)).toBeUndefined()
  })

  it("an extend fixes the shape only", () => {
    const c = clipCtx(6)
    const extend = { ...EDIT, provider: "seedance-2-5", referenceTaskType: "extend" }
    expect(ratio().shown!("16:9", extend, c)).toBe("adaptive")
    expect(ratio().fixedReason!(extend, c)).toBe("Extend keeps the video's own shape.")
    expect(length().shown!("8", extend, c)).toBe("8")
    expect(length().fixedReason!(extend, c)).toBeUndefined()
  })

  it("an edit that does not hold (a 3 s clip), no clip, or no graph (an app card) changes nothing", () => {
    for (const c of [clipCtx(3), ctx(), undefined]) {
      expect(ratio().fixedReason!(EDIT, c)).toBeUndefined()
      expect(length().fixedReason!(EDIT, c)).toBeUndefined()
      expect(length().shown!("8", EDIT, c)).toBe("8")
      expect(resolveQuickConfigOptions(length(), EDIT, c).map((o) => o.value)).not.toContain(String(VIDEO_DURATION_AUTO))
    }
    // With no picture wired a generation's Adaptive still shows 16:9.
    expect(ratio().shown!("adaptive", { ...EDIT, aspectRatio: "adaptive" }, clipCtx(3))).toBe("16:9")
  })
})
