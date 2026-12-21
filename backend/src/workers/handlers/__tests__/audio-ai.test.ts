import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const gate = vi.hoisted(() => ({
  downloadAudioToR2: vi.fn(async (_url: string, _rights: unknown, _opts?: unknown): Promise<string> => "https://r2.example.com/scratch/cover-src.mp3"),
  requireImportAllowed: vi.fn(async (_url: string, _rights: unknown): Promise<void> => undefined),
  spendImportConfirmation: vi.fn(async (_url: string, _rights: unknown): Promise<string | null> => null),
}))

const mocks = vi.hoisted(() => {
  const mockGenerateMusic = vi.fn()
  const mockTextToAudio = vi.fn()
  const mockKieAudioProviderInstance = {}
  const mockRunAudioIsolation = vi.fn()
  const mockGenerateSoundEffect = vi.fn().mockResolvedValue(Buffer.from("fake-sfx"))
  const mockKieAudioProvider = vi.fn().mockImplementation(function () { return mockKieAudioProviderInstance })
  const mockTranscribe = vi.fn()
  const mockExtractYouTubeAudio = vi.fn()
  const mockExtractYouTubeAudioWithMeta = vi.fn()
  const mockUploadToR2 = vi.fn().mockResolvedValue("https://r2.example.com/audio/job-1.mp3")
  const mockUploadBufferToR2 = vi.fn().mockResolvedValue("https://r2.example.com/audio/job-1.mp3")
  const mockDirectElevenLabsTTS = vi.fn().mockResolvedValue(Buffer.from("fake-audio"))
  const mockDirectElevenLabsTTSWithTimestamps = vi.fn().mockResolvedValue({ audio: Buffer.from("fake-audio"), transcript: { version: 1, words: [{ text: "Hi", startMs: 0, endMs: 100 }] } })
  const mockDirectElevenLabsDialogue = vi.fn().mockResolvedValue({ audio: Buffer.from("fake-dialogue") })
  const mockStripAudioTags = vi.fn((text: string) => text)
  const mockVoiceChangerFromUrl = vi.fn().mockResolvedValue(Buffer.from("fake-audio"))
  const mockStartDubbing = vi.fn().mockResolvedValue({ dubbingId: "dub-id", expectedDurationSec: 30 })
  // A new dub's file, fetched once and held to its hold (lib/dubbing-source-bytes.ts): the mode from its streams.
  const mockPrepareDubbingUpload = vi.fn(async (_url: string, slot: "video" | "audio", _held: unknown) => ({
    bytes: Buffer.from("dub-source"),
    videoMode: slot === "video",
    mime: slot === "video" ? "video/mp4" : "audio/mpeg",
    ext: slot === "video" ? "mp4" : "mp3",
  }))
  const mockStartDubbingProjectLanguage = vi.fn().mockResolvedValue({ dubbingId: "project:p1:l9", expectedDurationSec: 0 })
  const mockWaitForDubbing = vi.fn().mockResolvedValue({ dubbing_id: "dub-id", status: "dubbed" })
  const mockPollDubbingStatus = vi.fn().mockResolvedValue({ dubbing_id: "dub-id", status: "dubbing", media_metadata: { content_type: "audio/mpeg", duration: 30 } })
  const mockDownloadDubbedMedia = vi.fn().mockResolvedValue(Buffer.from("fake-audio"))
  const mockRemixVoice = vi.fn().mockResolvedValue({ audioUrl: "https://example.com/remix.mp3" })
  const mockDesignVoice = vi.fn().mockResolvedValue({ audioUrl: "https://example.com/design.mp3", generatedVoiceId: "voice-123" })
  const mockForcedAlignment = vi.fn().mockResolvedValue({ words: [] })
  const mockForcedAlignmentFromBuffer = vi.fn().mockResolvedValue({ alignment: [] })
  const mockUploadFileToR2 = vi.fn().mockResolvedValue("https://r2.example.com/video/job-1.mp4")
  const mockExtractAudioTrack = vi.fn().mockResolvedValue({ audioPath: "/tmp/vc/audio.mp3", workDir: "/tmp/vc" })
  const mockDirectVoiceChanger = vi.fn().mockResolvedValue(Buffer.from("revoiced-audio"))
  const mockMergeVideoAudio = vi.fn().mockResolvedValue("/tmp/merged/out.mp4")
  const mockCleanupWorkDir = vi.fn().mockResolvedValue(undefined)
  // "What streams does this media ACTUALLY carry" — the voice-changer decides
  // audio-vs-video mode from this, never from the input slot.
  const mockProbeMediaStreams = vi.fn().mockResolvedValue({ hasVideo: true, hasAudio: true })
  const mockGenerateAndUploadThumbnail = vi.fn().mockResolvedValue("https://r2.example.com/thumb.png")
  const mockWatermarkLocalVideoAndUpload = vi.fn().mockResolvedValue({ videoUrl: "https://r2.example.com/video/job-1.mp4" })
  const mockCreateAssetFromJob = vi.fn().mockResolvedValue(undefined)
  const mockFsReadFile = vi.fn().mockResolvedValue(Buffer.from("source-audio"))
  const mockIsNodaroConnected = vi.fn().mockResolvedValue(false)
  // Transcribe ladder (#761): default OFF so every existing local-path test
  // behaves exactly as before; the ladder describe flips it per-test.
  const mockShouldRunOnCloud = vi.fn().mockResolvedValue(false)
  const mockRunJobOnCloud = vi.fn()
  const mockCloudTextToSpeech = vi.fn().mockResolvedValue({ url: "https://cloud.nodaro.ai/a.mp3", cost: null })
  const mockNodaroCloudAudioProvider = vi.fn().mockImplementation(function () {
    return { textToSpeech: mockCloudTextToSpeech }
  })
  const mockCreateCloudJob = vi.fn().mockResolvedValue("cloud-job-1")
  const mockWaitForCloudJob = vi.fn().mockResolvedValue({ output_data: { audioUrl: "https://cloud.nodaro.ai/dlg.mp3" } })
  const mockSafeFetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    arrayBuffer: async () => new Uint8Array(Buffer.from("cloud-audio")).buffer,
  })
  const mockCommitJobCredits = vi.fn().mockResolvedValue(undefined)
  const mockShouldSaveJobResult = vi.fn().mockResolvedValue(true)
  const mockMarkJobCompleted = vi.fn().mockResolvedValue(true)
  const mockFinalizeJobWithMedia = vi.fn().mockResolvedValue({ ok: true })

  const mockEq = vi.fn().mockResolvedValue({ data: null, error: null })
  const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
  const mockFrom = vi.fn().mockReturnValue({ update: mockUpdate })

  return {
    mockGenerateMusic,
    mockTextToAudio,
    mockKieAudioProvider,
    mockKieAudioProviderInstance,
    mockRunAudioIsolation,
    mockGenerateSoundEffect,
    mockTranscribe,
    mockExtractYouTubeAudio,
    mockExtractYouTubeAudioWithMeta,
    mockUploadToR2,
    mockUploadBufferToR2,
    mockDirectElevenLabsTTS,
    mockDirectElevenLabsTTSWithTimestamps,
    mockDirectElevenLabsDialogue,
    mockStripAudioTags,
    mockVoiceChangerFromUrl,
    mockStartDubbing,
    mockPrepareDubbingUpload,
    mockStartDubbingProjectLanguage,
    mockWaitForDubbing,
    mockPollDubbingStatus,
    mockDownloadDubbedMedia,
    mockRemixVoice,
    mockDesignVoice,
    mockForcedAlignment,
    mockForcedAlignmentFromBuffer,
    mockUploadFileToR2,
    mockExtractAudioTrack,
    mockDirectVoiceChanger,
    mockMergeVideoAudio,
    mockCleanupWorkDir,
    mockProbeMediaStreams,
    mockGenerateAndUploadThumbnail,
    mockWatermarkLocalVideoAndUpload,
    mockCreateAssetFromJob,
    mockFsReadFile,
    mockCommitJobCredits,
    mockShouldSaveJobResult,
    mockMarkJobCompleted,
    mockFinalizeJobWithMedia,
    mockFrom,
    mockUpdate,
    mockEq,
    mockIsNodaroConnected,
    mockShouldRunOnCloud, mockRunJobOnCloud,
    mockCloudTextToSpeech,
    mockNodaroCloudAudioProvider,
    mockCreateCloudJob,
    mockWaitForCloudJob,
    mockSafeFetch,
  }
})

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: mocks.mockFrom } }))
vi.mock("@/lib/storage.js", () => ({ uploadToR2: mocks.mockUploadToR2, uploadBufferToR2: mocks.mockUploadBufferToR2, uploadFileToR2: mocks.mockUploadFileToR2, mediaObjectKey: (id: string, type: string, ext: string) => `${type}s/${id}.${ext}` }))
vi.mock("@/providers/audio/generate-music.js", () => ({ generateMusic: mocks.mockGenerateMusic }))
vi.mock("@/providers/audio/text-to-audio.js", () => ({ textToAudio: mocks.mockTextToAudio }))
vi.mock("@/providers/elevenlabs/direct-tts.js", () => ({ directElevenLabsTTS: mocks.mockDirectElevenLabsTTS, directElevenLabsTTSWithTimestamps: mocks.mockDirectElevenLabsTTSWithTimestamps, stripAudioTags: mocks.mockStripAudioTags }))
vi.mock("@/providers/elevenlabs/direct-dialogue.js", () => ({ directElevenLabsDialogue: mocks.mockDirectElevenLabsDialogue }))
vi.mock("@/providers/elevenlabs/sound-effects.js", () => ({ generateSoundEffect: mocks.mockGenerateSoundEffect }))
vi.mock("@/lib/audio-isolation-run.js", () => ({ runAudioIsolation: mocks.mockRunAudioIsolation }))
// What a Voice Changer run sends, held to what it was priced on (lib/voice-changer-run.ts, its own test):
// an audio fetched once and handed back as its exact bytes, a video's extracted track read again.
const vc = vi.hoisted(() => ({
  fetchVoiceChangerAudio: vi.fn(async (_url: string, _heldUnits?: number) => ({ bytes: Buffer.from("fetched-audio"), sentSec: 8 })),
  checkExtractedVoiceChangerAudio: vi.fn(async (_path: string, _heldUnits?: number) => 8),
}))
vi.mock("@/lib/voice-changer-run.js", () => ({
  fetchVoiceChangerAudio: vc.fetchVoiceChangerAudio,
  checkExtractedVoiceChangerAudio: vc.checkExtractedVoiceChangerAudio,
}))
vi.mock("@/providers/kie/audio.js", () => ({ KieAudioProvider: mocks.mockKieAudioProvider }))
vi.mock("@/providers/elevenlabs/voice-changer.js", () => ({ voiceChangerFromUrl: mocks.mockVoiceChangerFromUrl, directVoiceChanger: mocks.mockDirectVoiceChanger }))
vi.mock("@/providers/video/extract-audio-track.js", async (importOriginal) => ({
  // Real NoAudioTrackError: the forced-alignment handler classifies with instanceof.
  ...(await importOriginal<typeof import("@/providers/video/extract-audio-track.js")>()),
  extractAudioTrack: mocks.mockExtractAudioTrack,
}))
vi.mock("@/providers/video/merge-video-audio.js", () => ({ mergeVideoAudio: mocks.mockMergeVideoAudio }))
vi.mock("@/providers/video/ffmpeg-utils.js", () => ({ cleanupWorkDir: mocks.mockCleanupWorkDir, probeMediaStreams: mocks.mockProbeMediaStreams, createWorkDir: vi.fn().mockResolvedValue("/tmp/dub-wd") }))
vi.mock("node:fs", () => ({ promises: { readFile: mocks.mockFsReadFile, writeFile: vi.fn().mockResolvedValue(undefined) } }))
vi.mock("@/providers/elevenlabs/dubbing.js", () => ({
  startDubbing: mocks.mockStartDubbing,
  waitForDubbing: mocks.mockWaitForDubbing,
  pollDubbingStatus: mocks.mockPollDubbingStatus,
  downloadDubbedMedia: mocks.mockDownloadDubbedMedia,
  DUBBING_MAX_DURATION_SEC: 30 * 60,
}))
vi.mock("@/providers/elevenlabs/dubbing-project.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startDubbingProjectLanguage: mocks.mockStartDubbingProjectLanguage,
}))
vi.mock("../../../lib/dubbing-source-bytes.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prepareDubbingUpload: mocks.mockPrepareDubbingUpload,
}))
vi.mock("@/providers/elevenlabs/voice-remix.js", () => ({ remixVoice: mocks.mockRemixVoice }))
vi.mock("@/providers/elevenlabs/voice-design.js", () => ({ designVoice: mocks.mockDesignVoice }))
vi.mock("@/providers/elevenlabs/forced-alignment.js", () => ({
  forcedAlignment: mocks.mockForcedAlignment,
  forcedAlignmentFromBuffer: mocks.mockForcedAlignmentFromBuffer,
}))
vi.mock("@/providers/audio/transcribe.js", () => ({ transcribe: mocks.mockTranscribe }))
vi.mock("@/providers/audio/youtube-extractor.js", () => ({
  extractYouTubeAudio: mocks.mockExtractYouTubeAudio,
  extractYouTubeAudioWithMeta: mocks.mockExtractYouTubeAudioWithMeta,
}))
vi.mock("../../../lib/job-finalize.js", () => ({ finalizeJobWithMedia: mocks.mockFinalizeJobWithMedia }))
const settle = vi.hoisted(() => ({ commitJobCreditsAtActualPrice: vi.fn() }))
vi.mock("../../shared.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared.js")>()
  return {
    ...actual,
    commitJobCredits: mocks.mockCommitJobCredits,
    commitJobCreditsAtActualPrice: settle.commitJobCreditsAtActualPrice,
    shouldSaveJobResult: mocks.mockShouldSaveJobResult,
    markJobCompleted: mocks.mockMarkJobCompleted,
    setJobProgress: vi.fn().mockResolvedValue(undefined),
    startProgressRamp: vi.fn().mockReturnValue({ stop: vi.fn() }),
    withProgressRamp: vi.fn(async (_job: unknown, _id: unknown, _opts: unknown, fn: () => Promise<unknown>) => fn()),
    generateAndUploadThumbnail: mocks.mockGenerateAndUploadThumbnail,
    createAssetFromJob: mocks.mockCreateAssetFromJob,
    watermarkLocalVideoAndUpload: mocks.mockWatermarkLocalVideoAndUpload,
    downloadAudioToR2: gate.downloadAudioToR2,
  }
})

// The import gate. The deployment's own storage is the env's (the dubbing tests set it).
vi.mock("../../../lib/import-gate.js", () => ({
  isImportRefusal: (e: unknown) => e instanceof Error && "code" in e,
  requireImportAllowed: gate.requireImportAllowed,
  spendImportConfirmation: gate.spendImportConfirmation,
}))

vi.mock("../../../lib/nodaro-connect.js", () => ({
  isNodaroConnected: mocks.mockIsNodaroConnected,
}))
vi.mock("../../../providers/nodaro/audio.js", () => ({
  NodaroCloudAudioProvider: mocks.mockNodaroCloudAudioProvider,
}))
vi.mock("../../../providers/nodaro/run-on-cloud.js", () => ({
  shouldRunOnCloud: mocks.mockShouldRunOnCloud,
  runJobOnCloud: mocks.mockRunJobOnCloud,
}))
vi.mock("../../../providers/nodaro/client.js", () => ({
  createCloudJob: mocks.mockCreateCloudJob,
  waitForCloudJob: mocks.mockWaitForCloudJob,
  NodaroCloudError: class NodaroCloudError extends Error {},
}))
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: mocks.mockSafeFetch }))

import { TTS_PROVIDERS } from "@nodaro/shared/models"
import { GEMINI_TTS_WIRE_MODELS } from "../../../providers/kie/gemini-tts-models.js"
import { ttsSupportsTimestamps } from "@nodaro/shared/model-catalog"
import { elevenlabsIsolationCostUsd } from "../../../lib/pricing/elevenlabs-isolation-cost.js"
import { audioAIHandlers } from "../audio-ai.js"
// The REAL config object (not a module mock — the handler's siblings read other
// fields off it). TTS branches on ELEVENLABS_API_KEY, and `config.ts` does
// `import "dotenv/config"`, so without pinning it here the branch taken depends
// on whether the machine happens to have a `backend/.env`. That is exactly how
// these tests passed locally and failed in CI: a developer .env sent every run
// down the direct-ElevenLabs path, so the cloud branch was never executed
// anywhere until CI ran it with no key at all.
import { config } from "../../../lib/config.js"
import { __resetSurfaceProfileCacheForTests } from "../../../lib/surface-profile.js"
// Real classifier — this is the EXACT predicate refundJobCredits uses to decide
// skip-vs-refund. Asserting on it proves the refund decision without re-mocking
// the credit pipeline.
import { isPostProcessingError } from "../../../lib/post-processing-error.js"
// Real classifier — the exact predicate video-worker uses to fail a job now
// (no BullMQ retries) instead of on the final attempt.
import { DeterministicJobError, isDeterministicJobError } from "../../../lib/deterministic-job-error.js"
import { DUBBING_LONGER_THAN_PRICED_MESSAGE } from "../../../lib/dubbing-source-bytes.js"
import { elevenlabsVoiceChangerCostUsd } from "../../../lib/pricing/elevenlabs-voice-changer-cost.js"
import { NoAudioTrackError } from "../../../providers/video/extract-audio-track.js"
import { OWN_MEDIA_URL, withLinkImportsOff } from "@/test/link-imports-off.js"

