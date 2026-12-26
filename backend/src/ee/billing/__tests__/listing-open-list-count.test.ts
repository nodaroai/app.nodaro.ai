// @test-units-by-name prices the node types it names (generate-image, list, segment-objects, split-into-layers, text-prompt, upscale-image)
/**
 * A listing's "up to" counts the most items a list output can make when the
 * app's user decides its count with a value the range cannot enumerate
 * (decided 2026-12-25). Segment Objects makes one cutout per object named, at
 * most 6, and is itself priced per cutout: an app that lets its user type the
 * names lists the node at the names the creator saved and the next node on an
 * Each wire once per name, and "up to" at six cutouts and six runs. The listed
 * price stays at the saved settings, a field the range enumerates (a bounded
 * Max layers) is priced through its values as before, and so is every app
 * with no such field. Only a setting the unit says decides the count opens it
 * (its manifest's `listReads`), and only when the unit's rule reads it for the
 * settings the node has: a typed description, or the other model's layer
 * count, leaves the "up to" as it was. A model typed freely is priced once per
 * model the unit runs. A mapping opens a count only where a run resolves it.
 * The run estimate is not touched.
 *
 * Each case compares a listing with the listing of its parts, so a price never
 * changes the expectation.
 */
import { describe, expect, it, vi } from "vitest"

// The static price table (no live table to read): the counts, not a price, are what is tested.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { CreditsService, estimateWorkflowListingCredits, type EstimateEdge, type EstimateNode } from "../credits.js"
import { listingOpenListKeys, listingOpenModelDomains, listingOpenValueNodeIds } from "../listing-range.js"
import { NODE_MAPPABLE_FIELDS } from "@nodaro/shared/nodes"
import { ListingPriceTooLargeError } from "../../../lib/listing-price-limit.js"
import { ListingTooManyChoicesError } from "../../../lib/listing-too-many-choices.js"
import { listingRefusalSkip } from "../../../lib/listing-refusal.js"

type Publish = "app" | "component" | "template"

const field = (nodeId: string, f: string) => ({ type: "field", id: `${nodeId}-${f}`, nodeId, field: f })
const settings = (items: unknown[]) => ({ presentationSettings: { inputItems: items } })
const listing = (nodes: EstimateNode[], edges: EstimateEdge[], items?: unknown[], publishType: Publish = "app") =>
  estimateWorkflowListingCredits(nodes, edges, {
    publishType,
    replaceableMediaNodeIds: new Set(),
    ...(items ? { snapshotSettings: settings(items) } : {}),
  })
/** One node's listed price alone. */
const alone = async (node: EstimateNode) => (await listing([node], [])).preview

const segment = (objects: string[], data: Record<string, unknown> = {}): EstimateNode =>
  ({ id: "seg", type: "segment-objects", data: { objects, resolution: "1K", placement: "original", ...data } })
const upscale: EstimateNode = { id: "up", type: "upscale-image", data: { provider: "recraft-upscale" } }
const eachObject: EstimateEdge[] = [{ source: "seg", target: "up", sourceHandle: "objects", targetHandle: "image" }]
const two = segment(["the mug", "the lamp"])
/** The node at the most cutouts a run holds for: its own line in an "up to" whose names are typed. */
const six = segment(["a", "b", "c", "d", "e", "f"])

