// @test-units-by-name prices one video node behind the nodes that can stand between its user's picture and it; none is a unit
/**
 * A video that starts from a picture its user supplies is listed "from" the
 * price of the run that is given it, "up to" the price of the run that is not:
 * some models render, and charge, another clip from text. Every way a picture
 * can reach the video, on every model whose price depends on it, is held to
 * what the server engine reserves for each of those two runs.
 */
import { describe, expect, it, vi } from "vitest"

// The listing's price table from the code's own rows, never a database.
vi.mock("../../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

import type { ComponentHandle } from "@nodaro/shared/apps"

import { componentListInputIds, componentPictureInputIds, componentRunOf } from "../../../lib/component-picture-inputs.js"
import { exposedListNodeIds, exposedMediaNodeIds } from "../../../lib/exposed-text-caps.js"
import { computeEmptyInputSkipIds } from "../../../services/workflow-engine/empty-input-skips.js"
import { computeGatedIds } from "../../../services/workflow-engine/execution-graph.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { CreditsService, estimateWorkflowListingRange, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../credits.js"
import { reservedForVideo, type DrawnWire } from "./helpers/reserved-for-video.js"

const PIC = "https://cdn.example/picture.png"
const THEIRS = "https://cdn.example/creators-own.png"

/** The models that charge a run from text more than one from a picture, at a size where they do. */
const MODELS: ReadonlyArray<readonly [provider: string, settings: Record<string, unknown>]> = [
  ["bytedance-lite", {}],
  ["bytedance-pro", {}],
  ["hailuo-standard", { resolution: "512P" }],
  ["wan-turbo", {}],
  ["wan-i2v", {}],
  ["grok-i2v", {}],
]

const video = (provider: string, settings: Record<string, unknown> = {}, id = "v"): SimpleNode =>
  ({ id, type: "generate-video", data: { prompt: "a fox in the snow", provider, ...settings } })
const start = (source: string, sourceHandle: string, targetHandle = "startFrame"): DrawnWire => ({ source, target: "v", sourceHandle, targetHandle })
const upload = (picture: string, more: Partial<SimpleNode> = {}): SimpleNode => ({ id: "pic", type: "upload-image", data: picture ? { url: picture } : {}, ...more })
/** A component's port, holding what the workflow around it wires in. */
const port = (picture: string): SimpleNode =>
  ({ id: "port", type: "sub-workflow-input", data: { ports: [{ id: "a", name: "Picture", mediaType: "image" }], ...(picture && { __injectedPortValues: { a: picture } }) } })
/** Two prompts, each beside a picture that a wire fills in. */
const prompts: SimpleNode = {
  id: "prompts", type: "list",
  data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: [["a fox runs", ""], ["a fox jumps", ""]] },
}
const fillsPrompts = (source: string, sourceHandle: string): DrawnWire[] => [{ source, target: "prompts", sourceHandle, targetHandle: "q_in" }, start("prompts", "p", "prompt"), start("prompts", "q")]
const pair: SimpleNode[] = [{ id: "send", type: "teleport-send", data: {} }, { id: "receive", type: "teleport-receive", data: {} }]
const throughPair = (source: string, sourceHandle: string): DrawnWire[] =>
  [{ source, target: "send", sourceHandle, targetHandle: "in" }, { source: "send", target: "receive", targetHandle: "in", data: { teleporter: true } }, start("receive", "out")]

interface Shape {
  readonly name: string
  /** What stands in front of the video, its user's input holding `picture` ("" for none). */
  readonly nodes: (picture: string) => SimpleNode[]
  readonly wires: readonly DrawnWire[]
  /** A component's picture input (`ComponentHandle.id`); else the input the app exposes. */
  readonly component?: string
  readonly exposes?: string
  /** What its creator saved in that input: an upload or a port is empty, a List holds the creator's rows. */
  readonly saved?: string
}

