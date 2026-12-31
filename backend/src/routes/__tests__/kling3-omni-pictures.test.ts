// @test-watches packages/shared/src/__tests__/fixtures/kling3-omni-pictures-parity.json
// @test-units-by-name prices only the video nodes it names (generate-video, image-to-video), and the pictures wired to them
/**
 * A Kling 3 Omni run that sends its frames together with reference images is a
 * render of its own, on rows of its own. Each case of the shared list is priced
 * everywhere the server prices the node: the estimate, an app's listed price and
 * the workflow run itself. Then the route: the chain `POST /v1/quote` runs, what
 * the credit guard holds, and the id the job is held under. The editor's half,
 * over the same list, is
 * frontend/src/components/editor/config-panels/__tests__/kling3-omni-pictures.test.tsx.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const mocks = vi.hoisted(() => ({ jobRows: [] as Array<{ job_type: string; input_data: Record<string, unknown> }> }))

vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "update", "eq", "neq", "in", "is", "not", "order", "limit", "gt", "gte", "lt"]) chain[m] = () => chain
  chain.insert = (row: { job_type: string; input_data: Record<string, unknown> }) => { mocks.jobRows.push(row); return chain }
  chain.single = async () => ({ data: { id: "job-1" }, error: null })
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue({ id: "queue-job-1" }) }, redis: {} }))
vi.mock("@/lib/config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/config.js")>()
  return { ...actual, config: { ...actual.config, KIE_API_KEY: "test-kie-key" }, hasCredits: () => true }
})
vi.mock("@/middleware/credit-guard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../middleware/credit-guard.js")>()),
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "usage-1", creditsReserved: 1, watermark: false }),
}))
// The price table's own rows (the database holds the same ones, seeded by migration).
vi.mock("@/ee/billing/credits.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../ee/billing/credits.js")>()
  return { ...actual, getModelCreditBaseCost: async (id: string) => ({ creditCost: actual.STATIC_CREDIT_COSTS[id]! }) }
})
vi.mock("@/providers/index.js", () => ({
  imageToVideo: vi.fn(), textToVideo: vi.fn(), videoToVideo: vi.fn(), lipSync: vi.fn(), motionTransfer: vi.fn(), videoUpscale: vi.fn(),
}))

import { reservedForVideo } from "../../ee/billing/__tests__/helpers/reserved-for-video.js"
import { CreditsService, STATIC_CREDIT_COSTS, type EstimateEdge, type EstimateNode } from "../../ee/billing/credits.js"
import { videoQueue } from "../../lib/queue.js"
import { reserveCreditsForJob } from "../../middleware/credit-guard.js"
import { resolveNodeInputs } from "../../services/workflow-engine/input-resolver.js"
import { heldOutputOf } from "../../services/workflow-engine/output-extractor.js"
import { buildPayload } from "../../services/workflow-engine/payload-builder.js"
import { seededFromSavedData } from "../../services/workflow-engine/saved-data.js"
import type { SimpleEdge, SimpleNode } from "../../services/workflow-engine/types.js"
import { generateVideoPricing, generateVideoRoutes } from "../generate-video.js"

type Settings = Record<string, unknown>
interface Case { readonly name: string; readonly settings: Settings; readonly pictures: ReadonlyArray<readonly [string, string]>; readonly creditId: string; readonly listedAs?: string }
const { cases: CASES } = JSON.parse(readFileSync(join(__dirname, "../../../../packages/shared/src/__tests__/fixtures/kling3-omni-pictures-parity.json"), "utf8")) as { cases: Case[] }

const PROVIDER = "kling-3-omni"
const PLAIN = "kling-3-omni:5s:720p:audio"
const TOGETHER = "kling-3-omni:frame-refs:5s:720p:audio"
const picture = (n: number | string) => `https://cdn.example/${n}.png`

const video = (settings: Settings = {}, type = "generate-video"): SimpleNode => ({ id: "v", type, data: { provider: PROVIDER, prompt: "a street at dusk", ...settings } })
/** The node a picture comes from, and the output its wire leaves. */
function sourceOf(type: string, i: number): { readonly node: SimpleNode; readonly pip: string } {
  const id = `s${i}`
  switch (type) {
    case "character": return { node: { id, type, data: { characterName: "Mina", sourceImageUrl: picture(i) } }, pip: "characterRef" }
    case "location": return { node: { id, type, data: { locationName: "The pier", sourceImageUrl: picture(i) } }, pip: "locationRef" }
    default: return { node: { id, type: "upload-image", data: type === "empty-upload" ? {} : { url: picture(i) } }, pip: "image" }
  }
}
function graphOf(pictures: Case["pictures"], node: SimpleNode): { nodes: SimpleNode[]; edges: SimpleEdge[] } {
  const sources = pictures.map(([type], i) => sourceOf(type, i))
  return {
    nodes: [...sources.map((source) => source.node), node],
    edges: sources.map(({ node: source, pip }, i) => ({ id: `e${i}`, source: source.id, target: node.id, sourceHandle: pip, targetHandle: pictures[i]![1] })),
  }
}
/** The id a workflow run of the node is held under, built as the engine builds it. */
function heldInAWorkflow({ nodes, edges }: { nodes: SimpleNode[]; edges: SimpleEdge[] }): string {
  const node = nodes.at(-1)!
  const nodeStates = Object.fromEntries(nodes.slice(0, -1).map((n) => [n.id, seededFromSavedData(heldOutputOf(n))]))
  return buildPayload(node, "job-1", resolveNodeInputs(node, edges, nodeStates, nodes), undefined, { nodes, edges, nodeStates }).modelIdentifier
}
const estimated = (nodes: SimpleNode[], edges: SimpleEdge[] | undefined) => CreditsService.estimateWorkflowBaseCredits(nodes as EstimateNode[], edges as EstimateEdge[] | undefined)
/** What the last node of a graph adds to its estimate: a character or a place has a price of its own. */
const lineOf = (nodes: SimpleNode[], edges: SimpleEdge[]) => estimated(nodes, edges) - estimated(nodes.slice(0, -1), [])

