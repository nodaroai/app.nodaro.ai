// @test-units-by-name lists a video or an image node behind the Lists, uploads, Text Prompts, Groups and ports that can fill a List's column; none is a unit
/**
 * A List's column hands on what a wire brings it, and else the cells saved in
 * it. Whatever stands between a user's input and that column, a listing covers
 * the runs with the input given and left empty: "from" the one given
 * everything, "up to" the dearest, and as much per further item as one more
 * item adds.
 */
import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import type { ComponentHandle } from "@nodaro/shared/apps"

import { componentListInputIds, componentPictureInputIds, componentTextInputIds } from "../../../lib/component-picture-inputs.js"
import { exposedListNodeIds, exposedMediaNodeIds } from "../../../lib/exposed-text-caps.js"
import type { SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, estimateWorkflowListingRange, type EstimateEdge, type EstimateNode } from "../credits.js"
import { inputsLeftEmpty } from "../listing-left-out-pictures.js"
import { reservedForVideo, type DrawnWire } from "./helpers/reserved-for-video.js"

const PIC = "https://cdn.example/picture.png"
/** A List by its columns, `p` and `t` of words, `q` and `r` of pictures, and its rows, "10" with a value in the first of two. */
const list = (id: string, columns: string, rows: readonly string[]): SimpleNode => {
  const isPicture = (column: string) => column === "q" || column === "r"
  return { id, type: "list", data: {
    columns: [...columns].map((column) => ({ id: column, handleId: column, name: column, ...(isPicture(column) && { type: "image-url" }) })),
    rows: rows.map((row) => [...columns].map((column, i) => (row[i] === "1" ? (isPicture(column) ? PIC : "a fox runs") : ""))),
  } }
}
const upload = (id: string, given: boolean, more: Partial<SimpleNode> = {}): SimpleNode => ({ id, type: "upload-image", data: given ? { url: PIC } : {}, ...more })
const typed = (given: boolean): SimpleNode => ({ id: "words", type: "text-prompt", data: { text: given ? "a hare" : "" } })
const port = (given: boolean): SimpleNode =>
  ({ id: "words", type: "sub-workflow-input", data: { ports: [{ id: "text", name: "Prompt", mediaType: "text" }], ...(given && { __injectedPortValues: { text: "a hare" } }) } })
const video: SimpleNode = { id: "v", type: "generate-video", data: { prompt: "a fox in the snow", provider: "bytedance-pro" } }
const image: SimpleNode = { id: "i", type: "generate-image", data: { prompt: "a fox", provider: "nano-banana", providers: ["nano-banana-pro", "nano-banana"] } }
/** "a.x>b.y": a wire from the output `x` of `a` to the input `y` of `b`. */
const wired = (...wires: readonly string[]): DrawnWire[] => wires.map((wire) => {
  const [source, sourceHandle, target, targetHandle] = wire.split(/[.>]/) as [string, string, string, string]
  return { source, sourceHandle, target, targetHandle }
})

interface Case {
  readonly name: string
  /** The nodes, with what its user brings in their inputs. */
  readonly graph: (mine: Mine) => SimpleNode[]
  readonly wires: readonly DrawnWire[]
  readonly saved: Mine
  /** The run given everything first, then those that may cost more, with no more items than were saved. */
  readonly runs: readonly [Mine, ...Mine[]]
  /** The dearest run with one item more than was saved. */
  readonly more?: Mine
  /** A component's inputs; else the app exposes everything its user brings. */
  readonly inputs?: ReadonlyArray<Pick<ComponentHandle, "id" | "type">>
}
/** By input: whether it is given, or the rows of a List. */
type Mine = Readonly<Record<string, boolean | readonly string[]>>

const words = (node: typeof port, target: SimpleNode, own: number): Pick<Case, "graph" | "wires" | "saved" | "runs"> => ({
  graph: ({ words: given }) => [node(given === true), list("own", "p", Array.from({ length: own }, () => "1")), target],
  wires: wired("words.text>own.p_in", `own.p>${target.id}.prompt`), saved: { words: false }, runs: [{ words: true }, { words: false }],
})
const TEXT_PORT = [{ id: "words::text", type: "text" }] as const
const TEXT_PROMPT = [{ id: "words", type: "text" }] as const
const inGroup: Pick<Case, "graph" | "wires" | "saved" | "runs"> = {
  graph: ({ pic }) => [{ id: "g", type: "group", data: {} }, upload("pic", pic === true, { parentId: "g" }), list("own", "q", ["1", "1", "1"]), video],
  wires: wired("g.out-image>own.q_in", "own.q>v.startFrame"), saved: { pic: false }, runs: [{ pic: true }, { pic: false }],
}

