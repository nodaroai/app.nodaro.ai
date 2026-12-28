// @test-units-by-name looks up only the Kling video and elevenlabs-voice-changer credit rows it names
/**
 * A run with a character voice is priced at the sound it renders with and the
 * pictures it sends. One request goes the whole way: the route's pricing (the
 * chain `POST /v1/quote` and the credit guard run), the route itself (the id it
 * holds credits on, the job row a recovered run is costed from, the job it
 * queues, its answer), then the worker's handler, whose provider call is read
 * back into a credit id. A model that speaks the line itself needs its sound on,
 * so all of them name the row with sound, whatever sound the request asked for.
 * An end frame is sent, or left out everywhere and the caller told.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const mocks = vi.hoisted(() => ({
  imageToVideo: vi.fn(),
  jobRows: [] as Array<{ input_data: Record<string, unknown> }>,
}))

vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "update", "eq", "neq", "in", "is", "not", "order", "limit", "gt", "gte", "lt"]) chain[m] = () => chain
  chain.insert = (row: { input_data: Record<string, unknown> }) => { mocks.jobRows.push(row); return chain }
  chain.single = async () => ({ data: { id: "job-voiced" }, error: null })
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue({ id: "queue-job-1" }) }, redis: {} }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/config.js")>()),
  hasCredits: () => true,
}))
vi.mock("@/middleware/credit-guard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../middleware/credit-guard.js")>()),
  creditGuard: () => async () => {},
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "usage-1", creditsReserved: 1, watermark: false }),
}))
// The price table's own rows (the database holds the same ones, seeded by migration).
vi.mock("@/ee/billing/credits.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../ee/billing/credits.js")>()
  return {
    ...actual,
    getModelCreditBaseCost: async (id: string) => {
      const row = actual.STATIC_CREDIT_COSTS[id]
      if (typeof row !== "number") throw new Error(`no price row for ${id}`)
      return { creditCost: row }
    },
  }
})
// The voice track of a model that lip-syncs to one.
vi.mock("@/providers/elevenlabs/direct-tts.js", () => ({ directElevenLabsTTS: vi.fn(async () => Buffer.from("speech")), stripAudioTags: (text: string) => text }))
vi.mock("@/lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/storage.js")>()),
  uploadBufferToR2: vi.fn(async () => "https://example.com/track.mp3"),
}))
vi.mock("@/providers/index.js", () => ({
  imageToVideo: mocks.imageToVideo,
  textToVideo: vi.fn(),
  videoToVideo: vi.fn(),
  lipSync: vi.fn(),
  motionTransfer: vi.fn(),
  videoUpscale: vi.fn(),
}))

import { VIDEO_AUDIO_CAPABILITY } from "@nodaro/shared/models"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"
import { generateVideoPricing, generateVideoRoutes } from "../generate-video.js"
import { videoQueue } from "../../lib/queue.js"
import { reserveCreditsForJob } from "../../middleware/credit-guard.js"
import { EMPTY_PRICE_NOTES } from "../../lib/price-notes.js"
import { STATIC_CREDIT_COSTS } from "../../ee/billing/credits.js"
import { kling3OmniRender } from "../../providers/replicate/kling-omni-cost.js"
import { videoAIHandlers } from "../../workers/handlers/video-ai.js"

const USER = "00000000-0000-4000-8000-000000000001"
const VOICE = { characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }] }
const LINE = { dialogue: [{ speaker: "Anna", line: "good morning" }] }
const SENT = "the provider call is all this test reads"

let app: FastifyInstance

beforeAll(async () => {
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => { req.userId = USER })
  // The chain a quote runs, its notebook open (`POST /v1/quote`).
  app.post("/price", { onRequest: async (req) => { req.priceNotes = EMPTY_PRICE_NOTES }, preHandler: [...generateVideoPricing.prechecks] }, async (req) => ({
    id: generateVideoPricing.modelResolver(req),
    held: await generateVideoPricing.opts!.computeCredits!(req.body, req),
    warnings: req.priceNotes!.warnings,
  }))
  await app.register(async (i) => { await generateVideoRoutes(i) })
  await app.ready()
})
afterAll(async () => { await app?.close() })
beforeEach(() => {
  vi.clearAllMocks()
  mocks.jobRows.length = 0
  mocks.imageToVideo.mockRejectedValue(new Error(SENT))
})

/** One request, from its price to what its provider is sent. */
async function voicedRun(request: Record<string, unknown>) {
  const payload = { imageUrl: "https://example.com/face.png", prompt: "she greets the room", duration: 5, ...request }
  const priced = await app.inject({ method: "POST", url: "/price", payload })
  expect(priced.statusCode, priced.body).toBe(200)
  const res = await app.inject({ method: "POST", url: "/v1/generate-video", payload })
  expect(res.statusCode, res.body).toBe(200)
  const [jobName, queued] = vi.mocked(videoQueue.add).mock.calls.at(-1)!
  expect(jobName).toBe("voiced-video")
  await expect(videoAIHandlers["voiced-video"]!(
    { name: jobName, data: queued, id: "bull-1", updateProgress: vi.fn() } as never,
    { jobId: "job-voiced", jobUserId: USER, usageLogId: "usage-1", shouldWatermark: false },
  )).rejects.toThrow(SENT)
  const sends = mocks.imageToVideo.mock.calls as Array<[
    string | undefined, string, string, number, string | undefined,
    { sound?: boolean; generateAudio?: boolean; mode?: string; resolution?: string; generationType?: string; referenceImageUrls?: string[]; referenceAudioUrls?: string[] },
  ]>
  const [, provider, , duration, , sent] = sends.at(-1)!
  const { id, held, warnings } = priced.json() as { id: string; held: number; warnings: Array<{ code: string; message: string }> }
  return {
    /** The id the guard checks and a quote answers. */
    id,
    /** The credits held, before the charge's own markup. */
    held,
    /** The id the credits are held on. */
    reservedOn: vi.mocked(reserveCreditsForJob).mock.calls.at(-1)![3],
    /** What a quote says of the price, and what the run answers. */
    quoteWarnings: warnings,
    answer: res.json() as Record<string, unknown>,
    /** The request as the job row keeps it, and as the worker is handed it. */
    recorded: mocks.jobRows.at(-1)!.input_data,
    queued: queued as Record<string, unknown>,
    /** The pictures of every provider call this run made, its end frame named apart. */
    pictures: sends.map(([start, , , , end, options]) => ({ start, end, references: options.referenceImageUrls ?? [] })),
    /** The VEO mode the provider call names. */
    sentMode: sent.generationType,
    /** The id of what the provider is sent. */
    sentId: buildVideoCreditModelIdentifier(provider, duration, { sound: sent.sound, generateAudio: sent.generateAudio }, "image-to-video", sent.mode, sent.resolution),
  }
}