describe("a Kling 3 Omni node is priced by the pictures its run sends", () => {
  it.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, { settings, pictures, creditId, listedAs = creditId }) => {
    const { nodes, edges } = graphOf(pictures, video(settings))
    const others = estimated(nodes.slice(0, -1), [])
    expect(STATIC_CREDIT_COSTS[creditId]).toBeGreaterThan(0)
    expect(heldInAWorkflow({ nodes, edges })).toBe(creditId)
    expect(lineOf(nodes, edges)).toBe(STATIC_CREDIT_COSTS[creditId])
    expect(CreditsService.estimateWorkflowBaseListing(nodes, edges, "app")).toMatchObject({ preview: STATIC_CREDIT_COSTS[listedAs]! + others, previewPerMinute: 0 })
  })

  it("an older Image to Video node with a start frame and a reference image too", () => {
    const node = video({ duration: 5 }, "image-to-video")
    for (const [pictures, creditId] of [
      [[["upload-image", "startFrame"]], PLAIN],
      [[["upload-image", "startFrame"], ["upload-image", "imageReferences"]], TOGETHER],
      [[["upload-image", "startFrame"], ["character", "assets"]], TOGETHER],
    ] as const) {
      const { nodes, edges } = graphOf(pictures, node)
      expect(heldInAWorkflow({ nodes, edges })).toBe(creditId)
      expect(lineOf(nodes, edges)).toBe(STATIC_CREDIT_COSTS[creditId])
    }
  })

  it.each(["generate-video", "image-to-video"])("a %s run in a workflow keeps the longer prompt when it sends both", (type) => {
    const node = video({ duration: 5, prompt: "a".repeat(3067), direction: { cameraMotion: "dolly-in" }, negativePrompt: "blurry" }, type)
    const promptWith = (pictures: Case["pictures"]) => {
      const { nodes, edges } = graphOf(pictures, node)
      const nodeStates = Object.fromEntries(nodes.slice(0, -1).map((n) => [n.id, seededFromSavedData(heldOutputOf(n))]))
      return (buildPayload(node, "job-1", resolveNodeInputs(node, edges, nodeStates, nodes), undefined, { nodes, edges, nodeStates }).payload as { prompt: string }).prompt
    }
    for (const beside of [["upload-image", "imageReferences"], ["character", "assets"]] as const) {
      const together = promptWith([["upload-image", "startFrame"], beside])
      expect(together.length, beside[0]).toBeGreaterThan(3072)
      expect(together, beside[0]).toMatch(/dolly/i)
    }
    expect(promptWith([["upload-image", "startFrame"]]).length).toBeLessThanOrEqual(3072)
  })

  it("a picture kept on an older Image to Video node starts its clip", () => {
    const { nodes, edges } = graphOf([["upload-image", "imageReferences"]], video({ duration: 5, imageUrl: picture("own") }, "image-to-video"))
    expect(heldInAWorkflow({ nodes, edges })).toBe(TOGETHER)
    expect(estimated(nodes, edges)).toBe(STATIC_CREDIT_COSTS[TOGETHER])
  })

  it("another model's node is priced as it was, frames beside reference images or not", () => {
    for (const provider of ["kling-3.0", "kling-4", "veo3", "seedance-2"]) {
      const alone = graphOf([["upload-image", "startFrame"]], video({ provider, duration: 8 }))
      const beside = graphOf([["upload-image", "startFrame"], ["upload-image", "imageReferences"]], video({ provider, duration: 8 }))
      expect(estimated(beside.nodes, beside.edges), provider).toBe(estimated(alone.nodes, alone.edges))
    }
  })

  it("with wires that are not known, the dearer of the two", () => {
    expect(estimated([video({ duration: 5 })], undefined)).toBe(STATIC_CREDIT_COSTS[TOGETHER])
    // A node whose wires are known to be none is not one of these: it has no frame, and its run is refused.
    expect(estimated([video({ duration: 5 })], [])).toBe(STATIC_CREDIT_COSTS[PLAIN])
  })
})

