// @test-units-by-name it draws videos, what can bring one a picture and what can follow one; none is a unit
/**
 * How much work a listing takes, whatever graph and choices it is asked about:
 * counted, never timed. How often the graph is priced, and how often the start
 * rule reads it, is bounded; and past those bounds the "up to" is held to the
 * one that tells every run apart, and to what the server engine reserves.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { appListItemLimit } from "@nodaro/render-rules"

import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const seen = vi.hoisted(() => ({
  /** Times a whole graph was priced, and times one was read by the start rule. */
  priced: 0, read: 0,
  /** Whether the last listing told the runs without some of its user's pictures apart. Undefined when it has none. */
  toldApart: undefined as boolean | undefined,
  /** The limit to price a listing as past, whatever its graph. */
  past: undefined as "reading" | "pricing" | "lists" | undefined,
  /** The most wires the walk to the user's pictures was given. */
  wires: 0,
}))

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))
// Each pricing of an app's graph asks once which of its renders stop at Preview.
vi.mock("../../../lib/preview-stop-rule.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../lib/preview-stop-rule.js")>()
  return { ...real, previewStopsForListing: (...asked: Parameters<typeof real.previewStopsForListing>) => (seen.priced++, real.previewStopsForListing(...asked)) }
})
vi.mock("../../../services/workflow-engine/video-run-start.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../services/workflow-engine/video-run-start.js")>()
  return {
    ...real,
    videoRunStartsOf: (...asked: Parameters<typeof real.videoRunStartsOf>) => (seen.read++, real.videoRunStartsOf(...asked)),
    serverVideoRunsOf: (...asked: Parameters<typeof real.serverVideoRunsOf>) => (seen.read++, real.serverVideoRunsOf(...asked)),
    serverRunsOf: (...asked: Parameters<typeof real.serverRunsOf>) => (seen.read++, real.serverRunsOf(...asked)),
    videoWireSourcesOf: (...asked: Parameters<typeof real.videoWireSourcesOf>) => (seen.wires = Math.max(seen.wires, asked[1].length), real.videoWireSourcesOf(...asked)),
  }
})
vi.mock("../listing-left-out-pictures.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../listing-left-out-pictures.js")>()
  return {
    ...real,
    get SHORT_LISTS_NODES_READ_AT_MOST() { return seen.past === "lists" ? 0 : real.SHORT_LISTS_NODES_READ_AT_MOST },
    leftOutPlan: (graph: PictureGraph, nodesPriced: number) => {
      // As if so many more nodes stood behind every wire.
      const more = seen.past === "reading" ? Array.from({ length: real.LEFT_OUT_WIRES_READ_AT_MOST }, (_, i) => `more-${i}`) : []
      const sourcesOf: PictureGraph["sourcesOf"] = (wire) => [...graph.sourcesOf(wire), ...more]
      const plan = real.leftOutPlan({ ...graph, sourcesOf }, nodesPriced)
      seen.toldApart = plan && plan.together !== undefined
      return plan && seen.past === "pricing" ? { ...plan, apart: [], together: undefined } : plan
    },
  }
})

import { exposedListNodeIds, exposedMediaNodeIds } from "../../../lib/exposed-text-caps.js"
import type { SimpleNode } from "../../../services/workflow-engine/types.js"
import { estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type AppListingEstimate, type EstimateEdge, type EstimateNode } from "../credits.js"
import { LEFT_OUT_NODES_PRICED_AT_MOST, LEFT_OUT_WIRES_READ_AT_MOST, type PictureGraph } from "../listing-left-out-pictures.js"
import { LISTING_RANGE_MAX_COMBINATIONS, listingTurns } from "../listing-range.js"
import { PICTURE, randomApp, randomFrom, type RandomApp } from "./helpers/random-picture-app.js"
import { reservedForVideo } from "./helpers/reserved-for-video.js"

