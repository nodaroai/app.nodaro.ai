/**
 * What a voiced run is given reaches every send it can make, and the steps it
 * is priced on run: its end frame, how its frames are fitted, its mode, the
 * loop trim, VEO's 4K step and a sound switched off; and the length it records
 * is the stored clip's. What each supplier is sent is held in
 * voiced-video-frames-wire.test.ts, what the run is charged in
 * voiced-video-settlement.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({
  send: vi.fn(),
  speak: vi.fn(),
  revoice: vi.fn(),
  extractAudio: vi.fn(),
  merge: vi.fn(),
  loopCut: vi.fn(),
  veo4k: vi.fn(),
  servedBy: vi.fn(),
  stripAudio: vi.fn(),
  cleanup: vi.fn(),
  storeUrl: vi.fn(),
  storeLocal: vi.fn(),
  finalize: vi.fn(),
}))

vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "update", "eq", "in"]) chain[m] = () => chain
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null })
  return { supabase: { from: () => chain, rpc: async () => ({ data: null, error: null }) } }
})
vi.mock("@/lib/storage.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  uploadBufferToR2: vi.fn(async () => "https://media.example/voice.mp3"),
}))
vi.mock("@/providers/index.js", () => ({
  imageToVideo: h.send,
  textToVideo: vi.fn(), videoToVideo: vi.fn(), lipSync: vi.fn(), lipSyncVideo: vi.fn(), motionTransfer: vi.fn(), videoUpscale: vi.fn(), speechToVideo: vi.fn(),
}))
vi.mock("@/providers/serving-provider.js", () => ({ defaultProviderOf: h.servedBy }))
vi.mock("@/providers/kie/client.js", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), runVeo4kTask: h.veo4k }))
vi.mock("@/providers/elevenlabs/direct-tts.js", () => ({ directElevenLabsTTS: h.speak, stripAudioTags: (text: string) => text }))
vi.mock("@/providers/elevenlabs/voice-changer.js", () => ({ directVoiceChanger: h.revoice, voiceChangerFromUrl: vi.fn() }))
vi.mock("@/providers/video/extract-audio-track.js", () => ({ extractAudioTrack: h.extractAudio }))
vi.mock("@/providers/video/merge-video-audio.js", () => ({ mergeVideoAudio: h.merge }))
vi.mock("@/providers/video/apply-smart-loop-cut.js", () => ({ applySmartLoopCutLocal: h.loopCut }))
vi.mock("@/providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  cleanupWorkDir: h.cleanup,
  createWorkDir: vi.fn(async () => "/tmp/silent"),
  downloadFile: vi.fn(async () => undefined),
  stripAudio: h.stripAudio,
}))
// The clip as the supplier delivered it is 7.96 s long.
vi.mock("@/lib/seedance2-ref-video-settle.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  measureSeedance2Settle: vi.fn(async () => ({ baseCredits: undefined, seconds: undefined, deliveredSec: 7.96 })),
}))
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readFile: vi.fn(async () => Buffer.from("audio")),
}))
vi.mock("../../../lib/job-finalize.js", () => ({ finalizeJobWithMedia: h.finalize }))
vi.mock("../../shared.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../shared.js")>()),
  uploadVideoMaybeWatermark: h.storeUrl,
  watermarkLocalVideoAndUpload: h.storeLocal,
  generateAndUploadThumbnail: vi.fn(async () => "https://media.example/thumb.png"),
  setJobProgress: vi.fn(async () => undefined),
  withProgressRamp: vi.fn(async (_job: unknown, _id: unknown, _opts: unknown, fn: () => Promise<unknown>) => fn()),
}))

import { videoAIHandlers } from "../video-ai.js"

const START = "https://media.example/start.png"
const END = "https://media.example/end.png"
const REF = "https://media.example/ref.png"
const RAW = "https://supplier.example/raw.mp4"
const RAW_4K = "https://supplier.example/raw-4k.mp4"
const TRIMMED = { path: "/tmp/loop/trimmed.mp4", dir: "/tmp/loop" }

beforeEach(() => {
  vi.clearAllMocks()
  h.send.mockResolvedValue({ url: RAW, providerUsed: "kie", cost: 0.3, displayCost: 0.375, kieTaskId: "base-task" })
  h.servedBy.mockResolvedValue({ id: "kie" })
  h.veo4k.mockResolvedValue({ resultJson: { resultUrls: [RAW_4K] } })
  h.speak.mockResolvedValue(Buffer.from("speech"))
  h.revoice.mockResolvedValue(Buffer.from("revoiced"))
  h.extractAudio.mockResolvedValue({ audioPath: "/tmp/spoken/a.mp3", workDir: "/tmp/spoken" })
  h.merge.mockResolvedValue("/tmp/merged/out.mp4")
  h.loopCut.mockResolvedValue(TRIMMED)
  h.stripAudio.mockResolvedValue(undefined)
  h.cleanup.mockResolvedValue(undefined)
  h.storeUrl.mockResolvedValue({ videoUrl: "https://media.example/job-1.mp4" })
  h.storeLocal.mockResolvedValue({ videoUrl: "https://media.example/job-1.mp4" })
  h.finalize.mockResolvedValue({ ok: true })
})

const VOICE = { characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }] }
const LINE = { dialogue: [{ speaker: "Anna", line: "good morning" }] }

const run = (data: Record<string, unknown>) => videoAIHandlers["voiced-video"]!(
  { name: "voiced-video", id: "bull-1", updateProgress: vi.fn(), data: { jobId: "job-1", imageUrl: START, prompt: "she greets the room", duration: 8, voicedAudioAddon: 25, ...LINE, ...data } } as never,
  { jobId: "job-1", jobUserId: "user-1", usageLogId: "log-1", shouldWatermark: false },
)
const sentEndFrame = () => h.send.mock.calls.at(-1)![4] as string | undefined
const sentOptions = () => h.send.mock.calls.at(-1)![5] as Record<string, unknown>
const finalized = () => h.finalize.mock.calls[0]![0] as { extraOutputData: Record<string, unknown>; extraNonProviderCredits: number; loopTrimAddonRefundCredits: number; deliveredVideoSec?: number }

/** Every send a voiced run can make: the model it is made on, what it takes to reach it, and the job it leaves. */
const SENDS: Array<[string, { provider: string; over: Record<string, unknown>; speechDown?: boolean }]> = [
  ["the send that lip-syncs to the voice track", { provider: "seedance-2", over: VOICE }],
  ["the send of a model that speaks the line itself", { provider: "veo3_lite", over: VOICE }],
  ["the plain clip of a run with no voice", { provider: "kling-3.0", over: {} }],
  ["the plain clip after the speech could not be made", { provider: "minimax-h3", over: VOICE, speechDown: true }],
]

