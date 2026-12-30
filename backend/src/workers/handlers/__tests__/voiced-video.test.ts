import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Mocks — vi.hoisted() for variables used inside vi.mock()
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  mockImageToVideo: vi.fn(),
  mockDirectDialogue: vi.fn(),
  mockDirectTTS: vi.fn(),
  mockStripAudioTags: vi.fn((t: string) => t),
  mockExtractAudioTrack: vi.fn(),
  mockDirectVoiceChanger: vi.fn(),
  mockMergeVideoAudio: vi.fn(),
  mockCleanupWorkDir: vi.fn().mockResolvedValue(undefined),
  mockUploadToR2: vi.fn(),
  mockUploadBufferToR2: vi.fn(),
  mockUploadVideoMaybeWatermark: vi.fn(),
  mockWatermarkLocalVideoAndUpload: vi.fn(),
  mockGenerateAndUploadThumbnail: vi.fn(),
  mockFinalizeJobWithMedia: vi.fn(),
  mockMeasure: vi.fn(),
  mockSetJobProgress: vi.fn(async () => {}),
  mockReadFile: vi.fn(),
  mockFrom: vi.fn().mockReturnValue({ update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }) }),
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: mocks.mockFrom } }))

// The voice lock's resolver (lib/voice-gender.ts, tested in its own module): the
// worker's backstop asks it only while a lock is set.
const lockResolver = vi.hoisted(() => ({
  judgeVoices: vi.fn(async (_voices: readonly string[], _lookup: { userId?: string | null }) => ({ allowed: true }) as { allowed: boolean; reason?: string }),
}))
vi.mock("@/lib/voice-gender.js", () => ({ judgeVoices: lockResolver.judgeVoices }))

vi.mock("@/lib/storage.js", () => ({
  mediaObjectKey: (id: string, type: string, ext: string) => `${type}s/${id}.${ext}`,
  uploadToR2: mocks.mockUploadToR2,
  uploadBufferToR2: mocks.mockUploadBufferToR2,
}))

vi.mock("@/providers/index.js", () => ({
  imageToVideo: mocks.mockImageToVideo,
  textToVideo: vi.fn(),
  videoToVideo: vi.fn(),
  lipSync: vi.fn(),
  motionTransfer: vi.fn(),
  videoUpscale: vi.fn(),
}))

vi.mock("@/providers/elevenlabs/direct-dialogue.js", () => ({
  directElevenLabsDialogue: mocks.mockDirectDialogue,
}))

vi.mock("@/providers/elevenlabs/direct-tts.js", () => ({
  directElevenLabsTTS: mocks.mockDirectTTS,
  stripAudioTags: mocks.mockStripAudioTags,
}))

vi.mock("@/providers/video/extract-audio-track.js", () => ({
  extractAudioTrack: mocks.mockExtractAudioTrack,
}))

vi.mock("@/providers/elevenlabs/voice-changer.js", () => ({
  directVoiceChanger: mocks.mockDirectVoiceChanger,
  voiceChangerFromUrl: vi.fn(),
}))

vi.mock("@/providers/video/merge-video-audio.js", () => ({
  mergeVideoAudio: mocks.mockMergeVideoAudio,
}))

vi.mock("@/providers/video/ffmpeg-utils.js", () => ({
  cleanupWorkDir: mocks.mockCleanupWorkDir,
  createWorkDir: vi.fn().mockResolvedValue("/tmp/workdir"),
  downloadFile: vi.fn().mockResolvedValue(undefined),
  stripAudio: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, readFile: mocks.mockReadFile }
})

vi.mock("../../../lib/job-finalize.js", () => ({
  finalizeJobWithMedia: mocks.mockFinalizeJobWithMedia,
}))

// The lane takes one measurement (`measureSeedance2Settle`); `mockMeasure`
// answers its credits, as the credits-only shim did.
vi.mock("../../../lib/seedance2-ref-video-settle.js", () => ({
  measureSeedance2Settle: async (args: unknown) => ({ baseCredits: await mocks.mockMeasure(args), seconds: undefined }),
}))

vi.mock("../../shared.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared.js")>()
  return {
    ...actual,
    uploadVideoMaybeWatermark: mocks.mockUploadVideoMaybeWatermark,
    watermarkLocalVideoAndUpload: mocks.mockWatermarkLocalVideoAndUpload,
    generateAndUploadThumbnail: mocks.mockGenerateAndUploadThumbnail,
    setJobProgress: mocks.mockSetJobProgress,
    startProgressRamp: vi.fn(() => ({ stop: vi.fn() })),
    withProgressRamp: vi.fn(async (_job: unknown, _id: unknown, _opts: unknown, fn: () => Promise<unknown>) => fn()),
  }
})