const SHAPES: readonly Shape[] = [
  { name: "a component's port", nodes: (p) => [port(p)], wires: [start("port", "a")], component: "port::a" },
  { name: "a component's port, through a Teleport", nodes: (p) => [port(p), ...pair], wires: throughPair("port", "a"), component: "port::a" },
  { name: "a component's port, in a List's column", nodes: (p) => [port(p), prompts], wires: fillsPrompts("port", "a"), component: "port::a" },
  { name: "a component's exposed upload", nodes: (p) => [upload(p)], wires: [start("pic", "image")], component: "pic" },
  { name: "an exposed upload", nodes: (p) => [upload(p)], wires: [start("pic", "image")], exposes: "pic" },
  { name: "an exposed upload that holds its creator's sample", nodes: (p) => [upload(p)], wires: [start("pic", "image")], exposes: "pic", saved: PIC },
  { name: "a Collect", nodes: (p) => [upload(p), { id: "c", type: "collect", data: {} }], wires: [{ source: "pic", target: "c", sourceHandle: "image", targetHandle: "in" }, start("c", "out-image")], exposes: "pic" },
  { name: "a Group", nodes: (p) => [{ id: "g", type: "group", data: {} }, upload(p, { parentId: "g" })], wires: [start("g", "out-image")], exposes: "pic" },
  { name: "a List's column", nodes: (p) => [upload(p), prompts], wires: fillsPrompts("pic", "image"), exposes: "pic" },
  {
    name: "a second List",
    nodes: (p) => [{ id: "mine", type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: [[p]] } }, prompts],
    wires: fillsPrompts("mine", "q"), exposes: "mine", saved: PIC,
  },
  { name: "a Teleport", nodes: (p) => [upload(p), ...pair], wires: throughPair("pic", "image"), exposes: "pic" },
]

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)

/** What a graph is published with: the inputs an app exposes (`settings` names them its own way), or a component's picture input. */
interface Inputs {
  readonly component?: string
  readonly exposes?: string | readonly string[]
  readonly settings?: Record<string, unknown> | null
}

/** The listing of a graph as a publish asks for it, its inputs read off the app's settings or the component's metadata. */
async function rangeOf(nodes: SimpleNode[], wires: readonly DrawnWire[], asked: Inputs, publishType: "app" | "component" | "template" = asked.component ? "component" : "app") {
  const { component, exposes = "none", settings = { presentationSettings: { inputItems: [exposes].flat().map((nodeId) => ({ type: "node", nodeId })) } } } = asked
  const inputs = component ? [{ id: component, name: "Picture", type: "image", required: true, fieldKey: "url" } as ComponentHandle] : []
  return estimateWorkflowListingRange(nodes as EstimateNode[], wires as EstimateEdge[], {
    publishType,
    replaceableMediaNodeIds: exposedMediaNodeIds(publishType === "template" ? null : settings, nodes),
    exposedListNodeIds: publishType === "component" ? componentListInputIds({ inputs }, nodes) : exposedListNodeIds(settings, nodes),
    ...(publishType === "component" ? { pictureInputNodeIds: componentPictureInputIds({ inputs }) } : {}),
    snapshotSettings: settings,
  })
}
async function listed(...asked: Parameters<typeof rangeOf>) {
  const { floor, ceiling } = await rangeOf(...asked)
  return { from: floor.preview, upTo: ceiling.preview }
}

/** A component's price as its node asks for it, `empty` of its picture inputs left empty. */
function estimated(nodes: SimpleNode[], wires: readonly DrawnWire[], pictures: readonly string[], empty: readonly string[]) {
  const inputs = pictures.map((id) => ({ id, name: id, type: "image", required: true, fieldKey: "url" }) as ComponentHandle)
  const run = componentRunOf(nodes, { inputs }, {}, empty)
  return CreditsService.estimateWorkflowBaseCredits(run.nodes, wires as EstimateEdge[], { givenInputIds: run.given })
}