describe("every send carries what the run was given", () => {
  it.each(SENDS)("%s: the end frame", async (_name, { provider, over, speechDown }) => {
    if (speechDown) h.speak.mockRejectedValueOnce(new Error("speech is down"))
    await run({ provider, endFrameUrl: END, ...over })
    expect(h.send).toHaveBeenCalledTimes(1)
    expect(sentEndFrame()).toBe(END)
  })

  it.each(SENDS)("%s: how its frames are fitted; not named when the run names none", async (_name, { provider, over, speechDown }) => {
    if (speechDown) h.speak.mockRejectedValue(new Error("speech is down"))
    await run({ provider, frameFit: "original", ...over })
    expect(sentOptions()).toMatchObject({ frameFit: "original" })
    await run({ provider, ...over })
    expect(sentOptions()).not.toHaveProperty("frameFit")
    expect(sentEndFrame()).toBeUndefined()
  })

  it.each(SENDS)("%s: VEO's mode on a run with no start frame, and on no other: beside one, the mode could leave the frames out", async (_name, { provider, over, speechDown }) => {
    if (speechDown) h.speak.mockRejectedValue(new Error("speech is down"))
    const references = { provider, referenceImageUrls: [REF], ...over }
    await run({ ...references, imageUrl: undefined, generationType: "REFERENCE_2_VIDEO" })
    expect(sentOptions()).toMatchObject({ generationType: "REFERENCE_2_VIDEO", referenceImageUrls: [REF] })
    await run({ ...references, imageUrl: undefined })
    expect(sentOptions()).not.toHaveProperty("generationType")
    await run({ ...references, generationType: "REFERENCE_2_VIDEO" })
    expect(sentOptions()).not.toHaveProperty("generationType")
    expect(sentOptions()).toMatchObject({ referenceImageUrls: [REF] })
  })

  // The route leaves these out and says so before the run is priced; a job it queued before that is sent the same way.
  it.each([
    ["a model with no end frame", { provider: "kling", ...VOICE }],
    ["a model with no end frame, and no voice", { provider: "kling" }],
    ["a model that takes an end frame only beside a start frame", { provider: "veo3_lite", imageUrl: undefined, referenceImageUrls: [REF], ...VOICE }],
  ])("the end frame stays out on %s, and the clip is made", async (_name, data) => {
    await run({ endFrameUrl: END, ...data })
    expect(sentEndFrame()).toBeUndefined()
    expect(h.finalize).toHaveBeenCalledTimes(1)
  })
})

