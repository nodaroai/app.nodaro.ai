// @test-units-by-name names the nodes whose outputs run the ones after them
// @test-watches backend/src/services/workflow-engine/__tests__/fixtures/run-count-server-answers.json
/**
 * How often each node of a graph runs in one run of it (`serverRunsOf`), held to
 * the server's own plan of that run: the runs the orchestrator makes, once each
 * node before has run (`server-run-plan.ts`). First over random graphs, then for
 * one canvas after another.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

import { ANSWERED, answerOfRun, randomRunGraph, someOf } from "../../../../../packages/render-rules/fixtures/run-count-graphs.js"
import { seeded, type StartGraph, type StartGraphNode, type StartGraphWire } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"
import { resolveNodeInputs } from "../input-resolver.js"
import type { NodeOutput } from "../types.js"
import { serverRunsOf } from "../video-run-start.js"
import review from "./fixtures/edit-plan-review.json"
import { ONE_RUN, picture } from "./one-run-outputs.js"
import { countedAndMade, loaded, pickingOfFound, statesOf } from "./server-run-plan.js"

const GRAPHS = 3000

const idsOf = ({ nodes }: Pick<StartGraph, "nodes">) => nodes.map((n) => n.id)

/** Whether what a list step keeps goes by what its items hold: it may keep fewer than went in. */
const goesByValue = ({ type, data }: StartGraphNode): boolean => {
  const { conditions, deduplicate, config } = data as { conditions?: unknown; deduplicate?: unknown; config?: { mode?: string } }
  return type === "deduplicate" || conditions !== undefined || deduplicate === true || config?.mode === "predicate" || config?.mode === "named-key"
}
/** The nodes behind such a step: a price counts as many of their runs as there can be. */
const behindOne = ({ nodes, wires }: StartGraph): ReadonlySet<string> => {
  const behind = new Set([...nodes.filter(goesByValue).map((n) => n.id), ...pickingOfFound({ nodes, wires })])
  // The set grows while it is walked. A Group hands on what its members do.
  for (const id of behind) {
    for (const { source, target } of wires) if (source === id) behind.add(target)
    const group = nodes.find((n) => n.id === id)?.parentId
    if (group) behind.add(group)
  }
  return behind
}

describe("over random graphs, a node is counted for the runs the server makes of it", () => {
  /** What a price is asked for: a run of the whole graph, of some of its nodes, of one alone. */
  const SETS: Readonly<Record<string, (graph: StartGraph, seed: number) => ReadonlyArray<readonly string[]>>> = {
    "of every node": (graph) => [idsOf(graph)],
    "of some nodes, beside what the others hold": (graph, seed) => [someOf(graph, seed)],
    "of one node alone": (graph) => idsOf(graph).map((id) => [id]),
  }

  it.each(Object.keys(SETS))("in a run %s", (set) => {
    const apart: string[] = []
    let closed = 0
    let atMost = 0
    for (let seed = 1; seed <= GRAPHS; seed++) {
      const graph = randomRunGraph(seed)
      const behind = behindOne(graph)
      for (const rerunIds of SETS[set]!(graph, seed)) {
        for (const { id, type, counted, open, made } of countedAndMade(graph, new Set(rerunIds))) {
          if (!open) closed++
          if (open || counted === made) continue
          if (counted > made && behind.has(id)) {
            atMost++
            continue
          }
          apart.push(`seed ${seed}, ${id} ${type}: ${counted} counted, ${made} made`)
        }
      }
    }
    expect(apart.length ? [apart.length, ...apart.slice(0, 60)] : []).toEqual([])
    expect(closed).toBeGreaterThan(GRAPHS)
    // Counted at the most there can be, and seldom: only where a list step keeps fewer.
    expect(atMost).toBeLessThan(closed / 20)
  })
})

type Data = Record<string, unknown>
const node = (id: string, type: string, data: Data = {}, parentId?: string): StartGraphNode => ({ id, type, data, ...(parentId && { parentId }) })
/** A List, its columns `c1`, `c2`, … side by side: a cell per row, "" where one is blank. */
const list = (id: string, ...columns: ReadonlyArray<readonly string[]>): StartGraphNode =>
  node(id, "list", { columns: columns.map((_, i) => ({ handleId: `c${i + 1}`, type: "text" })), rows: columns[0]!.map((_, row) => columns.map((cells) => cells[row] ?? "")) })
