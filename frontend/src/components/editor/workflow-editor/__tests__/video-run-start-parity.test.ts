import { beforeEach, describe, expect, it, vi } from "vitest"

const sent = vi.hoisted(() => [] as Array<"image-to-video" | "text-to-video">)
/** What each of those requests was given. */
const given = vi.hoisted(() => [] as string[])
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  generateVideo: async (...args: unknown[]) => (sent.push("image-to-video"), given.push(JSON.stringify(args)), { jobId: "job" }),
  textToVideo: async (...args: unknown[]) => (sent.push("text-to-video"), given.push(JSON.stringify(args)), { jobId: "job" }),
  generateVideoPro: async (...args: unknown[]) => (given.push(JSON.stringify(args)), { jobId: "job" }),
  runEditVideoPro: async (...args: unknown[]) => (given.push(JSON.stringify(args)), { jobId: "job" }),
}))
vi.mock("../poll-job", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../poll-job")>()),
  pollJobWithNodeUpdate: async (_nodeId: string, send: () => Promise<unknown>) => (await send(), "https://cdn.example/clip.mp4"),
}))

import { requestSendsFramesWithReferences } from "@nodaro/shared/models"
import { IMAGE_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { planFanOut } from "@nodaro/shared/workflow"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { isQuotedForFramesWithReferences, RUN_WAITS_FOR_INPUT, videoRuns, videoRunStart } from "@/components/editor/workflow-editor/video-run-start"
import { parseSeedanceRefQuoteKey, seedanceRefQuoteKeyFor, seedanceRefQuoteRequest } from "@/lib/seedance-ref-quote"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import chargedApartOnServer from "../../../../../../backend/src/services/workflow-engine/__tests__/fixtures/video-frames-with-references-server-answers.json"
import serverAnswers from "../../../../../../backend/src/services/workflow-engine/__tests__/fixtures/video-start-server-answers.json"
import { FRAMES_WITH_REFERENCES_CASES } from "../../../../../../packages/render-rules/fixtures/video-frames-with-references-cases"
import { START_CASES } from "../../../../../../packages/render-rules/fixtures/video-start-cases"
import {
  answerOf,
  namesOf,
  randomStartGraph,
  VIDEO_ID,
  type NamedDifferences,
  type QuotedRuns,
  type RunsOfVideo,
  type StartGraph,
} from "../../../../../../packages/render-rules/fixtures/video-start-graphs"
import { ODD_VALUE_CASES } from "../../../../../../packages/render-rules/fixtures/video-start-odd-values"

import { clearedConnectedListRows } from "../clear-run-results"
import { estimateRunCreditLines } from "../estimate-run-credits"
import { executeNode } from "../execute-node"
import { extractNodeOutput } from "../execution-graph"
import { executeNodeForList } from "../list-execution"
import { getListFanOutForNode, resolveNodeInputs } from "../node-input-resolver"
import { withSavedCells } from "../priced-run"
import { getCostFactors, NO_RERUNS, type ExecutionContext } from "../types"

const PICTURE = "https://cdn.example/picture.png"
/** How many random graphs the two comparisons read: as many as the server's test answers for. */
const GRAPHS = 3000
/** Where picture nodes and entities keep a finished picture. */
const SHAPES: ReadonlyArray<Record<string, unknown>> = [
  { url: PICTURE }, { generatedImageUrl: PICTURE }, { generatedMaskUrl: PICTURE }, { maskUrl: PICTURE }, { sourceImageUrl: PICTURE }, { defaultAssetUrl: PICTURE },
  { generatedResults: [{ url: PICTURE }] }, { generatedResults: [{ imageUrl: PICTURE, maskUrl: PICTURE }] },
]
const ENTITIES = ["character", "face", "object", "creature", "location"]

describe("a video is priced from a picture whenever the editor's run hands it one", () => {
  it.each([...IMAGE_PRODUCER_TYPES, ...ENTITIES])("%s", (type) => {
    const counted = (node: WorkflowNode, sourceHandle: string) =>
      videoRunStart("v", [node], [{ id: "e", source: "pic", target: "v", sourceHandle, targetHandle: "startFrame" } as WorkflowEdge]) === "frame"
    const nodeWith = (data: Record<string, unknown>) => ({ id: "pic", type, position: { x: 0, y: 0 }, data }) as unknown as WorkflowNode
    for (const data of SHAPES) {
      const node = nodeWith(data)
      for (const pip of ["image", "mask"]) if (extractNodeOutput(node, pip) === PICTURE) expect(counted(node, pip), `${pip} ${JSON.stringify(data)}`).toBe(true)
    }
    for (const pip of ["image", "mask"]) expect(counted(nodeWith({}), pip), pip).toBe(false)
  })
})

/** Every output that can carry a picture, wired to every input one can reach (the server's twin: generate-video-quote-lane.test.ts). */
describe("the start read off a wire is the one the editor's run gets", () => {
  type Output = { type: string; pip: string | null; data?: Record<string, unknown>; members?: boolean; fed?: boolean }
  const OUTPUTS: readonly Output[] = [
    ...[...IMAGE_PRODUCER_TYPES].filter((type) => type !== "pro-3d-render").map((type) => ({ type, pip: type === "reference-sheet" ? "sheet" : type === "generate-mask" ? "mask" : null })),
    ...ENTITIES.map((type) => ({ type, pip: null, data: { sourceImageUrl: PICTURE } })),
    { type: "reference-sheet", pip: "panels" },
    { type: "pro-3d-render", pip: "stills" },
    ...["c1", "list"].map((pip) => ({ type: "list", pip, data: { columns: [{ handleId: "c1", type: "image-url" }], rows: [[PICTURE]] } })),
    { type: "group", pip: "out-image", members: true },
    { type: "collect", pip: "out-image", fed: true },
  ]
  const HANDLES = ["startFrame", "endFrame", "image", "imageReferences", "references", "assets", "prompt", null]
  const nodeOf = (id: string, type: string, data: Record<string, unknown>, more: object = {}) => ({ id, type, position: { x: 0, y: 0 }, data, ...more }) as unknown as WorkflowNode

  it.each(OUTPUTS)("$type, $pip", ({ type, pip, data, members, fed }) => {
    const still = { shotIndex: 0, frame: 0, assetId: "a", url: PICTURE }
    const source = nodeOf("pic", type, { generatedResults: [{ url: PICTURE, maskUrl: PICTURE, shotStills: [still] }], url: PICTURE, maskUrl: PICTURE, generatedMaskUrl: PICTURE, panelUrls: [PICTURE], ...data })
    const node = nodeOf("v", "generate-video", { provider: "grok-i2v", prompt: "a fox" })
    const nodes = [source, node, ...(members ? [nodeOf("up", "upload-image", { url: PICTURE }, { parentId: "pic" })] : fed ? [nodeOf("up", "upload-image", { url: PICTURE })] : [])]
    const feed = fed ? [{ id: "f", source: "up", target: "pic", sourceHandle: null, targetHandle: "in" } as WorkflowEdge] : []
    const handles = HANDLES.filter((handle) => {
      // The start frame's older id: the server reads an entity on it as the frame, the editor as a reference.
      return !ENTITIES.includes(type) || handle !== "image"
    })
    const apart: string[] = []
    for (const targetHandle of handles) {
      const edges = [{ id: "e", source: "pic", target: "v", sourceHandle: pip, targetHandle } as WorkflowEdge, ...feed]
      useWorkflowStore.setState({ nodes, edges }) // a group and a collected result are read off the store's graph
      const got = resolveNodeInputs(node, nodes, edges)
      const run = got.startFrameUrl || got.endFrameUrl || got.imageUrl ? "frame" : got.referenceImageUrls?.length ? "images" : "text"
      const read = videoRunStart("v", nodes, edges)
      if (read !== run) apart.push(`into ${targetHandle}: read ${read}, the run gets ${run}`)
    }
    expect(apart).toEqual([])
  })
})

const ctx = {
  userId: "u1", projectId: "p1", save: vi.fn(), setIsRunning: vi.fn(), isWorkflowStale: () => false, isStorageError: () => false,
  trackInterval: (interval: unknown) => interval, untrackInterval: () => {},
  setShowStorageExceeded: vi.fn(), setStorageExceededData: vi.fn(), setShowInsufficientCredits: vi.fn(),
} as unknown as ExecutionContext

/** Puts a graph on the canvas, where the editor looks up what a Teleport, a Group or a Collect hands on. */
function draw(graph: StartGraph, provider: string): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const nodes = graph.nodes.map((n) => ({ position: { x: 0, y: 0 }, ...n, data: n.id === VIDEO_ID ? { ...n.data, provider } : n.data })) as unknown as WorkflowNode[]
  const edges = graph.wires as unknown as WorkflowEdge[]
  useWorkflowStore.setState({ nodes, edges })
  return { nodes, edges }
}

