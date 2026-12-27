// @test-units-by-name it looks up only the price ids of the clips it runs, never a node unit
/**
 * What a voiced run is charged, read back from its usage log and job row.
 *
 * The real handler, finalize, settle, review approval and credit service run
 * over an in-memory database whose commit moves the usage log as the database
 * function does. Only the suppliers and the file steps are stubbed. A hold is
 * made as the route makes it: the clip's and the add-ons' base credits, marked
 * up once at the run's own price id (10 %, the markup of the docs' prices).
 * Where the lines are read out of the prompt, the route itself makes the hold
 * and the job (`requestedRun`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import { FakeDb } from "../../../lib/__tests__/helpers/fake-jobs-db.js"

const h = vi.hoisted(() => ({
  db: null as unknown as { from: (table: string) => unknown },
  rpc: vi.fn(),
  imageToVideo: vi.fn(),
  speak: vi.fn(),
  speakTogether: vi.fn(),
  revoice: vi.fn(),
  loopCut: vi.fn(),
  enqueue: vi.fn(),
  /** What the route's guard priced the last request at, and the request its job row recorded. */
  priced: undefined as { priceId: string; base: number } | undefined,
  recorded: undefined as Record<string, unknown> | undefined,
  /** The base credits the delivered clip was measured at; undefined = not such a run, or not measurable. */
  measured: undefined as number | undefined,
  /** The routed settlement of a routed run; null = the real one (which settles no unrouted job). */
  routedSettle: null as null | ((args: { usageLogId: string; jobId: string; log: { action: string | null; credits_used: number | null; job_id: string | null } }) => Promise<boolean>),
  settings: { cost_markup_percent: 10, service_margin_percent: {} } as Record<string, unknown>,
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: (table: string) => h.db.from(table), rpc: h.rpc } }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  hasCredits: () => true,
  hasAdmin: () => true,
  speechLengthPricingEnabled: () => true,
}))
// The route's own steps up to its queue: its pricing runs where the guard runs it, and nothing is reserved here.
vi.mock("@/middleware/credit-guard.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  creditGuard: (priceIdOf: (req: unknown) => string, opts: { computeCredits: (body: unknown, req: unknown) => Promise<number> }) => async (req: { body: unknown }) => {
    const priceId = priceIdOf(req)
    h.priced = { priceId, base: await opts.computeCredits(req.body, req) }
  },
  reserveCreditsForJob: vi.fn(async () => ({ usageLogId: "log-1", creditsReserved: 1, watermark: false })),
}))
vi.mock("@/lib/insert-job.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  insertJobIdempotent: vi.fn(async (_req: unknown, row: { input_data: Record<string, unknown> }) => {
    h.recorded = row.input_data
    return { row: { id: "job-1" }, created: true }
  }),
}))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: h.enqueue }, redis: {} }))
vi.mock("@/lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getAppSettings: vi.fn(async () => h.settings),
}))
vi.mock("@/lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  uploadBufferToR2: vi.fn(async () => "https://r2.example.com/audios/job-1.mp3"),
}))
vi.mock("@/lib/mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: vi.fn(async () => undefined) }))
vi.mock("@/lib/seedance2-ref-video-settle.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  measureSeedance2Settle: vi.fn(async () => ({ baseCredits: h.measured, seconds: undefined })),
}))
vi.mock("@/ee/billing/video-route-settlement.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../ee/billing/video-route-settlement.js")>()
  return { ...actual, settleRoutedJob: (args: Parameters<typeof actual.settleRoutedJob>[0]) => (h.routedSettle ? h.routedSettle(args) : actual.settleRoutedJob(args)) }
})
vi.mock("@/providers/index.js", () => ({
  imageToVideo: h.imageToVideo,
  textToVideo: vi.fn(), videoToVideo: vi.fn(), lipSync: vi.fn(), lipSyncVideo: vi.fn(), motionTransfer: vi.fn(), videoUpscale: vi.fn(), speechToVideo: vi.fn(),
}))
vi.mock("@/providers/elevenlabs/direct-tts.js", () => ({ directElevenLabsTTS: h.speak, stripAudioTags: (text: string) => text }))
vi.mock("@/providers/elevenlabs/direct-dialogue.js", () => ({ directElevenLabsDialogue: h.speakTogether }))
vi.mock("@/providers/elevenlabs/voice-changer.js", () => ({ directVoiceChanger: h.revoice, voiceChangerFromUrl: vi.fn() }))
vi.mock("@/providers/video/extract-audio-track.js", () => ({ extractAudioTrack: vi.fn(async () => ({ audioPath: "/tmp/a.mp3", workDir: "/tmp/wd" })) }))
vi.mock("@/providers/video/merge-video-audio.js", () => ({ mergeVideoAudio: vi.fn(async () => "/tmp/merged/out.mp4") }))
vi.mock("@/providers/video/apply-smart-loop-cut.js", () => ({ applySmartLoopCutLocal: h.loopCut }))
vi.mock("@/providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  cleanupWorkDir: vi.fn(async () => undefined),
}))
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readFile: vi.fn(async () => Buffer.from("audio")),
}))
vi.mock("../../shared.js", async (importOriginal) => {
  const stored = async () => ({ videoUrl: "https://r2.example.com/videos/job-1.mp4" })
  return {
    ...(await importOriginal<typeof import("../../shared.js")>()),
    uploadVideoMaybeWatermark: vi.fn(stored),
    watermarkLocalVideoAndUpload: vi.fn(stored),
    generateAndUploadThumbnail: vi.fn(async () => "https://r2.example.com/thumb.png"),
    createAssetFromJob: vi.fn(async () => undefined),
    setJobProgress: vi.fn(async () => undefined),
    withProgressRamp: vi.fn(async (_job: unknown, _id: unknown, _opts: unknown, fn: () => Promise<unknown>) => fn()),
  }
})

