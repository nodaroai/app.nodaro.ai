// @test-units-by-name lists Generate Video and Generate Image nodes an app exposes fields of; neither is a unit
/**
 * An app's user may change one exposed field and leave another as the creator
 * saved it. What such a run renders there is not always one of the values the
 * app offers: a length saved outside the offered ones, a size left unset on a
 * field the app restricts (the model's own default runs), or several models on
 * one Generate Image. The "up to" counts those runs too, each held here to the
 * price of the run itself.
 */
import { describe, expect, it, vi } from "vitest"
import { leftOutFieldValues, withLeftOutChoices } from "@nodaro/render-rules"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { leftOutChoiceRunRefusal } from "../../../lib/app-left-out-choice-refusal.js"
import { RouteCannotTakeRequestError } from "../../../lib/video-route-refusal.js"
import { applyInputOverridesToNodes } from "../../../workers/apply-input-overrides.js"
import { estimateWorkflowCredits, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type AppListingEstimate, type EstimateEdge, type EstimateNode } from "../credits.js"
import { listingCeiling, listingChoiceCount, listingFieldDomains } from "../listing-range.js"

type Fields = Readonly<Record<string, readonly unknown[] | undefined>>
type Node = { id: string; type: string; data: Record<string, unknown> }

/** The app's settings: the fields of `nodeId` it exposes, each with the values it is restricted to (undefined: every value). */
const exposing = (nodeId: string, fields: Fields) => ({
  presentationSettings: { inputItems: Object.entries(fields).map(([field, allowedValues]) => ({ type: "field", id: `${nodeId}-${field}`, nodeId, field, ...(allowedValues ? { allowedValues } : {}) })) },
})
const options = (nodeId: string, fields: Fields) => ({ publishType: "app" as const, replaceableMediaNodeIds: new Set<string>(), snapshotSettings: exposing(nodeId, fields) })

/** Every run the app's user can make over `fields`: each field at an offered value, or left as saved. */
function runsOver(fields: Fields): Array<Record<string, unknown>> {
  return Object.entries(fields).reduce<Array<Record<string, unknown>>>(
    (runs, [field, values]) => runs.flatMap((run) => [run, ...(values ?? []).map((value) => ({ ...run, [field]: value }))]), [{}])
}
/** What a run with those values set costs, merged and priced as the server runs it. */
async function runCosts(nodes: readonly Node[], edges: readonly EstimateEdge[], nodeId: string, values: Record<string, unknown>): Promise<number> {
  const graph = structuredClone(nodes) as Node[]
  applyInputOverridesToNodes(graph, { [nodeId]: values })
  return estimateWorkflowCredits(graph as EstimateNode[], edges)
}

const PIC = "https://cdn.example/picture.png"
const picture: Node = { id: "picture", type: "upload-image", data: { url: PIC } }
const start: EstimateEdge[] = [{ source: "picture", target: "v", targetHandle: "startFrame" }]
const video = (data: Record<string, unknown>): Node => ({ id: "v", type: "generate-video", data: { prompt: "a fox in the snow", ...data } })
const image = (data: Record<string, unknown>): Node => ({ id: "i", type: "generate-image", data: { prompt: "a fox in the snow", ...data } })