/** The runs the editor quotes the video for: of its own Run, or of a server run of these nodes. */
function quotedRuns(graph: StartGraph, rerunIds: ReadonlySet<string> = NO_RERUNS): QuotedRuns {
  const { nodes, edges } = draw(graph, "grok-i2v")
  const video = nodes.find((n) => n.id === VIDEO_ID)!
  return { ...videoRuns(VIDEO_ID, nodes, edges, rerunIds)!, count: getCostFactors(video, nodes, edges, rerunIds).fanOut }
}

/** What a server run executes, by the names its own test gives the two. */
const SERVER_RUNS = {
  alone: () => new Set([VIDEO_ID]),
  whole: (graph: StartGraph) => new Set(graph.nodes.map((n) => n.id)),
} as const

interface SentRuns {
  /** What the dearest of the requests is charged as. */
  readonly lane: (typeof sent)[number]
  readonly count: number
}

/** The requests of the node's own Run; undefined when it sends none (a lone end frame is refused). */
async function requestsOf(graph: StartGraph, provider: string): Promise<SentRuns | undefined> {
  const { nodes, edges } = draw(graph, provider)
  const video = nodes.find((n) => n.id === VIDEO_ID)!
  sent.length = given.length = 0
  const lists = getListFanOutForNode(video, nodes, edges)
  const plan = planFanOut(lists, video.type ?? "", video.data as Record<string, unknown>)
  await (plan ? executeNodeForList(video, plan.items, ctx, plan) : executeNode(video, ctx)).catch(() => {})
  const lane = sent.includes("text-to-video") ? "text-to-video" : sent[0]
  return lane && { lane, count: lists?.items.length ?? 1 }
}

