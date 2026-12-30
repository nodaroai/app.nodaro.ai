// @test-units-by-name prices one video node (generate-video) by the node types it names as its picture
/**
 * A Generate Video node on Grok Imagine that names no size renders 720p from
 * text and 480p from an image, and the two are priced apart. The run takes its
 * mode from the pictures that ARRIVE; an estimate has only the graph. So each
 * case here builds the run with the run's own input resolver and payload
 * builder, and holds the estimate to what that run is charged. The other
 * models, inputs and node types: generate-video-quote-lane.test.ts.
 */
import { describe, it, expect, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import { bypassTeleports } from "@nodaro/render-rules"
import { computeGatedIds, isSkipNode, isSourceNode } from "../../../services/workflow-engine/execution-graph.js"
import { resolveNodeInputs } from "../../../services/workflow-engine/input-resolver.js"
import { extractSavedNodeOutput, extractSourceNodeOutput } from "../../../services/workflow-engine/output-extractor.js"
import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import { seededFromSavedData } from "../../../services/workflow-engine/saved-data.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, STATIC_CREDIT_COSTS, estimateWorkflowListingRange } from "../credits.js"

type Node = { id: string; type: string; data: Record<string, unknown>; parentId?: string }
type Edge = { source: string; target: string; sourceHandle?: string; targetHandle: string; data?: Record<string, unknown> }

const PIC = "https://cdn.example/picture.png"
/** Base credits of the 6 s clip each mode renders when no size is named. */
const FROM_TEXT = 70
const FROM_IMAGE = 40
/** Every input a picture lands on; the last two are the older names a saved graph may hold. */
const HANDLES = ["startFrame", "endFrame", "imageReferences", "assets", "image", "references"] as const

const video = (data: Record<string, unknown> = {}): Node => ({ id: "gv", type: "generate-video", data: { provider: "grok-i2v", prompt: "A dog runs", ...data } })
const upload = (data: Record<string, unknown>, id = "pic"): Node => ({ id, type: "upload-image", data })
const wire = (source: string, targetHandle: string, more: Partial<Edge> = {}): Edge => ({ source, target: "gv", sourceHandle: "image", targetHandle, ...more })
const asRun = (nodes: Node[], edges: Edge[]): { all: SimpleNode[]; wires: SimpleEdge[] } => {
  const all = [...nodes, video()] as SimpleNode[]
  return { all, wires: bypassTeleports(all, edges.map((e, i): SimpleEdge => ({ id: `e${i}`, ...e }))) }
}

/** What an estimate asks for the video: the graph's estimate, less the same graph's without it. */
function quoted(nodes: Node[], edges: Edge[], runNodeIds?: ReadonlySet<string>): number {
  const options = runNodeIds ? { runNodeIds } : undefined
  return CreditsService.estimateWorkflowBaseCredits([...nodes, video()], edges, options)
    - CreditsService.estimateWorkflowBaseCredits(nodes, edges.filter((e) => e.target !== "gv"), options)
}

/** What each step that ran in the run handed on, `null` for one the run left out; every other node is seeded from its saved data. */
function statesOf(nodes: Node[], made: Record<string, string | null>): Record<string, NodeExecutionState> {
  const states: Record<string, NodeExecutionState> = {}
  for (const n of nodes) {
    const ran = made[n.id]
    if (ran !== undefined) states[n.id] = ran === null ? { status: "skipped", skipReason: "empty_input" } : { status: "completed", output: { imageUrl: ran } }
    else if (isSourceNode(n.type)) {
      const output = extractSourceNodeOutput(n as SimpleNode)
      if (output) states[n.id] = seededFromSavedData(output)
    } else if (!isSkipNode(n.type)) states[n.id] = seededFromSavedData(extractSavedNodeOutput(n as SimpleNode))
  }
  return states
}

/** What the run is charged for the video, built as the run builds it. */
function charged(nodes: Node[], edges: Edge[], made: Record<string, string | null> = {}, row?: number): number {
  const { all, wires } = asRun(nodes, edges)
  const states = statesOf(nodes, made)
  const node = all.at(-1)!
  const inputs = resolveNodeInputs(node, wires, states, all, undefined, row)
  return STATIC_CREDIT_COSTS[buildPayload(node, "job-1", inputs, undefined, { nodes: all, edges: wires, nodeStates: states }).modelIdentifier!]!
}

describe("a picture that is there is quoted as an image run, one that is not as a text run", () => {
  it("nothing wired", () => {
    expect(quoted([], [])).toBe(FROM_TEXT)
    expect(charged([], [])).toBe(FROM_TEXT)
  })

  it.each(HANDLES)("an Upload Image on %s: with its file, and empty", (handle) => {
    const saved: Array<[Record<string, unknown>, number]> = [
      [{ url: PIC }, FROM_IMAGE],
      [{ generatedResults: [{ url: PIC }], activeResultIndex: 0 }, FROM_IMAGE],
      [{}, FROM_TEXT],
      [{ url: "" }, FROM_TEXT],
      [{ url: "  ", generatedResults: [] }, FROM_TEXT],
    ]
    for (const [data, price] of saved) {
      expect(quoted([upload(data)], [wire("pic", handle)]), JSON.stringify(data)).toBe(price)
      expect(charged([upload(data)], [wire("pic", handle)]), JSON.stringify(data)).toBe(price)
    }
  })

  it("one picture is enough: an empty Start Frame beside a reference image that is there", () => {
    const nodes = [upload({}), upload({ url: PIC }, "ref")]
    const edges = [wire("pic", "startFrame"), wire("ref", "imageReferences")]
    expect(quoted(nodes, edges)).toBe(FROM_IMAGE)
    expect(charged(nodes, edges)).toBe(FROM_IMAGE)
  })

  it.each(["character", "face", "object", "creature", "location"])("a %s: with a portrait, with none, and with one its run makes", (type) => {
    const only = new Set(["gv"])
    for (const handle of HANDLES) {
      const edges = [wire("who", handle)]
      const held: Node[] = [{ id: "who", type, data: { label: "Maya", sourceImageUrl: PIC } }]
      expect(quoted(held, edges, only), handle).toBe(FROM_IMAGE)
      expect(charged(held, edges), handle).toBe(FROM_IMAGE)
      const bare: Node[] = [{ id: "who", type, data: { label: "Maya", characterName: "Maya" } }]
      expect(quoted(bare, edges, only), handle).toBe(FROM_TEXT)
      expect(charged(bare, edges), handle).toBe(FROM_TEXT)
      // A whole run makes the portrait first.
      expect(quoted(bare, edges), handle).toBe(FROM_IMAGE)
      expect(charged(bare, edges, { who: PIC }), handle).toBe(FROM_IMAGE)
    }
  })

  it("a picture reached through a Teleport pair, and a pair with nothing behind it", () => {
    const pair: Node[] = [{ id: "send", type: "teleport-send", data: {} }, { id: "receive", type: "teleport-receive", data: {} }]
    const jump: Edge = { source: "send", target: "receive", targetHandle: "in", data: { teleporter: true } }
    const out = wire("receive", "startFrame", { sourceHandle: "out" })
    const joined = [{ source: "pic", target: "send", sourceHandle: "image", targetHandle: "in" }, jump, out]
    expect(quoted([upload({ url: PIC }), ...pair], joined)).toBe(FROM_IMAGE)
    expect(charged([upload({ url: PIC }), ...pair], joined)).toBe(FROM_IMAGE)
    expect(quoted(pair, [jump, out])).toBe(FROM_TEXT)
    expect(charged(pair, [jump, out])).toBe(FROM_TEXT)
  })
})

describe("a picture a step makes", () => {
  const image = (data: Record<string, unknown> = {}): Node => ({ id: "img", type: "generate-image", data: { prompt: "A dog", ...data } })
  const frame = [wire("img", "startFrame")]

  it("made in the same run", () => {
    expect(quoted([image()], frame)).toBe(FROM_IMAGE)
    expect(charged([image()], frame, { img: PIC })).toBe(FROM_IMAGE)
  })

  it("the step is frozen: it hands on the picture it holds, or none", () => {
    const held = image({ skipped: true, generatedResults: [{ url: PIC }], activeResultIndex: 0 })
    expect(quoted([held], frame)).toBe(FROM_IMAGE)
    expect(charged([held], frame)).toBe(FROM_IMAGE)
    expect(quoted([image({ skipped: true })], frame)).toBe(FROM_TEXT)
    expect(charged([image({ skipped: true })], frame)).toBe(FROM_TEXT)
  })

  it("only the video runs: the step before it is not made again", () => {
    const held = image({ generatedImageUrl: PIC })
    const only = new Set(["gv"])
    expect(quoted([held], frame, only)).toBe(FROM_IMAGE)
    expect(charged([held], frame)).toBe(FROM_IMAGE)
    expect(quoted([image()], frame, only)).toBe(FROM_TEXT)
    expect(charged([image()], frame)).toBe(FROM_TEXT)
  })

  it("a step after a feed is counted as made; when the feed brings nothing the run leaves out the step, and the video with it", () => {
    const nodes: Node[] = [{ id: "feed", type: "rss-feed", data: {} }, image({ prompt: "" })]
    const edges = [{ source: "feed", target: "img", targetHandle: "prompt" }, ...frame]
    expect(quoted(nodes, edges)).toBe(FROM_IMAGE)
    expect(charged(nodes, edges, { img: PIC })).toBe(FROM_IMAGE)
    const { all, wires } = asRun(nodes, edges)
    expect([...computeGatedIds(all, wires, statesOf(nodes, { img: null })).keys()]).toEqual(["gv"])
  })

  it("Image Overlay's mask is a picture until its node turns the mask off", () => {
    const mask = [wire("img", "startFrame", { sourceHandle: "mask" })]
    const overlay = (data: Record<string, unknown>): Node[] => [{ id: "img", type: "image-overlay", data }]
    expect(quoted(overlay({}), mask)).toBe(FROM_IMAGE)
    expect(quoted(overlay({ maskMode: "none" }), mask)).toBe(FROM_TEXT)
    // The run's result then holds the composite alone.
    expect(charged(overlay({ maskMode: "none" }), mask, { img: PIC })).toBe(FROM_TEXT)
    expect(quoted(overlay({ maskMode: "none" }), [wire("img", "startFrame")])).toBe(FROM_IMAGE)
  })
})

describe("a List of pictures", () => {
  const list = (rows: string[][], pictures?: string): Node => ({
    id: "list", type: "list", data: { columns: [{ id: "a", name: "Prompt", handleId: "a" }, { id: "b", name: "Picture", handleId: "b", ...(pictures && { type: pictures }) }], rows },
  })
  const edges = (picture: Partial<Edge> = {}) => [
    wire("list", "prompt", { sourceHandle: "a" }),
    wire("list", "startFrame", { sourceHandle: "b", ...picture }),
  ]
  const chargedRows = (node: Node, wires: Edge[], count: number) =>
    Array.from({ length: count }, (_, row) => charged([node], wires, {}, row)).reduce((a, b) => a + b, 0)
  const full = list([["run", PIC], ["jump", PIC]])

  it("every row has one: each video is quoted from an image", () => {
    expect(quoted([full], edges())).toBe(2 * FROM_IMAGE)
    expect(chargedRows(full, edges(), 2)).toBe(2 * FROM_IMAGE)
  })

  // The quote was every row at the text price; it is the sum of the runs: one from its picture, one from text.
  it("a row without one is made from text, and it alone is quoted at the text price", () => {
    const gap = list([["run", PIC], ["jump", ""]])
    expect(chargedRows(gap, edges(), 2)).toBe(FROM_IMAGE + FROM_TEXT)
    expect(quoted([gap], edges())).toBe(FROM_IMAGE + FROM_TEXT)
  })

  it("a wire that takes some of the rows is read by the rows it takes", () => {
    const rows = [["run", PIC], ["jump", ""], ["sit", PIC]]
    const both = { data: { selectorMode: "list", listExpression: "1,3" } }
    const picked = [wire("list", "prompt", { sourceHandle: "a", ...both }), wire("list", "startFrame", { sourceHandle: "b", ...both })]
    expect(chargedRows(list(rows), picked, 2)).toBe(2 * FROM_IMAGE)
    expect(quoted([list(rows)], picked)).toBe(2 * FROM_IMAGE)
    const all = [wire("list", "prompt", { sourceHandle: "a" }), wire("list", "startFrame", { sourceHandle: "b" })]
    // Two rows start from their picture, and only the one without it from text.
    expect(chargedRows(list(rows), all, 3)).toBe(2 * FROM_IMAGE + FROM_TEXT)
    expect(quoted([list(rows)], all)).toBe(2 * FROM_IMAGE + FROM_TEXT)
  })

  it("on Assets a link to a picture is a picture whatever the type of its column, words are the prompt", () => {
    const onAssets = edges({ targetHandle: "assets" })
    // A column of text (or of no type) held its links as words: a link to a picture there is now sent as the picture, so its run starts from it.
    for (const type of [undefined, "text", "image-url"]) {
      const node = list([["run", PIC], ["jump", PIC]], type)
      expect(chargedRows(node, onAssets, 2), String(type)).toBe(2 * FROM_IMAGE)
      expect(quoted([node], onAssets), String(type)).toBe(2 * FROM_IMAGE)
    }
    const words = list([["run", "a red dog"], ["jump", "a blue dog"]], "text")
    expect(chargedRows(words, onAssets, 2)).toBe(2 * FROM_TEXT)
    expect(quoted([words], onAssets)).toBe(2 * FROM_TEXT)
    for (const handle of HANDLES.filter((h) => h !== "assets")) {
      const wires = edges({ targetHandle: handle })
      expect(chargedRows(full, wires, 2), handle).toBe(2 * FROM_IMAGE)
      expect(quoted([full], wires), handle).toBe(2 * FROM_IMAGE)
    }
  })

  it("a column with a wire into it is read through that wire, and by its own rows while the wire brings nothing", () => {
    const fed = [...edges(), { source: "other", target: "list", targetHandle: "b_in" }]
    const blank = list([["run", ""], ["jump", ""]])
    for (const [table, data, price] of [
      [full, { url: PIC }, FROM_IMAGE], [blank, { url: PIC }, FROM_IMAGE], [full, {}, FROM_IMAGE], [blank, {}, FROM_TEXT],
    ] as const) {
      const nodes = [table, upload(data, "other")]
      expect([0, 1].map((row) => charged(nodes, fed, {}, row))).toEqual([price, price])
      expect(quoted(nodes, fed)).toBe(2 * price)
    }
  })

  it("an app whose user writes the rows is listed up to the price of rows with no picture", async () => {
    const range = await estimateWorkflowListingRange([full, video()], edges(), { publishType: "app", replaceableMediaNodeIds: new Set(), exposedListNodeIds: new Set(["list"]) })
    expect({ from: range.floor.preview, upTo: range.ceiling.preview }).toEqual({ from: 2 * FROM_IMAGE, upTo: 2 * FROM_TEXT })
    const kept = await estimateWorkflowListingRange([full, video()], edges(), { publishType: "app", replaceableMediaNodeIds: new Set() })
    expect({ from: kept.floor.preview, upTo: kept.ceiling.preview }).toEqual({ from: 2 * FROM_IMAGE, upTo: 2 * FROM_IMAGE })
  })
})