/** The listing of an app, with what it took to work out. */
async function listed(app: RandomApp, { publishType = "app", past }: { publishType?: "app" | "component"; past?: typeof seen.past } = {}) {
  const settings = { presentationSettings: { inputItems: [
    ...[...app.uploads, ...app.lists].map((nodeId) => ({ type: "node", nodeId })),
    ...app.fields.map((field) => ({ type: "field", id: `${field.nodeId}:${field.field}`, ...field })),
  ] } }
  Object.assign(seen, { priced: 0, read: 0, wires: 0, toldApart: undefined, past })
  const { floor, ceiling } = await estimateWorkflowListingRange(app.nodes as EstimateNode[], app.wires as EstimateEdge[], {
    publishType,
    replaceableMediaNodeIds: exposedMediaNodeIds(settings, app.nodes),
    exposedListNodeIds: exposedListNodeIds(settings, app.nodes),
    ...(publishType === "component" ? { pictureInputNodeIds: new Set(app.uploads) } : {}),
    snapshotSettings: settings,
  })
  return { floor, ceiling, priced: seen.priced, read: seen.read, wires: seen.wires, toldApart: seen.toldApart }
}

/** The limit of a test that prices hundreds of graphs. */
const SLOW = scaledTimeout(15_000)
/** Of one that prices an app again for every List with more items: each run is priced by what it gets, and the largest apps drawn take half a minute on a CI host of usual speed. */
const SLOWEST = scaledTimeout(40_000)

const count = (n: number) => Array.from({ length: n }, (_, i) => i)
/** A clip of this model costs 60 from a picture, 130 from text. */
const video = (id: string): SimpleNode => ({ id, type: "generate-video", data: { prompt: "a fox in the snow", provider: "bytedance-pro", duration: 5, seed: 1 } })
const upload = (id: string): SimpleNode => ({ id, type: "upload-image", data: { url: PICTURE } })
const wire = (source: string, target: string, targetHandle = "startFrame", sourceHandle = "image") => ({ source, target, sourceHandle, targetHandle })
const app = (parts: Partial<RandomApp>): RandomApp => ({ nodes: [], wires: [], uploads: [], lists: [], fields: [], ...parts })

/** Videos that each start from a picture of their own. */
const ownPictures = (n: number, fields: RandomApp["fields"] = []): RandomApp => app({
  nodes: count(n).flatMap((i) => [video(`v${i}`), upload(`pic${i}`)]),
  wires: count(n).map((i) => wire(`pic${i}`, `v${i}`)),
  uploads: count(n).map((i) => `pic${i}`),
  fields,
})
/** Videos that each run once for every picture of a List their user fills: three times from a picture (180), or once from text (130). */
const onLists = (n: number): RandomApp => app({
  nodes: count(n).flatMap((i): SimpleNode[] => [
    video(`on${i}`),
    { id: `rows${i}`, type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: count(3).map(() => [PICTURE]) } },
  ]),
  wires: count(n).map((i) => wire(`rows${i}`, `on${i}`, "startFrame", "q")),
  lists: count(n).map((i) => `rows${i}`),
})
const beside = (a: RandomApp, b: RandomApp): RandomApp => app({
  nodes: [...a.nodes, ...b.nodes], wires: [...a.wires, ...b.wires], uploads: [...a.uploads, ...b.uploads], lists: [...a.lists, ...b.lists], fields: [...a.fields, ...b.fields],
})
/** A field of as many values, none of which moves a price. */
const seeds = (nodeId: string, values: number) => ({ nodeId, field: "seed", allowedValues: count(values).map((i) => i + 1) })
const TWO_FIELDS: RandomApp["fields"] = [{ nodeId: "v0", field: "duration", allowedValues: [5, 10] }, { nodeId: "v0", field: "resolution", allowedValues: ["480p", "720p", "1080p"] }]

/** How many graphs a listing of one List reads at the most, "from" and "up to" together. */
const MOST_READ_FOR_A_LIST = 70