/** The runs the browser makes of the video. A run from reference images is charged as one from text on the first model, as one from a frame on the second. */
async function sentRuns(graph: StartGraph): Promise<RunsOfVideo | undefined> {
  const [seedance, grok] = [await requestsOf(graph, "bytedance-pro"), await requestsOf(graph, "grok-i2v")]
  if (!seedance || !grok) return undefined
  return { start: grok.lane === "text-to-video" ? "text" : seedance.lane === "text-to-video" ? "images" : "frame", count: grok.count }
}

describe("a node's own Run is quoted for the runs the browser makes, from what their requests start from", () => {
  beforeEach(() => useWorkflowStore.setState({ nodes: [], edges: [] }))

  it.each(START_CASES)("$name", async (graph) => {
    const { starts, browserSends = starts.own } = graph
    const quoted = quotedRuns(graph)
    const sent = await sentRuns(graph)
    expect({ quoted: quoted.start, sent: sent?.start }).toEqual({ quoted: starts.own, sent: browserSends })
    if (!quoted.open) expect(quoted.count, "how many").toBe(sent?.count)
    // A server run is quoted here as the server's own tests hold it to what it sends.
    expect(quotedRuns(graph, SERVER_RUNS.alone()).start, "a server run of it").toBe(starts.alone)
    expect(quotedRuns(graph, SERVER_RUNS.whole(graph)).start, "a run of every node").toBe(starts.whole)
  })

  /** The graphs whose own Run is not the one quoted. */
  const NAMED: NamedDifferences = {
    // The browser sends a Meta Ads or Instagram picture wired there as a reference; the server, and the quote, take it as the start frame.
    "a scraped picture on Image References": ({ graph, quoted, sent }) => graph.scrapedReference && quoted.start === "frame" && sent.start === "images" && quoted.count === sent.count,
  }

  /** In three parts, so that no test runs long. */
  it.each([1, 2, 3])(`over ${GRAPHS} random graphs, but for the one in ten that sends nothing: part %i of 3`, async (part) => {
    const met = new Set<string>()
    const unnamed: string[] = []
    for (let seed = part; seed <= GRAPHS; seed += 3) {
      const graph = randomStartGraph(seed)
      const quoted = quotedRuns(graph)
      const sent = await sentRuns(graph)
      if (!sent || (quoted.start === sent.start && quoted.count === sent.count)) continue
      const names = namesOf(NAMED, { graph, quoted, sent })
      names.forEach((name) => met.add(name))
      if (names.length === 0) unnamed.push(`seed ${seed}: ${quoted.count} from ${quoted.start} quoted, ${sent.count} from ${sent.start} sent`)
    }
    expect(unnamed).toEqual([])
    expect([...met]).toEqual(Object.keys(NAMED))
  })
})