import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { videoAIHandlers } from "../video-ai.js"
import { generateVideoRoutes } from "../../../routes/generate-video.js"
import { STATIC_CREDIT_COSTS } from "../../../ee/billing/credits.js"
import { applyServiceMarkup } from "../../../ee/billing/service-margin.js"
import { routedChargeOf } from "../../../ee/billing/video-route-settlement.js"
import { approveHeldJob } from "../../../lib/job-policy-review.js"
import { clearJobPolicies, registerJobPolicy } from "../../../lib/job-policy.js"
import { VIDEO_ROUTE_STAMP_KEY, videoRouteStamp, videoRouteStampOf } from "../../../lib/video-route-decision.js"

const JOB = "job-1"
const LOG = "log-1"
const markedUp = (base: number, priceId: string) => applyServiceMarkup(base, h.settings as never, priceId)

let db: FakeDb
/** The amount each commit asked the database for (undefined = the whole hold). */
let commits: Array<number | undefined>

beforeEach(() => {
  vi.clearAllMocks()
  db = new FakeDb()
  h.db = db
  h.measured = undefined
  h.routedSettle = null
  h.settings = { cost_markup_percent: 10, service_margin_percent: {} }
  commits = []
  h.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "claim_job_finalize") return { data: "2026-01-01T00:00:00.000Z", error: null }
    if (name === "commit_credits") {
      const log = db.row("usage_logs", String(args.p_usage_log_id))
      if (log?.status !== "reserved") return { data: null, error: { message: "Usage log not found" } }
      const actual = args.p_actual_credits as number | undefined
      commits.push(actual)
      Object.assign(log, { status: "committed", credits_charged: actual ?? log.credits_used })
      return { data: null, error: null }
    }
    // Any other function is not in this database: the completion and its settle run as two steps.
    return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name}` } }
  })
  h.imageToVideo.mockResolvedValue({ url: "https://supplier.example/raw.mp4", providerUsed: "kie", cost: 0.3, displayCost: 0.375 })
  h.speak.mockResolvedValue(Buffer.from("speech"))
  h.speakTogether.mockResolvedValue({ audio: Buffer.from("speech") })
  h.revoice.mockResolvedValue(Buffer.from("revoiced"))
  h.loopCut.mockResolvedValue({ path: "/tmp/slc/trimmed.mp4", dir: "/tmp/slc" })
})
afterEach(() => { clearJobPolicies() })

const VOICE = { characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }] }
const LINE = { dialogue: [{ speaker: "Anna", line: "good morning" }] }

interface Run {
  /** The row the run is priced on, and its base credits. */
  priceId: string
  clip: number
  /** The add-ons the route held, in base credits. */
  voice: number
  /** What the job carries for a voice it delivers, when that is not the amount held for it. */
  voiceSent?: number
  loopTrim?: number
  data: Record<string, unknown>
  /** The hold itself, when it is not the marked-up price (a covered step holds nothing). */
  hold?: number
  metadata?: Record<string, unknown>
  input?: Record<string, unknown>
}

/** Runs a job under its hold. */
async function heldRun(run: { priceId: string; hold: number; data: Record<string, unknown>; metadata?: Record<string, unknown>; input?: Record<string, unknown> }) {
  db.tables.jobs!.push({
    id: JOB, user_id: "user-1", status: "processing", job_type: "voiced-video", should_watermark: false, is_public: false,
    workflow_execution_id: null, pipeline_id: null, parent_job_id: null, provider: null, output_data: null, credits_actual: null,
    input_data: { type: "voiced-video", ...run.input },
  })
  db.tables.usage_logs!.push({ id: LOG, job_id: JOB, user_id: "user-1", status: "reserved", credits_used: run.hold, credits_charged: null, action: run.priceId, provider: "kie", metadata: run.metadata ?? {} })
  await videoAIHandlers["voiced-video"]!(
    { name: "voiced-video", id: "bull-1", updateProgress: vi.fn(), data: run.data } as never,
    { jobId: JOB, jobUserId: "user-1", usageLogId: LOG, shouldWatermark: false },
  )
  return { hold: run.hold }
}

/** Holds a run as its route does and runs it. */
const voicedRun = ({ priceId, clip, voice, voiceSent, loopTrim, data, hold, metadata, input }: Run) => heldRun({
  priceId, metadata, input,
  hold: hold ?? markedUp(clip + voice + (loopTrim ?? 0), priceId),
  data: { jobId: JOB, imageUrl: "https://x/a.png", prompt: "she greets the room", voicedAudioAddon: voiceSent ?? voice, voicedAudioAddonHeld: voice, ...data },
})

/** Sends a request to the route, holds what its pricing answers, and runs the job it queues. */
async function requestedRun(body: Record<string, unknown>) {
  const app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => { req.userId = "user-1" })
  await app.register(async (instance) => { await generateVideoRoutes(instance) })
  const answer = await app.inject({ method: "POST", url: "/v1/generate-video", payload: body })
  await app.close()
  expect(answer.statusCode, answer.body).toBe(200)
  const { priceId, base } = h.priced!
  const [name, data] = h.enqueue.mock.calls.at(-1)! as [string, Record<string, unknown>]
  expect(name).toBe("voiced-video")
  const { hold } = await heldRun({ priceId, hold: markedUp(base, priceId), data, input: h.recorded })
  return { priceId, hold, clip: STATIC_CREDIT_COSTS[priceId]!, held: data.voicedAudioAddonHeld as number, delivered: data.voicedAudioAddon as number }
}

/** What the person was charged, and what the records say. */
function settled() {
  const log = db.row("usage_logs", LOG)!
  const job = db.row("jobs", JOB)!
  return {
    status: job.status,
    log: log.status,
    charged: log.credits_charged,
    shown: job.credits_actual,
    refunded: Object.keys(log.metadata as Record<string, unknown>).filter((k) => k.endsWith("_refunded")).sort(),
  }
}
const output = () => db.row("jobs", JOB)!.output_data as { voiceApplied?: boolean; voiceWarning?: string }

/** Runs of a fixed price, one per way a clip loses its voice. */
const KLING_NO_VOICE: Run = { priceId: "kling:5s", clip: 160, voice: 40, data: { provider: "kling", duration: 5, ...LINE } }
const KLING_3: Run = { priceId: "kling-3.0:5s:1080p:audio", clip: 380, voice: 40, data: { provider: "kling-3.0", duration: 5, ...VOICE, ...LINE } }
const HAILUO_3: Run = { priceId: "minimax-h3:6s", clip: 200, voice: 25, data: { provider: "minimax-h3", duration: 6, ...VOICE, ...LINE } }

/** The voice and the loop trim of one run, each delivered or not: every loop-trim case below makes them so. */
const DELIVERED = { both: { voice: true, cut: true }, cutOnly: { voice: false, cut: true }, voiceOnly: { voice: true, cut: false }, neither: { voice: false, cut: false } }
const failWhatIsNotDelivered = ({ voice, cut }: { voice: boolean; cut: boolean }) => {
  if (!voice) {
    h.speak.mockRejectedValue(new Error("speech is down"))
    h.revoice.mockRejectedValue(new Error("speech to speech is down"))
  }
  if (!cut) h.loopCut.mockRejectedValue(new Error("no loop point"))
}

describe("a clip delivered without its voice is charged for the clip alone", () => {
  it("dialogue with no character voice: the voice's part of the hold comes off", async () => {
    const { hold } = await voicedRun(KLING_NO_VOICE)
    expect(hold).toBe(220)
    expect(settled()).toEqual({ status: "completed", log: "committed", charged: 176, shown: 176, refunded: ["voiced_audio_refunded"] })
    expect(output()).toMatchObject({ voiceApplied: false })
    expect(output()).not.toHaveProperty("voiceWarning")
  })

  it("a revoice that failed: the clip keeps the model's own speech, and the voice comes off", async () => {
    h.revoice.mockRejectedValueOnce(new Error("speech to speech is down"))
    const { hold } = await voicedRun(KLING_3)
    expect(hold).toBe(462)
    expect(settled()).toEqual({ status: "completed", log: "committed", charged: 418, shown: 418, refunded: ["voiced_audio_refunded"] })
    expect(output()).toMatchObject({ voiceApplied: false, voiceWarning: "revoice_failed" })
  })

  it("a voice that could not be made: the clip is delivered without speech, and the voice comes off", async () => {
    h.speak.mockRejectedValueOnce(new Error("speech is down"))
    const { hold } = await voicedRun(HAILUO_3)
    expect(hold).toBe(248)
    expect(settled()).toEqual({ status: "completed", log: "committed", charged: 220, shown: 220, refunded: ["voiced_audio_refunded"] })
    expect(output()).toMatchObject({ voiceApplied: false, voiceWarning: "voice_chain_failed" })
  })

  it("a job queued before it carried the held amount: the voice comes off at the amount it carries", async () => {
    h.speak.mockRejectedValueOnce(new Error("speech is down"))
    await voicedRun({ ...HAILUO_3, data: { ...HAILUO_3.data, voicedAudioAddonHeld: undefined } })
    expect(settled()).toMatchObject({ charged: 220, refunded: ["voiced_audio_refunded"] })
  })

  it("at the run's own margin, when its price id has one: what comes off is what the voice added", async () => {
    h.settings = { cost_markup_percent: 10, service_margin_percent: { "kling-3.0": 50 } }
    h.revoice.mockRejectedValueOnce(new Error("speech to speech is down"))
    const { hold } = await voicedRun(KLING_3)
    expect([hold, settled().charged]).toEqual([630, 570])
  })
})

describe("a run that spoke in its voice is charged its whole hold", () => {
  it.each([
    ["the model's speech, turned into the character's voice", KLING_3, 462],
    ["a voice track the model lip-syncs to", HAILUO_3, 248],
  ])("%s", async (_name, run, whole) => {
    const { hold } = await voicedRun(run)
    expect(hold).toBe(whole)
    expect(settled()).toEqual({ status: "completed", log: "committed", charged: whole, shown: whole, refunded: [] })
    expect(output()).toMatchObject({ voiceApplied: true })
    expect(commits).toEqual([undefined])
  })
})

/** A Seedance run with reference videos is held at its worst case and charged what its clip measured. */
describe("a run charged at its measured clip", () => {
  const REF_VIDEO_RUN: Run = {
    priceId: "seedance-2-5:8s:720p-ref", clip: 760, voice: 25,
    data: { provider: "seedance-2-5", duration: 8, resolution: "720p", referenceVideoUrls: ["https://x/ref.mp4"], refVideoDurationsSec: [4], ...VOICE, ...LINE },
  }

  it("with its voice: the measured clip and the voice", async () => {
    h.measured = 500
    await voicedRun(REF_VIDEO_RUN)
    expect(settled()).toMatchObject({ charged: markedUp(525, REF_VIDEO_RUN.priceId), refunded: [] })
    expect(settled().charged).toBe(578)
  })

  it("without its voice: the measured clip, the voice left out once and never twice", async () => {
    h.measured = 500
    h.speak.mockRejectedValueOnce(new Error("speech is down"))
    await voicedRun(REF_VIDEO_RUN)
    expect(settled()).toMatchObject({ charged: 550, shown: 550, refunded: [] })
    expect(commits).toEqual([550])
  })

  it.each([
    ["both delivered", DELIVERED.both, 611],
    ["the voice failed", DELIVERED.cutOnly, 583],
    ["the cut failed", DELIVERED.voiceOnly, 578],
    ["both failed", DELIVERED.neither, 550],
  ])("with a loop trim too, %s: the measured clip and what was delivered", async (_name, delivered, charged) => {
    h.measured = 500
    failWhatIsNotDelivered(delivered)
    const { hold } = await voicedRun({ ...REF_VIDEO_RUN, loopTrim: 30, data: { ...REF_VIDEO_RUN.data, loopTrim: { enabled: true, framesToTest: 24 } } })
    expect(hold).toBe(897)
    expect(settled()).toEqual({ status: "completed", log: "committed", charged, shown: charged, refunded: [] })
    expect(commits).toEqual([charged])
  })

  it("a voice held at one amount and delivered at another: the delivered one is what it adds", async () => {
    h.measured = 500
    await voicedRun({ ...REF_VIDEO_RUN, voice: 30, voiceSent: 25 })
    expect(settled()).toMatchObject({ charged: 578, refunded: [] })
  })

  it("not measurable: the hold stands for the clip, so the voice comes off it", async () => {
    h.speak.mockRejectedValueOnce(new Error("speech is down"))
    const { hold } = await voicedRun(REF_VIDEO_RUN)
    expect(hold).toBe(864)
    expect(settled()).toMatchObject({ charged: 836, refunded: ["voiced_audio_refunded"] })
  })
})

describe("a run on the alternate route is charged by its own settlement", () => {
  const priceId = "seedance-2-5:8s:720p"
  const ROUTED: Run = {
    priceId, clip: 861, voice: 25,
    data: { provider: "seedance-2-5", duration: 8, resolution: "720p", ...VOICE, ...LINE },
    input: { [VIDEO_ROUTE_STAMP_KEY]: videoRouteStamp(JOB, { route: "alternate", routeId: "r1", service: "image-to-video" }, { model: "seedance-2-5", priceId, requestKey: "rk", quotedUsd: CREDIT_BASE_USD * 500, quotedSec: 8, factor: 1, factorKey: "seedance-2-5:720p:noref:generate" }) },
  }

  /** The routed charge of what this run recorded: its verified bill (500 base credits' worth) and the add-ons it delivered. */
  beforeEach(() => {
    h.routedSettle = async ({ usageLogId, jobId, log }) => {
      const job = db.row("jobs", jobId)!
      const stamp = videoRouteStampOf(job.input_data as Record<string, unknown>, jobId)!
      const charge = routedChargeOf(stamp, log, {
        starts: [1], tasks: [{ send: 1, ref: "t1", outcome: null, billedUsd: CREDIT_BASE_USD * 500 }], segments: [], addonsBase: job.video_route_addons_base as number, settle: undefined,
      } as never, h.settings as never)
      if (charge.kind !== "billed") throw new Error(charge.reason)
      Object.assign(db.row("usage_logs", usageLogId)!, { status: "committed", credits_charged: charge.chargedCredits })
      return true
    }
  })

  it("with its voice: the clip's bill and the voice", async () => {
    await voicedRun(ROUTED)
    expect(db.row("jobs", JOB)!.video_route_addons_base).toBe(25)
    expect(settled()).toMatchObject({ status: "completed", log: "committed", charged: 578, refunded: [] })
  })

  it.each([
    ["both delivered", DELIVERED.both, 55, 611],
    ["the voice failed", DELIVERED.cutOnly, 30, 583],
    ["the cut failed", DELIVERED.voiceOnly, 25, 578],
    ["both failed", DELIVERED.neither, 0, 550],
  ])("with a loop trim too, %s: its ledger carries what was delivered", async (_name, delivered, addons, charged) => {
    failWhatIsNotDelivered(delivered)
    await voicedRun({ ...ROUTED, loopTrim: 30, data: { ...ROUTED.data, loopTrim: { enabled: true, framesToTest: 24 } } })
    expect(db.row("jobs", JOB)!.video_route_addons_base).toBe(addons)
    expect(settled()).toMatchObject({ status: "completed", log: "committed", charged, refunded: [] })
    expect(commits).toEqual([])
  })

  it("without its voice: the clip's bill alone, and nothing else settles it", async () => {
    h.speak.mockRejectedValueOnce(new Error("speech is down"))
    await voicedRun(ROUTED)
    expect(db.row("jobs", JOB)!.video_route_addons_base).toBe(0)
    expect(settled()).toMatchObject({ status: "completed", log: "committed", charged: 550, refunded: [] })
    expect(commits).toEqual([])
  })
})

/** The voice and the loop trim of one run: each comes off only when it was not delivered, in one commit. */
describe("a voiced run that also asked for a loop trim", () => {
  const LOOPED: Run = { ...KLING_3, loopTrim: 20, data: { ...KLING_3.data, loopTrim: { enabled: true, framesToTest: 16 } } }

  it.each([
    ["both delivered", DELIVERED.both, 484, []],
    ["the cut failed", DELIVERED.voiceOnly, 462, ["loop_trim_refunded"]],
    ["the voice failed", DELIVERED.cutOnly, 440, ["voiced_audio_refunded"]],
    ["both failed", DELIVERED.neither, 418, ["loop_trim_refunded", "voiced_audio_refunded"]],
  ])("%s", async (_name, delivered, charged, refunded) => {
    failWhatIsNotDelivered(delivered)
    const { hold } = await voicedRun(LOOPED)
    expect(hold).toBe(484)
    expect(settled()).toEqual({ status: "completed", log: "committed", charged, shown: charged, refunded })
    expect(commits).toHaveLength(1)
  })
})

/**
 * Lines written in the prompt with characters' mentions: the hold is priced on the request as it
 * came, the job carries it as it is sent. Whichever way the lines were read, a clip delivered
 * without its voice is charged for the clip alone.
 */
describe("a request whose lines name its characters by mention", () => {
  const character = (slug: string, defaultName: string) => ({ id: slug, defaultName, source: "wired-character", url: `https://media.example/${slug}.jpg`, characterSlug: slug })
  const REQUEST = {
    imageUrl: "https://media.example/start.jpg",
    prompt: 'Two friends meet.\n@anna:1: "good morning"\n@boris:2: "hello there"',
    connectedReferences: [character("anna", "Anna"), character("boris", "Boris")],
    characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }, { voiceId: "boris-voice", speaker: "Boris" }],
    duration: 6,
  }

  it.each(["minimax-h3", "seedance-2-5"])("%s, whose voice could not be made: the clip alone", async (provider) => {
    h.speak.mockRejectedValue(new Error("speech is down"))
    h.speakTogether.mockRejectedValue(new Error("speech is down"))
    const { priceId, hold, clip, held, delivered } = await requestedRun({ provider, ...REQUEST })
    // The two amounts of this request are not one number, so what comes off is told from what does not.
    expect(held).not.toBe(delivered)
    expect(hold).toBe(markedUp(clip + held, priceId))
    const clipAlone = markedUp(clip, priceId)
    expect(settled()).toEqual({ status: "completed", log: "committed", charged: clipAlone, shown: clipAlone, refunded: ["voiced_audio_refunded"] })
    expect(output()).toMatchObject({ voiceApplied: false, voiceWarning: "voice_chain_failed" })
  })

  it("that spoke in its voices: the whole hold", async () => {
    const { hold } = await requestedRun({ provider: "minimax-h3", ...REQUEST })
    // Both characters speak, in one track.
    expect(h.speakTogether).toHaveBeenCalledTimes(1)
    expect(settled()).toEqual({ status: "completed", log: "committed", charged: hold, shown: hold, refunded: [] })
    expect(output()).toMatchObject({ voiceApplied: true })
  })
})

