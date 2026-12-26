// @test-units-by-name prices the node types it names (split-into-layers, generate-video)
/**
 * A choice a video model's route refused when an app was published is stored
 * with the version and refused on every run that makes it. A model the app's
 * user types freely on another node (a list rule's model field, priced once
 * per model for the "up to": `listingOpenModelDomains`) is for pricing only:
 * it is not a field the app offers a list of, a run may leave it unset or send
 * any text, and the refusal never depended on it. So it must never be part of
 * the stored refusal or of the comparison a run is held by — whatever that
 * node's model is at run time, the refused choice stays refused — and the
 * open list count mark never reaches the stored record either.
 */
import { describe, expect, it } from "vitest"
import { LEFT_OUT_CHOICES_SETTINGS_KEY, leftOutChoiceInGraph, leftOutChoiceOf, readLeftOutChoices, withLeftOutChoices } from "@nodaro/render-rules"
import type { AppListingEstimate, EstimateNode } from "../credits.js"
import { LISTING_RANGE_MAX_COMBINATIONS, LISTING_RANGE_MAX_TYPED_COMBINATIONS, listingCeiling, listingFieldDomains, listingOpenListKeys, listingOpenModelDomains, type ListingFieldDomain } from "../listing-range.js"
import { leftOutChoiceRunRefusal } from "../../../lib/app-left-out-choice-refusal.js"
import { ListingTooManyChoicesError } from "../../../lib/listing-too-many-choices.js"
import { RouteCannotTakeRequestError } from "../../../lib/video-route-refusal.js"

const field = (nodeId: string, f: string, allowedValues?: unknown[]) => ({ type: "field", id: `${nodeId}-${f}`, nodeId, field: f, ...(allowedValues ? { allowedValues } : {}) })
const zero: AppListingEstimate = { preview: 0, final: 0, previewPerMinute: 0, finalPerMinute: 0 }

// A clip whose length the app's user picks (5 seconds or Auto), beside a split whose model, and whose
// layer count on its other model, the user types freely. No model is saved on the split: its default runs.
const clip: EstimateNode = { id: "clip", type: "generate-video", data: { provider: "seedance-2-5", duration: 5, resolution: "480p" } }
const split: EstimateNode = { id: "split", type: "split-into-layers", data: { maxLayers: 3, size: "1K", numLayers: 3 } }
const nodes = [clip, split]
const settings = { presentationSettings: { inputItems: [field("clip", "duration", [5, "auto"]), field("split", "provider"), field("split", "numLayers")] } }

/** The route takes no Auto length for this clip, whatever the split's model; the split prices more on its other model. */
const seen: Array<Record<string, unknown>> = []
const price = async (graph: ReadonlyArray<EstimateNode>): Promise<AppListingEstimate> => {
  const data = (id: string) => (graph.find((n) => n.id === id)?.data ?? {}) as Record<string, unknown>
  seen.push({ duration: data("clip").duration, provider: data("split").provider, marked: Object.getOwnPropertySymbols(data("split")).length > 0 })
  if (data("clip").duration === "auto") throw new RouteCannotTakeRequestError("seedance-2-5:480p", "size_or_length")
  return { ...zero, preview: data("split").provider === "nano-banana-3" ? 50 : 10 }
}

async function published() {
  const openListKeys = listingOpenListKeys(settings, nodes, [], new Set(["split"]))
  const modelDomains = listingOpenModelDomains(nodes, openListKeys)
  const domains = [...modelDomains, ...listingFieldDomains(settings, nodes)]
  const { ceiling, leftOut } = await listingCeiling(nodes, domains, { ...zero, preview: 10 }, price, { leaveOutRefused: true, openListKeys })
  return { ceiling, leftOut, modelDomains, stored: withLeftOutChoices(settings, leftOut) }
}