const rows = (count: number) => Array.from({ length: count }, (_, i) => `row ${i + 1}`)
/** `node.output -> node.input`; no output named: the node's own. */
const wire = (drawn: string, data?: Data): StartGraphWire => {
  const [source, sourceHandle = null] = drawn.split(" -> ")[0]!.split(".") as [string, string?]
  const [target, targetHandle = null] = drawn.split(" -> ")[1]!.split(".") as [string, string?]
  return { id: drawn, source, sourceHandle, target, targetHandle, ...(data && { data }) }
}
const EACH: Data = { outputMode: "each" }

interface Canvas {
  readonly nodes: readonly StartGraphNode[]
  readonly wires: readonly StartGraphWire[]
  /** How often the server runs each of these nodes. */
  readonly runs: Readonly<Record<string, number>>
  /** The nodes that run. Else all. */
  readonly rerunIds?: readonly string[]
  /** What one run of a node leaves, where it is not what `one-run-outputs.ts` says. */
  readonly outputs?: Readonly<Record<string, NodeOutput>>
}

const IMAGE = node("image", "generate-image")
const CAPTIONS = node("captions", "add-captions")
const BATCH = { generatedImageUrl: picture(1), generatedResults: [1, 2, 3].map((i) => ({ url: picture(i) })), __listResults: [1, 2, 3].map(picture) }
/** A clips plan of four clips, as its reviewer left it. */
const reviewed = (name: "twoKept" | "noneKept") => node("plan", "edit-plan", review.cases[name].plan.data)
const CLIPS = [1, 2, 3, 4].map((i) => ({ version: 1, segments: [{ sourceId: "s", inMs: 0, outMs: i * 1000 }] }))

/** Five pictures, one of each row of a List. */
const FIVE_PICTURES = [list("list", rows(5)), IMAGE]
const INTO_FIVE = [wire("list.c1 -> image.prompt")]