// ---------------------------------------------------------------------------
// Module under test (after mocks)
// ---------------------------------------------------------------------------

import { applyVideoNegativePrompt, getMaxTtsChars, videoAudioPricedOn } from "@nodaro/shared/models"
import { videoAIHandlers } from "../video-ai.js"
import { planVoicedDialogue, voicesTheVoicedVideoSends } from "../../../lib/voiced-dialogue-lines.js"
import { config } from "../../../lib/config.js"
import { __resetSurfaceProfileCacheForTests } from "../../../lib/surface-profile.js"
import { isDeterministicJobError } from "../../../lib/deterministic-job-error.js"
import { VoiceNotAvailableError } from "../../../lib/voice-policy.js"

const handler = videoAIHandlers["voiced-video"]

function makeJob(data: Record<string, unknown>) {
  return { name: "voiced-video", data: { jobId: "job-1", ...data }, id: "bull-1", updateProgress: vi.fn() }
}
const ctx = { jobId: "job-1", jobUserId: "user-1", usageLogId: "log-1", shouldWatermark: false }

const VIDEO_RESULT = { url: "https://r2.example.com/raw.mp4", providerUsed: "kie", cost: 0.3, displayCost: 0.375 }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockImageToVideo.mockResolvedValue(VIDEO_RESULT)
  mocks.mockDirectDialogue.mockResolvedValue({ audio: Buffer.from("dialogue-audio") })
  mocks.mockDirectTTS.mockResolvedValue(Buffer.from("tts-audio"))
  mocks.mockUploadToR2.mockResolvedValue("https://r2.example.com/dialogue.mp3")
  mocks.mockUploadBufferToR2.mockResolvedValue("https://r2.example.com/tts.mp3")
  mocks.mockExtractAudioTrack.mockResolvedValue({ audioPath: "/tmp/a.mp3", workDir: "/tmp/wd" })
  mocks.mockDirectVoiceChanger.mockResolvedValue(Buffer.from("revoiced"))
  mocks.mockMergeVideoAudio.mockResolvedValue("/tmp/merged.mp4")
  mocks.mockWatermarkLocalVideoAndUpload.mockResolvedValue({ videoUrl: "https://r2.example.com/job-1-revoiced.mp4" })
  mocks.mockUploadVideoMaybeWatermark.mockResolvedValue({ videoUrl: "https://r2.example.com/job-1.mp4" })
  mocks.mockGenerateAndUploadThumbnail.mockResolvedValue("https://r2.example.com/thumb.png")
  mocks.mockFinalizeJobWithMedia.mockResolvedValue({ ok: true })
  mocks.mockMeasure.mockResolvedValue(undefined)
  mocks.mockReadFile.mockResolvedValue(Buffer.from("audio"))
})

/**
 * #1396 — the voiced lane used to run the video with audio references only,
 * silently dropping every reference video (and, on VEO, the reference images)
 * the node had wired. The references now ride along exactly as on an unvoiced
 * run, and a Seedance reference-video run settles to the clip the provider
 * delivered like the unvoiced handlers do.
 */