describe("a refused choice beside a node whose model the app's user types", () => {
  it("the model is priced per model for the \"up to\", with the list count mark where that model reads the typed count", async () => {
    seen.length = 0
    const { ceiling, modelDomains } = await published()
    expect(modelDomains.map((d) => [d.nodeId, d.field, d.values])).toEqual([["split", "provider", ["seedream-5.5", "nano-banana-3"]]])
    expect(ceiling.preview).toBe(50)
    expect(seen).toContainEqual({ duration: 5, provider: "nano-banana-3", marked: true })
    expect(seen).toContainEqual({ duration: 5, provider: "seedream-5.5", marked: false })
  })

  it("the stored refusal names only the field the app offers a list of, once, with no mark in it", async () => {
    const { leftOut, stored } = await published()
    expect(leftOut?.fields).toEqual([{ nodeId: "clip", field: "duration", values: [5, "auto"], model: false }])
    expect(leftOut?.choices).toEqual([{ values: ["auto"], reason: "size_or_length", identifier: "seedance-2-5:480p" }])
    const text = JSON.stringify(stored[LEFT_OUT_CHOICES_SETTINGS_KEY])
    expect(text).not.toMatch(/split|provider|seedream|nano-banana|openListCount/)
  })

  it.each([
    ["left unset", undefined],
    ["an unknown model", "some-other-model"],
    ["empty", ""],
    ["the default model", "seedream-5.5"],
    ["the other model", "nano-banana-3"],
  ] as const)("the split's model %s at run time: Auto is refused, 5 seconds runs", async (_name, provider) => {
    const { stored } = await published()
    const snapshot = nodes.map((n) => ({ id: n.id!, type: n.type, data: n.data }))
    const run = (duration: unknown) => ({ clip: { duration }, ...(provider === undefined ? {} : { split: { provider } }) })
    const refused = leftOutChoiceRunRefusal(snapshot, stored, run("auto"))
    expect(refused).toBeInstanceOf(RouteCannotTakeRequestError)
    expect(refused).toMatchObject({ reason: "size_or_length", priceId: "seedance-2-5:480p" })
    expect(leftOutChoiceRunRefusal(snapshot, stored, run(5))).toBeNull()
  })
})

