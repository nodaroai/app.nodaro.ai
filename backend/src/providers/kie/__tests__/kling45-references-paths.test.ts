// @test-units-by-name builds and runs only the video node types it names (image-to-video, generate-video, text-to-video) and the asset nodes of its fixture graphs
// @test-watches backend/src/providers/kie/__tests__/fixtures/kling45-reference-graphs.json
/**
 * One Kling 4.5 Preview run shape, four ways to start it: a direct request to
 * the image lane or the text lane, and a workflow's Image to Video, Generate
 * Video and Text to Video nodes. Each builds its own request; the runner is the
 * same. This file sends every shape of frames and reference pictures down each
 * path and holds them to one outcome (decided 2026-12-27): any reference
 * picture makes the run the model's reference request; the pictures go first,
 * a wired start frame after them and an end frame last, each named in the
 * prompt; at 9 pictures the frames stay and the last references are left out.
 * The price id of each request is the row of the seconds and size its send
 * carries, with or without pictures.
 *
 * Every image-lane send goes through the frame dispatch step first, as the
 * router sends it (providers/router.ts `imageToVideo`).
 */
import { readFileSync } from "node:fs"
import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => ({ runKieTask: vi.fn(), safeFetch: vi.fn(), uploadBufferToR2: vi.fn() }))
vi.mock("../client.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../client.js")>()), runKieTask: mocks.runKieTask }))
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: mocks.safeFetch }))
vi.mock("../../../lib/storage.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../lib/storage.js")>()), uploadBufferToR2: mocks.uploadBufferToR2 }))
// The frame fit (a resize to the model's canvas) is not under test: frames go on as they are.
vi.mock("../../../lib/video-frame-fit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/video-frame-fit.js")>()),
  prepareVideoFrames: async (args: { imageUrl?: string; endFrameUrl?: string }) => ({
    ...(args.imageUrl ? { imageUrl: args.imageUrl } : {}),
    ...(args.endFrameUrl ? { endFrameUrl: args.endFrameUrl } : {}),
    applied: [],
  }),
}))

import sharp from "sharp"
import { KieVideoProvider } from "../video.js"
import { KLING_45_PREVIEW_REFERENCE_MODEL } from "../models.js"
import { kling45Request } from "../kling45.js"
import { applyFrameFitAndDelivery } from "../../../lib/video-frame-dispatch.js"
import type { ProviderOptions } from "../../provider.interface.js"
import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import { resolveNodeInputs } from "../../../services/workflow-engine/input-resolver.js"
import type { NodeExecutionState, ResolvedInputs, SimpleEdge, SimpleNode } from "../../../services/workflow-engine/types.js"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { KLING_45_PREVIEW_REFERENCE_PROMPT_MAX, videoRunDurationSec, videoRunReferenceInputsOf } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS } from "../../../ee/billing/credits.js"
import { freeVideoRefusal, freeVideoRequestOf, FREE_VIDEO_LIMITS_DEFAULTS } from "../../../ee/billing/free-video-limits.js"

const MODEL = "kling-4-5-preview"
const START = "https://img.example.test/start.png"
const END = "https://img.example.test/end.png"
const REFS = Array.from({ length: 9 }, (_, i) => `https://img.example.test/r${i + 1}.png`)
const ASKED_SEC = 7
const SIZE = "480p"

interface Shape { readonly start: boolean; readonly end: boolean; readonly refs: number }
interface Sent {
  readonly taskModel: string
  readonly pictures: readonly string[] | undefined
  readonly firstFrame: string | undefined
  readonly lastFrame: string | undefined
  readonly namesOpeningFrame: boolean
  readonly namesClosingFrame: boolean
  readonly duration: unknown
  readonly resolution: unknown
}

let provider: KieVideoProvider
beforeEach(async () => {
  const png = await sharp({ create: { width: 640, height: 360, channels: 3, background: "white" } }).png().toBuffer()
  mocks.runKieTask.mockReset()
  mocks.runKieTask.mockResolvedValue({ resultJson: { resultUrls: ["https://cdn.example.test/out.mp4"] }, taskId: "task-1" })
  mocks.safeFetch.mockReset()
  mocks.safeFetch.mockResolvedValue({ ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) })
  provider = new KieVideoProvider()
})

