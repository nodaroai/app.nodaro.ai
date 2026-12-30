/**
 * The runs a price is added up from are the runs the browser sends: as many of
 * them, each from the start and at the length its request names, on every canvas
 * of the shared cases. A model that only the run knows is priced at the dearest it
 * can be, and an app's page shows the sum of the runs its user's rows make.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))

import { settingsProviderModels } from "@nodaro/shared/nodes"
import { LIST_RUN_CASES } from "../../../../../../packages/render-rules/fixtures/list-run-cases"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"
import { computeLiveRunEstimate } from "@/hooks/use-live-run-estimate"
import { pricedGraph } from "@/lib/priced-graph"
import { groupsOfRuns } from "@/lib/priced-groups"
import { runIdsOf } from "@/lib/run-engine"
import { isSeedanceRefQuoteKey, parseSeedanceRefQuoteKey } from "@/lib/seedance-ref-quote"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { estimateRunCreditLines } from "../estimate-run-credits"
import { browserRunsOf } from "./list-run-requests"

const PRICED = new Set(["generate-video", "generate-image", "modify-image"])
const cases = LIST_RUN_CASES.filter(({ nodes, node }) => PRICED.has(nodes.find(({ id }) => id === node)!.type))
const ENGINES = ["browser", "server"] as const

/** What a request makes its video from. */
function startOf({ imageUrl, endFrameUrl, referenceImageUrls }: Record<string, unknown>): string {
  if (imageUrl || endFrameUrl) return "frame"
  return Array.isArray(referenceImageUrls) && referenceImageUrls.length > 0 ? "images" : "text"
}
const sorted = (values: readonly string[]) => [...values].sort()

describe("the runs a price is added up from are the runs that are sent", () => {
  it("asks more than fifty canvases", () => expect(cases.length).toBeGreaterThan(50))

  it.each(cases)("$name", async (canvas) => {
    const nodes = canvas.nodes.map((node) => ({ position: { x: 0, y: 0 }, ...node })) as unknown as WorkflowNode[]
    const node = nodes.find(({ id }) => id === canvas.node)!
    const graph = pricedGraph(nodes, canvas.edges as unknown as WorkflowEdge[])
    const sent = await browserRunsOf(canvas, canvas.node)
    const bodies = sent.flatMap(({ body }) => (body ? [body] : []))
    for (const engine of ENGINES) {
      const groups = groupsOfRuns(node, graph.nodes, graph.edges, runIdsOf([node], engine))
      const priced = groups.flatMap((group) => Array.from({ length: group.runs }, () => group))
      expect(priced, engine).toHaveLength(sent.length)
      // A run that its node turns away before it starts sends no request to compare with.
      if (canvas.refused) continue
      if (node.type === "generate-video") {
        const [asPriced, asSent] = [priced.map(({ start }) => start!), bodies.map(startOf)]
        // A picture on Look starts the clip, and is not counted as its start: such a run is priced as if it had none, which never costs less.
        if (canvas.edges.some(({ target, targetHandle }) => target === canvas.node && targetHandle === "look")) {
          const dearness = (starts: readonly string[]) => starts.map((start) => ["frame", "images", "text"].indexOf(start)).sort()
          expect(dearness(asPriced).every((one, i) => one >= dearness(asSent)[i]!), engine).toBe(true)
        } else expect(sorted(asPriced), engine).toEqual(sorted(asSent))
      }
      if (priced.every(({ settings }) => settings.duration)) expect(sorted(priced.map(({ settings }) => settings.duration!)), engine).toEqual(sorted(bodies.map(({ duration }) => String(duration))))
    }
  }, scaledTimeout(10_000))
})

/** A stand-in price of its own for every id, and for every quote by what it is asked for. */
function priceOf(id: string): number {
  const quote = isSeedanceRefQuoteKey(id) ? parseSeedanceRefQuoteKey(id) : undefined
  const asked = quote ? JSON.stringify([quote.provider, quote.resolution, quote.duration]) : id
  return 1 + [...asked].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 99_991, 7)
}
const drawn = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data }) as unknown as WorkflowNode
const wire = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id, source, sourceHandle, target, targetHandle }) as WorkflowEdge
const table = (names: readonly string[], rows: readonly (readonly string[])[]) => drawn("L", "list", { columns: names.map((name) => ({ id: name, handleId: name, name, type: "text" })), rows })
const costAlone = (node: WorkflowNode) => estimateRunCreditLines([node], [node], [], priceOf, "server")[0]!.credits

describe("a model that only the run knows", () => {
  it.each(["generate-image", "generate-video"])("%s: each run counts at the dearest model the node takes", (type) => {
    // The words of a Text that a List stands behind are put together in the run.
    const list = table(["W", "M"], [["an owl", "one"], ["a fox", "two"]])
    const said = drawn("said", "text-prompt", { text: "{L}" })
    const node = drawn("run", type, { prompt: "a hen", fieldMappings: { provider: { sourceNodeId: "said", sourceHandle: "prompt" } } })
    const edges = [wire("a", "L", "W", "run", "prompt"), wire("b", "L", "M", "said", "in")]
    const models = settingsProviderModels(type)
    expect(models.length).toBeGreaterThan(5)
    const dearest = Math.max(...[undefined, ...models].map((provider) => costAlone(drawn("run", type, { prompt: "a hen", ...(provider && { provider }) }))))
    for (const engine of ENGINES) expect(estimateRunCreditLines([node], [list, said, node], edges, priceOf, engine)[0]!.credits, engine).toBe(2 * dearest)
  })
})

describe("an app's page", () => {
  it("shows the sum of the runs that the rows of its user make, each at its own price", () => {
    const video = { provider: "seedance-2", prompt: "a hen", duration: 5 }
    const node = drawn("run", "generate-video", { ...video, fieldMappings: { duration: { sourceNodeId: "L", sourceHandle: "D" } } })
    const nodes = [table(["W", "D"], [["an owl", "5"]]), node]
    const edges = [wire("a", "L", "W", "run", "prompt")]
    const [five, ten] = ["5", "10"].map((duration) => costAlone(drawn("run", "generate-video", { ...video, duration }))) as [number, number]
    expect(five).not.toBe(ten)
    const shown = (rows: readonly (readonly string[])[]) => computeLiveRunEstimate({ nodes, edges, inputValues: { L: { rows } } }, priceOf).total
    expect(shown([["an owl", "5"]])).toBe(five)
    expect(shown([["an owl", "5"], ["a fox", "10"], ["a cat", "10"]])).toBe(five + 2 * ten)
  })
})