describe("a field the user leaves as the creator saved it", () => {
  const CASES: ReadonlyArray<readonly [name: string, node: Node, fields: Fields]> = [
    ["a length the app does not offer, beside a dearer model",
      video({ provider: "bytedance-lite", duration: 10, resolution: "1080p" }), { provider: ["bytedance-pro", "bytedance-lite"], duration: [5] }],
    ["a model the app does not offer, beside a longer clip",
      video({ provider: "bytedance-pro", duration: 5, resolution: "720p" }), { provider: ["bytedance-lite"], duration: [5, 10] }],
    ["a size left unset, which renders the model's own, beside a dearer model",
      video({ provider: "seedance-2-mini", duration: 5 }), { provider: ["seedance-2-mini", "seedance-2"], resolution: ["480p"] }],
    ["a quality saved beside an older size, beside a longer clip",
      video({ provider: "kling-3.0", duration: 5, resolution: "1080P", mode: "4K" }), { resolution: ["720P", "1080P"], duration: [5, 10] }],
    ["several models on one node, beside a larger size",
      image({ provider: "nano-banana-2", providers: ["nano-banana-2", "gpt-image-2"], resolution: "1K" }), { provider: ["nano-banana-2", "nano-banana"], resolution: ["1K", "4K"] }],
  ]

  it.each(CASES)("%s: the \"up to\" is the dearest run", async (_name, node, fields) => {
    const [nodes, edges] = node.type === "generate-video" ? [[picture, node], start] : [[node], []]
    const costs = await Promise.all(runsOver(fields).map((run) => runCosts(nodes, edges, node.id, run)))
    const { floor, ceiling } = await estimateWorkflowListingRange(nodes as EstimateNode[], edges, options(node.id, fields))
    expect(floor.preview).toBe(await runCosts(nodes, edges, node.id, {}))
    expect(ceiling.preview).toBe(Math.max(...costs))
  })

  it("the dearer model alone, the length left at the saved ten seconds: 590, not the 300 of the offered five", async () => {
    const [, node, fields] = CASES[0]!
    const { floor, ceiling } = await estimateWorkflowListingRange([picture, node] as EstimateNode[], start, options("v", fields))
    expect([floor.preview, ceiling.preview]).toEqual([STATIC_CREDIT_COSTS["bytedance-lite:10s:1080p"], STATIC_CREDIT_COSTS["bytedance-pro:10s:1080p"]])
    expect([floor.preview, ceiling.preview]).toEqual([250, 590])
  })

  it("only the larger size picked: both saved models render it, 90 and not the 50 of the dearer one", async () => {
    const [, node, fields] = CASES[4]!
    expect(await runCosts([node], [], "i", { resolution: "4K" })).toBe(90)
    expect((await estimateWorkflowListingRange([node] as EstimateNode[], [], options("i", fields))).ceiling.preview).toBe(90)
  })

  it("a model picked for a node saved with several runs alone", async () => {
    const [, node] = CASES[4]!
    const alone = image({ provider: "nano-banana", resolution: "1K" })
    expect(await runCosts([node], [], "i", { provider: "nano-banana" })).toBe(await runCosts([alone], [], "i", {}))
  })
})

