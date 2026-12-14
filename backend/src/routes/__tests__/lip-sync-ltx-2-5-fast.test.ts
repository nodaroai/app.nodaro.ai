/**
 * POST /v1/lip-sync on LTX 2.5 Fast (decided 2026-11-23): Generate Video's
 * audio-to-video run with the portrait as its start frame. The route reads the
 * voice inside the guard's pricing step (Generate Video's own measurement),
 * holds the row of its length rounded up to a whole second, judges free
 * credits only from that reading, and queues the job with the server's stamp.
 * Harness: lip-sync-measured-length.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const state = vi.hoisted(() => ({
  /** What the audio decodes to, in seconds, "damaged" (it does not decode to its end), "stopped" (its decode hit its own time limit) or "busy" (the server could not start the decode). */
  audio: 42 as number | "damaged" | "stopped" | "busy",
  /** The payer cannot cover the model's cheapest run: the guard's 402 for it. */
  broke: false,
  /** The models the floor check was asked about. */
  floorAsked: [] as string[],
  downloads: 0,
  guardCalls: [] as Array<{ identifier: string; base: number | undefined }>,
  /** The length the request named, as the guard sees the body. */
  guardSawLength: [] as unknown[],
  /** The voice file carries a picture (a video wired as the voice). */
  hasVideo: false,
  /** The free-credit request the route left for the guard. */
  freeVideo: [] as unknown[],
}))

// What the portrait's header probe answers: an image by default; a test sets what the file really is.
const face = vi.hoisted(() => ({ probe: { size: { width: 1024, height: 1536 }, sizeBytes: 2_000_000 } as Record<string, unknown> }))
vi.mock("@/lib/image-source-probe.js", () => ({ probeImageSource: async () => face.probe }))
vi.mock("@/providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/video/ffmpeg-utils.js")>()),
  downloadFile: async (_url: string, path: string) => {
    state.downloads++
    const { writeFile } = await import("node:fs/promises")
    await writeFile(path, "")
  },
  probeMediaStreams: async () => ({ hasVideo: state.hasVideo, hasAudio: true }),
}))
vi.mock("@/providers/video/decoded-audio-length.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/providers/video/decoded-audio-length.js")>()
  return {
    ...orig,
    measureDecodedAudio: async () => {
      if (state.audio === "damaged") throw new orig.AudioReadStoppedError("decoded 4.000 s of the 42.000 s the flac file states")
      if (state.audio === "stopped") throw Object.assign(new Error("ffmpeg failed: killed"), { killed: true, timedOut: true })
      if (state.audio === "busy") throw Object.assign(new Error("ffmpeg failed: spawn ffmpeg EAGAIN"), { killed: false, timedOut: false, notStarted: true, resourceShortage: true })
      return { overCap: false, samples: Math.round(state.audio * 44_100), seconds: state.audio }
    },
  }
})
vi.mock("@/lib/lip-sync-floor-check.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/lip-sync-floor-check.js")>()),
  lipSyncFloorRefusal: async (_req: unknown, pricing: { floorCreditId?: string }) => {
    state.floorAsked.push(pricing.floorCreditId ?? "?")
    return state.broke ? { statusCode: 402, body: { error: { code: "insufficient_credits", message: "Insufficient credits." } } } : undefined
  },
}))
vi.mock("@/lib/credit-base-cost.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/credit-base-cost.js")>()),
  unitRateBaseCredits: async (rateId: string, units: number) => (rateId === "omnihuman-2-0:per-second" ? 35 * units : 0),
}))
vi.mock("@/lib/insert-job.js", () => ({ insertJob: vi.fn(async () => ({ data: { id: "job-1" }, error: null })) }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue({ id: "queue-job-1" }) }, redis: {} }))
vi.mock("@/middleware/credit-guard.js", () => ({
  // As the real guard: its `beforePricing` step (the audio measurement) after its doors, then the pricing.
  creditGuard: (
    resolve: (req: unknown) => string,
    opts?: { computeCredits?: (body: unknown, req: unknown) => Promise<number | undefined>; beforePricing?: (req: unknown, reply: unknown) => Promise<unknown> },
  ) =>
    async (req: { body: unknown }, reply: { sent: boolean }) => {
      await opts?.beforePricing?.(req, reply)
      if (reply.sent) return
      state.guardSawLength.push((req.body as Record<string, unknown>).audioDurationSec)
      state.freeVideo.push((req as { freeVideoRequest?: unknown }).freeVideoRequest)
      state.guardCalls.push({ identifier: resolve(req), base: await opts?.computeCredits?.(req.body, req) })
    },
  reserveCreditsForJob: vi.fn().mockResolvedValue({ usageLogId: "u-1", creditsReserved: 1, watermark: false }),
}))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true, hasCredits: () => true, isCommunity: () => false, isBusiness: () => false, hasAdmin: () => true,
}))
vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})
vi.mock("@/lib/request-helpers.js", () => ({
  extractWorkflowId: vi.fn().mockReturnValue(null),
  extractNodeId: vi.fn().mockReturnValue(null),
  extractForcePrivate: vi.fn().mockReturnValue(false),
}))

