// @test-units-by-name lists a video, an image, a Combine Videos and a Tighten Episode node, run by the lines of a text
/**
 * The price of one more line of a text that an app's user types and that fills
 * a column of a List: the List makes a row of each line, and every row runs
 * what the List feeds once more. It is part of the listing's price per further
 * item ("+ n/item"), by the rule a List its user fills has, and is held here to
 * what the server engine reserves at every number of lines.
 */
import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { NO_SPLIT_DELIMITER } from "@nodaro/shared/workflow"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { componentListInputIds, componentTextInputIds } from "../../../lib/component-picture-inputs.js"
import { exposedListNodeIds, exposedMediaNodeIds, exposedTextCaps } from "../../../lib/exposed-text-caps.js"
import type { SimpleNode } from "../../../services/workflow-engine/types.js"
import { estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode, type ListingPublishType } from "../credits.js"
import { randomFrom } from "./helpers/random-picture-app.js"
import { reservedForVideo, type DrawnWire } from "./helpers/reserved-for-video.js"

const PICTURE = "https://cdn.example/picture.png"
/** What a clip of this model costs from a picture, and from text. */
const [FROM_PICTURE, FROM_TEXT] = [STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!, STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"]!]

const count = (n: number) => Array.from({ length: n }, (_, i) => i)
const takes = (n: number) => count(n).map((i) => `a fox, take ${i + 1}`)
const text = (value: string, id = "text"): SimpleNode => ({ id, type: "text-prompt", data: { text: value } })
type Column = { readonly id: string; readonly type?: string; readonly splitDelimiter?: string }
const PROMPT: Column = { id: "p" }
const PICTURES: Column = { id: "q", type: "image-url" }
const list = (id: string, rows: readonly (readonly string[])[] = [], columns: readonly Column[] = [PROMPT]): SimpleNode =>
  ({ id, type: "list", data: { columns: columns.map((column) => ({ ...column, handleId: column.id, name: column.id })), rows } })
const video = (id = "v", settings: Record<string, unknown> = {}): SimpleNode => ({ id, type: "generate-video", data: { provider: "bytedance-pro", ...settings } })
const image = (settings: Record<string, unknown> = {}): SimpleNode => ({ id: "i", type: "generate-image", data: { provider: "nano-banana", ...settings } })
const upload = (id: string): SimpleNode => ({ id, type: "upload-image", data: { url: PICTURE } })
/** "from.output>to.input", one per wire. */
const wired = (...wires: readonly string[]): DrawnWire[] => wires.map((wire) => {
  const [source, sourceHandle, target, targetHandle] = wire.split(/[.>]/)
  return { source: source!, sourceHandle: sourceHandle!, target: target!, targetHandle: targetHandle! }
})
/** The text fills the List's column, which holds the prompts of a video. */
const TO_VIDEO = wired("text.text>rows.p_in", "rows.p>v.prompt")

type Exposed = string | { readonly nodeId: string; readonly field: string; readonly allowedValues?: readonly unknown[] }
async function listed(nodes: readonly SimpleNode[], wires: readonly DrawnWire[], exposed: readonly Exposed[] = ["text"], publishType: ListingPublishType = "app") {
  const settings = { presentationSettings: { inputItems: exposed.map((one) => (typeof one === "string" ? { type: "node", nodeId: one } : { type: "field", id: `${one.nodeId}:${one.field}`, ...one })) } }
  const { floor, ceiling } = await estimateWorkflowListingRange(nodes as EstimateNode[], wires as EstimateEdge[], {
    publishType,
    speechTextCaps: exposedTextCaps(settings, nodes),
    replaceableMediaNodeIds: exposedMediaNodeIds(settings, nodes),
    exposedListNodeIds: exposedListNodeIds(settings, nodes),
    snapshotSettings: settings,
  })
  return { from: floor.preview, perLine: floor.previewPerItem ?? 0, upTo: ceiling.preview, mostPerLine: ceiling.previewPerItem ?? 0 }
}
const charged = (nodes: SimpleNode[], wires: readonly DrawnWire[]) =>
  nodes.filter((n) => n.type === "generate-video").flatMap((n) => reservedForVideo(nodes, wires, n.id)).reduce((a, b) => a + b, 0)
/** No number of lines from the saved one on is charged above the listing. */
function holdsAtEveryLength({ from, perLine, upTo, mostPerLine }: Awaited<ReturnType<typeof listed>>, saved: number, graph: (lines: number) => SimpleNode[], wires: readonly DrawnWire[], most = 9) {
  for (let lines = Math.max(1, saved); lines <= most; lines++) {
    const held = charged(graph(lines), wires)
    expect(from + (lines - Math.max(1, saved)) * perLine, `${lines} lines, from`).toBeGreaterThanOrEqual(held)
    expect(upTo + (lines - Math.max(1, saved)) * mostPerLine, `${lines} lines, up to`).toBeGreaterThanOrEqual(held)
  }
}

describe("a text of the user's that fills a List", () => {
  it.each([0, 1, 2, 4])("%i lines saved: one more runs the video once more", async (saved) => {
    for (const rows of [[], [[""]], [["a wolf"], ["a bear"], ["a hare"]]]) {
      const graph = (lines: number) => [text(takes(lines).join("\n")), list("rows", rows), video()]
      const listing = await listed(graph(saved), TO_VIDEO)
      expect(listing, `${rows.length} rows in the List`).toMatchObject({ perLine: FROM_TEXT, mostPerLine: FROM_TEXT })
      holdsAtEveryLength(listing, saved, graph, TO_VIDEO)
    }
  })

  it.each([0, 1, 2, 4])("%i lines saved: one more runs an image node of one model once more", async (saved) => {
    for (const rows of [[], [[""]], [["a wolf"], ["a bear"]]]) {
      const listing = await listed([text(takes(saved).join("\n")), list("rows", rows), image()], wired("text.text>rows.p_in", "rows.p>i.prompt"))
      expect(listing, `${rows.length} rows in the List`).toMatchObject({ perLine: STATIC_CREDIT_COSTS["nano-banana"], mostPerLine: STATIC_CREDIT_COSTS["nano-banana"] })
    }
  })

  it.each([
    ["on the older input of the List", wired("text.text>rows.in", "rows.p>v.prompt"), []],
    ["by way of another List", wired("text.text>first.p_in", "first.p>rows.p_in", "rows.p>v.prompt"), [list("first")]],
    ["through a Teleport pair", [...wired("text.text>send.in", "receive.out>rows.p_in", "rows.p>v.prompt"), { ...wired("send.out>receive.in")[0]!, data: { teleporter: true } }], [
      { id: "send", type: "teleport-send", data: {} }, { id: "receive", type: "teleport-receive", data: {} },
    ]],
  ] satisfies ReadonlyArray<readonly [string, DrawnWire[], SimpleNode[]]>)("%s", async (_name, wires, between) => {
    const graph = (lines: number) => [text(takes(lines).join("\n")), ...between, list("rows"), video()]
    for (const saved of [1, 3]) {
      const listing = await listed(graph(saved), wires)
      expect(listing, `${saved} saved`).toMatchObject({ perLine: FROM_TEXT, mostPerLine: FROM_TEXT })
      holdsAtEveryLength(listing, saved, graph, wires)
    }
  })

  it("the app may expose the field alone", async () => {
    expect(await listed([text("a fox"), list("rows"), video()], TO_VIDEO, [{ nodeId: "text", field: "text" }])).toMatchObject({ perLine: FROM_TEXT })
  })

  it.each([",", ";", "***", " ", "", "\n\n", "item"])("a List that splits the text by %j prices one part more", async (splitDelimiter) => {
    const graph = (parts: number) => [text(count(parts).map((i) => String(i + 1)).join(splitDelimiter)), list("rows", [], [{ ...PROMPT, splitDelimiter }]), video()]
    for (const saved of [0, 1, 3]) {
      const listing = await listed(graph(saved), TO_VIDEO)
      expect(listing, `${saved} saved`).toMatchObject({ perLine: FROM_TEXT, mostPerLine: FROM_TEXT })
      holdsAtEveryLength(listing, saved, graph, TO_VIDEO)
    }
  })

  it("two Lists that split it each its own way: a line that is one more in both", async () => {
    const nodes = [text("a fox"), list("rows"), list("words", [], [{ ...PROMPT, splitDelimiter: "," }]), video(), video("w")]
    expect(await listed(nodes, [...TO_VIDEO, ...wired("text.text>words.p_in", "words.p>w.prompt")])).toMatchObject({ perLine: 2 * FROM_TEXT })
  })

  it("links to pictures, a line each: one more starts one more video from its picture", async () => {
    const graph = (lines: number) => [text(count(lines).map(() => PICTURE).join("\n")), list("rows", [], [{ id: "p", type: "text" }]), video()]
    const wires = wired("text.text>rows.p_in", "rows.p>v.startFrame")
    const listing = await listed(graph(2), wires)
    expect(listing).toMatchObject({ from: 2 * FROM_PICTURE, perLine: FROM_PICTURE })
    holdsAtEveryLength(listing, 2, graph, wires)
  })
})

describe("beside other lists", () => {
  it.each([1, 2, 5])("the creator's three pictures in the same List, %i lines saved: a line past the third runs the video once more", async (saved) => {
    const rows = count(3).map(() => ["", PICTURE])
    const graph = (lines: number) => [text(takes(lines).join("\n")), list("rows", rows, [PROMPT, PICTURES]), video()]
    const wires = [...TO_VIDEO, ...wired("rows.q>v.startFrame")]
    const listing = await listed(graph(saved), wires)
    expect(listing).toEqual({ from: Math.max(saved, 3) * FROM_PICTURE, perLine: FROM_PICTURE, upTo: Math.max(saved, 3) * FROM_PICTURE, mostPerLine: FROM_PICTURE })
    holdsAtEveryLength(listing, saved, graph, wires)
  })

  it("a longer List of the creator's on the same image node: a line past it runs the node once more, whichever was wired first", async () => {
    const nodes = [text("a fox"), list("rows"), list("creators", takes(4).map((take) => [take])), image()]
    const wires = wired("text.text>rows.p_in", "rows.p>i.prompt", "creators.p>i.prompt")
    for (const drawn of [wires, [...wires].reverse()]) expect(await listed(nodes, drawn)).toMatchObject({ perLine: STATIC_CREDIT_COSTS["nano-banana"] })
  })

  it("a List of the user's too: the listing names the dearer of a line and an item", async () => {
    const nodes = [text("a fox"), list("rows"), video(), list("mine", [["a wolf"]]), image()]
    const wires = [...TO_VIDEO, ...wired("mine.p>i.prompt")]
    expect(await listed(nodes, wires, ["text", "mine"])).toMatchObject({ perLine: FROM_TEXT, mostPerLine: FROM_TEXT })
    expect(await listed(nodes, wires, ["mine"])).toMatchObject({ perLine: STATIC_CREDIT_COSTS["nano-banana"] })
  })

  it("a List of the user's that hides the lines while it holds several items: the most says what a line adds beside one", async () => {
    // The user's List runs the video itself; a list behind a Text Prompt runs it only while that one has one item.
    const nodes = [text("a fox"), list("rows"), text("{p} in the snow", "words"), list("mine", [["a wolf"], ["a bear"]]), video()]
    const wires = wired("mine.p>v.prompt", "text.text>rows.p_in", "rows.p>words.in", "words.text>v.prompt")
    const listing = await listed(nodes, wires, ["text", "mine"])
    expect(listing).toMatchObject({ from: 2 * FROM_TEXT, mostPerLine: FROM_TEXT })
    for (const lines of [1, 2, 5]) {
      const shorter = [text(takes(lines).join("\n")), ...nodes.slice(1, 3), list("mine", [["a wolf"]]), video()]
      expect(listing.upTo + (lines - 1) * listing.mostPerLine, `${lines} lines beside one item`).toBeGreaterThanOrEqual(charged(shorter, wires))
    }
  })
})

describe("what a line runs", () => {
  it("every node behind the List, at the dearest its user may choose in the up to", async () => {
    const nodes = [text("a fox"), list("rows"), video("v", { duration: 5 }), image()]
    const wires = [...TO_VIDEO, ...wired("rows.p>i.prompt")]
    const both = FROM_TEXT + STATIC_CREDIT_COSTS["nano-banana"]!
    const listing = await listed(nodes, wires, ["text", { nodeId: "v", field: "duration", allowedValues: [5, 10] }])
    expect(listing.perLine).toBe(both)
    const longer = await listed([nodes[0]!, nodes[1]!, video("v", { duration: 10 }), nodes[3]!], wires)
    expect(longer.perLine).toBeGreaterThan(both)
    expect(listing.mostPerLine).toBe(longer.perLine)
  })

  it("a use-case node's steps and its fee", async () => {
    const tighten: SimpleNode = { id: "t", type: "tighten-episode", data: { captions: false } }
    const wires = wired("text.text>rows.p_in", "rows.p>t.media")
    const links = [list("rows", [], [{ id: "p", type: "video-url" }]), tighten]
    const { perLine } = await listed([text("https://cdn.example/a.mp4"), ...links], wires)
    expect(perLine).toBeGreaterThan(STATIC_CREDIT_COSTS["use-case-fee:tighten-episode"]!)
    // As a List of the user's that holds the same link does.
    const mine = list("rows", [["https://cdn.example/a.mp4"]], [{ id: "p", type: "video-url" }])
    expect(perLine).toBe((await listed([mine, tighten], wires.slice(1), ["rows"])).perLine)
  })

  it("and one clip more in the step that joins them", async () => {
    const joined = (nodes: readonly SimpleNode[], wires: readonly DrawnWire[], exposed: string) =>
      listed([...nodes, video("v", { duration: 10 }), { id: "all", type: "combine-videos", data: {} }], [...wires, { ...wired("v.video>all.in")[0]!, data: { outputMode: "all" } }], [exposed])
    const { perLine } = await joined([text("a fox"), list("rows")], TO_VIDEO, "text")
    expect(perLine).toBe((await joined([list("rows", [["a fox"]])], TO_VIDEO.slice(1), "rows")).perLine)
  })
})

describe("no price for a line", () => {
  const nodes = [text("a fox"), list("rows"), video()]
  it.each<[name: string, nodes: SimpleNode[], wires: DrawnWire[], exposed?: readonly Exposed[]]>([
    ["of a text that fills no List", [text("a fox"), video()], wired("text.text>v.prompt")],
    ["of a List that keeps the text whole", [text("a fox"), list("rows", [], [{ ...PROMPT, splitDelimiter: NO_SPLIT_DELIMITER }]), video()], TO_VIDEO],
    ["of a List that hands its rows on together", nodes, [TO_VIDEO[0]!, { ...TO_VIDEO[1]!, data: { outputMode: "all" } }]],
    ["of a List that runs nothing", nodes, wired("text.text>rows.p_in", "text.text>v.prompt")],
    ["of a second text on the column: a run reads the first alone", [text("a wolf", "first"), ...nodes], [...wired("first.text>rows.p_in"), ...TO_VIDEO]],
    ["of a text the app does not ask for", nodes, TO_VIDEO, [{ nodeId: "v", field: "seed" }]],
    ["of a text with choices of its own", nodes, TO_VIDEO, [{ nodeId: "text", field: "text", allowedValues: ["a fox", "a wolf"] }]],
  ])("%s", async (_name, graph, wires, exposed) => {
    const listing = await listed(graph, wires, exposed)
    expect(listing).toMatchObject({ perLine: 0, mostPerLine: 0 })
    if (exposed) return
    const longer = graph.map((n) => (n.id === "text" ? text(takes(5).join("\n")) : n))
    expect(charged(longer, wires), "five lines").toBe(listing.from)
  })

  it("but there is one of a List whose rows fill in a Text Prompt: every row makes a run", async () => {
    const graph = [...nodes, text("{p} in the snow", "words")]
    const wires = wired("text.text>rows.p_in", "rows.p>words.in", "words.text>v.prompt")
    const { from, perLine } = await listed(graph, wires)
    expect(perLine).toBeGreaterThan(0)
    for (const lines of [2, 5]) {
      expect(charged(graph.map((n) => (n.id === "text" ? text(takes(lines).join("\n")) : n)), wires), `${lines} lines`).toBe(from + (lines - 1) * perLine)
    }
  })

  it("in a template or a component", async () => {
    expect(await listed(nodes, TO_VIDEO, ["text"], "template")).toMatchObject({ perLine: 0, mostPerLine: 0 })
    const metadata = { inputs: [{ id: "text", name: "Text", type: "text" as const, required: true, fieldKey: "text" }] }
    const { floor, ceiling } = await estimateWorkflowListingRange(nodes as EstimateNode[], TO_VIDEO as EstimateEdge[], {
      publishType: "component", replaceableMediaNodeIds: new Set(), exposedListNodeIds: componentListInputIds(metadata, nodes), textInputNodeIds: componentTextInputIds(metadata), snapshotSettings: null,
    })
    expect([floor.previewPerItem ?? 0, ceiling.previewPerItem ?? 0]).toEqual([0, 0])
  })
})

describe("graphs of any shape", () => {
  it("Lists that fill each other are read once", async () => {
    const wires = wired("text.text>rows.p_in", "rows.p>other.p_in", "other.p>rows.in", "other.p>v.prompt")
    expect(await listed([text("a fox"), list("rows"), list("other"), video()], wires)).toMatchObject({ perLine: FROM_TEXT })
  })

  it("a text of tens of thousands of lines, and one long line, are listed at once", async () => {
    const started = performance.now()
    const many = await listed([text(takes(40_000).join("\n")), list("rows"), video()], TO_VIDEO)
    expect(many).toMatchObject({ from: 40_000 * FROM_TEXT, perLine: FROM_TEXT })
    // Beside a list of five thousand it is written past that one: a copy of this line each time would be gigabytes.
    const long = await listed([text("a fox ".repeat(200_000)), list("rows", takes(5_000).map(() => ["", PICTURE]), [PROMPT, PICTURES]), video()], [...TO_VIDEO, ...wired("rows.q>v.startFrame")])
    expect(long).toMatchObject({ from: 5_000 * FROM_PICTURE, perLine: FROM_PICTURE })
    expect(performance.now() - started).toBeLessThan(20_000)
  })

  it("two hundred texts of which one is of two hundred thousand lines, each with a List and a video of its own", async () => {
    const started = performance.now()
    const long = takes(200_000).join("\n")
    const texts = count(200).map((i) => `text${i}`)
    const nodes = texts.flatMap((id, i) => [text(i === 0 ? long : "a fox", id), list(`rows${i}`), upload(`photo${i}`), video(`v${i}`)])
    const wires = texts.flatMap((id, i) => wired(`${id}.text>rows${i}.p_in`, `rows${i}.p>v${i}.prompt`, `photo${i}.image>v${i}.startFrame`))
    const { from, perLine, mostPerLine } = await listed(nodes, wires, [...texts, ...count(200).map((i) => `photo${i}`)])
    expect({ from, perLine, mostPerLine }).toEqual({ from: (200_000 + 199) * FROM_PICTURE, perLine: FROM_PICTURE, mostPerLine: FROM_TEXT })
    expect(performance.now() - started).toBeLessThan(scaledTimeout(60_000))
  }, scaledTimeout(90_000))

  it("one such text that fills twenty Lists of a video", async () => {
    const started = performance.now()
    const lists = count(20).map((i) => list(`rows${i}`, i % 2 ? [["", PICTURE]] : [], [PROMPT, PICTURES]))
    const wires = lists.flatMap(({ id }) => wired(`text.text>${id}.p_in`, `${id}.p>v.prompt`))
    expect(await listed([text(takes(200_000).join("\n")), ...lists, video()], wires)).toMatchObject({ from: 200_000 * FROM_TEXT, perLine: FROM_TEXT })
    expect(performance.now() - started).toBeLessThan(scaledTimeout(60_000))
  }, scaledTimeout(90_000))

  it("a line past the rows its List was saved with is one more, however many those are", async () => {
    const saved = takes(20_000)
    expect(await listed([text(saved.join("\n")), list("rows", saved.map((take) => [take])), image()], wired("text.text>rows.p_in", "rows.p>i.prompt"))).toMatchObject({ perLine: STATIC_CREDIT_COSTS["nano-banana"]! })
  })

  it("small apps drawn at random: no number of lines in any text is reserved above the listing", async () => {
    let priced = 0
    for (const seed of count(150)) {
      const next = randomFrom(seed + 1)
      const upTo = (n: number) => Math.floor(next() * n)
      const pick = <T,>(all: readonly T[]): T => all[upTo(all.length)]!
      const texts = count(1 + upTo(2)).map((i) => ({ id: `text${i}`, lines: upTo(4) }))
      // Rows as a List may hold them beside its wire: words in the filled column too, and pictures.
      const lists = count(1 + upTo(3)).map((i) => list(`rows${i}`, count(upTo(4)).map(() => [pick(["", "a hare"]), pick(["", PICTURE])]), [{ ...PROMPT, ...(next() < 0.2 && { splitDelimiter: "," }) }, PICTURES]))
      const wires: DrawnWire[] = lists.flatMap((rows, i) => {
        const from = i > 0 && next() < 0.3 ? `rows${upTo(i)}.p` : `${pick(texts).id}.text`
        return next() < 0.85 ? wired(`${from}>${rows.id}.p_in`) : []
      })
      const videos = count(1 + upTo(2)).map((i) => video(`v${i}`))
      for (const v of videos) {
        for (const rows of lists) if (next() < 0.7) wires.push(...wired(`${rows.id}.${pick(["p>v.prompt", "p>v.prompt", "q>v.startFrame", "q>v.imageReferences"]).replace(">v.", `>${v.id}.`)}`))
      }
      const drawn = [...texts.map(({ id, lines }) => text(takes(lines).join(pick(["\n", ","])), id)), ...lists, ...videos]
      const { from, perLine, upTo: most, mostPerLine } = await listed(drawn, wires, texts.map(({ id }) => id))
      if (perLine > 0) priced++
      const wordsOf = (n: SimpleNode) => (n.data as { text: string }).text
      const isText = (n: SimpleNode) => n.type === "text-prompt"
      // The "from" stands for a run whose user writes every text; the most for one that leaves some empty too.
      const written = drawn.map((n) => (isText(n) && !wordsOf(n) ? text("a wolf", n.id) : n))
      for (const { id } of texts) {
        const besideNone = written.map((n) => (isText(n) && n.id !== id ? text("", n.id) : n))
        for (const more of [1, 2, 3, 5, 8]) {
          // Each is one part more, by either way the Lists split it.
          const [reserved, alone] = [written, besideNone].map((graph) => charged(graph.map((n) => (n.id === id ? text(`${wordsOf(n)}${"\n,a wolf".repeat(more)}`, id) : n)), wires))
          expect(from + more * perLine, `seed ${seed}: ${more} more in ${id}, from`).toBeGreaterThanOrEqual(reserved!)
          expect(most + more * mostPerLine, `seed ${seed}: ${more} more in ${id}, up to`).toBeGreaterThanOrEqual(Math.max(reserved!, alone!))
        }
      }
    }
    expect(priced).toBeGreaterThan(75)
  }, scaledTimeout(10_000))
})