describe("the work one listing takes", () => {
  it.each([2, 12, 120])("%i videos with pictures of their own: the graph is priced once at each choice, whatever its size", async (n) => {
    const { floor, ceiling, priced, read, toldApart } = await listed(ownPictures(n, TWO_FIELDS))
    expect({ priced, read, toldApart }).toEqual({
      // The saved settings, then the most a run costs at them and at each of the eight choices: a length, and a size or none (the model's own).
      priced: 1 + 1 + 8,
      // For the runs each node makes and what each of them starts from, once at each pricing; and for the most a run
      // costs, three times to tell the runs apart and once more for the videos without their pictures. And for
      // the settings a run of the app is made at, once for what is sent of the first video: nothing, a length, a size.
      read: 3 + 1 + (1 + 3 + 1) * 9,
      toldApart: true,
    })
    // The first video at ten seconds and 1080p, every other as saved: each from text.
    expect([floor.preview, ceiling.preview]).toEqual([60 * n, 590 + 130 * (n - 1)])
  })

  it("prices a run that several videos share by itself, six in a graph of eighteen nodes at each of the choices it prices in full", async () => {
    const pairs = (n: number) => app({
      nodes: count(n).flatMap((i) => [video(`v${i}`), video(`w${i}`), upload(`pic${i}`)]),
      wires: count(n).flatMap((i) => [wire(`pic${i}`, `v${i}`), wire(`pic${i}`, `w${i}`)]),
      uploads: count(n).map((i) => `pic${i}`),
      fields: [seeds("v0", LISTING_RANGE_MAX_COMBINATIONS)],
    })
    const choices = 1 + LISTING_RANGE_MAX_COMBINATIONS
    expect([6 * 3 * 6, 7 * 3 * 7].map((nodes) => choices * nodes <= LEFT_OUT_NODES_PRICED_AT_MOST)).toEqual([true, false])
    // Each run is priced beside the one that has every picture, both on its two videos alone.
    const six = await listed(pairs(6))
    expect({ priced: six.priced, toldApart: six.toldApart }).toEqual({ priced: 1 + choices * (1 + 6 * 2), toldApart: true })
    const seven = await listed(pairs(7))
    expect({ priced: seven.priced, toldApart: seven.toldApart }).toEqual({ priced: 1 + choices, toldApart: false })
    // Without Lists, and on models dearer from text, both answers are the run that is given no picture.
    expect([six.ceiling.preview, seven.ceiling.preview]).toEqual([12 * 130, 14 * 130])
  })

  it("tells the runs apart up to the limit on pricings, and past it takes each video at its dearest in all of them", async () => {
    const listing = (values: number) => listed({ ...onLists(6), fields: [seeds("on0", values)] })
    const [below, above] = [await listing(227), await listing(228)]
    // One run of each of the six videos, on its own List, in a graph of twelve nodes.
    expect([1 + 227, 1 + 228].map((choices) => choices * 6 * 2 * 12 <= LEFT_OUT_NODES_PRICED_AT_MOST)).toEqual([true, false])
    expect([below.toldApart, above.toldApart]).toEqual([true, false])
    // Three runs from a picture are the dearest of each; past the limit, three runs at the price from text.
    expect([below.ceiling.preview, above.ceiling.preview]).toEqual([6 * 180, 6 * 3 * 130])
    expect(above.floor).toEqual(below.floor)
    // The graph is priced for its parts, then once at the items its Lists were saved with, whichever of them is asked about, and
    // with the next two of each; a run with those of its own List alone, beside the run that has every picture. No List hides a
    // longer one, so none is priced at one item.
    const items = (lists: number) => 1 + (1 + 2 * lists)
    const [whole, group] = [items(6), 1 + items(1)]
    expect([below.priced, above.priced]).toEqual([whole + (1 + 227) * (whole + 6 * group), whole + (1 + 228) * whole])
  }, SLOW)

  it("prices a field left as its creator saved it beside the choices its menu offers, not in every one of them", async () => {
    // Four videos, each with a menu of its own; saved at a value the menu offers, and at one that it does not.
    const listing = (saved: readonly unknown[]) => {
      const MENUS = [["seed", [1, 2]], ["resolution", ["480p", "720p", "1080p"]], ["seed", [1, 2]], ["resolution", ["480p", "720p"]]] as const
      const drawn = ownPictures(4, MENUS.map(([field, allowedValues], i) => ({ nodeId: `v${i}`, field, allowedValues })))
      const set = new Map<string, Record<string, unknown>>(MENUS.map(([field], i) => [`v${i}`, { [field]: saved[i] }] as const))
      return listed({ ...drawn, nodes: drawn.nodes.map((n) => ({ ...n, data: { ...n.data, ...set.get(n.id) } })) })
    }
    // The saved settings, "from" and "up to", and each of the twenty-four choices; then each field as saved, by itself, and all of them together.
    // A size that is not offered is moved to one that is, so no run is made at it as saved.
    const [offered, seedsAsSaved, asSaved] = [await listing([1, "480p", 1, "480p"]), await listing([7, "480p", 7, "480p"]), await listing([7, "2160p", 7, "2160p"])]
    expect([offered.priced, seedsAsSaved.priced, asSaved.priced]).toEqual([1 + 1 + 24, 1 + 1 + 24 + 2 + 1, 1 + 1 + 24 + 2 + 1])
  })

  it("tells the runs apart up to the limit on reading, and past it takes each video at its dearest", async () => {
    // One video on `n` references is read with all of them, without each, with each alone and without any.
    const references = (n: number) => app({
      nodes: [video("v0"), ...count(n).map((i) => upload(`pic${i}`))],
      wires: count(n).map((i) => wire(`pic${i}`, "v0", "imageReferences")),
      uploads: count(n).map((i) => `pic${i}`),
    })
    const [below, above] = [await listed(beside(references(111), onLists(1))), await listed(beside(references(112), onLists(1)))]
    expect([4 * 111 * 112, 4 * 112 * 113].map((read) => read <= LEFT_OUT_WIRES_READ_AT_MOST)).toEqual([true, false])
    expect([below.toldApart, above.toldApart]).toEqual([true, false])
    expect([below.ceiling.preview, above.ceiling.preview]).toEqual([130 + 180, 130 + 3 * 130])
  })

  // Lists of prompts its user fills in. A video on the first runs once per item of it; behind a Text Prompt the next one runs it only while the first has one item.
  const promptsOf = (id: string, items: number): SimpleNode => ({ id, type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }], rows: count(items).map((i) => [`a fox, take ${i + 1}`]) } })
  const hiding = (i: number, own: string, behindText: string) => ({
    nodes: [video(`v${i}`), { id: `text${i}`, type: "text-prompt", data: { text: "{Prompt} in the snow" } }] as SimpleNode[],
    wires: [wire(own, `v${i}`, "prompt", "p"), wire(behindText, `text${i}`, "in", "p"), wire(`text${i}`, `v${i}`, "prompt", "text")],
  })

  it("prices one run for all the Lists that hide others, however many there are", async () => {
    // Two items of its own run each video, else the five behind its Text Prompt.
    const pairs = (n: number): RandomApp => count(n).map((i) => app({
      ...hiding(i, `two${i}`, `five${i}`), lists: [`two${i}`, `five${i}`],
    })).reduce((all, one, i) => beside(all, { ...one, nodes: [...one.nodes, promptsOf(`two${i}`, 2), promptsOf(`five${i}`, 5)] }), app({}))
    for (const n of [3, 12]) {
      const { floor, ceiling, priced } = await listed(pairs(n))
      expect([floor.preview, ceiling.preview]).toEqual([n * 2 * 130, n * 5 * 130])
      // Each graph as it is, then at the items its Lists hold and with the next two of each: as saved, "from" and "up to"; with
      // one item in the shorter of each pair, as it is alone; and with one in every List, for the items that the others hide.
      const items = (lists: number) => 1 + (1 + 2 * lists)
      expect(priced).toBe(2 * items(2 * n) + 1 + items(n))
    }
  })

  it("prices as many of the runs whose Lists hide each other as it has room for, and past that takes each video as often as any runs it", async () => {
    // Each List runs one video itself and hides the next List from it: six runs, each with one List alone at its length.
    const chain = (values: number): RandomApp => app({
      nodes: [
        ...count(7).map((i) => promptsOf(`list${i}`, i + 2)), ...count(6).flatMap((i) => hiding(i, `list${i}`, `list${i + 1}`).nodes),
        ...count(60).map((i): SimpleNode => ({ id: `idle${i}`, type: "text-prompt", data: { text: "a note" } })),
      ],
      wires: count(6).flatMap((i) => hiding(i, `list${i}`, `list${i + 1}`).wires),
      lists: count(7).map((i) => `list${i}`),
      fields: values > 0 ? [seeds("v0", values)] : [],
    })
    const choices = LISTING_RANGE_MAX_COMBINATIONS
    expect([3 * 6 * 79, (1 + choices) * 2 * 79].map((nodes) => nodes <= LEFT_OUT_NODES_PRICED_AT_MOST)).toEqual([true, false])
    const [none, two, many] = [await listed(chain(0)), await listed(chain(2)), await listed(chain(choices))]
    // Two to seven items run them as saved; three to eight with one item in the List that hides the longer.
    for (const { floor, ceiling } of [none, two, many]) expect([floor.preview, ceiling.preview]).toEqual([27 * 130, 33 * 130])
    // What the "up to" of one graph takes, with five of the six runs left out where there is no room for two.
    const each = (two.priced - none.priced) / 2
    expect(many.priced).toBe(none.priced - each + (1 + choices) * (each - 5))
  }, SLOW)

  it("reads which Lists hide others once, where to read it at every choice would be too much", async () => {
    // How many layers a picture is split into sets how often a List of the creator's runs a video, at each choice anew.
    const layered: RandomApp = app({
      nodes: [
        ...count(5).flatMap((i) => [...hiding(i, `two${i}`, `five${i}`).nodes, promptsOf(`two${i}`, 2), promptsOf(`five${i}`, 5)]),
        upload("own"), { id: "split", type: "split-into-layers", data: { maxLayers: 3 } }, video("layers"),
      ],
      wires: [...count(5).flatMap((i) => hiding(i, `two${i}`, `five${i}`).wires), wire("own", "split", "image"), { ...wire("split", "layers", "imageReferences", "layers"), data: { outputMode: "each" } }, wire("two0", "layers", "prompt", "p")],
      lists: count(5).flatMap((i) => [`two${i}`, `five${i}`]),
      fields: [{ nodeId: "split", field: "maxLayers", allowedValues: count(12).map((i) => i + 1) }],
    })
    const [every, once] = [await listed(layered), await listed(layered, { past: "lists" })]
    expect(once.ceiling).toEqual(every.ceiling)
    // As saved, with one item in every List and in all but each of the ten, with one in the five shorter; and for each List
    // at the most it takes, beside the others as saved and at one.
    expect(every.read - once.read).toBeGreaterThanOrEqual(11 * (1 + 1 + 10 + 1 + 2 * 10))
  })

  it("looks once for the items from which a List runs what another hid from it, and not at the longest lists", async () => {
    // Beside a List of the creator's, each video takes the rows of one of its user's from a place of its own on.
    const ranged = (lists: number, videos: number): RandomApp => app({
      nodes: [promptsOf("own", 4), ...count(lists).flatMap((i) => [promptsOf(`list${i}`, 1), ...count(videos).map((j) => video(`v${i}-${j}`))])],
      wires: count(lists).flatMap((i) => count(videos).flatMap((j) => [
        { ...wire("own", `v${i}-${j}`, "prompt", "p"), data: { outputMode: "each" } },
        { ...wire(`list${i}`, `v${i}-${j}`, "in", "p"), data: { outputMode: "each", selectorMode: "range", rangeFrom: `${j + 1}`, rangeTo: "last" } },
      ])),
      lists: count(lists).map((i) => `list${i}`),
    })
    const [three, one, two] = [await listed(ranged(1, 3), { publishType: "component" }), await listed(ranged(1, 8), { publishType: "component" }), await listed(ranged(2, 8), { publishType: "component" })]
    // Eleven items run the last of eight a further time: five longer Lists are read to find that, however many videos there are.
    expect(one.read).toBeLessThanOrEqual(MOST_READ_FOR_A_LIST)
    // Five more videos are looked for in the same search: a doubling or two of it, never a search each.
    expect(one.read).toBeLessThanOrEqual(three.read + 16)
    expect(two.read).toBeLessThanOrEqual(2 * one.read)
    expect(one.ceiling.previewPerItem).toBe(8 * 130)
  })

  it("follows a wire into the one column of a List that reads it, not into every one", async () => {
    const columns = count(40).map((i) => ({ id: `c${i}`, handleId: `c${i}`, name: `Picture ${i}`, type: "image-url" }))
    const listing = (into: (i: number) => string) => listed(app({
      nodes: [...count(40).map((i) => upload(`pic${i}`)), { id: "all", type: "list", data: { columns, rows: [] } }, video("v0")],
      wires: [...count(40).map((i) => wire(`pic${i}`, "all", into(i))), wire("all", "v0", "startFrame", "c7")],
      uploads: count(40).map((i) => `pic${i}`),
      lists: ["all"],
    }))
    const [own, older, neither] = [await listing((i) => `c${i}_in`), await listing(() => "in"), await listing((i) => `c${i}`)]
    // One each; the first on the older handle, for every column; none on a handle that no column has. And the wire into the video.
    expect([own.wires, older.wires, neither.wires]).toEqual([40 + 1, 40 + 1, 1])
    expect([own, older, neither].map(({ floor, ceiling }) => [floor.preview, ceiling.preview])).toEqual([[60, 130], [60, 130], [60, 130]])
  })

  it("asks whose each picture is up to the same limit, and past it takes every one for the user's", async () => {
    // Videos on one Collect of 200 pictures the user gives, and one on its creator's own.
    const listing = (n: number) => listed(app({
      nodes: [{ id: "all", type: "collect", data: {} }, ...count(200).map((i) => upload(`pic${i}`)), ...count(n).map((i) => video(`v${i}`)), video("own"), upload("creators")],
      wires: [...count(200).map((i) => wire(`pic${i}`, "all", "in")), ...count(n).map((i) => wire("all", `v${i}`, "startFrame", "out-image")), wire("creators", "own")],
      uploads: count(200).map((i) => `pic${i}`),
    }))
    // For each video its wire, the Collect, and every picture in it with the wire that brings it; then the creator's wire and picture.
    const read = (n: number) => n * (1 + 1 + 2 * 200) + 2
    expect([read(124), read(125)].map((all) => all <= LEFT_OUT_WIRES_READ_AT_MOST)).toEqual([true, false])
    const [below, above] = [await listing(124), await listing(125)]
    expect([below.floor.preview, above.floor.preview]).toEqual([125 * 60, 126 * 60])
    expect([below.ceiling.preview, above.ceiling.preview]).toEqual([124 * 130 + 60, 125 * 130 + 130])
  })
})

