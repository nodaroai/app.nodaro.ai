// @test-watches backend/src/services/workflow-engine/__tests__/fixtures/video-start-server-answers.json backend/src/services/workflow-engine/__tests__/fixtures/video-frames-with-references-server-answers.json
// @test-units-by-name names the nodes whose pictures it wires into a Generate Video node
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it, vi } from "vitest"

import {
  bypassTeleports,
  isTeleportNodeType,
  nodeFanOut,
  quotesFramesWithReferences,
  SERVER_READING,
  runsCounted,
  videoRunStarts,
  type EstimateGraphEdge,
  type VideoRunStart,
  type VideoStartGraphNode,
} from "@nodaro/render-rules"
import { FRAME_REFS_PRICE_PART, VIDEO_GEN_PROVIDERS } from "@nodaro/shared/models"
import { IMAGE_PRODUCER_TYPES, withWiredSettings } from "@nodaro/shared/nodes"
import { decodeProviderItem, planFanOut } from "@nodaro/shared/workflow"

import { START_CASES } from "../../../../../packages/render-rules/fixtures/video-start-cases.js"
import { randomChain } from "../../../../../packages/render-rules/fixtures/video-start-chains.js"
import { layersIntoVideo, WAYS_TO_A_VIDEO, type WayToAVideo } from "../../../../../packages/render-rules/fixtures/video-start-layers.js"
import {
  answerOf,
  DEAREST_FIRST,
  namesOf,
  noDearer,
  randomStartGraph,
  VIDEO_ID,
  type NamedDifferences,
  type QuotedRuns,
  type RunsOfVideo,
  type StartGraph,
} from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"
import { FRAMES_WITH_REFERENCES_CASES, OLDER_FRAMES_WITH_REFERENCES_CASES } from "../../../../../packages/render-rules/fixtures/video-frames-with-references-cases.js"
import { ODD_VALUE_CASES } from "../../../../../packages/render-rules/fixtures/video-start-odd-values.js"
import { CreditsService, getNodeModelIdentifier, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../../../ee/billing/credits.js"
import { resolveFanOutIterationInputs } from "../../../workers/fan-out-inputs.js"
import { assembleFanOutResult } from "../../../workers/fan-out-result.js"
import { runsInALevel } from "../execution-graph.js"
import { executeTeleporterPassthrough } from "../inline-executor.js"
import { getListFanOutForNode, resolveNodeInputs } from "../input-resolver.js"
import { extractSavedNodeOutput, fanOutIterationValue, heldOutputOf } from "../output-extractor.js"
import { buildPayload } from "../payload-builder.js"
import { seededFromSavedData } from "../saved-data.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "../types.js"
import { serverRunsOf, serverVideoRunsOf, videoRunStartsOf } from "../video-run-start.js"

const PICTURE = "https://cdn.example.com/a.png"
const NONE: ReadonlySet<string> = new Set()
const RUNS: ReadonlySet<string> = new Set(["pic", "video"])
const node = (id: string, type: string, data: Record<string, unknown> = {}, parentId?: string): VideoStartGraphNode => ({ id, type, data, ...(parentId && { parentId }) })
const wire = (source: string, target: string, targetHandle: string | null, sourceHandle: string | null = null): EstimateGraphEdge => ({ source, target, sourceHandle, targetHandle })

/**
 * The rule itself, by the server's readings, then held to the requests the
 * server builds. Held to both engines' own routing by
 * generate-video-quote-lane.test.ts and video-frame-quote-parity.test.ts
 * (server) and video-run-start-parity.test.ts and
 * video-frame-quote-parity.test.ts (editor).
 */
describe("what a Generate Video run starts from, by the input its pictures land on", () => {
  /** One upload holding a picture per input named. */
  const startOf = (...handles: Array<string | null>) => videoRunStartsOf(
    handles.map((_, i) => node(`up${i}`, "upload-image", { url: PICTURE })),
    handles.map((handle, i) => wire(`up${i}`, "video", handle, "image")),
    NONE,
  )("video")

  it("a picture on a frame input, or on its older id, is a frame, whatever else is wired", () => {
    for (const handle of ["startFrame", "endFrame", "image"]) {
      expect(startOf(handle), handle).toBe("frame")
      expect(startOf("imageReferences", "videoReferences", handle), handle).toBe("frame")
    }
  })

  it("a reference image alone is images", () => {
    for (const handle of ["imageReferences", "references"]) expect(startOf(handle, "videoReferences"), handle).toBe("images")
  })

  it("on Assets, or on the prompt, a picture is the start frame and an entity's portrait a reference image", () => {
    for (const handle of ["assets", "prompt", null]) {
      expect(startOf(handle), String(handle)).toBe("frame")
      expect(videoRunStartsOf([node("pic", "character", { sourceImageUrl: PICTURE })], [wire("pic", "video", handle)], NONE)("video"), String(handle)).toBe("images")
    }
  })

  it("anything else is text: no wire, a clip or sound reference, another node's frame, a source that is not in the graph", () => {
    expect(startOf()).toBe("text")
    for (const handle of ["videoReferences", "audioReferences"]) expect(startOf(handle), handle).toBe("text")
    const upload = [node("pic", "upload-image", { url: PICTURE })]
    expect(videoRunStartsOf(upload, [wire("pic", "other", "startFrame")], NONE)("video")).toBe("text")
    expect(videoRunStartsOf([], [wire("pic", "video", "startFrame")], NONE)("video")).toBe("text")
  })

  it("is not known with no wires given, or no node named", () => {
    expect(videoRunStartsOf([], undefined, NONE)("video")).toBeUndefined()
    expect(videoRunStartsOf([], [], NONE)(undefined)).toBeUndefined()
  })
})

describe("a run starts from the picture that arrives, not from the wire", () => {
  const from = (type: string, data: Record<string, unknown> = {}, rerunIds = NONE, isFilledBeforeRun?: (id: string) => boolean) =>
    videoRunStartsOf([node("pic", type, data)], [wire("pic", "video", "startFrame", type === "generate-mask" ? "mask" : null)], rerunIds, isFilledBeforeRun)("video")

  it("an upload counts once it holds its file, whether or not the run includes it", () => {
    expect(from("upload-image")).toBe("text")
    expect(from("upload-image", { url: "  " }, RUNS)).toBe("text")
    expect(from("upload-image", { url: PICTURE })).toBe("frame")
  })

  it("a node that makes its picture counts when it holds one, or when the run makes one", () => {
    expect(from("generate-image")).toBe("text")
    expect(from("generate-image", { generatedResults: [] })).toBe("text")
    expect(from("generate-image", { generatedResults: [{ url: PICTURE }] })).toBe("frame")
    expect(from("generate-image", { generatedImageUrl: PICTURE })).toBe("frame")
    expect(from("generate-image", {}, RUNS)).toBe("frame")
    expect(from("generate-image", { skipped: true }, RUNS)).toBe("text")
  })

  it("a picture added before the run starts counts while it is still empty", () => {
    expect(from("upload-image", {}, NONE, (id) => id === "pic")).toBe("frame")
    expect(from("upload-image", {}, NONE, () => false)).toBe("text")
  })

  it("a List filled before the run starts may hold a row for every one beside it", () => {
    const list = (id: string, rows: string[][]) => node(id, "list", { columns: [{ handleId: "c1", type: "image-url" }, { handleId: "c2", type: "text" }], rows })
    const nodes = [list("scenes", [[PICTURE, ""], ["", "y"]]), list("prompts", [["", ""]])]
    const edges = [wire("scenes", "video", "startFrame", "c1"), wire("prompts", "video", "prompt", "c2")]
    expect(videoRunStartsOf(nodes, edges, NONE)("video")).toBe("frame")
    expect(videoRunStartsOf(nodes, edges, NONE, (id) => id === "prompts")("video")).toBe("text")
  })

  it("a character, or another entity, counts once it has a portrait", () => {
    for (const type of ["character", "face", "object", "creature", "location"]) {
      expect(from(type, { name: "Dana" }), type).toBe("text")
      expect(from(type, { sourceImageUrl: PICTURE }), type).toBe("frame")
    }
  })

  it("a mask painted by hand counts by its own field; a picture node's inpainting mask is not its picture", () => {
    expect(from("paint-mask", { maskUrl: PICTURE })).toBe("frame")
    expect(from("generate-image", { maskUrl: PICTURE })).toBe("text")
  })

  it("the wire that hands on a picture decides: an empty frame beside a reference image", () => {
    const nodes = [node("pic", "upload-image"), node("ref", "upload-image", { url: PICTURE })]
    expect(videoRunStartsOf(nodes, [wire("pic", "video", "startFrame"), wire("ref", "video", "imageReferences")], NONE)("video")).toBe("images")
  })

  it("every picture node with nothing in it is empty until the run makes its picture", () => {
    for (const type of IMAGE_PRODUCER_TYPES) {
      expect(from(type), type).toBe("text")
      expect(from(type, {}, RUNS), type).toBe(type === "upload-image" || type === "paint-mask" ? "text" : "frame")
    }
  })
})

describe("a source that hands its picture on by the output the wire leaves", () => {
  const leaving = (type: string, sourceHandle: string | null, targetHandle: string | null, data: Record<string, unknown> = {}, more: { nodes?: VideoStartGraphNode[]; edges?: EstimateGraphEdge[] } = {}) =>
    videoRunStartsOf([node("pic", type, data), ...(more.nodes ?? [])], [wire("pic", "video", targetHandle, sourceHandle), ...(more.edges ?? [])], RUNS)("video")
  const member = { nodes: [node("up", "upload-image", { url: PICTURE }, "pic")] }
  const collected = { nodes: [node("up", "upload-image", { url: PICTURE })], edges: [wire("up", "pic", "in")] }

  it("a group's pictures, a sheet and a scraped image are the start frame wherever they land", () => {
    for (const targetHandle of ["startFrame", "imageReferences", "prompt", null]) {
      expect(leaving("group", "out-image", targetHandle, {}, member)).toBe("frame")
      expect(leaving("collect", "out-image", targetHandle, {}, collected)).toBe("frame")
      expect(leaving("reference-sheet", "sheet", targetHandle)).toBe("frame")
      expect(leaving("instagram-scrape", "image", targetHandle)).toBe("frame")
      expect(leaving("meta-ads-scrape", "image", targetHandle)).toBe("frame")
    }
  })

  it("a sheet's panels and a 3D render's stills are reference images wherever they land", () => {
    for (const targetHandle of ["startFrame", "imageReferences", null]) {
      expect(leaving("reference-sheet", "panels", targetHandle)).toBe("images")
      expect(leaving("pro-3d-render", "stills", targetHandle)).toBe("images")
    }
  })

  it("their other outputs are no picture", () => {
    for (const lane of ["out-text", "out-video", "out-audio"]) expect(leaving("group", lane, "prompt", {}, member), lane).toBe("text")
    expect(leaving("meta-ads-scrape", "json", "prompt")).toBe("text")
    expect(leaving("site-capture", "json", "prompt")).toBe("text")
    expect(leaving("pro-3d-render", "video", "videoReferences")).toBe("text")
  })

  it("a list's column of picture links wired to the prompt is the start frame, a column of words is not", () => {
    const columns = (type: string) => ({ columns: [{ handleId: "c1", type }], rows: [[PICTURE]] })
    expect(leaving("list", "c1", "prompt", columns("image-url"))).toBe("frame")
    expect(leaving("list", "list", "prompt", columns("image-url"))).toBe("frame")
    expect(leaving("list", "c1", "prompt", columns("text"))).toBe("text")
    expect(leaving("list", "c1", "imageReferences", columns("image-url"))).toBe("images")
  })
})

describe("the walk behind a wire", () => {
  /** `layers` Collects in a row, each fed twice by the one before it: 2^layers ways back to the upload. */
  function ladder(layers: number): { nodes: VideoStartGraphNode[]; edges: EstimateGraphEdge[] } {
    const collects = Array.from({ length: layers }, (_, i) => [`a${i}`, `b${i}`]).flat()
    const feeds = Array.from({ length: layers - 1 }, (_, i) => [`a${i}`, `b${i}`].flatMap((source) => [wire(source, `a${i + 1}`, "in", "out-image"), wire(source, `b${i + 1}`, "in", "out-image")])).flat()
    return {
      nodes: [node("up", "upload-image"), ...collects.map((id) => node(id, "collect"))],
      edges: [wire("up", "a0", "in"), wire("up", "b0", "in"), ...feeds, wire(`a${layers - 1}`, "video", "startFrame", "out-image")],
    }
  }

  it("asks each source once, however many ways lead to it", () => {
    const { nodes, edges } = ladder(60)
    let asked = 0
    const startOf = videoRunStarts(nodes, edges, NONE, { engine: SERVER_READING, makesOutput: () => false, heldOutput: () => { asked++; return undefined } })
    expect(startOf("video")).toBe("text")
    expect(asked).toBeLessThanOrEqual(nodes.length)
  })

  it("ends on wires that come back on themselves", () => {
    const loop = [wire("a", "b", "in", "out-image"), wire("b", "a", "in", "out-image"), wire("b", "video", "startFrame", "out-image")]
    expect(videoRunStartsOf([node("a", "collect"), node("b", "collect")], loop, RUNS)("video")).toBe("text")
    const pair = [wire("s", "r", null, "teleport"), wire("r", "s", null, "out"), wire("r", "video", "startFrame", "out")]
    expect(videoRunStartsOf([node("s", "teleport-send"), node("r", "teleport-receive")], pair, new Set(["s", "r"]))("video")).toBe("text")
  })

  it("takes twice the steps for twice as long a chain, or ring, of Teleport pairs, of Lists or of images on Each wires", () => {
    const teleports = (pairs: number, ring: boolean) => ({
      nodes: Array.from({ length: pairs }, (_, i) => [node(`s${i}`, "teleport-send"), node(`r${i}`, "teleport-receive")]).flat(),
      edges: Array.from({ length: pairs }, (_, i) => [
        ...(i > 0 || ring ? [wire(`r${(i || pairs) - 1}`, `s${i}`, "in", "out")] : [wire("up", "s0", "in")]),
        wire(`s${i}`, `r${i}`, "in", "out"),
      ]).flat(),
      last: wire(`r${pairs - 1}`, "video", "startFrame", "out"),
    })
    const lists = (count: number, ring: boolean) => ({
      nodes: Array.from({ length: count }, (_, i) => node(`l${i}`, "list", { columns: [{ handleId: "c1", type: "image-url" }], rows: [[""]] })),
      edges: Array.from({ length: count }, (_, i) => (i > 0 || ring ? wire(`l${(i || count) - 1}`, `l${i}`, "c1_in", "c1") : wire("up", "l0", "c1_in"))),
      last: wire(`l${count - 1}`, "video", "startFrame", "c1"),
    })
    const each = (edge: EstimateGraphEdge) => ({ ...edge, data: { outputMode: "each" } })
    const images = (count: number, ring: boolean) => ({
      nodes: Array.from({ length: count }, (_, i) => node(`i${i}`, "generate-image")),
      edges: Array.from({ length: count }, (_, i) => (i > 0 || ring ? each(wire(`i${(i || count) - 1}`, `i${i}`, "references")) : wire("up", "i0", "references"))),
      last: each(wire(`i${count - 1}`, "video", "startFrame")),
    })
    for (const build of [teleports, lists, images]) for (const ring of [false, true]) {
      /** How often the rule looks at the end of a wire. */
      const stepsOver = (length: number): number => {
        let steps = 0
        const counted = (edge: EstimateGraphEdge): EstimateGraphEdge => {
          const ends = { source: edge.source, target: edge.target }
          return Object.defineProperties({ ...edge }, {
            source: { enumerable: true, get: () => (steps++, ends.source) },
            target: { enumerable: true, get: () => (steps++, ends.target) },
          })
        }
        const { nodes, edges, last } = build(length, ring)
        const made = new Set(build === images ? nodes.map(({ id }) => id) : [])
        const start = videoRunStartsOf([node("up", "upload-image", { url: PICTURE }), ...nodes], [...edges, last].map(counted), made)("video")
        expect(start).toBe(ring && build !== images ? "text" : "frame")
        return steps
      }
      expect(stepsOver(400), `${build.name}, ring: ${ring}`).toBeLessThan(2.2 * stepsOver(200))
    }
  })

  it("reads one graph for every video node in it", () => {
    const startOf = videoRunStartsOf([node("up", "upload-image", { url: PICTURE })], [wire("up", "v1", "startFrame"), wire("up", "v2", "imageReferences")], NONE)
    expect(["v1", "v2", "v3"].map(startOf)).toEqual(["frame", "images", "text"])
  })
})

describe("how many times a node is quoted", () => {
  const image = (data: Record<string, unknown>) => ({ id: "image", type: "generate-image", data: { provider: "nano-banana", ...data } })
  it.each([
    { name: "a Generate Video", node: { id: VIDEO_ID, type: "generate-video" } },
    { name: "an image of two models", node: image({ providers: ["nano-banana", "nano-banana-pro"] }) },
  ])("$name: once per run of its lists; for a list nothing measures, as often as any other node would be; never, when a wire that carries nothing keeps it from running", ({ node }) => {
    const quoted = (open: boolean, counted: number) => runsCounted(node, counted, () => ({ count: 3, open }))
    expect(quoted(false, 5)).toBe(3)
    expect(quoted(true, 5)).toBe(5)
    expect(quoted(true, 2)).toBe(3)
    expect(quoted(true, 0)).toBe(0)
    expect(runsCounted(node, 5, () => undefined)).toBe(5)
  })

  it("an image of one model: by the count every node goes by, without a look at its lists", () => {
    const read = vi.fn()
    expect(runsCounted(image({}), 5, read)).toBe(5)
    expect(read).not.toHaveBeenCalled()
  })
})

type Run = "alone" | "whole"
const RUN_KINDS: readonly Run[] = ["alone", "whole"]
const GRAPHS = 3000

/** The state a run finds each node in: what a node the run executes made, what any other holds. A node comes after the ones it reads. */
function statesOf(graph: StartGraph, edges: SimpleEdge[], run: Run): Record<string, NodeExecutionState> {
  const nodes = [...graph.nodes] as SimpleNode[]
  const states: Record<string, NodeExecutionState> = {}
  for (const n of nodes) {
    if (n.id === VIDEO_ID || n.type === "group" || n.type === "collect") continue
    if (run === "alone" || !runsInALevel(n.type) || n.data.skipped === true) states[n.id] = seededFromSavedData(heldOutputOf(n))
    else if (isTeleportNodeType(n.type)) states[n.id] = { status: "completed", output: executeTeleporterPassthrough(n, resolveNodeInputs(n, edges, states, nodes)) }
    else states[n.id] = madeBy(n, graph.made[n.id], planFanOut(getListFanOutForNode(n, edges, states, nodes), n.type, withWiredSettings(n, nodes, edges).data)?.items.length)
  }
  return states
}

/** What a node makes of its runs, each of which writes `made`: by its lists, its models or its Repeat there are several (`runs`), and the run puts their results together. */
function madeBy(n: SimpleNode, made: Record<string, unknown> | undefined, runs: number | undefined): NodeExecutionState {
  const output = made && extractSavedNodeOutput({ ...n, data: { ...n.data, ...made } })
  const batch = (made?.__listResults as string[] | undefined) ?? []
  if (!output) return { status: "completed" }
  if (runs === undefined) return { status: "completed", output: { ...output, ...(batch.length > 1 && { listResults: batch }) } }
  const settled = Array.from({ length: runs }, (_, index) => {
    const one = batch[index] === undefined ? output : { ...output, imageUrl: batch[index] }
    return { status: "fulfilled", value: { index, result: { output: one }, resultValue: fanOutIterationValue(one, n.type) } } as const
  })
  return { status: "completed", output: assembleFanOutResult(settled, runs, n.type).output }
}

const ofModel = ({ nodes }: StartGraph, provider: string): SimpleNode[] =>
  nodes.map((n) => (n.id === VIDEO_ID ? { ...n, data: { ...n.data, provider } } : n)) as SimpleNode[]

/** One request of the video: the model it asks for, and the id its credits are reserved under. */
interface SentRequest {
  readonly model: string
  readonly start: VideoRunStart
  readonly creditId: string | undefined
}

/** The requests the server sends for the video: its own code plans the runs, resolves the inputs of each and builds its request. One it refuses is `refused`, or stops the test. */
function requestsOf(graph: StartGraph, run: Run, provider = "grok-i2v", refused?: SentRequest): readonly SentRequest[] {
  const nodes = ofModel(graph, provider)
  const video = nodes.find((n) => n.id === VIDEO_ID)!
  const edges = bypassTeleports(nodes, graph.wires as readonly SimpleEdge[]) as SimpleEdge[]
  const nodeStates = statesOf(graph, edges, run)
  const plan = planFanOut(getListFanOutForNode(video, edges, nodeStates, nodes), video.type, video.data)
  const inputs = plan
    ? plan.items.map((_, k) => resolveFanOutIterationInputs(video, plan, k, edges, nodeStates, nodes))
    : [resolveNodeInputs(video, edges, nodeStates, nodes)]
  const send = (row: (typeof inputs)[number], k: number): SentRequest => {
    const model = decodeProviderItem(plan?.items[k] ?? "") ?? provider
    const { payload, modelIdentifier } = buildPayload({ ...video, data: { ...video.data, provider: model } }, "job", row, undefined, { nodes, edges, nodeStates }) as { payload: { imageUrl?: string; referenceImageUrls?: string[] }; modelIdentifier?: string }
    return { model, start: payload.imageUrl ? "frame" : payload.referenceImageUrls?.length ? "images" : "text", creditId: modelIdentifier }
  }
  return inputs.map((row, k) => {
    try {
      return send(row, k)
    } catch (error) {
      if (!refused) throw error
      return refused
    }
  })
}

/** The requests, by the model they ask for: a video of several models runs as often on each, or for a list's items on its own alone. */
const byModel = (requests: readonly SentRequest[]): SentRequest[][] =>
  [...new Set(requests.map(({ model }) => model))].map((model) => requests.filter((request) => request.model === model))

function sentRuns(graph: StartGraph, run: Run): RunsOfVideo {
  const requests = requestsOf(graph, run)
  return { start: DEAREST_FIRST.find((start) => requests.some((request) => request.start === start))!, count: byModel(requests)[0]!.length }
}

/** Holds the server's answers to the ones in this file, which the editor's test reads. */
function expectSavedAnswers(name: string, answers: Record<string, unknown>): void {
  const file = join(__dirname, "fixtures", name)
  if (process.env.UPDATE_VIDEO_START_ANSWERS === "1") writeFileSync(file, `${JSON.stringify(answers, null, 2)}\n`)
  else expect(answers, "write them again with UPDATE_VIDEO_START_ANSWERS=1").toEqual(JSON.parse(readFileSync(file, "utf8")))
}

const rerunIdsOf = ({ nodes }: StartGraph, run: Run): ReadonlySet<string> => new Set(run === "whole" ? nodes.map((n) => n.id) : [VIDEO_ID])

/** The runs its estimate is made for. */
function quotedRuns(graph: StartGraph, run: Run): QuotedRuns {
  const { nodes, wires } = graph
  const rerunIds = rerunIdsOf(graph, run)
  const runs = serverVideoRunsOf(nodes, wires, rerunIds)(VIDEO_ID)!
  const video = nodes.find((n) => n.id === VIDEO_ID)!
  return { ...runs, count: runsCounted(video, nodeFanOut(video, nodes, wires, rerunIds), () => runs) }
}

describe("a video is quoted for the runs the server makes of it, from what their requests start from", () => {
  it.each(START_CASES)("$name", (graph) => {
    for (const run of RUN_KINDS) {
      const quoted = quotedRuns(graph, run)
      const sent = sentRuns(graph, run)
      expect({ quoted: quoted.start, sent: sent.start }, run).toEqual({ quoted: graph.starts[run], sent: graph.starts[run] })
      if (!quoted.open) expect(quoted.count, `${run}: how many`).toBe(sent.count)
    }
  })

  it("a field that one of two records has makes one run, though the wire picks that record twice", () => {
    const field = { outputType: "list", extractedText: PICTURE, __listResults: [PICTURE], __alignedListResults: [PICTURE, ""] }
    const graph: StartGraph = {
      nodes: [{ id: "photos", type: "extract-field", data: field }, { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } }],
      wires: [{ id: "w", source: "photos", sourceHandle: null, target: VIDEO_ID, targetHandle: "imageReferences", data: { selectorMode: "list", listExpression: "1,1" } }],
      made: { photos: field },
    }
    expect([quotedRuns(graph, "whole"), sentRuns(graph, "whole")]).toEqual([{ start: "images", count: 1, open: false }, { start: "images", count: 1 }])
  })

  /** The outputs that list what one run of their node wrote: of a node that runs several times, the first run's list alone is handed on. */
  const ONE_RUNS_LISTS = [
    { name: "Generate Text's items", type: "llm-chat", pip: "items", made: (items: string[]) => ({ generatedText: items.join("\n===NEXT===\n") }) },
    { name: "a Split Text's parts", type: "split-text", pip: null, made: (items: string[]) => ({ splitResults: items, __listResults: items }) },
    { name: "a script's scenes", type: "generate-script", pip: "images", made: (items: string[]) => ({ generatedScript: { scenes: items.map((imagePrompt) => ({ imagePrompt })) } }) },
    { name: "a field of every record", type: "extract-field", pip: null, data: { outputType: "list" }, made: (items: string[]) => ({ extractedText: items.join("\n"), __listResults: items, __alignedListResults: items }) },
  ]
  const topics = { id: "topics", type: "list", data: { columns: [{ handleId: "c1", type: "text" }], rows: [["one"], ["two"], ["three"]] } }
  const scenesOf = (count: number) => ({ generatedScript: { scenes: Array.from({ length: count }, (_, i) => ({ imagePrompt: `scene ${i}` })) } })
  it.each(ONE_RUNS_LISTS)("$name are not counted by how often their node runs", ({ type, pip, data, made }) => {
    const quotedAndSent = (words: string[]) => {
      const graph: StartGraph = {
        nodes: [topics, { id: "words", type, data: { ...data } }, { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } }],
        wires: [
          { id: "a", source: "topics", sourceHandle: "c1", target: "words", targetHandle: null },
          { id: "b", source: "words", sourceHandle: pip, target: VIDEO_ID, targetHandle: "prompt", ...(!pip && { data: { outputMode: "each" } }) },
        ],
        made: { words: made(words) },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole").count]
    }
    // Once at least, and open to more: no number of the topics.
    const quoted = { start: "text", count: 1, open: true }
    expect(quotedAndSent(["x"])).toEqual([quoted, 1])
    expect(quotedAndSent(["v", "w", "x", "y", "z"])).toEqual([quoted, 5])
  })

  it.each([
    { name: "a Split Text", type: "split-text", made: (items: string[]) => ({ splitResults: items, __listResults: items }) },
    { name: "a JSON Process", type: "json-process", made: (items: string[]) => ({ processedResult: items, __listResults: items }) },
    { name: "an Extract Field", type: "extract-field", data: { outputType: "list" }, made: (items: string[]) => ({ extractedText: items.join("\n"), __listResults: items }) },
  ])("$name that runs three times fills three rows of a List, whatever one run of it found before", ({ type, data, made }) => {
    for (const before of [undefined, ["x"], ["x", "y"], ["v", "w", "x", "y", "z"]]) {
      const graph: StartGraph = {
        nodes: [
          topics,
          { id: "words", type, data: { ...data, ...(before && made(before)) } },
          { id: "lines", type: "list", data: { columns: [{ handleId: "c1", type: "text", connectedSourceId: "words" }], rows: [[""]] } },
          { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } },
        ],
        wires: [
          { id: "a", source: "topics", sourceHandle: "c1", target: "words", targetHandle: "in" },
          { id: "b", source: "words", sourceHandle: null, target: "lines", targetHandle: "c1_in" },
          { id: "c", source: "lines", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "prompt" },
        ],
        made: { words: made(before ?? ["x", "y"]) },
      }
      // Before its first run nothing says whether an Extract Field will have a row for every record, which are those of one run.
      const quoted = type === "extract-field" && !before ? { count: 1, open: true } : { count: 3, open: false }
      expect([quotedRuns(graph, "whole"), sentRuns(graph, "whole")], `${before?.length ?? "no"} parts from before`)
        .toEqual([{ start: "text", ...quoted }, { start: "text", count: 3 }])
    }
  })

  it.each([
    { name: "its Repeat of three", data: { repeatCount: 3 }, beside: 0, into: "startFrame", least: 3, ofFour: 12 },
    { name: "its two models", data: { providers: ["nano-banana", "seedream"] }, beside: 0, into: "startFrame", least: 2, ofFour: 4 },
    { name: "its Repeat for each of two prompts beside it", data: { repeatCount: 3 }, beside: 2, into: "startFrame", least: 6, ofFour: 12 },
    { name: "its Repeat, a picture to start from each, on Image References too", data: { repeatCount: 3 }, beside: 0, into: "imageReferences", least: 3, ofFour: 12 },
  ])("an image behind a script that is not written yet hands on at least $name", ({ data, beside, into, least, ofFour }) => {
    const quotedAndSent = (scenes: number) => {
      const graph: StartGraph = {
        nodes: [
          { id: "script", type: "generate-script", data: {} },
          { ...topics, data: { ...topics.data, rows: topics.data.rows.slice(0, beside) } },
          { id: "image", type: "generate-image", data: { provider: "nano-banana", ...data } },
          { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } },
        ],
        wires: [
          { id: "a", source: "script", sourceHandle: "images", target: "image", targetHandle: "prompt" },
          { id: "b", source: "topics", sourceHandle: "c1", target: "image", targetHandle: "negative" },
          { id: "c", source: "image", sourceHandle: null, target: VIDEO_ID, targetHandle: into, data: { outputMode: "each" } },
        ],
        made: {
          script: scenesOf(scenes),
          image: { generatedResults: [{ url: PICTURE }], generatedImageUrl: PICTURE },
        },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole")]
    }
    const quoted = { start: "frame", count: least, open: true }
    expect(quotedAndSent(1)).toEqual([quoted, { start: "frame", count: least }])
    expect(quotedAndSent(4)).toEqual([quoted, { start: "frame", count: ofFour }])
  })

  it("a script of one scene leaves the runs to the lines of a Text Prompt", () => {
    const quotedAndSent = (scenes: number) => {
      const graph: StartGraph = {
        nodes: [topics, { id: "script", type: "generate-script", data: {} }, { id: "text", type: "text-prompt", data: { text: "a fox at {topics}" } }, { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } }],
        wires: [
          { id: "a", source: "topics", sourceHandle: "c1", target: "text", targetHandle: "variables" },
          { id: "b", source: "text", sourceHandle: null, target: VIDEO_ID, targetHandle: "prompt" },
          { id: "c", source: "script", sourceHandle: "images", target: VIDEO_ID, targetHandle: "negative" },
        ],
        made: { script: scenesOf(scenes) },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole").count]
    }
    const quoted = { start: "text", count: 3, open: true }
    expect(quotedAndSent(1)).toEqual([quoted, 3])
    expect(quotedAndSent(4)).toEqual([quoted, 4])
  })

  it.each([
    { name: "it holds, while the wire into it brings none", typed: [[""]], between: [[""]], count: 3 },
    { name: "the List before it holds, whose wire brings it one blank row", typed: [[PICTURE, "day"], ["", "night"]], pick: { selectorMode: "list", listExpression: "2" }, between: [[PICTURE]], count: 2 },
  ])("a List hands on the pictures $name: the server clears no cell when it starts a run", ({ typed, pick, between, count }) => {
    const list = (id: string, rows: string[][], connectedSourceId?: string) => ({ id, type: "list", data: { columns: [{ handleId: "c1", type: "image-url", connectedSourceId }, { handleId: "c2", type: "text" }], rows } })
    const graph: StartGraph = {
      nodes: [
        list("typed", typed),
        list("between", between, "typed"),
        list("scenes", [[PICTURE], [PICTURE], [PICTURE]], "between"),
        list("lines", [["", "a fox"], ["", "a hen"]]),
        { id: VIDEO_ID, type: "generate-video", data: {} },
      ],
      wires: [
        { id: "a", source: "typed", sourceHandle: "c1", target: "between", targetHandle: "c1_in", data: pick },
        { id: "b", source: "between", sourceHandle: "c1", target: "scenes", targetHandle: "c1_in" },
        { id: "c", source: "scenes", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "startFrame" },
        { id: "d", source: "lines", sourceHandle: "c2", target: VIDEO_ID, targetHandle: "prompt" },
      ],
      made: {},
    }
    for (const run of RUN_KINDS) expect([quotedRuns(graph, run), sentRuns(graph, run)], run).toEqual([{ start: "frame", count, open: false }, { start: "frame", count }])
  })

  const recordsOf = (count: number) => ({ generatedJson: Array.from({ length: count }, (_, i) => ({ name: `name ${i}` })) })
  const names = (count: number) => Array.from({ length: count }, (_, i) => `name ${i}`)
  const pictures = { id: "pictures", type: "list", data: { columns: [{ handleId: "c1", type: "image-url" }], rows: [[PICTURE], [PICTURE], [PICTURE]] } }
  it.each([
    { name: "the records of a scrape", from: { sourceHandle: "json" } },
    { name: "the JSON an Extract Field takes of them", field: { outputType: "json" }, made: (count: number) => ({ extractedText: names(count).join("\n"), generatedJson: names(count) }) },
    { name: "the text an Extract Field takes of each", field: { field: "name" }, mode: { outputMode: "each" }, made: () => ({ extractedText: "a name" }) },
  ])("$name, on an Each wire beside three pictures: a run each, as many as the last run found", ({ from, field, mode, made }) => {
    const quotedAndSent = (count: number, held?: number) => {
      const graph: StartGraph = {
        nodes: [
          pictures,
          { id: "scrape", type: "web-scrape", data: held ? recordsOf(held) : {} },
          { id: "field", type: "extract-field", data: { ...field, ...(held && made?.(held)) } },
          { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } },
        ],
        wires: [
          { id: "a", source: "scrape", sourceHandle: "json", target: "field", targetHandle: "in", data: mode },
          { id: "b", source: from ? "scrape" : "field", sourceHandle: from?.sourceHandle ?? null, target: VIDEO_ID, targetHandle: "prompt", data: { outputMode: "each" } },
          { id: "c", source: "pictures", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "imageReferences" },
        ],
        made: { scrape: recordsOf(count), field: made?.(count) ?? {} },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole")]
    }
    expect(quotedAndSent(5)).toEqual([{ start: "images", count: 3, open: true }, { start: "images", count: 5 }])
    expect(quotedAndSent(5, 5)).toEqual([{ start: "images", count: 5, open: false }, { start: "images", count: 5 }])
  })

  it("the text an Extract Field takes of all the records is one run's, and a List's column takes the records as one", () => {
    const quotedAndSent = (source: string, sourceHandle: string | null, list: boolean) => {
      const graph: StartGraph = {
        nodes: [
          { id: "scrape", type: "web-scrape", data: {} },
          { id: "field", type: "extract-field", data: { field: "name" } },
          { id: "lines", type: "list", data: { columns: [{ handleId: "c1", type: "text" }], rows: [[""]] } },
          { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } },
        ],
        wires: [
          { id: "a", source: "scrape", sourceHandle: "json", target: "field", targetHandle: "in" },
          { id: "b", source, sourceHandle, target: list ? "lines" : VIDEO_ID, targetHandle: list ? "c1_in" : "prompt", data: { outputMode: "each" } },
          { id: "c", source: "lines", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "negative" },
        ],
        made: { scrape: recordsOf(4), field: { extractedText: names(4).join("\n") } },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole")]
    }
    const one = [{ start: "text", count: 1, open: false }, { start: "text", count: 1 }]
    expect(quotedAndSent("field", null, false)).toEqual(one)
    expect(quotedAndSent("scrape", "json", true)).toEqual(one)
  })

  it("the one idea of a run picked twice makes two runs, before the run and from the idea it holds", () => {
    const ideas = { ideaBriefs: ["a fox"], generatedJson: [{ title: "a fox" }], generatedText: "a fox" }
    for (const held of [false, true]) {
      const graph: StartGraph = {
        nodes: [
          { id: "ideas", type: "content-ideas", data: { count: 1, ...(held && ideas) } },
          { id: VIDEO_ID, type: "generate-video", data: {} },
        ],
        wires: [{ id: "a", source: "ideas", sourceHandle: null, target: VIDEO_ID, targetHandle: "prompt", data: { outputMode: "each", selectorMode: "list", listExpression: "last,last-2" } }],
        made: { ideas },
      }
      expect([quotedRuns(graph, "whole"), sentRuns(graph, "whole")]).toEqual([{ start: "text", count: 2, open: false }, { start: "text", count: 2 }])
    }
  })

  it("a pick that keeps none of the fewest pictures there can be leaves a List's column open, counted by the rows it holds", () => {
    const quotedAndSent = (scenes: number) => {
      const graph: StartGraph = {
        nodes: [
          { id: "script", type: "generate-script", data: {} },
          { id: "image", type: "generate-image", data: { provider: "nano-banana", repeatCount: 4 } },
          { id: "scenes", type: "list", data: { columns: [{ handleId: "c1", type: "image-url", connectedSourceId: "image" }], rows: Array.from({ length: 8 }, () => [PICTURE]) } },
          { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } },
        ],
        wires: [
          { id: "a", source: "script", sourceHandle: "images", target: "image", targetHandle: "prompt" },
          { id: "b", source: "image", sourceHandle: null, target: "scenes", targetHandle: "c1_in", data: { selectorMode: "range", rangeFrom: "3", rangeTo: "last-2" } },
          { id: "c", source: "scenes", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "startFrame" },
        ],
        made: { script: scenesOf(scenes), image: { generatedResults: [{ url: PICTURE }], generatedImageUrl: PICTURE } },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole")]
    }
    expect(quotedAndSent(3)).toEqual([{ start: "frame", count: 8, open: true }, { start: "frame", count: 8 }])
  })

  it.each([
    { name: "words on Negative", items: true, start: "images", more: "images" },
    { name: "pictures on Image References", items: false, start: "frame", more: "frame" },
  ] as const)("$name that may outnumber three pictures on Image References: from the dearest start of any number", ({ items, start, more }) => {
    const quotedAndSent = (count: number) => {
      const graph: StartGraph = {
        nodes: [
          { id: "script", type: "generate-script", data: {} },
          { id: "image", type: "generate-image", data: { provider: "nano-banana" } },
          pictures,
          { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } },
        ],
        wires: [
          { id: "a", source: "script", sourceHandle: "images", target: items ? VIDEO_ID : "image", targetHandle: items ? "negative" : "prompt" },
          ...(items ? [] : [{ id: "b", source: "image", sourceHandle: null, target: VIDEO_ID, targetHandle: "imageReferences", data: { outputMode: "each" } }]),
          { id: "c", source: "pictures", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "imageReferences" },
        ],
        made: { script: scenesOf(count), image: { generatedResults: [{ url: PICTURE }], generatedImageUrl: PICTURE } },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole")]
    }
    const quoted = { start, count: 3, open: true }
    expect(quotedAndSent(2)).toEqual([quoted, { start: "frame", count: 3 }])
    expect(quotedAndSent(5)).toEqual([quoted, { start: more, count: 5 }])
  })

  /** The graphs whose runs are not the ones quoted. */
  const NAMED: NamedDifferences = {
    // It may turn out to hold one item or several, and pictures that each start a run: the dearest start is quoted, and as many runs as any other node is counted for.
    "a list nothing measures before the run": ({ quoted, sent }) => quoted.open && noDearer(sent, quoted),
  }

  it(`over ${GRAPHS} random graphs, each with the video run alone and with every node run`, () => {
    const met = new Set<string>()
    const unnamed: string[] = []
    for (let seed = 1; seed <= GRAPHS; seed++) {
      const graph = randomStartGraph(seed)
      for (const run of RUN_KINDS) {
        const quoted = quotedRuns(graph, run)
        const sent = sentRuns(graph, run)
        if (quoted.start === sent.start && quoted.count === sent.count) continue
        const names = namesOf(NAMED, { graph, quoted, sent })
        names.forEach((name) => met.add(name))
        if (names.length === 0) unnamed.push(`seed ${seed}, ${run}: ${quoted.count} from ${quoted.start} quoted, ${sent.count} from ${sent.start} sent`)
      }
    }
    expect(unnamed).toEqual([])
    expect([...met]).toEqual(Object.keys(NAMED))
  })

  it(`over ${GRAPHS} random chains of nodes, each run by the list of the one before it`, () => {
    const apart: string[] = []
    let counted = 0
    for (let seed = 1; seed <= GRAPHS; seed++) {
      const chain = randomChain(seed)
      const quoted = quotedRuns(chain, "whole")
      const sent = sentRuns(chain, "whole")
      if (!quoted.open) counted++
      // How long a list is that one text or one record says is not known before the run: its runs are quoted at the dearest start of any.
      if (quoted.open ? noDearer(sent, quoted) : quoted.start === sent.start && quoted.count === sent.count) continue
      apart.push(`seed ${seed}: ${quoted.count}${quoted.open ? " or more" : ""} from ${quoted.start} quoted, ${sent.count} from ${sent.start} sent`)
    }
    expect(apart).toEqual([])
    expect(counted).toBeGreaterThan(GRAPHS / 3)
  })

  it.each(Object.keys(WAYS_TO_A_VIDEO) as WayToAVideo[])("two pictures split into layers again and again, %s: a clip of each", (way) => {
    for (const [splits, maxLayers] of [[1, 1], [1, 3], [2, 2], [3, 3], [4, 2]] as const) {
      const { clips, ...graph } = layersIntoVideo(way, splits, maxLayers)
      const expected = { start: "frame", count: clips }
      expect({ quoted: quotedRuns(graph, "whole"), sent: sentRuns(graph, "whole") }, `${splits} splits of ${maxLayers}`).toEqual({ quoted: { ...expected, open: false }, sent: expected })
    }
  })

  /** The editor's test holds its own quote of these runs to the same answers (video-run-start-parity.test.ts). */
  it("answers what the editor's test expects of them", () => {
    expectSavedAnswers("video-start-server-answers.json", Object.fromEntries(RUN_KINDS.map((run) => [run, Array.from({ length: GRAPHS / 100 }, (_, line) =>
      Array.from({ length: 100 }, (_, i) => answerOf(quotedRuns(randomStartGraph(line * 100 + i + 1), run))).join(" "))])))
  })
})