describe("voiced-video handler — wired references ride along (#1396)", () => {
  const REFS = ["https://r2.example.com/videos/ref.mp4"]

  it("audio_driven: the reference video reaches the model next to the synthesised track, and the run settles to the RAW delivered clip", async () => {
    mocks.mockMeasure.mockResolvedValueOnce(7193)
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "she greets",
        provider: "seedance-2-5",
        resolution: "1080p",
        duration: 12,
        referenceVideoUrls: REFS,
        refVideoDurationsSec: [30],
        characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Natalie" }],
        dialogue: [{ speaker: "Natalie", line: "good morning" }],
        voicedAudioAddon: 25,
      }) as never,
      ctx,
    )
    expect(mocks.mockImageToVideo).toHaveBeenCalledWith(
      "https://x.png", "seedance-2-5", "she greets", 12, undefined,
      expect.objectContaining({ referenceVideoUrls: REFS, referenceAudioUrls: ["https://r2.example.com/tts.mp3"] }),
      { routeJob: { jobId: "job-1", jobType: "voiced-video" } },
    )
    // Measured from the raw provider output, before the voice mux.
    expect(mocks.mockMeasure).toHaveBeenCalledWith({
      provider: "seedance-2-5",
      resolution: "1080p",
      outputUrl: "https://r2.example.com/raw.mp4",
      referenceVideoUrls: REFS,
      refVideoDurationsSec: [30],
      duration: 12,
      jobId: "job-1",
    })
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({ meteredBaseCredits: 7193, extraNonProviderCredits: 25 }),
    )
  })

  it("no voice resolvable: the plain clip still carries the wired video AND audio references", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "a plain clip",
        provider: "seedance-2",
        duration: 8,
        referenceVideoUrls: REFS,
        referenceAudioUrls: ["https://r2.example.com/audio/ref.mp3"],
        characterVoices: [],
        dialogue: [],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )
    const opts = mocks.mockImageToVideo.mock.calls[0]![5] as Record<string, unknown>
    expect(opts.referenceVideoUrls).toEqual(REFS)
    expect(opts.referenceAudioUrls).toEqual(["https://r2.example.com/audio/ref.mp3"])
  })

  it("native_speech (VEO): the wired image and video references are forwarded too", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "he speaks",
        provider: "veo3_lite",
        duration: 8,
        referenceImageUrls: ["https://r2.example.com/images/style.png"],
        referenceVideoUrls: REFS,
        characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }],
        dialogue: [{ speaker: "Anna", line: "hello" }],
        voicedAudioAddon: 40,
      }) as never,
      ctx,
    )
    const opts = mocks.mockImageToVideo.mock.calls[0]![5] as Record<string, unknown>
    expect(opts.referenceImageUrls).toEqual(["https://r2.example.com/images/style.png"])
    expect(opts.referenceVideoUrls).toEqual(REFS)
  })

  it("a run with no reference video finalizes without a measured charge (the reservation is committed, as before)", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "a plain clip",
        provider: "seedance-2",
        duration: 8,
        characterVoices: [],
        dialogue: [],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ meteredBaseCredits: undefined }))
  })
})

/**
 * Seedance 2.5 is audio_driven, so a voiced run can carry reference videos and
 * the route's resolved `referenceTaskType` on the same payload as an unvoiced
 * one. The lane passes it to the provider like `draft` — on every call it can
 * make — and the KIE adapter decides whether the request takes it.
 */
describe("voiced-video handler — the declared reference task type", () => {
  const REFS = ["https://r2.example.com/videos/ref.mp4"]
  const voicedEdit = (over: Record<string, unknown> = {}) =>
    makeJob({
      imageUrl: "https://x.png",
      prompt: "she greets",
      provider: "seedance-2-5",
      aspectRatio: "adaptive",
      duration: -1,
      referenceVideoUrls: REFS,
      refVideoDurationsSec: [6],
      characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Natalie" }],
      dialogue: [{ speaker: "Natalie", line: "good morning" }],
      voicedAudioAddon: 25,
      referenceTaskType: "edit",
      ...over,
    }) as never

  it("audio_driven: the payload's value reaches the provider beside the synthesised track", async () => {
    await handler(voicedEdit(), ctx)
    const opts = mocks.mockImageToVideo.mock.calls[0]![5] as Record<string, unknown>
    expect(opts.referenceTaskType).toBe("edit")
    expect(opts.referenceVideoUrls).toEqual(REFS)
    expect(opts.referenceAudioUrls).toEqual(["https://r2.example.com/tts.mp3"])
  })

  it("the voice chain failed: the plain clip it falls back to still carries it", async () => {
    mocks.mockDirectTTS.mockRejectedValueOnce(new Error("tts down"))
    await handler(voicedEdit(), ctx)
    expect(mocks.mockImageToVideo).toHaveBeenCalledTimes(1)
    const opts = mocks.mockImageToVideo.mock.calls[0]![5] as Record<string, unknown>
    expect(opts.referenceTaskType).toBe("edit")
    expect(opts.referenceVideoUrls).toEqual(REFS)
  })

  it("no voice resolvable: the plain clip carries it", async () => {
    await handler(voicedEdit({ characterVoices: [], dialogue: [], referenceTaskType: "reference" }), ctx)
    const opts = mocks.mockImageToVideo.mock.calls[0]![5] as Record<string, unknown>
    expect(opts.referenceTaskType).toBe("reference")
  })

  it("the settlement is handed the declared type the hold was sized from", async () => {
    await handler(voicedEdit({ referenceTaskType: "reference" }), ctx)
    expect(mocks.mockMeasure).toHaveBeenCalledWith(expect.objectContaining({ duration: -1, refVideoDurationsSec: [6], referenceTaskType: "reference" }))
  })

  it("absent: the provider options have no such key", async () => {
    await handler(voicedEdit({ referenceTaskType: undefined }), ctx)
    const opts = mocks.mockImageToVideo.mock.calls[0]![5] as Record<string, unknown>
    expect(opts).not.toHaveProperty("referenceTaskType")
  })
})