import { lipSyncRoutes } from "../lip-sync.js"
import { insertJob } from "@/lib/insert-job.js"
import { videoQueue } from "@/lib/queue.js"
import { reserveCreditsForJob } from "@/middleware/credit-guard.js"

const USER = "00000000-0000-4000-8000-000000000001"
const VOICE = "https://cdn.test/voice.mp3"
const body = (over: Record<string, unknown> = {}) => ({ provider: "ltx-2.5-fast", imageUrl: "https://cdn.test/face.png", audioUrl: VOICE, userId: USER, ...over })

describe("POST /v1/lip-sync — LTX 2.5 Fast", () => {
  let app: FastifyInstance

  beforeEach(async () => {
    vi.clearAllMocks()
    Object.assign(state, { audio: 7.2, broke: false, floorAsked: [], downloads: 0, guardCalls: [], guardSawLength: [], hasVideo: false, freeVideo: [] })
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => {
      const b = req.body as Record<string, unknown> | undefined
      if (typeof b?.userId === "string") req.userId = b.userId
    })
    await app.register(async (i) => { await lipSyncRoutes(i) })
    await app.ready()
  })

  afterEach(async () => { await app.close() })

  const post = (b: Record<string, unknown>) => app.inject({ method: "POST", url: "/v1/lip-sync", payload: b })
  const queued = () => vi.mocked(videoQueue.add).mock.calls[0]![1] as Record<string, unknown>
  const recorded = () => (vi.mocked(insertJob).mock.calls[0]![1] as { input_data: Record<string, unknown> }).input_data

  it("holds the row of the voice's length rounded up, at the node's 720p, and queues the stamped run", async () => {
    const res = await post(body({ audioDurationSec: 3 }))
    expect(res.statusCode).toBe(200)
    expect(state.guardCalls).toEqual([{ identifier: "ltx-2.5-fast:8s:720p", base: undefined }])
    expect(vi.mocked(reserveCreditsForJob).mock.calls[0]![3]).toBe("ltx-2.5-fast:8s:720p")
    expect(state.floorAsked).toEqual(["ltx-2.5-fast:2s:720p"])
    expect(state.guardSawLength).toEqual([undefined])
    const stamp = { audioToVideo: true, referenceAudioUrls: [VOICE], duration: 7.15, drivingAudioSec: 7.2, drivingAudioBilledSec: 8, resolution: "720p" }
    expect(queued()).toMatchObject({ provider: "ltx-2.5-fast", ...stamp })
    expect(recorded()).toMatchObject({ ...stamp, audioDurationSec: 7.2 })
  })

  it("judges free credits only from its reading: audio-driven, the seconds held, the resolution sent", async () => {
    await post(body({ resolution: "1440p" }))
    expect(state.freeVideo).toEqual([{ provider: "ltx-2.5-fast", duration: 8, resolution: "1440p", videoSize: null, audioDriven: true }])
  })

  it.each([
    ["no portrait", { imageUrl: undefined }, "lip_sync_image_required"],
    ["a video face input", { videoUrl: "https://cdn.test/face.mp4" }, "lip_sync_image_required"],
  ])("%s is refused before the voice is downloaded or anything is held", async (_why, over, code) => {
    const res = await post(body(over))
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe(code)
    expect(state.downloads).toBe(0)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })

  it.each([
    ["a voice under 2.05 s", { audio: 2.02 }, {}, "audio_too_short"],
    ["14 s at 1440p", { audio: 14 }, { resolution: "1440p" }, "audio_too_long"],
    ["a video file as the voice", { hasVideo: true }, {}, "audio_has_video"],
  ])("%s is refused before the hold, not trimmed", async (_why, st, over, code) => {
    Object.assign(state, st)
    const res = await post(body(over))
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe(code)
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("a reading the server could not run is the busy answer (503 probe_unavailable), before the hold", async () => {
    state.audio = "busy"
    const res = await post(body())
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("probe_unavailable")
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
    expect(videoQueue.add).not.toHaveBeenCalled()
  })

  it("a stopped reading is the server's (503); a payer who cannot cover the shortest clip is refused before the download", async () => {
    state.audio = "stopped"
    expect((await post(body())).statusCode).toBe(503)
    state.broke = true
    state.downloads = 0
    expect((await post(body())).statusCode).toBe(402)
    expect(state.downloads).toBe(0)
  })
})

describe("POST /v1/lip-sync — 1440p is LTX 2.5 Fast's alone (decided 2026-11-23)", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    vi.clearAllMocks()
    Object.assign(state, { audio: 7.2, broke: false, floorAsked: [], downloads: 0, guardCalls: [], guardSawLength: [], hasVideo: false, freeVideo: [] })
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => {
      const b = req.body as Record<string, unknown> | undefined
      if (typeof b?.userId === "string") req.userId = b.userId
    })
    await app.register(async (i) => { await lipSyncRoutes(i) })
    await app.ready()
  })
  afterEach(async () => { await app.close() })

  it.each(["seedance-2", "kling-avatar", "infinitalk"])("%s with a stale 1440p is refused before anything is held", async (provider) => {
    const res = await app.inject({ method: "POST", url: "/v1/lip-sync", payload: { provider, imageUrl: "https://cdn.test/face.png", audioUrl: VOICE, userId: USER, resolution: "1440p" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toMatch(/does not render 1440p/)
    expect(state.guardCalls).toEqual([])
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })
})

/** The first bytes of a file of each kind (what the probe read). */
const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftyp" + brand), Buffer.alloc(20)])
const HEAD = {
  mp4: ftyp("isom"),
  m4a: ftyp("M4A "),
  mov: ftyp("qt  "),
  wav: Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt "), Buffer.alloc(16)]),
  webm: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(28)]),
  heic: ftyp("heic"),
  bmp: Buffer.concat([Buffer.from("BM"), Buffer.alloc(30)]),
  pdf: Buffer.from("%PDF-1.7 not a picture"),
  html: Buffer.from("<html>not found</html>"),
}