function lastSend(): Sent {
  const [taskModel, body] = mocks.runKieTask.mock.calls.at(-1)! as [string, Record<string, unknown>]
  const prompt = String(body.prompt ?? "")
  return {
    taskModel,
    pictures: body.image_urls as string[] | undefined,
    firstFrame: body.first_frame_url as string | undefined,
    lastFrame: body.last_frame_url as string | undefined,
    namesOpeningFrame: prompt.includes("as the opening (first) frame"),
    namesClosingFrame: prompt.includes("closing (last) frame"),
    duration: body.duration,
    resolution: body.resolution,
  }
}

/** The image lane as the router sends it: the frame dispatch step, then the runner. */
async function routeImageToVideo(imageUrl: string | undefined, prompt: string | undefined, duration: number | undefined, endFrameUrl: string | undefined, options: ProviderOptions): Promise<void> {
  const shaped = await applyFrameFitAndDelivery({ model: MODEL, imageUrl, endFrameUrl, prompt, options })
  await provider.imageToVideo(shaped.imageUrl ?? "", shaped.prompt, MODEL, duration, shaped.endFrameUrl, shaped.options)
}

const refsOf = (shape: Shape) => (shape.refs > 0 ? REFS.slice(0, shape.refs) : undefined)

/** A direct request, on the lane a caller sends that wiring to. */
async function sendDirect(shape: Shape): Promise<{ sent: Sent; request: Record<string, unknown>; lane: "image-to-video" | "text-to-video" }> {
  const referenceImageUrls = refsOf(shape)
  const request = { provider: MODEL, prompt: "a slow push-in", duration: ASKED_SEC, resolution: SIZE, aspectRatio: "9:16", ...(shape.start ? { imageUrl: START } : {}), ...(shape.end ? { endFrameUrl: END } : {}), ...(referenceImageUrls ? { referenceImageUrls } : {}) }
  if (!shape.start && !shape.end) {
    await provider.textToVideo(request.prompt, MODEL, ASKED_SEC, request.aspectRatio, { referenceImageUrls, resolution: SIZE })
    return { sent: lastSend(), request, lane: "text-to-video" }
  }
  await routeImageToVideo(shape.start ? START : undefined, request.prompt, ASKED_SEC, shape.end ? END : undefined, { referenceImageUrls, resolution: SIZE, aspectRatio: request.aspectRatio })
  return { sent: lastSend(), request, lane: "image-to-video" }
}

/** A workflow node's payload, sent the way its worker sends it. */
async function sendNode(type: "image-to-video" | "generate-video" | "text-to-video", shape: Shape): Promise<{ sent: Sent; request: Record<string, unknown>; lane: "image-to-video" | "text-to-video" }> {
  const inputs: ResolvedInputs = {
    ...(shape.start ? { startFrameUrl: START } : {}),
    ...(shape.end ? { endFrameUrl: END } : {}),
    ...(shape.refs > 0 ? { referenceImageUrls: REFS.slice(0, shape.refs) } : {}),
  }
  const built = buildPayload({ id: "n1", type, data: { provider: MODEL, duration: ASKED_SEC, resolution: SIZE, aspectRatio: "9:16", prompt: "a slow push-in" } }, "job-1", inputs)
  const p = built.payload as { imageUrl?: string; endFrameUrl?: string; prompt?: string; provider?: string; duration?: number; aspectRatio?: string; resolution?: string; referenceImageUrls?: string[]; generationType?: string }
  expect(p.provider).toBe(MODEL)
  if (built.jobName === "text-to-video") {
    await provider.textToVideo(p.prompt ?? "", MODEL, p.duration, p.aspectRatio, { referenceImageUrls: p.referenceImageUrls, resolution: p.resolution })
    return { sent: lastSend(), request: built.payload as Record<string, unknown>, lane: "text-to-video" }
  }
  expect(built.jobName).toBe("image-to-video")
  await routeImageToVideo(p.imageUrl, p.prompt, p.duration, p.endFrameUrl, { referenceImageUrls: p.referenceImageUrls, generationType: p.generationType, resolution: p.resolution, aspectRatio: p.aspectRatio })
  return { sent: lastSend(), request: built.payload as Record<string, unknown>, lane: "image-to-video" }
}