describe("the estimate of a run is the price of the requests it sends", () => {
  const priceFrom = (provider: string, videoStart: VideoRunStart) =>
    STATIC_CREDIT_COSTS[getNodeModelIdentifier({ id: VIDEO_ID, type: "generate-video", data: { provider, prompt: "a fox" } }, { videoStart }) ?? ""]
  /** The models whose price says what a run starts from, no size set. */
  const MODELS = VIDEO_GEN_PROVIDERS.filter((provider) => new Set(DEAREST_FIRST.map((start) => priceFrom(provider, start))).size > 1)

  function estimated(graph: StartGraph, run: Run, provider: string): number {
    let credits = 0
    CreditsService.estimateWorkflowCreditsAt(
      { base: (id) => STATIC_CREDIT_COSTS[id], charge: (_id, base) => base },
      ofModel(graph, provider) as EstimateNode[], graph.wires as readonly EstimateEdge[],
      { runNodeIds: rerunIdsOf(graph, run) },
      (id, figure) => { if (id === VIDEO_ID) credits = figure },
    )
    return credits
  }

  it.each(MODELS)("%s", (provider) => {
    const apart: string[] = []
    for (const graph of START_CASES) for (const run of RUN_KINDS) {
      const requests = requestsOf(graph, run, provider)
      if (quotedRuns(graph, run).open || byModel(requests).length > 1) continue
      const due = requests.map(({ creditId }) => STATIC_CREDIT_COSTS[creditId ?? ""]!)
      // One price stands for all the runs of a node: the dearest of theirs.
      const quoted = estimated(graph, run, provider)
      if (quoted !== due.length * Math.max(...due)) apart.push(`${graph.name}, ${run}: ${quoted} quoted, ${due.join(" + ")} due`)
    }
    expect(apart).toEqual([])
  })
})