/** The speech models the direct ElevenLabs funnel renders (a Gemini model runs as a KIE task). */
const ELEVENLABS_TTS_PROVIDERS = TTS_PROVIDERS.filter((p) => !Object.hasOwn(GEMINI_TTS_WIRE_MODELS, p))

function makeJob(name: string, data: Record<string, unknown> = {}) {
  return { name, data: { jobId: "job-1", ...data }, id: "bull-1", updateProgress: vi.fn() }
}

function makeCtx(overrides: Record<string, unknown> = {}) {
  return { jobId: "job-1", jobUserId: "user-1", usageLogId: "usage-1", shouldWatermark: false, ...overrides }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockGenerateMusic.mockResolvedValue("https://replicate.example.com/music.mp3")
  mocks.mockTextToAudio.mockResolvedValue("https://replicate.example.com/audio.mp3")
  mocks.mockGenerateSoundEffect.mockResolvedValue(Buffer.from("fake-sfx"))
  mocks.mockRunAudioIsolation.mockImplementation(async (input: { withProgress?: <T>(call: () => Promise<T>) => Promise<T> }) => {
    const call = async () => ({ isolated: { buffer: Buffer.from("isolated"), contentType: "audio/wav", extension: "wav" }, sentSec: 30, converted: false })
    return input.withProgress ? input.withProgress(call) : call()
  })
  mocks.mockDirectElevenLabsDialogue.mockResolvedValue({ audio: Buffer.from("fake-dialogue") })
  mocks.mockTranscribe.mockResolvedValue({ text: "Hello world", language: "en", segments: [] })
  mocks.mockExtractYouTubeAudio.mockResolvedValue("https://example.com/yt-audio.mp3")
  mocks.mockExtractYouTubeAudioWithMeta.mockResolvedValue({ url: "https://example.com/yt-audio.mp3", durationSeconds: 3564.2 })
  mocks.mockShouldSaveJobResult.mockResolvedValue(true)
  // Defaults for voice-changer video-mode deps (overridden per-test).
  mocks.mockUploadToR2.mockResolvedValue("https://r2.example.com/audio/job-1.mp3")
  mocks.mockUploadBufferToR2.mockResolvedValue("https://r2.example.com/audio/job-1.mp3")
  mocks.mockUploadFileToR2.mockResolvedValue("https://r2.example.com/video/job-1.mp4")
  mocks.mockExtractAudioTrack.mockResolvedValue({ audioPath: "/tmp/vc/audio.mp3", workDir: "/tmp/vc" })
  mocks.mockDirectVoiceChanger.mockResolvedValue(Buffer.from("revoiced-audio"))
  mocks.mockMergeVideoAudio.mockResolvedValue("/tmp/merged/out.mp4")
  // Realistic default: the media matches its extension (video files carry
  // video, .mp3 does not). Per-test overrides are how the lying-container
  // cases are exercised.
  mocks.mockProbeMediaStreams.mockImplementation(async (url: string) => ({
    hasVideo: /\.(mp4|webm|mov)(\?|$)/i.test(url),
    hasAudio: true,
  }))
  mocks.mockFsReadFile.mockResolvedValue(Buffer.from("source-audio"))
  // Pin the TTS branch. Ambient `backend/.env` must not decide which path the
  // suite exercises — see the note on the config import above.
  config.ELEVENLABS_API_KEY = "el_test"
  mocks.mockIsNodaroConnected.mockResolvedValue(false)
  mocks.mockShouldRunOnCloud.mockResolvedValue(false)
  mocks.mockCloudTextToSpeech.mockResolvedValue({ url: "https://cloud.nodaro.ai/a.mp3", cost: null })
  mocks.mockSafeFetch.mockResolvedValue({
    ok: true,
    status: 200,
    arrayBuffer: async () => new Uint8Array(Buffer.from("cloud-audio")).buffer,
  })
})

// `config` is a shared module singleton. Vitest isolates modules per file
// today, so a leaked mutation cannot reach another file — but that is a
// default nobody here chose, and an ambient value silently deciding a branch
// is precisely the bug this suite just caught. Restore it explicitly.
const originalElevenLabsKey = config.ELEVENLABS_API_KEY
afterEach(() => {
  config.ELEVENLABS_API_KEY = originalElevenLabsKey
})

/**
 * The keyless branch, which decides what a self-hoster sees.
 *
 * Order is the contract: local key wins, then the connection, then the SHARED
 * missing-key error. The last one is the reason this block exists — without it
 * an unconnected keyless install falls into the cloud path and reports
 * "nodaro.ai is not connected", telling the user to check a connection they
 * never set up instead of to add the key they meant to use.
 */
describe("text-to-speech provider selection (keyless self-host)", () => {
  const handler = audioAIHandlers["text-to-speech"]

  it("a local key wins — the connection is never consulted", async () => {
    config.ELEVENLABS_API_KEY = "el_test"
    mocks.mockIsNodaroConnected.mockResolvedValue(true)

    await handler(makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v3" }) as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalled()
    expect(mocks.mockCloudTextToSpeech).not.toHaveBeenCalled()
  })

  describe("the audio file (outputFormat)", () => {
    /** A WAV as the vendor returns it: a RIFF container with a WAVE tag. */
    const WAV = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WAVEfmt "), Buffer.alloc(8)])

    it("a known format rides to the vendor, and WAV bytes are stored as .wav / audio/wav", async () => {
      config.ELEVENLABS_API_KEY = "el_test"
      mocks.mockDirectElevenLabsTTS.mockResolvedValueOnce(WAV)

      await handler(makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v4", outputFormat: "wav_24000" }) as never, makeCtx())

      expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith("Hi", expect.any(String), "elevenlabs-v4", expect.objectContaining({ outputFormat: "wav_24000" }))
      expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(WAV, "audios/job-1.wav", "audio/wav", "user-1")
      // The job says which file it stored, so its library row records the WAV as one.
      expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
        expect.objectContaining({ extraOutputData: expect.objectContaining({ audioMimeType: "audio/wav" }) }),
      )
    })

    it("the bytes decide: a WAV asked for but answered as MP3 (a relay that predates the field) is stored as .mp3", async () => {
      config.ELEVENLABS_API_KEY = ""
      mocks.mockIsNodaroConnected.mockResolvedValue(true)

      await handler(makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v4", outputFormat: "wav_24000" }) as never, makeCtx())

      // The format was forwarded to the relay…
      expect(mocks.mockCloudTextToSpeech).toHaveBeenCalledWith("Hi", undefined, "elevenlabs-v4", expect.objectContaining({ outputFormat: "wav_24000" }))
      // …but what came back is not a WAV, so it is not labelled one — on the file or on the library row.
      expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(Buffer.from("cloud-audio"), "audios/job-1.mp3", "audio/mpeg", "user-1")
      expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
        expect.objectContaining({ extraOutputData: expect.objectContaining({ audioMimeType: "audio/mpeg" }) }),
      )
    })

    it("an unknown format in a stale payload keeps the plain request and the MP3 file", async () => {
      config.ELEVENLABS_API_KEY = "el_test"

      await handler(makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v4", outputFormat: "pcm_44100" }) as never, makeCtx())

      const options = mocks.mockDirectElevenLabsTTS.mock.calls[0]![3] as Record<string, unknown>
      expect("outputFormat" in options).toBe(false)
      expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(Buffer.from("fake-audio"), "audios/job-1.mp3", "audio/mpeg", "user-1")
    })

    it("without the field, nothing changes: no `outputFormat` in the vendor options, the MP3 file", async () => {
      config.ELEVENLABS_API_KEY = "el_test"

      await handler(makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v4" }) as never, makeCtx())

      const options = mocks.mockDirectElevenLabsTTS.mock.calls[0]![3] as Record<string, unknown>
      expect("outputFormat" in options).toBe(false)
      expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(Buffer.from("fake-audio"), "audios/job-1.mp3", "audio/mpeg", "user-1")
    })
  })

  it("no key + connected — generates on the cloud and stores the bytes locally", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)

    await handler(makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v3" }) as never, makeCtx())

    expect(mocks.mockCloudTextToSpeech).toHaveBeenCalled()
    expect(mocks.mockDirectElevenLabsTTS).not.toHaveBeenCalled()
    // The audio must land under the instance's own R2 key, so nothing
    // downstream learns it was generated elsewhere.
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(
      Buffer.from("cloud-audio"), "audios/job-1.mp3", "audio/mpeg", "user-1",
    )
    // The cloud paid the vendor; this install's cost is the relay credits — no provider cost recorded here.
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({ result: expect.objectContaining({ cost: null }) }),
    )
  })

  it("no key + NOT connected — the shared missing-key error, not 'nodaro.ai is not connected'", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(false)
  mocks.mockShouldRunOnCloud.mockResolvedValue(false)

    await expect(
      handler(makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v3" }) as never, makeCtx()),
    ).rejects.toMatchObject({ code: "provider_key_missing" })

    expect(mocks.mockCloudTextToSpeech).not.toHaveBeenCalled()
  })
})

describe("text-to-dialogue provider selection (keyless self-host)", () => {
  const handler = audioAIHandlers["text-to-dialogue"]
  const lines = [{ text: "Hi", voice: "Rachel" }, { text: "Hello", voice: "Daniel" }]

  it("a local key wins — direct API, options threaded, bytes to OUR R2 key", async () => {
    config.ELEVENLABS_API_KEY = "el_test"
    mocks.mockIsNodaroConnected.mockResolvedValue(true)

    await handler(makeJob("text-to-dialogue", { dialogue: lines, provider: "elevenlabs-dialogue", stability: 0.5, similarityBoost: 0.7, languageCode: "en", seed: 42, applyTextNormalization: "on" }) as never, makeCtx())

    expect(mocks.mockDirectElevenLabsDialogue).toHaveBeenCalledWith(
      lines,
      expect.objectContaining({ provider: "elevenlabs-dialogue", stability: 0.5, similarityBoost: 0.7, languageCode: "en", seed: 42, applyTextNormalization: "on" }),
    )
    expect(mocks.mockCreateCloudJob).not.toHaveBeenCalled()
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(
      Buffer.from("fake-dialogue"), "audios/job-1.mp3", "audio/mpeg", "user-1",
    )
    // finalize keeps the historical jobType (asset creation keys off it)
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: "generate-dialogue",
        result: expect.objectContaining({ providerUsed: "elevenlabs-direct" }),
      }),
    )
  })

  it("no key + connected — generates on the cloud and stores the bytes locally", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)

    await handler(makeJob("text-to-dialogue", { dialogue: lines, provider: "elevenlabs-dialogue" }) as never, makeCtx())

    // The model reaches a cloud that knows it (an older cloud strips the key and renders v3).
    expect(mocks.mockCreateCloudJob).toHaveBeenCalledWith(
      "/v1/text-to-dialogue", expect.objectContaining({ dialogue: lines, provider: "elevenlabs-dialogue" }),
    )
    expect(mocks.mockDirectElevenLabsDialogue).not.toHaveBeenCalled()
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(
      Buffer.from("cloud-audio"), "audios/job-1.mp3", "audio/mpeg", "user-1",
    )
    // The cloud paid the vendor; this install's cost is the relay credits — no provider cost recorded here.
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({ result: expect.objectContaining({ cost: null }) }),
    )
  })

  it("no key + NOT connected — the shared missing-key error", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(false)

    await expect(
      handler(makeJob("text-to-dialogue", { dialogue: lines }) as never, makeCtx()),
    ).rejects.toMatchObject({ code: "provider_key_missing" })

    expect(mocks.mockCreateCloudJob).not.toHaveBeenCalled()
    expect(mocks.mockDirectElevenLabsDialogue).not.toHaveBeenCalled()
  })

  it("writes the model's timings onto the job output as `transcript` (v4 and v3 dialogue alike), and nothing when the funnel returns none", async () => {
    config.ELEVENLABS_API_KEY = "el_test"
    const transcript = { version: 1, words: [{ text: "Hi", startMs: 0, endMs: 200, speaker: "Rachel" }], segments: [{ startMs: 0, endMs: 200, text: "Hi", speaker: "Rachel" }] }
    mocks.mockDirectElevenLabsDialogue.mockResolvedValueOnce({ audio: Buffer.from("fake-dialogue"), transcript })
    await handler(makeJob("text-to-dialogue", { dialogue: lines, provider: "elevenlabs-dialogue-v4" }) as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ extraOutputData: expect.objectContaining({ transcript }) }))

    mocks.mockFinalizeJobWithMedia.mockClear()
    mocks.mockFinalizeJobWithMedia.mockClear()
    mocks.mockDirectElevenLabsDialogue.mockResolvedValueOnce({ audio: Buffer.from("fake-dialogue"), transcript })
    await handler(makeJob("text-to-dialogue", { dialogue: lines, provider: "elevenlabs-dialogue" }) as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ extraOutputData: expect.objectContaining({ transcript }) }))

    // A malformed alignment leaves the funnel with audio and no transcript: the key stays absent.
    mocks.mockFinalizeJobWithMedia.mockClear()
    mocks.mockDirectElevenLabsDialogue.mockResolvedValueOnce({ audio: Buffer.from("fake-dialogue") })
    await handler(makeJob("text-to-dialogue", { dialogue: lines, provider: "elevenlabs-dialogue" }) as never, makeCtx())
    const call = mocks.mockFinalizeJobWithMedia.mock.calls[0]![0] as Record<string, unknown>
    expect("transcript" in ((call.extraOutputData ?? {}) as Record<string, unknown>)).toBe(false)
  })

  it("the cloud relay forwards the cloud's transcript, normalized", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    mocks.mockWaitForCloudJob.mockResolvedValueOnce({ output_data: { audioUrl: "https://cloud.nodaro.ai/dlg.mp3", transcript: { version: 1, words: [{ text: "Hi", startMs: 0, endMs: 100 }] } } })
    await handler(makeJob("text-to-dialogue", { dialogue: lines, provider: "elevenlabs-dialogue-v4" }) as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      extraOutputData: expect.objectContaining({ transcript: { version: 1, words: [{ text: "Hi", startMs: 0, endMs: 100 }] } }),
    }))
  })
})

describe("text-to-dialogue cloud relay — wordless transcript", () => {
  it("a cloud transcript with no words is no timings: the key stays absent", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    mocks.mockWaitForCloudJob.mockResolvedValueOnce({ output_data: { audioUrl: "https://cloud.nodaro.ai/dlg.mp3", transcript: { version: 1, words: [] } } })
    await audioAIHandlers["text-to-dialogue"]!(makeJob("text-to-dialogue", { dialogue: [{ text: "Hi", voice: "Rachel" }], provider: "elevenlabs-dialogue-v4" }) as never, makeCtx())
    const call = mocks.mockFinalizeJobWithMedia.mock.calls.at(-1)![0] as Record<string, unknown>
    expect("transcript" in ((call.extraOutputData ?? {}) as Record<string, unknown>)).toBe(false)
  })
})

describe("text-to-dialogue handler", () => {
  const handler = audioAIHandlers["text-to-dialogue"]

  it("records the dialogue's cost and the characters across its lines (direct API)", async () => {
    const dialogue = [{ text: "a".repeat(300), voice: "Rachel" }, { text: "b".repeat(200), voice: "George" }]
    const job = makeJob("text-to-dialogue", { dialogue })
    await handler(job as never, makeCtx())
    const { elevenlabsSpeechCostUsd } = await import("../../../lib/pricing/elevenlabs-speech-cost.js")
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({ cost: elevenlabsSpeechCostUsd("elevenlabs-dialogue", 500) }),
        extraOutputData: expect.objectContaining({ billedCharacters: 500 }),
      }),
    )
  })
})