/** What is held is what is sent: the request's price id is the row of the seconds and size on the wire. */
function expectPricedAsSent(where: string, request: Record<string, unknown>, lane: "image-to-video" | "text-to-video", sent: Sent): void {
  const id = buildVideoCreditModelIdentifier(MODEL, request.duration as number, {}, lane, undefined, request.resolution as string, false)
  expect(id, `${where}: price id`).toBe(`${MODEL}:${String(sent.duration)}s:${String(sent.resolution)}`)
  expect(STATIC_CREDIT_COSTS[id], `${where}: a priced row`).toBeGreaterThan(0)
  // No fixed reference-run length: a run with pictures is counted at the length asked.
  expect(videoRunDurationSec(MODEL, ASKED_SEC, videoRunReferenceInputsOf(request, lane)), `${where}: counted length`).toBe(sent.duration)
  // On free credits it is limited as the model's other runs: 3 or 4 seconds at 480p.
  const free = (duration: number) => freeVideoRefusal(freeVideoRequestOf({ ...request, duration }, lane)!, FREE_VIDEO_LIMITS_DEFAULTS)
  expect(free(ASKED_SEC), `${where}: free-credit limit refuses ${ASKED_SEC}s`).not.toBeNull()
  expect(free(4), `${where}: free-credit limit allows 4s`).toBeNull()
}

const text = (extra: Partial<Sent> = {}): Sent => ({ taskModel: "kling-4.5-preview/text-to-video", pictures: undefined, firstFrame: undefined, lastFrame: undefined, namesOpeningFrame: false, namesClosingFrame: false, duration: ASKED_SEC, resolution: SIZE, ...extra })
const reference = (pictures: string[], named: { opening?: boolean; closing?: boolean } = {}): Sent =>
  text({ taskModel: KLING_45_PREVIEW_REFERENCE_MODEL, pictures, namesOpeningFrame: named.opening === true, namesClosingFrame: named.closing === true })

// shape → what reaches the model, on every path that can carry the shape
const CASES: ReadonlyArray<readonly [string, Shape, Sent]> = [
  ["a start frame alone", { start: true, end: false, refs: 0 }, text({ taskModel: "kling-4.5-preview/image-to-video", firstFrame: START })],
  ["a start and an end frame", { start: true, end: true, refs: 0 }, text({ taskModel: "kling-4.5-preview/image-to-video", firstFrame: START, lastFrame: END })],
  ["one reference picture alone", { start: false, end: false, refs: 1 }, reference(REFS.slice(0, 1))],
  ["nine reference pictures alone", { start: false, end: false, refs: 9 }, reference(REFS)],
  ["a start frame beside two reference pictures", { start: true, end: false, refs: 2 }, reference([...REFS.slice(0, 2), START], { opening: true })],
  ["a start and an end frame beside two reference pictures", { start: true, end: true, refs: 2 }, reference([...REFS.slice(0, 2), START, END], { opening: true, closing: true })],
  ["a start frame beside nine reference pictures: the ninth is left out", { start: true, end: false, refs: 9 }, reference([...REFS.slice(0, 8), START], { opening: true })],
  ["a start and an end frame beside nine reference pictures: the last two are left out", { start: true, end: true, refs: 9 }, reference([...REFS.slice(0, 7), START, END], { opening: true, closing: true })],
]