describe("the server's other requests", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  it("get a turn once a listing has computed for a while, and then after each such while", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000)
    const turns = vi.spyOn(globalThis, "setImmediate")
    const takeTurn = listingTurns()
    const after = async (ms: number) => { now.mockReturnValue(ms); await takeTurn(); return turns.mock.calls.length }
    expect([await after(1_000), await after(1_024), await after(1_025), await after(1_049), await after(1_050)]).toEqual([0, 0, 1, 1, 2])
  })

  it("get one between the choices of a long listing, between the runs of one choice, and between the Lists of one run", async () => {
    let clock = 0
    vi.spyOn(Date, "now").mockImplementation(() => (clock += 100))
    const turns = vi.spyOn(globalThis, "setImmediate")
    await listed({ ...onLists(2), fields: [seeds("on0", 5)] })
    // Before the further items of each List a run is priced with, and before each count of them but the saved one.
    const items = (lists: number) => lists * (1 + 2)
    // At the saved settings and at each of the five choices: before the most a run costs, before each of two readings of
    // how often its Lists run the videos, with their pictures and without, before the run, and for each of its two videos
    // before the run that has every picture and the one that has none. The two Lists are then read once either way: one at
    // one item, and at the most it takes beside the other as saved and at one.
    expect(turns).toHaveBeenCalledTimes(items(2) + 6 * (1 + 2 * 2 + 1 + items(2) + 2 * (1 + 1 + items(1))) + 2 * (2 + 2 * 2))
  })

  it("are not waited for by a small listing: it ends with the clock standing still", async () => {
    vi.useFakeTimers()
    expect((await listed(ownPictures(3, TWO_FIELDS))).ceiling.preview).toBe(590 + 2 * 130)
  })
})