const CANVASES: Readonly<Record<string, Canvas>> = {
  "a step after a step after a List": {
    nodes: [list("list", rows(4)), IMAGE, node("video", "image-to-video"), node("cut", "trim-video")],
    wires: [wire("list.c1 -> image.prompt"), wire("image -> video.image", EACH), wire("video -> cut.in", EACH)],
    runs: { image: 4, video: 4, cut: 4 },
  },
  "a step on a wire that hands on the last result": {
    nodes: [list("list", rows(4)), IMAGE, node("video", "image-to-video")],
    wires: [wire("list.c1 -> image.prompt"), wire("image -> video.image")],
    runs: { image: 4, video: 1 },
  },
  "a List with a blank row": { nodes: [list("list", ["a", "", "c", "d"]), IMAGE], wires: [wire("list.c1 -> image.prompt")], runs: { image: 3 } },
  "a List with one filled row": { nodes: [list("list", ["", "b", ""]), IMAGE], wires: [wire("list.c1 -> image.prompt")], runs: { image: 1 } },
  "a wire from a List's second column": { nodes: [list("list", rows(4), ["a", "", "c", ""]), IMAGE], wires: [wire("list.c2 -> image.prompt")], runs: { image: 2 } },
  "a column that another List fills": {
    nodes: [list("from", rows(5)), list("list", [""]), IMAGE], wires: [wire("from.c1 -> list.c1_in"), wire("list.c1 -> image.prompt")], runs: { image: 5 },
  },
  "a column that a step fills, once per item": {
    nodes: [list("from", rows(3)), IMAGE, list("list", [""]), node("video", "image-to-video")],
    wires: [wire("from.c1 -> image.prompt"), wire("image -> list.c1_in"), wire("list.c1 -> video.image")],
    runs: { image: 3, video: 3 },
  },
  "a List of one row, wired before a longer one": {
    nodes: [list("one", ["a"]), list("four", rows(4)), IMAGE], wires: [wire("one.c1 -> image.negative"), wire("four.c1 -> image.prompt")], runs: { image: 4 },
  },
  "a List of two rows, wired before a longer one": {
    nodes: [list("two", rows(2)), list("four", rows(4)), IMAGE], wires: [wire("two.c1 -> image.negative"), wire("four.c1 -> image.prompt")], runs: { image: 4 },
  },
  "two columns of a List, blank in other rows": {
    nodes: [list("list", ["a", "", "c", ""], ["", "b", "c", ""]), IMAGE], wires: [wire("list.c1 -> image.prompt"), wire("list.c2 -> image.negative")], runs: { image: 3 },
  },
  "a Repeat on each item": {
    nodes: [list("list", rows(3)), node("image", "generate-image", { repeatCount: 2 }), node("video", "image-to-video")],
    wires: [wire("list.c1 -> image.prompt"), wire("image -> video.image", EACH)],
    runs: { image: 6, video: 6 },
  },
  "several models, each once": {
    nodes: [node("image", "generate-image", { providers: ["nano-banana", "seedream"], repeatCount: 2 }), node("video", "image-to-video")],
    wires: [wire("image -> video.image", EACH)],
    runs: { image: 4, video: 4 },
  },
  "several models behind a List, the first alone": {
    nodes: [list("list", rows(3)), node("image", "generate-image", { providers: ["nano-banana", "seedream"] }), node("video", "image-to-video")],
    wires: [wire("list.c1 -> image.prompt"), wire("image -> video.image", EACH)],
    runs: { image: 3, video: 3 },
  },
  "a Text Prompt that a List fills in": {
    nodes: [list("list", rows(3)), node("text", "text-prompt", { text: "a fox" }), IMAGE], wires: [wire("list.c1 -> text.variables"), wire("text -> image.prompt")], runs: { image: 3 },
  },
  // Variables names the values of the words of a node: only a Text is written once per row of it.
  "a List on a Router's variables": {
    nodes: [list("list", rows(3)), node("router", "router", { routes: [{ id: "a", active: true }] })], wires: [wire("list.c1 -> router.variables")], runs: { router: 1 },
  },
  "a List on a node that gathers its lists": {
    nodes: [list("list", rows(3)), node("filter", "filter-list"), node("best", "reduce")], wires: [wire("list.c1 -> filter.in"), wire("list.c1 -> best.in")], runs: { filter: 1, best: 1 },
  },
  // It joins the rows into one text, so there is one text to run on.
  "Combine Text over a List, and a step on each of its texts": {
    nodes: [list("list", rows(3)), node("text", "combine-text"), IMAGE], wires: [wire("list.c1 -> text.in"), wire("text -> image.prompt", EACH)], runs: { text: 1, image: 1 },
  },
  "a clips plan, its cameras switched per clip": {
    nodes: [node("plan", "edit-plan", { mode: "clips", count: 4 }), node("cameras", "camera-switch"), node("render", "apply-edl"), node("notes", "combine-text")],
    wires: [wire("plan.edl -> cameras.edl"), wire("cameras.edl -> render.edl"), wire("cameras.transcript -> notes.in", EACH)],
    outputs: { plan: { json: CLIPS, listResults: CLIPS.map((clip) => JSON.stringify(clip)) } },
    runs: { cameras: 4, render: 4, notes: 1 },
  },
  "a clips plan of which two clips are kept": { nodes: [reviewed("twoKept"), node("render", "apply-edl")], wires: [wire("plan.edl -> render.edl")], rerunIds: ["render"], runs: { render: 2 } },
  "a split picture's layers, over every picture": {
    nodes: [list("list", rows(2)), node("split", "split-into-layers", { maxLayers: 2 }), node("layer", "modify-image"), node("data", "llm-chat"), node("base", "modify-image")],
    wires: [wire("list.c1 -> split.image"), wire("split.layers -> layer.image"), wire("split.layerData -> data.prompt", EACH), wire("split.base -> base.image", EACH)],
    runs: { split: 2, layer: 4, data: 4, base: 2 },
  },
  "a Trailer's formats and a Clip Pack's clips": {
    nodes: [node("trailer", "episode-trailer", { formats: ["9:16", "1:1"] }), CAPTIONS, node("pack", "clip-pack", { count: 2 }), node("cut", "trim-video")],
    wires: [wire("trailer.media -> captions.in"), wire("pack.clips -> cut.in")],
    runs: { trailer: 1, captions: 2, pack: 1, cut: 2 },
  },
  "a search's posts, and some of them": {
    nodes: [node("search", "social-search", { pickTop: 2 }), node("all", "llm-chat"), node("some", "llm-chat"), node("joined", "combine-text")],
    wires: [wire("search.text -> joined.in", EACH), wire("search.text -> all.prompt", EACH), wire("search.text -> some.prompt", { ...EACH, rangeFrom: "2" })],
    runs: { search: 1, all: 2, some: 1, joined: 1 },
  },
  // Each of its members is one of the group's items.
  "a Group on Each": {
    nodes: [node("group", "group"), node("a", "upload-image", { url: picture(1) }, "group"), node("b", "upload-image", { url: picture(2) }, "group"), node("video", "image-to-video")],
    wires: [wire("group.out-image -> video.image", EACH)],
    runs: { video: 2 },
  },
  "a step left out of the run, with the batch it holds": {
    nodes: [node("image", "generate-image", BATCH), node("video", "image-to-video")], wires: [wire("image -> video.image", EACH)], rerunIds: ["video"], runs: { video: 3 },
  },
  "a step left out of the run, behind a List, with nothing held": {
    nodes: [list("list", rows(3)), IMAGE, node("video", "image-to-video")], wires: [wire("list.c1 -> image.prompt"), wire("image -> video.image", EACH)], rerunIds: ["video"], runs: { video: 1 },
  },
  "a step that runs again, once, over the batch it holds": {
    nodes: [node("image", "generate-image", BATCH), node("video", "image-to-video")], wires: [wire("image -> video.image", EACH)], runs: { image: 1, video: 1 },
  },
  "a step that is frozen, with the batch it holds": {
    nodes: [node("image", "generate-image", { ...BATCH, skipped: true }), node("video", "image-to-video")], wires: [wire("image -> video.image", EACH)], runs: { video: 3 },
  },
  "a sorted list that held fewer items": {
    nodes: [...FIVE_PICTURES, node("sort", "sort-list", { listResults: ["a", "b"], __listResults: ["a", "b"] }), node("after", "generate-image")],
    wires: [...INTO_FIVE, wire("image -> sort.in", { outputMode: "all" }), wire("sort -> after.references")],
    runs: { image: 5, sort: 1, after: 5 },
  },
  "a list step that never ran, by what is wired to it": {
    nodes: [...FIVE_PICTURES, node("filter", "filter-list"), node("after", "generate-image")],
    wires: [...INTO_FIVE, wire("image -> filter.in"), wire("filter -> after.references")],
    runs: { after: 5 },
  },
  "lists merged, one after the other": {
    nodes: [...FIVE_PICTURES, node("again", "generate-image", { repeatCount: 2 }), node("merge", "merge-lists"), node("after", "generate-image")],
    wires: [...INTO_FIVE, wire("image -> merge.in"), wire("again -> merge.in"), wire("merge -> after.references")],
    runs: { after: 7 },
  },
  "lists merged, side by side": {
    nodes: [...FIVE_PICTURES, node("again", "generate-image", { repeatCount: 2 }), node("merge", "merge-lists", { mode: "zip" }), node("after", "generate-image")],
    wires: [...INTO_FIVE, wire("image -> merge.in"), wire("again -> merge.in"), wire("merge -> after.references")],
    runs: { after: 5 },
  },
  "the items a Selector picks, and the rest": {
    nodes: [...FIVE_PICTURES, node("select", "selector", { config: { mode: "list", listExpression: "1,1,4..last" }, pickedResults: ["a"], restResults: ["b"] }), node("some", "generate-image"), node("rest", "generate-image")],
    wires: [...INTO_FIVE, wire("image -> select.in"), wire("select.picked -> some.references"), wire("select.rest -> rest.references")],
    runs: { some: 3, rest: 2 },
  },
  // It takes in every row, as it would of a List that another node fills.
  "a list step that takes in a List with cells of its own": {
    nodes: [list("list", rows(4)), node("sort", "sort-list"), IMAGE], wires: [wire("list.c1 -> sort.in"), wire("sort -> image.prompt")], runs: { image: 4 },
  },
  "list steps one after another, behind a List that hands on what it is wired to": {
    nodes: [...FIVE_PICTURES, list("pass", [""]), node("sort", "sort-list"), node("merge", "merge-lists"), node("after", "generate-image")],
    wires: [...INTO_FIVE, wire("image -> pass.in"), wire("pass.c1 -> sort.in"), wire("sort -> merge.in"), wire("merge -> after.references")],
    runs: { after: 5 },
  },
  // It takes in every picture that the step holds, as it does when the step runs with it.
  "a list step behind a step left out of the run": {
    nodes: [node("image", "generate-image", BATCH), node("sort", "sort-list"), node("after", "generate-image")], wires: [wire("image -> sort.in"), wire("sort -> after.references")], rerunIds: ["sort", "after"], runs: { after: 3 },
  },
  // The transcript of its edit is one, however many clips it holds.
  "the JSON of a render left out of the run": {
    nodes: [node("render", "apply-edl", { generatedResults: [1, 2, 3].map((i) => ({ url: `https://cdn.example.com/${i}.mp4` })), generatedVideoUrl: "https://cdn.example.com/1.mp4", generatedJson: { words: [] } }), IMAGE],
    wires: [wire("render.json -> image.prompt", EACH)], rerunIds: ["image"], runs: { image: 1 },
  },
  "the parts of a recording, by its length": {
    nodes: [node("take", "upload-video", { url: "https://cdn.example.com/1.mp4", duration: 23 }), node("split", "split-media", { chunkDuration: 5 }), node("trim", "trim-video")],
    wires: [wire("take.video -> split.video"), wire("split.video -> trim.in", EACH)],
    runs: { split: 1, trim: 5 },
    outputs: { split: { videoUrls: [1, 2, 3, 4, 5].map((i) => `https://cdn.example.com/${i}.mp4`) } },
  },
  "the parts of several clips joined into one": {
    nodes: [list("list", rows(4)), node("clip", "generate-video", { duration: 5, prompt: "a fox" }), node("join", "combine-videos"), node("split", "split-media", { chunkDuration: 6 }), node("trim", "trim-video")],
    wires: [wire("list.c1 -> clip.prompt"), wire("clip -> join.in", { outputMode: "all" }), wire("join -> split.video"), wire("split.video -> trim.in", EACH)],
    runs: { clip: 4, join: 1, trim: 4 },
    outputs: { split: { videoUrls: [1, 2, 3, 4].map((i) => `https://cdn.example.com/${i}.mp4`) } },
  },
  "a ring of list steps": {
    nodes: [...FIVE_PICTURES, node("a", "merge-lists"), node("b", "sort-list"), node("after", "generate-image")],
    wires: [...INTO_FIVE, wire("image -> a.in"), wire("b -> a.in"), wire("a -> b.in"), wire("a -> after.references")],
    runs: { after: 5 },
  },
  "a ring behind a List": {
    nodes: [list("list", rows(3)), node("a", "modify-image"), node("b", "modify-image")],
    wires: [wire("list.c1 -> a.image"), wire("a -> b.image", EACH), wire("b -> a.references", EACH)],
    runs: { a: 3, b: 3 },
  },
}