describe.each(CASES)("Kling 4.5 Preview: %s", (_name, shape, expected) => {
  it("a direct request", async () => {
    const { sent, request, lane } = await sendDirect(shape)
    expect(sent).toEqual(expected)
    expectPricedAsSent("direct", request, lane, sent)
  })

  it.each(["image-to-video", "generate-video"] as const)("a workflow %s node", async (type) => {
    // An Image to Video node with nothing in its start slot runs the image lane; with no picture at all it has nothing to run from.
    if (type === "image-to-video" && !shape.start && shape.refs === 0) return
    const { sent, request, lane } = await sendNode(type, shape)
    expect(sent).toEqual(expected)
    expectPricedAsSent(type, request, lane, sent)
    // Pictures with no start frame run from the text lane on a Generate Video node.
    if (type === "generate-video") expect(lane).toBe(shape.start ? "image-to-video" : "text-to-video")
  })

  it("a workflow Text to Video node (no frames)", async () => {
    if (shape.start || shape.end) return
    const { sent, request, lane } = await sendNode("text-to-video", shape)
    expect(lane).toBe("text-to-video")
    expect(sent).toEqual(expected)
    expectPricedAsSent("text-to-video node", request, lane, sent)
  })
})

describe("Kling 4.5 Preview: every reference body is the reference request's own fields", () => {
  it("never carries a frame field, and sends a stated ratio", async () => {
    await sendDirect({ start: true, end: true, refs: 3 })
    const [, body] = mocks.runKieTask.mock.calls.at(-1)! as [string, Record<string, unknown>]
    expect(Object.keys(body).sort()).toEqual(["aspect_ratio", "duration", "image_urls", "prompt", "resolution"])
    expect(body.aspect_ratio).toBe("9:16")
  })
})

/**
 * Real graphs through the workflow run's own two steps (the input resolver,
 * then the payload): uploads on the frame and reference handles, and a
 * Character or a Location on the Assets handle, whose picture the run attaches
 * as a reference picture too. The graphs and the request each must send are
 * one fixture the editor's Run test reads as well (frontend
 * kling45-references-run.test.ts), so the two engines are held to one lane,
 * one pair of frames and one picture list per wiring.
 */
interface GraphExpected { lane: "image" | "text"; startFrame: string | null; endFrame: string | null; referenceImages: string[] }
interface FixtureGraph { name: string; node: "image-to-video" | "generate-video" | "text-to-video"; start: boolean; end: boolean; references: number; character: boolean; location: boolean; prompt: string; expect: GraphExpected }
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/kling45-reference-graphs.json", import.meta.url), "utf8")) as {
  urls: { start: string; end: string; character: string; location: string; references: string[] }
  graphs: FixtureGraph[]
}

/** The fixture's graph as a workflow run holds it. */
function workflowGraph(g: FixtureGraph, data: Record<string, unknown> = {}): { target: SimpleNode; nodes: SimpleNode[]; edges: SimpleEdge[]; states: Record<string, NodeExecutionState> } {
  const unified = g.node === "generate-video"
  const target: SimpleNode = { id: "vid", type: g.node, data: { label: "Clip", provider: MODEL, duration: 5, resolution: "1080p", prompt: g.prompt, ...data } }
  const nodes: SimpleNode[] = [target]
  const edges: SimpleEdge[] = []
  const states: Record<string, NodeExecutionState> = {}
  const upload = (id: string, url: string, targetHandle: string) => {
    nodes.push({ id, type: "upload-image", data: { label: id, imageUrl: url } })
    states[id] = { status: "completed", output: { imageUrl: url } }
    edges.push({ id: `${id}->vid`, source: id, target: "vid", sourceHandle: null, targetHandle })
  }
  if (g.start) upload("start", FIXTURE.urls.start, unified ? "startFrame" : "image")
  if (g.end) upload("end", FIXTURE.urls.end, "endFrame")
  for (let i = 0; i < g.references; i++) upload(`r${i + 1}`, FIXTURE.urls.references[i]!, unified ? "imageReferences" : "references")
  if (g.character) {
    nodes.push({ id: "maya", type: "character", data: { label: "Maya", characterName: "Maya", defaultAssetUrl: FIXTURE.urls.character, canonicalDescription: "Short silver hair, green coat" } })
    states.maya = { status: "completed", output: { imageUrl: FIXTURE.urls.character } }
    edges.push({ id: "maya->vid", source: "maya", target: "vid", sourceHandle: "characterRef", targetHandle: "assets" })
  }
  if (g.location) {
    nodes.push({ id: "loc", type: "location", data: { label: "Old Library", locationName: "Old Library", sourceImageUrl: FIXTURE.urls.location } })
    states.loc = { status: "completed", output: { imageUrl: FIXTURE.urls.location } }
    edges.push({ id: "loc->vid", source: "loc", target: "vid", sourceHandle: "locationRef", targetHandle: "assets" })
  }
  return { target, nodes, edges, states }
}