describe("text-to-speech handler", () => {
  const handler = audioAIHandlers["text-to-speech"]

  it("withTimestamps on a model with timings → the timed funnel, transcript on the job output", async () => {
    config.ELEVENLABS_API_KEY = "el_test"
    await handler(makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v4", withTimestamps: true }) as never, makeCtx())
    expect(mocks.mockDirectElevenLabsTTSWithTimestamps).toHaveBeenCalled()
    expect(mocks.mockDirectElevenLabsTTS).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      extraOutputData: expect.objectContaining({ transcript: { version: 1, words: [{ text: "Hi", startMs: 0, endMs: 100 }] } }),
    }))
  })

  // Every speech model, each per ITS sheet (the only switch the handler reads):
  // a sheet that says `timestamps: true` takes the timed funnel and writes the
  // transcript; one that says false stays on the plain funnel with no key. The
  // list is not written by hand, so a new model or a re-measured sheet (the v4
  // Turbo probe) needs no edit here. The ElevenLabs models (the direct funnel); a Gemini model runs on KIE (below).
  it.each(ELEVENLABS_TTS_PROVIDERS)(
    "withTimestamps on %s → the funnel its sheet says: timed with a transcript, or plain with none",
    async (provider) => {
      config.ELEVENLABS_API_KEY = "el_test"
      await handler(makeJob("text-to-speech", { text: "Hi", provider, withTimestamps: true }) as never, makeCtx())
      const call = mocks.mockFinalizeJobWithMedia.mock.calls.at(-1)![0] as Record<string, unknown>
      if (ttsSupportsTimestamps(provider)) {
        expect(mocks.mockDirectElevenLabsTTSWithTimestamps).toHaveBeenCalled()
        expect(mocks.mockDirectElevenLabsTTS).not.toHaveBeenCalled()
        expect(call.extraOutputData).toEqual(expect.objectContaining({ transcript: { version: 1, words: [{ text: "Hi", startMs: 0, endMs: 100 }] } }))
      } else {
        expect(mocks.mockDirectElevenLabsTTSWithTimestamps).not.toHaveBeenCalled()
        expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalled()
        expect("transcript" in ((call.extraOutputData ?? {}) as Record<string, unknown>)).toBe(false)
      }
    },
  )

  it.each(ELEVENLABS_TTS_PROVIDERS)(
    "no flag → today's plain funnel on %s: no timed call, no transcript key",
    async (provider) => {
      config.ELEVENLABS_API_KEY = "el_test"
      await handler(makeJob("text-to-speech", { text: "Hi", provider }) as never, makeCtx())
      expect(mocks.mockDirectElevenLabsTTSWithTimestamps).not.toHaveBeenCalled()
      expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalled()
      const call = mocks.mockFinalizeJobWithMedia.mock.calls[0]![0] as Record<string, unknown>
      expect("transcript" in ((call.extraOutputData ?? {}) as Record<string, unknown>)).toBe(false)
    },
  )

  it("happy path: generates speech via directElevenLabsTTS, uploads, finalizes", async () => {
    const job = makeJob("text-to-speech", { text: "Hello world", provider: "elevenlabs-v3" })
    await handler(job as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      "Hello world", "Rachel", "elevenlabs-v3",
      expect.objectContaining({ allowDefaultVoiceFallback: false }),
    )
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(
      Buffer.from("fake-audio"), "audios/job-1.mp3", "audio/mpeg", "user-1",
    )
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: "text-to-speech",
        result: expect.objectContaining({ providerUsed: "elevenlabs-direct" }),
      }),
    )
  })

  // What the run cost the platform and the characters it sent (decided 2026-10-06):
  // recorded on every direct-API speech job. `cost` changes NO charge — the job is
  // not metered, so the commit stays the reserved tier (workers/shared.ts).
  it("records what the run cost the platform and the characters it sent (direct API)", async () => {
    mocks.mockStripAudioTags.mockImplementationOnce((t: string) => t.replace(/\[[^\]]+\]/g, "").replace(/\s{2,}/g, " ").trim())
    const text = "[whispers] " + "a".repeat(1000)
    const job = makeJob("text-to-speech", { text, provider: "elevenlabs-turbo" })
    await handler(job as never, makeCtx())
    const { elevenlabsSpeechCostUsd } = await import("../../../lib/pricing/elevenlabs-speech-cost.js")
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({ cost: elevenlabsSpeechCostUsd("elevenlabs-turbo", 1000) }),
        extraOutputData: expect.objectContaining({ billedCharacters: 1000 }),
      }),
    )
  })

  it("counts the text as sent on a tag-performing model (nothing stripped)", async () => {
    const text = "[whispers] " + "a".repeat(100)
    const job = makeJob("text-to-speech", { text, provider: "elevenlabs-v4" })
    await handler(job as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({ extraOutputData: expect.objectContaining({ billedCharacters: text.length }) }),
    )
  })

  it("passes the job's voiceType through, so a library voice on an MCP job never falls back to the default voice", async () => {
    const job = makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v3", voice: "Lib000Voice111Id2223", voiceType: "library", allowDefaultVoiceFallback: true })
    await handler(job as never, makeCtx())
    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      "Hi", "Lib000Voice111Id2223", "elevenlabs-v3",
      expect.objectContaining({ allowDefaultVoiceFallback: true, voiceType: "library" }),
    )
  })

  it("an MCP job with a library voice the provider no longer has fails with the provider's not-found error", async () => {
    mocks.mockDirectElevenLabsTTS.mockRejectedValueOnce(new Error('Voice "Lib000Voice111Id2223" was not found. It may have been removed from the Voice Library or deleted from your saved voices. Pick a different voice and try again.'))
    const job = makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v3", voice: "Lib000Voice111Id2223", voiceType: "library", allowDefaultVoiceFallback: true })
    await expect(handler(job as never, makeCtx())).rejects.toThrow(/was not found. It may have been removed/)
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })

  it("uses custom voice and options", async () => {
    const job = makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v3", voice: "Daniel", stability: 0.5, speed: 1.2, languageCode: "en-US" })
    await handler(job as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      "Hi", "Daniel", "elevenlabs-v3",
      expect.objectContaining({ stability: 0.5, speed: 1.2, languageCode: "en-US" }),
    )
  })

  it("resolves an omitted voice to the first allowed-gender voice, not Rachel (B4c)", async () => {
    // Open the surface gate (config snapshots process.env once at import, so
    // mutate the live field) + lock to male-only, then reset the memo.
    const prevEdition = config.EDITION
    config.EDITION = "business"
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male"] } })
    __resetSurfaceProfileCacheForTests()
    try {
      const job = makeJob("text-to-speech", { text: "hello", provider: "elevenlabs-v3" }) // no voice
      await handler(job as never, makeCtx())
      expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
        "hello", "Adam", "elevenlabs-v3", expect.anything(),
      )
    } finally {
      config.EDITION = prevEdition
      delete process.env.NODARO_SURFACE_PROFILE
      __resetSurfaceProfileCacheForTests()
    }
  })

  it("returns early when finalize signals not-ok (cancelled)", async () => {
    mocks.mockFinalizeJobWithMedia.mockResolvedValueOnce({ ok: false })
    const job = makeJob("text-to-speech", { text: "cancel", provider: "elevenlabs-v3" })
    await handler(job as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  // Regression guard for the KIE→direct migration: a premade, KIE-accepted
  // voice used to route turbo/multilingual through KIE's TTS proxy
  // (`useDirectApi` was false). Now every provider goes direct regardless of
  // voice/voiceType.
  it("elevenlabs-turbo with a premade voice routes direct (not KIE) with turbo model mapping", async () => {
    const job = makeJob("text-to-speech", { text: "Hello", provider: "elevenlabs-turbo", voice: "Rachel", voiceType: "premade" })
    await handler(job as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      "Hello", "Rachel", "elevenlabs-turbo",
      expect.objectContaining({ allowDefaultVoiceFallback: false }),
    )
    // Non-v3 → tags stripped before hitting the provider.
    expect(mocks.mockStripAudioTags).toHaveBeenCalledWith("Hello")
  })

  it("elevenlabs-multilingual with a premade voice routes direct (not KIE)", async () => {
    const job = makeJob("text-to-speech", { text: "Bonjour", provider: "elevenlabs-multilingual", voice: "Sarah", voiceType: "premade" })
    await handler(job as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      "Bonjour", "Sarah", "elevenlabs-multilingual",
      expect.objectContaining({ allowDefaultVoiceFallback: false }),
    )
    expect(mocks.mockStripAudioTags).toHaveBeenCalledWith("Bonjour")
  })

  // The funnel runs these as turbo (tts-models.ts), so they must be stripped like turbo —
  // not read through the dialogue model's own sheet, which keeps tags.
  it.each(["elevenlabs", "elevenlabs-dialogue", "not-a-model", "constructor"])(
    "provider %s runs as turbo: tags are stripped",
    async (provider) => {
      const job = makeJob("text-to-speech", { text: "Hello [whispers]", provider, voice: "Rachel", voiceType: "premade" })
      await handler(job as never, makeCtx())
      expect(mocks.mockStripAudioTags).toHaveBeenCalledWith("Hello [whispers]")
    },
  )

  it("elevenlabs-v4 routes direct as v4 and keeps its tags (it performs them)", async () => {
    const job = makeJob("text-to-speech", { text: "Hello [whispers]", provider: "elevenlabs-v4", voice: "Rachel", voiceType: "premade" })
    await handler(job as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      "Hello [whispers]", "Rachel", "elevenlabs-v4",
      expect.objectContaining({ allowDefaultVoiceFallback: false }),
    )
    expect(mocks.mockStripAudioTags).not.toHaveBeenCalled()
  })

  it("elevenlabs-v4-turbo routes direct as itself and keeps its tags (it performs them)", async () => {
    const job = makeJob("text-to-speech", { text: "Hello [whispers]", provider: "elevenlabs-v4-turbo", voice: "Rachel", voiceType: "premade" })
    await handler(job as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      "Hello [whispers]", "Rachel", "elevenlabs-v4-turbo",
      expect.objectContaining({ allowDefaultVoiceFallback: false }),
    )
    expect(mocks.mockStripAudioTags).not.toHaveBeenCalled()
  })

  it("defaults an absent provider to the default speech model, ElevenLabs v4 (direct), tags NOT stripped", async () => {
    const job = makeJob("text-to-speech", { text: "no provider given [whispers]" })
    await handler(job as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      "no provider given [whispers]", "Rachel", "elevenlabs-v4",
      expect.objectContaining({ allowDefaultVoiceFallback: false }),
    )
    expect(mocks.mockStripAudioTags).not.toHaveBeenCalled()
  })

  // Same omitted-provider rule as the REST route (one function): over the default
  // model's cap an absent provider runs on turbo, never on a model that cannot take it.
  it("runs an absent provider on turbo when the text is over the default model's cap", async () => {
    const long = "a".repeat(12000)
    const job = makeJob("text-to-speech", { text: long })
    await handler(job as never, makeCtx())

    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
      expect.anything(), "Rachel", "elevenlabs-turbo",
      expect.objectContaining({ allowDefaultVoiceFallback: false }),
    )
    expect(mocks.mockStripAudioTags).toHaveBeenCalledWith(long)
  })

  // Reconcile consideration: the direct call is synchronous — it never calls
  // makeOnTaskCreated/markProviderCallStart, so TTS jobs never persist
  // provider_kind/provider_call_started_at and stay invisible to the
  // reconcile cron (which only scans rows with a non-null
  // provider_call_started_at). See lib/reconcile/cron.ts.
  it("does not persist provider_kind / provider_call_started_at (no reconcile wiring)", async () => {
    const job = makeJob("text-to-speech", { text: "sync call", provider: "elevenlabs-turbo" })
    await handler(job as never, makeCtx())
    expect(mocks.mockUpdate).not.toHaveBeenCalled()
  })

  it("forwards previousText / nextText to the funnel as options — on every model; the funnel decides whether they are sent", async () => {
    for (const provider of ["elevenlabs-v4", "elevenlabs-v3"]) {
      mocks.mockDirectElevenLabsTTS.mockClear()
      const job = makeJob("text-to-speech", { text: "Middle.", provider, previousText: "Before.", nextText: "After." })
      await handler(job as never, makeCtx())
      expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
        "Middle.", "Rachel", provider,
        expect.objectContaining({ previousText: "Before.", nextText: "After." }),
      )
    }
  })

  it("strips [audio tags] from the neighbours exactly as from the text, by the model's sheet", async () => {
    mocks.mockStripAudioTags.mockImplementation((text: string) => text.replace(/\[[^\]]+\]/g, "").trim())
    try {
      const job = makeJob("text-to-speech", { text: "[sighs] Middle.", provider: "elevenlabs-turbo", previousText: "[laughs] Before.", nextText: "After. [pause]" })
      await handler(job as never, makeCtx())
      expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
        "Middle.", "Rachel", "elevenlabs-turbo",
        expect.objectContaining({ previousText: "Before.", nextText: "After." }),
      )
      mocks.mockDirectElevenLabsTTS.mockClear()
      const v4 = makeJob("text-to-speech", { text: "[sighs] Middle.", provider: "elevenlabs-v4", previousText: "[laughs] Before." })
      await handler(v4 as never, makeCtx())
      expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalledWith(
        "[sighs] Middle.", "Rachel", "elevenlabs-v4",
        expect.objectContaining({ previousText: "[laughs] Before." }),
      )
    } finally {
      mocks.mockStripAudioTags.mockImplementation((text: string) => text)
    }
  })

  it("the keyless relay carries the pair to the cloud route", async () => {
    // The mechanics of the file's own relay cases: `config` is the live import the handler
    // reads, so setting the key empty routes to the cloud.
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)

    const job = makeJob("text-to-speech", { text: "Middle.", provider: "elevenlabs-v4", previousText: "Before.", nextText: "After." })
    await handler(job as never, makeCtx())

    expect(mocks.mockCloudTextToSpeech).toHaveBeenCalledWith(
      "Middle.", undefined, "elevenlabs-v4",
      expect.objectContaining({ previousText: "Before.", nextText: "After." }),
    )
    expect(mocks.mockDirectElevenLabsTTS).not.toHaveBeenCalled()
  })
})

describe("generate-music handler", () => {
  const handler = audioAIHandlers["generate-music"]

  it("happy path: generates music, uploads, saves, commits", async () => {
    const job = makeJob("generate-music", { prompt: "epic orchestral" })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateMusic).toHaveBeenCalledWith("epic orchestral", undefined, undefined, undefined, undefined, undefined)
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://replicate.example.com/music.mp3", "job-1", "audio", "user-1")
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("passes custom duration and lyrics", async () => {
    const job = makeJob("generate-music", { prompt: "rock", duration: 30, lyrics: "yeah!" })
    await handler(job as never, makeCtx())
    expect(mocks.mockGenerateMusic).toHaveBeenCalledWith("rock", undefined, 30, undefined, "yeah!", undefined)
  })
})

describe("text-to-audio handler", () => {
  const handler = audioAIHandlers["text-to-audio"]

  it("no provider → the default engine (elevenlabs-sfx), direct, never the KIE proxy or Replicate", async () => {
    const job = makeJob("text-to-audio", { prompt: "rain sounds" })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateSoundEffect).toHaveBeenCalledWith("rain sounds", {
      duration: undefined,
      loop: undefined,
      promptInfluence: undefined,
    })
    expect(mocks.mockTextToAudio).not.toHaveBeenCalled()
    expect(mocks.mockKieAudioProvider).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: "text-to-audio",
        result: expect.objectContaining({ providerUsed: "elevenlabs-sfx" }),
      }),
    )
  })

  it("elevenlabs-sfx: passes duration/loop/promptInfluence and stores the returned bytes on R2 as mp3", async () => {
    mocks.mockGenerateSoundEffect.mockResolvedValueOnce(Buffer.from("boom"))
    const job = makeJob("text-to-audio", { prompt: "explosion", provider: "elevenlabs-sfx", duration: 5, loop: true, promptInfluence: 0.8 })
    await handler(job as never, makeCtx())

    expect(mocks.mockGenerateSoundEffect).toHaveBeenCalledWith("explosion", { duration: 5, loop: true, promptInfluence: 0.8 })
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(Buffer.from("boom"), "audios/job-1.mp3", "audio/mpeg", "user-1")
    expect(mocks.mockUploadToR2).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: "job-1", jobType: "text-to-audio", mediaUrl: "https://r2.example.com/audio/job-1.mp3" }),
    )
    expect(mocks.mockTextToAudio).not.toHaveBeenCalled()
  })

  it("a provider failure propagates untouched (the worker's failure writer owns the message + refund)", async () => {
    const providerErr = Object.assign(new Error("Sound effect generation failed. Please try again or contact support if the issue persists."), { internalDetails: "[sound-generation 500] boom" })
    mocks.mockGenerateSoundEffect.mockRejectedValueOnce(providerErr)
    const job = makeJob("text-to-audio", { prompt: "x", provider: "elevenlabs-sfx" })
    await expect(handler(job as never, makeCtx())).rejects.toBe(providerErr)
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })

  it("an R2 upload failure after delivery is a post-processing error (no refund)", async () => {
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(new Error("R2 down"))
    const job = makeJob("text-to-audio", { prompt: "x", provider: "elevenlabs-sfx" })
    const err = await handler(job as never, makeCtx()).catch((e: unknown) => e)
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("keyless + connected → replays the job on the cloud and stores the cloud's audio locally", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockShouldRunOnCloud.mockResolvedValueOnce(true)
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({ audioUrl: "https://cloud.nodaro.ai/sfx.mp3" })
    const job = makeJob("text-to-audio", { prompt: "rain", duration: 8, usageLogId: "usage-1" })
    await handler(job as never, makeCtx())

    expect(mocks.mockShouldRunOnCloud).toHaveBeenCalledWith("")
    expect(mocks.mockRunJobOnCloud).toHaveBeenCalledWith(
      "text-to-audio",
      expect.objectContaining({ jobId: "job-1", prompt: "rain", duration: 8, provider: "elevenlabs-sfx" }),
      expect.any(Function),
    )
    expect(mocks.mockGenerateSoundEffect).not.toHaveBeenCalled()
    expect(mocks.mockSafeFetch).toHaveBeenCalledWith("https://cloud.nodaro.ai/sfx.mp3")
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(Buffer.from("cloud-audio"), "audios/job-1.mp3", "audio/mpeg", "user-1")
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })

  it("a cloud answer with no audio fails loudly instead of completing empty", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockShouldRunOnCloud.mockResolvedValueOnce(true)
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({})
    const job = makeJob("text-to-audio", { prompt: "rain" })
    await expect(handler(job as never, makeCtx())).rejects.toThrow(/no sound effect audio/)
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })

  it("keyless + not connected → the direct funnel runs and owns the missing-key error", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockShouldRunOnCloud.mockResolvedValueOnce(false)
    const job = makeJob("text-to-audio", { prompt: "rain" })
    await handler(job as never, makeCtx())
    expect(mocks.mockRunJobOnCloud).not.toHaveBeenCalled()
    expect(mocks.mockGenerateSoundEffect).toHaveBeenCalled()
  })

  it("a stale orchestrator payload naming the retired Replicate engine keeps its own path", async () => {
    const job = makeJob("text-to-audio", { prompt: "rain", provider: "tangoflux", duration: 4 })
    await handler(job as never, makeCtx())
    expect(mocks.mockTextToAudio).toHaveBeenCalledWith("rain", "tangoflux", 4)
    expect(mocks.mockGenerateSoundEffect).not.toHaveBeenCalled()
  })

  it("returns early when finalize signals not-ok (cancelled)", async () => {
    mocks.mockFinalizeJobWithMedia.mockResolvedValueOnce({ ok: false })
    const job = makeJob("text-to-audio", { prompt: "cancel" })
    await handler(job as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })
})