describe("an app whose user types the objects to cut out", () => {
  it("the exposed names are a value the range cannot enumerate, on a node whose list output has a limit", () => {
    const names = settings([field("seg", "objects")])
    const open = listingOpenValueNodeIds(names, [two, upscale])
    expect([...open]).toEqual(["seg"])
    expect([...listingOpenListKeys(names, [two, upscale], eachObject, open)].map(([id, keys]) => [id, [...keys]])).toEqual([["seg", ["objects"]]])
    // A typed setting that does not decide the count (the extra instructions) opens nothing.
    const note = settings([field("seg", "prompt")])
    expect([...listingOpenValueNodeIds(note, [two, upscale])]).toEqual(["seg"])
    expect(listingOpenListKeys(note, [two, upscale], eachObject, new Set(["seg"])).size).toBe(0)
    // A node with no sized list output is never counted, whatever it exposes.
    expect(listingOpenListKeys(settings([field("up", "provider")]), [two, upscale], eachObject, new Set(["up"])).size).toBe(0)
  })

  it("the figures at the static prices: listed 40 + 2 runs, up to 120 + 6 runs", async () => {
    // Two cutouts at 1K are 40 credits and six are 120 (the unit's own rows).
    expect([await alone(two), await alone(six)]).toEqual([40, 120])
    const up = await alone(upscale)
    const l = await listing([two, upscale], eachObject, [field("seg", "objects")])
    expect(l.preview).toBe(40 + 2 * up)
    expect(l.ceiling?.preview).toBe(120 + 6 * up)
  })

  it.each(["app", "component", "template"] as const)("a %s lists the saved two cutouts and two runs of the next node, and up to six of each", async (publishType) => {
    const seg = await alone(two)
    const up = await alone(upscale)
    const l = await listing([two, upscale], eachObject, [field("seg", "objects")], publishType)
    expect(l.preview).toBe(seg + 2 * up)
    expect(l.ceiling?.preview).toBe((await alone(six)) + 6 * up)
    // The listed price is the listing with no settings at all.
    expect(l.preview).toBe((await listing([two, upscale], eachObject, undefined, publishType)).preview)
  })

  it("six names saved: the \"up to\" is the listed price", async () => {
    const l = await listing([six, upscale], eachObject, [field("seg", "objects")])
    expect(l.ceiling).toEqual({ preview: l.preview, final: l.final, previewPerMinute: l.previewPerMinute, finalPerMinute: l.finalPerMinute })
  })

  it("the names not exposed: the \"up to\" is unchanged, the saved two runs", async () => {
    const none = await listing([two, upscale], eachObject, [])
    expect(none.ceiling?.preview).toBe(none.preview)
    // Only fields the range enumerates: priced through their values, the count as saved.
    const sized = await listing([two, upscale], eachObject, [field("seg", "resolution")])
    const dearest = Math.max(...(await Promise.all(["1K", "2K", "4K", "8K"].map((resolution) => alone(segment(["the mug", "the lamp"], { resolution }))))))
    expect(sized.ceiling?.preview).toBe(dearest + 2 * (await alone(upscale)))
  })

  it("an enumerated field beside the typed names: each combination counts six runs", async () => {
    const l = await listing([two, upscale], eachObject, [field("seg", "objects"), field("seg", "resolution")])
    const dearest = Math.max(...(await Promise.all(["1K", "2K", "4K", "8K"].map((resolution) => alone(segment(["the mug", "the lamp"], { resolution }))))))
    const dearestSix = Math.max(...(await Promise.all(["1K", "2K", "4K", "8K"].map((resolution) => alone(segment(["a", "b", "c", "d", "e", "f"], { resolution }))))))
    expect(dearest).toBeLessThan(dearestSix)
    expect(l.ceiling?.preview).toBe(dearestSix + 6 * (await alone(upscale)))
  })

  it("run once per picture (a list of three into it): three times six runs", async () => {
    const list: EstimateNode = { id: "pics", type: "list", data: { items: "https://r2/a.png\nhttps://r2/b.png\nhttps://r2/c.png" } }
    const edges: EstimateEdge[] = [{ source: "pics", target: "seg", targetHandle: "image" }, ...eachObject]
    const l = await listing([list, two, upscale], edges, [field("seg", "objects")])
    const seg = await alone(two)
    const up = await alone(upscale)
    expect(l.preview).toBe(3 * seg + 3 * 2 * up)
    expect(l.ceiling?.preview).toBe(3 * (await alone(six)) + 3 * 6 * up)
  })

  it("the names mapped from a text the app's user types: a run cuts the saved names, so the \"up to\" is the listed price", async () => {
    // A run resolves a mapping only onto the settings its node type lists in the executor's own
    // table; this node has no row, so a mapped value never reaches the names.
    expect(NODE_MAPPABLE_FIELDS["segment-objects"]).toBeUndefined()
    const text: EstimateNode = { id: "names", type: "text-prompt", data: { text: "the mug, the lamp" } }
    const mapped = segment(["the mug", "the lamp"], { fieldMappings: { objects: { sourceNodeId: "names" } } })
    const items = [field("names", "text")]
    const l = await listing([text, mapped, upscale], eachObject, items)
    expect(l.ceiling?.preview).toBe(l.preview)
    // The same on a wire into the setting.
    const wired = await listing([text, two, upscale], [...eachObject, { source: "names", target: "seg", targetHandle: "field-objects" }], items)
    expect(wired.ceiling?.preview).toBe(wired.preview)
  })

  it("a mapping a run does resolve follows the executor's table: a key it lists that decides no count opens nothing", () => {
    // Generate Image's prompt is mappable and typed, and the node has no sized list output.
    expect(NODE_MAPPABLE_FIELDS["generate-image"]).toContain("prompt")
    const text: EstimateNode = { id: "t", type: "text-prompt", data: { text: "a mug" } }
    const image: EstimateNode = { id: "img", type: "generate-image", data: { provider: "gpt-image-2", fieldMappings: { prompt: { sourceNodeId: "t" } } } }
    expect(listingOpenListKeys(settings([field("t", "text")]), [text, image], [], new Set(["t"])).size).toBe(0)
  })

  it("only the extra instructions typed, or mapped from a typed text: the \"up to\" is the listed price", async () => {
    const typed = await listing([two, upscale], eachObject, [field("seg", "prompt")])
    expect(typed.ceiling?.preview).toBe(typed.preview)
    const text: EstimateNode = { id: "note", type: "text-prompt", data: { text: "keep the shadows" } }
    const mapped = segment(["the mug", "the lamp"], { fieldMappings: { prompt: { sourceNodeId: "note" } } })
    const l = await listing([text, mapped, upscale], eachObject, [field("note", "text")])
    expect(l.ceiling?.preview).toBe(l.preview)
  })

  it("the run estimate is not touched: the saved two cutouts and two runs, line by line", async () => {
    const run = CreditsService.estimateWorkflowBaseCredits([two, upscale], eachObject, { runNodeIds: new Set(["seg", "up"]) })
    expect(run).toBe((await alone(two)) + 2 * (await alone(upscale)))
    // The settings a listing prices are never changed: the same object, with no mark left on it.
    const before = JSON.stringify(two)
    await listing([two, upscale], eachObject, [field("seg", "objects")])
    expect(JSON.stringify(two)).toBe(before)
    expect(Object.getOwnPropertySymbols(two.data!)).toEqual([])
  })
})