describe("voiced-video handler — [audio tags] on the single-voice path", () => {
  const TAGGED = "[whispers] good morning"
  const run = (ttsProvider: string | undefined) =>
    handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "she greets",
        provider: "seedance-2",
        duration: 8,
        characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", ttsProvider, speaker: "Natalie" }],
        dialogue: [{ speaker: "Natalie", line: TAGGED }],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )

  it.each([
    ["elevenlabs-v3", false],
    ["elevenlabs-v4", false],
    ["elevenlabs-turbo", true],
    ["elevenlabs-multilingual", true],
    [undefined, true], // no ttsProvider on the voice → turbo, which strips
  ])("a %s voice has its tags stripped: %s", async (ttsProvider, stripped) => {
    await run(ttsProvider)
    if (stripped) expect(mocks.mockStripAudioTags).toHaveBeenCalledWith(TAGGED)
    else expect(mocks.mockStripAudioTags).not.toHaveBeenCalled()
    // The strip spy is an identity function, so the text itself is not what is under test here — the routing is.
    expect(mocks.mockDirectTTS).toHaveBeenCalledWith(TAGGED, "W3C2vBPukr5b5jvoXhPK", ttsProvider, expect.anything())
  })
})

describe("voiced-video handler — audio_driven (Seedance 2)", () => {
  it("synthesises a LIBRARY voice via direct ElevenLabs TTS (not Dialogue v3) and charges the addon", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "she greets",
        provider: "seedance-2",
        duration: 8,
        characterVoices: [
          { voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", ttsProvider: "elevenlabs-turbo", speaker: "Natalie" },
        ],
        dialogue: [{ speaker: "Natalie", line: "good morning" }],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )

    // A single voice routes through direct TTS (honours ttsProvider), NOT
    // Dialogue v3 (always eleven_v3 — would silently switch models).
    expect(mocks.mockDirectTTS).toHaveBeenCalledWith(
      "good morning",
      "W3C2vBPukr5b5jvoXhPK",
      "elevenlabs-turbo",
      expect.objectContaining({ allowDefaultVoiceFallback: true }),
    )
    expect(mocks.mockDirectDialogue).not.toHaveBeenCalled()
    expect(mocks.mockImageToVideo).toHaveBeenCalledWith(
      "https://x.png",
      "seedance-2",
      "she greets",
      8,
      undefined,
      expect.objectContaining({ referenceAudioUrls: ["https://r2.example.com/tts.mp3"], generateAudio: false }),
      { routeJob: { jobId: "job-1", jobType: "voiced-video" } },
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        extraNonProviderCredits: 4,
        extraOutputData: expect.objectContaining({ voiceApplied: true }),
      }),
    )
  })

  it("muxes the synthesised voice track INTO the output (Seedance 2 generate_audio:false → silent clip)", async () => {
    // BUG #2: Seedance 2 with generate_audio:false produces a SILENT video — the
    // reference audio only drives lip MOTION (KIE doc: "false: Generate without
    // audio"). The handler must mux the exact synthesised track into the output,
    // like the native_speech revoice path does, or voiceApplied:true is a lie.
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "she greets",
        provider: "seedance-2",
        duration: 8,
        characterVoices: [
          { voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", ttsProvider: "elevenlabs-turbo", speaker: "Natalie" },
        ],
        dialogue: [{ speaker: "Natalie", line: "good morning" }],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )

    // The synthesised voice (referenceAudioUrls) is muxed into the generated clip,
    // replacing any (absent) model audio — NOT uploaded silent-and-direct.
    // Strict: exactly mergeVoiceTrackToR2's args (shared builder, draftAudioMuxMergeArgs).
    expect(mocks.mockMergeVideoAudio.mock.calls).toStrictEqual([[{
      videoUrl: VIDEO_RESULT.url,
      audioTracks: [{ url: "https://r2.example.com/tts.mp3", startTime: 0, volume: 100, sourceType: "audio" }],
      keepOriginalAudio: false,
      // The provider's picture as it is (decided 2026-11-22: the steps that finish a generation keep 10-bit).
      keepPicture: true,
    }]])
    expect(mocks.mockWatermarkLocalVideoAndUpload).toHaveBeenCalled()
    expect(mocks.mockUploadVideoMaybeWatermark).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({ extraOutputData: expect.objectContaining({ voiceApplied: true }) }),
    )
  })

  it("a Seedance 2.5 DRAFT records the voice-track mux its 1080p finalize must re-apply", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png", prompt: "she greets", provider: "seedance-2-5", duration: 8, draft: true,
        characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", ttsProvider: "elevenlabs-turbo", speaker: "Natalie" }],
        dialogue: [{ speaker: "Natalie", line: "good morning" }],
      }) as never,
      ctx,
    )
    // The draft itself is rendered as a draft (480p is the route's job)…
    expect(mocks.mockImageToVideo).toHaveBeenCalledWith(
      "https://x.png", "seedance-2-5", "she greets", 8, undefined, expect.objectContaining({ draft: true, generateAudio: false }),
      { routeJob: { jobId: "job-1", jobType: "voiced-video" } },
    )
    // …and records the exact track it muxed.
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      extraOutputData: expect.objectContaining({ draftAudioMux: { kind: "voice-track", audioUrl: "https://r2.example.com/tts.mp3" } }),
    }))
  })

  it("a non-draft voiced run records no draft mux", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png", prompt: "she greets", provider: "seedance-2-5", duration: 8,
        characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", ttsProvider: "elevenlabs-turbo", speaker: "Natalie" }],
        dialogue: [{ speaker: "Natalie", line: "good morning" }],
      }) as never,
      ctx,
    )
    expect((mocks.mockFinalizeJobWithMedia.mock.calls[0]![0] as { extraOutputData: Record<string, unknown> }).extraOutputData).not.toHaveProperty("draftAudioMux")
  })

  it("synthesises multi-speaker via direct Dialogue v3 in ONE call — any voice mix, premade AND library", async () => {
    // The restriction this replaces: the KIE proxy accepted only premade
    // NAMES, so a premade+library cast degraded to the primary voice. Going
    // direct, per-line voice resolution makes the mixed cast first-class.
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "two talk",
        provider: "seedance-2",
        duration: 8,
        characterVoices: [
          { voiceId: "Rachel", voiceType: "premade", speaker: "Anna" },
          { voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Gordon" },
        ],
        dialogue: [
          { speaker: "Anna", line: "hi" },
          { speaker: "Gordon", line: "hello" },
        ],
        languageCode: "en",
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )

    expect(mocks.mockDirectDialogue).toHaveBeenCalledWith(
      [
        { text: "hi", voice: "Rachel" },
        { text: "hello", voice: "W3C2vBPukr5b5jvoXhPK" },
      ],
      { provider: "elevenlabs-dialogue", languageCode: "en" },
    )
    expect(mocks.mockDirectTTS).not.toHaveBeenCalled()
    // Bytes → R2 (the direct call returns a Buffer, not a URL to re-host).
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(
      Buffer.from("dialogue-audio"), "audios/job-1.mp3", "audio/mpeg", "user-1",
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({ extraOutputData: expect.objectContaining({ voiceApplied: true }) }),
    )
  })

  it("a multi-speaker cast forwarded as v4 dialogue renders on v4 dialogue (the route chose it; the worker passes it through)", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "two talk",
        provider: "seedance-2",
        duration: 8,
        characterVoices: [
          { voiceId: "Rachel", voiceType: "premade", speaker: "Anna", ttsProvider: "elevenlabs-v4" },
          { voiceId: "George", voiceType: "premade", speaker: "Gordon", ttsProvider: "elevenlabs-v4" },
        ],
        dialogue: [{ speaker: "Anna", line: "hi" }, { speaker: "Gordon", line: "hello" }],
        dialogueProvider: "elevenlabs-dialogue-v4",
        voicedAudioAddon: 25,
      }) as never,
      ctx,
    )
    expect(mocks.mockDirectDialogue).toHaveBeenCalledWith(
      [{ text: "hi", voice: "Rachel" }, { text: "hello", voice: "George" }],
      { provider: "elevenlabs-dialogue-v4" },
    )
  })

  it("a job enqueued before the model travelled with it (no dialogueProvider) still renders on v3 dialogue", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png", prompt: "two talk", provider: "seedance-2", duration: 8,
        characterVoices: [{ voiceId: "Rachel", speaker: "Anna" }, { voiceId: "George", speaker: "Gordon" }],
        dialogue: [{ speaker: "Anna", line: "hi" }, { speaker: "Gordon", line: "hello" }],
        voicedAudioAddon: 25,
      }) as never,
      ctx,
    )
    expect(mocks.mockDirectDialogue).toHaveBeenCalledWith(expect.any(Array), { provider: "elevenlabs-dialogue" })
  })

  it("degrades to a silent clip (never hard-fails) when synthesis throws, and refunds the addon", async () => {
    mocks.mockDirectTTS.mockRejectedValueOnce(new Error("Invalid input parameters"))
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "she greets",
        provider: "seedance-2",
        duration: 8,
        characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Natalie" }],
        dialogue: [{ speaker: "Natalie", line: "good morning" }],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )

    // Fell back to a plain generation (no reference audio) — job NOT failed.
    const lastCall = mocks.mockImageToVideo.mock.calls.at(-1)!
    expect((lastCall[5] as Record<string, unknown>).referenceAudioUrls).toBeUndefined()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        extraNonProviderCredits: 0,
        extraOutputData: expect.objectContaining({ voiceApplied: false, voiceWarning: "voice_chain_failed" }),
      }),
    )
  })

  it("a content-check block of the voiced send ends the run: no silent clip is sent after it", async () => {
    const { ContentCheckBlockedError } = await import("@/lib/content-check-send.js")
    const block = new ContentCheckBlockedError("Not allowed here.")
    mocks.mockImageToVideo.mockRejectedValueOnce(block)
    await expect(
      handler(
        makeJob({
          imageUrl: "https://x.png", prompt: "she greets", provider: "seedance-2", duration: 8,
          characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Natalie" }],
          dialogue: [{ speaker: "Natalie", line: "good morning" }],
          voicedAudioAddon: 4,
        }) as never,
        ctx,
      ),
    ).rejects.toBe(block)
    expect(mocks.mockImageToVideo).toHaveBeenCalledTimes(1)
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })
})

