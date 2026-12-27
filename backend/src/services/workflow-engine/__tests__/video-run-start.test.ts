// @test-watches backend/src/services/workflow-engine/__tests__/fixtures/video-start-server-answers.json
// @test-units-by-name names the nodes whose pictures it wires into a Generate Video node
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import {
  bypassTeleports,
  isTeleportNodeType,
  nodeFanOut,
  SERVER_READING,
  videoRunCount,
  videoRunStarts,
  type EstimateGraphEdge,
  type VideoRunStart,
  type VideoStartGraphNode,
} from "@nodaro/render-rules"
import { VIDEO_GEN_PROVIDERS } from "@nodaro/shared/models"
import { IMAGE_PRODUCER_TYPES, withWiredSettings } from "@nodaro/shared/nodes"
import { planFanOut } from "@nodaro/shared/workflow"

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
import { serverVideoRunsOf, videoRunStartsOf } from "../video-run-start.js"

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

  it("takes twice the steps for twice as long a chain, or ring, of Teleport pairs or of Lists", () => {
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
    for (const build of [teleports, lists]) for (const ring of [false, true]) {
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
        const start = videoRunStartsOf([node("up", "upload-image", { url: PICTURE }), ...nodes], [...edges, last].map(counted), NONE)("video")
        expect(start).toBe(ring ? "text" : "frame")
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

describe("how many times a video is quoted", () => {
  it("once per run of its lists; for a list nothing measures, as often as any other node would be; never, when a wire that carries nothing keeps it from running", () => {
    const runs = { start: "frame", count: 3 } as const
    expect(videoRunCount({ ...runs, open: false }, 5)).toBe(3)
    expect(videoRunCount({ ...runs, open: true }, 5)).toBe(5)
    expect(videoRunCount({ ...runs, open: true }, 2)).toBe(3)
    expect(videoRunCount({ ...runs, open: true }, 0)).toBe(0)
    expect(videoRunCount(undefined, 5)).toBe(5)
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

/** One request of the video, by the id its credits are reserved under. */
interface SentRequest {
  readonly start: VideoRunStart
  readonly creditId: string | undefined
}

/** The requests the server sends for the video: its own code plans the runs, resolves the inputs of each and builds its request. */
function requestsOf(graph: StartGraph, run: Run, provider = "grok-i2v"): readonly SentRequest[] {
  const nodes = ofModel(graph, provider)
  const video = nodes.find((n) => n.id === VIDEO_ID)!
  const edges = bypassTeleports(nodes, graph.wires as readonly SimpleEdge[]) as SimpleEdge[]
  const nodeStates = statesOf(graph, edges, run)
  const plan = planFanOut(getListFanOutForNode(video, edges, nodeStates, nodes), video.type, video.data)
  const inputs = plan
    ? plan.items.map((_, k) => resolveFanOutIterationInputs(video, plan, k, edges, nodeStates, nodes))
    : [resolveNodeInputs(video, edges, nodeStates, nodes)]
  return inputs.map((row): SentRequest => {
    const { payload, modelIdentifier } = buildPayload(video, "job", row, undefined, { nodes, edges, nodeStates }) as { payload: { imageUrl?: string; referenceImageUrls?: string[] }; modelIdentifier?: string }
    return { start: payload.imageUrl ? "frame" : payload.referenceImageUrls?.length ? "images" : "text", creditId: modelIdentifier }
  })
}

/** The models a video asks for: each of them runs once per item of its lists. */
const modelsOf = ({ nodes }: StartGraph): number => (nodes.find((n) => n.id === VIDEO_ID)!.data.providers as string[] | undefined)?.length ?? 1

function sentRuns(graph: StartGraph, run: Run): RunsOfVideo {
  const requests = requestsOf(graph, run)
  return { start: DEAREST_FIRST.find((start) => requests.some((request) => request.start === start))!, count: requests.length / modelsOf(graph) }
}

const rerunIdsOf = ({ nodes }: StartGraph, run: Run): ReadonlySet<string> => new Set(run === "whole" ? nodes.map((n) => n.id) : [VIDEO_ID])

/** The runs its estimate is made for. */
function quotedRuns(graph: StartGraph, run: Run): QuotedRuns {
  const { nodes, wires } = graph
  const rerunIds = rerunIdsOf(graph, run)
  const runs = serverVideoRunsOf(nodes, wires, rerunIds)(VIDEO_ID)!
  return { ...runs, count: videoRunCount(runs, nodeFanOut(nodes.find((n) => n.id === VIDEO_ID)!, nodes, wires, rerunIds)) }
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
    const field = { mode: "list", extractedText: PICTURE, __listResults: [PICTURE], __alignedListResults: [PICTURE, ""] }
    const graph: StartGraph = {
      nodes: [{ id: "photos", type: "extract-field", data: field }, { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } }],
      wires: [{ id: "w", source: "photos", sourceHandle: null, target: VIDEO_ID, targetHandle: "imageReferences", data: { selectorMode: "list", listExpression: "1,1" } }],
      made: { photos: field },
    }
    expect([quotedRuns(graph, "whole"), sentRuns(graph, "whole")]).toEqual([{ start: "images", count: 1, open: false }, { start: "images", count: 1 }])
  })

  /** Whether a wire picks rows of a field that some record lacks. */
  const picksOfAField = ({ nodes, wires }: StartGraph): boolean =>
    bypassTeleports(nodes, wires).some(({ source, target, data }) => target === VIDEO_ID && !!data?.selectorMode && (nodes.find((n) => n.id === source)?.data.__alignedListResults as string[] | undefined)?.includes(""))

  /** The outputs that list what one run of their node wrote: of a node that runs several times, the first run's list alone is handed on. */
  const ONE_RUNS_LISTS = [
    { name: "Generate Text's items", type: "llm-chat", pip: "items", made: (items: string[]) => ({ generatedText: items.join("\n===NEXT===\n") }) },
    { name: "a Split Text's parts", type: "split-text", pip: null, made: (items: string[]) => ({ splitResults: items, __listResults: items }) },
    { name: "a script's scenes", type: "generate-script", pip: "images", made: (items: string[]) => ({ generatedScript: { scenes: items.map((imagePrompt) => ({ imagePrompt })) } }) },
    { name: "a field of every record", type: "extract-field", pip: null, data: { outputType: "list" }, made: (items: string[]) => ({ extractedText: items.join("\n"), __listResults: items, __alignedListResults: items }) },
  ]
  it.each(ONE_RUNS_LISTS)("$name are not counted by how often their node runs", ({ type, pip, data, made }) => {
    const topics = { id: "topics", type: "list", data: { columns: [{ handleId: "c1", type: "text" }], rows: [["one"], ["two"], ["three"]] } }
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

  /** The graphs whose runs are not the ones quoted. */
  const NAMED: NamedDifferences = {
    // It may turn out to hold one item or several, and pictures that each start a run: the dearest start is quoted, and as many runs as any other node is counted for.
    "a list nothing measures before the run": ({ quoted, sent }) => quoted.open && noDearer(sent, quoted),
    // Fewer than two of the rows picked have a value: the server picks again among those that do, and may find two.
    "rows picked of a field that a record lacks": ({ graph, quoted, sent }) => picksOfAField(graph) && noDearer(sent, quoted) && quoted.count < sent.count,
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
    const FILE = join(__dirname, "fixtures/video-start-server-answers.json")
    const answers = Object.fromEntries(RUN_KINDS.map((run) => [run, Array.from({ length: GRAPHS / 100 }, (_, line) =>
      Array.from({ length: 100 }, (_, i) => answerOf(quotedRuns(randomStartGraph(line * 100 + i + 1), run))).join(" "))]))
    if (process.env.UPDATE_VIDEO_START_ANSWERS === "1") return writeFileSync(FILE, `${JSON.stringify(answers, null, 2)}\n`)
    expect(answers, "write them again with UPDATE_VIDEO_START_ANSWERS=1").toEqual(JSON.parse(readFileSync(FILE, "utf8")))
  })
})

describe("the estimate of a run is the price of the requests it sends", () => {
  const priceFrom = (provider: string, videoStart: VideoRunStart) =>
    STATIC_CREDIT_COSTS[getNodeModelIdentifier({ id: VIDEO_ID, type: "generate-video", data: { provider, prompt: "a fox" } }, { videoStart }) ?? ""]
  /** The models whose price says what a run starts from, no size set. */
  const MODELS = VIDEO_GEN_PROVIDERS.filter((provider) => new Set(DEAREST_FIRST.map((start) => priceFrom(provider, start))).size > 1)
  const GRAPHS_OF_ONE_MODEL = START_CASES.filter((graph) => modelsOf(graph) === 1)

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
    for (const graph of GRAPHS_OF_ONE_MODEL) for (const run of RUN_KINDS) {
      if (quotedRuns(graph, run).open) continue
      const due = requestsOf(graph, run, provider).map(({ creditId }) => STATIC_CREDIT_COSTS[creditId ?? ""]!)
      // One price stands for all the runs of a node: the dearest of theirs.
      const quoted = estimated(graph, run, provider)
      if (quoted !== due.length * Math.max(...due)) apart.push(`${graph.name}, ${run}: ${quoted} quoted, ${due.join(" + ")} due`)
    }
    expect(apart).toEqual([])
  })
})

describe("a saved value of another kind than its field's is read as nothing", () => {
  it.each(ODD_VALUE_CASES)("$name", ({ graphs }) => {
    for (const { name, odd, empty } of graphs) for (const run of RUN_KINDS) expect(quotedRuns(odd, run), `${name}, ${run}`).toEqual(quotedRuns(empty, run))
  })
})