describe("a loop trim", () => {
  const LOOP = { loopTrim: { enabled: true, framesToTest: 24, quality: "lossless" } }

  it.each([
    ["the voice track laid on the clip", "seedance-2"],
    ["the model's speech in the character's voice", "kling-3.0"],
  ])("cuts the clip, then %s is cut to it, and its folder is removed", async (_name, provider) => {
    await run({ provider, ...VOICE, ...LOOP })
    expect(h.loopCut).toHaveBeenCalledWith(RAW, { lookbackFrames: 24, quality: "lossless", outputSilent: undefined })
    expect(h.merge).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: RAW, videoPath: TRIMMED.path, fitAudioToVideo: true, keepOriginalAudio: false, keepPicture: true }))
    expect(h.cleanup).toHaveBeenCalledWith(TRIMMED.dir)
    expect(finalized().extraOutputData).toMatchObject({ voiceApplied: true })
  })

  it("the voice failed: the cut clip is the one stored", async () => {
    h.revoice.mockRejectedValueOnce(new Error("speech to speech is down"))
    await run({ provider: "kling-3.0", ...VOICE, ...LOOP })
    expect(h.storeLocal).toHaveBeenCalledWith(TRIMMED.path, "job-1", "user-1", false)
    expect(h.storeUrl).not.toHaveBeenCalled()
    expect(h.cleanup).toHaveBeenCalledWith(TRIMMED.dir)
  })

  it("no voice: the plain clip is cut too", async () => {
    await run({ provider: "kling-3.0", sound: false, ...LOOP })
    expect(h.loopCut).toHaveBeenCalledWith(RAW, { lookbackFrames: 24, quality: "lossless", outputSilent: true })
    expect(h.storeLocal).toHaveBeenCalledWith(TRIMMED.path, "job-1", "user-1", false)
    expect(h.cleanup).toHaveBeenCalledWith(TRIMMED.dir)
  })

  it("a cut that failed keeps the whole clip, with its voice, and is not charged", async () => {
    h.loopCut.mockRejectedValueOnce(new Error("no loop point"))
    await run({ provider: "kling-3.0", ...VOICE, ...LOOP })
    const merged = h.merge.mock.calls[0]![0] as Record<string, unknown>
    expect(merged.videoUrl).toBe(RAW)
    expect(merged).not.toHaveProperty("videoPath")
    expect(merged).not.toHaveProperty("fitAudioToVideo")
    // 24 frames of an 8 s clip: 10 x (2 + 1). The voice is charged, the trim comes off.
    expect(finalized()).toMatchObject({ extraNonProviderCredits: 25, loopTrimAddonRefundCredits: 30, extraOutputData: { voiceApplied: true } })
  })

  it("not asked for: nothing is cut", async () => {
    await run({ provider: "kling-3.0", ...VOICE, loopTrim: { enabled: false } })
    expect(h.loopCut).not.toHaveBeenCalled()
  })
})