describe("voiced-video handler — native_speech (VEO)", () => {
  it("a job saved on the retired veo3.1 runs as veo3_lite, the line baked as on any VEO run", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "she speaks to camera",
        provider: "veo3.1",
        duration: 8,
        characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Anna" }],
        dialogue: [{ speaker: "Anna", line: "hello there" }],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )

    const [, prov, bakedPrompt] = mocks.mockImageToVideo.mock.calls[0]
    expect(prov).toBe("veo3_lite")
    expect(bakedPrompt).toContain("hello there")
  })

  it.each([
    ["a prompt as long as the model takes", {}, 3072],
    ["a negative prompt too", { negativePrompt: "blurry, low quality" }, 3072],
  ])("%s still carries the line the clip is asked to speak", async (_name, more, limit) => {
    const LINE = 'Spoken dialogue: "good morning"'
    const VOICED = { imageUrl: "https://x.png", prompt: "a".repeat(limit), provider: "kling-3-omni", duration: 8, characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }], dialogue: [{ speaker: "Anna", line: "good morning" }], voicedAudioAddon: 4, ...more }
    await handler(makeJob(VOICED) as never, ctx)
    const [, provider, baked, , , options] = mocks.mockImageToVideo.mock.calls[0]
    // As the provider runner cuts it, with the negative prompt worded in.
    const sent = applyVideoNegativePrompt(baked, options.negativePrompt, provider).prompt!
    expect(sent).toContain(`a\n\n${LINE}`)
    expect(sent.length).toBeLessThanOrEqual(limit)

    // Beside reference images the run is made apart, and is sent whole.
    await handler(makeJob({ ...VOICED, referenceImageUrls: ["https://ref.png"] }) as never, ctx)
    expect(mocks.mockImageToVideo.mock.calls[1]![2]).toBe(`${"a".repeat(limit)}\n\n${LINE}`)
  })

  it("bakes the line into the prompt, then revoices the clip to the primary voice", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "she speaks to camera",
        provider: "veo3_lite",
        duration: 8,
        characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Anna" }],
        dialogue: [{ speaker: "Anna", line: "hello there" }],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )

    const [imgUrl, prov, bakedPrompt, , , opts] = mocks.mockImageToVideo.mock.calls[0]
    expect(imgUrl).toBe("https://x.png")
    expect(prov).toBe("veo3_lite")
    expect(bakedPrompt).toContain("hello there")
    expect((opts as { generateAudio?: boolean }).generateAudio).toBe(true)
    expect(mocks.mockDirectVoiceChanger).toHaveBeenCalledWith(
      expect.any(Buffer),
      "W3C2vBPukr5b5jvoXhPK",
      expect.objectContaining({ removeBackgroundNoise: false }),
    )
    expect(mocks.mockWatermarkLocalVideoAndUpload).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({ extraNonProviderCredits: 4, extraOutputData: expect.objectContaining({ voiceApplied: true }) }),
    )
  })

  // The route settles the request the same way (generate-video-voiced-sound.test.ts); a job it queued before that is sent with sound too.
  it("a Kling model speaks the line, so it is sent with its sound on whatever the job's own sound setting says", async () => {
    for (const provider of ["kling", "kling-3.0", "kling-3-omni"]) {
      for (const setting of [{}, { sound: false }, { generateAudio: false }, { sound: false, generateAudio: false }]) {
        await handler(
          makeJob({
            imageUrl: "https://x.png",
            prompt: "she speaks to camera",
            provider,
            duration: 5,
            ...setting,
            characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Anna" }],
            dialogue: [{ speaker: "Anna", line: "hello there" }],
            voicedAudioAddon: 4,
          }) as never,
          ctx,
        )
        const [, prov, , , , opts] = mocks.mockImageToVideo.mock.calls.at(-1)!
        expect(prov).toBe(provider)
        expect(videoAudioPricedOn(provider, opts as { sound?: boolean; generateAudio?: boolean }), `${provider} ${JSON.stringify(setting)}`).toBe(true)
      }
    }
  })

  it("keeps the baked clip (voiceApplied false) when only the revoice fails", async () => {
    mocks.mockDirectVoiceChanger.mockRejectedValueOnce(new Error("s2s failed"))
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "she speaks",
        provider: "veo3_lite",
        duration: 8,
        characterVoices: [{ voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Anna" }],
        dialogue: [{ speaker: "Anna", line: "hello" }],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        extraNonProviderCredits: 0,
        extraOutputData: expect.objectContaining({ voiceApplied: false, voiceWarning: "revoice_failed" }),
      }),
    )
  })
})

