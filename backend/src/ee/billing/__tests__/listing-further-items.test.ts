// @test-units-by-name lists a video, an image and a Tighten Episode node, each run by two lists
/**
 * The price per further item of a List its user fills ("+ n/item"), where a
 * second list runs the same node. The longer of the two sets how often the node
 * runs, so the user's first items may add nothing: the listing states what an
 * item adds once their List is the longer one, held here to what the server
 * engine reserves at every count of items its page takes.
 */
import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import type { SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"
import { reservedForVideo, type DrawnWire } from "./helpers/reserved-for-video.js"

const PIC = "https://cdn.example/picture.png"

/** The creator's own pictures, each with a name; the rows `blank` lists have a name alone. */
const pictures = (count: number, blank: readonly number[] = []): SimpleNode => ({
  id: "pictures", type: "list",
  data: {
    columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }, { id: "n", handleId: "n", name: "Name" }],
    rows: Array.from({ length: count }, (_, i) => [blank.includes(i) ? "" : PIC, `picture ${i + 1}`]),
  },
})
/** The user's prompts; `maxItems` is "Max items in app mode". */
const prompts = (count: number, maxItems?: number): SimpleNode =>
  ({ id: "prompts", type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }], rows: Array.from({ length: count }, (_, i) => [`a fox, take ${i + 1}`]), ...(maxItems !== undefined && { maxItems }) } })
const video = (provider: string): SimpleNode => ({ id: "v", type: "generate-video", data: { provider } })

const fromPrompts: DrawnWire = { source: "prompts", target: "v", sourceHandle: "p", targetHandle: "prompt" }
const fromPictures = (targetHandle: string): DrawnWire => ({ source: "pictures", target: "v", sourceHandle: "q", targetHandle })
const ORDERS = [
  ["the pictures wired first", (handle: string) => [fromPictures(handle), fromPrompts]],
  ["the prompts wired first", (handle: string) => [fromPrompts, fromPictures(handle)]],
] as const

async function listed(nodes: SimpleNode[], wires: readonly DrawnWire[], publishType: "app" | "component" | "template" = "app", exposed = ["prompts"], ports: readonly string[] = []) {
  const { floor, ceiling } = await estimateWorkflowListingRange(nodes as EstimateNode[], wires as EstimateEdge[], {
    publishType, replaceableMediaNodeIds: new Set(ports), exposedListNodeIds: new Set(exposed), pictureInputNodeIds: new Set(ports),
  })
  return { from: floor.preview, perItem: floor.previewPerItem ?? 0, upTo: ceiling.preview, mostPerItem: ceiling.previewPerItem ?? 0 }
}
const charged = (nodes: SimpleNode[], wires: readonly DrawnWire[]) => reservedForVideo(nodes, wires, "v").reduce((a, b) => a + b, 0)

describe.each([
  ["bytedance-pro", "startFrame", "bytedance-pro:5s:480p"],
  ["grok-i2v", "startFrame", "grok-i2v:6s:480p"],
  ["grok-i2v", "imageReferences", "grok-i2v:6s:480p"],
])("%s, two of the creator's pictures on %s beside the user's prompts", (provider, handle, creditId) => {
  it.each(ORDERS)("%s: a further prompt adds one more video, and no count of prompts is charged above the listing", async (_name, wiresOf) => {
    const wires = wiresOf(handle)
    const one = STATIC_CREDIT_COSTS[creditId]!
    for (const saved of [1, 2]) {
      const { from, perItem, upTo, mostPerItem } = await listed([pictures(2), prompts(saved), video(provider)], wires)
      expect({ from, perItem, upTo, mostPerItem }, `${saved} saved`).toEqual({ from: 2 * one, perItem: one, upTo: 2 * one, mostPerItem: one })
      for (let count = saved; count <= 10; count++) {
        expect(from + (count - saved) * perItem, `${saved} saved, ${count} entered`).toBeGreaterThanOrEqual(charged([pictures(2), prompts(count), video(provider)], wires))
      }
    }
  })
})