describe.each(MODELS)("%s", (provider, settings) => {
  it.each(SHAPES)("$name: from the run given the picture, up to the run without it", async (shape) => {
    const run = (picture: string) => sum(reservedForVideo([...shape.nodes(picture), video(provider, settings)], shape.wires, "v"))
    const [given, leftOut] = [run(PIC), run("")]
    expect(leftOut).toBeGreaterThan(given)
    expect(await listed([...shape.nodes(shape.saved ?? ""), video(provider, settings)], shape.wires, shape)).toEqual({ from: given, upTo: leftOut })
  })

  it("a component's own estimate (POST /v1/component/estimate-credits): the run given its picture, and the run without it", () => {
    for (const shape of SHAPES.filter((s) => s.component)) {
      const run = (picture: string) => sum(reservedForVideo([...shape.nodes(picture), video(provider, settings)], shape.wires, "v"))
      const price = (empty: string[]) => estimated([...shape.nodes(""), video(provider, settings)], shape.wires, [shape.component!], empty)
      expect({ given: price([]), leftOut: price([shape.component!]) }, shape.name).toEqual({ given: run(PIC), leftOut: run("") })
    }
  })

  // A component that names no input in its workflow's settings, as one built on ports: its uploads and Lists are its creator's own.
  const text: SimpleNode = { id: "words", type: "sub-workflow-input", data: { ports: [{ id: "a", name: "Prompt", mediaType: "text" }] } }
  const OWN: ReadonlyArray<Shape & { readonly pictures?: readonly string[] }> = [
    ...SHAPES.filter((s) => s.exposes),
    { name: "a List of their own", nodes: (p) => [{ id: "own", type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: [[p], [p]] } }], wires: [start("own", "q")], pictures: [PIC] },
  ]
  it.each(OWN)("the creator's own picture in a component, behind $name: one price, what every run costs", async (shape) => {
    for (const picture of shape.pictures ?? [PIC, ""]) {
      const nodes = [...shape.nodes(picture), text, video(provider, settings)]
      const wires = [...shape.wires, start("words", "a", "prompt")]
      const run = sum(reservedForVideo(nodes, wires, "v"))
      for (const uncurated of [null, {}]) {
        expect(await listed(nodes, wires, { settings: uncurated }, "component"), JSON.stringify([picture, uncurated])).toEqual({ from: run, upTo: run })
      }
    }
  })

  it("a component's exposed upload that holds its creator's sample: a run that leaves it empty keeps the sample", async () => {
    for (const { nodes, wires, name } of SHAPES.filter((s) => s.exposes === "pic")) {
      const graph = [...nodes(PIC), video(provider, settings)]
      const run = sum(reservedForVideo(graph, wires, "v"))
      expect(await listed(graph, wires, { component: "pic" }), name).toEqual({ from: run, upTo: run })
      expect([estimated(graph, wires, ["pic"], []), estimated(graph, wires, ["pic"], ["pic"])], name).toEqual([run, run])
    }
  })

  const TWO_PICTURES = [
    { of: "two ports of one node", ids: ["port::a", "port::b"], wires: [start("port", "a"), start("port", "b", "imageReferences")],
      nodes: ([a, b]: readonly string[]): SimpleNode[] => [{ id: "port", type: "sub-workflow-input", data: { ports: [{ id: "a", name: "Start", mediaType: "image" }, { id: "b", name: "Look", mediaType: "image" }], __injectedPortValues: { ...(a && { a }), ...(b && { b }) } } }] },
    { of: "two exposed uploads", ids: ["pic", "look"], wires: [start("pic", "image"), start("look", "image", "imageReferences")],
      nodes: ([a, b]: readonly string[]): SimpleNode[] => [upload(a!), upload(b!, { id: "look" })] },
  ]
  it.each(TWO_PICTURES)("a component of $of, one left empty: estimated on the other", ({ ids, wires, nodes }) => {
    for (const given of [[PIC, PIC], [PIC, ""], ["", PIC], ["", ""]]) {
      const run = sum(reservedForVideo([...nodes(given), video(provider, settings)], wires, "v"))
      expect(estimated([...nodes(["", ""]), video(provider, settings)], wires, ids, ids.filter((_, i) => !given[i])), JSON.stringify(given)).toBe(run)
    }
  })
})

