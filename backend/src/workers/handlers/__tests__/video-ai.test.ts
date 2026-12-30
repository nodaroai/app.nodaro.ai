import { describe, it, expect, vi, beforeEach } from "vitest"

// ---------------------------------------------------------------------------
// Mocks — vi.hoisted() for variables used inside vi.mock()
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const mockImageToVideo = vi.fn()
  const mockTextToVideo = vi.fn()
  const mockVideoToVideo = vi.fn()
  const mockLipSync = vi.fn()
  const mockMotionTransfer = vi.fn()
  const mockVideoUpscale = vi.fn()
  const mockFalLipSync = vi.fn()
  const mockLipSyncVideo = vi.fn()

  const mockSpeechToVideo = vi.fn()

  const mockUploadToR2 = vi.fn().mockResolvedValue("https://r2.example.com/videos/raw.mp4")
  const mockMergeVideoAudio = vi.fn().mockResolvedValue("/tmp/workdir/merged.mp4")
  const mockCleanupWorkDir = vi.fn().mockResolvedValue(undefined)
  // The stream probe of a delivered lip-sync clip (the voice-line step).
  const mockProbeMediaStreams = vi.fn().mockResolvedValue({ hasVideo: true, hasAudio: true })

  const mockCommitJobCredits = vi.fn().mockResolvedValue(undefined)
  const mockShouldSaveJobResult = vi.fn().mockResolvedValue(true)
  const mockMarkJobCompleted = vi.fn().mockResolvedValue(true)
  const mockFinalizeJobWithMedia = vi.fn().mockResolvedValue({ ok: true })
  const mockUploadVideoMaybeWatermark = vi.fn().mockResolvedValue({ videoUrl: "https://r2.example.com/videos/job-1.mp4" })
  const mockWatermarkLocalVideoAndUpload = vi.fn().mockResolvedValue({ videoUrl: "https://r2.example.com/videos/job-1-merged.mp4" })
  const mockGenerateAndUploadThumbnail = vi.fn().mockResolvedValue("https://r2.example.com/thumbnails/job-1.png")

  // Supabase chain
  const mockEq = vi.fn().mockResolvedValue({ data: null, error: null })
  const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
  const mockFrom = vi.fn().mockReturnValue({ update: mockUpdate })

  // setJobProgress is now the canonical path for provider onProgress
  // callbacks (was raw supabase.from("jobs").update() before). Hoisted so
  // tests can assert which progress values flowed through it.
  const mockSetJobProgress = vi.fn(async () => {})

  return {
    mockImageToVideo,
    mockTextToVideo,
    mockVideoToVideo,
    mockLipSync,
    mockMotionTransfer,
    mockVideoUpscale,
    mockFalLipSync,
    mockLipSyncVideo,
    mockSpeechToVideo,
    mockUploadToR2,
    mockMergeVideoAudio,
    mockCleanupWorkDir,
    mockProbeMediaStreams,
    mockCommitJobCredits,
    mockShouldSaveJobResult,
    mockMarkJobCompleted,
    mockUploadVideoMaybeWatermark,
    mockWatermarkLocalVideoAndUpload,
    mockGenerateAndUploadThumbnail,
    mockFinalizeJobWithMedia,
    mockFrom,
    mockUpdate,
    mockEq,
    mockSetJobProgress,
  }
})

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: mocks.mockFrom },
}))

vi.mock("@/lib/storage.js", () => ({
  uploadToR2: mocks.mockUploadToR2,
}))

vi.mock("@/providers/index.js", () => ({
  imageToVideo: mocks.mockImageToVideo,
  textToVideo: mocks.mockTextToVideo,
  videoToVideo: mocks.mockVideoToVideo,
  lipSync: mocks.mockLipSync,
  lipSyncVideo: mocks.mockLipSyncVideo,
  motionTransfer: mocks.mockMotionTransfer,
  videoUpscale: mocks.mockVideoUpscale,
  speechToVideo: mocks.mockSpeechToVideo,
}))

vi.mock("../../../providers/fal/lip-sync.js", () => ({
  falLipSync: mocks.mockFalLipSync,
}))

// The Replicate lip-sync lane (HeyGen Lipsync Precision, Sync Lipsync 2 Pro): what it is sent.
const replicateLane = vi.hoisted(() => ({ lipSync: vi.fn(async () => ({ videoUrl: "https://replicate.test/out.mp4", cost: 0.02 })) }))
vi.mock("../../../providers/replicate/lip-sync.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  replicateLipSync: replicateLane.lipSync,
}))

// Whether outside providers can fetch this install's storage (Cloud: yes).
const mediaReach = vi.hoisted(() => ({ public: true }))
vi.mock("../../../lib/own-media-reachability.js", () => ({ providersCanFetchOwnMedia: () => mediaReach.public }))

// A bucketed lip-sync model's audio preparation (its own tests run it): our copy, or its refusal.
const lipSyncPrep = vi.hoisted(() => ({
  prepare: vi.fn(async (_url: string, _pricing: unknown, _label: string, held: number | undefined) => ({
    url: "https://cdn.test/scratch/lip-sync-prepared.mp3", measuredSec: 42, billedSeconds: held, padded: false, trimmed: false,
  })),
}))
vi.mock("../../../providers/kie/lip-sync-audio.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prepareLipSyncAudio: lipSyncPrep.prepare,
}))

// A film shot's clip repeated to the end of a longer line (its own tests run it): our copy, or its failure.
const clipRepeat = vi.hoisted(() => ({
  repeat: vi.fn(async (_url: string, _lineSec: number, _label: string) => "https://cdn.test/scratch/lip-sync-clip-repeated.mp4"),
}))
vi.mock("../../../providers/video/repeat-clip.js", () => ({ repeatClipForLine: clipRepeat.repeat }))

vi.mock("@/providers/video/merge-video-audio.js", () => ({
  mergeVideoAudio: mocks.mockMergeVideoAudio,
}))

vi.mock("@/lib/credit-base-cost.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/credit-base-cost.js")>()),
  // The Topaz unit row at 40 base credits.
  unitRateBaseCredits: vi.fn(async (_rateId: string, units: number) => units * 40),
}))

vi.mock("@/providers/video/ffmpeg-utils.js", () => ({
  cleanupWorkDir: mocks.mockCleanupWorkDir,
  probeMediaStreams: mocks.mockProbeMediaStreams,
  COMBINE_DELIVERY_CRF: "18",
}))

vi.mock("../../shared.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared.js")>()
  return {
    ...actual,
    commitJobCredits: mocks.mockCommitJobCredits,
    shouldSaveJobResult: mocks.mockShouldSaveJobResult,
    markJobCompleted: mocks.mockMarkJobCompleted,
    uploadVideoMaybeWatermark: mocks.mockUploadVideoMaybeWatermark,
    watermarkLocalVideoAndUpload: mocks.mockWatermarkLocalVideoAndUpload,
    generateAndUploadThumbnail: mocks.mockGenerateAndUploadThumbnail,
    setJobProgress: mocks.mockSetJobProgress,
    startProgressRamp: vi.fn(() => ({ stop: vi.fn() })),
    withProgressRamp: vi.fn(async (_job: unknown, _id: unknown, _opts: unknown, fn: () => Promise<unknown>) => fn()),
  }
})

vi.mock("@/providers/kie/video.js", () => ({
  KieVideoProvider: class {
    speechToVideo = mocks.mockSpeechToVideo
  },
}))

vi.mock("../../../lib/job-finalize.js", () => ({
  finalizeJobWithMedia: mocks.mockFinalizeJobWithMedia,
}))

// ---------------------------------------------------------------------------
// Import module under test
// ---------------------------------------------------------------------------