describe("transcribe handler", () => {
  const handler = audioAIHandlers["transcribe"]

  it("happy path: transcribes audio", async () => {
    const job = makeJob("transcribe", { audioUrl: "https://example.com/audio.mp3" })
    await handler(job as never, makeCtx())

    expect(mocks.mockTranscribe).toHaveBeenCalledWith("https://example.com/audio.mp3", undefined, undefined, { diarize: undefined, tagAudioEvents: undefined, onTaskCreated: expect.any(Function) })
    // transcribe outputs text/segments — keeps direct markJobCompleted (not via finalize).
    // It also carries the normalized Transcript on `output_data.json` (the new json handle).
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({
        text: "Hello world",
        language: "en",
        segments: [],
        json: expect.objectContaining({ version: 1, words: expect.any(Array) }),
      }),
    }))
  })

  it("passes language parameter", async () => {
    const job = makeJob("transcribe", { audioUrl: "https://example.com/audio.mp3", language: "fr" })
    await handler(job as never, makeCtx())
    expect(mocks.mockTranscribe).toHaveBeenCalledWith("https://example.com/audio.mp3", undefined, "fr", { diarize: undefined, tagAudioEvents: undefined, onTaskCreated: expect.any(Function) })
  })

  it("a link to a video's page has its sound extracted first, under the confirmation the route put in the job", async () => {
    const confirmationId = "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e01"
    const job = makeJob("transcribe", { audioUrl: "https://www.youtube.com/watch?v=abc", confirmationId })
    await handler(job as never, makeCtx())
    expect(mocks.mockExtractYouTubeAudio).toHaveBeenCalledWith("https://www.youtube.com/watch?v=abc", { userId: "user-1", confirmationId, lane: "route", requestId: "job-1", via: null, appId: null, authorizationId: null })
  })

  it("a file on a host whose name merely contains a platform's is transcribed as it is", async () => {
    const job = makeJob("transcribe", { audioUrl: "https://dropbox.com/s/abc/talk.mp3" })
    await handler(job as never, makeCtx())
    expect(mocks.mockExtractYouTubeAudio).not.toHaveBeenCalled()
    expect(gate.downloadAudioToR2).not.toHaveBeenCalled()
    expect(mocks.mockTranscribe).toHaveBeenCalledWith("https://dropbox.com/s/abc/talk.mp3", undefined, undefined, { diarize: undefined, tagAudioEvents: undefined, onTaskCreated: expect.any(Function) })
  })

  it("another platform's page is fetched by the worker's audio download under the same rights, then transcribed", async () => {
    const confirmationId = "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e01"
    const page = "https://www.tiktok.com/@someone/video/123"
    const job = makeJob("transcribe", { audioUrl: page, confirmationId })
    await handler(job as never, makeCtx())
    expect(mocks.mockExtractYouTubeAudio).not.toHaveBeenCalled()
    expect(gate.downloadAudioToR2).toHaveBeenCalledWith(page, { userId: "user-1", confirmationId, lane: "route", requestId: "job-1", via: null, appId: null, authorizationId: null }, { scratchJobId: "job-1" })
    expect(mocks.mockTranscribe).toHaveBeenCalledWith("https://r2.example.com/scratch/cover-src.mp3", undefined, undefined, expect.anything())
  })
})

// Nemotron 3.5 Transcribe (2026-11-12): the translation and the measured length
// reach transcribe(); what KIE billed is recorded (the commit stays the reserved
// tier); KIE's truncated flag is kept on the result.
describe("transcribe handler — Nemotron 3.5 Transcribe", () => {
  const handler = audioAIHandlers["transcribe"]

  it("passes the translation and the measured length, records KIE's cost and keeps the truncated flag", async () => {
    mocks.mockTranscribe.mockResolvedValueOnce({ text: "Hello.", language: "en", json: { version: 1, language: "en", words: [] }, cost: 0.0025, truncated: true, billedDurationSec: 100 })
    const job = makeJob("transcribe", { audioUrl: "https://example.com/es.mp3", provider: "nemotron-3-5-transcribe", targetLanguage: "en", duration_seconds: 100, bucketKey: "nemotron-3-5-transcribe:2m" })
    await handler(job as never, makeCtx())
    expect(mocks.mockTranscribe).toHaveBeenCalledWith(
      "https://example.com/es.mp3",
      "nemotron-3-5-transcribe",
      undefined,
      expect.objectContaining({ targetLanguage: "en", durationSec: 100, onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({ text: "Hello.", language: "en", truncated: true }),
      provider_cost: 0.0025,
    }))
    // KIE's minutes are the held minutes: the reserved tier, one commit.
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledTimes(1)
    expect(settle.commitJobCreditsAtActualPrice).not.toHaveBeenCalled()
  })

  it("charges for the minutes KIE decoded when they are not the held ones — one commit, up or down", async () => {
    mocks.mockTranscribe.mockResolvedValueOnce({ text: "Hi", language: "unknown", json: { version: 1, words: [] }, cost: 0.0045, billedDurationSec: 180 })
    const job = makeJob("transcribe", { audioUrl: "https://example.com/a.mp3", provider: "nemotron-3-5-transcribe", duration_seconds: 60, bucketKey: "nemotron-3-5-transcribe:1m" })
    await handler(job as never, makeCtx())
    expect(settle.commitJobCreditsAtActualPrice).toHaveBeenCalledTimes(1)
    expect(settle.commitJobCreditsAtActualPrice).toHaveBeenCalledWith(expect.anything(), "job-1", "nemotron-3-5-transcribe:3m")
    expect(mocks.mockCommitJobCredits).not.toHaveBeenCalled()
  })

  it.each(["whisper", "incredibly-fast-whisper"])(
    "%s (Replicate): records what Replicate billed, and its commit is unchanged (the reservation, not metered)",
    async (engine) => {
      mocks.mockTranscribe.mockResolvedValueOnce({ text: "Hi", language: "en", segments: [], cost: 0.01 })
      const job = makeJob("transcribe", { audioUrl: "https://example.com/a.mp3", provider: engine })
      await handler(job as never, makeCtx())
      const fields = mocks.mockMarkJobCompleted.mock.calls.at(-1)![1] as Record<string, unknown>
      expect(fields.provider_cost).toBe(0.01)
      // The same three arguments as before: usage log, job, the cost — no `metered`,
      // so commitJobCredits commits the reserved tier.
      expect(mocks.mockCommitJobCredits).toHaveBeenCalledTimes(1)
      expect(mocks.mockCommitJobCredits.mock.calls[0]).toEqual([expect.anything(), "job-1", 0.01])
      expect(settle.commitJobCreditsAtActualPrice).not.toHaveBeenCalled()
    },
  )

  it("records no provider_cost for an engine that reports none (Scribe)", async () => {
    mocks.mockTranscribe.mockResolvedValueOnce({ text: "Hi", language: "en", segments: [] })
    const job = makeJob("transcribe", { audioUrl: "https://example.com/a.mp3", provider: "elevenlabs-stt" })
    await handler(job as never, makeCtx())
    const fields = mocks.mockMarkJobCompleted.mock.calls.at(-1)![1] as Record<string, unknown>
    expect(fields).not.toHaveProperty("provider_cost")
  })

  it("resolves its local key to KIE's", async () => {
    mocks.mockShouldRunOnCloud.mockResolvedValue(false)
    const job = makeJob("transcribe", { audioUrl: "https://example.com/a.mp3", provider: "nemotron-3-5-transcribe" })
    await handler(job as never, makeCtx())
    expect(mocks.mockShouldRunOnCloud).toHaveBeenCalledWith(config.KIE_API_KEY)
  })
})

// ---------------------------------------------------------------------------
// Transcribe cloud ladder (#761) — the TTS ladder's sibling. On a keyless
// connected install the payload replays on the cloud; a keyed install never
// reaches it; keyless-unconnected keeps the local path's own honest error.
// ---------------------------------------------------------------------------
describe("transcribe cloud ladder (#761)", () => {
  const handler = audioAIHandlers["transcribe"]

  it("keyless + connected: replays the payload on the cloud and persists its output verbatim", async () => {
    mocks.mockShouldRunOnCloud.mockResolvedValue(true)
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({
      text: "cloud transcript",
      language: "en",
      segments: [{ start: 0, end: 1, text: "cloud transcript" }],
    })
    const job = makeJob("transcribe", { audioUrl: "https://example.com/audio.mp3", provider: "elevenlabs-stt" })
    await handler(job as never, makeCtx())

    expect(mocks.mockRunJobOnCloud).toHaveBeenCalledWith(
      "transcribe",
      expect.objectContaining({ audioUrl: "https://example.com/audio.mp3", provider: "elevenlabs-stt" }),
      expect.any(Function),
    )
    expect(mocks.mockTranscribe).not.toHaveBeenCalled()
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({ text: "cloud transcript", language: "en" }),
    }))
  })

  it("keyed install never reaches the cloud — byte-identical local path", async () => {
    // shouldRunOnCloud is the single gate; the handler passes it the key for
    // the CHOSEN provider so a keyed install resolves false.
    mocks.mockShouldRunOnCloud.mockResolvedValue(false)
    const job = makeJob("transcribe", { audioUrl: "https://example.com/audio.mp3" })
    await handler(job as never, makeCtx())
    expect(mocks.mockRunJobOnCloud).not.toHaveBeenCalled()
    expect(mocks.mockTranscribe).toHaveBeenCalled()
  })

  it("an empty cloud result fails loudly instead of completing with no text", async () => {
    mocks.mockShouldRunOnCloud.mockResolvedValue(true)
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({})
    const job = makeJob("transcribe", { audioUrl: "https://example.com/audio.mp3" })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("no transcription")
    expect(mocks.mockMarkJobCompleted).not.toHaveBeenCalled()
  })

  it("resolves the key per PROVIDER: whisper lanes gate on the Replicate token", async () => {
    mocks.mockShouldRunOnCloud.mockResolvedValue(false)
    const job = makeJob("transcribe", { audioUrl: "https://example.com/a.mp3", provider: "whisper" })
    await handler(job as never, makeCtx())
    // The gate received the REPLICATE token slot (empty in tests), not ElevenLabs'.
    expect(mocks.mockShouldRunOnCloud).toHaveBeenCalledWith(config.REPLICATE_API_TOKEN)
  })
})

describe("extract-youtube-audio handler", () => {
  const handler = audioAIHandlers["extract-youtube-audio"]

  it("happy path: extracts audio from YouTube URL", async () => {
    const job = makeJob("extract-youtube-audio", { youtubeUrl: "https://youtube.com/watch?v=abc" })
    await handler(job as never, makeCtx())

    // The import rights ride along: the job's owner, the confirmation its route put in the job data.
    expect(mocks.mockExtractYouTubeAudioWithMeta).toHaveBeenCalledWith(
      "https://youtube.com/watch?v=abc",
      { userId: "user-1", confirmationId: null, lane: "route", requestId: "job-1", via: null, appId: null, authorizationId: null },
      // The audio is the job's result: stored at the job's own slot, charged to its owner.
      { deliverFor: { jobId: "job-1", userId: "user-1" } },
    )
  })

  it("passes the confirmation the route put in the job data to the extractor, which spends it at the fetch under the job's id", async () => {
    const job = makeJob("extract-youtube-audio", { youtubeUrl: "https://youtube.com/watch?v=abc", confirmationId: "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e01" })
    await handler(job as never, makeCtx())
    expect(mocks.mockExtractYouTubeAudioWithMeta).toHaveBeenCalledWith("https://youtube.com/watch?v=abc", {
      userId: "user-1",
      confirmationId: "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e01",
      lane: "route",
      requestId: "job-1",
      via: null,
      appId: null,
      authorizationId: null,
    }, { deliverFor: { jobId: "job-1", userId: "user-1" } })
    // extract-youtube-audio outputs raw audioUrl — keeps direct markJobCompleted (not via finalize).
    // The length rides beside it so the caller can record it ON the node.
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: { audioUrl: "https://example.com/yt-audio.mp3", durationSeconds: 3564.2 },
    }))
  })

  it("omits durationSeconds entirely when the probe produced none (never a null/undefined key)", async () => {
    mocks.mockExtractYouTubeAudioWithMeta.mockResolvedValueOnce({ url: "https://example.com/yt-audio.mp3" })
    const job = makeJob("extract-youtube-audio", { youtubeUrl: "https://youtube.com/watch?v=abc" })
    await handler(job as never, makeCtx())

    const payload = mocks.mockMarkJobCompleted.mock.calls.at(-1)![1] as { output_data: Record<string, unknown> }
    expect(payload.output_data).toEqual({ audioUrl: "https://example.com/yt-audio.mp3" })
    expect("durationSeconds" in payload.output_data).toBe(false)
  })
})