/**
 * The route priced the audio add-on from `planVoicedDialogue`; the worker voices
 * exactly that plan — the same lines (the dialogue total cap trims the same
 * ones) on the same model (direct Dialogue iff the plan is multi-speaker).
 */
describe("voiced-video handler — voices the plan the route priced", () => {
  const CAST = [
    { voiceId: "Rachel", voiceType: "premade", speaker: "Anna" },
    { voiceId: "W3C2vBPukr5b5jvoXhPK", voiceType: "library", speaker: "Gordon" },
  ]
  const run = (dialogue: Array<{ speaker: string; line: string }>, characterVoices = CAST) =>
    handler(
      makeJob({ imageUrl: "https://x.png", prompt: "two talk", provider: "seedance-2", duration: 8, characterVoices, dialogue, voicedAudioAddon: 4 }) as never,
      ctx,
    )

  it("direct Dialogue is called exactly when the plan says multi-speaker; a sole voice goes to direct TTS", async () => {
    const two = [{ speaker: "Anna", line: "hi" }, { speaker: "Gordon", line: "hello" }]
    expect(planVoicedDialogue({ dialogue: two, characterVoices: CAST }).multiSpeaker).toBe(true)
    await run(two)
    expect(mocks.mockDirectDialogue).toHaveBeenCalledTimes(1)
    expect(mocks.mockDirectTTS).not.toHaveBeenCalled()

    vi.clearAllMocks()
    const one = [{ speaker: "Anna", line: "hi" }, { speaker: "Anna", line: "again" }]
    expect(planVoicedDialogue({ dialogue: one, characterVoices: CAST }).multiSpeaker).toBe(false)
    await run(one)
    expect(mocks.mockDirectDialogue).not.toHaveBeenCalled()
    expect(mocks.mockDirectTTS).toHaveBeenCalledTimes(1)
  })

  it("trims the lines the plan trims: the first line that crosses the dialogue total cap, and everything after, is not voiced", async () => {
    const cap = getMaxTtsChars("elevenlabs-dialogue")
    const dialogue = [{ speaker: "Anna", line: "a".repeat(cap - 10) }, { speaker: "Gordon", line: "b".repeat(20) }, { speaker: "Anna", line: "c" }]
    const plan = planVoicedDialogue({ dialogue, characterVoices: CAST })
    expect(plan.dropped).toBe(2)
    await run(dialogue)
    // Only Anna's line survived → a single voice → direct TTS with exactly the kept text.
    expect(mocks.mockDirectDialogue).not.toHaveBeenCalled()
    expect(mocks.mockDirectTTS).toHaveBeenCalledWith("a".repeat(cap - 10), "Rachel", undefined, expect.anything())
  })
})

