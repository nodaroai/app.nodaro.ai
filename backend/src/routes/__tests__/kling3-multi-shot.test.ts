// @test-watches packages/shared/src/__tests__/fixtures/kling3-multi-shot-parity.json
// @test-units-by-name prices only the node types it names (generate-video, image-to-video, text-to-video, video-sfx, loop-video, trim-video)
/**
 * One Kling 3.0 node, one clip. With multi-shot on, a run renders its shots'
 * lengths added up, always with sound, whatever length and sound the node
 * itself says. Each case of the shared list is taken the whole way: the
 * server's estimate and an app's listed price, a workflow run (its price, its
 * job, the request its runner sends the model), and both video routes (the
 * chain `POST /v1/quote` runs, the hold, the job row, the request). All of them
 * name one clip. The editor's half, over the same list, is
 * frontend/src/components/editor/config-panels/__tests__/kling3-multi-shot.test.tsx.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const mocks = vi.hoisted(() => ({
  imageToVideo: vi.fn(),
  textToVideo: vi.fn(),
  fetch: vi.fn(),
  jobRows: [] as Array<{ input_data: Record<string, unknown> }>,
}))

vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "update", "eq", "neq", "in", "is", "not", "order", "limit", "gt", "gte", "lt"]) chain[m] = () => chain
  chain.insert = (row: { input_data: Record<string, unknown> }) => { mocks.jobRows.push(row); return chain }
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
  imageToVideo: mocks.imageToVideo,
  textToVideo: mocks.textToVideo,
  videoToVideo: vi.fn(),
  lipSync: vi.fn(),
  motionTransfer: vi.fn(),
  videoUpscale: vi.fn(),
}))

import { generatedVideoRenderedSec } from "@nodaro/render-rules"
import { CreditsService, STATIC_CREDIT_COSTS, getNodeModelIdentifier } from "../../ee/billing/credits.js"
import { videoQueue } from "../../lib/queue.js"
import { reserveCreditsForJob, type RoutePricing } from "../../middleware/credit-guard.js"
import { KieVideoProvider } from "../../providers/kie/video.js"
import { buildStatsKey } from "../../services/execution-stats.js"
import { resolveNodeInputs } from "../../services/workflow-engine/input-resolver.js"
import { buildPayload } from "../../services/workflow-engine/payload-builder.js"
import type { NodeExecutionState, SimpleEdge, SimpleNode } from "../../services/workflow-engine/types.js"
import { videoAIHandlers } from "../../workers/handlers/video-ai.js"
import { generateVideoPricing, generateVideoRoutes } from "../generate-video.js"
import { textToVideoPricing, textToVideoRoutes } from "../text-to-video.js"

type Settings = Record<string, unknown>
interface Case { readonly name: string; readonly settings: Settings; readonly savedOnly?: true; readonly seconds: number; readonly sound: boolean; readonly mode: string; readonly creditId: string }
const F = JSON.parse(readFileSync(join(__dirname, "../../../../packages/shared/src/__tests__/fixtures/kling3-multi-shot-parity.json"), "utf8")) as {
  cases: Case[]
  refused: Array<{ name: string; settings: Settings; problem: string }>
}

const PROVIDER = "kling-3.0"
const USER = "00000000-0000-4000-8000-000000000001"
const START = "https://cdn.example/start.png"
const PROMPT = "a street at dusk"
const SENT = "the provider call is all this test reads"
const NODE_TYPES = ["generate-video", "image-to-video", "text-to-video"] as const
const ROUTES = ["/v1/generate-video", "/v1/text-to-video"] as const

let app: FastifyInstance

beforeAll(async () => {
  vi.stubGlobal("fetch", mocks.fetch)
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => { req.userId = USER })
  // What the credit guard and `POST /v1/quote` read of a request: its pricing chain, then its price id.
  const priced = (url: string, pricing: RoutePricing) =>
    app.post(`/price${url}`, { preHandler: [...pricing.prechecks] }, async (req) => ({ id: pricing.modelResolver(req), limits: req.freeVideoRequest }))
  priced("/v1/generate-video", generateVideoPricing)
  priced("/v1/text-to-video", textToVideoPricing)
  await app.register(async (i) => { await generateVideoRoutes(i) })
  await app.register(async (i) => { await textToVideoRoutes(i) })
  await app.ready()
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await app?.close()
})
beforeEach(() => {
  vi.clearAllMocks()
  mocks.jobRows.length = 0
  mocks.imageToVideo.mockRejectedValue(new Error(SENT))
  mocks.textToVideo.mockRejectedValue(new Error(SENT))
  // The model's own answer to the request: read, then stopped.
  mocks.fetch.mockImplementation(async () => new Response(JSON.stringify({ code: 500, msg: "stop" })))
})

/** What the queued job's runner sends the model: the worker's own handler, then the Kling 3.0 runner's own request. */
async function sentToModel(jobName: string, data: unknown) {
  await expect(videoAIHandlers[jobName]!(
    { name: jobName, data, id: "bull-1", updateProgress: vi.fn() } as never,
    { jobId: "job-1", jobUserId: USER, usageLogId: "usage-1", shouldWatermark: false },
  )).rejects.toThrow(SENT)
  const call = (jobName === "text-to-video" ? mocks.textToVideo : mocks.imageToVideo).mock.calls.at(-1)! as unknown[]
  const [duration, options] = jobName === "text-to-video" ? [call[2], call[4]] : [call[3], call[5]]
  await expect(new KieVideoProvider().textToVideo(PROMPT, PROVIDER, duration as number | undefined, "16:9", options as never)).rejects.toThrow()
  const { input } = JSON.parse((mocks.fetch.mock.calls.at(-1)![1] as { body: string }).body) as { input: Record<string, unknown> }
  return { seconds: Number(input.duration), sound: input.sound, mode: input.mode, shots: input.multi_prompt }
}