describe("audio-isolation handler", () => {
  const handler = audioAIHandlers["audio-isolation"]

  it("happy path: isolates on ElevenLabs' own API, stores the file in the type it came back in, records the length sent at the list rate", async () => {
    const job = makeJob("audio-isolation", { audioUrl: "https://example.com/song.mp3", audioIsolationUnits: 3 })
    await handler(job as never, makeCtx())

    expect(mocks.mockRunAudioIsolation).toHaveBeenCalledWith(expect.objectContaining({ audioUrl: "https://example.com/song.mp3", heldUnits: 3 }))
    expect(mocks.mockUploadBufferToR2).toHaveBeenCalledWith(Buffer.from("isolated"), "audios/job-1.wav", "audio/wav", "user-1")
    const finalized = mocks.mockFinalizeJobWithMedia.mock.calls.at(-1)![0] as { jobType: string; result: Record<string, unknown> }
    expect(finalized.jobType).toBe("audio-isolation")
    // The 30 s sent at the list rate (lib/pricing); not metered, so the commit is the hold.
    expect(finalized.result).toEqual({ url: "https://r2.example.com/audio/job-1.mp3", cost: elevenlabsIsolationCostUsd(30), providerUsed: "elevenlabs-direct" })
    expect(elevenlabsIsolationCostUsd(30)).toBeGreaterThan(0)
    expect("meteredCost" in finalized.result).toBe(false)
  })

  it("a job queued without units (before this change) runs with no held-units check", async () => {
    const job = makeJob("audio-isolation", { audioUrl: "https://example.com/song.mp3" })
    await handler(job as never, makeCtx())
    expect(mocks.mockRunAudioIsolation.mock.calls.at(-1)![0]).not.toHaveProperty("heldUnits")
  })

  it("returns early when finalize signals not-ok (cancelled)", async () => {
    mocks.mockFinalizeJobWithMedia.mockResolvedValueOnce({ ok: false })
    const job = makeJob("audio-isolation", { audioUrl: "https://example.com/song.mp3", audioIsolationUnits: 1 })
    await handler(job as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalled()
  })
})

describe("dubbing handler — modes, parking, post-hoc cap", () => {
  const handler = audioAIHandlers["dubbing"]
  // The deployment's own storage (lib/own-storage-url.ts reads it from the env).
  const OWN_STORAGE = "https://cdn.nodaro.test"
  const originalPublicUrl = process.env.R2_PUBLIC_URL
  beforeEach(() => {
    process.env.R2_PUBLIC_URL = OWN_STORAGE
  })
  afterEach(() => {
    if (originalPublicUrl === undefined) delete process.env.R2_PUBLIC_URL
    else process.env.R2_PUBLIC_URL = originalPublicUrl
  })

  it("audio upload: classified audio mode, real mime, delivered as mp3", async () => {
    const job = makeJob("dubbing", { audioUrl: "https://example.com/in.mp3", targetLanguage: "es", probedDurationSec: 60 })
    await handler(job as never, makeCtx())
    // The file is fetched once and held to the minutes paid; the service gets those bytes, never the link.
    expect(mocks.mockPrepareDubbingUpload).toHaveBeenCalledWith(
      "https://example.com/in.mp3",
      "audio",
      { probedDurationSec: 60, startTime: undefined, endTime: undefined },
    )
    expect(mocks.mockStartDubbing).toHaveBeenCalledWith(
      { bytes: Buffer.from("dub-source"), mime: "audio/mpeg", ext: "mp3" },
      "es",
      expect.anything(),
      expect.anything(),
    )
    // Route probed it (probedDurationSec set) → NO post-hoc status probe.
    expect(mocks.mockPollDubbingStatus).not.toHaveBeenCalled()
    expect(mocks.mockDownloadDubbedMedia).toHaveBeenCalledWith("dub-id", "es", false, "https://example.com/in.mp3")
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      // What the dub cost is recorded: one minute on the dubbing API.
      expect.objectContaining({ jobType: "text-to-audio", result: expect.objectContaining({ providerUsed: "elevenlabs-dubbing", cost: 0.5 }) }),
    )
  })

  it("a language added to a project dub joins that project: no dub is started anew", async () => {
    const job = makeJob("dubbing", {
      audioUrl: "https://example.com/in.mp3",
      targetLanguage: "es",
      probedDurationSec: 61,
      projectTaskId: "project:p1",
      dubbingModelId: "elevenlabs-dubbing-v2",
    })
    await handler(job as never, makeCtx())
    expect(mocks.mockStartDubbing).not.toHaveBeenCalled()
    // Nothing is uploaded again, so the file is not fetched.
    expect(mocks.mockPrepareDubbingUpload).not.toHaveBeenCalled()
    expect(mocks.mockStartDubbingProjectLanguage).toHaveBeenCalledWith(
      "project:p1",
      "es",
      undefined,
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    // The id handed back names the language: it is the one polled and delivered.
    expect(mocks.mockWaitForDubbing.mock.calls[0]?.[0]).toBe("project:p1:l9")
    expect(mocks.mockDownloadDubbedMedia).toHaveBeenCalledWith("project:p1:l9", "es", false, "https://example.com/in.mp3")
    // A language on the project API costs that API's rate: two started minutes.
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ result: expect.objectContaining({ cost: 4.4 }) }))
  })

  it("a language the project holds and no job delivers is delivered, not made again", async () => {
    const job = makeJob("dubbing", {
      videoUrl: "https://example.com/clip.mp4",
      targetLanguage: "es",
      probedDurationSec: 61,
      projectTaskId: "project:p1",
      adoptLanguageId: "l_held",
    })
    await handler(job as never, makeCtx())
    expect(mocks.mockStartDubbingProjectLanguage).toHaveBeenCalledWith("project:p1", "es", "l_held", expect.anything())
    expect(mocks.mockStartDubbing).not.toHaveBeenCalled()
  })

  it("video upload: video mode end-to-end — real mime up, .mp4 down, video delivery with sidecar", async () => {
    const job = makeJob("dubbing", { videoUrl: "https://example.com/clip.mp4", targetLanguage: "fr", probedDurationSec: 90 })
    await handler(job as never, makeCtx({ shouldWatermark: true }))
    expect(mocks.mockStartDubbing).toHaveBeenCalledWith(
      { bytes: Buffer.from("dub-source"), mime: "video/mp4", ext: "mp4" },
      "fr",
      expect.anything(),
      expect.anything(),
    )
    expect(mocks.mockDownloadDubbedMedia).toHaveBeenCalledWith("dub-id", "fr", true, "https://example.com/clip.mp4")
    // Video delivery: nodaro watermark honours ctx, sidecar + thumbnail ride output_data.
    // stringContaining: path.join is backslashed on Windows checkouts.
    expect(mocks.mockWatermarkLocalVideoAndUpload).toHaveBeenCalledWith(expect.stringContaining("dubbed.mp4"), "job-1", "user-1", true)
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", {
      output_data: expect.objectContaining({
        videoUrl: "https://r2.example.com/video/job-1.mp4",
        audioUrl: "https://r2.example.com/audio/job-1.mp3",
        thumbnailUrl: "https://r2.example.com/thumb.png",
      }),
      // What the dub cost the platform: two started minutes on the dubbing API.
      provider_cost: 1,
    })
    expect(mocks.mockCommitJobCredits).toHaveBeenCalled()
    expect(mocks.mockCreateAssetFromJob).toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })

  it("sourceUrl: mode + duration come from ElevenLabs' own probe; video content_type → video mode", async () => {
    mocks.mockPollDubbingStatus.mockResolvedValueOnce({
      dubbing_id: "dub-id", status: "dubbing",
      media_metadata: { content_type: "video/mp4", duration: 120 },
    })
    const job = makeJob("dubbing", { sourceUrl: "https://youtube.com/watch?v=x", targetLanguage: "de" })
    await handler(job as never, makeCtx())
    expect(mocks.mockStartDubbing).toHaveBeenCalledWith(
      { sourceUrl: "https://youtube.com/watch?v=x" },
      "de",
      expect.anything(),
      expect.anything(),
    )
    expect(mocks.mockDownloadDubbedMedia).toHaveBeenCalledWith("dub-id", "de", true, undefined)
  })

  it("sourceUrl: the service's own length a hair past the 30-minute cap (1800.03 s) is the cap's, and the dub proceeds; 1800.06 s fails before the long wait", async () => {
    mocks.mockPollDubbingStatus.mockResolvedValueOnce({
      dubbing_id: "dub-id", status: "dubbing",
      media_metadata: { content_type: "video/mp4", duration: 1800.03 },
    })
    await handler(makeJob("dubbing", { sourceUrl: "https://youtube.com/watch?v=x", targetLanguage: "de" }) as never, makeCtx())
    expect(mocks.mockWaitForDubbing).toHaveBeenCalled()
    expect(mocks.mockDownloadDubbedMedia).toHaveBeenCalledWith("dub-id", "de", true, undefined)

    mocks.mockWaitForDubbing.mockClear()
    mocks.mockPollDubbingStatus.mockResolvedValueOnce({
      dubbing_id: "dub-id", status: "dubbing",
      media_metadata: { content_type: "video/mp4", duration: 1800.06 },
    })
    await expect(handler(makeJob("dubbing", { sourceUrl: "https://youtube.com/watch?v=x", targetLanguage: "de" }) as never, makeCtx()))
      .rejects.toThrow(/maximum is 30 minutes/)
    expect(mocks.mockWaitForDubbing).not.toHaveBeenCalled()
  })

  it("sourceUrl: an import of someone else's link — read again and its confirmation spent right before the service is asked", async () => {
    const confirmationId = "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e01"
    const job = makeJob("dubbing", { sourceUrl: "https://youtube.com/watch?v=x", targetLanguage: "de", confirmationId, importVia: "api" })
    await handler(job as never, makeCtx())
    const rights = { userId: "user-1", confirmationId, lane: "route", requestId: "job-1", via: "api", appId: null, authorizationId: null }
    expect(gate.requireImportAllowed).toHaveBeenCalledWith("https://youtube.com/watch?v=x", rights)
    expect(gate.spendImportConfirmation).toHaveBeenCalledWith("https://youtube.com/watch?v=x", rights)
    expect(gate.requireImportAllowed.mock.invocationCallOrder[0]).toBeLessThan(gate.spendImportConfirmation.mock.invocationCallOrder[0]!)
    expect(gate.spendImportConfirmation.mock.invocationCallOrder[0]).toBeLessThan(mocks.mockStartDubbing.mock.invocationCallOrder[0]!)
  })

  it("sourceUrl: a refusal by the gate asks the service nothing", async () => {
    gate.requireImportAllowed.mockRejectedValueOnce(Object.assign(new Error("This link can't be imported here."), { code: "import_source_disabled" }))
    const job = makeJob("dubbing", { sourceUrl: "https://youtube.com/watch?v=x", targetLanguage: "de" })
    await expect(handler(job as never, makeCtx())).rejects.toMatchObject({ code: "import_source_disabled" })
    expect(gate.spendImportConfirmation).not.toHaveBeenCalled()
    expect(mocks.mockStartDubbing).not.toHaveBeenCalled()
  })

  it("any link the service would fetch is held to the gate: any page, a direct file, a platform's page that ends like a file", async () => {
    const links = [
      "https://example.com/talks/keynote",
      "https://files.example.com/talk.mp4",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ.mp4",
    ]
    for (const sourceUrl of links) {
      await handler(makeJob("dubbing", { sourceUrl, targetLanguage: "de" }) as never, makeCtx())
    }
    expect(gate.requireImportAllowed.mock.calls.map((c) => c[0])).toEqual(links)
    expect(gate.spendImportConfirmation.mock.calls.map((c) => c[0])).toEqual(links)
  })

  it("a run's dub spends under the request the run named for the node, so every iteration of a repeated node is one request", async () => {
    const data = { sourceUrl: "https://example.com/talks/keynote", targetLanguage: "de", importLane: "run", importRequestId: "exec-1:n1" }
    await handler(makeJob("dubbing", data) as never, makeCtx({ jobId: "job-1" }))
    await handler(makeJob("dubbing", data) as never, makeCtx({ jobId: "job-2" }))
    for (const call of gate.spendImportConfirmation.mock.calls) expect(call[1]).toMatchObject({ requestId: "exec-1:n1", lane: "run" })
    expect(gate.spendImportConfirmation).toHaveBeenCalledTimes(2)
  })

  it("a file of our own storage, and an upload, are not someone else's link: no gate", async () => {
    await handler(makeJob("dubbing", { sourceUrl: `${OWN_STORAGE}/uploads/clip-without-an-ending`, targetLanguage: "de" }) as never, makeCtx())
    await handler(makeJob("dubbing", { audioUrl: "https://example.com/in.mp3", targetLanguage: "es", probedDurationSec: 60 }) as never, makeCtx())
    expect(gate.requireImportAllowed).not.toHaveBeenCalled()
    expect(gate.spendImportConfirmation).not.toHaveBeenCalled()
    expect(mocks.mockStartDubbing).toHaveBeenCalledTimes(2)
  })

  it("a job a run queued records its import as the run's", async () => {
    await handler(makeJob("dubbing", { sourceUrl: "https://example.com/talks/keynote", targetLanguage: "de", importLane: "run" }) as never, makeCtx())
    expect(gate.requireImportAllowed).toHaveBeenCalledWith("https://example.com/talks/keynote", expect.objectContaining({ lane: "run" }))
    expect(gate.spendImportConfirmation).toHaveBeenCalledWith("https://example.com/talks/keynote", expect.objectContaining({ lane: "run" }))
  })

  it("a dub into Hebrew of a link is refused before the gate: no confirmation is spent on a dub that cannot start", async () => {
    const job = makeJob("dubbing", { sourceUrl: "https://www.youtube.com/watch?v=abc", targetLanguage: "he" })
    const err = await handler(job as never, makeCtx()).then(() => null, (e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect((err as Error).message).toMatch(/uploaded audio or video file/)
    expect(gate.requireImportAllowed).not.toHaveBeenCalled()
    expect(gate.spendImportConfirmation).not.toHaveBeenCalled()
    expect(mocks.mockStartDubbing).not.toHaveBeenCalled()
  })

  it("a link two URL parsers would read differently is never handed on: the same failure on every attempt, nothing asked", async () => {
    const job = makeJob("dubbing", { sourceUrl: "https://www.youtube.com\\@10.0.0.1/watch?v=abc", targetLanguage: "de" })
    const err = await handler(job as never, makeCtx()).then(() => null, (e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(gate.requireImportAllowed).not.toHaveBeenCalled()
    expect(mocks.mockStartDubbing).not.toHaveBeenCalled()
  })

  it("sourceUrl race: an EMPTY early probe is corrected by the FINAL status's media_metadata (video not delivered as .mp3)", async () => {
    // ElevenLabs hadn't fetched the link yet at the post-start poll — no
    // media_metadata. The final "dubbed" status carries it; the worker must
    // re-derive the mode there, like the reconcile lane does.
    mocks.mockPollDubbingStatus.mockResolvedValueOnce({ dubbing_id: "dub-id", status: "dubbing" })
    mocks.mockWaitForDubbing.mockResolvedValueOnce({
      dubbing_id: "dub-id", status: "dubbed",
      media_metadata: { content_type: "video/mp4", duration: 90 },
    })
    const job = makeJob("dubbing", { sourceUrl: "https://youtube.com/watch?v=y", targetLanguage: "es" })
    await handler(job as never, makeCtx())
    expect(mocks.mockDownloadDubbedMedia).toHaveBeenCalledWith("dub-id", "es", true, undefined)
    expect(mocks.mockWatermarkLocalVideoAndUpload).toHaveBeenCalled()
  })

  it("post-hoc cap: an un-probeable span past 30 min fails fast BEFORE polling (never strands the envelope)", async () => {
    mocks.mockPollDubbingStatus.mockResolvedValueOnce({
      dubbing_id: "dub-id", status: "dubbing",
      media_metadata: { content_type: "audio/mpeg", duration: 2400 },
    })
    const job = makeJob("dubbing", { sourceUrl: "https://youtube.com/watch?v=long", targetLanguage: "es" })
    const err = await handler(job as never, makeCtx()).then(() => null, (e: unknown) => e)
    expect((err as Error).message).toMatch(/maximum is 30 minutes/)
    // Fails now and is refunded: a retry would start another dub the service bills.
    expect(isDeterministicJobError(err)).toBe(true)
    expect(mocks.mockWaitForDubbing).not.toHaveBeenCalled()
  })

  it("an upload whose file plays past its hold is refused before the service is asked", async () => {
    mocks.mockPrepareDubbingUpload.mockRejectedValueOnce(new DeterministicJobError(DUBBING_LONGER_THAN_PRICED_MESSAGE))
    const job = makeJob("dubbing", { videoUrl: "https://example.com/clip.mp4", targetLanguage: "fr", probedDurationSec: 60 })
    const err = await handler(job as never, makeCtx()).then(() => null, (e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(mocks.mockStartDubbing).not.toHaveBeenCalled()
  })

  it("a measured link the service reads longer than its hold fails before the long wait", async () => {
    mocks.mockPollDubbingStatus.mockResolvedValueOnce({
      dubbing_id: "dub-id", status: "dubbing",
      media_metadata: { content_type: "video/mp4", duration: 400 },
    })
    const job = makeJob("dubbing", { sourceUrl: "https://example.com/talk.mp4", targetLanguage: "de", probedDurationSec: 60 })
    const err = await handler(job as never, makeCtx()).then(() => null, (e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect((err as Error).message).toBe(DUBBING_LONGER_THAN_PRICED_MESSAGE)
    expect(mocks.mockWaitForDubbing).not.toHaveBeenCalled()
    expect(mocks.mockDownloadDubbedMedia).not.toHaveBeenCalled()
  })

  it("…and when the early poll had no length yet, the final status's length is held to it: nothing is delivered", async () => {
    mocks.mockPollDubbingStatus.mockResolvedValueOnce({ dubbing_id: "dub-id", status: "dubbing" })
    mocks.mockWaitForDubbing.mockResolvedValueOnce({
      dubbing_id: "dub-id", status: "dubbed",
      media_metadata: { content_type: "video/mp4", duration: 400 },
    })
    const job = makeJob("dubbing", { sourceUrl: "https://example.com/talk.mp4", targetLanguage: "de", probedDurationSec: 60 })
    const err = await handler(job as never, makeCtx()).then(() => null, (e: unknown) => e)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(mocks.mockDownloadDubbedMedia).not.toHaveBeenCalled()
  })

  it("a measured link the service reads within its hold (a hair past the minute) is delivered", async () => {
    mocks.mockPollDubbingStatus.mockResolvedValueOnce({
      dubbing_id: "dub-id", status: "dubbing",
      media_metadata: { content_type: "video/mp4", duration: 60.5 },
    })
    const job = makeJob("dubbing", { sourceUrl: "https://example.com/talk.mp4", targetLanguage: "de", probedDurationSec: 59.9 })
    await handler(job as never, makeCtx())
    expect(mocks.mockDownloadDubbedMedia).toHaveBeenCalledWith("dub-id", "de", true, undefined)
  })

  it("parks (returns without finalize) when the projected wait exceeds the worker budget", async () => {
    mocks.mockStartDubbing.mockResolvedValueOnce({ dubbingId: "dub-id", expectedDurationSec: 900 })
    const job = makeJob("dubbing", { audioUrl: "https://example.com/in.mp3", targetLanguage: "es", probedDurationSec: 1500 })
    await handler(job as never, makeCtx())
    expect(mocks.mockWaitForDubbing).not.toHaveBeenCalled()
    expect(mocks.mockDownloadDubbedMedia).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })

  it("parks on inline-budget timeout (still dubbing) instead of fail+refund while ElevenLabs bills", async () => {
    mocks.mockWaitForDubbing.mockResolvedValueOnce({ dubbing_id: "dub-id", status: "dubbing" })
    const job = makeJob("dubbing", { audioUrl: "https://example.com/in.mp3", targetLanguage: "es", probedDurationSec: 60 })
    await handler(job as never, makeCtx())
    expect(mocks.mockDownloadDubbedMedia).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).not.toHaveBeenCalled()
  })
})

describe("voice-design handler", () => {
  const handler = audioAIHandlers["voice-design"]

  it("marks provider_call_started_at with elevenlabs-sync before upstream call (Phase 5.1)", async () => {
    mocks.mockDesignVoice.mockResolvedValueOnce({ audioBuffer: Buffer.from("fake"), generatedVoiceId: "v-1" })
    const job = makeJob("voice-design", { text: "hello", voiceDescription: "warm narrator" })
    await handler(job as never, makeCtx())

    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_kind: "elevenlabs-sync",
        provider_call_started_at: expect.any(String),
      }),
    )
    expect(mocks.mockEq).toHaveBeenCalledWith("id", "job-1")
  })
})

describe("forced-alignment handler", () => {
  const handler = audioAIHandlers["forced-alignment"]

  // Every test here starts from an AUDIO source with empty queues: the global
  // `vi.clearAllMocks()` clears calls only, never a queued `…Once` value, so a
  // value one test queued and did not consume would answer the next test.
  // Video tests opt in with `mockProbeMediaStreams.mockResolvedValueOnce`.
  beforeEach(() => {
    mocks.mockProbeMediaStreams.mockReset().mockResolvedValue({ hasVideo: false, hasAudio: true })
    mocks.mockForcedAlignment.mockReset().mockResolvedValue({ alignment: [] })
    mocks.mockForcedAlignmentFromBuffer.mockReset().mockResolvedValue({ alignment: [] })
    mocks.mockExtractAudioTrack.mockReset().mockResolvedValue({ audioPath: "/tmp/vc/audio.mp3", workDir: "/tmp/vc" })
    mocks.mockFsReadFile.mockReset().mockResolvedValue(Buffer.from("source-audio"))
  })

  it("marks provider_call_started_at with elevenlabs-sync before upstream call (Phase 5.1)", async () => {
    mocks.mockForcedAlignment.mockResolvedValueOnce({ alignment: [{ text: "hi", start: 0, end: 1 }] })
    const job = makeJob("forced-alignment", { audioUrl: "https://example.com/audio.mp3", transcript: "hi" })
    await handler(job as never, makeCtx())

    // Proven audio branch (both branches stamp, so the stamp alone says nothing).
    expect(mocks.mockForcedAlignment).toHaveBeenCalledWith("https://example.com/audio.mp3", "hi")
    expect(mocks.mockExtractAudioTrack).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_kind: "elevenlabs-sync",
        provider_call_started_at: expect.any(String),
      }),
    )
  })

  it("a silent video fails deterministically with alignment wording, before the provider", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: true, hasAudio: false })
    mocks.mockExtractAudioTrack.mockRejectedValueOnce(new NoAudioTrackError())
    const err = await handler(
      makeJob("forced-alignment", { audioUrl: "https://example.com/silent.mp4", transcript: "hi" }) as never,
      makeCtx(),
    ).then(() => undefined, (e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe(
      "This video has no audio track to align. Use a clip with speech, or pass the audio directly.",
    )
    expect((err as Error).message).not.toMatch(/revoice/i)
    // Final now (failed + refunded, no BullMQ retries) — and pre-provider, so refunded.
    expect(isDeterministicJobError(err)).toBe(true)
    expect(isPostProcessingError(err)).toBe(false)
    expect(mocks.mockForcedAlignmentFromBuffer).not.toHaveBeenCalled()
    expect(mocks.mockForcedAlignment).not.toHaveBeenCalled()
    expect(mocks.mockMarkJobCompleted).not.toHaveBeenCalled()
  })

  it("any other extraction failure passes through unchanged (still retryable)", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: true, hasAudio: true })
    mocks.mockExtractAudioTrack.mockRejectedValueOnce(new Error("download failed (503)"))
    const err = await handler(
      makeJob("forced-alignment", { audioUrl: "https://example.com/clip.mp4", transcript: "hi" }) as never,
      makeCtx(),
    ).then(() => undefined, (e: unknown) => e)
    expect((err as Error).message).toBe("download failed (503)")
    expect(isDeterministicJobError(err)).toBe(false)
  })

  it("a keyless install fails on the missing key before probing, downloading or demuxing", async () => {
    config.ELEVENLABS_API_KEY = ""
    await expect(
      handler(makeJob("forced-alignment", { audioUrl: "https://example.com/clip.mp4", transcript: "hi" }) as never, makeCtx()),
    ).rejects.toThrow(/ELEVENLABS_API_KEY/)
    expect(mocks.mockProbeMediaStreams).not.toHaveBeenCalled()
    expect(mocks.mockExtractAudioTrack).not.toHaveBeenCalled()
    expect(mocks.mockFsReadFile).not.toHaveBeenCalled()
    expect(mocks.mockForcedAlignment).not.toHaveBeenCalled()
    expect(mocks.mockForcedAlignmentFromBuffer).not.toHaveBeenCalled()
    expect(mocks.mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ provider_kind: "elevenlabs-sync" }))
  })

  it("extracts audio from a video source and aligns the extracted track", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: true, hasAudio: true })
    mocks.mockExtractAudioTrack.mockResolvedValueOnce({ audioPath: "/tmp/fa/audio.mp3", workDir: "/tmp/fa" })
    mocks.mockFsReadFile.mockResolvedValueOnce(Buffer.from("mp3"))
    mocks.mockForcedAlignmentFromBuffer.mockResolvedValueOnce({ alignment: [{ word: "hi", start: 0, end: 0.4 }] })
    await handler(makeJob("forced-alignment", { audioUrl: "https://example.com/clip.mp4", transcript: "hi" }) as never, makeCtx())
    expect(mocks.mockExtractAudioTrack).toHaveBeenCalledWith("https://example.com/clip.mp4")
    expect(mocks.mockForcedAlignmentFromBuffer).toHaveBeenCalledWith(Buffer.from("mp3"), "hi")
    expect(mocks.mockForcedAlignment).not.toHaveBeenCalled()
    expect(mocks.mockCleanupWorkDir).toHaveBeenCalledWith("/tmp/fa")
  })

  it("an audio source goes straight to the URL path", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: false, hasAudio: true })
    mocks.mockForcedAlignment.mockResolvedValueOnce({ alignment: [] })
    await handler(makeJob("forced-alignment", { audioUrl: "https://example.com/a.mp3", transcript: "hi" }) as never, makeCtx())
    expect(mocks.mockExtractAudioTrack).not.toHaveBeenCalled()
  })

  it("cleans up the work dir when alignment throws", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: true, hasAudio: true })
    mocks.mockExtractAudioTrack.mockResolvedValueOnce({ audioPath: "/tmp/fb/audio.mp3", workDir: "/tmp/fb" })
    mocks.mockFsReadFile.mockResolvedValueOnce(Buffer.from("mp3"))
    mocks.mockForcedAlignmentFromBuffer.mockRejectedValueOnce(new Error("422"))
    await expect(handler(makeJob("forced-alignment", { audioUrl: "https://e.com/c.mp4", transcript: "hi" }) as never, makeCtx())).rejects.toThrow("422")
    expect(mocks.mockCleanupWorkDir).toHaveBeenCalledWith("/tmp/fb")
  })
})

