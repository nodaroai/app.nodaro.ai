// @test-watches tools/fixtures/per-second-price-cases.json
// @test-units-by-name prices only the node types its fixture names (video-to-video, generate-video, lip-sync, upload-video, upload-audio)
/**
 * A run that is charged for its seconds has ONE figure: the editor's half. The
 * shared fixture (tools/fixtures/per-second-price-cases.json) names, for
 * several lengths of each such model, the row and the credits the run is
 * charged; the price on the node and the price of a run are held to both, with
 * the server's price list loaded and before it is. A run whose clip only the
 * server can measure is priced by the server's estimate: the request the editor
 * sends for it is the fixture's. The server's half (that estimate, its other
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
import { parseSeedanceRefQuoteKey, seedanceRefQuoteKeyFor } from "@/lib/seedance-ref-quote"
import { estimateNodeCredits, getExactPricingUnits, NO_RERUNS, NODE_CREDIT_COSTS } from "../types"
import { estimateRunCreditLines, estimateRunCredits, runModelIds } from "../estimate-run-credits"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

interface Case {
  readonly name: string
  readonly type: string
  readonly data: Record<string, unknown>
  readonly source?: { readonly kind: "video" | "audio"; readonly seconds: number }
  readonly handle?: string
  readonly creditId: string
  readonly credits: number
  /** What the editor shows before the file is measured, where that is not the run's own figure. */
  readonly estimated?: { readonly creditId: string; readonly credits: number }
  readonly asked?: Record<string, unknown>
}
const F = JSON.parse(readFileSync(resolve(__dirname, "../../../../../../tools/fixtures/per-second-price-cases.json"), "utf8")) as {
  readonly chargePercent: number
  readonly cases: readonly Case[]
}

function graph(c: Case) {
  const at = { position: { x: 0, y: 0 } }
  const node = { id: "x", type: c.type, ...at, data: { label: "x", ...c.data } } as unknown as WorkflowNode
  if (!c.source) return { node, nodes: [node], edges: [] as WorkflowEdge[] }
  const { seconds } = c.source
  const source = (c.source.kind === "audio"
    ? { id: "src", type: "upload-audio", ...at, data: { label: "src", url: "https://m.test/voice.mp3", metadata: { durationSeconds: seconds } } }
    : { id: "src", type: "upload-video", ...at, data: { label: "src", url: "https://m.test/clip.mp4", videoDurationSec: seconds, duration: seconds } }) as unknown as WorkflowNode
  const edges = [{ id: "e", source: "src", target: "x", targetHandle: c.handle }] as WorkflowEdge[]
  return { node, nodes: [node, source], edges }
}

beforeEach(() => { served.prices = {} })
const cases = F.cases.map((c) => [c.name, c] as const)
/** The row and the credits the editor shows for the case. */
const shown = (c: Case) => c.estimated ?? { creditId: c.creditId, credits: c.credits }
/** Priced by the editor itself, on the row of the run's seconds; the others ask the server for theirs. */
const byRow = cases.filter(([, c]) => !c.asked)
const asked = cases.filter(([, c]) => c.asked)
/** The node types whose rows the editor keeps a copy of, for the moment before the server's prices are loaded. */
const COPIED_ROWS = new Set(["video-to-video"])
const copied = cases.filter(([, c]) => COPIED_ROWS.has(c.type))

describe("the editor names the figure a run charged for its seconds is charged", () => {
  it.each(byRow)("%s: the price on the node is that row, once", (_name, c) => {
    const { node, nodes, edges } = graph(c)
    expect(getModelIdentifier(node, edges, nodes)).toBe(shown(c).creditId)
    expect(getExactPricingUnits(node, nodes, edges, NO_RERUNS)).toBe(1)
  })

  it.each(byRow)("%s: the price of a run, asked of the server by that row and not marked as an estimate", (_name, c) => {
    const { node, nodes, edges } = graph(c)
    expect(runModelIds([node], nodes, edges)).toContain(shown(c).creditId)
    served.prices = { [shown(c).creditId]: shown(c).credits }
    const priceOf = (id: string) => served.prices[id]
    expect(estimateRunCredits([node], nodes, edges, priceOf)).toBe(shown(c).credits)
    expect(estimateRunCreditLines([node], nodes, edges, priceOf)[0]).not.toMatchObject({ estimate: true })
  })

  it.each(asked)("%s: the price on the node and of a run, asked of the server with the clip and its trim", (_name, c) => {
    const { node, nodes, edges } = graph(c)
    const key = seedanceRefQuoteKeyFor(node, nodes, edges)!
    expect(parseSeedanceRefQuoteKey(key)).toEqual(c.asked)
    expect(runModelIds([node], nodes, edges)).toContain(key)
    served.prices = { [key]: c.credits }
    const priceOf = (id: string) => served.prices[id]
    expect(estimateRunCredits([node], nodes, edges, priceOf)).toBe(c.credits)
    expect(estimateRunCreditLines([node], nodes, edges, priceOf)[0]).not.toMatchObject({ estimate: true })
  })

  it.each(copied)("%s: the node's own estimate, from the server's price and before it is loaded from the editor's copy of the row", (_name, c) => {
    const { node, nodes, edges } = graph(c)
    expect(estimateNodeCredits(node, edges, nodes)).toBe(NODE_CREDIT_COSTS[c.creditId])
    expect(Math.ceil((NODE_CREDIT_COSTS[c.creditId]! * (100 + F.chargePercent)) / 100)).toBe(c.credits)
    served.prices = { [c.creditId]: c.credits }
    expect(estimateNodeCredits(node, edges, nodes)).toBe(c.credits)
  })
})