describe("a video of a model that charges a run with frames and reference images together apart is quoted for one when a run of it is", () => {
  beforeEach(() => useWorkflowStore.setState({ nodes: [], edges: [] }))

  const PROVIDER = "kling-3-omni"
  function isQuotedApart(graph: StartGraph, rerunIds?: ReadonlySet<string>): boolean {
    const { nodes, edges } = draw(graph, PROVIDER)
    return isQuotedForFramesWithReferences(PROVIDER, nodes.find((n) => n.id === VIDEO_ID)!, nodes, edges, rerunIds)
  }
  /** Whether one of the requests of its own Run is charged apart; undefined when none is charged: this model makes nothing from text, and the text endpoint refuses it. */
  async function isSentApart(graph: StartGraph): Promise<boolean | undefined> {
    await requestsOf(graph, PROVIDER)
    const requests = given.filter((_, i) => sent[i] === "image-to-video").map((request) => (JSON.parse(request) as [Record<string, unknown>])[0])
    return requests.length > 0
      ? requests.some(({ startFrameUrl, endFrameUrl, referenceImageUrls, frameDelivery }) => requestSendsFramesWithReferences({ provider: PROVIDER, imageUrl: startFrameUrl, endFrameUrl, referenceImageUrls, frameDelivery }))
      : undefined
  }

  it.each(FRAMES_WITH_REFERENCES_CASES)("$name", async ({ both, ...graph }) => {
    expect({ quoted: isQuotedApart(graph), sent: await isSentApart(graph) }).toEqual({ quoted: both.own, sent: both.own })
    // A server run is quoted here as the server's own tests hold it to what it sends.
    expect({ alone: isQuotedApart(graph, SERVER_RUNS.alone()), whole: isQuotedApart(graph, SERVER_RUNS.whole(graph)) }).toEqual({ alone: both.alone, whole: both.whole })
  })

  it.each([1, 2, 3])(`over ${GRAPHS} random graphs, and for no other run: part %i of 3`, async (part) => {
    const apart: string[] = []
    const met = new Set<boolean | undefined>()
    for (let seed = part; seed <= GRAPHS; seed += 3) {
      const graph = randomStartGraph(seed)
      const sent = await isSentApart(graph)
      met.add(sent)
      if (sent !== undefined && isQuotedApart(graph) !== sent) apart.push(`seed ${seed}: ${sent ? "sent, not quoted" : "quoted, not sent"}`)
    }
    expect(apart).toEqual([])
    expect(met.has(true) && met.has(false)).toBe(true)
  })

  it.each(["alone", "whole"] as const)(`as the server quotes its run of the video %s, over ${GRAPHS} random graphs`, (run) => {
    const quoted = Array.from({ length: GRAPHS }, (_, i) => i + 1).filter((seed) => {
      const graph = randomStartGraph(seed)
      return isQuotedApart(graph, SERVER_RUNS[run](graph))
    })
    expect(quoted.join(" ")).toBe(chargedApartOnServer[run])
  })
})