describe("voiced-video handler — no voice resolvable", () => {
  it("generates a plain clip and refunds the audio addon (voiceApplied false, extra 0)", async () => {
    await handler(
      makeJob({
        imageUrl: "https://x.png",
        prompt: "a plain clip with no quoted dialogue",
        provider: "seedance-2",
        duration: 8,
        characterVoices: [],
        dialogue: [],
        voicedAudioAddon: 4,
      }) as never,
      ctx,
    )

    expect(mocks.mockDirectDialogue).not.toHaveBeenCalled()
    expect(mocks.mockDirectTTS).not.toHaveBeenCalled()
    const opts = mocks.mockImageToVideo.mock.calls[0][5] as Record<string, unknown>
    expect(opts.referenceAudioUrls).toBeUndefined()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        extraNonProviderCredits: 0,
        extraOutputData: expect.objectContaining({ voiceApplied: false }),
      }),
    )
  })
})

/**
 * The voice lock's backstop in the worker: a voiced-video job judges the voices
 * it will speak in BEFORE anything is sent — no video is generated, no speech
 * synthesised — so a lane that forgot to judge them (the route does) still
 * fails closed. A refusal is final: the job is failed and refunded on this
 * attempt (a deterministic job error), never degraded to a silent or baked
 * clip after the video was paid for.
 */