/** Every sound setting a request can carry. */
const SOUND_SETTINGS = [
  {},
  { sound: false },
  { generateAudio: false },
  { sound: false, generateAudio: false },
  { sound: true, generateAudio: false },
  { sound: false, generateAudio: true },
  { sound: true },
]

/** The models that speak the line themselves and price their sound, and their row with sound at 5 s. */
const WITH_SOUND: Record<string, string> = {
  kling: "kling:5s:audio",
  "kling-3.0": "kling-3.0:5s:1080p:audio",
  "kling-3-omni": "kling-3-omni:5s:720p:audio",
}
const ADDON = STATIC_CREDIT_COSTS["elevenlabs-voice-changer"]!

describe("a run with a character voice on a model that speaks the line itself", () => {
  it("covers every such model", () => {
    const priced = Object.entries(VIDEO_AUDIO_CAPABILITY).filter(([, cap]) => cap.mode === "native_speech" && cap.affectsCost).map(([id]) => id)
    expect(Object.keys(WITH_SOUND).sort()).toEqual(priced.sort())
  })

  it.each(Object.entries(WITH_SOUND))("%s is priced, held, recorded and sent with its sound on, whatever sound the request asked for", async (provider, withSound) => {
    for (const setting of SOUND_SETTINGS) {
      const run = await voicedRun({ provider, ...setting, ...VOICE, ...LINE })
      expect({ id: run.id, reservedOn: run.reservedOn, sentId: run.sentId, held: run.held }, JSON.stringify(setting))
        .toEqual({ id: withSound, reservedOn: withSound, sentId: withSound, held: STATIC_CREDIT_COSTS[withSound]! + ADDON })
      expect(run.recorded, JSON.stringify(setting)).toMatchObject({ sound: true, generateAudio: true })
    }
  })

  it("kling-3-omni with its sound off: the job row a recovered run is costed from says it rendered with sound", async () => {
    const run = await voicedRun({ provider: "kling-3-omni", duration: 12, resolution: "1080p", sound: false, generateAudio: false, ...VOICE, ...LINE })
    expect([run.id, run.sentId]).toEqual(["kling-3-omni:12s:1080p:audio", "kling-3-omni:12s:1080p:audio"])
    expect(kling3OmniRender(run.recorded as Parameters<typeof kling3OmniRender>[0])).toEqual({ resolution: "1080p", sound: true, seconds: 12 })
  })

  it("the lines may come from the prompt: a voice alone is enough", async () => {
    const run = await voicedRun({ provider: "kling-3-omni", sound: false, prompt: 'Anna: "good morning"', ...VOICE })
    expect([run.id, run.sentId]).toEqual(["kling-3-omni:5s:720p:audio", "kling-3-omni:5s:720p:audio"])
  })

  it.each([
    ["std", "kling-3.0:5s:720p:audio"],
    ["pro", "kling-3.0:5s:1080p:audio"],
    ["4K", "kling-3.0:5s:4k:audio"],
  ])("kling-3.0 is sent the quality mode it is priced at (%s), with a voice or without one", async (mode, id) => {
    for (const cast of [{ ...VOICE, ...LINE }, LINE]) {
      const run = await voicedRun({ provider: "kling-3.0", mode, ...cast })
      expect([run.id, run.reservedOn, run.sentId]).toEqual([id, id, id])
    }
  })
})