describe("POST /v1/lip-sync — LTX 2.5 Fast's portrait must be a picture it can use (decided 2026-11-24)", () => {
  let app: FastifyInstance
  beforeEach(async () => {
    vi.clearAllMocks()
    Object.assign(state, { audio: 3.5, broke: false, floorAsked: [], downloads: 0, guardCalls: [], guardSawLength: [], hasVideo: false, freeVideo: [] })
    app = Fastify({ logger: false })
    app.addHook("preHandler", async (req) => {
      const b = req.body as Record<string, unknown> | undefined
      if (typeof b?.userId === "string") req.userId = b.userId
    })
    await app.register(async (i) => { await lipSyncRoutes(i) })
    await app.ready()
  })
  afterEach(async () => {
    face.probe = { size: { width: 1024, height: 1536 }, sizeBytes: 2_000_000 }
    await app.close()
  })
  const post = () => app.inject({ method: "POST", url: "/v1/lip-sync", payload: { provider: "ltx-2.5-fast", imageUrl: "https://cdn.test/videos/clip.mp4", audioUrl: VOICE, userId: USER, resolution: "720p" } })

  it.each([
    ["an MP4 (video or audio by its brand)", HEAD.mp4, /is a video or audio file \(MP4\)/],
    ["an M4A", HEAD.m4a, /is an audio file \(M4A\)/],
    ["a QuickTime movie", HEAD.mov, /is a video \(MOV\)/],
    ["a WAV", HEAD.wav, /is an audio file \(WAV\)/],
    ["a WebM", HEAD.webm, /is a video or audio file \(WEBM\)/],
    ["a BMP", HEAD.bmp, /is a BMP image, which it cannot read/],
    ["a PDF", HEAD.pdf, /could not read the portrait as an image/],
    ["a web page", HEAD.html, /could not read the portrait as an image/],
    ["an empty answer", Buffer.alloc(0), /answered with an empty file/],
  ])("%s as the face is refused with a 400 before the voice is read or anything is held", async (_kind, head, message) => {
    face.probe = { fetched: true, head }
    const res = await post()
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toMatch(message)
    expect(res.json().error.message).toMatch(/PNG, JPEG, WebP, AVIF, HEIC, GIF, TIFF or SVG/)
    expect(res.json().error.message).toMatch(/Nothing was charged\.$/)
    expect(state.downloads).toBe(0)
    expect(state.guardCalls).toEqual([])
    expect(reserveCreditsForJob).not.toHaveBeenCalled()
  })

  it("a portrait that could not be read (a failed or slow fetch) is not refused: the run goes on as before", async () => {
    face.probe = {}
    const res = await post()
    expect(res.statusCode).toBe(200)
    expect(reserveCreditsForJob).toHaveBeenCalled()
  })

  it("a still image passes: one the probe sizes (an SVG among them), and a HEIC the start-frame step converts", async () => {
    expect((await post()).statusCode).toBe(200)
    vi.clearAllMocks()
    face.probe = { fetched: true, head: HEAD.heic, size: { width: 64, height: 64 } }
    expect((await post()).statusCode).toBe(200)
    vi.clearAllMocks()
    face.probe = { fetched: true, head: Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), size: { width: 64, height: 64 } }
    expect((await post()).statusCode).toBe(200)
  })

  it.each([
    ["no size, no viewBox", '<svg xmlns="http://www.w3.org/2000/svg"><rect width="64" height="64" fill="red"/></svg>'],
    ["a percentage width, behind a BOM, an XML declaration, a doctype and a comment", '\ufeff<?xml version="1.0"?>\n<!DOCTYPE svg>\n<!-- drawn by hand -->\n<svg xmlns="http://www.w3.org/2000/svg" width="100%"><circle r="10"/></svg>'],
  ])("an SVG with %s passes (it has no size the probe can read)", async (_shape, text) => {
    face.probe = { fetched: true, head: Buffer.from(text, "utf8") }
    expect((await post()).statusCode).toBe(200)
  })

  /** An `ftyp` box with its major brand and its compatible brands, as a file starts. */
  const ftypBox = (major: string, compatible: readonly string[]) => {
    const size = 16 + 4 * compatible.length
    const box = Buffer.alloc(size)
    box.writeUInt32BE(size, 0)
    box.write("ftyp", 4, "latin1")
    box.write(major, 8, "latin1")
    compatible.forEach((b, i) => box.write(b, 16 + 4 * i, "latin1"))
    return Buffer.concat([box, Buffer.alloc(24)])
  }

  it.each([
    ["a generic image major brand (mif1)", ftypBox("mif1", ["heic", "mif1"])],
    ["a generic image-sequence major brand (msf1)", ftypBox("msf1", ["msf1", "hevc"])],
    ["an isom major brand with heic among its compatible brands", ftypBox("isom", ["isom", "heic", "mif1"])],
    ["an isom major brand with avif among its compatible brands", ftypBox("isom", ["avif", "mif1", "miaf"])],
    ["a major brand not known to be audio or video", ftypBox("abcd", ["abcd"])],
  ])("an ISO-BMFF file with %s and no readable size is let through, never called a video", async (_shape, head) => {
    face.probe = { fetched: true, head }
    expect((await post()).statusCode).toBe(200)
  })

  it.each([
    ["an isom major brand", ftypBox("isom", ["isom", "iso2", "avc1", "mp41"]), /is a video or audio file \(MP4\)/],
    ["an unknown major brand with mp42 among its compatible brands", ftypBox("abcd", ["isom", "mp42"]), /is a video or audio file \(MP4\)/],
    ["a CMAF cmfc major brand", ftypBox("cmfc", ["iso6", "cmfc"]), /is a video or audio file \(MP4\)/],
    ["a CMAF cmf2 major brand", ftypBox("cmf2", ["cmf2"]), /is a video or audio file \(MP4\)/],
    ["a CMAF cmfs major brand", ftypBox("cmfs", ["cmfs"]), /is a video or audio file \(MP4\)/],
    ["a 3GPP 3gp7 major brand", ftypBox("3gp7", ["3gp7", "isom"]), /is a video or audio file \(MP4\)/],
    ["a 3GPP 3gp9 major brand", ftypBox("3gp9", ["3gp9"]), /is a video or audio file \(MP4\)/],
    ["a 3GPP 3ge7 major brand", ftypBox("3ge7", ["3ge7"]), /is a video or audio file \(MP4\)/],
    ["a 3GPP2 3g2c major brand", ftypBox("3g2c", ["3g2c"]), /is a video or audio file \(MP4\)/],
    ["an unknown major brand with 3gp5 among its compatible brands", ftypBox("abcd", ["3gp5"]), /is a video or audio file \(MP4\)/],
    ["an unknown major brand with M4A among its compatible brands", ftypBox("abcd", ["isom", "M4A "]), /is an audio file \(M4A\)/],
  ])("an audio or video file is still refused (%s)", async (_shape, head, message) => {
    face.probe = { fetched: true, head }
    const res = await post()
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toMatch(message)
  })

  it.each([
    ["a HEIC with isom among its compatible brands", ftypBox("heic", ["mif1", "heic", "isom"])],
    ["a raw still (crx)", ftypBox("crx ", ["crx ", "isom"])],
  ])("%s is let through", async (_shape, head) => {
    face.probe = { fetched: true, head }
    expect((await post()).statusCode).toBe(200)
  })

  it("another Lip Sync model is not probed this way: a video as Seedance 2's face goes as before", async () => {
    face.probe = { fetched: true, head: HEAD.mp4 }
    const res = await app.inject({ method: "POST", url: "/v1/lip-sync", payload: { provider: "seedance-2", imageUrl: "https://cdn.test/videos/clip.mp4", audioUrl: VOICE, userId: USER } })
    expect(res.statusCode).toBe(200)
  })
})