// ---------------------------------------------------------------------------
// Refund-correctness: POST-provider upload failures must tag a
// PostProcessingError so the worker never refunds work the provider billed:
// recoverable rows are left `processing` for reconcile (self-heal branch),
// the rest skip the refund. PRE-provider (input-side) failures must stay
// plain so the worker REFUNDS. `isPostProcessingError` is the exact
// predicate both the self-heal branch and refundJobCredits use.
// ---------------------------------------------------------------------------

/** Run `fn`, return the thrown error (fails the test if nothing throws). */
async function captureThrow(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn()
  } catch (err) {
    return err
  }
  throw new Error("expected handler to throw, but it resolved")
}

describe("revenue-leak: post-provider upload failure → PostProcessingError (refund SKIPPED)", () => {
  // Each case: provider succeeds (we are billed), then the result upload throws
  // a RAW (non-PostProcessing) error. The handler must re-tag it so the refund
  // guard skips. Without the runPostProcessing wrap, the raw error propagates
  // unchanged and the user is wrongly refunded → revenue leak.
  const rawUploadError = () => new Error("R2 PutObject failed: connection reset")

  it("text-to-speech (direct ElevenLabs API, uploadBufferToR2)", async () => {
    // Every TTS request (v3/turbo/multilingual, any voice type) now goes
    // through directElevenLabsTTS — the provider already returned the audio
    // buffer, so a failed upload must be tagged post-provider.
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("text-to-speech", { text: "hi", provider: "elevenlabs-turbo", voice: "custom-uuid", voiceType: "custom" })
    const err = await captureThrow(() => audioAIHandlers["text-to-speech"](job as never, makeCtx()))
    expect(mocks.mockDirectElevenLabsTTS).toHaveBeenCalled() // provider was billed
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("generate-music (uploadToR2)", async () => {
    mocks.mockUploadToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("generate-music", { prompt: "epic" })
    const err = await captureThrow(() => audioAIHandlers["generate-music"](job as never, makeCtx()))
    expect(mocks.mockGenerateMusic).toHaveBeenCalled()
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("text-to-audio (uploadBufferToR2)", async () => {
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("text-to-audio", { prompt: "rain" })
    const err = await captureThrow(() => audioAIHandlers["text-to-audio"](job as never, makeCtx()))
    expect(mocks.mockGenerateSoundEffect).toHaveBeenCalled()
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("audio-isolation (uploadBufferToR2)", async () => {
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("audio-isolation", { audioUrl: "https://example.com/song.mp3", audioIsolationUnits: 3 })
    const err = await captureThrow(() => audioAIHandlers["audio-isolation"](job as never, makeCtx()))
    expect(mocks.mockRunAudioIsolation).toHaveBeenCalled()
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("text-to-dialogue (direct ElevenLabs API, uploadBufferToR2)", async () => {
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("text-to-dialogue", { dialogue: [{ text: "hi", voice: "Rachel" }] })
    const err = await captureThrow(() => audioAIHandlers["text-to-dialogue"](job as never, makeCtx()))
    expect(mocks.mockDirectElevenLabsDialogue).toHaveBeenCalled()
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("dubbing (uploadBufferToR2)", async () => {
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("dubbing", { audioUrl: "https://example.com/in.mp3", targetLanguage: "es" })
    const err = await captureThrow(() => audioAIHandlers["dubbing"](job as never, makeCtx()))
    expect(mocks.mockDownloadDubbedMedia).toHaveBeenCalled() // provider delivered
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("voice-remix (uploadBufferToR2)", async () => {
    mocks.mockRemixVoice.mockResolvedValueOnce(Buffer.from("remixed"))
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("voice-remix", { text: "hi", voiceDescription: "warm" })
    const err = await captureThrow(() => audioAIHandlers["voice-remix"](job as never, makeCtx()))
    expect(mocks.mockRemixVoice).toHaveBeenCalled()
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("voice-design (uploadBufferToR2)", async () => {
    mocks.mockDesignVoice.mockResolvedValueOnce({ audioBuffer: Buffer.from("fake"), generatedVoiceId: "v-1" })
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("voice-design", { text: "hi", voiceDescription: "warm" })
    const err = await captureThrow(() => audioAIHandlers["voice-design"](job as never, makeCtx()))
    expect(mocks.mockDesignVoice).toHaveBeenCalled()
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("voice-changer audio mode (uploadBufferToR2)", async () => {
    mocks.mockDirectVoiceChanger.mockResolvedValueOnce(Buffer.from("revoiced"))
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("voice-changer", { audioUrl: "https://example.com/in.mp3", voiceId: "v-1" })
    const err = await captureThrow(() => audioAIHandlers["voice-changer"](job as never, makeCtx()))
    expect(mocks.mockDirectVoiceChanger).toHaveBeenCalled() // provider delivered
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("voice-changer video mode: revoiced-audio upload (uploadBufferToR2) is post-provider", async () => {
    // extractAudioTrack (input) + directVoiceChanger (provider) succeed; the
    // upload of the PROVIDER OUTPUT throws → must be tagged.
    mocks.mockUploadBufferToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1" })
    const err = await captureThrow(() => audioAIHandlers["voice-changer"](job as never, makeCtx()))
    expect(mocks.mockDirectVoiceChanger).toHaveBeenCalled() // provider delivered
    expect(isPostProcessingError(err)).toBe(true)
  })

  it("voice-changer video mode: merged-video upload (uploadFileToR2) is post-provider", async () => {
    // Everything through merge succeeds; the final merged-file upload throws.
    mocks.mockUploadFileToR2.mockRejectedValueOnce(rawUploadError())
    const job = makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1" })
    const err = await captureThrow(() => audioAIHandlers["voice-changer"](job as never, makeCtx()))
    expect(mocks.mockMergeVideoAudio).toHaveBeenCalled()
    expect(isPostProcessingError(err)).toBe(true)
  })
})

describe("safe-direction: PRE-provider (input-side) failure → plain error (refund HAPPENS)", () => {
  it("voice-changer video mode: extractAudioTrack (input download) failure is NOT tagged", async () => {
    // extractAudioTrack downloads + demuxes the user's INPUT video BEFORE the
    // provider call. A failure here means the provider was NEVER billed — the
    // user is owed a refund, so the error MUST stay un-tagged.
    mocks.mockExtractAudioTrack.mockRejectedValueOnce(new Error("Failed to download: https://example.com/in.mp4"))
    const job = makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1" })
    const err = await captureThrow(() => audioAIHandlers["voice-changer"](job as never, makeCtx()))
    expect(mocks.mockDirectVoiceChanger).not.toHaveBeenCalled() // provider never reached
    expect(isPostProcessingError(err)).toBe(false) // → refund HAPPENS
  })

  it("voice-changer video mode: reading the extracted INPUT audio failure is NOT tagged", async () => {
    // fs.readFile reads the demuxed INPUT audio, still before the provider call.
    mocks.mockFsReadFile.mockRejectedValueOnce(new Error("EACCES: permission denied"))
    const job = makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1" })
    const err = await captureThrow(() => audioAIHandlers["voice-changer"](job as never, makeCtx()))
    expect(mocks.mockDirectVoiceChanger).not.toHaveBeenCalled()
    expect(isPostProcessingError(err)).toBe(false)
  })

  it("transcribe: social-video input audio extraction failure is NOT tagged", async () => {
    // extractYouTubeAudio here is PRE-provider input prep (the STT provider
    // can't consume a youtube page URL). Failure → provider never billed → refund.
    mocks.mockExtractYouTubeAudio.mockRejectedValueOnce(new Error("yt-dlp failed"))
    const job = makeJob("transcribe", { audioUrl: "https://youtube.com/watch?v=abc" })
    const err = await captureThrow(() => audioAIHandlers["transcribe"](job as never, makeCtx()))
    expect(mocks.mockTranscribe).not.toHaveBeenCalled() // provider never reached
    expect(isPostProcessingError(err)).toBe(false)
    // The extraction is an import of a link: it carries the job's import rights.
    expect(mocks.mockExtractYouTubeAudio).toHaveBeenCalledWith("https://youtube.com/watch?v=abc", { userId: "user-1", confirmationId: null, lane: "route", requestId: "job-1", via: null, appId: null, authorizationId: null })
  })
})

// ---------------------------------------------------------------------------
// voice-changer: THE MEDIA DECIDES THE MODE, never the input slot.
// ---------------------------------------------------------------------------
//
// 2026-08-30: an audio-only M4A uploaded as `.mp4` (video/mp4) was wired into
// the video input. The demux + paid speech-to-speech pass succeeded, then the
// remux died at `-map 0:v` — three retries, no refund, no output. The slot,
// extension and MIME all lied; the streams don't. Probe them and route on
// what is actually there.

describe("voice-changer: the media decides the mode, never the input slot", () => {
  it("video slot + audio-only media → revoices, completes as AUDIO, never remuxes", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: false, hasAudio: true })
    const src = "https://cdn.example.com/uploads/videos/consultation.mp4"
    const job = makeJob("voice-changer", { videoUrl: src, voiceId: "v-1" })
    await audioAIHandlers["voice-changer"](job as never, makeCtx())
    expect(mocks.mockProbeMediaStreams).toHaveBeenCalledWith(src)
    expect(mocks.mockExtractAudioTrack).toHaveBeenCalledWith(src)
    expect(mocks.mockDirectVoiceChanger).toHaveBeenCalled()
    expect(mocks.mockMergeVideoAudio).not.toHaveBeenCalled()
    expect(mocks.mockMarkJobCompleted).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      jobId: "job-1",
      mediaUrl: "https://r2.example.com/audio/job-1.mp3",
      extraOutputData: expect.objectContaining({ sourceHasVideo: false }),
    }))
  })

  it("probe failure fails OPEN — the video path (remux) still runs on the slot's word", async () => {
    mocks.mockProbeMediaStreams.mockRejectedValueOnce(new Error("ffprobe hiccup"))
    const job = makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1" })
    await audioAIHandlers["voice-changer"](job as never, makeCtx())
    expect(mocks.mockMergeVideoAudio).toHaveBeenCalled()
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({ videoUrl: "https://r2.example.com/video/job-1.mp4" }),
    }))
  })

  it("audio slot + a VIDEO file → demuxes first (the STS provider never sees a video container); output is audio", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: true, hasAudio: true })
    const src = "https://example.com/actually-a-video.mp4"
    const job = makeJob("voice-changer", { audioUrl: src, voiceId: "v-1" })
    await audioAIHandlers["voice-changer"](job as never, makeCtx())
    expect(mocks.mockExtractAudioTrack).toHaveBeenCalledWith(src)
    expect(mocks.mockDirectVoiceChanger).toHaveBeenCalled()
    expect(mocks.mockVoiceChangerFromUrl).not.toHaveBeenCalled()
    expect(mocks.mockMergeVideoAudio).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      mediaUrl: "https://r2.example.com/audio/job-1.mp3",
      extraOutputData: expect.objectContaining({ sourceHasVideo: true }),
    }))
  })

  it("audio slot + plain audio → the audio path: fetched once, its length read, those exact bytes sent", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: false, hasAudio: true })
    const job = makeJob("voice-changer", { audioUrl: "https://example.com/in.mp3", voiceId: "v-1" })
    await audioAIHandlers["voice-changer"](job as never, makeCtx())
    expect(vc.fetchVoiceChangerAudio).toHaveBeenCalledWith("https://example.com/in.mp3", undefined)
    expect(mocks.mockDirectVoiceChanger).toHaveBeenCalledWith(Buffer.from("fetched-audio"), "v-1", expect.anything())
    expect(mocks.mockVoiceChangerFromUrl).not.toHaveBeenCalled()
    expect(mocks.mockExtractAudioTrack).not.toHaveBeenCalled()
    expect(mocks.mockMergeVideoAudio).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// voice-changer: never sends audio the price did not see (decided 2026-11-22).
// ---------------------------------------------------------------------------
//
// The run was priced on the length read at the caller's link before anything
// was held, and holds `voiceChangerUnits` of the per-10-second row. The worker
// reads the length again from the very audio it sends — the track a video's
// demux wrote, or the audio file it fetched once — and refuses audio that would
// cost more than the hold (or runs past 5 minutes) before the provider is asked.

describe("voice-changer: the audio sent is held to the length it was priced on", () => {
  it("video mode: the extracted track is checked against the units held before it is read or sent", async () => {
    const job = makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1", voiceChangerUnits: 3 })
    await audioAIHandlers["voice-changer"](job as never, makeCtx())
    expect(vc.checkExtractedVoiceChangerAudio).toHaveBeenCalledWith("/tmp/vc/audio.mp3", 3)
    const checked = vc.checkExtractedVoiceChangerAudio.mock.invocationCallOrder[0]!
    expect(checked).toBeLessThan(mocks.mockFsReadFile.mock.invocationCallOrder[0]!)
    expect(checked).toBeLessThan(mocks.mockDirectVoiceChanger.mock.invocationCallOrder[0]!)
    expect(mocks.mockMergeVideoAudio).toHaveBeenCalled()
  })

  it("video mode: an extracted track longer than the hold is refused, final, the provider never asked, the work dir removed", async () => {
    vc.checkExtractedVoiceChangerAudio.mockRejectedValueOnce(new DeterministicJobError("The audio is longer than when the run was priced (31 s, priced for up to 30 s)."))
    const job = makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1", voiceChangerUnits: 3 })
    const err = await captureThrow(() => audioAIHandlers["voice-changer"](job as never, makeCtx()))
    expect(isDeterministicJobError(err)).toBe(true)
    expect(mocks.mockDirectVoiceChanger).not.toHaveBeenCalled()
    expect(mocks.mockMergeVideoAudio).not.toHaveBeenCalled()
    expect(mocks.mockCleanupWorkDir).toHaveBeenCalledWith("/tmp/vc")
    expect(isPostProcessingError(err)).toBe(false) // → refund HAPPENS
  })

  it("audio mode: the held units reach the fetch's check; a refusal there asks nothing of the provider", async () => {
    vc.fetchVoiceChangerAudio.mockRejectedValueOnce(new DeterministicJobError("The audio is 6 min long. Voice Changer takes audio up to 5 minutes: split or trim it to 5 minutes or less first."))
    const job = makeJob("voice-changer", { audioUrl: "https://example.com/in.mp3", voiceId: "v-1", voiceChangerUnits: 2 })
    const err = await captureThrow(() => audioAIHandlers["voice-changer"](job as never, makeCtx()))
    expect(vc.fetchVoiceChangerAudio).toHaveBeenCalledWith("https://example.com/in.mp3", 2)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(mocks.mockDirectVoiceChanger).not.toHaveBeenCalled()
    expect(mocks.mockUploadBufferToR2).not.toHaveBeenCalled()
  })

  it("a job queued before units existed (or the film pipeline's) is checked with no units: held to the 5-minute cap alone", async () => {
    await audioAIHandlers["voice-changer"](makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1" }) as never, makeCtx())
    expect(vc.checkExtractedVoiceChangerAudio).toHaveBeenCalledWith("/tmp/vc/audio.mp3", undefined)
    await audioAIHandlers["voice-changer"](makeJob("voice-changer", { audioUrl: "https://example.com/in.mp3", voiceId: "v-1", voiceChangerUnits: "3" }) as never, makeCtx())
    expect(vc.fetchVoiceChangerAudio).toHaveBeenCalledWith("https://example.com/in.mp3", undefined)
  })
})

// What a Voice Changer run cost is recorded (`provider_cost`), from the length
// it sent at the vendor's rate — for a run priced by its audio's length only.
describe("voice-changer: a run priced by its audio's length records what it cost", () => {
  it("audio mode: the length sent at the rate, on the finalize", async () => {
    mocks.mockProbeMediaStreams.mockResolvedValueOnce({ hasVideo: false, hasAudio: true })
    vc.fetchVoiceChangerAudio.mockResolvedValueOnce({ bytes: Buffer.from("fetched-audio"), sentSec: 30 })
    await audioAIHandlers["voice-changer"](makeJob("voice-changer", { audioUrl: "https://example.com/in.mp3", voiceId: "v-1", voiceChangerUnits: 3 }) as never, makeCtx())
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ result: expect.objectContaining({ cost: elevenlabsVoiceChangerCostUsd(30) }) }))
  })

  it("video mode: the extracted track's length at the rate, beside the completed video", async () => {
    vc.checkExtractedVoiceChangerAudio.mockResolvedValueOnce(20)
    await audioAIHandlers["voice-changer"](makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1", voiceChangerUnits: 2 }) as never, makeCtx())
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({ provider_cost: elevenlabsVoiceChangerCostUsd(20) }))
  })

  it("a run that holds no units (the film pipeline's revoice, charged its flat row) records none", async () => {
    await audioAIHandlers["voice-changer"](makeJob("voice-changer", { videoUrl: "https://example.com/in.mp4", voiceId: "v-1" }) as never, makeCtx())
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.not.objectContaining({ provider_cost: expect.anything() }))
  })
})

// ---------------------------------------------------------------------------
// Relay provenance (spec §8.2 lane 1, migration 383)
//
// Both cloud audio helpers used to return a bare Buffer, which threw the far
// end's job id and credits away INSIDE the helper — the finalize literal below
// them could not have carried what it was never handed. TTS is the self-host's
// third principal lane (with image and video); dialogue is the same helper
// shape and the same hazard.
// ---------------------------------------------------------------------------

describe("relay provenance on the cloud audio lanes", () => {
  it("text-to-speech via the cloud: the relay pair reaches finalize", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    mocks.mockCloudTextToSpeech.mockResolvedValueOnce({
      url: "https://cloud.nodaro.ai/a.mp3", cost: null, relayJobId: "cloud-9", relayCredits: 24,
    })

    await audioAIHandlers["text-to-speech"]!(
      makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v3" }) as never,
      makeCtx(),
    )

    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: "text-to-speech",
        result: expect.objectContaining({ relayJobId: "cloud-9", relayCredits: 24 }),
      }),
    )
  })

  it("text-to-speech on a LOCAL key: no relay key at all (byte-identical to today)", async () => {
    config.ELEVENLABS_API_KEY = "el_test"

    await audioAIHandlers["text-to-speech"]!(
      makeJob("text-to-speech", { text: "Hi", provider: "elevenlabs-v3" }) as never,
      makeCtx(),
    )

    const { result } = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
    expect(result).not.toHaveProperty("relayJobId")
    expect(result).not.toHaveProperty("relayCredits")
  })

  it("text-to-dialogue via the cloud: the relay pair reaches finalize", async () => {
    config.ELEVENLABS_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    mocks.mockWaitForCloudJob.mockResolvedValueOnce({
      id: "cloud-7", status: "completed", credits: 12,
      output_data: { audioUrl: "https://cloud.nodaro.ai/dlg.mp3" },
    })

    await audioAIHandlers["text-to-dialogue"]!(
      makeJob("text-to-dialogue", { dialogue: [{ text: "Hi", voice: "Rachel" }] }) as never,
      makeCtx(),
    )

    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: "generate-dialogue",
        result: expect.objectContaining({ relayJobId: "cloud-7", relayCredits: 12 }),
      }),
    )
  })

  it("text-to-dialogue on a LOCAL key: no relay key at all (byte-identical to today)", async () => {
    config.ELEVENLABS_API_KEY = "el_test"

    await audioAIHandlers["text-to-dialogue"]!(
      makeJob("text-to-dialogue", { dialogue: [{ text: "Hi", voice: "Rachel" }] }) as never,
      makeCtx(),
    )

    const { result } = mocks.mockFinalizeJobWithMedia.mock.calls[0][0]
    expect(result).not.toHaveProperty("relayJobId")
    expect(result).not.toHaveProperty("relayCredits")
  })
})