/** Dialogue with no voice to speak it in: the worker renders the plain clip, on the request's own sound setting. */
describe("dialogue with no character voice", () => {
  it.each([
    ["kling", {}, "kling:5s"],
    ["kling", { sound: true }, "kling:5s:audio"],
    ["kling-3.0", {}, "kling-3.0:5s:1080p:audio"],
    ["kling-3.0", { sound: false }, "kling-3.0:5s:1080p"],
    ["kling-3-omni", {}, "kling-3-omni:5s:720p:audio"],
    ["kling-3-omni", { generateAudio: false }, "kling-3-omni:5s:720p"],
    ["kling-3-omni", { sound: false }, "kling-3-omni:5s:720p"],
  ])("%s %o is priced at the clip it renders", async (provider, setting, id) => {
    const run = await voicedRun({ provider, ...setting, ...LINE })
    expect([run.id, run.reservedOn, run.sentId]).toEqual([id, id, id])
  })
})

const START = "https://example.com/face.png"
const END = "https://example.com/last.png"
const NOT_SENT = { code: "end_frame_not_sent", message: expect.stringContaining("generated without it") }

describe("the end frame of a run with dialogue", () => {
  it.each([
    ["kling-3.0", VOICE],
    ["kling-3-omni", VOICE],
    ["veo3_lite", VOICE],
    ["seedance-2-5", VOICE],
    ["minimax-h3", VOICE],
    ["kling-3.0", {}],
    ["seedance-2-5", {}],
  ])("%s is sent it beside the start frame, with a voice or without one (%o)", async (provider, voice) => {
    const run = await voicedRun({ provider, endFrameUrl: END, ...voice, ...LINE })
    for (const send of run.pictures) expect(send).toMatchObject({ start: START, end: END })
    expect(run.recorded).toMatchObject({ endFrameUrl: END })
    expect(run.quoteWarnings).toEqual([])
    expect(run.answer).toEqual({ jobId: "job-voiced" })
  })

  it("VEO asked for its references-only mode beside both frames: the frames go with the reference, so nobody is told otherwise", async () => {
    const run = await voicedRun({ provider: "veo3_lite", endFrameUrl: END, referenceImageUrls: ["https://example.com/ref.png"], generationType: "REFERENCE_2_VIDEO", ...VOICE, ...LINE })
    expect(run.pictures).toEqual([{ start: START, end: END, references: ["https://example.com/ref.png"] }])
    expect(run.sentMode).toBeUndefined()
    expect(run.quoteWarnings).toEqual([])
    expect(run.answer).toEqual({ jobId: "job-voiced" })
  })

  it("alone, it goes to a model that lip-syncs to the voice track", async () => {
    const run = await voicedRun({ provider: "seedance-2-5", imageUrl: undefined, endFrameUrl: END, ...VOICE, ...LINE })
    for (const send of run.pictures) expect(send).toMatchObject({ start: undefined, end: END })
    expect(run.answer).toEqual({ jobId: "job-voiced" })
  })

  it.each([
    ["a model with no end frame", { provider: "kling" }, "takes no end frame"],
    ["VEO with no start frame", { provider: "veo3_lite", imageUrl: undefined, referenceImageUrls: [START] }, "only beside a start frame"],
    ["Kling 3 Omni with no start frame", { provider: "kling-3-omni", imageUrl: undefined, referenceImageUrls: [START] }, "only beside a start frame"],
  ])("%s: the clip is made without it, the caller told, and it is priced and recorded nowhere", async (_name, request, why) => {
    for (const voice of [VOICE, {}]) {
      const without = await voicedRun({ ...request, ...voice, ...LINE })
      expect(without.answer).toEqual({ jobId: "job-voiced" })
      mocks.imageToVideo.mockClear()

      const run = await voicedRun({ ...request, endFrameUrl: END, ...voice, ...LINE })
      expect(run.pictures.map((send) => send.end)).toEqual([undefined])
      expect(run.recorded).not.toHaveProperty("endFrameUrl")
      expect(run.queued.endFrameUrl).toBeUndefined()
      expect([run.id, run.held]).toEqual([without.id, without.held])
      expect(run.quoteWarnings).toEqual([NOT_SENT])
      expect(run.answer).toEqual({ jobId: "job-voiced", warnings: [NOT_SENT] })
      expect(run.quoteWarnings[0]!.message).toContain(why)
      mocks.imageToVideo.mockClear()
    }
  })

  it("MiniMax Hailuo 3 is priced on the pictures it is sent: both frames and five references", async () => {
    const references = Array.from({ length: 5 }, (_, i) => `https://example.com/ref-${i + 1}.png`)
    const request = { provider: "minimax-h3", duration: 6, referenceImageUrls: references, ...VOICE, ...LINE }
    // 6 s with one picture past the five a run includes (195 + 10), and the voice (25).
    const sixPictures = await voicedRun(request)
    expect(sixPictures.held).toBe(230)
    expect(sixPictures.pictures[0]).toEqual({ start: START, end: undefined, references })
    mocks.imageToVideo.mockClear()
    // The end frame is one more: priced, and sent.
    const sevenPictures = await voicedRun({ ...request, endFrameUrl: END })
    expect(sevenPictures.held).toBe(240)
    expect(sevenPictures.pictures[0]).toEqual({ start: START, end: END, references })
  })
})