/** What one run leaves of each node of a canvas. */
const outputsIn = ({ nodes, outputs }: Pick<Canvas, "nodes" | "outputs">) => ({ ...Object.fromEntries(nodes.flatMap(({ id, type }) => (ONE_RUN.has(type) ? [[id, ONE_RUN.get(type)!.output]] : []))), ...outputs })

describe("canvas by canvas, a node is counted for the runs the server makes of it", () => {
  it.each(Object.entries(CANVASES))("%s", (_, canvas) => {
    const counts = countedAndMade({ ...canvas, made: {}, outputs: outputsIn(canvas) }, new Set(canvas.rerunIds ?? idsOf(canvas)))
    const asked = counts.filter(({ id }) => Object.hasOwn(canvas.runs, id))
    const read = (value: (count: (typeof counts)[number]) => number | boolean) => Object.fromEntries(asked.map((count) => [count.id, value(count)]))
    expect({ counted: read(({ counted }) => counted), made: read(({ made }) => made) }).toEqual({ counted: canvas.runs, made: canvas.runs })
    expect(asked.filter(({ open }) => open)).toEqual([])
  })
})

describe("a list that nothing counts before the run", () => {
  const counted = (nodes: readonly StartGraphNode[], wires: readonly StartGraphWire[], rerunIds: readonly string[] = nodes.map((n) => n.id)) =>
    serverRunsOf(nodes, wires, new Set(rerunIds)).nodeRuns("image")
  const onEach = (output: string) => [wire(`${output} -> image.prompt`, EACH)]
  /** A node that holds three items of its last run, and its output that lists them. */
  const LISTING: ReadonlyArray<readonly [string, StartGraphNode, string]> = [
    ["what a Split Text finds", node("from", "split-text", { splitResults: ["a", "b", "c"] }), "from"],
    ["what a filter keeps", node("from", "filter-list", { listResults: ["a", "b", "c"] }), "from"],
    ["what an Extract Field finds", node("from", "extract-field", { outputType: "list", __listResults: ["a", "b", "c"] }), "from"],
    ["the chapters a recording has", node("from", "episode-chapters", { generatedJson: [{ title: "a" }, { title: "b" }, { title: "c" }] }), "from.json"],
    ["the clips of a UGC video", node("from", "ugc-clips", { __listResults: ["a", "b", "c"] }), "from.clips"],
    ["the records a scrape finds", node("from", "web-scrape", { generatedJson: [{ a: 1 }, { a: 2 }, { a: 3 }] }), "from.json"],
  ]
  /** A node that writes its items anew. */
  const WRITING: typeof LISTING = [
    ["Generate Text's items", node("from", "llm-chat", { generatedText: "a\n===NEXT===\nb\n===NEXT===\nc" }), "from.items"],
    ["a script's scenes", node("from", "generate-script", { generatedScript: { scenes: ["a", "b", "c"].map((imagePrompt) => ({ imagePrompt })) } }), "from.images"],
  ]
  const empty = ({ data: { outputType }, ...source }: StartGraphNode): StartGraphNode => ({ ...source, data: outputType === undefined ? {} : { outputType } })

  it.each(LISTING)("%s: as many as it found last time at least, one where it never ran", (_, source, output) => {
    expect(counted([source, IMAGE], onEach(output))).toEqual({ count: 3, open: true })
    expect(counted([empty(source), IMAGE], onEach(output))).toEqual({ count: 1, open: true })
  })

  it.each(WRITING)("%s: one at least, whatever it wrote last time", (_, source, output) => {
    for (const from of [source, empty(source)]) expect(counted([from, IMAGE], onEach(output))).toEqual({ count: 1, open: true })
  })

  it.each([...LISTING, ...WRITING])("%s: as many as it holds, where it is left out of the run", (_, source, output) => {
    expect(counted([source, IMAGE], onEach(output), ["image"])).toEqual({ count: 3, open: false })
    expect(counted([empty(source), IMAGE], onEach(output), ["image"])).toEqual({ count: 1, open: false })
  })

  const PICTURES = [list("list", rows(5)), node("before", "generate-image")]
  const FILTER: Data = { conditions: [{ id: "1", field: "", operator: "contains", value: "fox" }], listResults: ["a", "b"] }
  it.each<[string, StartGraphNode, string]>([
    ["a Filter List with a condition", node("from", "filter-list", FILTER), "from"],
    ["Deduplicate", node("from", "deduplicate"), "from"],
    ["Merge Lists without duplicates", node("from", "merge-lists", { deduplicate: true }), "from"],
    ["a Selector of all that fit", node("from", "selector", { config: { mode: "predicate", predicateMatch: "all" } }), "from.picked"],
  ])("%s keeps as many as went in at the most", (_, step, output) => {
    const counts = (into: string) => counted([...PICTURES, node("text", "llm-chat"), step, IMAGE], [wire("list.c1 -> before.prompt"), wire(into), ...onEach(output)])
    expect(counts("before -> from.in")).toEqual({ count: 5, open: false })
    // How many go in is not known: as many as it holds.
    expect(counts("text.items -> from.in")).toEqual({ count: Array.isArray(step.data.listResults) ? 2 : 1, open: true })
  })

  it("fills a List that holds rows from the last run: as many as those, since it may bring none", () => {
    const render = node("render", "apply-edl")
    const nodes = [render, list("list", rows(2)), IMAGE]
    const wires = [wire("render.json -> list.c1_in"), wire("list.c1 -> image.prompt")]
    expect(counted(nodes, wires)).toEqual({ count: 2, open: true })
    expect(countedAndMade({ nodes, wires, made: {}, outputs: { render: { videoUrl: "https://cdn.example.com/1.mp4" } } }).at(-1)).toMatchObject({ counted: 2, made: 2 })
    expect(counted([render, list("list", rows(1)), IMAGE], wires)).toEqual({ count: 1, open: false })
  })

  it("the pictures of the posts a scrape finds, in a List: a row each, so as many as it found last time", () => {
    const wires = [wire("from.image -> list.c1_in"), wire("list.c1 -> image.references")]
    const post = (i: number) => ({ images: [picture(i)] })
    for (const [found, count] of [[undefined, 1], [[post(1), post(2)], 2]] as const) {
      const nodes = [node("from", "instagram-scrape", { ...(found && { generatedJson: found }) }), list("list", [""]), IMAGE]
      expect(counted(nodes, wires)).toEqual({ count, open: true })
      expect(counted(nodes, wires, ["image"])).toEqual({ count, open: false })
    }
  })

  it("fills a List: as many as the List has rows", () => {
    const nodes = [node("from", "llm-chat"), list("list", rows(8)), IMAGE]
    expect(counted(nodes, [wire("from.items -> list.c1_in"), wire("list.c1 -> image.prompt")])).toEqual({ count: 8, open: true })
  })

  it("beside a List: as many as that has rows, the blank ones too, since it may have a value in each", () => {
    const nodes = [node("from", "llm-chat"), list("list", ["a", "", "", "", "e"], rows(5)), IMAGE]
    expect(counted(nodes, [wire("from.items -> image.prompt", EACH), wire("list.c1 -> image.negative")])).toEqual({ count: 5, open: true })
    expect(counted(nodes, [wire("from.items -> image.prompt", EACH), wire("list.c1 -> image.negative", { rangeTo: "3" })])).toEqual({ count: 3, open: true })
  })
})