describe("transcribe handler on a deployment that turned link imports off (a run reaches it without the route)", () => {
  withLinkImportsOff()
  const handler = audioAIHandlers["transcribe"]

  it("refuses a direct file on another site before the provider or a fetch", async () => {
    const job = makeJob("transcribe", { audioUrl: "https://example.com/audio.mp3" })
    await expect(handler(job as never, makeCtx() as never)).rejects.toMatchObject({ code: "link_imports_disabled" })
    expect(mocks.mockTranscribe).not.toHaveBeenCalled()
  })

  it("a file of this deployment's own storage still runs", async () => {
    mocks.mockTranscribe.mockResolvedValue({ text: "hello", segments: [] })
    const job = makeJob("transcribe", { audioUrl: OWN_MEDIA_URL })
    await handler(job as never, makeCtx() as never)
    expect(mocks.mockTranscribe).toHaveBeenCalled()
  })
})

// ── Gemini speech (KIE), decided 2026-11-12 ──────────────────────────────────
const gemini = vi.hoisted(() => ({
  runGeminiSpeech: vi.fn(async (_provider: string, _input: Record<string, unknown>, _opts?: unknown) => ({ url: "https://kie.example/speech.wav", kieCredits: 0.42, providerMs: 9000 })),
  wavToMp3: vi.fn(async () => Buffer.from("ID3-mp3")),
}))
vi.mock("../../../providers/kie/gemini-tts.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/kie/gemini-tts.js")>()),
  runGeminiSpeech: gemini.runGeminiSpeech,
}))
vi.mock("../../../providers/audio/speech-mp3.js", () => ({
  isMp3SpeechFormat: (f: string) => f.startsWith("mp3_"),
  wavToMp3: gemini.wavToMp3,
}))

// A one-off clone's recordings (lib/voice-replica.ts has its own tests): judged and staged by a stand-in.
const replicaStage = vi.hoisted(() => ({
  stageReplica: vi.fn(async (r: { sourceAudioUrl: string }) => ({
    sourceAudioUrl: `https://r2.example/tmp/provider-input/job-1/replica-source-${r.sourceAudioUrl.length}.wav`,
    consentAudioUrl: "https://r2.example/tmp/provider-input/job-1/replica-consent.wav",
  })),
}))
vi.mock("../../../lib/voice-replica.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/voice-replica.js")>()),
  stageReplica: replicaStage.stageReplica,
}))

describe("text-to-speech on a Gemini model (KIE)", () => {
  const handler = audioAIHandlers["text-to-speech"]!
  afterEach(() => {
    config.KIE_API_KEY = ""
  })

  it("runs as a KIE task BEFORE the ElevenLabs key is looked at: its voice, its tags, its direction, one speaker and one turn", async () => {
    config.KIE_API_KEY = "kie_test"
    await handler(makeJob("text-to-speech", {
      text: "Hello [laughs] there [excited] friend.",
      provider: "gemini-3-8-flash-lite-tts",
      voice: "Zephyr",
      styleDirection: "slow and dry",
      pace: "Staccato",
    }) as never, makeCtx())
    expect(mocks.mockDirectElevenLabsTTS).not.toHaveBeenCalled()
    const [provider, input, opts] = gemini.runGeminiSpeech.mock.calls[0]!
    expect(provider).toBe("gemini-3-8-flash-lite-tts")
    expect(input).toEqual({
      speakers: [{ speaker_id: "Speaker 1", voice_name: "Zephyr" }],
      dialogue_turns: [{ speaker_id: "Speaker 1", text: "Hello <laugh> there friend.", style: "slow and dry" }],
    })
    // The task is recorded on the job, so a dead worker leaves a task the reconcile delivers.
    expect(opts).toMatchObject({ onTaskCreated: expect.any(Function) })
  })

  it("delivers the default MP3 encoded from KIE's WAV, with what was sent, the file type and the task's own cost", async () => {
    config.KIE_API_KEY = "kie_test"
    await handler(makeJob("text-to-speech", { text: "Hi [whispers] there", provider: "gemini-3-1-flash-tts" }) as never, makeCtx())
    expect(gemini.runGeminiSpeech.mock.calls[0]![1]).toMatchObject({ speakers: [{ voice_name: "Kore" }] }) // no voice → the model's default
    expect(gemini.wavToMp3).toHaveBeenCalledWith(expect.any(Buffer), "mp3_44100_128")
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      jobType: "text-to-speech",
      result: expect.objectContaining({ providerUsed: "kie", cost: expect.closeTo(0.42 * 0.005, 10) }),
      extraOutputData: { billedCharacters: "Hi [whispers] there".length, audioMimeType: "audio/mpeg" },
    }))
  })

  it("withTimestamps is not a Gemini model's (its sheet returns none): the KIE task, no transcript key", async () => {
    config.KIE_API_KEY = "kie_test"
    await handler(makeJob("text-to-speech", { text: "Hi", provider: "gemini-3-8-flash-tts", withTimestamps: true }) as never, makeCtx())
    expect(mocks.mockDirectElevenLabsTTSWithTimestamps).not.toHaveBeenCalled()
    const call = mocks.mockFinalizeJobWithMedia.mock.calls.at(-1)![0] as Record<string, unknown>
    expect("transcript" in ((call.extraOutputData ?? {}) as Record<string, unknown>)).toBe(false)
  })

  it("under a voice lock a Gemini job is refused whole, before any provider call — no gender is recorded for its voices (decided 2026-11-13)", async () => {
    config.KIE_API_KEY = "kie_test"
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male", "female", "neutral"] } })
    __resetSurfaceProfileCacheForTests()
    try {
      const err = await handler(makeJob("text-to-speech", { text: "Hi", provider: "gemini-3-8-flash-tts" }) as never, makeCtx()).catch((e: unknown) => e)
      expect((err as { code?: string }).code).toBe("voice_not_available")
      expect(gemini.runGeminiSpeech).not.toHaveBeenCalled()
    } finally {
      delete process.env.NODARO_SURFACE_PROFILE
      __resetSurfaceProfileCacheForTests()
    }
  })

  it("3.8: the text is rewritten, then cut to the cap — never sent past it (decided 2026-11-13)", async () => {
    config.KIE_API_KEY = "kie_test"
    await handler(makeJob("text-to-speech", { text: " [pause]".repeat(1250), provider: "gemini-3-8-flash-lite-tts" }) as never, makeCtx())
    const sent = (gemini.runGeminiSpeech.mock.calls[0]![1] as { dialogue_turns: Array<{ text: string }> }).dialogue_turns[0]!.text
    expect(sent.length).toBeLessThanOrEqual(10000)
    expect(sent.endsWith("<short pause>")).toBe(true)
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ extraOutputData: expect.objectContaining({ billedCharacters: sent.length }) }))
  })

  it("wav_24000 keeps KIE's WAV as rendered", async () => {
    config.KIE_API_KEY = "kie_test"
    await handler(makeJob("text-to-speech", { text: "Hi", provider: "gemini-2-5-pro-tts", voice: "Puck", outputFormat: "wav_24000" }) as never, makeCtx())
    expect(gemini.wavToMp3).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ extraOutputData: { billedCharacters: 2, audioMimeType: "audio/wav" } }))
  })

  it("with no KIE key and no connection, fails naming the KIE key — never an ElevenLabs model in its place", async () => {
    config.KIE_API_KEY = ""
    const err = await handler(makeJob("text-to-speech", { text: "Hi", provider: "gemini-3-8-flash-tts" }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(err)).toContain("KIE_API_KEY")
    expect(mocks.mockDirectElevenLabsTTS).not.toHaveBeenCalled()
    expect(gemini.runGeminiSpeech).not.toHaveBeenCalled()
  })

  it("with no KIE key but a connection, relays to the cloud with the model's own voice and direction", async () => {
    config.KIE_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    await handler(makeJob("text-to-speech", { text: "Hi [laughs]", provider: "gemini-3-8-flash-tts", voice: "Rachel", styleDirection: "warm" }) as never, makeCtx())
    expect(mocks.mockDirectElevenLabsTTS).not.toHaveBeenCalled()
    // The RAW text: the cloud applies the one rule once (decided 2026-11-13).
    expect(mocks.mockCloudTextToSpeech).toHaveBeenCalledWith("Hi [laughs]", "Fola", "gemini-3-8-flash-tts", expect.objectContaining({ styleDirection: "warm" }))
  })

  it("the relay forwards a nested-bracket text as written, so the rule runs once; the run is billed for what the cloud sends", async () => {
    config.KIE_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    const raw = "Hi [[laughs]] there"
    await handler(makeJob("text-to-speech", { text: raw, provider: "gemini-3-8-flash-tts" }) as never, makeCtx())
    expect(mocks.mockCloudTextToSpeech.mock.calls.at(-1)![0]).toBe(raw)
    // Rewritten once: "Hi [<laugh>] there" (18). Rewritten twice it would have been "Hi there".
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({ extraOutputData: expect.objectContaining({ billedCharacters: "Hi [<laugh>] there".length }) }))
  })
})