describe("a video of a model that charges a run with frames and reference images together apart is quoted for one when a run of it is", () => {
  const PROVIDER = "kling-3-omni"
  const REFUSED: SentRequest = { model: PROVIDER, start: "text", creditId: undefined }
  const olderVideo = (graph: StartGraph): StartGraph => ({ ...graph, nodes: graph.nodes.map((n) => (n.id === VIDEO_ID ? { ...n, type: "image-to-video" } : n)) })

  const isQuotedApart = (graph: StartGraph, run: Run): boolean =>
    quotesFramesWithReferences(PROVIDER, graph.nodes.find((n) => n.id === VIDEO_ID)!, serverRunsOf(graph.nodes, graph.wires, rerunIdsOf(graph, run)).picturesSent)
  /** Whether one of the runs it is charged for is reserved apart; undefined when every one is refused. */
  function isSentApart(graph: StartGraph, run: Run): boolean | undefined {
    const ids = requestsOf(graph, run, PROVIDER, REFUSED).flatMap(({ creditId }) => creditId ?? [])
    return ids.length > 0 ? ids.some((id) => id.includes(`:${FRAME_REFS_PRICE_PART}:`)) : undefined
  }

  it.each(FRAMES_WITH_REFERENCES_CASES)("$name", ({ both, ...graph }) => {
    for (const run of RUN_KINDS) expect({ quoted: isQuotedApart(graph, run), sent: isSentApart(graph, run) }, run).toEqual({ quoted: both[run], sent: both[run] })
  })

  it.each(OLDER_FRAMES_WITH_REFERENCES_CASES)("an older Image to Video node: $name", ({ both, ...graph }) => {
    for (const run of RUN_KINDS) expect({ quoted: isQuotedApart(graph, run), sent: isSentApart(graph, run) }, run).toEqual({ quoted: both, sent: both })
  })

  /** The random graphs in which it is not quoted as one of its runs is sent, and those of them in which it is quoted for more. */
  function quotedOtherwise(as: (graph: StartGraph) => StartGraph): { readonly less: readonly string[]; readonly more: readonly string[] } {
    const [less, more]: [string[], string[]] = [[], []]
    const met = new Set<boolean | undefined>()
    for (let seed = 1; seed <= GRAPHS; seed++) for (const run of RUN_KINDS) {
      const graph = as(randomStartGraph(seed))
      const sent = isSentApart(graph, run)
      met.add(sent)
      if (sent === undefined || isQuotedApart(graph, run) === sent) continue
      ;(sent ? less : more).push(`seed ${seed}, ${run}`)
    }
    expect(met.has(true) && met.has(false)).toBe(true)
    return { less, more }
  }

  it(`over ${GRAPHS} random graphs, and for no other run`, () => {
    expect(quotedOtherwise((graph) => graph)).toEqual({ less: [], more: [] })
  })

  /** The graphs by their seeds: the editor's test holds its own quote of these runs to the same ones (video-run-start-parity.test.ts). */
  it("answers what the editor's test expects of them", () => {
    const seeds = Array.from({ length: GRAPHS }, (_, i) => i + 1)
    expectSavedAnswers("video-frames-with-references-server-answers.json", Object.fromEntries(RUN_KINDS.map((run) => [run, seeds.filter((seed) => isQuotedApart(randomStartGraph(seed), run)).join(" ")])))
  })

  it(`over ${GRAPHS} random graphs of an older Image to Video node`, () => {
    const { less, more } = quotedOtherwise(olderVideo)
    expect(less).toEqual([])
    // It may run from reference images alone, and the items of a list that is not made yet are taken to be its start frames.
    expect(more.length).toBeLessThan(GRAPHS / 100)
  })
})

describe("a saved value of another kind than its field's is read as nothing", () => {
  it.each(ODD_VALUE_CASES)("$name", ({ graphs }) => {
    for (const { name, odd, empty } of graphs) for (const run of RUN_KINDS) expect(quotedRuns(odd, run), `${name}, ${run}`).toEqual(quotedRuns(empty, run))
  })
})
