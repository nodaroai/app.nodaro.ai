/**
 * The editor's estimate of a Combine Videos after a fan-out (List → Trim on
 * Each → Combine on Bundle) counts every clip the join receives, as the
 * server's estimate does (`itemsOnWire`, backend
 * run-forwarded-length.test.ts holds the server and the run's charge to the
 * same graph): three 4 s trims are 3 units + 1 for the third input, not one
 * clip's single unit.
 */
import { describe, expect, it } from "vitest"
import { combineVideosRunFields, videoUtilityUnitsOf } from "@nodaro/render-rules"
import { VIDEO_UTIL_PRICING } from "@nodaro/shared/credits"
import { estimateVideoUtilityBaseCredits } from "../video-utility-estimate"
import "@/components/editor/workflow-editor/video-run-start"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

const node = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data }) as unknown as WorkflowNode
const edge = (id: string, source: string, target: string, data?: Record<string, unknown>) =>
  ({ id, source, target, targetHandle: "in", ...(data ? { data } : {}) }) as unknown as WorkflowEdge

describe("Combine Videos after a fan-out", () => {
  const list = node("list", "list", { items: ["https://m.test/a.mp4", "https://m.test/b.mp4", "https://m.test/c.mp4"].join("\n") })
  const trim = node("trim", "trim-video", { trimMode: "time", startTime: 0, endTime: 4 })
  const join = node("join", "combine-videos", {})

  it("a Bundle from a Trim run once per List item: every trim, at its 4 s", () => {
    const edges = [edge("e1", "list", "trim"), edge("e2", "trim", "join", { outputMode: "all" })]
    expect(estimateVideoUtilityBaseCredits(join, [list, trim, join], edges, new Set(["list", "trim", "join"]))).toBe(40)
  })

  it("a Selected wire from the same Trim hands one clip", () => {
    const edges = [edge("e1", "list", "trim"), edge("e2", "trim", "join")]
    expect(estimateVideoUtilityBaseCredits(join, [list, trim, join], edges, new Set(["list", "trim", "join"]))).toBe(10)
  })
})

// Priced by count, never clip by clip (decided 2026-12-24): a List of two
// pictures through chained Split into Layers at Max layers 99, bundled into a
// Combine Videos, hands the join 2 × 99^depth clips — 192 million at depth 4,
// which listed one by one hung the editor.
describe("Combine Videos fed by chained splits: priced by count", () => {
  const chain = (depth: number, maxLayers: number) => {
    const pictures = node("l", "list", { items: "https://r2/a.png\nhttps://r2/b.png" })
    const splits = Array.from({ length: depth }, (_, i) => node(`s${i}`, "split-into-layers", { maxLayers }))
    const join = node("join", "combine-videos", {})
    const edges = [
      { id: "l-s0", source: "l", target: "s0", targetHandle: "image" },
      ...splits.slice(1).map((s, i) => ({ id: `s${i}-${s.id}`, source: `s${i}`, target: s.id, sourceHandle: "layers", targetHandle: "image" })),
      { id: "to-join", source: `s${depth - 1}`, target: "join", sourceHandle: "layers", targetHandle: "in", data: { outputMode: "all" } },
    ] as unknown as WorkflowEdge[]
    const nodes = [pictures, ...splits, join]
    return { join, nodes, edges, ids: new Set(nodes.map((n) => n.id)) }
  }

  for (const depth of [4, 5]) {
    it(`${depth} splits at 99 layers: a finite price, at once`, () => {
      const { join, nodes, edges, ids } = chain(depth, 99)
      const started = performance.now()
      const credits = estimateVideoUtilityBaseCredits(join, nodes, edges, ids)
      expect(performance.now() - started).toBeLessThan(5_000)
      expect(Number.isFinite(credits)).toBe(true)
      expect(credits).toBeGreaterThan(2 * 99 ** depth)
    })
  }

  it("small enough to list clip by clip (2 × 2⁴ = 32 clips): the same price as every clip listed", () => {
    const { join, nodes, edges, ids } = chain(4, 2)
    const perClip = videoUtilityUnitsOf("combine-videos", combineVideosRunFields({}), Array(32).fill(undefined), [])! * VIDEO_UTIL_PRICING.CREDIT_UNIT
    expect(estimateVideoUtilityBaseCredits(join, nodes, edges, ids)).toBe(perClip)
  })
})