describe("the creator's pictures on imageReferences, of a model that starts from a picture for less than from text", () => {
  // A picture on Image References is one in every run, whichever list is the longer: the video renders from its words, which
  // this model charges as one from text. (They were once quoted, and run, as start frames while they were the longer list.)
  const [fromPicture, fromText] = [STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!, STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"]!]

  it.each<readonly [creators: number, saved: number, from: number, perItem: number, maxItems: number | undefined]>([
    [2, 1, 2 * fromText, fromText, undefined],
    [2, 2, 2 * fromText, fromText, undefined],
    [5, 1, 5 * fromText, fromText, undefined],
    [5, 3, 5 * fromText, fromText, undefined],
    [5, 5, 5 * fromText, fromText, undefined],
    // The page takes no more prompts than there are pictures: none of them runs the video again.
    [5, 2, 5 * fromText, 0, 5],
    [5, 2, 5 * fromText, 0, 4],
  ])("%i pictures and %i saved prompts", async (creators, saved, from, perItem, maxItems) => {
    for (const [, wiresOf] of ORDERS) {
      const wires = wiresOf("imageReferences")
      const graph = (count: number) => [pictures(creators), prompts(count, maxItems), video("bytedance-pro")]
      expect(await listed(graph(saved), wires)).toEqual({ from, perItem, upTo: from, mostPerItem: perItem })
      if (maxItems === undefined) expect((await listed(graph(saved), wires, "component")).perItem).toBe(perItem)
      expect(charged(graph(saved), wires)).toBe(from)
      for (let count = saved; count <= (maxItems ?? 10); count++) expect(from + (count - saved) * perItem, `${count} entered`).toBeGreaterThanOrEqual(charged(graph(count), wires))
    }
  })
})

describe("where a video's runs change before the user's prompts are the longest list", () => {
  const [fromPicture, fromText] = [STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!, STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"]!]

  it("a list with blank rows gives way to as many prompts as it has pictures and one more", async () => {
    // Three pictures in five rows, and two saved prompts: the fourth prompt runs beside a row with no picture in it.
    const graph = (count: number) => [pictures(5, [2, 4]), prompts(count), video("bytedance-pro")]
    // A blank row makes no run while the pictures run the video, so three pictures are three. A further prompt may be on
    // either kind of row, so it counts as one from text; only those that are pay for it, not every run of the node.
    for (const [, wiresOf] of ORDERS) {
      const wires = wiresOf("startFrame")
      const { from, perItem, upTo, mostPerItem } = await listed(graph(2), wires)
      expect({ from, perItem, upTo, mostPerItem }).toEqual({ from: 3 * fromPicture, perItem: fromText, upTo: from, mostPerItem: perItem })
      expect([charged(graph(2), wires), charged(graph(4), wires)]).toEqual([from, 3 * fromPicture + fromText])
      for (let count = 2; count <= 10; count++) expect(from + (count - 2) * perItem, `${count} entered`).toBeGreaterThanOrEqual(charged(graph(count), wires))
    }
  })

  it("a component's picture input is the start frame of every run, beside pictures that are references", async () => {
    // Without the input a run has references alone, which this model charges as one from text.
    const graph = (count: number, given = true) => [pictures(2), prompts(count), { id: "port", type: "upload-image", data: given ? { url: PIC } : {} }, video("bytedance-pro")]
    for (const [, wiresOf] of ORDERS) {
      const wires = [...wiresOf("imageReferences"), { source: "port", target: "v", sourceHandle: "image", targetHandle: "startFrame" }]
      const { from, perItem, upTo, mostPerItem } = await listed(graph(1, false), wires, "component", ["prompts"], ["port"])
      expect({ from, perItem, upTo, mostPerItem }).toEqual({ from: 2 * fromPicture, perItem: fromPicture, upTo: 2 * fromText, mostPerItem: fromText })
      for (let count = 1; count <= 10; count++) {
        expect(from + (count - 1) * perItem, `${count} wired in, with the picture`).toBeGreaterThanOrEqual(charged(graph(count), wires))
        expect(upTo + (count - 1) * mostPerItem, `${count} wired in, without it`).toBeGreaterThanOrEqual(charged(graph(count, false), wires))
      }
    }
  })
})

describe("a further item counts as the dearest run it may add, whichever row of the lists beside it is next", () => {
  const [fromPicture, fromText] = [STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!, STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"]!]

  it("four prompts beside three pictures and a blank row", async () => {
    const graph = (count: number) => [pictures(4, [3]), prompts(count), video("bytedance-pro")]
    for (const [, wiresOf] of ORDERS) {
      const wires = wiresOf("startFrame")
      const { from, perItem, upTo, mostPerItem } = await listed(graph(4), wires)
      expect({ from, perItem, upTo, mostPerItem }).toEqual({ from: 3 * fromPicture + fromText, perItem: fromText, upTo: from, mostPerItem: perItem })
      expect(charged(graph(4), wires)).toBe(from)
      for (let count = 5; count <= 9; count++) expect(from + (count - 4) * perItem, `${count} entered`).toBeGreaterThanOrEqual(charged(graph(count), wires))
    }
  })

  it("two lists of the creator's, whose blank rows only meet far down", async () => {
    // A video from text and at its longest: the third row of one list beside the fourth of the other.
    const lengths: SimpleNode = { id: "lengths", type: "list", data: { columns: [{ id: "d", handleId: "d", name: "Seconds" }], rows: [["5"], ["5"], ["5"], ["10"]] } }
    const graph = (count: number) => [pictures(3, [2]), lengths, prompts(count), video("bytedance-pro")]
    const wires: DrawnWire[] = [...ORDERS[0][1]("startFrame"), { source: "lengths", target: "v", sourceHandle: "d", targetHandle: "field-duration" }]
    const { from, perItem } = await listed(graph(5), wires)
    for (let count = 5; count <= 20; count++) expect(from + (count - 5) * perItem, `${count} entered`).toBeGreaterThanOrEqual(charged(graph(count), wires))
  })

  it("a cell that the creator left blank in a List their user fills is a picture in the listing's from", async () => {
    // The user fills both columns; a listing from the creator's blank would name a price no filled List costs.
    const theirs: SimpleNode = { id: "theirs", type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }, { id: "p", handleId: "p", name: "Prompt" }], rows: [[PIC, "one"], ["", "two"], [PIC, "three"]] } }
    const wires: DrawnWire[] = [{ source: "theirs", target: "v", sourceHandle: "q", targetHandle: "startFrame" }, { source: "theirs", target: "v", sourceHandle: "p", targetHandle: "prompt" }]
    const { from, upTo } = await listed([theirs, video("bytedance-pro")], wires, "app", ["theirs"])
    expect(from).toBe(3 * fromPicture)
    expect(upTo).toBeGreaterThanOrEqual(charged([theirs, video("bytedance-pro")], wires))
  })
})