describe("the pictures the user does not supply", () => {
  const pro = video("bytedance-pro")
  const [fromPicture, fromText] = [STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!, STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"]!]
  const theirs = upload(THEIRS, { id: "theirs" })

  it("the creator's own, beside the user's in a Collect: the video starts from it either way", async () => {
    const nodes = [upload(""), theirs, { id: "c", type: "collect", data: {} }, pro]
    const wires: DrawnWire[] = [{ source: "pic", target: "c", sourceHandle: "image", targetHandle: "in" }, { source: "theirs", target: "c", sourceHandle: "image", targetHandle: "in" }, start("c", "out-image")]
    expect(await listed(nodes, wires, { exposes: "pic" })).toEqual({ from: fromPicture, upTo: fromPicture })
  })

  // A model may charge a run from references as one from text, or as one from a start frame.
  it.each(MODELS)("%s: the creator's own, on another input of the video, is what a run without the user's starts from", async (provider, settings) => {
    const wires = [start("pic", "image"), start("theirs", "image", "imageReferences")]
    const nodes = (picture: string) => [upload(picture), theirs, video(provider, settings)]
    const run = (picture: string) => sum(reservedForVideo(nodes(picture), wires, "v"))
    expect(await listed(nodes(""), wires, { exposes: "pic" })).toEqual({ from: run(PIC), upTo: Math.max(run(PIC), run("")) })
  })

  it("an app with no picture for its user to give has one price", async () => {
    expect(await listed([theirs, pro], [start("theirs", "image")], { exposes: "none" })).toEqual({ from: fromPicture, upTo: fromPicture })
    expect(await listed([upload(""), pro], [start("pic", "image")], { exposes: "none" })).toEqual({ from: fromText, upTo: fromText })
  })

  it("a template's cloner uploads theirs: one price, with the picture", async () => {
    expect(await listed([upload(""), pro], [start("pic", "image")], {}, "template")).toEqual({ from: fromPicture, upTo: fromPicture })
  })

  it("a component's words are no picture: a text input prices nothing as given", async () => {
    const words = { id: "port", type: "sub-workflow-input", data: { ports: [{ id: "a", name: "Prompt", mediaType: "text" }] } }
    expect([...componentPictureInputIds({ inputs: [{ id: "port::a", name: "Prompt", type: "text", required: true, fieldKey: "text" }] })]).toEqual([])
    expect(await listed([words, pro], [start("port", "a", "prompt")], { component: undefined }, "component")).toEqual({ from: fromText, upTo: fromText })
  })
})

describe("an input that fills a column of a List with rows of its own", () => {
  // The column hands on the one picture the input brings; left empty, the pictures saved in it run the video, each once.
  const filled = (rows: number): SimpleNode =>
    ({ id: "filled", type: "list", data: { columns: [{ id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: Array.from({ length: rows }, () => [THEIRS]) } })
  const through = (source: string, sourceHandle: string): DrawnWire[] => [{ source, target: "filled", sourceHandle, targetHandle: "q_in" }, start("filled", "q")]
  const held = (nodes: SimpleNode[], wires: readonly DrawnWire[]) => sum(reservedForVideo(nodes, wires, "v"))

  it.each([["kling-3.0", { duration: 5 }], ["bytedance-pro", {}]] as const)("%s: from one run, up to one for each row of the List", async (provider, settings) => {
    const inputs = [
      { wires: through("pic", "image"), graph: (picture: string) => [upload(picture), filled(3), video(provider, settings)], asked: { exposes: "pic" } },
      { wires: through("port", "a"), graph: (picture: string) => [port(picture), filled(3), video(provider, settings)], asked: { component: "port::a" } },
    ]
    for (const { wires, graph, asked } of inputs) {
      const [given, leftOut] = [held(graph(PIC), wires), held(graph(""), wires)]
      expect(leftOut).toBe(3 * given)
      expect(await listed(graph(""), wires, asked)).toEqual({ from: given, upTo: leftOut })
    }
  })

  it("beside another picture of the user's: every mix of the two", async () => {
    const wires = [...through("pic", "image"), start("last", "image", "endFrame"), start("words", "text", "prompt")]
    const graph = (picture: string, last: string, rows = [THEIRS, THEIRS, ""]): SimpleNode[] => [
      upload(picture), upload(last, { id: "last" }), { ...filled(0), data: { ...filled(0).data, rows: rows.map((cell) => [cell]) } },
      { id: "words", type: "text-prompt", data: { text: "a fox in the snow" } }, video("wan-turbo"),
    ]
    const runs = [[PIC, PIC], ["", PIC], [PIC, ""], ["", ""]].map(([picture, last]) => held(graph(picture!, last!), wires))
    expect(await listed(graph("", ""), wires, { exposes: ["pic", "last"] })).toEqual({ from: runs[0], upTo: Math.max(...runs) })
  })

  it("the rows are the user's too: as many runs as they write, at a price per further item", async () => {
    const wires = through("pic", "image")
    const { floor, ceiling } = await rangeOf([upload(""), filled(1), video("bytedance-pro")], wires, { exposes: ["pic", "filled"] })
    expect(ceiling.previewPerItem).toBe(STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"])
    expect(floor.preview).toBe(held([upload(PIC), filled(1), video("bytedance-pro")], wires))
    for (let rows = 1; rows <= 10; rows++) for (const picture of [PIC, ""]) {
      expect(ceiling.preview + (rows - 1) * ceiling.previewPerItem!, `${rows} rows`).toBeGreaterThanOrEqual(held([upload(picture), filled(rows), video("bytedance-pro")], wires))
    }
  })

  const words = (id: string, cells: readonly string[], more: Record<string, unknown> = {}): SimpleNode =>
    ({ id, type: "list", data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }], rows: cells.map((cell) => [cell]), ...more } })
  const typed = (text: string): SimpleNode => ({ id: "mine", type: "text-prompt", data: { text } })

  it.each([
    ["a List", "p", (prompt: string) => words("mine", [prompt])],
    ["a Text Prompt", "text", typed],
  ] as const)("words are no picture and do the same: a prompt of the user's, in %s, for a column of the creator's prompts", async (_name, pip, mine) => {
    const wires: DrawnWire[] = [{ source: "mine", target: "theirs", sourceHandle: pip, targetHandle: "p_in" }, start("theirs", "p", "prompt")]
    const graph = (prompt: string) => [mine(prompt), words("theirs", ["a fox runs", "a fox jumps"]), video("grok-i2v")]
    const [given, leftOut] = [held(graph("a hare"), wires), held(graph(""), wires)]
    expect(leftOut).toBe(2 * given)
    expect(await listed(graph(""), wires, { exposes: "mine" })).toEqual({ from: given, upTo: leftOut })
  })

  it("beside a prompt in every row: no more runs without it, but one from text, on the row with no picture", async () => {
    const wires = fillsPrompts("pic", "image")
    const rows = [["a fox runs", THEIRS], ["a fox jumps", ""], ["a fox sleeps", THEIRS]]
    const graph = (picture: string) => [upload(picture), { ...prompts, data: { ...prompts.data, rows } }, video("bytedance-pro")]
    const [given, leftOut] = [held(graph(PIC), wires), held(graph(""), wires)]
    expect(leftOut).toBeGreaterThan(given)
    // One start stands for all the runs of a video, as in the run's own estimate.
    const estimate = CreditsService.estimateWorkflowBaseCredits(graph("") as EstimateNode[], wires as EstimateEdge[])
    expect(estimate).toBeGreaterThanOrEqual(leftOut)
    expect(await listed(graph(""), wires, { exposes: "pic" })).toEqual({ from: given, upTo: estimate })
  })

  it("the user's own List: a row they leave blank is blank there, whatever is saved in it", async () => {
    const wires = [start("mine", "p", "prompt"), ...through("mine", "q")]
    const graph = (cells: readonly string[]) => [{ ...prompts, id: "mine", data: { ...prompts.data, rows: cells.map((cell, i) => [`a fox, take ${i + 1}`, cell]) } }, filled(3), video("bytedance-pro")]
    const { from, upTo } = await listed(graph([PIC, PIC, PIC]), wires, { exposes: "mine" })
    expect(from).toBe(held(graph([PIC, PIC, PIC]), wires))
    const runs = Array.from({ length: 8 }, (_, blank) => held(graph([0, 1, 2].map((i) => ((blank >> i) & 1 ? "" : PIC))), wires))
    expect(Math.max(...runs)).toBeGreaterThan(from)
    expect(upTo).toBeGreaterThanOrEqual(Math.max(...runs))
  })

  it("beside a longer column of the same List, which hides those rows: a run that leaves both out", async () => {
    // One video reads both columns, the other the second alone, and is run by the words of each row where that is blank.
    const wires: DrawnWire[] = [
      { source: "pic", target: "mine", sourceHandle: "image", targetHandle: "q_in" }, start("mine", "q"), start("mine", "r", "endFrame"),
      { ...start("mine", "r"), target: "w" }, { ...start("mine", "p", "prompt"), target: "w" },
    ]
    const columns = [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }, { id: "r", handleId: "r", name: "Other", type: "image-url" }]
    const graph = (picture: string, given: number): SimpleNode[] => [
      upload(picture), { id: "mine", type: "list", data: { columns, rows: [1, 2, 3].map((take) => [`a fox, take ${take}`, THEIRS, THEIRS].map((cell, i) => ((given >> i) & 1 ? cell : ""))) } },
      video("bytedance-lite"), video("bytedance-lite", {}, "w"),
    ]
    const both = (nodes: SimpleNode[]) => sum(["v", "w"].flatMap((id) => reservedForVideo(nodes, wires, id)))
    const runs = [PIC, ""].flatMap((picture) => Array.from({ length: 8 }, (_, given) => both(graph(picture, given))))
    const { from, upTo } = await listed(graph("", 7), wires, { exposes: ["pic", "mine"] })
    expect(from).toBe(both(graph(PIC, 7)))
    expect(upTo).toBe(Math.max(...runs))
    expect(upTo).toBe(both(graph("", 0b011)))
  })

  it("a further item is priced where the columns of its List are left to its own rows, and with the inputs given", async () => {
    const fills = (source: string, sourceHandle: string, column: string): DrawnWire => ({ source, target: "rows", sourceHandle, targetHandle: `${column}_in` })
    const behindText: SimpleNode[] = [words("shots", ["a fox runs", "a fox jumps"]), { id: "text", type: "text-prompt", data: { text: "{Prompt} in the snow" } }]
    const wires = [fills("pic", "image", "q"), fills("mine", "text", "p"), start("rows", "q"), start("rows", "p", "prompt"), { source: "shots", target: "text", sourceHandle: "p", targetHandle: "in" }, start("text", "text", "prompt")]
    const graph = (picture: string, prompt: string, rows: number) =>
      [upload(picture), typed(prompt), { ...prompts, id: "rows", data: { ...prompts.data, rows: Array.from({ length: rows }, (_, i) => [`a fox, take ${i + 1}`, THEIRS]) } }, ...behindText, video("bytedance-pro")]
    const { ceiling } = await rangeOf(graph("", "", 3), wires, { exposes: ["pic", "mine", "rows"] })
    for (const rows of [1, 3, 4, 7, 10]) for (const [picture, prompt] of [[PIC, "a hare"], [PIC, ""], ["", "a hare"], ["", ""]] as const) {
      expect(ceiling.preview + Math.max(0, rows - 3) * (ceiling.previewPerItem ?? 0), `${rows} rows`).toBeGreaterThanOrEqual(held(graph(picture, prompt, rows), wires))
    }

    // Four prompts are the most this List takes. They outgrow the creator's three pictures, not the five that the upload stands in for.
    const beside = [...through("pic", "image"), start("three", "q", "endFrame"), start("mine", "p", "prompt")]
    const four = (picture: string, items: number) => [upload(picture), filled(5), { ...filled(3), id: "three" }, words("mine", Array.from({ length: items }, () => "a fox"), { maxItems: 4 }), video("kling-3.0", { duration: 5 })]
    const { floor } = await rangeOf(four("", 1), beside, { exposes: ["pic", "mine"] })
    expect([1, 2, 3, 4].map((items) => held(four(PIC, items), beside) <= floor.preview + (items - 1) * (floor.previewPerItem ?? 0))).toEqual([true, true, true, true])
    expect([floor.preview, floor.previewPerItem]).toEqual([held(four(PIC, 1), beside), held(four(PIC, 4), beside) - held(four(PIC, 3), beside)])
  })
})