/** The models that charge a run from text another price than one from a picture, at a size where they do. */
const MODELS: ReadonlyArray<readonly [provider: string, settings: Record<string, unknown>]> = [
  ["bytedance-lite", {}], ["bytedance-pro", {}], ["hailuo-standard", { resolution: "512P" }], ["wan-turbo", {}], ["wan-i2v", {}], ["grok-i2v", {}],
]
const FIGURES = ["preview", "final", "previewPerMinute", "finalPerMinute"] as const
/**
 * Steps charged per started five seconds of the clips they join or cut. What one more clip adds to them is read at one
 * count of clips, and at another count it can be one unit more or less: a price per further item is held to within that.
 */
const JOINED = ["combine-videos", "trim-video"]

/** The app saved with `more` further items in one of its Lists, each a copy of the last. */
const withMoreItems = (drawn: RandomApp, listId: string, more: number): RandomApp => ({
  ...drawn,
  nodes: drawn.nodes.map((n) => {
    if (n.id !== listId) return n
    const { rows } = n.data as { rows: string[][] }
    return { ...n, data: { ...n.data, rows: [...rows, ...count(more).map(() => rows.at(-1))] } }
  }),
})
/** How many further items of a List its page takes: the first few, and as many as reach past any list beside it. */
const furtherCounts = (drawn: RandomApp, listId: string, publishType: "app" | "component") => {
  const { data } = drawn.nodes.find((n) => n.id === listId)!
  const room = publishType === "app" ? appListItemLimit(data) - (data as { rows: unknown[] }).rows.length : Infinity
  return [1, 2, 3, 4, 5, 7].filter((more) => more <= room)
}

