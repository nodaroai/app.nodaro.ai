// @test-units-by-name prices the node types it names (list, provider, generate-image, modify-image, generate-video)
/**
 * A node that names several models runs once on each of them. A list of more
 * than one item runs it once per item instead, on its own model, and a Provider
 * wired into its Settings leaves that one. The run estimate and the listing are
 * the price of what the run makes: each case asks the run's own plan which
 * models it runs, and how often.
 */
import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { MODIFY_IMAGE_PROVIDERS } from "@nodaro/shared/models"
import { withWiredSettings } from "@nodaro/shared/nodes"
import { decodeProviderItem, planFanOut, REPEATABLE_NODE_TYPES } from "@nodaro/shared/workflow"

import { getListFanOutForNode } from "../../../services/workflow-engine/input-resolver.js"
import type { SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"

const PRICES = { base: (id: string) => STATIC_CREDIT_COSTS[id], charge: (_id: string, base: number) => base }

const NODE_ID = "made"
/** A List of these rows, the first cell of each in the column that is wired. */
const listOf = (rows: readonly (readonly string[])[]): EstimateNode => ({
  id: "prompts", type: "list",
  data: { columns: [{ handleId: "c1", type: "text" }, { handleId: "c2", type: "text" }], rows },
})
const list = (count: number) => listOf(Array.from({ length: count }, (_, i) => [`prompt ${i + 1}`]))
const listWire: EstimateEdge = { source: "prompts", sourceHandle: "c1", target: NODE_ID, targetHandle: "prompt" }
const settings: EstimateNode = { id: "model", type: "provider", data: { provider: "seedream" } }
const settingsWire: EstimateEdge = { source: "model", sourceHandle: "out", target: NODE_ID, targetHandle: "settings" }

/** What the run estimate names for the node alone. */
function estimated(nodes: EstimateNode[], edges: EstimateEdge[]): number {
  let credits = 0
  CreditsService.estimateWorkflowCreditsAt(PRICES, nodes, edges, undefined, (id, figure) => { if (id === NODE_ID) credits = figure })
  return credits
}

/** The model of each run the server plans for the node. */
function modelsRun(nodes: EstimateNode[], edges: EstimateEdge[]): string[] {
  const node = nodes.find((n) => n.id === NODE_ID) as SimpleNode
  const data = withWiredSettings(node, nodes, edges).data as Record<string, unknown>
  const plan = planFanOut(getListFanOutForNode(node, edges as SimpleEdge[], {}, nodes as SimpleNode[]), node.type, data)
  return (plan?.items ?? [""]).map((item) => decodeProviderItem(item) ?? String(data.provider))
}

const TWO_MODELS = [
  { type: "generate-image", own: "nano-banana", other: "nano-banana-pro" },
  { type: "modify-image", own: MODIFY_IMAGE_PROVIDERS[0], other: "nano-banana-pro" },
  // Named through the API alone: the editor's own node has one.
  { type: "generate-video", own: "grok-i2v", other: "kling-3.0" },
] as const

describe.each(TWO_MODELS)("$type on two models", ({ type, own, other }) => {
  const made = (data: Record<string, unknown> = {}): EstimateNode => ({ id: NODE_ID, type, data: { prompt: "a fox", provider: own, ...data } })
  const several = { providers: [own, other] }
  const priceOf = (provider: string) => estimated([made({ provider })], [])

  it("costs more on the one than on the other: the cases below tell them apart", () => {
    expect(priceOf(own)).toBeGreaterThan(0)
    expect(priceOf(other)).toBeGreaterThan(priceOf(own))
  })

  const CASES = [
    { name: "with no list, runs each of them", prompts: undefined, runs: [own, other] },
    { name: "with a List of one item, runs each of them", prompts: list(1), runs: [own, other] },
    { name: "with a List of three items, runs its own model for each", prompts: list(3), runs: [own, own, own] },
    { name: "with a List of one item and a blank row, runs each of them", prompts: listOf([["a fox"], [" "]]), runs: [own, other] },
    { name: "with a List of two items and two blank rows, runs its own model for each item", prompts: listOf([["a fox"], [""], ["a hare"], [""]]), runs: [own, own] },
    { name: "with a List whose other column is the longer one, runs each of them", prompts: listOf([["a fox", "red"], ["", "green"], ["", "blue"]]), runs: [own, other] },
    { name: "with a List of blank rows, runs each of them", prompts: listOf([[""], [""], [""]]), runs: [own, other] },
  ]
  it.each(CASES)("$name", ({ prompts, runs }) => {
    const [nodes, edges] = prompts === undefined ? [[made(several)], []] : [[prompts, made(several)], [listWire]]
    expect(modelsRun(nodes, edges)).toEqual(runs)
    expect(estimated(nodes, edges)).toBe(runs.reduce((sum, model) => sum + priceOf(model), 0))
  })

  it.runIf(REPEATABLE_NODE_TYPES.has(type))("a Repeat count is no list: each model that often, or the own one for each item that often", () => {
    const twice = made({ ...several, repeatCount: 2 })
    expect(modelsRun([twice], [])).toEqual([own, own, other, other])
    expect(estimated([twice], [])).toBe(2 * (priceOf(own) + priceOf(other)))
    expect(modelsRun([list(3), twice], [listWire])).toEqual(Array(6).fill(own))
    expect(estimated([list(3), twice], [listWire])).toBe(6 * priceOf(own))
  })
})

describe("a Provider wired into the Settings of an image of two models", () => {
  it("runs it once, on the model it names", () => {
    const image: EstimateNode = { id: NODE_ID, type: "generate-image", data: { prompt: "a fox", provider: "nano-banana", providers: ["nano-banana", "nano-banana-pro"] } }
    const nodes = [settings, image]
    expect(modelsRun(nodes, [settingsWire])).toEqual(["seedream"])
    expect(estimated(nodes, [settingsWire])).toBe(estimated([{ ...image, data: { prompt: "a fox", provider: "seedream" } }], []))
  })
})

describe("a listing of an image of two models that a List runs", () => {
  const image = (data: Record<string, unknown> = {}): EstimateNode => ({ id: NODE_ID, type: "generate-image", data: { prompt: "a fox", provider: "nano-banana", ...data } })
  const several = image({ providers: ["nano-banana", "nano-banana-pro"] })
  const priceOf = (provider: string) => CreditsService.estimateWorkflowBaseListing([image({ provider })], [], "template").preview
  const [own, both] = [priceOf("nano-banana"), priceOf("nano-banana") + priceOf("nano-banana-pro")]
  const listing = (items: number, publishType: "template" | "app" | "component") =>
    CreditsService.estimateWorkflowBaseListing([list(items), several], [listWire], publishType, { exposedListNodeIds: new Set(["prompts"]) })

  it("leaves out its creator's blank rows, and prices a user's List as filled in whole", () => {
    const blanks = (exposed: string[]) => (["template", "app", "component"] as const).map((publishType) =>
      CreditsService.estimateWorkflowBaseListing([listOf([["a fox"], [""]]), several], [listWire], publishType, { exposedListNodeIds: new Set(exposed) }).preview)
    expect(blanks([])).toEqual([both, both, both])
    expect(blanks(["prompts"]).slice(1)).toEqual([2 * own, 2 * own])
  })

  it("lists the items it was saved with on the node's own model, and one item on each of them", () => {
    for (const publishType of ["template", "app", "component"] as const) {
      expect(listing(12, publishType).preview, publishType).toBe(12 * own)
      expect(listing(1, publishType).preview, publishType).toBe(both)
    }
  })

  it("adds the node's own model for a further item, at whatever count it was saved", () => {
    for (const publishType of ["app", "component"] as const) {
      for (const items of [1, 2, 5]) expect(listing(items, publishType).previewPerItem, `${publishType}, ${items}`).toBe(own)
    }
  })

  it("covers in its \"up to\" a user who leaves one item in the List: each model runs then", async () => {
    expect(both).toBeGreaterThan(2 * own)
    for (const publishType of ["app", "component"] as const) {
      const rangeOf = async (exposed: string[]) => {
        const { floor, ceiling } = await estimateWorkflowListingRange([list(2), several], [listWire], { publishType, exposedListNodeIds: new Set(exposed) })
        return [floor, ceiling].map(({ preview, previewPerItem }) => ({ preview, previewPerItem }))
      }
      expect(await rangeOf(["prompts"]), publishType).toEqual([{ preview: 2 * own, previewPerItem: own }, { preview: both, previewPerItem: own }])
      // A List its user is not asked for keeps its items.
      expect(await rangeOf([]), publishType).toEqual([{ preview: 2 * own }, { preview: 2 * own }])
    }
  })
})