/** Three clips, or three sounds, on an Each wire into a video's references of that medium, from a List, a Group or a Collect. */
function referencesFrom(holder: string, medium: "video" | "audio", type = "generate-video"): { graph: StartGraph; urls: readonly string[] } {
  const urls = [1, 2, 3].map((name) => `https://cdn.example/${name}.${medium === "video" ? "mp4" : "mp3"}`)
  const inList = holder === "list"
  const column = { columns: [{ handleId: "c1", type: `${medium}-url` }], rows: urls.map((url) => [url]) }
  const members = inList ? [] : urls.map((url, i) => ({ id: `member${i}`, type: `upload-${medium}`, data: { url }, ...(holder === "group" && { parentId: "held" }) }))
  const nodes = [{ id: "held", type: holder, data: inList ? column : {} }, ...members, { id: VIDEO_ID, type, data: { prompt: "a fox" } }]
  const wires = [
    ...(holder === "collect" ? members : []).map(({ id }) => ({ id, source: id, sourceHandle: null, target: "held", targetHandle: "in" })),
    { id: "w", source: "held", sourceHandle: inList ? "c1" : `out-${medium}`, target: VIDEO_ID, targetHandle: `${medium}References`, data: { outputMode: "each" } },
  ]
  return { graph: { nodes, wires, made: {} }, urls }
}

describe.each(["list", "group", "collect"])("a clip or a sound of a %s that drives a run", (holder) => {
  it.each([["video", "referenceVideoUrls"], ["audio", "referenceAudioUrls"]] as const)("is its %s reference, never its start frame", async (medium, field) => {
    const { graph, urls } = referencesFrom(holder, medium)
    await requestsOf(graph, "seedance-2-5")
    expect(sent).toEqual(urls.map(() => "text-to-video"))
    expect(given.map((request) => urls.filter((url) => request.includes(`"${field}":["${url}"]`)))).toEqual(urls.map((url) => [url]))
  })

  it.each([["video", "extendVideoUrl", (url: string) => url], ["audio", "referenceAudioUrls", (url: string) => [url]]] as const)("is a Generate Video Pro run's source clip or its sound: %s", async (medium, field, as) => {
    const { graph, urls } = referencesFrom(holder, medium, "generate-video-pro")
    await requestsOf(graph, "seedance-2-5")
    const requests = given.map((request) => (JSON.parse(request) as [Record<string, unknown>])[0])
    expect(requests.map((request) => ({ [field]: request[field], startFrameUrl: request.startFrameUrl }))).toEqual(urls.map((url) => ({ [field]: as(url), startFrameUrl: undefined })))
  })
})

describe("a Generate Video Pro's own Run sends its length in seconds", () => {
  const video = (data: Record<string, unknown>) => ({ id: VIDEO_ID, type: "generate-video-pro", data: { prompt: "a fox", ...data } })
  const wire = (targetHandle: string) => [{ id: "w", source: "from", sourceHandle: null, target: VIDEO_ID, targetHandle }]
  it.each([
    ["set on the node", { nodes: [video({ duration: 30 })], wires: [] }, 30],
    ["wired from a Duration node", { nodes: [{ id: "from", type: "duration", data: { seconds: 30 } }, video({ duration: 8 })], wires: wire("settings") }, 30],
    ["mapped from a text", { nodes: [{ id: "from", type: "text-prompt", data: { text: "30 seconds" } }, video({ duration: 8, fieldMappings: { duration: { sourceNodeId: "from" } } })], wires: [] }, 30],
    ["not set", { nodes: [video({})], wires: [] }, 8],
  ])("%s", async (_name, graph, seconds) => {
    await requestsOf({ ...graph, made: {} } as unknown as StartGraph, "seedance-2")
    expect(given.map((request) => (JSON.parse(request) as [Record<string, unknown>])[0].duration)).toEqual([seconds])
  })
})