describe("a step that cuts the clips of a plan which keeps none does not run", () => {
  const RENDER = node("render", "apply-edl")
  const runsIn = (nodes: readonly StartGraphNode[], drawn: readonly StartGraphWire[], rerunIds: readonly string[]) => {
    const { nodeRuns } = serverRunsOf(nodes, drawn, new Set(rerunIds))
    return Object.fromEntries(rerunIds.map((id) => [id, nodeRuns(id)!.count]))
  }
  const plan = reviewed("noneKept")

  it("nor does what runs once per clip of it", () => {
    const wires = [wire("plan.edl -> render.edl"), wire("render.media -> captions.in", EACH)]
    expect(runsIn([plan, RENDER, CAPTIONS], wires, ["render", "captions"])).toEqual({ render: 0, captions: 0 })
  })

  it("whatever another list brings it, wired before or after", () => {
    const wires = [wire("list.c1 -> render.transcript"), wire("plan.edl -> render.edl")]
    for (const drawn of [wires, [...wires].reverse()]) expect(runsIn([plan, list("list", rows(5)), RENDER], drawn, ["render"])).toEqual({ render: 0 })
  })

  it("but one that takes the plan as a text runs, once", () => {
    const canvas: Canvas = { nodes: [plan, node("text", "combine-text")], wires: [wire("plan.edl -> text.in")], runs: { text: 1 } }
    const [text] = countedAndMade({ ...canvas, made: {} }, new Set(["text"]))
    expect(text).toMatchObject({ counted: 1, made: 1 })
  })
})