describe("where a further item adds nothing, or always did", () => {
  const one = STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!
  const [, picturesFirst] = ORDERS[0]
  const perItem = async (creators: number, users: SimpleNode, publishType?: "app" | "component" | "template") =>
    (await listed([pictures(creators), users, video("bytedance-pro")], picturesFirst("startFrame"), publishType)).perItem

  it("a List whose page stops at the other's length never runs the video more often: + 0", async () => {
    // Ten items unless its creator says otherwise, and never more than 20.
    expect(await perItem(10, prompts(2))).toBe(0)
    expect(await perItem(9, prompts(2))).toBe(one)
    expect(await perItem(5, prompts(2, 5))).toBe(0)
    expect(await perItem(5, prompts(2, 6))).toBe(one)
    expect(await perItem(20, prompts(2, 50))).toBe(0)
    for (const count of [2, 5]) {
      const nodes = [pictures(5), prompts(count, 5), video("bytedance-pro")]
      expect(charged(nodes, picturesFirst("startFrame"))).toBe((await listed([pictures(5), prompts(2, 5), video("bytedance-pro")], picturesFirst("startFrame"))).from)
    }
  })

  it("a component's List has no page to stop it: the workflow around it wires in a list of any length", async () => {
    expect(await perItem(10, prompts(2), "component")).toBe(one)
    expect(await perItem(5, prompts(2, 5), "component")).toBe(one)
  })

  it("a List with no other beside it is listed as before", async () => {
    const wires = [fromPrompts]
    const text = STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"]!
    for (const saved of [1, 2, 5]) {
      expect(await listed([prompts(saved), video("bytedance-pro")], wires)).toEqual({ from: saved * text, perItem: text, upTo: saved * text, mostPerItem: text })
    }
  })

  it("a List whose own wire passes one item on adds none", async () => {
    const wires: DrawnWire[] = [fromPictures("startFrame"), { ...fromPrompts, data: { outputMode: "last" } }]
    expect(await listed([pictures(2), prompts(2), video("bytedance-pro")], wires)).toMatchObject({ from: 2 * one, perItem: 0 })
  })

  it("a List its user does not fill, and a template's, state no price per item", async () => {
    const nodes = [pictures(2), prompts(1), video("bytedance-pro")]
    expect(await listed(nodes, picturesFirst("startFrame"), "app", [])).toMatchObject({ perItem: 0 })
    expect(await listed(nodes, picturesFirst("startFrame"), "template")).toMatchObject({ perItem: 0 })
  })
})