describe("what the listing prices for it", () => {
  const none: AppListingEstimate = { preview: 0, final: 0, previewPerMinute: 0, finalPerMinute: 0 }
  const choices = (node: Node, fields: Fields) => listingChoiceCount(listingFieldDomains(exposing(node.id, fields), [node] as EstimateNode[]))

  it("a saved value the app offers, an unset field it does not restrict and a toggle add no choice", () => {
    expect(choices(video({ provider: "bytedance-pro", duration: 5 }), { provider: ["bytedance-pro", "bytedance-lite"], duration: [5, 10] })).toBe(4)
    // A value stored as text is the number it says; a retired model is the one it runs as.
    expect(choices(video({ provider: "bytedance-pro", duration: "5" }), { duration: [5, 10] })).toBe(2)
    expect(choices(video({ provider: "seedance-2", draft: false }), { draft: undefined })).toBe(2)
    const every = choices(video({ provider: "seedance-2", resolution: "480p" }), { resolution: undefined })
    expect(choices(video({ provider: "seedance-2" }), { resolution: undefined })).toBe(every)
  })

  it("a saved value outside the offered ones, an unset field the app restricts, and several models add one each", () => {
    expect(choices(video({ provider: "bytedance-pro", duration: 10 }), { duration: [5] })).toBe(2)
    expect(choices(video({ provider: "seedance-2" }), { resolution: ["480p"] })).toBe(2)
    expect(choices(image({ provider: "nano-banana-2", providers: ["nano-banana-2", "gpt-image-2"] }), { provider: ["nano-banana-2"] })).toBe(2)
    expect(choices(image({ provider: "nano-banana-2", providers: ["nano-banana-2"] }), { provider: ["nano-banana-2"] })).toBe(1)
  })

  /** A price that rises with the length, on a route that takes no Auto length for Seedance 2.5. */
  const price = async (nodes: ReadonlyArray<EstimateNode>): Promise<AppListingEstimate> => {
    const lengths = nodes.map((n) => {
      const { provider, duration } = n.data as Record<string, unknown>
      if (duration === "auto" && provider === "seedance-2-5") throw new RouteCannotTakeRequestError("seedance-2-5:480p", "size_or_length")
      return duration === "auto" ? 8 : Number(duration)
    })
    return { ...none, preview: lengths.reduce((a, b) => a + b, 0) }
  }

  it("past the combination limit, a field left as saved is one of the ways it is priced", async () => {
    // Nine videos saved at thirty seconds, each offered at five or ten beside a size: far past every combination.
    const nodes = Array.from({ length: 9 }, (_, i) => ({ ...video({ provider: "seedance-2-5", duration: 30, resolution: "480p" }), id: `v${i}` }))
    const domains = nodes.flatMap((n) => listingFieldDomains(exposing(n.id, { duration: [5, 10], resolution: ["480p", "720p"] }), nodes as EstimateNode[]))
    expect((await listingCeiling(nodes as EstimateNode[], domains, none, price)).ceiling.preview).toBe(9 * 30)
  })

  describe("a saved length only the saved model takes", () => {
    const fields = { provider: ["seedance-2", "seedance-2-5"], duration: [5, 10] }
    const nodes = [video({ provider: "seedance-2", duration: "auto", resolution: "480p" })]
    const domains = listingFieldDomains(exposing("v", fields), nodes as EstimateNode[])

    it("an app leaves that combination out: the other model on the saved length is refused, on an offered length it runs", async () => {
      const { ceiling, leftOut } = await listingCeiling(nodes as EstimateNode[], domains, { ...none, preview: 8 }, price, { leaveOutRefused: true })
      expect(ceiling.preview).toBe(10)
      expect(leftOut?.choices).toEqual([{ values: ["seedance-2-5", "auto"], reason: "size_or_length", identifier: "seedance-2-5:480p" }])
      const settings = withLeftOutChoices(exposing("v", fields), leftOut)
      const refused = (values: Record<string, unknown>) => leftOutChoiceRunRefusal(nodes, settings, { v: values })?.reason
      expect(refused({ provider: "seedance-2-5" })).toBe("size_or_length")
      expect([refused({}), refused({ provider: "seedance-2-5", duration: 5 }), refused({ duration: 10 })]).toEqual([undefined, undefined, undefined])
      // The model is still offered: it runs at the lengths the app offers.
      expect(leftOutFieldValues(leftOut, "v", "provider", (_node, field) => (field === "duration" ? "auto" : "seedance-2")).size).toBe(0)
    })

    it("a saved value the app offers as well is never the reason a run that picks it is refused", async () => {
      // Kling 3.0 saved at 4K beside an older size: only a run that leaves the size alone renders 4K, which this route does not take.
      const saved = [video({ provider: "kling-3.0", duration: 5, resolution: "1080P", mode: "4K" })]
      const sizes = listingFieldDomains(exposing("v", { resolution: ["720P", "1080P"], duration: [5, 10] }), saved as EstimateNode[])
      const no4K = async (graph: ReadonlyArray<EstimateNode>): Promise<AppListingEstimate> => {
        const { mode, duration } = graph[0]!.data as Record<string, unknown>
        if (mode === "4K") throw new RouteCannotTakeRequestError("kling-3.0:4K", "size_or_length")
        return { ...none, preview: Number(duration) }
      }
      const { ceiling, leftOut } = await listingCeiling(saved as EstimateNode[], sizes, none, no4K, { leaveOutRefused: true })
      expect([ceiling.preview, leftOut]).toEqual([10, null])
    })

    it("a component, which leaves no choice out, is still listed: that run is refused, never charged", async () => {
      expect((await listingCeiling(nodes as EstimateNode[], domains, { ...none, preview: 8 }, price)).ceiling.preview).toBe(10)
    })
  })
})