describe("the models priced for the \"up to\" never change which refusals an app stores", () => {
  // Two offered fields of 13 and 12 values: 156 combinations, priced one by one. With the two models
  // of a typed model field counted in, it would be 312, past the bound, and each field would be taken
  // one at a time at its dearest: `a` beside the saved `b`, then `b` beside the dearest `a`.
  const a: ListingFieldDomain = { nodeId: "n", field: "a", values: Array.from({ length: 13 }, (_, i) => i), model: false }
  const b: ListingFieldDomain = { nodeId: "n", field: "b", values: Array.from({ length: 12 }, (_, i) => i), model: false }
  const model: ListingFieldDomain = { nodeId: "m", field: "provider", values: ["one", "two"], model: true, pricingOnly: true }
  const graph: EstimateNode[] = [{ id: "n", type: "generate-video", data: { a: 0, b: 0 } }, { id: "m", type: "split-into-layers", data: {} }]
  /** Dearer with each field; the route refuses a = 7 with b = 5, a combination the one-at-a-time search never prices. */
  const priceOf = (refuses: (d: Record<string, unknown>, m: Record<string, unknown>) => boolean) => async (g: ReadonlyArray<EstimateNode>): Promise<AppListingEstimate> => {
    const d = (g.find((n) => n.id === "n")?.data ?? {}) as Record<string, number>
    const m = (g.find((n) => n.id === "m")?.data ?? {}) as Record<string, unknown>
    if (refuses(d, m)) throw new RouteCannotTakeRequestError("clip:row", "size_or_length")
    return { ...zero, preview: 1 + d.a! + d.b! + (m.provider === "two" ? 100 : 0) }
  }
  const sevenFive = (d: Record<string, unknown>) => d.a === 7 && d.b === 5
  const floor = { ...zero, preview: 1 }

  it("an app of 129 to 256 offered combinations with a typed model: priced one by one, the refused one stored", async () => {
    expect(13 * 12).toBeGreaterThan(LISTING_RANGE_MAX_COMBINATIONS / 2)
    expect(13 * 12).toBeLessThanOrEqual(LISTING_RANGE_MAX_COMBINATIONS)
    expect(13 * 12 * 2).toBeGreaterThan(LISTING_RANGE_MAX_COMBINATIONS)
    const without = await listingCeiling(graph, [a, b], floor, priceOf(sevenFive), { leaveOutRefused: true })
    const withModel = await listingCeiling(graph, [model, a, b], floor, priceOf(sevenFive), { leaveOutRefused: true })
    // The record with no typed model is what it always was, and the typed model changes nothing in it.
    expect(JSON.stringify(without.leftOut)).toBe(JSON.stringify({
      fields: [{ nodeId: "n", field: "a", values: a.values, model: false }, { nodeId: "n", field: "b", values: b.values, model: false }],
      choices: [{ values: [7, 5], reason: "size_or_length", identifier: "clip:row" }],
    }))
    expect(JSON.stringify(withModel.leftOut)).toBe(JSON.stringify(without.leftOut))
    // The "up to" still takes the dearer model.
    expect(without.ceiling.preview).toBe(1 + 12 + 11)
    expect(withModel.ceiling.preview).toBe(1 + 12 + 11 + 100)
    // A run that makes the refused combination is refused, whatever the model field holds.
    const stored = withLeftOutChoices({}, withModel.leftOut)
    const snapshot = graph.map((n) => ({ id: n.id!, type: n.type, data: n.data }))
    const models: Array<Record<string, Record<string, unknown>>> = [{}, { m: { provider: "two" } }, { m: { provider: "anything" } }]
    for (const m of models) {
      expect(leftOutChoiceRunRefusal(snapshot, stored, { n: { a: 7, b: 5 }, ...m })).toBeInstanceOf(RouteCannotTakeRequestError)
      expect(leftOutChoiceRunRefusal(snapshot, stored, { n: { a: 7, b: 4 }, ...m })).toBeNull()
    }
  })

  it("a refusal that holds under one model only is not a choice the app left out", async () => {
    // The stored record does not name the model, so it could not say which runs it holds for: such a
    // refusal is kept out, the combination is priced under the model that takes it, and the run's own
    // admission refuses it when it arises.
    const underTwo = (d: Record<string, unknown>, m: Record<string, unknown>) => sevenFive(d) && m.provider === "two"
    const { leftOut, ceiling } = await listingCeiling(graph, [model, a, b], floor, priceOf(underTwo), { leaveOutRefused: true })
    expect(leftOut).toBeNull()
    expect(ceiling.preview).toBe(1 + 12 + 11 + 100)
  })

  it("with no field the app offers, nothing is left out: no record that would read as every run", async () => {
    const underTwo = (_d: Record<string, unknown>, m: Record<string, unknown>) => m.provider === "two"
    const one = await listingCeiling(graph, [model], floor, priceOf(underTwo), { leaveOutRefused: true })
    expect(one.leftOut).toBeNull()
    // Even refused under every model (the saved settings themselves price, so this cannot arise): no record.
    const every = await listingCeiling(graph, [model], floor, priceOf((_d, m) => m.provider !== undefined), { leaveOutRefused: true })
    expect(every.leftOut).toBeNull()
  })

  it("a stored set with no fields matches no run", () => {
    const empty = { fields: [], choices: [{ values: [], reason: "size_or_length", identifier: "clip:row" }] }
    expect(readLeftOutChoices({ [LEFT_OUT_CHOICES_SETTINGS_KEY]: empty })).toBeNull()
    expect(leftOutChoiceOf(empty, () => undefined)).toBeNull()
    expect(leftOutChoiceInGraph(empty, graph)).toBeNull()
    const snapshot = graph.map((n) => ({ id: n.id!, type: n.type, data: n.data }))
    expect(leftOutChoiceRunRefusal(snapshot, { [LEFT_OUT_CHOICES_SETTINGS_KEY]: empty }, {})).toBeNull()
  })
})