const nodeOf = (type: string, settings: Settings): SimpleNode => ({ id: "v", type, data: { provider: PROVIDER, prompt: PROMPT, ...settings } })
/** The clip and the shots a case's request carries. */
const requestOf = ({ settings, seconds, sound, mode }: Case) => {
  const shots = settings.multiShot === true && Array.isArray(settings.shots) && settings.shots.length > 0 ? settings.shots : undefined
  return { seconds, sound, mode, shots }
}
/** A node's settings as the editor's own Run sends them. */
const bodyOf = (settings: Settings) => {
  const { kling3Mode, kling3Sound, ...rest } = settings
  return { provider: PROVIDER, prompt: PROMPT, ...rest, mode: rest.mode ?? kling3Mode, sound: rest.sound ?? kling3Sound }
}
const requestBody = (url: string, settings: Settings) => ({ ...bodyOf(settings), ...(url === "/v1/generate-video" ? { imageUrl: START } : {}) })

describe("a Kling 3.0 node is priced at the clip its run renders", () => {
  const cases = F.cases.map((c) => [c.name, c] as const)

  it.each(cases)("the server's estimate and an app's listed price: %s", (_name, { settings, creditId }) => {
    for (const type of NODE_TYPES) {
      const node = nodeOf(type, settings)
      expect(getNodeModelIdentifier(node), type).toBe(creditId)
      expect(CreditsService.estimateWorkflowBaseCredits([node], []), type).toBe(STATIC_CREDIT_COSTS[creditId])
      expect(CreditsService.estimateWorkflowBaseListing([node], [], "app"), type).toMatchObject({ preview: STATIC_CREDIT_COSTS[creditId], previewPerMinute: 0 })
    }
  })

  it.each(cases)("a workflow run: %s", async (_name, c) => {
    for (const type of NODE_TYPES) {
      const node = nodeOf(type, c.settings)
      for (const inputs of type === "text-to-video" ? [{}] : type === "generate-video" ? [{ startFrameUrl: START }, {}] : [{ startFrameUrl: START, imageUrl: START }]) {
        const built = buildPayload(node, "job-1", inputs, undefined, { nodes: [node], edges: [], nodeStates: {} })
        expect(built.modelIdentifier, type).toBe(c.creditId)
        // The clip the job says it is: what its hold's checks, its row and its queue read.
        expect([Number(built.payload.duration), built.payload.sound ?? true], type).toEqual([c.seconds, c.sound])
        expect(await sentToModel(built.jobName, built.payload), type).toEqual(requestOf(c))
      }
    }
  })

  it.each(F.cases.filter((c) => !c.savedOnly).map((c) => [c.name, c] as const))("both routes, and their quote: %s", async (_name, c) => {
    for (const url of ROUTES) {
      const payload = requestBody(url, c.settings)
      const priced = await app.inject({ method: "POST", url: `/price${url}`, payload })
      expect(priced.statusCode, priced.body).toBe(200)
      expect(priced.json(), url).toMatchObject({ id: c.creditId, limits: { provider: PROVIDER, duration: c.seconds } })

      const res = await app.inject({ method: "POST", url, payload })
      expect(res.statusCode, res.body).toBe(200)
      expect(vi.mocked(reserveCreditsForJob).mock.calls.at(-1)![3], url).toBe(c.creditId)
      const recorded = mocks.jobRows.at(-1)!.input_data
      expect([Number(recorded.duration), recorded.sound ?? true], url).toEqual([c.seconds, c.sound])
      const [jobName, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)!
      expect(await sentToModel(jobName, queued), url).toEqual(requestOf(c))
    }
  })
})