import { videoAIHandlers } from "../video-ai.js"
import { isPostProcessingError, PostProcessingError } from "../../../lib/post-processing-error.js"
import { SEEDANCE_LIP_SYNC_PROVIDERS } from "@nodaro/shared/models"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeJob(name: string, data: Record<string, unknown> = {}) {
  return {
    name,
    data: { jobId: "job-1", ...data },
    id: "bull-1",
    updateProgress: vi.fn(),
  }
}

function makeCtx(overrides: Record<string, unknown> = {}) {
  return {
    jobId: "job-1",
    jobUserId: "user-1",
    usageLogId: "usage-1",
    shouldWatermark: false,
    ...overrides,
  }
}

const VIDEO_RESULT = {
  url: "https://provider.example.com/video.mp4",
  providerUsed: "minimax",
  cost: 0.40,
  displayCost: 0.50,
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

const S2V_RESULT = {
  url: "https://provider.example.com/s2v.mp4",
  cost: 0.06,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockImageToVideo.mockResolvedValue(VIDEO_RESULT)
  mocks.mockTextToVideo.mockResolvedValue(VIDEO_RESULT)
  mocks.mockVideoToVideo.mockResolvedValue(VIDEO_RESULT)
  mocks.mockLipSync.mockResolvedValue(VIDEO_RESULT)
  mocks.mockLipSyncVideo.mockResolvedValue(VIDEO_RESULT)
  mocks.mockFalLipSync.mockResolvedValue({ videoUrl: "https://fal.media/out.mp4", cost: 8.0 })
  mocks.mockMotionTransfer.mockResolvedValue(VIDEO_RESULT)
  mocks.mockVideoUpscale.mockResolvedValue(VIDEO_RESULT)
  mocks.mockSpeechToVideo.mockResolvedValue(S2V_RESULT)
  mocks.mockShouldSaveJobResult.mockResolvedValue(true)
  mocks.mockUploadVideoMaybeWatermark.mockResolvedValue({ videoUrl: "https://r2.example.com/videos/job-1.mp4" })
  mocks.mockUploadToR2.mockResolvedValue("https://r2.example.com/videos/raw.mp4")
  mocks.mockMergeVideoAudio.mockResolvedValue("/tmp/workdir/merged.mp4")
  mocks.mockProbeMediaStreams.mockResolvedValue({ hasVideo: true, hasAudio: true })
  mocks.mockWatermarkLocalVideoAndUpload.mockResolvedValue({ videoUrl: "https://r2.example.com/videos/job-1-merged.mp4" })
  mocks.mockGenerateAndUploadThumbnail.mockResolvedValue("https://r2.example.com/thumbnails/job-1.png")
})

// ---------------------------------------------------------------------------
// image-to-video
// ---------------------------------------------------------------------------