describe("a component whose workflow has no settings", () => {
  it("the Lists in it are its creator's own: no cell of theirs is filled in, and there is no price per further item", async () => {
    const own: SimpleNode = {
      id: "own", type: "list",
      data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }, { id: "r", handleId: "r", name: "Other", type: "image-url" }], rows: [["", THEIRS, ""], ["a fox runs", THEIRS, THEIRS]] },
    }
    const words: SimpleNode = { id: "words", type: "text-prompt", data: { text: "{Prompt} in the snow" } }
    const CASES: ReadonlyArray<readonly [nodes: SimpleNode[], wires: DrawnWire[]]> = [
      [[own, video("bytedance-pro")], [start("own", "r", "endFrame")]],
      [[own, words, video("wan-turbo")], [{ source: "own", target: "words", sourceHandle: "p", targetHandle: "in" }, start("words", "text", "prompt")]],
    ]
    for (const [nodes, wires] of CASES) {
      const run = sum(reservedForVideo(nodes, wires, "v"))
      const { floor, ceiling } = await rangeOf(nodes, wires, { settings: null }, "component")
      expect([floor.preview, floor.previewPerItem, ceiling.preview]).toEqual([run, undefined, run])
    }
  })
})

describe("an app that asks for more than one picture", () => {
  const { "bytedance-pro:5s:480p": proFromPicture, "bytedance-pro:5s:720p": proFromText, "wan-turbo:5s:480p": wanFromPicture } = STATIC_CREDIT_COSTS
  const picture = (id: string): Mine => ({ id, node: (given) => upload(given ? PIC : "", { id }) })
  /** The user's List, a prompt and a picture in each of its rows. */
  const rows: Mine = {
    id: "rows",
    node: (given, count = 3) => ({
      id: "rows", type: "list",
      data: { columns: [{ id: "p", handleId: "p", name: "Prompt" }, { id: "q", handleId: "q", name: "Picture", type: "image-url" }], rows: Array.from({ length: count }, (_, i) => [`a fox, take ${i + 1}`, given ? PIC : ""]) },
    }),
  }
  /** One of the inputs the app asks its user for, filled or left without its pictures. */
  interface Mine {
    readonly id: string
    readonly node: (given: boolean, count?: number) => SimpleNode
  }
  const into = (videoId: string, source: string, sourceHandle: string, targetHandle = "startFrame"): DrawnWire => ({ source, target: videoId, sourceHandle, targetHandle })

  interface App {
    readonly name: string
    readonly inputs: readonly Mine[]
    readonly videos: readonly SimpleNode[]
    readonly wires: readonly DrawnWire[]
  }
  const pro = (id: string, settings: Record<string, unknown> = {}) => video("bytedance-pro", settings, id)
  const wan = (id: string) => video("wan-turbo", {}, id)
  const promptFor = (id: string) => into(id, "rows", "p", "prompt")
  const APPS: readonly App[] = [
    { name: "a List and an upload, each for a video of its own", inputs: [rows, picture("pic")], videos: [pro("v"), pro("w")], wires: [into("v", "rows", "q"), into("w", "pic", "image")] },
    { name: "an upload beside a List whose prompts run its video too", inputs: [rows, picture("pic")], videos: [wan("v"), video("grok-i2v", {}, "w")], wires: [promptFor("v"), into("v", "pic", "image"), into("w", "rows", "q")] },
    { name: "an upload beside a List whose rows run both videos", inputs: [rows, picture("pic")], videos: [wan("v"), video("grok-i2v", {}, "w")], wires: [promptFor("v"), into("v", "pic", "image"), promptFor("w"), into("w", "rows", "q")] },
    { name: "one List's pictures in two videos, given or left out in both at once", inputs: [rows], videos: [video("bytedance-lite", {}, "v"), wan("w")], wires: [promptFor("v"), into("v", "rows", "q"), into("w", "rows", "q", "endFrame")] },
    { name: "a start and an end frame: the video needs one of them", inputs: [picture("first"), picture("last")], videos: [pro("v")], wires: [into("v", "first", "image"), into("v", "last", "image", "endFrame")] },
    { name: "an upload for two videos, one of them run by a List's pictures: dearest without the upload, with the List", inputs: [picture("pic"), rows], videos: [wan("v"), video("grok-i2v", {}, "w")], wires: [promptFor("v"), into("v", "pic", "image"), into("w", "rows", "q"), into("w", "pic", "image", "endFrame")] },
    { name: "one upload for two videos, one of which has another", inputs: [picture("a"), picture("b")], videos: [pro("v"), wan("w")], wires: [into("v", "a", "image"), into("w", "a", "image"), into("w", "b", "image", "endFrame")] },
    { name: "two uploads in one Collect, and one of them wired in alone", inputs: [picture("a"), picture("b")], videos: [pro("v"), { id: "c", type: "collect", data: {} }], wires: [{ source: "a", target: "c", sourceHandle: "image", targetHandle: "in" }, { source: "b", target: "c", sourceHandle: "image", targetHandle: "in" }, into("v", "c", "out-image"), into("v", "a", "image", "endFrame")] },
    { name: "a start frame for each of four videos, and a character for them all", inputs: ["a", "b", "c", "d", "who"].map(picture), videos: ["a", "b", "c", "d"].map((id) => pro(`v${id}`)), wires: ["a", "b", "c", "d"].flatMap((id) => [into(`v${id}`, id, "image"), into(`v${id}`, "who", "image", "imageReferences")]) },
    { name: "five pictures for one video, the start frames of its rows, an end frame and three references", inputs: [rows, ...["last", "x", "y", "z"].map(picture)], videos: [pro("v")], wires: [promptFor("v"), into("v", "rows", "q"), into("v", "last", "image", "endFrame"), ...["x", "y", "z"].map((id) => into("v", id, "image", "imageReferences"))] },
  ]

  /** What the engine reserves for each run of the app at `count` rows: every mix of its inputs' pictures given and left out, the run that is given all of them first. */
  const everyRun = ({ inputs, videos, wires }: App, count: number) =>
    Array.from({ length: 2 ** inputs.length }, (_, out) => {
      const nodes = [...inputs.map((input, i) => input.node(!((out >> i) & 1), count)), ...videos]
      return sum(videos.filter((n) => n.type === "generate-video").flatMap((n) => reservedForVideo(nodes, wires, n.id)))
    })

  it.each(APPS)("$name: up to the dearest run, whichever of them its user leaves out, at every count of rows", async (app) => {
    const saved = 3
    const { floor, ceiling } = await rangeOf([...app.inputs.map((input) => input.node(input.id === "rows", saved)), ...app.videos], app.wires, { exposes: app.inputs.map((input) => input.id) })
    expect(floor.preview).toBe(everyRun(app, saved)[0])
    const most = (count: number) => ceiling.preview + (count - saved) * (ceiling.previewPerItem ?? 0)
    expect(most(saved)).toBe(Math.max(...everyRun(app, saved)))
    for (let count = saved + 1; count <= 10; count++) {
      const dearest = Math.max(...everyRun(app, count))
      expect(most(count), `${count} rows`).toBe(dearest)
    }
  })

  it("the runs of those apps, in plain numbers", () => {
    const [separate, , , shared, frames] = APPS as readonly [App, App, App, App, App]
    // Three videos from the list's pictures, then the upload's: given, and not.
    expect(everyRun(separate, 3)[0]).toBe(4 * proFromPicture!)
    expect(everyRun(separate, 3)[2]).toBe(3 * proFromPicture! + proFromText!)
    // Three of each from the List's rows; without its pictures the second video runs once.
    expect(everyRun(shared, 3)).toEqual([3 * STATIC_CREDIT_COSTS["bytedance-lite:5s:480p"]! + 3 * wanFromPicture!, expect.any(Number)])
    expect(everyRun(frames, 3)).toEqual([proFromPicture, proFromPicture, proFromPicture, proFromText])
  })
})