describe("the length handed on as the stored clip's", () => {
  it("is the delivered clip's, when that is the clip stored", async () => {
    await run({ provider: "seedance-2-5" })
    expect(finalized().deliveredVideoSec).toBe(7.96)
  })

  it.each([
    ["a voice laid on it", { provider: "seedance-2-5", ...VOICE }],
    ["a loop trim, and no voice", { provider: "seedance-2-5", loopTrim: { enabled: true } }],
    ["the 4K step, and no voice", { provider: "veo3_lite", resolution: "4k" }],
    ["its sound taken off", { provider: "veo3_lite", sound: false }],
  ])("is left to be measured on a clip changed after it was delivered: %s", async (_name, data) => {
    await run(data)
    expect(h.finalize).toHaveBeenCalledTimes(1)
    expect(finalized().deliveredVideoSec).toBeUndefined()
  })
})

describe("VEO at 4K", () => {
  const VEO_4K = { provider: "veo3_lite", resolution: "4k" }

  it.each([
    ["with a voice", VOICE],
    ["with no voice", {}],
  ])("%s: a 1080p base is taken up to 4K, as on an unvoiced run", async (_name, cast) => {
    await run({ ...VEO_4K, ...cast })
    expect(sentOptions().resolution).toBe("1080p")
    // No provider call of this lane is registered: a recovered one would complete the job without its voice.
    expect(h.veo4k).toHaveBeenCalledWith("base-task", 0, undefined)
  })

  it("the voice is laid on the 4K picture", async () => {
    await run({ ...VEO_4K, ...VOICE })
    expect(h.extractAudio).toHaveBeenCalledWith(RAW)
    expect(h.merge).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: RAW_4K }))
  })

  it("the clip kept when the voice fails is the 4K one", async () => {
    h.revoice.mockRejectedValueOnce(new Error("speech to speech is down"))
    await run({ ...VEO_4K, ...VOICE })
    expect(h.storeUrl).toHaveBeenCalledWith(RAW_4K, "job-1", "user-1", false)
  })

  it("served by the Nodaro Cloud connection: 4K is asked of it, which makes both steps", async () => {
    h.servedBy.mockResolvedValue({ id: "nodaro" })
    await run({ ...VEO_4K, ...VOICE })
    expect(sentOptions().resolution).toBe("4k")
    expect(h.veo4k).not.toHaveBeenCalled()
  })

  it("every other size, and every other model, is sent as it was asked for", async () => {
    for (const data of [{ provider: "veo3_lite", resolution: "1080p" }, { provider: "seedance-2", resolution: "4k" }]) {
      await run({ ...data, ...VOICE })
      expect(sentOptions().resolution).toBe(data.resolution)
    }
    expect(h.veo4k).not.toHaveBeenCalled()
  })
})

describe("a clip asked for without sound", () => {
  it.each([{ sound: false }, { generateAudio: false }])("VEO has no switch for it: the sound of a clip with no voice is taken off, %o", async (asked) => {
    await run({ provider: "veo3_lite", ...asked })
    expect(h.stripAudio).toHaveBeenCalledWith("/tmp/silent/in.mp4", "/tmp/silent/out.mp4")
    expect(h.storeLocal).toHaveBeenCalledWith("/tmp/silent/out.mp4", "job-1", "user-1", false)
    expect(h.cleanup).toHaveBeenCalledWith("/tmp/silent")
  })

  it("a loop cut before it is read in place, and both folders are removed", async () => {
    await run({ provider: "veo3_lite", sound: false, loopTrim: { enabled: true } })
    expect(h.stripAudio).toHaveBeenCalledWith(TRIMMED.path, "/tmp/silent/out.mp4")
    expect(h.storeLocal).toHaveBeenCalledWith("/tmp/silent/out.mp4", "job-1", "user-1", false)
    expect(h.cleanup).toHaveBeenCalledWith(TRIMMED.dir)
    expect(h.cleanup).toHaveBeenCalledWith("/tmp/silent")
  })

  it("a clip that speaks in the character's voice keeps it", async () => {
    await run({ provider: "veo3_lite", sound: false, ...VOICE })
    expect(h.stripAudio).not.toHaveBeenCalled()
    expect(finalized().extraOutputData).toMatchObject({ voiceApplied: true })
  })
})