describe("image-to-video handler", () => {
  const handler = videoAIHandlers["image-to-video"]

  it("happy path without audio: uploads with watermark check, generates thumbnail", async () => {
    const job = makeJob("image-to-video", { imageUrl: "https://img.png", prompt: "animate" })
    await handler(job as never, makeCtx())

    expect(mocks.mockImageToVideo).toHaveBeenCalledWith(
      "https://img.png", "minimax", "animate", undefined, undefined,
      expect.objectContaining({ onProgress: expect.any(Function) }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalledWith(
      VIDEO_RESULT.url, "job-1", "user-1", false,
    )
    expect(mocks.mockGenerateAndUploadThumbnail).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("audio merge branch: merges straight from the delivered file → stores only the merge (decided 2026-11-22)", async () => {
    const job = makeJob("image-to-video", {
      imageUrl: "https://img.png",
      audioUrl: "https://audio.mp3",
      prompt: "with sound",
    })
    await handler(job as never, makeCtx({ shouldWatermark: true }))

    // Nothing unmerged is stored: no raw copy at the job's bare key (on a
    // watermarked run it was the unwatermarked picture, at a derivable key).
    expect(mocks.mockUploadToR2).not.toHaveBeenCalled()
    expect(mocks.mockUploadVideoMaybeWatermark).not.toHaveBeenCalled()

    // Should merge, from the provider's own url
    // Strict: exactly these args, no extra keys (shared builder, draftAudioMuxMergeArgs).
    expect(mocks.mockMergeVideoAudio.mock.calls).toStrictEqual([[{
      videoUrl: VIDEO_RESULT.url,
      audioUrl: "https://audio.mp3",
      voiceoverVolume: 100,
      backgroundVolume: 30,
      keepOriginalAudio: false,
      // The provider's picture is copied as it is (decided 2026-11-22: the steps that finish a generation keep 10-bit).
      keepPicture: true,
    }]])

    // Should watermark the merged file
    expect(mocks.mockWatermarkLocalVideoAndUpload).toHaveBeenCalledWith(
      "/tmp/workdir/merged.mp4", "job-1-merged", "user-1", true,
    )

    expect(mocks.mockCleanupWorkDir).toHaveBeenCalledWith("/tmp/workdir")
  })

  it("generateAudio=true sets keepOriginalAudio=true in merge", async () => {
    const job = makeJob("image-to-video", {
      imageUrl: "https://img.png",
      audioUrl: "https://audio.mp3",
      generateAudio: true,
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockMergeVideoAudio).toHaveBeenCalledWith(
      expect.objectContaining({ keepOriginalAudio: true }),
    )
  })

  it("passes progress callback that updates DB", async () => {
    const job = makeJob("image-to-video", { imageUrl: "https://img.png" })
    await handler(job as never, makeCtx())

    // Grab the onProgress callback from the call
    const opts = mocks.mockImageToVideo.mock.calls[0][5]
    await opts.onProgress(42)

    // onProgress now routes through setJobProgress so the monotonic
    // guard suppresses any racing backwards writes from the ramp.
    expect(mocks.mockSetJobProgress).toHaveBeenCalledWith(expect.anything(), "job-1", 42)
  })

  it("maps shots to multiPrompt format", async () => {
    const shots = [
      { prompt: "shot 1", duration: 5 },
      { prompt: "shot 2", duration: 10 },
    ]
    const job = makeJob("image-to-video", { imageUrl: "https://img.png", shots })
    await handler(job as never, makeCtx())

    const opts = mocks.mockImageToVideo.mock.calls[0][5]
    expect(opts.multiPrompt).toEqual([
      { prompt: "shot 1", duration: 5 },
      { prompt: "shot 2", duration: 10 },
    ])
  })

  it("maps elements to klingElements format (image type)", async () => {
    const elements = [
      { name: "char", description: "hero", type: "image" as const, urls: ["https://a.png"] },
    ]
    const job = makeJob("image-to-video", { imageUrl: "https://img.png", elements })
    await handler(job as never, makeCtx())

    const opts = mocks.mockImageToVideo.mock.calls[0][5]
    expect(opts.klingElements).toEqual([
      { name: "char", description: "hero", element_input_urls: ["https://a.png"] },
    ])
  })

  it("maps elements to klingElements format (video type)", async () => {
    const elements = [
      { name: "bg", description: "background", type: "video" as const, urls: ["https://v.mp4"] },
    ]
    const job = makeJob("image-to-video", { imageUrl: "https://img.png", elements })
    await handler(job as never, makeCtx())

    const opts = mocks.mockImageToVideo.mock.calls[0][5]
    expect(opts.klingElements).toEqual([
      { name: "bg", description: "background", element_input_video_urls: ["https://v.mp4"] },
    ])
  })

  it("returns early when cancelled", async () => {
    mocks.mockShouldSaveJobResult.mockResolvedValueOnce(false)
    const job = makeJob("image-to-video", { imageUrl: "https://img.png" })
    await handler(job as never, makeCtx())

    expect(mocks.mockCommitJobCredits).not.toHaveBeenCalled()
  })

  it("uses default provider 'minimax' when none specified", async () => {
    const job = makeJob("image-to-video", { imageUrl: "https://img.png" })
    await handler(job as never, makeCtx())

    expect(mocks.mockImageToVideo).toHaveBeenCalledWith(
      "https://img.png", "minimax", undefined, undefined, undefined,
      expect.any(Object),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  // Reconciliation wiring (Task 1.11): when the provider fires onTaskCreated
  // with a taskId, the persistence layer writes provider_kind +
  // provider_task_id + provider_call_started_at on the job row. minimax routes
  // through KIE standard, so the kind is "kie-standard".
  it("persists provider_kind + provider_task_id on the job row via makeOnTaskCreated", async () => {
    mocks.mockImageToVideo.mockImplementationOnce(
      async (
        _imageUrl: unknown,
        _provider: unknown,
        _prompt: unknown,
        _duration: unknown,
        _endFrame: unknown,
        _options: unknown,
        reconcileOpts?: { onTaskCreated?: (taskId: string) => Promise<void> },
      ) => {
        if (reconcileOpts?.onTaskCreated) {
          await reconcileOpts.onTaskCreated("t-test")
        }
        return VIDEO_RESULT
      },
    )
    const job = makeJob("image-to-video", { imageUrl: "https://img.png" })

    await handler(job as never, makeCtx())

    expect(mocks.mockFrom).toHaveBeenCalledWith("jobs")
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_kind: "kie-standard",
        provider_task_id: "t-test",
        provider_call_started_at: expect.any(String),
      }),
    )
    expect(mocks.mockEq).toHaveBeenCalledWith("id", "job-1")
  })
})

// ---------------------------------------------------------------------------
// video-to-video
// ---------------------------------------------------------------------------

describe("video-to-video handler", () => {
  const handler = videoAIHandlers["video-to-video"]

  it("happy path: transforms, uploads, saves, commits credits", async () => {
    const job = makeJob("video-to-video", { videoUrl: "https://vid.mp4", prompt: "stylize" })
    await handler(job as never, makeCtx())

    expect(mocks.mockVideoToVideo).toHaveBeenCalledWith(
      "https://vid.mp4", "wan", "stylize",
      expect.any(Object),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalled()
    expect(mocks.mockGenerateAndUploadThumbnail).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("uses default provider 'wan' when none specified", async () => {
    const job = makeJob("video-to-video", { videoUrl: "https://vid.mp4" })
    await handler(job as never, makeCtx())

    expect(mocks.mockVideoToVideo).toHaveBeenCalledWith(
      "https://vid.mp4", "wan", undefined,
      expect.any(Object),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("uses custom provider when specified", async () => {
    const job = makeJob("video-to-video", { videoUrl: "https://vid.mp4", provider: "custom" })
    await handler(job as never, makeCtx())

    expect(mocks.mockVideoToVideo).toHaveBeenCalledWith(
      "https://vid.mp4", "custom", undefined,
      expect.any(Object),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("hands the runner the seconds the run is priced for (the recorded cost's estimate reads them)", async () => {
    const job = makeJob("video-to-video", { videoUrl: "https://vid.mp4", provider: "wan-videoedit", resolution: "720p", videoToVideoBilledSeconds: 8 })
    await handler(job as never, makeCtx())

    expect(mocks.mockVideoToVideo).toHaveBeenCalledWith(
      "https://vid.mp4", "wan-videoedit", undefined,
      expect.objectContaining({ resolution: "720p", videoToVideoBilledSeconds: 8 }),
      expect.anything(),
    )
  })
})

// ---------------------------------------------------------------------------
// text-to-video
// ---------------------------------------------------------------------------

describe("text-to-video handler", () => {
  const handler = videoAIHandlers["text-to-video"]

  /**
   * Seedance 2.5 MOV output for a child job (the route sets `outputFormat`
   * only when it honoured it): the provider is asked for mov, and a mov the
   * provider returned is kept as `.mov` — never through the browser-safe
   * transcode, which would turn it back into an mp4. Watermarked → the
   * watermark step's mp4.
   */
  describe("seedance 2.5 mov output", () => {
    const MOV_RESULT = { ...VIDEO_RESULT, url: "https://provider.example.com/out/edit.mov?sig=abc", providerUsed: "seedance-2-5" }

    it("asks the provider for mov and stores the mov result with ext mov", async () => {
      mocks.mockTextToVideo.mockResolvedValue(MOV_RESULT)
      mocks.mockUploadToR2.mockResolvedValue("https://r2.example.com/videos/job-1.mov")
      await handler(makeJob("text-to-video", { prompt: "edit", provider: "seedance-2-5", outputFormat: "mov" }) as never, makeCtx())

      expect(mocks.mockTextToVideo.mock.calls[0][4]).toMatchObject({ outputFormat: "mov" })
      expect(mocks.mockUploadToR2).toHaveBeenCalledWith(MOV_RESULT.url, "job-1", "video", "user-1", { ext: "mov" })
      expect(mocks.mockUploadVideoMaybeWatermark).not.toHaveBeenCalled()
      expect(mocks.mockGenerateAndUploadThumbnail).toHaveBeenCalledWith("https://r2.example.com/videos/job-1.mov", "job-1", "user-1")
      expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ video: { videoUrl: "https://r2.example.com/videos/job-1.mov" } }))
    })

    it("watermarked: the watermark step writes the stored file (an mp4), never a mov", async () => {
      mocks.mockTextToVideo.mockResolvedValue(MOV_RESULT)
      await handler(makeJob("text-to-video", { prompt: "edit", provider: "seedance-2-5", outputFormat: "mov" }) as never, makeCtx({ shouldWatermark: true }))

      expect(mocks.mockTextToVideo.mock.calls[0][4]).toMatchObject({ outputFormat: "mov" })
      expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalledWith(MOV_RESULT.url, "job-1", "user-1", true)
      expect(mocks.mockUploadToR2).not.toHaveBeenCalled()
    })

    it("an mp4 answer to a mov request is stored as the mp4 it is", async () => {
      mocks.mockTextToVideo.mockResolvedValue({ ...VIDEO_RESULT, providerUsed: "seedance-2-5" })
      await handler(makeJob("text-to-video", { prompt: "edit", provider: "seedance-2-5", outputFormat: "mov" }) as never, makeCtx())

      expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalledWith(VIDEO_RESULT.url, "job-1", "user-1", false)
      expect(mocks.mockUploadToR2).not.toHaveBeenCalled()
    })

    it("absent: the provider options carry no outputFormat key and the upload is today's", async () => {
      await handler(makeJob("text-to-video", { prompt: "edit", provider: "seedance-2-5" }) as never, makeCtx())

      expect(mocks.mockTextToVideo.mock.calls[0][4]).not.toHaveProperty("outputFormat")
      expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalledWith(VIDEO_RESULT.url, "job-1", "user-1", false)
    })

    it("another provider never asks for mov, whatever the payload says", async () => {
      await handler(makeJob("text-to-video", { prompt: "edit", provider: "kling", outputFormat: "mov" }) as never, makeCtx())

      expect(mocks.mockTextToVideo.mock.calls[0][4]).not.toHaveProperty("outputFormat")
      expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalled()
    })
  })

  it("happy path: generates, uploads, saves, commits credits", async () => {
    const job = makeJob("text-to-video", { prompt: "a sunset" })
    await handler(job as never, makeCtx())

    expect(mocks.mockTextToVideo).toHaveBeenCalledWith(
      "a sunset", "minimax", undefined, undefined,
      expect.any(Object),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("uses default provider 'minimax' when none specified", async () => {
    const job = makeJob("text-to-video", { prompt: "test" })
    await handler(job as never, makeCtx())

    expect(mocks.mockTextToVideo).toHaveBeenCalledWith(
      "test", "minimax", undefined, undefined,
      expect.any(Object),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("maps shots to multiPrompt format", async () => {
    const shots = [{ prompt: "s1", duration: 3 }]
    const job = makeJob("text-to-video", { prompt: "multi", shots })
    await handler(job as never, makeCtx())

    const opts = mocks.mockTextToVideo.mock.calls[0][4]
    expect(opts.multiPrompt).toEqual([{ prompt: "s1", duration: 3 }])
  })

  it("maps elements to klingElements format", async () => {
    const elements = [
      { name: "obj", description: "thing", type: "image" as const, urls: ["https://x.png"] },
    ]
    const job = makeJob("text-to-video", { prompt: "with elements", elements })
    await handler(job as never, makeCtx())

    const opts = mocks.mockTextToVideo.mock.calls[0][4]
    expect(opts.klingElements).toEqual([
      { name: "obj", description: "thing", element_input_urls: ["https://x.png"] },
    ])
  })
})

// ---------------------------------------------------------------------------
// lip-sync
// ---------------------------------------------------------------------------

describe("lip-sync handler", () => {
  const handler = videoAIHandlers["lip-sync"]

  it("happy path: syncs, uploads, saves, commits credits", async () => {
    const job = makeJob("lip-sync", {
      imageUrl: "https://face.png",
      audioUrl: "https://speech.mp3",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockLipSync).toHaveBeenCalledWith(
      "https://face.png", "https://speech.mp3", "kling-avatar", undefined, undefined, undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      { fastMode: undefined, seed: undefined },
    )
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalled()
    expect(mocks.mockGenerateAndUploadThumbnail).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("uses default provider 'kling-avatar' when none specified", async () => {
    const job = makeJob("lip-sync", {
      imageUrl: "https://face.png",
      audioUrl: "https://speech.mp3",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockLipSync).toHaveBeenCalledWith(
      "https://face.png", "https://speech.mp3", "kling-avatar", undefined, undefined, undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      { fastMode: undefined, seed: undefined },
    )
  })

  it("passes custom provider and resolution", async () => {
    const job = makeJob("lip-sync", {
      imageUrl: "https://face.png",
      audioUrl: "https://speech.mp3",
      provider: "hailuo-avatar",
      resolution: "1080p",
      prompt: "talking",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockLipSync).toHaveBeenCalledWith(
      "https://face.png", "https://speech.mp3", "hailuo-avatar", "talking", "1080p", undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      { fastMode: undefined, seed: undefined },
    )
  })

  it("LongCat preserves the fractional audio hold, resolution and seed through the image lane", async () => {
    mocks.mockLipSync.mockResolvedValueOnce(VIDEO_RESULT)
    const job = makeJob("lip-sync", {
      imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider: "longcat-avatar-1-6",
      resolution: "480p", seed: 0, audioDurationSec: 10.031, lipSyncBilledSeconds: 10.04,
    })
    await handler(job as never, makeCtx())
    expect(mocks.mockLipSync).toHaveBeenCalledWith(
      "https://face.png", "https://speech.mp3", "longcat-avatar-1-6", undefined, "480p", 10.031,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      { fastMode: undefined, seed: 0, billedSeconds: 10.04 },
    )
    expect(mocks.mockFinalizeJobWithMedia.mock.calls[0][0].result).not.toHaveProperty("meteredCost")
  })

  it("OmniHuman 2.0 runs through the KIE image lipSync with the measured length, and commits its reservation (never metered)", async () => {
    mocks.mockLipSync.mockResolvedValueOnce({ ...VIDEO_RESULT, cost: 0.77 })
    const job = makeJob("lip-sync", {
      imageUrl: "https://face.png",
      audioUrl: "https://speech.mp3",
      provider: "omnihuman-2-0",
      audioDurationSec: 10.04,
      lipSyncBilledSeconds: 11,
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockLipSync).toHaveBeenCalledWith(
      "https://face.png", "https://speech.mp3", "omnihuman-2-0", undefined, undefined, 10.04,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      // The seconds the run was held for: the provider refuses audio that bills more.
      { fastMode: undefined, seed: undefined, billedSeconds: 11 },
    )
    const { result } = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
    // The provider's cost is recorded; the charge is the reservation (no metered true-up).
    expect(result.cost).toBe(0.77)
    expect(result).not.toHaveProperty("meteredCost")
  })

  it("LatentSync is charged what its run cost, marked up once and never above the bucket it held", async () => {
    replicateLane.lipSync.mockResolvedValueOnce({ videoUrl: "https://replicate.test/out.mp4", cost: 0.0975 })
    const job = makeJob("lip-sync", {
      videoUrl: "https://clip.mp4",
      audioUrl: "https://speech.mp3",
      provider: "latentsync",
      audioDurationSec: 12,
      lipSyncBilledSeconds: 15,
    })
    await handler(job as never, makeCtx())

    const input = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
    // The count-based settle (`meteredBaseCredits`): what the run cost, in base
    // credits, clamped at the reservation — never collected above it.
    expect(input.meteredBaseCredits).toBe(49)
    expect(input.result.cost).toBe(0.0975)
    expect(input.result).not.toHaveProperty("meteredCost")
    expect(input.result).not.toHaveProperty("collectOverHold")
  })

  it("a LatentSync run that reports no cost settles at its hold", async () => {
    replicateLane.lipSync.mockResolvedValueOnce({ videoUrl: "https://replicate.test/out.mp4", cost: null as unknown as number })
    await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "latentsync", lipSyncBilledSeconds: 15 }) as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia.mock.calls[0][0]).not.toHaveProperty("meteredBaseCredits")
  })

  // --- fal branch (sync-lipsync-v3) -------------------------------------------
  it("routes sync-lipsync-v3 to the fal branch (falLipSync), NOT the KIE lipSync", async () => {
    const job = makeJob("lip-sync", {
      provider: "sync-lipsync-v3",
      videoUrl: "https://clip.mp4",
      audioUrl: "https://speech.mp3",
      syncMode: "loop",
      audioDurationSec: 30,
    })
    await handler(job as never, makeCtx())

    // faceUrl = videoUrl || imageUrl → the video clip here.
    expect(mocks.mockFalLipSync).toHaveBeenCalledWith(
      "sync-lipsync-v3",
      "https://clip.mp4",
      "https://speech.mp3",
      { syncMode: "loop", audioDurationSec: 30 },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    // The KIE path must NOT run for a fal provider.
    expect(mocks.mockLipSync).not.toHaveBeenCalled()
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("fal branch forwards activeSpeaker from job.data (the route accepts it; the v3 path must not drop it)", async () => {
    const job = makeJob("lip-sync", {
      provider: "sync-lipsync-v3",
      videoUrl: "https://clip.mp4",
      audioUrl: "https://speech.mp3",
      syncMode: "cut_off",
      audioDurationSec: 14,
      activeSpeaker: true,
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockFalLipSync).toHaveBeenCalledWith(
      "sync-lipsync-v3",
      "https://clip.mp4",
      "https://speech.mp3",
      { syncMode: "cut_off", audioDurationSec: 14, activeSpeaker: true },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("fal branch falls back to imageUrl when no videoUrl is provided, and tells the content check the face is a picture", async () => {
    const job = makeJob("lip-sync", {
      provider: "sync-lipsync-v3",
      imageUrl: "https://portrait.png",
      audioUrl: "https://speech.mp3",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockFalLipSync).toHaveBeenCalledWith(
      "sync-lipsync-v3",
      "https://portrait.png",
      "https://speech.mp3",
      { syncMode: undefined, audioDurationSec: undefined, faceIsImage: true },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockLipSync).not.toHaveBeenCalled()
  })

  it("fal branch throws when neither video nor image input is provided", async () => {
    const job = makeJob("lip-sync", {
      provider: "sync-lipsync-v3",
      audioUrl: "https://speech.mp3",
    })
    await expect(handler(job as never, makeCtx())).rejects.toThrow(
      "Lip-sync requires a video or image input",
    )
    expect(mocks.mockFalLipSync).not.toHaveBeenCalled()
  })

  // --- KIE video-input branch (volcengine) ----------------------------------
  it("routes volcengine-lipsync to the KIE lipSyncVideo branch (NOT lipSync) with video_url + mode + toggles", async () => {
    const job = makeJob("lip-sync", {
      provider: "volcengine-lipsync",
      videoUrl: "https://clip.mp4",
      audioUrl: "https://speech.mp3",
      mode: "basic",
      openScenedet: true,
      separateVocal: true,
      audioDurationSec: 30,
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockLipSyncVideo).toHaveBeenCalledWith(
      "https://clip.mp4",
      "https://speech.mp3",
      "volcengine-lipsync",
      expect.objectContaining({ mode: "basic", openScenedet: true, separateVocal: true }),
      30,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    // The image+prompt KIE path must NOT run for a video-input dubbing provider.
    expect(mocks.mockLipSync).not.toHaveBeenCalled()
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  // --- a model priced by a length bucket, held on its measured audio (decided 2026-11-13) ---
  const PREPARED = "https://cdn.test/scratch/lip-sync-prepared.mp3"

  it("a bucketed job carrying its held seconds sends every lane OUR prepared copy — never the caller's URL — and commits its reservation (never metered)", async () => {
    await handler(makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider: "kling-avatar", audioDurationSec: 42, lipSyncBilledSeconds: 60 }) as never, makeCtx())
    expect(lipSyncPrep.prepare).toHaveBeenCalledWith("https://speech.mp3", expect.objectContaining({ kind: "bucket", provider: "kling-avatar", maxSeconds: 300 }), "Kling Avatar Standard", 60, undefined)
    expect(mocks.mockLipSync).toHaveBeenCalledWith(
      "https://face.png", PREPARED, "kling-avatar", undefined, undefined, 42,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      { fastMode: undefined, seed: undefined, billedSeconds: 60, audioPrepared: true },
    )
    const { result, meteredBaseCredits } = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
    expect(meteredBaseCredits).toBeUndefined()
    expect(result).not.toHaveProperty("meteredCost")

    await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "volcengine-lipsync", audioDurationSec: 41.2, lipSyncBilledSeconds: 42 }) as never, makeCtx())
    expect(lipSyncPrep.prepare).toHaveBeenLastCalledWith("https://speech.mp3", expect.objectContaining({ kind: "bucket", provider: "volcengine-lipsync", maxSeconds: 300 }), expect.any(String), 42, undefined)
    expect(mocks.mockLipSyncVideo).toHaveBeenCalledWith(
      "https://clip.mp4", PREPARED, "volcengine-lipsync", expect.objectContaining({ audioPrepared: true, billedSeconds: 42 }), 41.2,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )

    await handler(makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider: "infinitalk", resolution: "480p", audioDurationSec: 9.2, lipSyncBilledSeconds: 10 }) as never, makeCtx())
    expect(lipSyncPrep.prepare).toHaveBeenLastCalledWith("https://speech.mp3", expect.objectContaining({ kind: "bucket", provider: "infinitalk", resolution: "480p", maxSeconds: 15 }), expect.any(String), 10, undefined)
    expect(mocks.mockLipSync).toHaveBeenLastCalledWith(
      "https://face.png", PREPARED, "infinitalk", undefined, "480p", 9.2,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      { fastMode: undefined, seed: undefined, billedSeconds: 10, audioPrepared: true },
    )

    await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "sync-lipsync-v3", audioDurationSec: 42, lipSyncBilledSeconds: 60 }) as never, makeCtx())
    expect(mocks.mockFalLipSync).toHaveBeenCalledWith(
      "sync-lipsync-v3", "https://clip.mp4", PREPARED, { syncMode: undefined, audioDurationSec: 42 },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it.each(["heygen-lipsync-precision", "lipsync-2-pro"])("%s on the Replicate lane is sent OUR prepared copy, never the caller's URL", async (provider) => {
    await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider, audioDurationSec: 42, lipSyncBilledSeconds: 60 }) as never, makeCtx())
    expect(lipSyncPrep.prepare).toHaveBeenCalledWith("https://speech.mp3", expect.objectContaining({ kind: "bucket", provider, maxSeconds: 300 }), expect.any(String), 60, undefined)
    expect(replicateLane.lipSync).toHaveBeenCalledWith(provider, "https://clip.mp4", PREPARED, expect.any(Object), expect.objectContaining({ onTaskCreated: expect.any(Function) }))
    const { meteredBaseCredits } = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
    expect(meteredBaseCredits).toBeUndefined()
  })

  it("a film shot's line is prepared to last as long as the clip it is laid on", async () => {
    await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "volcengine-lipsync", audioDurationSec: 5.04, lipSyncBilledSeconds: 15, padAudioToSec: 5.04 }) as never, makeCtx())
    expect(lipSyncPrep.prepare).toHaveBeenCalledWith("https://speech.mp3", expect.objectContaining({ kind: "bucket", provider: "volcengine-lipsync" }), expect.any(String), 15, 5.04)
    expect(mocks.mockLipSyncVideo.mock.calls.at(-1)![1]).toBe(PREPARED)
    // Nothing of it is asked of the model.
    expect(mocks.mockLipSyncVideo.mock.calls.at(-1)![3]).not.toHaveProperty("padAudioToSec")
  })

  it("LatentSync, which films use, is sent the shot's clip and the copy of the line prepared to last as long as it", async () => {
    await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "latentsync", audioDurationSec: 5.04, lipSyncBilledSeconds: 15, padAudioToSec: 5.04 }) as never, makeCtx())
    expect(lipSyncPrep.prepare).toHaveBeenCalledWith("https://speech.mp3", expect.objectContaining({ kind: "bucket", provider: "latentsync", maxSeconds: 300 }), expect.any(String), 15, 5.04)
    expect(replicateLane.lipSync).toHaveBeenCalledWith("latentsync", "https://clip.mp4", PREPARED, expect.not.objectContaining({ padAudioToSec: expect.anything() }), expect.objectContaining({ onTaskCreated: expect.any(Function) }))
  })

  describe("a film shot's line against the length of its clip", () => {
    /** The line as it is sent plays `sentSec`; the shot's clip plays 5.04 s. */
    const run = (sentSec: number, data: Record<string, unknown> = {}) => {
      lipSyncPrep.prepare.mockResolvedValueOnce({ url: PREPARED, measuredSec: sentSec, billedSeconds: 15, padded: false, trimmed: false, sentSec } as never)
      return handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "latentsync", audioDurationSec: sentSec, lipSyncBilledSeconds: 15, padAudioToSec: 5.04, repeatClipToLine: true, ...data }) as never, makeCtx())
    }
    const sentClip = () => (replicateLane.lipSync.mock.calls as unknown as unknown[][]).at(-1)![1]

    it("a longer line is sent with the clip repeated to its end, so no word is lost", async () => {
      await run(7.2)
      expect(clipRepeat.repeat).toHaveBeenCalledExactlyOnceWith("https://clip.mp4", 7.2, expect.any(String))
      expect(replicateLane.lipSync).toHaveBeenCalledExactlyOnceWith(
        "latentsync", "https://cdn.test/scratch/lip-sync-clip-repeated.mp4", PREPARED,
        expect.not.objectContaining({ faceIsImage: true }), expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      )
    })

    it.each([5.04, 5.03])("a line sent at %s s, no longer than its clip, is sent with the clip itself: no copy is made", async (sentSec) => {
      await run(sentSec)
      expect(clipRepeat.repeat).not.toHaveBeenCalled()
      expect(sentClip()).toBe("https://clip.mp4")
    })

    it("a clip that cannot be repeated fails the run before the model is asked: words are never dropped in silence", async () => {
      const failed = new Error("the clip could not be repeated to the end of its line")
      clipRepeat.repeat.mockRejectedValueOnce(failed)
      await expect(run(7.2)).rejects.toBe(failed)
      expect(replicateLane.lipSync).not.toHaveBeenCalled()
      expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
    })

    it("the Lip Sync node's own run is sent the video as it is, however long its audio", async () => {
      await run(12, { padAudioToSec: undefined, repeatClipToLine: undefined })
      expect(clipRepeat.repeat).not.toHaveBeenCalled()
      expect(sentClip()).toBe("https://clip.mp4")
    })

    it("an install whose storage no outside provider can fetch makes no copy: the shot's own clip and line are sent, as before", async () => {
      mediaReach.public = false
      try {
        await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "latentsync", audioDurationSec: 7.2, lipSyncBilledSeconds: 15, padAudioToSec: 5.04, repeatClipToLine: true }) as never, makeCtx())
        expect(clipRepeat.repeat).not.toHaveBeenCalled()
        expect(replicateLane.lipSync).toHaveBeenCalledWith("latentsync", "https://clip.mp4", "https://speech.mp3", expect.any(Object), expect.any(Object))
      } finally {
        mediaReach.public = true
      }
    })
  })

  it("a bucketed job whose audio changed since its price check fails before any provider is called (the preparation's refusal)", async () => {
    const changed = Object.assign(new Error("the audio changed between the price check and the run"), { deterministic: true })
    lipSyncPrep.prepare.mockRejectedValueOnce(changed)
    await expect(handler(makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider: "kling-avatar", lipSyncBilledSeconds: 15 }) as never, makeCtx())).rejects.toBe(changed)
    expect(mocks.mockLipSync).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })

  it("an install whose storage no outside provider can fetch (no public media host) sends every lane the caller's own link, as before — our copy would be unreachable", async () => {
    mediaReach.public = false
    try {
      await handler(makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider: "kling-avatar", audioDurationSec: 42, lipSyncBilledSeconds: 60 }) as never, makeCtx())
      // KIE: the caller's link, and its own trim past the cap as before (no `audioPrepared`).
      expect(mocks.mockLipSync).toHaveBeenCalledWith(
        "https://face.png", "https://speech.mp3", "kling-avatar", undefined, undefined, 42,
        expect.objectContaining({ onTaskCreated: expect.any(Function) }),
        { fastMode: undefined, seed: undefined, billedSeconds: 60 },
      )
      await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "sync-lipsync-v3", audioDurationSec: 42, lipSyncBilledSeconds: 60 }) as never, makeCtx())
      expect(mocks.mockFalLipSync).toHaveBeenCalledWith(
        "sync-lipsync-v3", "https://clip.mp4", "https://speech.mp3", { syncMode: undefined, audioDurationSec: 42 },
        expect.objectContaining({ onTaskCreated: expect.any(Function) }),
      )
      await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider: "volcengine-lipsync", audioDurationSec: 42, lipSyncBilledSeconds: 60 }) as never, makeCtx())
      expect(mocks.mockLipSyncVideo.mock.calls.at(-1)![1]).toBe("https://speech.mp3")
      expect(mocks.mockLipSyncVideo.mock.calls.at(-1)![3]).not.toHaveProperty("audioPrepared")
      expect(lipSyncPrep.prepare).not.toHaveBeenCalled()
    } finally {
      mediaReach.public = true
    }
  })

  it("a job carrying no held seconds (queued before the measured price) runs as it was priced; a model priced by no length is never prepared", async () => {
    await handler(makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider: "kling-avatar" }) as never, makeCtx())
    await handler(makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider: "infinitalk" }) as never, makeCtx())
    await handler(makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider: "hailuo-avatar", lipSyncBilledSeconds: 15 }) as never, makeCtx())
    expect(lipSyncPrep.prepare).not.toHaveBeenCalled()
    expect(mocks.mockLipSync).toHaveBeenCalledTimes(3)
    for (const call of mocks.mockLipSync.mock.calls) expect(call[1]).toBe("https://speech.mp3")
  })

  // --- the voice line on a clip that came back silent (decided 2026-11-17) ---
  describe("a model sent the voice as reference audio always delivers the voice", () => {
    const VOICED = "https://r2.example.com/videos/job-1-merged.mp4"
    const run = (provider: string, ctx: Record<string, unknown> = {}) =>
      handler(makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3", provider, resolution: "480p" }) as never, makeCtx(ctx))

    it.each([...SEEDANCE_LIP_SYNC_PROVIDERS])("%s: a clip with no audio stream gets the caller's voice line, and the voiced file is what is stored", async (provider) => {
      mocks.mockProbeMediaStreams.mockResolvedValue({ hasVideo: true, hasAudio: false })
      await run(provider, { shouldWatermark: true })

      // The delivered clip is what is probed; the model is never asked for audio.
      expect(mocks.mockProbeMediaStreams).toHaveBeenCalledWith(VIDEO_RESULT.url)
      expect(mocks.mockImageToVideo.mock.calls[0][5]).toMatchObject({ referenceAudioUrls: ["https://speech.mp3"], generateAudio: false })
      // The voiced lane's own recipe, the voice from 0, fitted to the picture (cut when longer, never stretched).
      expect(mocks.mockMergeVideoAudio).toHaveBeenCalledWith({
        videoUrl: VIDEO_RESULT.url,
        audioTracks: [{ url: "https://speech.mp3", startTime: 0, volume: 100, sourceType: "audio" }],
        keepOriginalAudio: false,
        fitAudioToVideo: true,
        // The provider's picture as it is (decided 2026-11-22: the steps that finish a generation keep 10-bit).
        keepPicture: true,
      })
      expect(mocks.mockWatermarkLocalVideoAndUpload).toHaveBeenCalledWith("/tmp/workdir/merged.mp4", "job-1", "user-1", true)
      expect(mocks.mockCleanupWorkDir).toHaveBeenCalledWith("/tmp/workdir")
      // The raw (silent) clip is never stored; thumbnail and finalize read the voiced file.
      expect(mocks.mockUploadVideoMaybeWatermark).not.toHaveBeenCalled()
      expect(mocks.mockGenerateAndUploadThumbnail).toHaveBeenCalledWith(VOICED, "job-1", "user-1")
      const finalized = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
      expect(finalized.video?.videoUrl).toBe(VOICED)
      expect(finalized.extraOutputData.voiceLineMuxed).toBe(true)
      // One provider call, ever.
      expect(mocks.mockImageToVideo).toHaveBeenCalledTimes(1)
    })

    it.each([...SEEDANCE_LIP_SYNC_PROVIDERS])("%s: a clip that already has audio is stored as it came (no mux)", async (provider) => {
      await run(provider)
      expect(mocks.mockProbeMediaStreams).toHaveBeenCalledWith(VIDEO_RESULT.url)
      expect(mocks.mockMergeVideoAudio).not.toHaveBeenCalled()
      expect(mocks.mockWatermarkLocalVideoAndUpload).not.toHaveBeenCalled()
      expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalledWith(VIDEO_RESULT.url, "job-1", "user-1", false)
      const finalized = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
      expect(finalized.video?.videoUrl).toBe("https://r2.example.com/videos/job-1.mp4")
      expect(finalized.extraOutputData).not.toHaveProperty("voiceLineMuxed")
      expect(finalized.extraOutputData).not.toHaveProperty("voiceLineProbeFailed")
    })

    it.each([
      ["the mux", () => mocks.mockMergeVideoAudio.mockRejectedValueOnce(new PostProcessingError("FFmpeg merge failed"))],
      ["the upload of the voiced file", () => mocks.mockWatermarkLocalVideoAndUpload.mockRejectedValueOnce(new PostProcessingError("R2 upload failed"))],
    ])("when %s fails the job fails for a refund: nothing is stored or finalized, and the provider is not called again", async (_step, fail) => {
      mocks.mockProbeMediaStreams.mockResolvedValue({ hasVideo: true, hasAudio: false })
      fail()
      const err = await run("seedance-2-5-flash").then(() => undefined, (e: unknown) => e)
      expect(err).toBeInstanceOf(Error)
      expect((err as Error).message).toBe("The voice could not be added to the lip-sync video.")
      // The refund guard skips only a PostProcessingError: this is not one, whatever the step threw.
      expect(isPostProcessingError(err)).toBe(false)
      expect(mocks.mockUploadVideoMaybeWatermark).not.toHaveBeenCalled()
      expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
      expect(mocks.mockImageToVideo).toHaveBeenCalledTimes(1)
    })

    it.each([...SEEDANCE_LIP_SYNC_PROVIDERS])("%s: a clip that cannot be probed is stored as it came (fail-open), flagged, with no mux", async (provider) => {
      mocks.mockProbeMediaStreams.mockRejectedValue(new Error("probeVideoSource: blocked"))
      await run(provider)
      expect(mocks.mockMergeVideoAudio).not.toHaveBeenCalled()
      expect(mocks.mockWatermarkLocalVideoAndUpload).not.toHaveBeenCalled()
      expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalledWith(VIDEO_RESULT.url, "job-1", "user-1", false)
      const finalized = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
      expect(finalized.video?.videoUrl).toBe("https://r2.example.com/videos/job-1.mp4")
      expect(finalized.extraOutputData.voiceLineProbeFailed).toBe(true)
      expect(finalized.extraOutputData).not.toHaveProperty("voiceLineMuxed")
    })

    // What the merge helper throws: its ffmpeg / download error, wrapped twice.
    const mergeFailure = (inner: Error) => new PostProcessingError("FFmpeg merge failed", { cause: new Error("FFmpeg merge failed", { cause: inner }) })
    const NO_AUDIO_STREAM = "ffmpeg failed: [fc#0 @ 0x78ee804000] Stream specifier ':a' in filtergraph description [1:a]volume=1[aout];[aout]apad[afit] matches no streams.\nError binding filtergraph inputs/outputs: Invalid argument"
    const INVALID_VOICE = "ffmpeg failed: [in#1 @ 0x7bdc404280] Error opening input: Invalid data found when processing input\nError opening input file /tmp/work/audio_0.mp3.\nError opening input files: Invalid data found when processing input"
    const INVALID_CLIP = "ffmpeg failed: [in#0 @ 0x79c1418000] Error opening input: Invalid data found when processing input\nError opening input file /tmp/work/input.mp4.\nError opening input files: Invalid data found when processing input"

    it.each([
      ["its link answers 404", new Error("Failed to download: https://speech.mp3 (404)")],
      ["its link answers 403", new Error("Failed to download: https://speech.mp3 (403)")],
      ["it holds no audio stream", new Error(NO_AUDIO_STREAM)],
      ["it is not a media file", new Error(INVALID_VOICE)],
    ])("a silent clip whose voice line cannot be read (%s) is stored as it came, flagged, and the job is not left to retry", async (_why, inner) => {
      mocks.mockProbeMediaStreams.mockResolvedValue({ hasVideo: true, hasAudio: false })
      mocks.mockMergeVideoAudio.mockRejectedValueOnce(mergeFailure(inner))
      await run("seedance-2-5-flash")
      expect(mocks.mockWatermarkLocalVideoAndUpload).not.toHaveBeenCalled()
      expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalledWith(VIDEO_RESULT.url, "job-1", "user-1", false)
      const finalized = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
      expect(finalized.video?.videoUrl).toBe("https://r2.example.com/videos/job-1.mp4")
      expect(finalized.extraOutputData.voiceLineUnreadable).toBe(true)
      expect(finalized.extraOutputData).not.toHaveProperty("voiceLineMuxed")
      expect(mocks.mockImageToVideo).toHaveBeenCalledTimes(1)
    })

    it.each([
      ["the voice's link answers 503", new Error("Failed to download: https://speech.mp3 (503)")],
      ["the voice's link answers 429", new Error("Failed to download: https://speech.mp3 (429)")],
      ["the CLIP's link answers 404", new Error(`Failed to download: ${VIDEO_RESULT.url} (404)`)],
      ["the CLIP is what ffmpeg cannot open", new Error(INVALID_CLIP)],
      ["ffmpeg was killed (a timeout), whatever it printed", Object.assign(new Error(INVALID_VOICE), { killed: true, timedOut: true })],
      ["ffmpeg failed some other way", new Error("ffmpeg failed: Conversion failed!")],
    ])("anything else stays a retryable failure (%s): nothing stored or finalized", async (_why, inner) => {
      mocks.mockProbeMediaStreams.mockResolvedValue({ hasVideo: true, hasAudio: false })
      mocks.mockMergeVideoAudio.mockRejectedValueOnce(mergeFailure(inner))
      const err = await run("seedance-2-5-flash").then(() => undefined, (e: unknown) => e)
      expect((err as Error).message).toBe("The voice could not be added to the lip-sync video.")
      expect(isPostProcessingError(err)).toBe(false)
      expect(mocks.mockUploadVideoMaybeWatermark).not.toHaveBeenCalled()
      expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
    })

    it("every other lip-sync lane (KIE avatar models, KIE dubbing, fal, Replicate) never reaches the step", async () => {
      mocks.mockProbeMediaStreams.mockResolvedValue({ hasVideo: true, hasAudio: false })
      for (const provider of ["kling-avatar", "infinitalk", "omnihuman-2-0", "hailuo-avatar"]) await run(provider)
      for (const provider of ["volcengine-lipsync", "sync-lipsync-v3", "heygen-lipsync-precision", "lipsync-2-pro"]) {
        await handler(makeJob("lip-sync", { videoUrl: "https://clip.mp4", audioUrl: "https://speech.mp3", provider }) as never, makeCtx())
      }
      expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledTimes(8)
      expect(mocks.mockProbeMediaStreams).not.toHaveBeenCalled()
      expect(mocks.mockMergeVideoAudio).not.toHaveBeenCalled()
      for (const call of mocks.mockFinalizeJobWithMedia.mock.calls) {
        expect(call[0].extraOutputData).not.toHaveProperty("voiceLineMuxed")
        expect(call[0].extraOutputData).not.toHaveProperty("voiceLineProbeFailed")
        expect(call[0].extraOutputData).not.toHaveProperty("voiceLineUnreadable")
      }
    })
  })

  it("volcengine-lipsync throws when no videoUrl is provided (no image fallback)", async () => {
    const job = makeJob("lip-sync", {
      provider: "volcengine-lipsync",
      imageUrl: "https://portrait.png",
      audioUrl: "https://speech.mp3",
    })
    await expect(handler(job as never, makeCtx())).rejects.toThrow(
      "Volcengine lip sync requires a video input",
    )
    expect(mocks.mockLipSyncVideo).not.toHaveBeenCalled()
    expect(mocks.mockLipSync).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// motion-transfer
// ---------------------------------------------------------------------------

describe("motion-transfer handler", () => {
  const handler = videoAIHandlers["motion-transfer"]

  it("happy path: transfers motion, uploads, saves, commits credits", async () => {
    const job = makeJob("motion-transfer", {
      imageUrl: "https://img.png",
      videoUrl: "https://motion.mp4",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockMotionTransfer).toHaveBeenCalledWith(
      "https://img.png", "https://motion.mp4", "kling", undefined,
      expect.objectContaining({
        onProgress: expect.any(Function),
        characterOrientation: "image",
        resolution: "720p",
      }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("always uses hardcoded 'kling' provider", async () => {
    const job = makeJob("motion-transfer", {
      imageUrl: "https://img.png",
      videoUrl: "https://motion.mp4",
    })
    await handler(job as never, makeCtx())

    // Verify the third argument is always "kling"
    expect(mocks.mockMotionTransfer.mock.calls[0][2]).toBe("kling")
  })

  it("passes progress callback that updates DB", async () => {
    const job = makeJob("motion-transfer", {
      imageUrl: "https://img.png",
      videoUrl: "https://motion.mp4",
    })
    await handler(job as never, makeCtx())

    const opts = mocks.mockMotionTransfer.mock.calls[0][4]
    await opts.onProgress(55)

    expect(mocks.mockSetJobProgress).toHaveBeenCalledWith(expect.anything(), "job-1", 55)
  })

  it("uses custom orientation and resolution when provided", async () => {
    const job = makeJob("motion-transfer", {
      imageUrl: "https://img.png",
      videoUrl: "https://motion.mp4",
      characterOrientation: "video",
      resolution: "1080p",
    })
    await handler(job as never, makeCtx())

    const opts = mocks.mockMotionTransfer.mock.calls[0][4]
    expect(opts.characterOrientation).toBe("video")
    expect(opts.resolution).toBe("1080p")
  })

  it("defaults to orientation='image' and resolution='720p'", async () => {
    const job = makeJob("motion-transfer", {
      imageUrl: "https://img.png",
      videoUrl: "https://motion.mp4",
    })
    await handler(job as never, makeCtx())

    const opts = mocks.mockMotionTransfer.mock.calls[0][4]
    expect(opts.characterOrientation).toBe("image")
    expect(opts.resolution).toBe("720p")
  })
})

// ---------------------------------------------------------------------------
// video-upscale
// ---------------------------------------------------------------------------

describe("video-upscale handler", () => {
  const handler = videoAIHandlers["video-upscale"]

  it("happy path: upscales, uploads, saves, commits credits", async () => {
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4", targetResolution: "4k", targetFps: 60 })
    await handler(job as never, makeCtx())

    expect(mocks.mockVideoUpscale).toHaveBeenCalledWith(
      "https://vid.mp4", "topaz", { targetResolution: "4k", targetFps: 60 },
      expect.objectContaining({ onProgress: expect.any(Function) }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    // Topaz delivers HEVC: the browser-safe transcode runs at the visually lossless CRF.
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), expect.anything(), expect.anything(), { crf: "18" },
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("always uses hardcoded 'topaz' provider", async () => {
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4" })
    await handler(job as never, makeCtx())

    expect(mocks.mockVideoUpscale).toHaveBeenCalledWith(
      expect.anything(), "topaz", expect.anything(), expect.anything(),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("passes progress callback that updates DB", async () => {
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4" })
    await handler(job as never, makeCtx())

    const opts = mocks.mockVideoUpscale.mock.calls[0][3]
    await opts.onProgress(75)

    expect(mocks.mockSetJobProgress).toHaveBeenCalledWith(expect.anything(), "job-1", 75)
  })

  it("sends no target when the job names none (the provider resolves it from the source)", async () => {
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4" })
    await handler(job as never, makeCtx())

    expect(mocks.mockVideoUpscale).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), {}, expect.anything(),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("forwards a legacy upscaleFactor for the provider to map over the source", async () => {
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4", upscaleFactor: "4" })
    await handler(job as never, makeCtx())

    expect(mocks.mockVideoUpscale).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), { upscaleFactor: "4" }, expect.anything(),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("settles a Topaz run at the units Replicate reported (meteredBaseCredits)", async () => {
    mocks.mockVideoUpscale.mockResolvedValueOnce({ ...VIDEO_RESULT, cost: 0.24, billedUnits: 3 })
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4", targetResolution: "1080p", targetFps: 30 })
    await handler(job as never, makeCtx())

    const finalize = mocks.mockFinalizeJobWithMedia.mock.calls[0][0] as { meteredBaseCredits?: number; result: { cost: number | null } }
    expect(finalize.result.cost).toBe(0.24)
    // 3 units × the unit row (40) — never the hold.
    expect(finalize.meteredBaseCredits).toBe(120)
  })

  it("commits the hold when Replicate reports no units", async () => {
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4" })
    await handler(job as never, makeCtx())

    expect(mocks.mockFinalizeJobWithMedia.mock.calls[0][0]).not.toHaveProperty("meteredBaseCredits")
  })
})

// ---------------------------------------------------------------------------
// speech-to-video
// ---------------------------------------------------------------------------

describe("speech-to-video handler", () => {
  const handler = videoAIHandlers["speech-to-video"]

  it("happy path: generates, uploads, saves, commits credits", async () => {
    const job = makeJob("speech-to-video", {
      imageUrl: "https://img.png",
      audioUrl: "https://audio.mp3",
      prompt: "talking head",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockSpeechToVideo).toHaveBeenCalledWith(
      "https://img.png", "https://audio.mp3", "talking head", undefined,
      expect.objectContaining({}),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadVideoMaybeWatermark).toHaveBeenCalled()
    expect(mocks.mockGenerateAndUploadThumbnail).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("passes resolution and optional params", async () => {
    const job = makeJob("speech-to-video", {
      imageUrl: "https://img.png",
      audioUrl: "https://audio.mp3",
      prompt: "talking",
      resolution: "720p",
      seed: 42,
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockSpeechToVideo).toHaveBeenCalledWith(
      "https://img.png", "https://audio.mp3", "talking", "720p",
      expect.objectContaining({ seed: 42 }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("returns early when cancelled", async () => {
    mocks.mockShouldSaveJobResult.mockResolvedValueOnce(false)
    const job = makeJob("speech-to-video", {
      imageUrl: "https://img.png",
      audioUrl: "https://audio.mp3",
      prompt: "cancel",
    })
    await handler(job as never, makeCtx())

    expect(mocks.mockCommitJobCredits).not.toHaveBeenCalled()
  })
})


// ---------------------------------------------------------------------------
// Relay provenance (spec §8.2 lane 1, migration 383)
//
// Both video sites below REBUILD the finalize input as a literal from
// flattened locals, so the two ProviderResult fields the NodaroCloud video
// provider sets are dropped on the floor unless the literal carries them —
// finalize can only stamp `relay_job_id`/`relay_credits` from what it is
// handed. Every other video site passes `result` verbatim and needs nothing.
// ---------------------------------------------------------------------------

describe("relay provenance rides the rebuilt finalize literals", () => {
  it("lip-sync: carries relayJobId/relayCredits from the provider result", async () => {
    mocks.mockLipSync.mockResolvedValueOnce({ ...VIDEO_RESULT, relayJobId: "cloud-9", relayCredits: 24 })
    const job = makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3" })

    await videoAIHandlers["lip-sync"]!(job as never, makeCtx())

    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: "lip-sync",
        result: expect.objectContaining({ relayJobId: "cloud-9", relayCredits: 24 }),
      }),
    )
  })

  it("lip-sync: a vendor-direct (KIE) result carries NO relay key at all", async () => {
    const job = makeJob("lip-sync", { imageUrl: "https://face.png", audioUrl: "https://speech.mp3" })

    await videoAIHandlers["lip-sync"]!(job as never, makeCtx())

    const { result } = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
    expect(result).not.toHaveProperty("relayJobId")
    expect(result).not.toHaveProperty("relayCredits")
  })

  it("video-upscale: carries relayJobId/relayCredits from the provider result", async () => {
    mocks.mockVideoUpscale.mockResolvedValueOnce({ ...VIDEO_RESULT, relayJobId: "cloud-7", relayCredits: null })
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4" })

    await videoAIHandlers["video-upscale"]!(job as never, makeCtx())

    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: "video-upscale",
        // credits withheld by the far end ⇒ NULL, never 0 (a 0 would read as a
        // FREE generation on the self-host's bill).
        result: expect.objectContaining({ relayJobId: "cloud-7", relayCredits: null }),
      }),
    )
  })

  it("video-upscale: a vendor-direct (KIE topaz) result carries NO relay key at all", async () => {
    const job = makeJob("video-upscale", { videoUrl: "https://vid.mp4" })

    await videoAIHandlers["video-upscale"]!(job as never, makeCtx())

    const { result } = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
    expect(result).not.toHaveProperty("relayJobId")
    expect(result).not.toHaveProperty("relayCredits")
  })
})