describe("the user's prompts run two videos, each beside pictures of the creator's own", () => {
  const one = STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!
  const graph = (creators: readonly [number, number], users: SimpleNode): SimpleNode[] =>
    [users, ...creators.map((count, i) => ({ ...pictures(count), id: `pictures-${i}` })), ...creators.map((_, i) => ({ ...video("bytedance-pro"), id: `v-${i}` }))]
  const wires = [0, 1].flatMap((i): DrawnWire[] => [
    { source: `pictures-${i}`, target: `v-${i}`, sourceHandle: "q", targetHandle: "startFrame" },
    { source: "prompts", target: `v-${i}`, sourceHandle: "p", targetHandle: "prompt" },
  ])
  const charged = (creators: readonly [number, number], count: number) =>
    [0, 1].flatMap((i) => reservedForVideo(graph(creators, prompts(count)), wires, `v-${i}`)).reduce((a, b) => a + b, 0)

  it.each<readonly [name: string, creators: readonly [number, number], users: SimpleNode, page: number, adds: number]>([
    ["the page stops at ten: only the video beside three ever runs more often", [3, 10], prompts(2), 10, 1],
    ["so it is with a page that stops at five", [3, 10], prompts(2, 5), 5, 1],
    ["and beside a list no page reaches", [2, 20], prompts(1), 10, 1],
    ["the page takes more than both lists hold: each adds a video", [3, 5], prompts(2), 10, 2],
    ["the page never takes more than either holds", [10, 12], prompts(2), 10, 0],
  ])("%s", async (_name, creators, users, page, adds) => {
    const saved = (users.data as { rows: unknown[] }).rows.length
    const { from, perItem, upTo, mostPerItem } = await listed(graph(creators, users), wires)
    expect({ from, perItem, upTo, mostPerItem }).toEqual({ from: charged(creators, saved), perItem: adds * one, upTo: from, mostPerItem: adds * one })
    for (let count = saved; count <= page; count++) expect(from + (count - saved) * perItem, `${count} entered`).toBeGreaterThanOrEqual(charged(creators, count))
    // The last item the page takes adds what the listing says an item adds.
    expect(charged(creators, page) - charged(creators, page - 1)).toBe(perItem)
  })

  it("one prompt saved, whichever wire was drawn first", async () => {
    const nodes = graph([2, 20], prompts(1))
    expect(await listed(nodes, [...wires].reverse())).toEqual(await listed(nodes, wires))
    expect((await listed(nodes, wires)).perItem).toBe(one)
  })

  it("in a component both videos count: the list wired in may be longer than either", async () => {
    expect((await listed(graph([3, 10], prompts(2)), wires, "component")).perItem).toBe(2 * one)
  })
})

describe("an image node of several models, which runs on its own model from the second item on", () => {
  const image = (own: string, other: string): SimpleNode => ({ id: "i", type: "generate-image", data: { prompt: "a fox", provider: own, providers: [own, other] } })
  const onPrompt = (source: string): DrawnWire => ({ source, target: "i", sourceHandle: "p", targetHandle: "prompt" })
  const CASES: ReadonlyArray<readonly [name: string, own: string, other: string, creators: SimpleNode, wire: DrawnWire, users: number, items: number]> = [
    ["the creator's five pictures on References, two prompts of the user's", "nano-banana", "nano-banana-pro", pictures(5), { source: "pictures", target: "i", sourceHandle: "q", targetHandle: "references", data: { outputMode: "each" } }, 2, 5],
    ["the creator's three prompts, one of the user's", "nano-banana-pro", "nano-banana", { ...prompts(3), id: "creators" }, onPrompt("creators"), 1, 3],
  ]
  it.each(CASES)("%s: a further prompt adds one more image of its own model", async (_name, own, other, creators, wire, users, items) => {
    const graph = (count: number) => [creators, prompts(count), image(own, other)]
    const one = STATIC_CREDIT_COSTS[own]!
    for (const wires of [[wire, onPrompt("prompts")], [onPrompt("prompts"), wire]]) {
      const { from, perItem, upTo, mostPerItem } = await listed(graph(users), wires)
      expect([from, perItem, mostPerItem]).toEqual([items * one, one, one])
      for (let count = 1; count <= 10; count++) {
        const held = CreditsService.estimateWorkflowBaseCredits(graph(count) as EstimateNode[], wires as EstimateEdge[])
        expect(held, `${count} entered`).toBe(Math.max(count, items) * one)
        expect(upTo + Math.max(0, count - users) * mostPerItem, `${count} entered`).toBeGreaterThanOrEqual(held)
      }
    }
  })
})