describe("an Edit Video Pro's own Run sends its span in seconds, and its price is asked for the same", () => {
  const clip = { id: "clip", type: "upload-video", data: { url: "https://cdn.example/clip.mp4" } }
  const wires = [{ id: "w", source: "clip", sourceHandle: null, target: VIDEO_ID, targetHandle: "video" }]
  const edit = (data: Record<string, unknown>) => ({ id: VIDEO_ID, type: "edit-video-pro", data: { prompt: "a fox", ...data } })
  const spanOf = (sentOrAsked: Record<string, unknown>) => ({ spanStart: sentOrAsked.spanStart, spanEnd: sentOrAsked.spanEnd })
  it.each([
    ["numbers", { spanStart: 3, spanEnd: 12.5 }, { spanStart: 3, spanEnd: 12.5 }],
    ["text", { spanStart: "3s", spanEnd: "12.5 seconds" }, { spanStart: 3, spanEnd: 12.5 }],
    ["a start alone", { spanStart: 5 }, { spanStart: 5, spanEnd: 13 }],
    ["neither", {}, { spanStart: 0, spanEnd: 8 }],
  ])("given as %s", async (_name, data, span) => {
    const graph = { nodes: [clip, edit(data)], wires, made: {} } as unknown as StartGraph
    await requestsOf(graph, "seedance-2")
    expect(given.map((request) => spanOf((JSON.parse(request) as [Record<string, unknown>])[0]))).toEqual([span])
    const { nodes, edges } = draw(graph, "seedance-2")
    const asked = parseSeedanceRefQuoteKey(seedanceRefQuoteKeyFor(nodes.find((n) => n.id === VIDEO_ID)!, nodes, edges)!)
    expect(spanOf(asked!.runQuote!.params)).toEqual(span)
  })
})

it.each(["group", "collect"])("a run from a %s's clip, or to its sound, is priced as one whose length is not known", (holder) => {
  const asked = (medium: "video" | "audio", provider: string) => {
    const { nodes, edges } = draw(referencesFrom(holder, medium).graph, provider)
    return seedanceRefQuoteRequest(nodes.find((n) => n.id === VIDEO_ID)!, nodes, edges, NO_RERUNS, true)
  }
  expect(asked("video", "seedance-2-5")).toMatchObject({ referenceVideoUrls: [], unknownReferenceVideos: 1 })
  expect(asked("audio", "kling-4")).toMatchObject({ referenceVideoUrls: [], unknownSoundtrack: true })
})

describe("the editor quotes a server run as the server does", () => {
  beforeEach(() => useWorkflowStore.setState({ nodes: [], edges: [] }))

  /** The server's own answers, which its test holds to the requests it sends (video-run-start.test.ts). */
  it.each(["alone", "whole"] as const)(`the video %s, over ${GRAPHS} random graphs`, (run) => {
    const answers = serverAnswers[run].flatMap((line) => line.split(" "))
    expect(answers).toHaveLength(GRAPHS)
    const apart = answers.flatMap((answer, i) => {
      const graph = randomStartGraph(i + 1)
      const quoted = answerOf(quotedRuns(graph, SERVER_RUNS[run](graph)))
      return quoted === answer ? [] : [`seed ${i + 1}: ${quoted} in the editor, ${answer} on the server`]
    })
    expect(apart).toEqual([])
  })
})