describe("text-to-dialogue on a Gemini model (KIE), two speakers (decided 2026-11-12)", () => {
  const handler = audioAIHandlers["text-to-dialogue"]!
  afterEach(() => {
    config.KIE_API_KEY = ""
  })

  it("3.8: one KIE task before the ElevenLabs key is looked at — two speakers in the order they speak, each line a turn with its tags rewritten and its style, filler words with two voices", async () => {
    config.KIE_API_KEY = "kie_test"
    await handler(makeJob("text-to-dialogue", {
      provider: "gemini-3-8-flash-lite-tts",
      dialogue: [
        { text: "Did it work? [laughs]", voice: "Fola", styleDirection: "  excited host " },
        { text: "It did.", voice: "Puck" },
        { text: "Great [excited]", voice: "Fola" },
      ],
      fillerWords: true,
      // A speaker's direction is 3.1 / 2.5's: never sent to 3.8.
      speakers: [{ voice: "Fola", pace: "Staccato" }],
      stability: 0.5,
    }) as never, makeCtx())
    expect(mocks.mockDirectElevenLabsDialogue).not.toHaveBeenCalled()
    const [provider, input, opts] = gemini.runGeminiSpeech.mock.calls.at(-1)!
    expect(provider).toBe("gemini-3-8-flash-lite-tts")
    expect(input).toEqual({
      filler_words: true,
      speakers: [{ speaker_id: "Speaker 1", voice_name: "Fola" }, { speaker_id: "Speaker 2", voice_name: "Puck" }],
      dialogue_turns: [
        { speaker_id: "Speaker 1", text: "Did it work? <laugh>", style: "excited host" },
        { speaker_id: "Speaker 2", text: "It did." },
        { speaker_id: "Speaker 1", text: "Great" },
      ],
    })
    expect(opts).toMatchObject({ onTaskCreated: expect.any(Function) })
    // Delivered as a dialogue, the default MP3, billed over every line as sent.
    expect(gemini.wavToMp3).toHaveBeenCalledWith(expect.any(Buffer), "mp3_44100_128")
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      jobType: "generate-dialogue",
      result: expect.objectContaining({ providerUsed: "kie" }),
      extraOutputData: { billedCharacters: "Did it work? <laugh>".length + "It did.".length + "Great".length, audioMimeType: "audio/mpeg" },
    }))
  })

  it("3.1: each speaker's style, pace, accent and audio profile on the speaker; no style on a turn; one voice runs as one speaker with no filler words", async () => {
    config.KIE_API_KEY = "kie_test"
    await handler(makeJob("text-to-dialogue", {
      provider: "gemini-3-1-flash-tts",
      dialogue: [{ text: "Hi.", voice: "Kore", styleDirection: "ignored here" }, { text: "Hey [whispers]", voice: "Puck" }],
      speakers: [{ voice: "Kore", styleDirection: "Vocal Smile", pace: "Rapid Fire", accent: "American (Gen)" }, { voice: "Puck", audioProfile: " A tired engineer " }],
      fillerWords: true,
    }) as never, makeCtx())
    expect(gemini.runGeminiSpeech.mock.calls.at(-1)![1]).toEqual({
      speakers: [
        { speaker_id: "Speaker 1", voice_name: "Kore", style: "Vocal Smile", pace: "Rapid Fire", accent: "American (Gen)" },
        { speaker_id: "Speaker 2", voice_name: "Puck", audio_profile: "A tired engineer" },
      ],
      dialogue_turns: [{ speaker_id: "Speaker 1", text: "Hi." }, { speaker_id: "Speaker 2", text: "Hey [whispers]" }],
    })
    await handler(makeJob("text-to-dialogue", { provider: "gemini-3-8-flash-tts", dialogue: [{ text: "Solo.", voice: "Zephyr" }], fillerWords: true }) as never, makeCtx())
    expect(gemini.runGeminiSpeech.mock.calls.at(-1)![1]).toEqual({
      speakers: [{ speaker_id: "Speaker 1", voice_name: "Zephyr" }],
      dialogue_turns: [{ speaker_id: "Speaker 1", text: "Solo." }],
    })
  })

  it("a line left with nothing to say once its tags are taken out is not sent; a voice the model does not speak moves onto one it does", async () => {
    config.KIE_API_KEY = "kie_test"
    await handler(makeJob("text-to-dialogue", {
      provider: "gemini-3-8-flash-tts",
      dialogue: [{ text: "Hello.", voice: "Rachel" }, { text: "[excited]", voice: "Puck" }, { text: "Bye.", voice: "Puck" }],
    }) as never, makeCtx())
    expect(gemini.runGeminiSpeech.mock.calls.at(-1)![1]).toEqual({
      speakers: [{ speaker_id: "Speaker 1", voice_name: "Fola" }, { speaker_id: "Speaker 2", voice_name: "Puck" }],
      dialogue_turns: [{ speaker_id: "Speaker 1", text: "Hello." }, { speaker_id: "Speaker 2", text: "Bye." }],
    })
  })

  it("under a voice lock it is refused whole, before any provider call (decided 2026-11-13)", async () => {
    config.KIE_API_KEY = "kie_test"
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male", "female", "neutral"] } })
    __resetSurfaceProfileCacheForTests()
    try {
      const err = await handler(makeJob("text-to-dialogue", { provider: "gemini-3-8-flash-tts", dialogue: [{ text: "Hi", voice: "Fola" }] }) as never, makeCtx()).catch((e: unknown) => e)
      expect((err as { code?: string }).code).toBe("voice_not_available")
      expect(gemini.runGeminiSpeech).not.toHaveBeenCalled()
    } finally {
      delete process.env.NODARO_SURFACE_PROFILE
      __resetSurfaceProfileCacheForTests()
    }
  })

  it("with no KIE key and no connection, fails naming the KIE key — never an ElevenLabs dialogue in its place", async () => {
    config.KIE_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(false)
    const err = await handler(makeJob("text-to-dialogue", { provider: "gemini-3-1-flash-tts", dialogue: [{ text: "Hi", voice: "Kore" }] }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(err)).toContain("KIE_API_KEY")
    expect(mocks.mockDirectElevenLabsDialogue).not.toHaveBeenCalled()
    expect(gemini.runGeminiSpeech).not.toHaveBeenCalled()
  })

  it("with no KIE key but a connection, relays the request as written — its own fields included — and bills the lines as the cloud sends them", async () => {
    config.KIE_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    const dialogue = [{ text: "Hi [laughs]", voice: "Fola", styleDirection: "warm" }, { text: "Hey", voice: "Puck" }]
    await handler(makeJob("text-to-dialogue", { provider: "gemini-3-8-flash-tts", dialogue, fillerWords: true }) as never, makeCtx())
    expect(mocks.mockDirectElevenLabsDialogue).not.toHaveBeenCalled()
    expect(mocks.mockCreateCloudJob).toHaveBeenCalledWith("/v1/text-to-dialogue", expect.objectContaining({ dialogue, provider: "gemini-3-8-flash-tts", fillerWords: true }))
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenCalledWith(expect.objectContaining({
      result: expect.objectContaining({ providerUsed: "nodaro-cloud", cost: null }),
      extraOutputData: expect.objectContaining({ billedCharacters: "Hi <laugh>".length + "Hey".length }),
    }))
  })
})

describe("text-to-dialogue on a Gemini model — the file (decided 2026-11-13)", () => {
  const handler = audioAIHandlers["text-to-dialogue"]!
  afterEach(() => {
    config.KIE_API_KEY = ""
  })

  it("the WAV asked for is stored as rendered; an MP3 is encoded from it", async () => {
    config.KIE_API_KEY = "kie_test"
    gemini.wavToMp3.mockClear()
    await handler(makeJob("text-to-dialogue", { provider: "gemini-3-8-flash-tts", dialogue: [{ text: "Hi", voice: "Fola" }], outputFormat: "wav_24000" }) as never, makeCtx())
    expect(gemini.wavToMp3).not.toHaveBeenCalled()
    expect(mocks.mockFinalizeJobWithMedia).toHaveBeenLastCalledWith(expect.objectContaining({ extraOutputData: expect.objectContaining({ audioMimeType: "audio/wav" }) }))
    await handler(makeJob("text-to-dialogue", { provider: "gemini-3-8-flash-tts", dialogue: [{ text: "Hi", voice: "Fola" }], outputFormat: "mp3_44100_192" }) as never, makeCtx())
    expect(gemini.wavToMp3).toHaveBeenCalledWith(expect.any(Buffer), "mp3_44100_192")
  })

  it("the relay is asked for the format and the file it sends back is stored as what it is", async () => {
    config.KIE_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt ")])
    mocks.mockWaitForCloudJob.mockResolvedValueOnce({ output_data: { audioUrl: "https://cloud.nodaro.ai/dlg.wav" } })
    mocks.mockSafeFetch.mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new Uint8Array(wav).buffer })
    await handler(makeJob("text-to-dialogue", { provider: "gemini-3-1-flash-tts", dialogue: [{ text: "Hi", voice: "Kore" }], outputFormat: "wav_24000" }) as never, makeCtx())
    expect(mocks.mockCreateCloudJob).toHaveBeenLastCalledWith("/v1/text-to-dialogue", expect.objectContaining({ outputFormat: "wav_24000" }))
    expect(mocks.mockUploadBufferToR2).toHaveBeenLastCalledWith(expect.any(Buffer), expect.stringMatching(/\.wav$/), "audio/wav", expect.anything())
  })
})

describe("a one-off clone on Gemini 3.8 Flash (replica, decided 2026-11-13)", () => {
  const REPLICA = { sourceAudioUrl: "https://media.example/s.wav", consentAudioUrl: "https://media.example/c.wav", consent: true }
  afterEach(() => {
    config.KIE_API_KEY = ""
  })

  it("text to speech: the recordings are staged in the job's scratch and sent as `replica`, never with `voice_name`", async () => {
    config.KIE_API_KEY = "kie_test"
    replicaStage.stageReplica.mockClear()
    await audioAIHandlers["text-to-speech"]!(makeJob("text-to-speech", { text: "Hi.", provider: "gemini-3-8-flash-tts", voice: "Fola", replica: REPLICA }) as never, makeCtx())
    expect(replicaStage.stageReplica).toHaveBeenCalledWith({ sourceAudioUrl: REPLICA.sourceAudioUrl, consentAudioUrl: REPLICA.consentAudioUrl })
    const input = gemini.runGeminiSpeech.mock.calls.at(-1)![1] as { speakers: Array<Record<string, unknown>> }
    expect(input.speakers).toEqual([{ speaker_id: "Speaker 1", replica: { source_audio_url: expect.stringContaining("/tmp/provider-input/"), consent_audio_url: "https://r2.example/tmp/provider-input/job-1/replica-consent.wav" } }])
  })

  it("a dialogue: the cloned speaker beside a named one", async () => {
    config.KIE_API_KEY = "kie_test"
    await audioAIHandlers["text-to-dialogue"]!(makeJob("text-to-dialogue", {
      provider: "gemini-3-8-flash-tts",
      dialogue: [{ text: "It's me.", voice: "Me" }, { text: "Hey.", voice: "Puck" }],
      speakers: [{ voice: "Me", replica: REPLICA }],
    }) as never, makeCtx())
    const input = gemini.runGeminiSpeech.mock.calls.at(-1)![1] as { speakers: Array<Record<string, unknown>> }
    expect(input.speakers[0]).toEqual({ speaker_id: "Speaker 1", replica: expect.objectContaining({ consent_audio_url: expect.any(String) }) })
    expect(input.speakers[1]).toEqual({ speaker_id: "Speaker 2", voice_name: "Puck" })
  })

  it("a clone KIE refuses fails with the platform's sentence, never KIE's text, and is not retried", async () => {
    config.KIE_API_KEY = "kie_test"
    const { KieError } = await import("../../../providers/kie/client.js")
    gemini.runGeminiSpeech.mockRejectedValueOnce(new KieError("Speech generation failed", "task failed: [422] Invalid consent audio.", "Speech generation", true))
    const err = await audioAIHandlers["text-to-speech"]!(makeJob("text-to-speech", { text: "Hi.", provider: "gemini-3-8-flash-tts", replica: REPLICA }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(err)).toContain("The consent recording itself was not accepted")
    expect(String(err)).not.toContain("Invalid consent audio")
    expect((err as { deterministic?: boolean }).deterministic).toBe(true)
  })

  it("recordings KIE did not hear as one voice fail with that reason named, never KIE's text, and are not retried", async () => {
    config.KIE_API_KEY = "kie_test"
    const { KieError } = await import("../../../providers/kie/client.js")
    gemini.runGeminiSpeech.mockRejectedValueOnce(new KieError("Speech generation failed", "task failed: [422] Voice sample and consent audio do not match.", "Speech generation", true))
    const err = await audioAIHandlers["text-to-speech"]!(makeJob("text-to-speech", { text: "Hi.", provider: "gemini-3-8-flash-tts", replica: REPLICA }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(err)).toContain("The consent recording and the reference recording did not match as the same voice")
    expect(String(err)).not.toContain("Voice sample and consent audio")
    expect((err as { deterministic?: boolean }).deterministic).toBe(true)
  })

  it("a clone without its consent is refused before any recording is read (the backstop); a speaker no line uses is not judged", async () => {
    config.KIE_API_KEY = "kie_test"
    gemini.runGeminiSpeech.mockClear()
    replicaStage.stageReplica.mockClear()
    const unconsented = { ...REPLICA, consent: undefined }
    const tts = await audioAIHandlers["text-to-speech"]!(makeJob("text-to-speech", { text: "Hi.", provider: "gemini-3-8-flash-tts", replica: unconsented }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(tts)).toContain("runs only with the consent of the person running it")
    const dlg = await audioAIHandlers["text-to-dialogue"]!(makeJob("text-to-dialogue", {
      provider: "gemini-3-8-flash-tts", dialogue: [{ text: "Hi.", voice: "Me" }], speakers: [{ voice: "Me", replica: unconsented }],
    }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(dlg)).toContain("runs only with the consent of the person running it")
    expect(replicaStage.stageReplica).not.toHaveBeenCalled()
    expect(gemini.runGeminiSpeech).not.toHaveBeenCalled()
    // An unconsented clone no line speaks with is not sent, so it stops nothing.
    await audioAIHandlers["text-to-dialogue"]!(makeJob("text-to-dialogue", {
      provider: "gemini-3-8-flash-tts", dialogue: [{ text: "Hi.", voice: "Puck" }], speakers: [{ voice: "Me", replica: unconsented }],
    }) as never, makeCtx())
    expect(gemini.runGeminiSpeech).toHaveBeenCalledTimes(1)
  })

  it("a transient provider failure is not blamed on the recordings: it is left as it came, to be retried", async () => {
    config.KIE_API_KEY = "kie_test"
    const { KieError } = await import("../../../providers/kie/client.js")
    const transient = new KieError("Speech generation failed", "task failed: [500] Internal error, please retry", "Speech generation", true)
    gemini.runGeminiSpeech.mockRejectedValueOnce(transient)
    const err = await audioAIHandlers["text-to-speech"]!(makeJob("text-to-speech", { text: "Hi.", provider: "gemini-3-8-flash-tts", replica: REPLICA }) as never, makeCtx()).catch((e: unknown) => e)
    expect(err).toBe(transient)
  })

  it("the relay passes on the consent the job received", async () => {
    config.KIE_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
    await audioAIHandlers["text-to-speech"]!(makeJob("text-to-speech", { text: "Hi.", provider: "gemini-3-8-flash-tts", replica: REPLICA }) as never, makeCtx())
    expect(mocks.mockCloudTextToSpeech.mock.calls.at(-1)![3]).toMatchObject({ replica: REPLICA })
  })

  it("a clone on a model that does not clone is refused before any provider call — 3.8 Flash-Lite included", async () => {
    config.KIE_API_KEY = "kie_test"
    gemini.runGeminiSpeech.mockClear()
    replicaStage.stageReplica.mockClear()
    for (const provider of ["gemini-3-8-flash-lite-tts", "elevenlabs-v4"]) {
      const err = await audioAIHandlers["text-to-speech"]!(makeJob("text-to-speech", { text: "Hi.", provider, replica: REPLICA }) as never, makeCtx()).catch((e: unknown) => e)
      expect(String(err), provider).toContain("does not clone a voice")
    }
    const err = await audioAIHandlers["text-to-dialogue"]!(makeJob("text-to-dialogue", { provider: "gemini-3-1-flash-tts", dialogue: [{ text: "Hi", voice: "Kore" }], speakers: [{ voice: "Kore", replica: REPLICA }] }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(err)).toContain("does not clone a voice")
    expect(gemini.runGeminiSpeech).not.toHaveBeenCalled()
    expect(replicaStage.stageReplica).not.toHaveBeenCalled()
  })
})

describe("a one-off clone where the Voice Clone node is denied — the worker's backstop (decided 2026-11-13)", () => {
  const REPLICA = { sourceAudioUrl: "https://media.example/s.wav", consentAudioUrl: "https://media.example/c.wav", consent: true }
  afterEach(() => {
    config.KIE_API_KEY = ""
    delete process.env.NODARO_SURFACE_PROFILE
    __resetSurfaceProfileCacheForTests()
  })

  it("refuses with a clear sentence before any recording is read or KIE called, on both speech handlers", async () => {
    config.KIE_API_KEY = "kie_test"
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ nodes: { deny: ["voice-clone"] } })
    __resetSurfaceProfileCacheForTests()
    gemini.runGeminiSpeech.mockClear()
    replicaStage.stageReplica.mockClear()
    const tts = await audioAIHandlers["text-to-speech"]!(makeJob("text-to-speech", { text: "Hi.", provider: "gemini-3-8-flash-tts", replica: REPLICA }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(tts)).toContain("Voice cloning is not available on this deployment")
    const dlg = await audioAIHandlers["text-to-dialogue"]!(makeJob("text-to-dialogue", {
      provider: "gemini-3-8-flash-tts", dialogue: [{ text: "Hi.", voice: "Me" }], speakers: [{ voice: "Me", replica: REPLICA }],
    }) as never, makeCtx()).catch((e: unknown) => e)
    expect(String(dlg)).toContain("Voice cloning is not available on this deployment")
    expect(replicaStage.stageReplica).not.toHaveBeenCalled()
    expect(gemini.runGeminiSpeech).not.toHaveBeenCalled()
  })
})