const CASES: readonly Case[] = [
  {
    name: "the user's prompts in a creator's rows, of which one has a picture beside: a row stays one, and starts from text without the end picture",
    graph: ({ mine, end }) => [list("mine", "p", mine as readonly string[]), list("own", "pr", ["10", "11"]), upload("end", end === true), video],
    wires: wired("mine.p>own.p_in", "own.p>v.prompt", "own.r>v.startFrame", "end.image>v.endFrame"), saved: { mine: ["1", "1"], end: true },
    runs: [{ mine: ["1", "1"], end: true }, { mine: ["1", "1"], end: false }], more: { mine: ["1", "1", "1"], end: false },
  },
  {
    name: "the user's List of pictures alone fills the creator's column: no row of it is blank beside a prompt",
    graph: ({ mine }) => [list("mine", "q", mine as readonly string[]), list("own", "pq", ["11", "11", "11"]), video],
    wires: wired("mine.q>own.q_in", "own.p>v.prompt", "own.q>v.startFrame"), saved: { mine: ["1"] }, runs: [{ mine: ["1"] }, { mine: [] }],
  },
  {
    name: "and on Image References: one picture is a reference, where two are start frames",
    graph: ({ mine }) => [list("mine", "q", mine as readonly string[]), list("own", "q", ["1"]), video],
    wires: wired("mine.q>own.q_in", "own.q>v.imageReferences"), saved: { mine: ["1", "1"] }, runs: [{ mine: ["1", "1"] }, { mine: ["1"] }, { mine: [] }],
  },
  {
    name: "a prompt by way of a creator's List with none of its own: left empty, the user's rows run the video",
    graph: ({ words: given, mine }) => [typed(given === true), list("blank", "p", ["0"]), list("mine", "p", mine as readonly string[]), video],
    wires: wired("words.text>blank.p_in", "blank.p>mine.p_in", "mine.p>v.prompt"), saved: { words: false, mine: ["1", "1"] },
    runs: [{ words: true, mine: ["1", "1"] }, { words: false, mine: ["1", "1"] }], more: { words: false, mine: ["1", "1", "1"] },
  },
  {
    name: "a picture by way of a creator's List with no rows",
    graph: ({ pic }) => [upload("pic", pic === true), list("blank", "q", []), list("own", "q", ["1", "1", "1"]), video],
    wires: wired("pic.image>blank.q_in", "blank.q>own.q_in", "own.q>v.startFrame"), saved: { pic: false }, runs: [{ pic: true }, { pic: false }],
  },
  { name: "a picture in a Group", ...inGroup },
  { name: "a picture in a Group, of a component", ...inGroup, inputs: [{ id: "pic", type: "image" }] },
  {
    name: "a second wire into the column: a run reads the first alone, empty or not",
    graph: ({ pic }) => [upload("pic", pic === true), upload("theirs", true), list("own", "q", ["1", "1", "1"]), video],
    wires: wired("pic.image>own.q_in", "theirs.image>own.q_in", "own.q>v.startFrame"), saved: { pic: false }, runs: [{ pic: true }, { pic: false }],
  },
  {
    name: "one List of the user's on the older input of another: the second holds as many prompts as they write once the first is empty",
    graph: ({ first, mine }) => [list("first", "p", first as readonly string[]), list("mine", "p", mine as readonly string[]), video],
    wires: wired("first.p>mine.in", "mine.p>v.prompt"), saved: { first: ["1"], mine: ["1"] }, runs: [{ first: ["1"], mine: ["1"] }], more: { first: [], mine: ["1", "1"] },
  },
  {
    name: "three rows of the user's beside a creator's picture list with a blank row: one more prompt counts as a run with no start frame",
    graph: ({ mine }) => [list("mine", "pq", mine as readonly string[]), list("own", "tq", ["11", "11", "10"]), video],
    wires: wired("mine.q>v.startFrame", "own.q>v.imageReferences", "mine.p>v.prompt"), saved: { mine: ["11", "11"] }, runs: [{ mine: ["11", "11"] }, { mine: ["10", "10"] }],
    more: { mine: ["10", "10", "10"] },
  },
  { name: "a component's words, in the prompts of an image node of two models: both once, else its own on each prompt", ...words(port, image, 2), inputs: TEXT_PORT },
  { name: "a Text Prompt a component exposes, the same", ...words(typed, image, 2), inputs: TEXT_PROMPT },
  { name: "a component's words, in the prompts of a video", ...words(port, video, 3), inputs: TEXT_PORT },
  { name: "a Text Prompt a component exposes, in the prompts of a video", ...words(typed, video, 3), inputs: TEXT_PROMPT },
]