/** A run as its user may fill it in: each picture given or not, each List with as many rows as its page takes, some of them without a picture. */
function filledIn({ nodes, uploads, lists }: RandomApp, next: () => number): { readonly nodes: SimpleNode[]; readonly further: number } {
  let further = 0
  const filled = nodes.map((node): SimpleNode => {
    if (uploads.includes(node.id)) return { ...node, data: next() < 0.5 ? { url: PICTURE } : {} }
    if (!lists.includes(node.id)) return node
    const [items, first, second] = [1 + Math.floor(next() * appListItemLimit(node.data)), next(), next()]
    further += Math.max(0, items - (node.data as { rows: unknown[] }).rows.length)
    return { ...node, data: { ...node.data, rows: count(items).map((i) => [`a fox, take ${i + 1}`, ...[first, second].map((given) => (next() < given ? PICTURE : ""))]) } }
  })
  return { nodes: filled, further }
}

/** The run its "from" stands for: every picture given, and every cell of its user's Lists. */
const filledInWhole = ({ nodes, uploads, lists }: RandomApp): SimpleNode[] => nodes.map((node) => {
  if (uploads.includes(node.id)) return { ...node, data: { url: PICTURE } }
  if (!lists.includes(node.id)) return node
  return { ...node, data: { ...node.data, rows: (node.data as { rows: string[][] }).rows.map(([prompt]) => [prompt!, PICTURE, PICTURE]) } }
})