describe("a listing with a typed model is priced exactly, within one budget, or refused", () => {
  // Nodes whose model the app's user types, each dearer on one of its two models (odd ones on the
  // first), and a clip with two offered fields.
  const typed = (count: number): ListingFieldDomain[] =>
    Array.from({ length: count }, (_, i) => ({ nodeId: `m${i}`, field: "provider", values: ["one", "two"], model: true as const, pricingOnly: true as const }))
  const graphOf = (count: number): EstimateNode[] => [
    { id: "n", type: "generate-video", data: { a: 0, b: 0, c: 0 } },
    ...Array.from({ length: count }, (_, i): EstimateNode => ({ id: `m${i}`, type: "split-into-layers", data: {} })),
  ]
  const values = (f: string, count: number): ListingFieldDomain => ({ nodeId: "n", field: f, values: Array.from({ length: count }, (_, i) => i), model: false })
  const dearer = (i: number) => (i % 2 ? "one" : "two")
  let runs = 0
  /** A sum of per-node lines: 1 for the clip and its fields' values, and 10 or 100 + its place for each typed node. */
  const priceOf = (refuses: (d: Record<string, number>) => boolean = () => false) => async (g: ReadonlyArray<EstimateNode>): Promise<AppListingEstimate> => {
    runs += 1
    const d = (g.find((n) => n.id === "n")?.data ?? {}) as Record<string, number>
    if (refuses(d)) throw new RouteCannotTakeRequestError("clip:row", "size_or_length")
    const models = g.filter((n) => n.id !== "n").map((n) => (n.data as Record<string, unknown>).provider)
    return { ...zero, preview: 1 + d.a! + d.b! + d.c! + models.reduce<number>((sum, m, i) => sum + (m === dearer(i) ? 100 + i : 10), 0) }
  }
  const allDearest = (count: number) => Array.from({ length: count }, (_, i) => 100 + i).reduce((x, y) => x + y, 0)
  const floorOf = (count: number) => ({ ...zero, preview: 1 + 10 * count })
  const sevenFive = (d: Record<string, number>) => d.a === 7 && d.b === 5
  const refusal = async (run: () => Promise<unknown>) => run().then(() => null, (err: unknown) => err)

  // As a publish prices it: a typed model is itself an open list key, so the saved settings at
  // their open list count are priced once besides the combinations.
  const open = (count: number) => ({ openListKeys: new Map(Array.from({ length: count }, (_, i) => [`m${i}`, new Set(["provider"])] as const)) })

  it("nine typed models are 512 combinations, the most that fit: each is priced, and the \"up to\" is every node on its dearer model", async () => {
    expect(2 ** 9).toBe(LISTING_RANGE_MAX_TYPED_COMBINATIONS)
    const { ceiling, pricingRuns } = await listingCeiling(graphOf(9), typed(9), floorOf(9), priceOf(), open(9))
    expect(ceiling.preview).toBe(1 + allDearest(9))
    expect(pricingRuns).toBe(LISTING_RANGE_MAX_TYPED_COMBINATIONS + 1)
  })

  it("256 offered combinations under one typed model of two fit: priced pair by pair, the refused combination stored as without the model", async () => {
    const [a, b] = [values("a", 16), values("b", 16)]
    const without = await listingCeiling(graphOf(1), [a, b], floorOf(1), priceOf(sevenFive), { leaveOutRefused: true })
    const withModel = await listingCeiling(graphOf(1), [...typed(1), a, b], floorOf(1), priceOf(sevenFive), { leaveOutRefused: true, ...open(1) })
    expect(without.pricingRuns).toBe(256)
    expect(withModel.pricingRuns).toBe(512 + 1)
    expect(withModel.ceiling.preview).toBe(1 + 15 + 15 + 100)
    expect(JSON.stringify(withModel.leftOut)).toBe(JSON.stringify(without.leftOut))
    expect(without.leftOut?.choices).toEqual([{ values: [7, 5], reason: "size_or_length", identifier: "clip:row" }])
  })

  it("513 combinations are refused, with nothing priced and nothing to store", async () => {
    runs = 0
    // 19 x 9 offered combinations under a typed model of three: 513.
    const three: ListingFieldDomain = { nodeId: "m0", field: "provider", values: ["one", "two", "three"], model: true, pricingOnly: true }
    const offered = [values("a", 19), values("b", 9)]
    const err = await refusal(() => listingCeiling(graphOf(1), [three, ...offered], floorOf(1), priceOf(sevenFive), { leaveOutRefused: true, ...open(1) }))
    expect(err).toBeInstanceOf(ListingTooManyChoicesError)
    expect(err).toMatchObject({ code: "listing_too_many_choices", counted: "all", maxCombinations: 512 })
    expect((err as Error).message).toBe("This workflow offers too many choices to price, so it cannot be published: its user types a node's model freely, and the models and the other settings it offers make more than 512 combinations in all. Expose fewer settings, restrict their values, or offer the model as a fixed list of choices.")
    // Ten typed models: 1,024.
    expect(await refusal(() => listingCeiling(graphOf(10), typed(10), floorOf(10), priceOf(), open(10)))).toMatchObject({ counted: "all", maxCombinations: 512 })
    expect(runs).toBe(0)
    // One value fewer on a field: 19 x 8 x 3 = 456 combinations, each priced.
    const fits = await listingCeiling(graphOf(1), [three, values("a", 19), values("b", 8)], floorOf(1), priceOf(), open(1))
    expect(fits.pricingRuns).toBe(456 + 1)
  })

  it("offered fields past 256 combinations are never combined with a typed model: refused, and priced as ever without it", async () => {
    // Three fields of 31 values: 29,791 combinations, taken one field at a time at its dearest.
    const wide = [values("a", 31), values("b", 31), values("c", 31)]
    runs = 0
    const err = await refusal(() => listingCeiling(graphOf(1), [...typed(1), ...wide], floorOf(1), priceOf(), open(1)))
    expect(err).toBeInstanceOf(ListingTooManyChoicesError)
    expect(err).toMatchObject({ counted: "offered", maxCombinations: 256 })
    expect((err as Error).message).toMatch(/the other settings it offers make more than 256 combinations on their own\. Expose fewer settings/)
    // 257 offered combinations (not a product of the fields here, so: 17 x 16 = 272) are past it too.
    expect(await refusal(() => listingCeiling(graphOf(1), [...typed(1), values("a", 17), values("b", 16)], floorOf(1), priceOf(), open(1)))).toMatchObject({ counted: "offered" })
    expect(runs).toBe(0)
    // The same app with the model not typed: the one-field-at-a-time pass, its runs and its figure.
    const without = await listingCeiling(graphOf(1), wide, floorOf(1), priceOf())
    expect(without.pricingRuns).toBe(3 * 31 + 1)
    expect(without.ceiling.preview).toBe(1 + 30 + 30 + 30 + 10)
  })

  it("with only a typed list count, the saved settings at their most are priced once", async () => {
    const seg: EstimateNode = { id: "seg", type: "segment-objects", data: { objects: ["a", "b"] } }
    let marked = 0
    const price = async (g: ReadonlyArray<EstimateNode>): Promise<AppListingEstimate> => {
      marked += Object.getOwnPropertySymbols(g[0]!.data ?? {}).length
      return { ...zero, preview: 6 }
    }
    const { ceiling, pricingRuns } = await listingCeiling([seg], [], { ...zero, preview: 2 }, price, { openListKeys: new Map([["seg", new Set(["objects"])]]) })
    expect([ceiling.preview, pricingRuns, marked]).toEqual([6, 1, 1])
  })
})