describe("other nodes two lists run", () => {
  it("a render per clip of an Edit Plan, beside the user's List of recordings: a recording past the plan's clips is one more render", async () => {
    const clips: DrawnWire = { source: "plan", target: "render", sourceHandle: "edl", targetHandle: "edl" }
    const sources: DrawnWire = { source: "recordings", target: "render", sourceHandle: "a", targetHandle: "sources" }
    const graph = (recordings: number): SimpleNode[] => [
      { id: "plan", type: "edit-plan", data: { mode: "clips", count: 5 } },
      { id: "recordings", type: "list", data: { columns: [{ id: "a", handleId: "a", name: "Recording" }], rows: Array.from({ length: recordings }, (_, i) => [`https://cdn.example/${i}.mp4`]) } },
      { id: "render", type: "apply-edl", data: {} },
    ]
    // The same app saved with more recordings than the plan has clips: the recordings run the render.
    const saved = async (recordings: number) => (await listed(graph(recordings), [sources, clips], "app", [])).from
    const oneRender = (await saved(7)) - (await saved(6))
    expect(oneRender).toBeGreaterThan(0)
    expect((await listed(graph(2), [clips, sources], "app", ["recordings"])).perItem).toBe(oneRender)
  })

  it("a use-case node: its steps and its fee per item, whichever list is wired first", async () => {
    const items = (id: string, urls: string[]): SimpleNode => ({ id, type: "list", data: { items: urls.join("\n") } })
    const tighten: SimpleNode = { id: "t", type: "tighten-episode", data: { captions: false } }
    const media: DrawnWire = { source: "episodes", target: "t", sourceHandle: "text", targetHandle: "media" }
    const music: DrawnWire = { source: "songs", target: "t", sourceHandle: "text", targetHandle: "music" }
    const beside = (songs: string[], wires: DrawnWire[]) =>
      listed([items("songs", songs), items("episodes", ["https://cdn.example/a.mp4"]), tighten], wires, "app", ["episodes"])
    // Every run of the node mixes a song in, so an episode past the songs adds that step too.
    const alone = await beside(["one"], [media, music])
    const noSong = await listed([items("episodes", ["https://cdn.example/a.mp4"]), tighten], [media], "app", ["episodes"])
    expect(noSong.perItem).toBeGreaterThan(STATIC_CREDIT_COSTS["use-case-fee:tighten-episode"]!)
    expect(alone.perItem).toBeGreaterThan(noSong.perItem)
    for (const wires of [[music, media], [media, music]]) {
      expect((await beside(["one", "two", "three"], wires)).perItem).toBe(alone.perItem)
    }
  })
})

describe("wires that each take only some of the user's prompts, beside a list of the creator's", () => {
  const EACH = { outputMode: "each" } as const
  /** One image node per range of rows, each beside `names` names of the creator's; they run `ran` times with so many prompts. */
  const drawn = (ranges: ReadonlyArray<{ readonly from: number; readonly to: number | "last"; readonly step?: number }>, names: number) => ({
    nodes: [pictures(names), prompts(1, 40), ...ranges.map((_, i): SimpleNode => ({ id: `i${i}`, type: "generate-image", data: { provider: "nano-banana" } }))],
    wires: ranges.flatMap(({ from, to, step = 1 }, i): DrawnWire[] => [
      { source: "pictures", target: `i${i}`, sourceHandle: "n", targetHandle: "prompt", data: EACH },
      { source: "prompts", target: `i${i}`, sourceHandle: "p", targetHandle: "in", data: { ...EACH, selectorMode: "range", rangeFrom: `${from}`, rangeTo: `${to}`, rangeStep: step } },
    ]),
    ran: (count: number) => ranges.reduce((sum, { from, to, step = 1 }) => sum + Math.max(names, Math.floor((Math.min(count, to === "last" ? count : to) - from) / step) + 1), 0),
  })
  const image = STATIC_CREDIT_COSTS["nano-banana"]!

  it.each<readonly [string, Parameters<typeof drawn>, number]>([
    ["eight that start one row after another run again together once the last of them does", [Array.from({ length: 8 }, (_, i) => ({ from: i + 1, to: "last" })), 4], 8],
    ["one that stops at the fifth row before another starts", [[{ from: 1, to: 5 }, { from: 6, to: "last" }], 3], 1],
    ["every second row", [[{ from: 1, to: "last", step: 2 }], 3], 1],
    ["all the prompts beside those from the third row on", [[{ from: 1, to: "last" }, { from: 3, to: "last" }], 3], 2],
  ])("%s", async (_, shape, runs) => {
    const { nodes, wires, ran } = drawn(...shape)
    const { from, perItem } = await listed(nodes, wires)
    expect({ from, perItem }).toEqual({ from: ran(1) * image, perItem: runs * image })
    for (let count = 2; count <= 40; count++) expect(from + (count - 1) * perItem, `${count} entered`).toBeGreaterThanOrEqual(ran(count) * image)
  })
})
