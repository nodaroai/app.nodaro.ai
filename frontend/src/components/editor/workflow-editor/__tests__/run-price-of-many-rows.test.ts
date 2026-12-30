/**
 * The figure on a Run button is worked out on every change of the canvas, so it
 * has to stay quick for a List of thousands of rows whose runs all differ: the
 * runs are told apart into a few groups, and what is left is priced as one.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))

import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { estimateRunCreditLines, runModelIds } from "../estimate-run-credits"

const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
const PROVIDERS = ["kling-3.0", "seedance-2", "wan-i2v"]
const SIZES = ["720p", "1080p", "4k"]

/** A List whose rows fill the picture, the length, the model and the size of a video, each column by its own rhythm. */
function canvas(rows: number) {
  const columns = ["picture", "duration", "provider", "resolution"].map((id) => ({ id, handleId: id, name: id, type: id === "picture" ? "image-url" : "text" }))
  const list = { id: "list", type: "list", position: { x: 0, y: 0 }, data: { columns, rows: Array.from({ length: rows }, (_, i) => [i % 7 ? `https://cdn.example/${i}.png` : "", `${LENGTHS[i % 13]}`, PROVIDERS[i % 3]!, SIZES[i % 4] ?? ""]) } }
  const node = { id: "run", type: "generate-video", position: { x: 0, y: 0 }, data: { prompt: "a fox", provider: "kling-3.0", duration: 5 } }
  const edges = columns.map(({ id }) => ({ id, source: "list", sourceHandle: id, target: "run", targetHandle: id === "picture" ? "startFrame" : `field-${id}` }))
  return { node: node as unknown as WorkflowNode, nodes: [list, node] as unknown as WorkflowNode[], edges: edges as unknown as WorkflowEdge[] }
}

const secondsOf = (id: string) => Number(/:(\d+)s/.exec(id)?.[1] ?? 1)

/** Prices the canvas as a Run button does, and says how long that took. */
function price(rows: number) {
  const { node, nodes, edges } = canvas(rows)
  const from = performance.now()
  const [line] = estimateRunCreditLines([node], nodes, edges, secondsOf, "browser")
  const ids = runModelIds([node], nodes, edges, "browser")
  return { line, ids, ms: performance.now() - from }
}

const fastest = (rows: number, times: number) => Math.min(...Array.from({ length: times }, () => price(rows).ms))

describe("the price of thousands of runs that all differ", () => {
  it.each([400, 5_000])("%i rows", (rows) => {
    const { line, ids } = price(rows)
    expect(line!.quantity.fanOut).toBe(rows)
    // Never below a run at the shortest, nor above every run at the longest.
    expect(line!.credits).toBeGreaterThan(rows * 9)
    expect(line!.credits).toBeLessThanOrEqual(rows * 15)
    expect(ids.length).toBeLessThan(400)
  }, scaledTimeout(15_000))

  // Measured against itself, not the clock: how fast the machine is does not
  // matter. Work that grows with the rows takes 12.5 times as long for 12.5
  // times the rows; comparing every row with every other takes 156 times.
  it("takes time in step with the rows", () => {
    price(400)
    expect(fastest(5_000, 2)).toBeLessThan(fastest(400, 5) * 50)
  }, scaledTimeout(30_000))
})