describe("a list that runs the node: one price stands for its runs, the dearest of them", () => {
  const list = (id: string, rows: string[]): SimpleNode => ({ id, type: "list", data: { columns: [{ id: "c1", handleId: "c1", name: "Picture", type: "image-url" }], rows: rows.map((cell) => [cell]) } })
  const wire = (source: string, targetHandle: string, sourceHandle = "c1"): SimpleEdge => ({ id: `${source}-${targetHandle}`, source, target: "v", sourceHandle, targetHandle })
  const upload: SimpleNode = { id: "up", type: "upload-image", data: { url: picture("up") } }
  const plain = STATIC_CREDIT_COSTS[PLAIN]!
  const together = STATIC_CREDIT_COSTS[TOGETHER]!

  it.each([
    ["on the start frame, alone", [list("l", [picture(1), picture(2)])], [wire("l", "startFrame")], [plain, plain]],
    ["on the start frame, beside a reference image", [list("l", [picture(1), picture(2)]), upload], [wire("l", "startFrame"), wire("up", "imageReferences", "image")], [together, together]],
    ["on Image References with a blank row, beside a start frame", [list("l", [picture(1), "", picture(3)]), upload], [wire("up", "startFrame", "image"), wire("l", "imageReferences")], [together, together]],
  ] as Array<[string, SimpleNode[], SimpleEdge[], number[]]>)("%s", (_name, sources, edges, runs) => {
    const nodes = [...sources, video({ duration: 5 })]
    expect(reservedForVideo(nodes, edges, "v")).toEqual(runs)
    expect(estimated(nodes, edges)).toBe(Math.max(...runs) * runs.length)
  })

  it("on Image References, alone: each picture is a reference and starts no clip, so the runs are refused as that of one picture there is", () => {
    const nodes = [list("l", [picture(1), picture(2)]), video({ duration: 5 })]
    const edges = [wire("l", "imageReferences")]
    expect(() => reservedForVideo(nodes, edges, "v")).toThrow(/requires an input image/)
    expect(() => reservedForVideo([upload, video({ duration: 5 })], [wire("up", "imageReferences", "image")], "v")).toThrow(/requires an input image/)
    // A run that is charged has a frame, wherever it comes from (`quotesFramesWithReferences`): the quote is that of a frame beside the reference.
    expect(estimated(nodes, edges)).toBe(together * 2)
  })

  it("rows that are never of one run: a frame in one, a reference image in the other", () => {
    const words: SimpleNode = { id: "w", type: "list", data: { columns: [{ id: "t", handleId: "t", name: "Prompt", type: "text" }], rows: [["one"], ["two"]] } }
    const nodes = [list("a", [picture(1), picture(2)]), list("b", ["", ""]), words, video({ duration: 5 })]
    const edges = [wire("a", "startFrame"), wire("b", "imageReferences"), wire("w", "prompt", "t")]
    expect(reservedForVideo(nodes, edges, "v")).toEqual([plain, plain])
    expect(estimated(nodes, edges)).toBe(plain * 2)
  })
})