describe("the credits a node's own Run shows are the price of the requests it sends", () => {
  beforeEach(() => useWorkflowStore.setState({ nodes: [], edges: [] }))

  const PROVIDER = "bytedance-pro"
  /** Stand-in prices of this model's two requests: from text it renders, and charges, another clip than from a picture. */
  const PRICES = { "image-to-video": 60, "text-to-video": 130 } as const
  const priceOf = (() => {
    const video = { id: VIDEO_ID, type: "generate-video", data: { provider: PROVIDER, prompt: "a fox" } } as unknown as WorkflowNode
    const photo = { id: "photo", type: "upload-image", data: { url: PICTURE } } as unknown as WorkflowNode
    const wired = [{ id: "w", source: "photo", target: VIDEO_ID, sourceHandle: null, targetHandle: "startFrame" } as WorkflowEdge]
    const prices = new Map([[getModelIdentifier(video, wired, [photo, video]), PRICES["image-to-video"]], [getModelIdentifier(video, [], [video]), PRICES["text-to-video"]]])
    return (id: string) => prices.get(id)
  })()

  it.each(START_CASES.filter(({ nodes, browserSends }) => !browserSends && !nodes.some((n) => n.data.providers)))("$name", async (graph) => {
    if (quotedRuns(graph).open) return
    const sent = (await requestsOf(graph, PROVIDER))!
    const { nodes, edges } = draw(graph, PROVIDER)
    const [line] = estimateRunCreditLines(nodes.filter((n) => n.id === VIDEO_ID), nodes, edges, priceOf, "browser")
    // One price stands for all the runs of a node: the dearest of theirs.
    expect(line!.credits).toBe(sent.count * PRICES[sent.lane])
  })
})

describe("what a video is quoted for when a graph is not whole yet", () => {
  it("a List an app's page waits for may hold a row for every one beside it", () => {
    const list = (id: string, rows: string[][], data: Record<string, unknown> = {}) =>
      ({ id, type: "list", data: { columns: [{ handleId: "c1", type: "image-url" }, { handleId: "c2", type: "text" }], rows, ...data } }) as unknown as WorkflowNode
    const edges = [
      { id: "a", source: "scenes", target: VIDEO_ID, sourceHandle: "c1", targetHandle: "startFrame" },
      { id: "b", source: "prompts", target: VIDEO_ID, sourceHandle: "c2", targetHandle: "prompt" },
    ] as WorkflowEdge[]
    const startWith = (data: Record<string, unknown>) => videoRunStart(VIDEO_ID, [list("scenes", [[PICTURE, ""], ["", "y"]]), list("prompts", [["", ""]], data)], edges)
    expect(startWith({})).toBe("frame")
    expect(startWith({ [RUN_WAITS_FOR_INPUT]: true })).toBe("text")
  })

  it("the cells of a List that a wire filled last time are read as a run's start leaves them, empty; of a run started elsewhere, as they are saved", () => {
    const list = { id: "scenes", type: "list", data: { columns: [{ handleId: "c1", type: "image-url", connectedSourceId: "photo" }], rows: [[PICTURE]] } } as unknown as WorkflowNode
    const cleared = { ...list, data: { ...list.data, rows: clearedConnectedListRows(list) } } as WorkflowNode
    const wires = [
      { id: "a", source: "photo", target: "scenes", sourceHandle: null, targetHandle: "c1_in" },
      { id: "b", source: "scenes", target: VIDEO_ID, sourceHandle: "c1", targetHandle: "startFrame" },
    ] as WorkflowEdge[]
    const photo = { id: "photo", type: "upload-image", data: {} } as unknown as WorkflowNode
    expect([list, cleared].map((scenes) => videoRunStart(VIDEO_ID, [photo, scenes], wires))).toEqual(["text", "text"])
    expect([list, cleared].map((scenes) => videoRunStart(VIDEO_ID, withSavedCells([photo, scenes]), wires, SERVER_RUNS.alone()))).toEqual(["frame", "text"])
  })

  it.each(ODD_VALUE_CASES)("$name, of another kind than its field's, is read as nothing", ({ graphs }) => {
    for (const { name, odd, empty } of graphs) for (const rerunIds of [NO_RERUNS, SERVER_RUNS.alone(), SERVER_RUNS.whole(odd)]) {
      expect(quotedRuns(odd, rerunIds), `${name}, a run of ${[...rerunIds].join() || "its own"}`).toEqual(quotedRuns(empty, rerunIds))
    }
  })
})