describe("shots that cannot make a clip are refused before anything is held", () => {
  it.each(F.refused.map((c) => [c.name, c] as const))("%s", async (_name, { settings, problem }) => {
    const refusal = { error: { code: "validation_error", message: problem } }
    for (const url of ROUTES) {
      for (const at of [`/price${url}`, url]) {
        const res = await app.inject({ method: "POST", url: at, payload: requestBody(url, settings) })
        expect([res.statusCode, res.json()], at).toEqual([400, refusal])
      }
    }
    expect(mocks.jobRows).toEqual([])
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
    for (const type of NODE_TYPES) {
      const node = nodeOf(type, settings)
      const build = (n: SimpleNode) => () => buildPayload(n, "job-1", { startFrameUrl: START, imageUrl: START }, undefined, { nodes: [n], edges: [], nodeStates: {} })
      expect(build(node), type).toThrow(`${problem} Nothing was charged.`)
      // Multi-shot off, or another model: the shots left on the node are not read.
      expect(build({ ...node, data: { ...node.data, multiShot: false } }), type).not.toThrow()
      expect(build({ ...node, data: { ...node.data, provider: "kling" } }), type).not.toThrow()
    }
  })

  it("another model's request is left as it is, shots and all", async () => {
    const [{ settings }] = F.refused
    for (const provider of ["kling", "kling-turbo"]) {
      const res = await app.inject({ method: "POST", url: "/price/v1/text-to-video", payload: { ...bodyOf(settings), provider, duration: 5 } })
      expect([res.statusCode, res.json().id], provider).toEqual([200, `${provider}:5s`])
    }
  })
})

describe("a run with a character voice renders one shot of its own length", () => {
  it("is priced at that length, and its shots are not sent to the model", async () => {
    const payload = {
      ...bodyOf({ duration: 5, multiShot: true, shots: [{ prompt: "a", duration: 12 }, { prompt: "b", duration: 6 }] }),
      imageUrl: START, characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }], dialogue: [{ speaker: "Anna", line: "good morning" }],
    }
    const priced = await app.inject({ method: "POST", url: "/price/v1/generate-video", payload })
    expect([priced.statusCode, priced.json().id]).toEqual([200, "kling-3.0:5s:1080p:audio"])
    const res = await app.inject({ method: "POST", url: "/v1/generate-video", payload })
    expect(res.statusCode, res.body).toBe(200)
    const [jobName, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)!
    expect(jobName).toBe("voiced-video")
    expect(await sentToModel(jobName, queued)).toEqual({ seconds: 5, sound: true, mode: "pro", shots: undefined })
  })
})