describe("a list output whose count the range enumerates", () => {
  const split = (maxLayers: number): EstimateNode => ({ id: "split", type: "split-into-layers", data: { maxLayers, size: "1K" } })
  const eachLayer: EstimateEdge[] = [{ source: "split", target: "up", sourceHandle: "layers", targetHandle: "image" }]

  const plain = (l: Awaited<ReturnType<typeof listing>>) => ({ preview: l.preview, final: l.final, previewPerMinute: l.previewPerMinute, finalPerMinute: l.finalPerMinute })
  /** The node on its other model, which decides the layers by its own layer count or layer descriptions. */
  const other = (data: Record<string, unknown> = {}): EstimateNode => ({ id: "split", type: "split-into-layers", data: { provider: "nano-banana-3", resolution: "1K", ...data } })

  it("only its description typed: the \"up to\" is the listed price, as before", async () => {
    const l = await listing([split(3), upscale], eachLayer, [field("split", "prompt")])
    expect(l.preview).toBe((await alone(split(3))) + 3 * (await alone(upscale)))
    expect(l.ceiling).toEqual(plain(l))
  })

  it("a setting only the other model reads, typed on the default model: the \"up to\" is the listed price", async () => {
    // On the default model a run makes Max layers (3 here) whatever the layer count or descriptions say.
    for (const f of ["layerPrompts", "numLayers"]) {
      const l = await listing([split(3), upscale], eachLayer, [field("split", f)])
      expect(l.preview).toBe((await alone(split(3))) + 3 * (await alone(upscale)))
      expect(l.ceiling, f).toEqual(plain(l))
    }
  })

  it("the other model's layer count typed freely: its own line at the most images it is charged for, and the most layers", async () => {
    // Layer count 3 saved: 3 images held (the background and 2 layers). Typed, a run may leave the
    // count to the model: held for 10 images, and up to 99 layers delivered.
    const three = other({ numLayers: 3 })
    const l = await listing([three, upscale], eachLayer, [field("split", "numLayers")])
    const up = await alone(upscale)
    expect(l.preview).toBe((await alone(three)) + 2 * up)
    expect(l.ceiling?.preview).toBe((await alone(other())) + 99 * up)
    expect(await alone(other())).toBeGreaterThan(await alone(three))
    // Max layers is not read on this model: typed (were it free text) it would open nothing.
    const none = await listing([three, upscale], eachLayer, [field("split", "prompt")])
    expect(none.ceiling).toEqual(plain(none))
  })

  it("the model typed freely: priced once per model the unit runs, each with the settings it reads", async () => {
    // Saved on the other model at 1K, with Max layers 99 and size 2K left on the node from before.
    const saved = other({ maxLayers: 99, size: "2K" })
    const onDefault: EstimateNode = { id: "split", type: "split-into-layers", data: { ...saved.data, provider: "seedream-5.5" } }
    const items = [field("split", "provider")]
    expect(listingOpenModelDomains([saved], listingOpenListKeys(settings(items), [saved], [], new Set(["split"])))).toEqual([
      { nodeId: "split", field: "provider", values: ["seedream-5.5", "nano-banana-3"], model: true, pricingOnly: true },
    ])
    // The default model at 2K holds 100 images (99 layers and the base): 1579 credits at the static prices.
    expect(await alone(onDefault)).toBe(1579)
    expect(await alone(saved)).toBeLessThan(1579)
    const l = await listing([saved, upscale], eachLayer, items)
    const up = await alone(upscale)
    expect(l.preview).toBe((await alone(saved)) + 99 * up)
    expect(l.ceiling?.preview).toBe(1579 + 99 * up)
    // The model alone opens no count: on the default model at Max layers 3, the other model's own count applies.
    const small = await listing([split(3), upscale], eachLayer, items)
    expect(small.preview).toBe((await alone(split(3))) + 3 * up)
    expect(small.ceiling?.preview).toBe(Math.max((await alone(split(3))) + 3 * up, (await alone(other({ maxLayers: 3, size: "1K" }))) + 99 * up))
  })

  it("ten nodes with the model typed freely are more combinations than can be priced: refused, and a backfill skips the row", async () => {
    // 1,024 model combinations: priced exactly or not at all.
    const ids = Array.from({ length: 10 }, (_, i) => `split${i}`)
    const tenSaved = ids.map((id): EstimateNode => ({ ...other({ maxLayers: 99, size: "2K" }), id }))
    const err = await listing(tenSaved, [], ids.map((id) => field(id, "provider"))).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(ListingTooManyChoicesError)
    expect(listingRefusalSkip(err)).toBe("listing_too_many_choices: a freely typed model with more than 512 combinations in all")
    // Nine are 512 combinations, the most that fit: every one priced, each node on its dearer model.
    const nine = await listing(tenSaved.slice(0, 9), [], ids.slice(0, 9).map((id) => field(id, "provider")))
    expect(nine.ceiling?.preview).toBe(9 * 1579)
  })

  it("typed models beside Max layers and Size offered: refused past the budget, exact within it, and as ever with the model not typed", async () => {
    // Two nodes saved on the default model at 5 layers and 1K, 8 offered combinations each, and a
    // four-value select: 256 offered combinations.
    const ids = ["splitA", "splitB"]
    const at = (id: string, data: Record<string, unknown>): EstimateNode => ({ id, type: "split-into-layers", data })
    const savedTwo = ids.map((id) => at(id, { maxLayers: 5, size: "1K" }))
    const offered = (id: string) => [{ ...field(id, "maxLayers"), allowedValues: [1, 5, 10, 20] }, { ...field(id, "size"), allowedValues: ["1K", "2K"] }]
    const items = [...ids.flatMap(offered), field("seg", "resolution")]
    // The dearest real run, priced as one graph: both nodes on the default model at 20 layers and 2K.
    const dearest = (provider?: string) => listing([...ids.map((id) => at(id, { maxLayers: 20, size: "2K", ...(provider ? { provider } : {}) })), segment(["the mug", "the lamp"], { resolution: "8K" })], [])
    // The model not typed: the 256 combinations one by one, as before.
    const fixed = await listing([...savedTwo, two], [], items)
    expect(fixed.ceiling?.preview).toBe((await dearest()).preview)
    // Typed on both nodes: 256 x 4 combinations, refused.
    await expect(listing([...savedTwo, two], [], [...items, ...ids.map((id) => field(id, "provider"))])).rejects.toBeInstanceOf(ListingTooManyChoicesError)
    // One node, its model typed, its fields offered: 16 combinations, each priced. The other model is
    // the dearer one at the saved 5 layers and 1K, the default one at 20 layers and 2K: the "up to" is that run.
    const line = async (data: Record<string, unknown>) => alone(at("splitA", data))
    expect(await line({ maxLayers: 5, size: "1K", provider: "nano-banana-3" })).toBeGreaterThan(await line({ maxLayers: 5, size: "1K" }))
    expect(await line({ maxLayers: 20, size: "2K" })).toBeGreaterThan(await line({ maxLayers: 20, size: "2K", provider: "nano-banana-3" }))
    const one = await listing([savedTwo[0]!], [], [...offered("splitA"), field("splitA", "provider")])
    expect(one.ceiling?.preview).toBe(await line({ maxLayers: 20, size: "2K" }))
  })

  it("a bounded Max layers is priced through its values, as before: its largest, never the output's limit", async () => {
    const l = await listing([split(3), upscale], eachLayer, [field("split", "maxLayers")])
    const up = await alone(upscale)
    expect(l.preview).toBe((await alone(split(3))) + 3 * up)
    expect(l.ceiling?.preview).toBe((await alone(split(20))) + 20 * up)
    expect(l.ceiling).toEqual((await listing([split(20), upscale], eachLayer, [])).ceiling)
  })
})

describe("the listed-price limit holds for the larger \"up to\"", () => {
  // Twelve chained cutouts, one name each: one run of each as saved, and 6 to the 12th runs of the
  // last step when every one's names are typed — more credits than a listed price can be stored at.
  const depth = 12
  const nodes: EstimateNode[] = [
    ...Array.from({ length: depth }, (_, i) => ({ id: `s${i}`, type: "segment-objects", data: { objects: ["the mug"], resolution: "1K" } })),
    upscale,
  ]
  const edges: EstimateEdge[] = [
    ...Array.from({ length: depth - 1 }, (_, i) => ({ source: `s${i}`, target: `s${i + 1}`, sourceHandle: "objects", targetHandle: "image" })),
    { source: `s${depth - 1}`, target: "up", sourceHandle: "objects", targetHandle: "image" },
  ]

  it("published with no names exposed, refused with every one exposed", async () => {
    const saved = await listing(nodes, edges, [])
    expect(saved.ceiling?.preview).toBe(saved.preview)
    const exposed = nodes.slice(0, depth).map((n) => field(n.id!, "objects"))
    await expect(listing(nodes, edges, exposed)).rejects.toBeInstanceOf(ListingPriceTooLargeError)
  })
})