/** The editor's test holds its own count of a server run to the same answers (run-counter-parity.test.ts). */
describe("the counts that the editor's test expects of a server run", () => {
  it("are those of the server", () => {
    const FILE = join(__dirname, "fixtures/run-count-server-answers.json")
    const answers = Array.from({ length: ANSWERED }, (_, i) => {
      const graph = randomRunGraph(i + 1)
      return [idsOf(graph), someOf(graph, i + 1)].map((ids) => answerOfRun(serverRunsOf(graph.nodes, graph.wires, new Set(ids)), idsOf(graph))).join(" | ")
    })
    if (process.env.UPDATE_RUN_COUNT_ANSWERS === "1") return writeFileSync(FILE, `${JSON.stringify(answers, null, 1)}\n`)
    expect(answers, "write them again with UPDATE_RUN_COUNT_ANSWERS=1").toEqual(JSON.parse(readFileSync(FILE, "utf8")))
  })
})

describe("a Bundle is counted for the items the server hands on over it", () => {
  /** The lists that a run hands each of these nodes. */
  const TAKES: Readonly<Record<string, "imageUrls" | "videoUrls" | "audioUrls">> = { "image-collage": "imageUrls", "combine-videos": "videoUrls", "combine-audio": "audioUrls", "mix-audio": "audioUrls" }
  const BUNDLE: Data = { outputMode: "all" }

  /** The items a price counts on the last wire of a graph, and those a run hands on over it. */
  function bundled(graph: StartGraph & { readonly outputs?: Readonly<Record<string, NodeOutput>> }, rerunIds: ReadonlySet<string>) {
    const drawn = graph.wires.at(-1)!
    const server = loaded(graph)
    const target = server.nodes.find((n) => n.id === drawn.target)!
    const inputs = resolveNodeInputs(target, server.edges, statesOf(graph, server, rerunIds), server.nodes) as unknown as Record<string, unknown>
    const handed = inputs[TAKES[target.type]!]
    return { counted: serverRunsOf(graph.nodes, graph.wires, rerunIds).itemsOnWire(drawn), made: Array.isArray(handed) ? handed.length : 0 }
  }

  const COLLAGE = node("all", "image-collage")
  const perRow = [list("list", rows(3)), IMAGE, COLLAGE]
  const BUNDLES: ReadonlyArray<readonly [string, readonly StartGraphNode[], readonly StartGraphWire[], number]> = [
    ["the pictures of a step that ran once per item", perRow, [wire("list.c1 -> image.prompt"), wire("image -> all.in", BUNDLE)], 3],
    ["a range of them", perRow, [wire("list.c1 -> image.prompt"), wire("image -> all.in", { ...BUNDLE, rangeFrom: "2", rangeTo: "3" })], 2],
    ["its one result, on any other wire", perRow, [wire("list.c1 -> image.prompt"), wire("image -> all.in")], 1],
    ["the pictures of a step repeated for each item", [list("list", rows(3)), node("image", "generate-image", { repeatCount: 2 }), COLLAGE], [wire("list.c1 -> image.prompt"), wire("image -> all.in", BUNDLE)], 6],
    ["the layers of every picture split", [list("list", rows(3)), node("split", "split-into-layers", { maxLayers: 2 }), COLLAGE], [wire("list.c1 -> split.image"), wire("split.layers -> all.in", BUNDLE)], 6],
    ["the clips of a Clip Pack", [node("pack", "clip-pack", { count: 2 }), node("all", "combine-videos")], [wire("pack.clips -> all.in", BUNDLE)], 2],
    ["the rows of a List that have a value", [list("list", [picture(1), "", picture(3)]), COLLAGE], [wire("list.c1 -> all.in", BUNDLE)], 2],
    [
      "the pictures of a step behind a Teleport pair",
      [...perRow, node("send", "teleport-send", { teleportId: "t" }), node("receive", "teleport-receive", { sourceTeleportId: "t", teleportId: "t" })],
      [wire("list.c1 -> image.prompt"), wire("image -> send.in"), wire("send.out -> receive.in"), wire("receive.out -> all.in", BUNDLE)], 3,
    ],
  ]

  it.each(BUNDLES)("%s", (_, nodes, wires, items) => {
    expect(bundled({ nodes, wires, made: {}, outputs: outputsIn({ nodes }) }, new Set(nodes.map((n) => n.id)))).toEqual({ counted: items, made: items })
  })

  it("the batch that a step left out of the run holds", () => {
    const graph: StartGraph = { nodes: [node("image", "generate-image", BATCH), COLLAGE], wires: [wire("image -> all.in", BUNDLE)], made: {} }
    expect(bundled(graph, new Set(["all"]))).toEqual({ counted: 3, made: 3 })
  })

  it(`over ${GRAPHS} random graphs, every list that the graph counts`, () => {
    const INTO = { picture: "image-collage", clip: "combine-videos", sound: "combine-audio" } as const
    const apart: string[] = []
    let several = 0
    for (let seed = 1; seed <= GRAPHS; seed++) {
      const { nodes, wires, made, pips } = randomRunGraph(seed)
      const random = seeded(seed)
      for (const { id, pip, medium } of pips) {
        if (medium === "words" || medium === "json") continue
        const range = random() < 0.3 ? { rangeFrom: "2" } : {}
        const into = (target: string, data: Data): StartGraphWire => ({ id: target, source: id, sourceHandle: pip, target, targetHandle: "in", data: { ...data, ...range } })
        // The parts of a Split into Chunks are tracks of a mix, and nothing that another node gathers.
        const gathers = nodes.find((n) => n.id === id)?.type === "split-media" ? "mix-audio" : INTO[medium]
        const graph = { nodes: [...nodes, node("each", "llm-chat"), node("all", gathers)], wires: [...wires, into("each", EACH), into("all", BUNDLE)], made }
        const rerunIds = new Set(idsOf(graph).filter(() => random() < 0.7))
        if (serverRunsOf(graph.nodes, graph.wires, rerunIds).nodeRuns("each")!.open) continue
        const { counted, made: handed } = bundled(graph, rerunIds)
        if (handed > 1) several++
        const atMost = counted > handed && behindOne(graph).has("all")
        if (counted !== Math.max(1, handed) && !atMost) apart.push(`seed ${seed}, ${id}.${pip}: ${counted} counted, ${handed} handed on`)
      }
    }
    expect(apart.length ? [apart.length, ...apart.slice(0, 60)] : []).toEqual([])
    expect(several).toBeGreaterThan(GRAPHS / 10)
  })
})