describe.each([
  { prices: "the prices as they are", rows: {}, blankRows: 0.3 },
  // No model does so today. Every run of a video is listed at the dearest start of any, which text is then not, so the creator's rows hold every picture here.
  { prices: "prices that are lower from text", rows: { "wan-turbo:5s:720p": 10, "bytedance-lite:5s:720p": 5, "grok-i2v:6s:720p": 7 }, blankRows: 0 },
])("past the limits, at $prices", ({ rows, blankRows }) => {
  const saved = Object.fromEntries(Object.keys(rows).map((id) => [id, STATIC_CREDIT_COSTS[id]!]))
  beforeAll(() => {
    expect(Object.values(saved)).not.toContain(undefined)
    Object.assign(STATIC_CREDIT_COSTS, rows)
  })
  afterAll(() => { Object.assign(STATIC_CREDIT_COSTS, saved) })

  let pictures = 0
  it.each(count(80).map((i) => i + 1))("an app drawn from seed %i: no figure is below the one that tells the runs apart, nor below an app saved with more items, nor below what a run reserves", async (seed) => {
    const drawn = randomApp(seed, MODELS, blankRows)
    const publishType = seed % 4 === 0 ? "component" : "app"
    const apart = await listed(drawn, { publishType })
    if (apart.toldApart !== undefined) pictures++
    expect(apart.toldApart, `seed ${seed}`).not.toBe(false)
    const at = (estimate: AppListingEstimate, figure: keyof typeof estimate) => Number(estimate[figure] ?? 0)
    const rounding = JOINED.reduce((sum, type) => sum + (drawn.nodes.some((n) => n.type === type) ? STATIC_CREDIT_COSTS[type]! : 0), 0)
    const withMore = await Promise.all(drawn.lists.flatMap((listId) => furtherCounts(drawn, listId, publishType).map(async (more) => ({ listId, more, ...await listed(withMoreItems(drawn, listId, more), { publishType }) }))))
    // What the server holds for its runs. A component's user is the workflow around it, and a video behind a render starts from what the run renders.
    const reserved = (nodes: SimpleNode[]) => nodes.filter((n) => n.type === "generate-video").flatMap((n) => reservedForVideo(nodes, drawn.wires, n.id)).reduce((a, b) => a + b, 0)
    const runsAlone = apart.toldApart !== undefined && publishType === "app" && !drawn.nodes.some((n) => n.id === "render")
    const whole = runsAlone ? reserved(filledInWhole(drawn)) : 0
    const next = randomFrom(-seed)
    const runs = count(runsAlone ? 20 : 0).map(() => {
      const { nodes, further } = filledIn(drawn, next)
      return { held: reserved(nodes), further }
    })
    for (const past of [undefined, "pricing", "reading"] as const) {
      const most = past ? await listed(drawn, { publishType, past }) : apart
      expect(most.floor, `seed ${seed}, past ${past}`).toEqual(apart.floor)
      for (const figure of FIGURES) expect(at(most.ceiling, figure), `seed ${seed}, past ${past}: ${figure}`).toBeGreaterThanOrEqual(at(apart.ceiling, figure))
      for (const { listId, more, floor, ceiling } of withMore) {
        for (const [part, perItem] of [["preview", "previewPerItem"], ["final", "finalPerItem"]] as const) {
          const told = `seed ${seed}, past ${past}: ${part} with ${more} more in ${listId}`
          expect(at(most.floor, part) + more * (at(most.floor, perItem) + rounding), `${told}, from`).toBeGreaterThanOrEqual(at(floor, part))
          expect(at(most.ceiling, part) + more * (at(most.ceiling, perItem) + rounding), `${told}, up to`).toBeGreaterThanOrEqual(at(ceiling, part))
        }
      }
      expect(whole, `seed ${seed}, filled in whole`).toBeLessThanOrEqual(most.floor.preview)
      for (const [run, { held, further }] of runs.entries()) {
        expect(held, `seed ${seed}, past ${past}, run ${run}`).toBeLessThanOrEqual(most.ceiling.preview + further * at(most.ceiling, "previewPerItem"))
      }
    }
  }, SLOWEST)
  it("most of them have a picture that a user may leave out", () => expect(pictures).toBeGreaterThan(40))
})