/** What a run is estimated at once its user has brought what they bring: no less than the server engine reserves for its video. */
function priceOf({ graph, wires }: Case, mine: Mine): number {
  const nodes = graph(mine)
  const price = CreditsService.estimateWorkflowBaseCredits(nodes as EstimateNode[], wires as EstimateEdge[])
  if (nodes.includes(video)) expect(price).toBeGreaterThanOrEqual(reservedForVideo(nodes, wires, "v").reduce((a, b) => a + b, 0))
  return price
}

describe("an input that fills a List's column", () => {
  it.each(CASES)("$name", async (app) => {
    const nodes = app.graph(app.saved)
    const publishType = app.inputs ? "component" : "app"
    const settings = app.inputs ? null : { presentationSettings: { inputItems: Object.keys(app.saved).map((nodeId) => ({ type: "node", nodeId })) } }
    const metadata = { inputs: (app.inputs ?? []).map((input) => ({ ...input, name: input.id, required: true, fieldKey: "url" })) }
    const { floor, ceiling } = await estimateWorkflowListingRange(nodes as EstimateNode[], app.wires as EstimateEdge[], {
      publishType, replaceableMediaNodeIds: exposedMediaNodeIds(settings, nodes), snapshotSettings: settings,
      exposedListNodeIds: app.inputs ? componentListInputIds(metadata, nodes) : exposedListNodeIds(settings, nodes),
      ...(app.inputs && { pictureInputNodeIds: componentPictureInputIds(metadata), textInputNodeIds: componentTextInputIds(metadata) }),
    })
    const upTo = Math.max(...app.runs.map((mine) => priceOf(app, mine)))
    expect({ from: floor.preview, upTo: ceiling.preview }).toEqual({ from: priceOf(app, app.runs[0]), upTo })
    if (app.more) expect(ceiling.previewPerItem).toBe(priceOf(app, app.more) - upTo)
  })

  it("words left empty keep those a component's creator saved in them: one price", async () => {
    const app: Case = { name: "saved words", ...words(typed, video, 3) }
    const { floor, ceiling } = await estimateWorkflowListingRange(app.graph({ words: true }) as EstimateNode[], app.wires as EstimateEdge[], {
      publishType: "component", replaceableMediaNodeIds: new Set(), textInputNodeIds: new Set(["words"]), snapshotSettings: null,
    })
    expect([floor.preview, ceiling.preview]).toEqual([priceOf(app, { words: true }), priceOf(app, { words: true })])
  })
})

describe("what stands behind a List's columns", () => {
  /** The inputs found, and how often a node was looked at for them. */
  const behind = (nodes: readonly SimpleNode[], wires: readonly DrawnWire[], mayBeEmpty: readonly string[]) => {
    const types = new Map(nodes.map((n) => [n.id, n.type]))
    let looks = 0
    const found = inputsLeftEmpty(wires, (id) => { looks++; return types.get(id) }, new Set(mayBeEmpty), () => 3, (id) => { looks++; return nodes.flatMap((n) => (n.parentId === id ? [n.id] : [])) })
    return { found: found.map(({ of }) => of), looks }
  }
  const group = (id: string, parentId?: string): SimpleNode => ({ id, type: "group", data: {}, ...(parentId && { parentId }) })

  it("is read to its end where two Groups stand in each other", () => {
    const nodes = [group("g", "h"), group("h", "g"), upload("pic", false, { parentId: "h" }), list("own", "q", ["1", "1"]), video]
    expect(behind(nodes, wired("g.out-image>own.q_in", "own.q>v.startFrame"), ["pic"]).found).toEqual(["pic"])
  })

  it("and where a component names such Groups as its inputs", async () => {
    const nodes = [group("g", "h"), group("h", "g"), list("own", "q", ["1", "1"]), video]
    const { floor } = await estimateWorkflowListingRange(nodes as EstimateNode[], wired("g.out-image>own.q_in", "own.q>v.startFrame") as EstimateEdge[], {
      publishType: "component", replaceableMediaNodeIds: new Set(), pictureInputNodeIds: new Set(["g", "h"]), snapshotSettings: null,
    })
    expect(floor.preview).toBeGreaterThan(0)
  })

  it.each(["group", "collect"])("is read once behind a %s, however many columns that fills", (type) => {
    const ids = Array.from({ length: 300 }, (_, i) => i)
    const nodes = [{ id: "g", type, data: {} }, ...ids.map((i) => upload(`u${i}`, false, { parentId: "g" })), list("own", "q", ["1"]), video]
    const wires = [...(type === "collect" ? ids.map((i) => `u${i}.image>g.in`) : []), ...ids.flatMap((i) => [`g.out>own.c${i}_in`, `own.c${i}>v.imageReferences`])]
    const { found, looks } = behind(nodes, wired(...wires), ids.map((i) => `u${i}`))
    expect(found).toHaveLength(ids.length)
    expect(looks).toBeLessThan(20 * ids.length)
  })
})