describe("a step after a multi-shot node is priced by the clip it is handed", () => {
  const FIVE_SHOTS = F.cases.find((c) => c.name === "five shots, longer than the node's own length")!
  const STEPS: SimpleNode[] = [
    { id: "s", type: "video-sfx", data: {} },
    { id: "s", type: "loop-video", data: { mode: "repeat", repeatCount: 10 } },
  ]
  /** The step's part of the estimate and of the listing, after a node with `settings`. */
  const stepPrices = (type: string, settings: Settings, step: SimpleNode) => {
    const node = nodeOf(type, settings)
    const edges: SimpleEdge[] = [{ id: "e", source: "v", target: "s", sourceHandle: "video", targetHandle: step.type === "video-sfx" ? "video" : "in" }]
    const own = CreditsService.estimateWorkflowBaseCredits([node], [])
    return {
      estimate: CreditsService.estimateWorkflowBaseCredits([node, step], edges) - own,
      listed: CreditsService.estimateWorkflowBaseListing([node, step], edges, "app").preview - own,
    }
  }

  it("the estimate and the listing: as after a plain clip of the shots' total", () => {
    for (const type of NODE_TYPES) {
      for (const step of STEPS) {
        const after = stepPrices(type, FIVE_SHOTS.settings, step)
        expect(after, `${type} ${step.type}`).toEqual(stepPrices(type, { duration: 15 }, step))
        // Dearer than after a clip of the node's own 4 seconds, so the comparison above says something.
        expect(after.estimate, `${type} ${step.type}`).toBeGreaterThan(stepPrices(type, { duration: 4 }, step).estimate)
      }
    }
  })

  it("the run hands the step the shots' total", () => {
    for (const type of NODE_TYPES) {
      const node = nodeOf(type, FIVE_SHOTS.settings)
      const trim: SimpleNode = { id: "s", type: "trim-video", data: { trimMode: "seconds", trimStartSeconds: 0, trimEndSeconds: 0 } }
      const edges: SimpleEdge[] = [{ id: "e", source: "v", target: "s", sourceHandle: "video", targetHandle: "in" }]
      const states: Record<string, NodeExecutionState> = { v: { status: "completed", output: { videoUrl: "https://cdn.example/clip.mp4" } } }
      const inputs = resolveNodeInputs(trim, edges, states, [node, trim])
      expect(buildPayload(trim, "job-2", inputs, undefined, { nodes: [node, trim], edges, nodeStates: states }).payload.upstreamDuration, type).toBe(15)
    }
  })

  it("a duration an app's user sets does not change a clip made of shots", () => {
    const node = nodeOf("generate-video", { duration: 4, multiShot: true, shots: [{ prompt: "a", duration: 6 }] })
    expect(generatedVideoRenderedSec(node, { openDuration: true })).toBe(6)
    expect(generatedVideoRenderedSec({ ...node, data: { ...node.data, multiShot: false } }, { openDuration: true })).toBe(15)
  })
})

describe("the run time a Kling 3.0 run is remembered by", () => {
  it("is kept under the length of the clip it renders, for the node and for its job alike", () => {
    for (const { settings, seconds } of F.cases) {
      if (settings.duration === undefined) continue
      const node = nodeOf("generate-video", settings)
      const { payload, jobName } = buildPayload(node, "job-1", {}, undefined, { nodes: [node], edges: [], nodeStates: {} })
      expect([buildStatsKey(node.type, node.data)!.duration_seconds, buildStatsKey(jobName, payload)!.duration_seconds]).toEqual([seconds, seconds])
    }
  })
})
