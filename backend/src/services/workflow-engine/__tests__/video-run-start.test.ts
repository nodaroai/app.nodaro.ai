// @test-watches backend/src/services/workflow-engine/__tests__/fixtures/video-start-server-answers.json backend/src/services/workflow-engine/__tests__/fixtures/video-frames-with-references-server-answers.json
// @test-units-by-name names the nodes whose pictures it wires into a Generate Video node
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import {
  quotesFramesWithReferences,
  videoRunStarts,
  type EstimateGraphEdge,
  type VideoRunStart,
  type VideoStartGraphNode,
} from "@nodaro/render-rules"
import { FRAME_REFS_PRICE_PART, VIDEO_GEN_PROVIDERS } from "@nodaro/shared/models"
import { IMAGE_PRODUCER_TYPES } from "@nodaro/shared/nodes"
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
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { CreditsService, getNodeModelIdentifier, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../../../ee/billing/credits.js"
import { resolveFanOutIterationInputs } from "../../../workers/fan-out-inputs.js"
import { getListFanOutForNode, resolveNodeInputs } from "../input-resolver.js"
import { buildPayload } from "../payload-builder.js"
import { serverRunsOf, videoRunStartsOf } from "../video-run-start.js"
import { loaded, statesOf } from "./server-run-plan.js"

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

  // On a reference input they are references: both run engines read the input first.
  it("a group's pictures, a sheet and a scraped image are references on Image References, and the start frame anywhere else", () => {
    for (const targetHandle of ["startFrame", "imageReferences", "prompt", null]) {
      const start = targetHandle === "imageReferences" ? "images" : "frame"
      expect(leaving("group", "out-image", targetHandle, {}, member)).toBe(start)
      expect(leaving("collect", "out-image", targetHandle, {}, collected)).toBe(start)
      expect(leaving("reference-sheet", "sheet", targetHandle)).toBe(start)
      expect(leaving("instagram-scrape", "image", targetHandle)).toBe(start)
      expect(leaving("meta-ads-scrape", "image", targetHandle)).toBe(start)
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
    const startOf = videoRunStarts(nodes, edges, NONE, { makesOutput: () => false, heldOutput: () => { asked++; return undefined } })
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

type Run = "alone" | "whole"
const RUN_KINDS: readonly Run[] = ["alone", "whole"]
const GRAPHS = 3000
/** The limit of a test that plans the runs of every one of them. */
const ALL_GRAPHS = scaledTimeout(15_000)

const ofModel = (graph: StartGraph, provider: string): StartGraph =>
  ({ ...graph, nodes: graph.nodes.map((n) => (n.id === VIDEO_ID ? { ...n, data: { ...n.data, provider } } : n)) })

/** One request of the video: the model it asks for, and the id its credits are reserved under. */
interface SentRequest {
  readonly model: string
  readonly start: VideoRunStart
  readonly creditId: string | undefined
}

/** The requests the server sends for the video: its own code plans the runs, resolves the inputs of each and builds its request. One it refuses is `refused`, or stops the test. */
function requestsOf(graph: StartGraph, run: Run, provider = "grok-i2v", refused?: SentRequest): readonly SentRequest[] {
  const server = loaded(ofModel(graph, provider))
  const { nodes, edges } = server
  const video = nodes.find((n) => n.id === VIDEO_ID)!
  const nodeStates = statesOf(graph, server, rerunIdsOf(graph, run))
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

/** How many runs start from each. */
type RunsByStart = Partial<Record<VideoRunStart, number>>
interface SentRuns extends RunsOfVideo {
  readonly byStart: RunsByStart
}

function sentRunsByStart(graph: StartGraph, run: Run): SentRuns {
  const requests = requestsOf(graph, run)
  const byStart: RunsByStart = {}
  for (const { start } of byModel(requests)[0]!) byStart[start] = (byStart[start] ?? 0) + 1
  return { start: DEAREST_FIRST.find((start) => requests.some((request) => request.start === start))!, count: byModel(requests)[0]!.length, byStart }
}

function sentRuns(graph: StartGraph, run: Run): RunsOfVideo {
  const { start, count } = sentRunsByStart(graph, run)
  return { start, count }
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
  const { nodeRuns, videoRuns } = serverRunsOf(graph.nodes, graph.wires, rerunIdsOf(graph, run))
  return { ...videoRuns(VIDEO_ID)!, ...nodeRuns(VIDEO_ID)! }
}

/** The runs its groups (`groups`, run-groups.ts) start from each: undefined where some cannot be told apart, before the run says how many there are. */
function groupedRuns(graph: StartGraph, run: Run): RunsByStart | undefined {
  const groups = serverRunsOf(graph.nodes, graph.wires, rerunIdsOf(graph, run)).groups(VIDEO_ID)
  if (groups.some(({ rest }) => rest)) return undefined
  const byStart: RunsByStart = {}
  for (const { start, runs } of groups) if (runs > 0) byStart[start!] = (byStart[start!] ?? 0) + runs
  return byStart
}

describe("a video is quoted for the runs the server makes of it, from what their requests start from", () => {
  it.each(START_CASES)("$name", (graph) => {
    for (const run of RUN_KINDS) {
      const quoted = quotedRuns(graph, run)
      const sent = sentRunsByStart(graph, run)
      expect({ quoted: quoted.start, sent: sent.start }, run).toEqual({ quoted: graph.starts[run], sent: graph.starts[run] })
      if (quoted.open) continue
      expect(quoted.count, `${run}: how many`).toBe(sent.count)
      expect(groupedRuns(graph, run), `${run}: how many start from each`).toEqual(sent.byStart)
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

  /** The three topics into a step, whose list fills a List's column, whose rows run the video. */
  const throughAList = (type: string, data: Record<string, unknown>, made: (items: string[]) => Record<string, unknown>, before: string[] | undefined): StartGraph => ({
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
  })
  const FOUND_BEFORE = [undefined, ["x"], ["x", "y"], ["v", "w", "x", "y", "z"]]

  it("a JSON Process that runs three times fills three rows of a List, whatever one run of it found before", () => {
    for (const before of FOUND_BEFORE) {
      const graph = throughAList("json-process", {}, (items) => ({ processedResult: items, __listResults: items }), before)
      expect([quotedRuns(graph, "whole"), sentRuns(graph, "whole")], `${before?.length ?? "no"} parts from before`)
        .toEqual([{ start: "text", count: 3, open: false }, { start: "text", count: 3 }])
    }
  })

  // These two ran once for each topic; a list step takes the whole list in one run now, so a List behind it has a row for each part that run finds.
  it.each([
    { name: "a Split Text", type: "split-text", made: (items: string[]) => ({ splitResults: items, __listResults: items }) },
    { name: "an Extract Field", type: "extract-field", data: { outputType: "list" }, made: (items: string[]) => ({ extractedText: items.join("\n"), __listResults: items }) },
  ])("$name behind a List runs once and fills a row of the next List for each part it finds", ({ type, data, made }) => {
    for (const before of FOUND_BEFORE) {
      const graph = throughAList(type, data ?? {}, made, before)
      const [quoted, sent] = [quotedRuns(graph, "whole"), sentRuns(graph, "whole")]
      // As many as the last run found, and one at least before the first: how many it finds this time is not known.
      expect({ quoted, sent }, `${before?.length ?? "no"} parts from before`)
        .toEqual({ quoted: { start: "text", count: before?.length ?? 1, open: true }, sent: { start: "text", count: before?.length ?? 2 } })
    }
  })

  it.each([
    { name: "its Repeat of three", data: { repeatCount: 3 }, beside: 0, into: "startFrame", least: 3, ofFour: 12 },
    { name: "its two models", data: { providers: ["nano-banana", "seedream"] }, beside: 0, into: "startFrame", least: 2, ofFour: 4 },
    { name: "its Repeat for each of two prompts beside it", data: { repeatCount: 3 }, beside: 2, into: "startFrame", least: 6, ofFour: 12 },
    { name: "its Repeat, a reference each on Image References", data: { repeatCount: 3 }, beside: 0, into: "imageReferences", least: 3, ofFour: 12, start: "images" },
  ])("an image behind a script that is not written yet hands on at least $name", ({ data, beside, into, least, ofFour, start = "frame" }) => {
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
    const quoted = { start, count: least, open: true }
    expect(quotedAndSent(1)).toEqual([quoted, { start, count: least }])
    expect(quotedAndSent(4)).toEqual([quoted, { start, count: ofFour }])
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
    { name: "it holds, while the wire into it brings none", typed: [[""]], between: [[""]], count: 3, start: "frame" },
    // The row picked is blank, so the column is one blank row: its own old picture no longer stands in for it.
    { name: "the List before it was given, one blank row", typed: [[PICTURE, "day"], ["", "night"]], pick: { selectorMode: "list", listExpression: "2" }, between: [[PICTURE]], count: 2, start: "text" },
  ])("a List hands on the pictures $name: the server clears no cell when it starts a run", ({ typed, pick, between, count, start }) => {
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
    for (const run of RUN_KINDS) expect([quotedRuns(graph, run), sentRuns(graph, run)], run).toEqual([{ start, count, open: false }, { start, count }])
  })

  const recordsOf = (count: number) => ({ generatedJson: Array.from({ length: count }, (_, i) => ({ name: `name ${i}` })) })
  const names = (count: number) => Array.from({ length: count }, (_, i) => `name ${i}`)
  const pictures = { id: "pictures", type: "list", data: { columns: [{ handleId: "c1", type: "image-url" }], rows: [[PICTURE], [PICTURE], [PICTURE]] } }
  it.each([
    { name: "the records of a scrape", from: { sourceHandle: "json" } },
    { name: "the JSON an Extract Field takes of them", field: { outputType: "json" }, made: (count: number) => ({ extractedText: names(count).join("\n"), generatedJson: names(count) }) },
  ])("$name, on an Each wire beside three pictures: a run each, as many as the last run found at least", ({ from, field, made }) => {
    const quotedAndSent = (count: number, held?: number) => {
      const graph: StartGraph = {
        nodes: [
          pictures,
          { id: "scrape", type: "web-scrape", data: held ? recordsOf(held) : {} },
          { id: "field", type: "extract-field", data: { ...field, ...(held && made?.(held)) } },
          { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } },
        ],
        wires: [
          { id: "a", source: "scrape", sourceHandle: "json", target: "field", targetHandle: "in" },
          { id: "b", source: from ? "scrape" : "field", sourceHandle: from?.sourceHandle ?? null, target: VIDEO_ID, targetHandle: "prompt", data: { outputMode: "each" } },
          { id: "c", source: "pictures", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "imageReferences" },
        ],
        made: { scrape: recordsOf(count), field: made?.(count) ?? {} },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole")]
    }
    expect(quotedAndSent(5)).toEqual([{ start: "images", count: 3, open: true }, { start: "images", count: 5 }])
    expect(quotedAndSent(5, 5)).toEqual([{ start: "images", count: 5, open: true }, { start: "images", count: 5 }])
  })

  it("the text an Extract Field takes of all the records is one run's, on an Each wire too, and a List's column takes a row for each record", () => {
    const quotedAndSent = (source: string, sourceHandle: string | null, list: boolean, mode?: Record<string, unknown>) => {
      const graph: StartGraph = {
        nodes: [
          { id: "scrape", type: "web-scrape", data: {} },
          { id: "field", type: "extract-field", data: { field: "name" } },
          { id: "lines", type: "list", data: { columns: [{ handleId: "c1", type: "text" }], rows: [[""]] } },
          { id: VIDEO_ID, type: "generate-video", data: { prompt: "a fox" } },
        ],
        wires: [
          { id: "a", source: "scrape", sourceHandle: "json", target: "field", targetHandle: "in", data: mode },
          { id: "b", source, sourceHandle, target: list ? "lines" : VIDEO_ID, targetHandle: list ? "c1_in" : "prompt", data: { outputMode: "each" } },
          { id: "c", source: "lines", sourceHandle: "c1", target: VIDEO_ID, targetHandle: "negative" },
        ],
        made: { scrape: recordsOf(4), field: { extractedText: names(4).join("\n") } },
      }
      return [quotedRuns(graph, "whole"), sentRuns(graph, "whole")]
    }
    const one = [{ start: "text", count: 1, open: false }, { start: "text", count: 1 }]
    expect(quotedAndSent("field", null, false)).toEqual(one)
    expect(quotedAndSent("field", null, false, { outputMode: "each" })).toEqual(one)
    // The column took all of them as one text before.
    expect(quotedAndSent("scrape", "json", true)).toEqual([{ start: "text", count: 1, open: true }, { start: "text", count: 4 }])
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
    { name: "words on Negative", items: true },
    { name: "pictures on Image References", items: false },
  ])("$name that may outnumber three pictures on Image References: references all, whatever drives the runs", ({ items }) => {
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
    const quoted = { start: "images", count: 3, open: true }
    expect(quotedAndSent(2)).toEqual([quoted, { start: "images", count: 3 }])
    expect(quotedAndSent(5)).toEqual([quoted, { start: "images", count: 5 }])
  })

  /** Steps that find their items, or keep some of those they are given. */
  const FINDS: ReadonlySet<string> = new Set(["deduplicate", "extract-field", "filter-list", "merge-lists", "preview", "selector", "sort-list"])
  /** The graphs whose runs are not the ones quoted. */
  const NAMED: NamedDifferences = {
    // Words are no file, and before its first run nothing says whether such a step finds words or links: its runs are quoted at the dearer start.
    "what a step finds is words or links to files": ({ graph, quoted, sent }) =>
      !quoted.open && quoted.count === sent.count && noDearer(sent, quoted) && graph.nodes.some(({ type }) => FINDS.has(type)),
    // It may turn out to hold one item or several, and pictures that each start a run: the dearest start is quoted, and as many runs as any other node is counted for.
    "a list nothing measures before the run": ({ quoted, sent }) => quoted.open && noDearer(sent, quoted),
  }

  it(`over ${GRAPHS} random graphs, each with the video run alone and with every node run`, () => {
    const met = new Set<string>()
    const unnamed: string[] = []
    const unevenly: string[] = []
    for (let seed = 1; seed <= GRAPHS; seed++) {
      const graph = randomStartGraph(seed)
      for (const run of RUN_KINDS) {
        const quoted = quotedRuns(graph, run)
        const { byStart, ...sent } = sentRunsByStart(graph, run)
        if (quoted.start === sent.start && quoted.count === sent.count) {
          const grouped = quoted.open ? undefined : groupedRuns(graph, run)
          if (grouped && DEAREST_FIRST.some((start) => grouped[start] !== byStart[start])) unevenly.push(`seed ${seed}, ${run}: ${JSON.stringify(grouped)} grouped, ${JSON.stringify(byStart)} sent`)
          continue
        }
        const names = namesOf(NAMED, { graph, quoted, sent })
        names.forEach((name) => met.add(name))
        if (names.length === 0) unnamed.push(`seed ${seed}, ${run}: ${quoted.count} from ${quoted.start} quoted, ${sent.count} from ${sent.start} sent`)
      }
    }
    expect(unnamed).toEqual([])
    expect(unevenly).toEqual([])
    // Every difference that is named is met, in whatever order the graphs come.
    expect([...met].sort()).toEqual(Object.keys(NAMED).sort())
  }, ALL_GRAPHS)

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
  }, ALL_GRAPHS)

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
      ofModel(graph, provider).nodes as readonly EstimateNode[], graph.wires as readonly EstimateEdge[],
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
      // Each run is priced at what it starts from. One price, the dearest of theirs, used to stand for them all.
      const quoted = estimated(graph, run, provider)
      if (quoted !== due.reduce((total, credits) => total + credits, 0)) apart.push(`${graph.name}, ${run}: ${quoted} quoted, ${due.join(" + ")} due`)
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

  it(`over ${GRAPHS} random graphs, and for no other run but where a list that is found again fills its References`, () => {
    const { less, more } = quotedOtherwise((graph) => graph)
    expect(less).toEqual([])
    // Whether the run then finds a picture for the rows it is on, nobody can say before it: it is quoted as if it did.
    expect(more.filter((run) => !run.endsWith(", whole"))).toEqual([])
    expect(more.length).toBeLessThan(GRAPHS / 300)
  }, ALL_GRAPHS)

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
  }, ALL_GRAPHS)
})

describe("a saved value of another kind than its field's is read as nothing", () => {
  it.each(ODD_VALUE_CASES)("$name", ({ graphs }) => {
    for (const { name, odd, empty } of graphs) for (const run of RUN_KINDS) expect(quotedRuns(odd, run), `${name}, ${run}`).toEqual(quotedRuns(empty, run))
  })
})