describe("a step a pack paid for", () => {
  it("holds nothing, so a missing voice takes nothing off", async () => {
    await voicedRun({ ...KLING_NO_VOICE, hold: 0, metadata: { covered: { by: "pack-1", credits: 220 } } })
    expect(settled()).toMatchObject({ status: "completed", log: "committed", charged: 0, shown: 0 })
  })
})

describe("a run held for review", () => {
  const REVIEWER = { userId: "admin-1", email: "reviewer@example.com" }
  beforeEach(() => { registerJobPolicy({ id: "look-first", checkResult: () => ({ verdict: "hold", reason: "looks close" }) }) })

  it("keeps its whole hold open while it waits, then is charged without the voice it did not deliver", async () => {
    await voicedRun(KLING_NO_VOICE)
    expect(db.row("jobs", JOB)!.status).toBe("pending_review")
    // Nothing is settled before the decision: a rejection still gives the whole hold back.
    expect(db.row("usage_logs", LOG)).toMatchObject({ status: "reserved", credits_used: 220, credits_charged: null })
    expect(await approveHeldJob(JOB, REVIEWER)).toEqual({ ok: true })
    expect(settled()).toEqual({ status: "completed", log: "committed", charged: 176, shown: 176, refunded: ["voiced_audio_refunded"] })
  })

  it("is charged its whole hold when it delivered its voice", async () => {
    await voicedRun(KLING_3)
    expect(await approveHeldJob(JOB, REVIEWER)).toEqual({ ok: true })
    expect(settled()).toEqual({ status: "completed", log: "committed", charged: 462, shown: 462, refunded: [] })
  })

  it("a row held before the voice had a field of its own is approved by the fields it has", async () => {
    await voicedRun({ ...KLING_3, loopTrim: 20 })
    // As an earlier release stored it: the loop trim's field, and no other.
    Object.assign(db.row("jobs", JOB)!, { held_completion_fields: { provider: "kie", provider_cost: 0.3, extraNonProviderCredits: 40, meteredCost: 0.3, loopTrimAddonRefundCredits: 20 } })
    expect(await approveHeldJob(JOB, REVIEWER)).toEqual({ ok: true })
    expect(settled()).toMatchObject({ charged: 462, refunded: ["loop_trim_refunded"] })
  })
})