describe("voiced-video handler — the voice lock's backstop", () => {
  const prevEdition = config.EDITION
  const maleOnly = () => {
    config.EDITION = "business" // surfaceGateOpen() → true (read live)
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male"] } })
    __resetSurfaceProfileCacheForTests()
  }
  afterEach(() => {
    config.EDITION = prevEdition
    delete process.env.NODARO_SURFACE_PROFILE
    __resetSurfaceProfileCacheForTests()
    lockResolver.judgeVoices.mockReset()
    lockResolver.judgeVoices.mockResolvedValue({ allowed: true })
  })

  const AUDIO_DRIVEN = {
    imageUrl: "https://x.png",
    prompt: "they talk",
    provider: "seedance-2",
    duration: 8,
    characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }, { voiceId: "bob-voice", speaker: "Bob" }, { voiceId: "cara-voice", speaker: "Cara" }],
    dialogue: [{ speaker: "Anna", line: "hello" }, { speaker: "Bob", line: "hi" }],
    voicedAudioAddon: 25,
    dialogueProvider: "elevenlabs-dialogue",
  }
  const NATIVE = {
    imageUrl: "https://x.png",
    prompt: "he speaks",
    provider: "veo3_lite",
    duration: 8,
    characterVoices: [{ voiceId: "anna-voice", speaker: "Anna" }, { voiceId: "bob-voice", speaker: "Bob" }],
    dialogue: [{ speaker: "Bob", line: "hello" }],
    voicedAudioAddon: 40,
  }

  it.each([
    ["audio_driven", AUDIO_DRIVEN],
    ["native_speech", NATIVE],
  ])("%s: a refused voice fails the job before anything is generated, and the refusal is final", async (_mode, data) => {
    maleOnly()
    lockResolver.judgeVoices.mockResolvedValueOnce({ allowed: false, reason: "gender_not_allowed" })

    const err = await handler(makeJob(data) as never, ctx).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(VoiceNotAvailableError)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(mocks.mockImageToVideo).not.toHaveBeenCalled()
    expect(mocks.mockDirectDialogue).not.toHaveBeenCalled()
    expect(mocks.mockDirectTTS).not.toHaveBeenCalled()
    expect(mocks.mockDirectVoiceChanger).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })

  it.each([
    ["audio_driven", AUDIO_DRIVEN, ["anna-voice", "bob-voice"]],
    ["native_speech", NATIVE, ["anna-voice"]],
  ])("%s: judges the voices the run speaks in, as the job's user", async (_mode, data, voices) => {
    maleOnly()

    await handler(makeJob(data) as never, ctx)

    expect(lockResolver.judgeVoices).toHaveBeenCalledWith(voices, { userId: "user-1" })
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ extraOutputData: expect.objectContaining({ voiceApplied: true }) }))
  })

  it("with no lock, asks nothing", async () => {
    await handler(makeJob(AUDIO_DRIVEN) as never, ctx)
    await handler(makeJob(NATIVE) as never, ctx)
    expect(lockResolver.judgeVoices).not.toHaveBeenCalled()
  })

  // The route and the backstop judge `voicesTheVoicedVideoSends`; these are the
  // voices that actually reach the speech provider, so the two cannot drift.
  it.each([
    ["audio_driven, several voices (one dialogue call)", AUDIO_DRIVEN],
    ["audio_driven, one voice (text-to-speech)", { ...AUDIO_DRIVEN, dialogue: [{ speaker: "Cara", line: "solo" }] }],
    ["native_speech (the revoice)", NATIVE],
  ])("%s: the voices sent are the voices judged", async (_label, data) => {
    await handler(makeJob(data) as never, ctx)

    const sent = new Set<string>()
    for (const [lines] of mocks.mockDirectDialogue.mock.calls as unknown as Array<[Array<{ voice: string }>]>) for (const l of lines) sent.add(l.voice)
    for (const call of mocks.mockDirectTTS.mock.calls as unknown as Array<[string, string]>) sent.add(call[1])
    for (const call of mocks.mockDirectVoiceChanger.mock.calls as unknown as Array<[Buffer, string]>) sent.add(call[1])
    expect([...sent].sort()).toEqual([...voicesTheVoicedVideoSends(data, data.provider)].sort())
    expect(sent.size).toBeGreaterThan(0)
  })
})
