/**
 * A VEO clip asked for without sound, from a picture and from text. The model has
 * no sound switch and always makes the sound, so the worker takes it off the
 * delivered clip, whichever name of the setting the request carries. (The voiced
 * lane: voiced-video-inputs.test.ts.)
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  clip: { url: "https://cdn.example.com/delivered.mp4", providerUsed: "veo3_lite", cost: 1, displayCost: 1 },
  make: vi.fn(),
  stripAudio: vi.fn(async () => undefined),
  finalize: vi.fn(async () => ({ ok: true })),
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: () => ({ update: () => ({ eq: async () => ({ data: null, error: null }) }) }) } }))
vi.mock("@/lib/storage.js", () => ({
  uploadToR2: async () => "https://cdn.example.com/stored.mp4",
  uploadBufferToR2: async () => "https://cdn.example.com/stored.bin",
  uploadFileToR2: async () => "https://cdn.example.com/stored-silent.mp4",
}))
vi.mock("@/providers/index.js", () => ({
  imageToVideo: h.make, textToVideo: h.make, videoToVideo: vi.fn(), lipSync: vi.fn(), motionTransfer: vi.fn(), videoUpscale: vi.fn(),
}))
vi.mock("@/providers/video/merge-video-audio.js", () => ({ mergeVideoAudio: async () => "/tmp/merge/merged.mp4" }))
vi.mock("@/providers/video/ffmpeg-utils.js", () => ({
  cleanupWorkDir: async () => undefined,
  createWorkDir: async () => "/tmp/silent",
  downloadFile: async () => undefined,
  stripAudio: h.stripAudio,
}))
vi.mock("../../../lib/job-finalize.js", () => ({ finalizeJobWithMedia: h.finalize }))
vi.mock("../../shared.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../shared.js")>()),
  commitJobCredits: async () => undefined,
  shouldSaveJobResult: async () => true,
  markJobCompleted: async () => true,
  uploadVideoMaybeWatermark: async () => ({ videoUrl: "https://cdn.example.com/stored.mp4" }),
  watermarkLocalVideoAndUpload: async () => ({ videoUrl: "https://cdn.example.com/stored-silent.mp4" }),
  generateAndUploadThumbnail: async () => "https://cdn.example.com/thumb.png",
  setJobProgress: async () => undefined,
  startProgressRamp: () => ({ stop: () => undefined }),
  withProgressRamp: async (_job: unknown, _id: unknown, _opts: unknown, fn: () => Promise<unknown>) => fn(),
}))

import { videoAIHandlers } from "../video-ai.js"

const LANES = { "image-to-video": { imageUrl: "https://cdn.example.com/start.png" }, "text-to-video": {} } as const

const run = (lane: keyof typeof LANES, data: Record<string, unknown>) =>
  videoAIHandlers[lane]!(
    { name: lane, id: "bull-1", updateProgress: vi.fn(), data: { jobId: "job-1", prompt: "a fox", provider: "veo3_lite", duration: 8, ...LANES[lane], ...data } } as never,
    { jobId: "job-1", jobUserId: "user-1", usageLogId: "log-1", shouldWatermark: false } as never,
  )

beforeEach(() => {
  vi.clearAllMocks()
  h.make.mockResolvedValue(h.clip)
})

describe.each(Object.keys(LANES) as (keyof typeof LANES)[])("a VEO clip made %s", (lane) => {
  it.each([{ sound: false }, { generateAudio: false }, { sound: false, generateAudio: true }])("has its sound taken off when asked for none, %o", async (asked) => {
    await run(lane, asked)
    expect(h.stripAudio).toHaveBeenCalledTimes(1)
    expect(h.finalize).toHaveBeenCalledTimes(1)
  })

  it.each([{}, { generateAudio: true }, { sound: true, generateAudio: false }])("keeps it otherwise, %o", async (asked) => {
    await run(lane, asked)
    expect(h.stripAudio).not.toHaveBeenCalled()
    expect(h.finalize).toHaveBeenCalledTimes(1)
  })

  it("another model's clip is left as it was delivered: its request carries the switch", async () => {
    await run(lane, { provider: "seedance-2-5", generateAudio: false })
    expect(h.stripAudio).not.toHaveBeenCalled()
  })
})

it("a picture's clip with an audio of its own keeps the sound for the merge to decide", async () => {
  await run("image-to-video", { generateAudio: false, audioUrl: "https://cdn.example.com/song.mp3" })
  expect(h.stripAudio).not.toHaveBeenCalled()
})