describe("a request to /v1/generate-video", () => {
  let app: FastifyInstance
  beforeAll(async () => {
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => { req.userId = "00000000-0000-4000-8000-000000000001" })
    // What the credit guard and `POST /v1/quote` read of a request: its pricing chain, its price id, and what it is held at.
    app.post("/price", { preHandler: [...generateVideoPricing.prechecks] }, async (req) => ({
      id: generateVideoPricing.modelResolver(req),
      base: await generateVideoPricing.opts!.computeCredits!(req.body as Record<string, unknown>, req),
    }))
    await app.register(async (i) => { await generateVideoRoutes(i) })
    await app.ready()
  })
  afterAll(async () => { await app?.close() })
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.jobRows.length = 0
  })

  const START = { imageUrl: picture("start") }
  const VOICED = { characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }], dialogue: [{ speaker: "Anna", line: "good morning" }] }
  const refs = (count: number) => ({ referenceImageUrls: Array.from({ length: count }, (_, i) => picture(`ref-${i}`)) })
  const connected = { connectedReferences: [{ id: "c", url: picture("c"), defaultName: "Mina", source: "wired-character", characterSlug: "mina" }] }

  it.each([
    ["a start frame", START, PLAIN],
    ["a start frame and an end frame", { ...START, endFrameUrl: picture("end") }, PLAIN],
    ["reference images alone", refs(3), PLAIN],
    ["a start frame and a reference image", { ...START, ...refs(1) }, TOGETHER],
    ["both frames and reference images, 1080p without sound", { ...START, endFrameUrl: picture("end"), ...refs(2), duration: 9, resolution: "1080p", sound: false }, "kling-3-omni:frame-refs:9s:1080p"],
    ["a start frame and a list with no address in it", { ...START, referenceImageUrls: [] }, PLAIN],
    ["a start frame and a picture given as a named reference", { ...START, ...connected }, TOGETHER],
    ["a start frame sent as a reference image", { ...START, ...refs(6), frameDelivery: "reference" }, PLAIN],
    ["a start frame that has no room among the reference images", { ...START, ...refs(7), frameDelivery: "reference" }, TOGETHER],
    // The lane that gives the clip its voice sends the frame as a frame whatever the request asks.
    ["a character's voice, the frame asked for as a reference image", { ...START, ...refs(1), frameDelivery: "reference", ...VOICED }, TOGETHER],
    ["a character's voice and a start frame", { ...START, ...VOICED }, PLAIN],
  ] as Array<[string, Settings, string]>)("%s", async (_name, sent, creditId) => {
    const payload = { provider: PROVIDER, prompt: "a street at dusk", duration: 5, ...sent }
    const priced = await app.inject({ method: "POST", url: "/price", payload })
    expect(priced.statusCode, priced.body).toBe(200)
    expect(priced.json().id).toBe(creditId)
    // A voiced run holds its voice on top of the clip.
    const clip = STATIC_CREDIT_COSTS[creditId]!
    if ("dialogue" in sent) expect(priced.json().base).toBeGreaterThan(clip)
    else expect(priced.json().base).toBe(clip)

    const res = await app.inject({ method: "POST", url: "/v1/generate-video", payload })
    expect(res.statusCode, res.body).toBe(200)
    expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)![3]).toBe(creditId)
    expect(videoQueue.add).toHaveBeenCalledTimes(1)
    expect(mocks.jobRows.at(-1)!.job_type).toBe("dialogue" in sent ? "voiced-video" : "image-to-video")
  })

  // A prompt near the limit of a plain run, a camera move and a negative prompt.
  const LONG = { prompt: "a".repeat(3067), direction: { cameraMotion: "dolly-in" }, negativePrompt: "blurry, low quality" }
  const queued = () => vi.mocked(videoQueue.add).mock.calls.at(-1)![1] as { prompt: string; negativePrompt?: string }

  it.each([
    ["beside a reference image", { ...START, ...refs(1) }],
    ["beside a reference image, in a character's voice, the frame asked for as a reference image", { ...START, ...refs(1), frameDelivery: "reference", ...VOICED }],
  ] as Array<[string, Settings]>)("a start frame %s keeps the longer prompt of such a run, its camera move with it", async (_name, sent) => {
    const res = await app.inject({ method: "POST", url: "/v1/generate-video", payload: { provider: PROVIDER, duration: 5, ...LONG, ...sent } })
    expect(res.statusCode, res.body).toBe(200)
    expect(queued().prompt.length).toBeGreaterThan(3072)
    expect(queued().prompt).toMatch(/dolly/i)
    expect(queued().negativePrompt).toBe(LONG.negativePrompt)
  })

  it("a start frame alone fits its prompt to the limit of a plain run, the negative prompt included", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/generate-video", payload: { provider: PROVIDER, duration: 5, ...LONG, ...START } })
    expect(res.statusCode, res.body).toBe(200)
    expect(queued().prompt.length).toBeLessThanOrEqual(3072)
  })

  it("leaves room for the line a character speaks: the camera move gives way before the prompt does", async () => {
    const prompt = "a".repeat(3000)
    const send = async (more: Settings) => {
      const res = await app.inject({ method: "POST", url: "/v1/generate-video", payload: { provider: PROVIDER, duration: 5, prompt, direction: { cameraMotion: "dolly-in" }, ...START, ...more } })
      expect(res.statusCode, res.body).toBe(200)
      return queued().prompt
    }
    expect(await send({})).toMatch(/dolly/i)
    expect(await send({ ...VOICED, dialogue: [{ speaker: "Anna", line: "good morning to all of you out there, and welcome aboard" }] })).toBe(prompt)
  })

  it("a request its schema refuses is priced as a plain one, and answered by the route before anything is held", async () => {
    const payload = { provider: PROVIDER, prompt: "a street", ...START, connectedReferences: ["not a reference"] }
    const priced = await app.inject({ method: "POST", url: "/price", payload })
    expect([priced.statusCode, priced.json().id]).toEqual([200, PLAIN])
    const res = await app.inject({ method: "POST", url: "/v1/generate-video", payload })
    expect(res.statusCode).toBe(400)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })
})
