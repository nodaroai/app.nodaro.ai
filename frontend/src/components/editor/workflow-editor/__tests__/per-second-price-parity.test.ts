// @test-watches tools/fixtures/per-second-price-cases.json
// @test-units-by-name prices only the node types its fixture names (video-to-video, upload-video)
/**
 * A run that is charged for its seconds has ONE figure: the editor's half. The
 * shared fixture (tools/fixtures/per-second-price-cases.json) names, for
 * several lengths of each such model, the row and the credits the run is
 * charged; the price on the node and the price of a run are held to both, with
 * the server's price list loaded and before it is. The server's half (its
 * estimates, listings, quotes and holds) is
 * backend/src/ee/billing/__tests__/per-second-price-parity.test.ts.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, it, expect, vi, beforeEach } from "vitest"

const served = vi.hoisted(() => ({ prices: {} as Record<string, number | undefined> }))
vi.mock("@/hooks/use-model-credit-cost", () => ({
  getCachedModelCredits: (id: string) => served.prices[id],
  prefetchModelCreditCosts: vi.fn(async () => {}),
  isModelUnpriced: () => false,
  isModelRefused: () => false,
  isModelEstimate: () => false,
  refusedModelMessage: () => undefined,
  useModelCreditCost: vi.fn(),
  useModelCredits: () => 0,
  fetchModelCredits: vi.fn(),
}))

import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { estimateNodeCredits, getExactPricingUnits, NO_RERUNS, NODE_CREDIT_COSTS } from "../types"
import { estimateRunCreditLines, estimateRunCredits, runModelIds } from "../estimate-run-credits"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

interface Case {
  readonly name: string
  readonly type: string
  readonly data: Record<string, unknown>
  readonly source: { readonly kind: "video"; readonly seconds: number }
  readonly handle: string
  readonly creditId: string
  readonly credits: number
}
const F = JSON.parse(readFileSync(resolve(__dirname, "../../../../../../tools/fixtures/per-second-price-cases.json"), "utf8")) as {
  readonly chargePercent: number
  readonly cases: readonly Case[]
}

function graph(c: Case) {
  const { seconds } = c.source
  const at = { position: { x: 0, y: 0 } }
  const source = { id: "src", type: "upload-video", ...at, data: { label: "src", url: "https://m.test/clip.mp4", videoDurationSec: seconds, duration: seconds } } as unknown as WorkflowNode
  const node = { id: "x", type: c.type, ...at, data: { label: "x", ...c.data } } as unknown as WorkflowNode
  const edges = [{ id: "e", source: "src", target: "x", targetHandle: c.handle }] as WorkflowEdge[]
  return { node, nodes: [node, source], edges }
}

beforeEach(() => { served.prices = {} })
const cases = F.cases.map((c) => [c.name, c] as const)

describe("the editor names the figure a run charged for its seconds is charged", () => {
  it.each(cases)("%s: the price on the node", (_name, c) => {
    const { node, nodes, edges } = graph(c)
    expect(getModelIdentifier(node, edges, nodes)).toBe(c.creditId)
    expect(getExactPricingUnits(node, nodes, edges, NO_RERUNS)).toBe(1)
    served.prices = { [c.creditId]: c.credits }
    expect(estimateNodeCredits(node, edges, nodes)).toBe(c.credits)
  })

  it.each(cases)("%s: the price of a run, asked of the server by that row and not marked as an estimate", (_name, c) => {
    const { node, nodes, edges } = graph(c)
    expect(runModelIds([node], nodes, edges)).toContain(c.creditId)
    served.prices = { [c.creditId]: c.credits }
    const priceOf = (id: string) => served.prices[id]
    expect(estimateRunCredits([node], nodes, edges, priceOf)).toBe(c.credits)
    expect(estimateRunCreditLines([node], nodes, edges, priceOf)[0]).not.toMatchObject({ estimate: true })
  })

  it.each(cases)("%s: the editor's own table, before the server's prices are loaded, is the same row", (_name, c) => {
    expect(Math.ceil((NODE_CREDIT_COSTS[c.creditId]! * (100 + F.chargePercent)) / 100)).toBe(c.credits)
  })
})
