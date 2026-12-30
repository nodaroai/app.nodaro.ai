// @test-units-by-name lists Generate Video and Generate Image nodes an app exposes fields of; neither is a unit
/**
 * An app's user may change one exposed field and leave another as the creator
 * saved it. What such a run renders there is not always one of the values the
 * app offers: a model outside the offered ones, a quality saved beside an older
 * size, or several models on one Generate Image. The "up to" counts those runs
 * too. A length, a size or a shape the app does not offer is moved to one it
 * does before the run is made (lib/app-setting-corrections.ts), and listed at
 * that one. Each figure is held here to the price of the run itself.
 */
import { describe, expect, it, vi } from "vitest"
import { leftOutFieldValues, withLeftOutChoices } from "@nodaro/render-rules"
import { VIDEO_GEN_PROVIDERS } from "@nodaro/shared/models"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { leftOutChoiceRunRefusal } from "../../../lib/app-left-out-choice-refusal.js"
import { offeredAppSettings, type RunValues } from "../../../lib/app-setting-corrections.js"
import { RouteCannotTakeRequestError } from "../../../lib/video-route-refusal.js"
import { applyInputOverridesToNodes } from "../../../workers/apply-input-overrides.js"
import { estimateWorkflowCredits, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type AppListingEstimate, type EstimateEdge, type EstimateNode } from "../credits.js"
import { appFieldDomains, LEFT_ALONE_VALUES_READ_AT_MOST, LISTING_RANGE_MAX_COMBINATIONS, listingCeiling, listingChoiceCount, listingFieldDomains, withRunValues, type AppRuns } from "../listing-range.js"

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
type Wire = EstimateEdge & { source: string }
/** What a run of the app with those values set costs: the rest moved to what it offers, merged and priced as the server runs it. */
async function runCosts(nodes: readonly Node[], wires: readonly Wire[], nodeId: string, values: Record<string, unknown>, fields: Fields = {}): Promise<number> {
  const graph = structuredClone(nodes) as Node[]
  applyInputOverridesToNodes(graph, offeredAppSettings({ nodes, wires, settings: exposing(nodeId, fields) }).valuesOf({ [nodeId]: values }) ?? {})
  return estimateWorkflowCredits(graph as EstimateNode[], wires)
}