describe("a Kling 4.5 Preview workflow run sends what the editor's Run of the same wiring sends", () => {
  it.each(FIXTURE.graphs.map((g) => [`${g.node}: ${g.name}`, g] as const))("%s", (_name, g) => {
    const w = workflowGraph(g)
    const built = buildPayload(w.target, "job-1", resolveNodeInputs(w.target, w.edges, w.states, w.nodes), undefined, { nodes: w.nodes, edges: w.edges, nodeStates: w.states })
    const p = built.payload as { provider?: string; imageUrl?: string; endFrameUrl?: string; referenceImageUrls?: string[] }
    expect(p.provider).toBe(MODEL)
    // The text lane sends no frame, whatever the payload carries beside its pictures.
    const sent: GraphExpected = built.jobName === "text-to-video"
      ? { lane: "text", startFrame: null, endFrame: null, referenceImages: p.referenceImageUrls ?? [] }
      : { lane: "image", startFrame: p.imageUrl || null, endFrame: p.endFrameUrl || null, referenceImages: p.referenceImageUrls ?? [] }
    expect(sent).toEqual(g.expect)
  })
})

/**
 * The prompt of a run with pictures is sized by its composer, to the length
 * the reference request takes less the sentence that names a wired frame: a
 * prompt too long for it loses its optional hints first (the composer's own
 * order), and the request builder then has nothing left to cut. Without that
 * the builder's cut took the end of the assembled prompt, whatever stood there.
 */
describe("Kling 4.5 Preview: a long prompt beside pictures is sized before the request is built", () => {
  const SENTENCE_ROOM = 200
  const prose = (chars: number) => "The camera drifts slowly across the harbour at dawn. ".repeat(Math.ceil(chars / 53)).slice(0, chars).trimEnd()

  it.each(["image-to-video", "generate-video"] as const)("a workflow %s node: the composed prompt fits the reference request with its frame sentence, and nothing of it is cut", (type) => {
    const body = prose(KLING_45_PREVIEW_REFERENCE_PROMPT_MAX - SENTENCE_ROOM)
    const inputs: ResolvedInputs = { startFrameUrl: START, referenceImageUrls: REFS.slice(0, 2) }
    const built = buildPayload({ id: "n1", type, data: { provider: MODEL, duration: ASKED_SEC, resolution: SIZE, aspectRatio: "9:16", prompt: body, motionEnabled: true, motion: "dynamic", direction: { style: "anime" } } }, "job-1", inputs)
    const p = built.payload as { prompt: string; imageUrl?: string; referenceImageUrls?: string[] }
    const request = kling45Request({ prompt: p.prompt, firstFrameUrl: p.imageUrl, referenceImageUrls: p.referenceImageUrls, durationSec: ASKED_SEC, resolution: SIZE })
    const sent = String(request.body.prompt)
    expect(sent.length).toBeLessThanOrEqual(KLING_45_PREVIEW_REFERENCE_PROMPT_MAX)
    // The whole composed prompt is on the wire, then the frame sentence: the builder cut nothing.
    expect(sent.startsWith(p.prompt)).toBe(true)
    expect(sent).toContain("as the opening (first) frame")
    // The person's own words are all there.
    expect(sent).toContain(body)
  })

  it("the same node with no picture keeps the model's own, longer limit", () => {
    const body = prose(KLING_45_PREVIEW_REFERENCE_PROMPT_MAX + 5000)
    const built = buildPayload({ id: "n1", type: "generate-video", data: { provider: MODEL, duration: ASKED_SEC, resolution: SIZE, prompt: body } }, "job-1", { startFrameUrl: START })
    expect(String((built.payload as { prompt: string }).prompt)).toContain(body)
  })
})