/**
 * The one run a listing does not cover, named in docs/nodes/ai-video/generate-video.md
 * ("A start picture and the price shown") and docs/app-view-modes.md: a picture
 * a step of the run makes counts as there, though the run may skip that step.
 */
describe("a picture made by a step that the run skips, since nothing reached it", () => {
  const made: SimpleNode = { id: "made", type: "generate-image", data: { prompt: "", provider: "nano-banana" } }
  const words: SimpleNode = { id: "words", type: "text-prompt", data: { text: "a fox in the snow" } }
  const onMade: DrawnWire[] = [{ source: "s", target: "made", sourceHandle: "out", targetHandle: "prompt" }, start("made", "image")]
  const spoken = start("words", "text", "prompt")
  const pro = video("bytedance-pro")
  const SKIPPED_BEHIND: ReadonlyArray<readonly [cause: string, source: SimpleNode, output: NodeExecutionState["output"]]> = [
    ["a feed with no new post", { id: "s", type: "telegram-channel-feed", data: { channel: "news" } }, { text: "" }],
    ["a filter that kept no row", { id: "s", type: "filter-list", data: { conditions: [] } }, { text: "", listResults: [] }],
    ["a Router that took another route", { id: "s", type: "router", data: {} }, { routeOutputs: { out: undefined, other: "a fox" } }],
  ]

  it.each(SKIPPED_BEHIND)("%s: the video runs from text on its other wire, listed from the picture; with no other wire it is skipped too", async (_cause, source, output) => {
    const nodes = [source, made, words, pro]
    const ended: Record<string, NodeExecutionState> = { s: { status: "completed", output } }
    /** The nodes the run leaves out at its next level, `states` being what the levels before it ended with. */
    const leftOut = (wires: DrawnWire[], states: Record<string, NodeExecutionState>) => {
      const edges = wires.map((wire, i): SimpleEdge => ({ id: `e${i}`, ...wire }))
      const gated = new Set(computeGatedIds(nodes, edges, states).keys())
      return new Set([...gated, ...computeEmptyInputSkipIds({ level: [made, pro], nodes, edges, nodeStates: states, deadIds: gated })])
    }
    const wires = [...onMade, spoken]
    expect(leftOut(wires, ended).has("made")).toBe(true)
    const afterwards: Record<string, NodeExecutionState> = { ...ended, made: { status: "skipped", skipReason: "empty_input" } }
    expect(leftOut(wires, afterwards).has("v")).toBe(false)
    expect(leftOut(onMade, afterwards).has("v")).toBe(true)

    const [fromPicture, fromText] = [STATIC_CREDIT_COSTS["bytedance-pro:5s:480p"]!, STATIC_CREDIT_COSTS["bytedance-pro:5s:720p"]!]
    expect(reservedForVideo(nodes, wires, "v", afterwards)).toEqual([fromText])
    const [whole, withoutVideo] = [await listed(nodes, wires, {}), await listed([source, made, words], onMade.slice(0, 1), {})]
    expect([whole.from - withoutVideo.from, whole.upTo - withoutVideo.upTo]).toEqual([fromPicture, fromPicture])
  })
})