const PIC = "https://cdn.example/picture.png"
const picture: Node = { id: "picture", type: "upload-image", data: { url: PIC } }
const start: Wire[] = [{ source: "picture", target: "v", targetHandle: "startFrame" }]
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
    ["a length one of the models does not take, which makes that model's own",
      video({ provider: "seedance-2-fast", duration: 4 }), { provider: ["seedance-2-fast", "ltx-2.5-fast"], duration: [4] }],
    ["a size one of the models does not take, which makes that model's own",
      video({ provider: "bytedance-lite", duration: 5, resolution: "480p" }), { provider: ["bytedance-lite", "hailuo-standard"], resolution: ["480p"] }],
    ["several models on one node, beside a larger size",
      image({ provider: "nano-banana-2", providers: ["nano-banana-2", "gpt-image-2"], resolution: "1K" }), { provider: ["nano-banana-2", "nano-banana"], resolution: ["1K", "4K"] }],
  ]

  const SEVERAL = CASES.at(-1)!

  it.each(CASES)("%s: the \"up to\" is the dearest run", async (_name, node, fields) => {
    const [nodes, edges] = node.type === "generate-video" ? [[picture, node], start] : [[node], []]
    const costs = await Promise.all(runsOver(fields).map((run) => runCosts(nodes, edges, node.id, run, fields)))
    const { floor, ceiling } = await estimateWorkflowListingRange(nodes as EstimateNode[], edges, options(node.id, fields))
    expect(floor.preview).toBe(await runCosts(nodes, edges, node.id, {}, fields))
    expect(ceiling.preview).toBe(Math.max(...costs))
  })

  it("a length saved at ten seconds, offered at five alone, is made and listed at five: from 130 up to 300", async () => {
    const [, node, fields] = CASES[0]!
    const { floor, ceiling } = await estimateWorkflowListingRange([picture, node] as EstimateNode[], start, options("v", fields))
    expect([floor.preview, ceiling.preview]).toEqual([STATIC_CREDIT_COSTS["bytedance-lite:5s:1080p"], STATIC_CREDIT_COSTS["bytedance-pro:5s:1080p"]])
    expect([floor.preview, ceiling.preview]).toEqual([130, 300])
  })

  it("a component keeps the length it was saved with, and is listed at it: from 250 up to 590", async () => {
    const [, node, fields] = CASES[0]!
    const { floor, ceiling } = await estimateWorkflowListingRange([picture, node] as EstimateNode[], start, { ...options("v", fields), publishType: "component" })
    expect([floor.preview, ceiling.preview]).toEqual([STATIC_CREDIT_COSTS["bytedance-lite:10s:1080p"], STATIC_CREDIT_COSTS["bytedance-pro:10s:1080p"]])
    expect([floor.preview, ceiling.preview]).toEqual([250, 590])
  })

  it("a picked model that does not take the length offered makes its own, the dearest run: up to 390, not 240", async () => {
    const [, node, fields] = CASES.find(([name]) => name.startsWith("a length one of the models does not take"))!
    expect(await runCosts([picture, node], start, "v", { provider: "ltx-2.5-fast" }, fields)).toBe(390)
    expect(await runCosts([picture, node], start, "v", { provider: "ltx-2.5-fast", duration: 4 }, fields)).toBe(240)
    expect((await estimateWorkflowListingRange([picture, node] as EstimateNode[], start, options("v", fields))).ceiling.preview).toBe(390)
  })

  it("only the larger size picked: both saved models render it, 90 and not the 50 of the dearer one", async () => {
    const [, node, fields] = SEVERAL
    expect(await runCosts([node], [], "i", { resolution: "4K" })).toBe(90)
    expect((await estimateWorkflowListingRange([node] as EstimateNode[], [], options("i", fields))).ceiling.preview).toBe(90)
  })

  it("a model picked for a node saved with several runs alone", async () => {
    const [, node] = SEVERAL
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

  it("in an app, a length it moves adds none; one a model does not take adds a run at that model's own", async () => {
    const inApp = async (node: Node, fields: Fields) => {
      const settings = exposing(node.id, fields)
      const { valuesOf, leftAlone } = offeredAppSettings({ nodes: [node], wires: [], settings })
      const nodesOf: AppRuns["nodesOf"] = (values) => withRunValues([node] as EstimateNode[], valuesOf(values))
      return listingChoiceCount(await appFieldDomains(settings, nodesOf({}), { nodesOf, leftAlone }))
    }
    const moved = video({ provider: "seedance-2-fast", duration: 10 })
    expect(await inApp(moved, { duration: [4, 5] })).toBe(2)
    expect(await inApp(moved, { provider: ["seedance-2-fast", "seedance-2"], duration: [4, 5] })).toBe(4)
    expect(choices(moved, { provider: ["seedance-2-fast", "seedance-2"], duration: [4, 5] })).toBe(6)
    const kept = video({ provider: "seedance-2-fast", duration: 4 })
    expect(await inApp(kept, { provider: ["seedance-2-fast", "seedance-2"], duration: [4] })).toBe(2)
    expect(await inApp(kept, { provider: ["seedance-2-fast", "ltx-2.5-fast"], duration: [4] })).toBe(4)
  })

  it("the values worked out once for each node are those of the whole run", () => {
    const two = [{ ...video({ provider: "seedance-2-fast", duration: 40 }), id: "a" }, { ...video({ provider: "bytedance-lite", duration: 5, resolution: "999p" }), id: "b" }]
    const inputItems = two.flatMap(({ id }) => exposing(id, { provider: undefined, duration: [5], resolution: undefined }).presentationSettings.inputItems)
    const { valuesOf, valuesOfEach } = offeredAppSettings({ nodes: two, wires: [], settings: { presentationSettings: { inputItems } } })
    expect(valuesOf()).toMatchObject({ a: { duration: 5 }, b: { resolution: expect.any(String) } })
    const runs: RunValues[] = [{}, { a: { provider: "ltx-2.5-fast" } }, { a: { duration: 5 }, b: { provider: "hailuo-standard" } }, { a: { provider: "ltx-2.5-fast" } }]
    for (const sent of runs) {
      expect(valuesOfEach(sent)).toEqual(valuesOf(sent))
    }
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

describe("an app with a great many choices beside a field it moves", () => {
  const count = (n: number) => Array.from({ length: n }, (_, i) => i)
  /** What the listing of such an app learns of its fields, and how much it asks for it. */
  async function told(nodes: readonly Node[], fields: Fields) {
    const settings = { presentationSettings: { inputItems: nodes.flatMap(({ id }) => exposing(id, fields).presentationSettings.inputItems) } }
    const { valuesOfEach, leftAlone } = offeredAppSettings({ nodes, wires: [], settings })
    const runs = { nodesOf: vi.fn<AppRuns["nodesOf"]>((values) => withRunValues(nodes as EstimateNode[], valuesOfEach(values))), leftAlone: vi.fn<AppRuns["leftAlone"]>(leftAlone) }
    const takeTurn = vi.fn(async () => {})
    const saved = runs.nodesOf({})
    const domains = await appFieldDomains(settings, saved, runs, takeTurn)
    return { settings, saved, domains, runs, asked: runs.leftAlone.mock.calls.length, turns: takeTurn.mock.calls.length }
  }
  const saved = video({ provider: "seedance-2-fast", duration: 4 })

  it("models times models times values are counted, never gone through: the field counts as one that may run otherwise", async () => {
    const names = (n: number) => count(n).map((i) => `model-${i}`)
    const started = performance.now()
    for (const beside of [{ model: names(100), llmModel: names(100), engine: names(10), seed: count(10) }, { model: names(2_000), llmModel: names(2_000), engine: names(2_000) }, { seed: count(200_000) }]) {
      const { domains, asked } = await told([saved], { ...beside, duration: [4] })
      expect([asked, domains.find((d) => d.field === "duration")?.orAsSaved]).toEqual([0, true])
    }
    expect(performance.now() - started).toBeLessThan(scaledTimeout(5_000))
  })

  it("a few are gone through as ever, each once", async () => {
    const own = async (provider: string) => {
      const { domains, asked } = await told([saved], { provider: ["seedance-2-fast", provider], seed: [1, 2], duration: [4] })
      return { asked, asSaved: domains.find((d) => d.field === "duration")?.orAsSaved }
    }
    // Each of the two models, by itself and beside either seed.
    expect(await own("seedance-2")).toEqual({ asked: 2 * (1 + 2), asSaved: undefined })
    expect((await own("ltx-2.5-fast")).asSaved).toBe(true)
  })

  it("the \"up to\" is the same whether they were gone through or not: 390, the picked model's own length", async () => {
    for (const seeds of [2, LISTING_RANGE_MAX_COMBINATIONS]) {
      const fields = { provider: ["seedance-2-fast", "ltx-2.5-fast"], seed: count(seeds).map((i) => i + 1), duration: [4] }
      expect((await estimateWorkflowListingRange([picture, saved] as EstimateNode[], start, options("v", fields))).ceiling.preview, `${seeds} seeds`).toBe(390)
    }
  })

  it("a hundred videos that each stay under the limit are held to one over all of them, with a turn for others between two", async () => {
    // Two lengths among so many that every question reads a long list.
    const nodes = count(100).map((i) => ({ ...saved, id: `v${i}` }))
    const lengths = [4, 5, ...count(200).map((i) => i + 1_000)]
    const { domains, asked, turns } = await told(nodes, { provider: ["seedance-2-fast", "seedance-2"], seed: count(100), duration: lengths })
    const each = 2 * (1 + 100)
    const room = Math.floor(LEFT_ALONE_VALUES_READ_AT_MOST / (each * lengths.length))
    expect([each <= LISTING_RANGE_MAX_COMBINATIONS, room]).toEqual([true, 6])
    expect({ asked, turns }).toEqual({ asked: room * each, turns: room })
    expect(domains.filter((d) => d.field === "duration" && d.orAsSaved)).toHaveLength(100 - room)
  })

  it("a hundred videos with every model, size, length and shape restricted are read in moments, and priced little oftener than for what they offer", async () => {
    const nodes = count(100).map((i) => ({ ...saved, id: `v${i}` }))
    const fields = { provider: VIDEO_GEN_PROVIDERS, duration: [5, 10], resolution: ["720p", "1080p"], aspectRatio: ["16:9", "9:16"] }
    const started = performance.now()
    const { saved: graph, domains, runs } = await told(nodes, fields)
    expect(performance.now() - started).toBeLessThan(scaledTimeout(1_000))
    const perNode = VIDEO_GEN_PROVIDERS.length + 6
    const price = async (priced: ReadonlyArray<EstimateNode>): Promise<AppListingEstimate> => ({ preview: priced.reduce((sum, n) => sum + (Number(n.data?.duration) || 8), 0), final: 0, previewPerMinute: 0, finalPerMinute: 0 })
    const [before, after] = [
      await listingCeiling(graph, listingFieldDomains({ presentationSettings: { inputItems: nodes.flatMap(({ id }) => exposing(id, fields).presentationSettings.inputItems) } }, graph), await price(graph), price, { runs }),
      await listingCeiling(graph, domains, await price(graph), price, { runs }),
    ]
    // The greedy walk over what is offered, and its end.
    expect(before.pricingRuns).toBe(1 + 100 * perNode)
    expect(after.ceiling.preview).toBeGreaterThanOrEqual(before.ceiling.preview)
    expect(after.pricingRuns).toBeLessThan(1.5 * before.pricingRuns)
  }, scaledTimeout(60_000))
})
