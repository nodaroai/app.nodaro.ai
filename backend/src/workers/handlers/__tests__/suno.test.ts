import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mocks = vi.hoisted(() => {
  // Cloud-replay seams (#643): default NOT connected so every local-path test
  // below behaves exactly as before; the cloud describe flips it per-test.
  const mockIsNodaroConnected = vi.fn().mockResolvedValue(false)
  const mockRunJobOnCloud = vi.fn()
  const mockSunoGenerate = vi.fn()
  const mockSunoCover = vi.fn()
  const mockSunoExtend = vi.fn()
  const mockSunoLyrics = vi.fn()
  const mockSunoMusicVideo = vi.fn()
  const mockSunoMashup = vi.fn()
  const mockSunoReplaceSection = vi.fn()
  const mockSunoAddInstrumental = vi.fn()
  const mockSunoAddVocals = vi.fn()
  const mockSunoConvertWav = vi.fn()
  const mockSunoUploadExtend = vi.fn()
  const mockUploadToR2 = vi.fn().mockResolvedValue("https://r2.example.com/audio/job-1.mp3")
  const mockCommitJobCredits = vi.fn().mockResolvedValue(undefined)
  const mockShouldSaveJobResult = vi.fn().mockResolvedValue(true)
  const mockMarkJobCompleted = vi.fn().mockResolvedValue(true)
  const mockGenerateAndUploadThumbnail = vi.fn().mockResolvedValue("https://r2.example.com/thumbs/job-1.jpg")
  const mockIsSocialUrl = vi.fn().mockReturnValue(false)
  const mockDownloadAudioToR2 = vi.fn().mockResolvedValue("https://r2.example.com/downloads/audio.mp3")

  const mockEq = vi.fn().mockResolvedValue({ data: null, error: null })
  const mockUpdate = vi.fn().mockReturnValue({ eq: mockEq })
  const mockFrom = vi.fn().mockReturnValue({ update: mockUpdate })

  return {
    mockSunoGenerate, mockSunoCover, mockSunoExtend, mockSunoLyrics, mockSunoMusicVideo,
    mockSunoMashup, mockSunoReplaceSection, mockSunoAddInstrumental, mockSunoAddVocals, mockSunoConvertWav, mockSunoUploadExtend,
    mockUploadToR2, mockCommitJobCredits, mockShouldSaveJobResult,
    mockMarkJobCompleted,
    mockGenerateAndUploadThumbnail, mockIsSocialUrl, mockDownloadAudioToR2,
    mockFrom, mockUpdate, mockEq,
    mockIsNodaroConnected, mockRunJobOnCloud,
  }
})

const gate = vi.hoisted(() => ({
  steps: [] as string[],
  requireImportAllowed: vi.fn(async (_url: string, _rights: unknown): Promise<void> => undefined),
  spendImportConfirmation: vi.fn(async (_url: string, _rights: unknown): Promise<string | null> => null),
}))
vi.mock("../../../lib/import-gate.js", () => ({
  requireImportAllowed: gate.requireImportAllowed,
  spendImportConfirmation: gate.spendImportConfirmation,
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: mocks.mockFrom } }))
vi.mock("@/lib/storage.js", () => ({ uploadToR2: mocks.mockUploadToR2 }))
// The music video goes through the video result funnel; here it stores what it is handed as is, through the storage mock.
vi.mock("@/lib/video-result-store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/video-result-store.js")>()),
  storeVideoResult: vi.fn(async (source: { url: string }, opts: { jobId: string; userId: string | undefined; watermark: boolean }) => {
    expect(opts.watermark).toBe(false)
    return { videoUrl: await mocks.mockUploadToR2(source.url, opts.jobId, "video", opts.userId) }
  }),
}))
vi.mock("@/lib/nodaro-connect.js", () => ({ isNodaroConnected: mocks.mockIsNodaroConnected }))
vi.mock("@/providers/nodaro/run-on-cloud.js", () => ({ runJobOnCloud: mocks.mockRunJobOnCloud }))
const market = vi.hoisted(() => ({ coverById: vi.fn(), midi: vi.fn() }))
vi.mock("@/providers/kie/suno-market.js", async (importOriginal) => ({
  // The real refusal class and the rest; the by-id cover, the two add-track runs and the mashup are stubbed.
  ...(await importOriginal<typeof import("@/providers/kie/suno-market.js")>()),
  sunoCoverById: market.coverById,
  sunoMidi: market.midi,
  sunoAddInstrumental: mocks.mockSunoAddInstrumental,
  sunoAddVocals: mocks.mockSunoAddVocals,
  sunoMashup: mocks.mockSunoMashup,
}))
/** The add-track source rule (lib/suno-add-track-source.ts, tested on its own): the file and the style a run resolves to. */
const addTrackSource = vi.hoisted(() => ({ resolve: vi.fn() }))
vi.mock("@/lib/suno-add-track-source.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/suno-add-track-source.js")>()),
  resolveSunoAddTrackSource: addTrackSource.resolve,
}))
vi.mock("@/providers/kie/suno-client.js", async (importOriginal) => ({
  // The real pure helpers (storedSunoTrack, sunoTrackTextsOf), the calls mocked.
  ...(await importOriginal<typeof import("@/providers/kie/suno-client.js")>()),
  sunoGenerate: mocks.mockSunoGenerate,
  sunoCover: mocks.mockSunoCover,
  sunoExtend: mocks.mockSunoExtend,
  sunoLyrics: mocks.mockSunoLyrics,
  sunoMusicVideo: mocks.mockSunoMusicVideo,
  sunoReplaceSection: mocks.mockSunoReplaceSection,
  sunoAddInstrumental: mocks.mockSunoAddInstrumental,
  sunoAddVocals: mocks.mockSunoAddVocals,
  sunoConvertWav: mocks.mockSunoConvertWav,
  sunoUploadExtend: mocks.mockSunoUploadExtend,
  // Real (pure) impl — the handler uses it to derive the version-aware egress
  // modelKey; mocking it away would make the B3 assertions meaningless.
  sunoCreditType: (model: string | undefined, fallback: string) =>
    ({ V6: "suno-v6", V6_WILD: "suno-v6_wild", V6_MINI: "suno-v6_mini", V5_5: "suno-v5_5", V5: "suno-v5" } as Record<string, string>)[model ?? ""] ?? fallback,
}))
// What a mashup reads about its songs: our records, the provider's record of a
// task, a transcription. Each is a call, so each is pinned here (a developer
// backend/.env carries a real KIE key, which would otherwise reach the provider).
const mashupReads = vi.hoisted(() => ({ sources: vi.fn(), trackTexts: vi.fn(), transcribe: vi.fn() }))
vi.mock("@/lib/suno-mashup-sources.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/suno-mashup-sources.js")>()),
  mashupSourcesFromRecords: mashupReads.sources,
}))
vi.mock("@/providers/kie/suno-track-texts.js", () => ({ readSunoTrackTexts: mashupReads.trackTexts }))
vi.mock("@/providers/audio/transcribe.js", () => ({ transcribe: mashupReads.transcribe }))
vi.mock("../../shared.js", async (importOriginal) => ({
  // The real importRightsOf: what the engine receives is pinned below.
  importRightsOf: (await importOriginal<typeof import("../../shared.js")>()).importRightsOf,
  commitJobCredits: mocks.mockCommitJobCredits,
  shouldSaveJobResult: mocks.mockShouldSaveJobResult,
  markJobCompleted: mocks.mockMarkJobCompleted,
  generateAndUploadThumbnail: mocks.mockGenerateAndUploadThumbnail,
  isSocialUrl: mocks.mockIsSocialUrl,
  downloadAudioToR2: mocks.mockDownloadAudioToR2,
  setJobProgress: vi.fn().mockResolvedValue(undefined),
  startProgressRamp: vi.fn().mockReturnValue({ stop: vi.fn() }),
  withProgressRamp: vi.fn(async (_job: unknown, _id: unknown, _opts: unknown, fn: () => Promise<unknown>) => fn()),
}))

import { SUNO_MASHUP_LYRICS_MAX } from "@nodaro/shared/models"
import { runSunoTracksJob, sunoHandlers } from "../suno.js"
import { DeterministicJobError } from "@/lib/deterministic-job-error.js"
import { config } from "@/lib/config.js"
import { registerPromptPolicy, clearPromptPolicies } from "../../../lib/prompt-policy.js"
import { withLinkImportsOff } from "@/test/link-imports-off.js"

function makeJob(name: string, data: Record<string, unknown> = {}) {
  return { name, data: { jobId: "job-1", ...data }, id: "bull-1", updateProgress: vi.fn(), updateData: vi.fn() }
}

function makeCtx(overrides: Record<string, unknown> = {}) {
  return { jobId: "job-1", jobUserId: "user-1", usageLogId: "usage-1", shouldWatermark: false, ...overrides }
}

/** A transcript that reads as singing (120 words in two minutes, four stanzas), naming the file it was heard in. */
function sungTranscript(url: string): string {
  const tag = url.includes("b.mp3") ? "bee" : "ay"
  return Array.from({ length: 120 }, (_, i) => `${tag}${i}`).join(" ")
}

const SUNO_TRACK = { id: "track-1", audioUrl: "https://suno.example.com/track.mp3", title: "My Song", duration: 120, imageUrl: "https://suno.example.com/cover.jpg" }
const SUNO_RESULT = { taskId: "suno-task-1", tracks: [SUNO_TRACK] }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mockSunoGenerate.mockResolvedValue(SUNO_RESULT)
  mocks.mockSunoCover.mockResolvedValue(SUNO_RESULT)
  mocks.mockSunoExtend.mockResolvedValue(SUNO_RESULT)
  mocks.mockSunoLyrics.mockResolvedValue({ taskId: "suno-task-1", lyrics: "La la la" })
  mocks.mockSunoMusicVideo.mockResolvedValue({ taskId: "suno-task-1", videoUrl: "https://suno.example.com/video.mp4" })
  mocks.mockSunoMashup.mockResolvedValue(SUNO_RESULT)
  mashupReads.sources.mockResolvedValue([{}, {}])
  mashupReads.trackTexts.mockResolvedValue([])
  mashupReads.transcribe.mockImplementation(async (url: string) => ({ text: sungTranscript(url), billedDurationSec: 120, cost: 0.003 }))
  mocks.mockSunoReplaceSection.mockResolvedValue(SUNO_RESULT)
  mocks.mockSunoAddInstrumental.mockResolvedValue(SUNO_RESULT)
  mocks.mockSunoAddVocals.mockResolvedValue(SUNO_RESULT)
  addTrackSource.resolve.mockImplementation(async (r: { uploadUrl?: string; style?: string; title?: string }) => ({
    ok: true, uploadUrl: r.uploadUrl ?? "https://cdn.nodaro.ai/audios/original.wav", style: r.style ?? "original style", title: r.title ?? "Original",
  }))
  mocks.mockSunoConvertWav.mockResolvedValue({ taskId: "suno-task-1", audioUrl: "https://suno.example.com/track.wav" })
  mocks.mockSunoUploadExtend.mockResolvedValue(SUNO_RESULT)
  mocks.mockShouldSaveJobResult.mockResolvedValue(true)
  mocks.mockIsSocialUrl.mockReturnValue(false)
})

describe("suno-generate handler", () => {
  const handler = sunoHandlers["suno-generate"]

  it.each([
    ["V6_1", false, 0.06], ["V6_1_WILD", false, 0.06], ["V6_1", true, 0.12],
  ] as const)("records one request cost for %s with Max %s", async (model, maxMode, cost) => {
    await handler(makeJob("suno-generate", { prompt: "ocean", model, maxMode, customMode: true }) as never, makeCtx())
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({ provider: "kie", provider_cost: cost }))
  })

  it.each(["V6_1", "V6_1_WILD", "V6_WILD"])("records both MIDI takes as one request for %s", async model => {
    market.midi.mockResolvedValueOnce(SUNO_RESULT)
    const job = makeJob("suno-generate", { prompt: "ocean", model, midiUrl: "https://cdn.example.com/song.mid", instrumental: true })
    await handler(job as never, makeCtx())
    expect(market.midi).toHaveBeenCalledTimes(1)
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({ provider: "kie", provider_cost: 0.06 }))
  })

  it("happy path: generates, uploads first track, saves metadata", async () => {
    const job = makeJob("suno-generate", { prompt: "epic rock song" })
    await handler(job as never, makeCtx())

    expect(mocks.mockSunoGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "epic rock song" }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://suno.example.com/track.mp3", "job-1", "audio", "user-1")
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({
        audioUrl: "https://r2.example.com/audio/job-1.mp3",
        sunoTrackId: "track-1",
        sunoTitle: "My Song",
      }),
    }))
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })

  it("throws when no tracks returned", async () => {
    mocks.mockSunoGenerate.mockResolvedValueOnce({ taskId: "suno-task-1", tracks: [] })
    const job = makeJob("suno-generate", { prompt: "no tracks" })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("Suno returned no tracks")
  })

  // Reconciliation wiring (Task 1.11): when sunoGenerate fires
  // onTaskCreated with a taskId, the persistence layer writes provider_kind
  // + provider_task_id + provider_call_started_at on the job row.
  it("persists provider_kind + provider_task_id on the job row via makeOnTaskCreated", async () => {
    mocks.mockSunoGenerate.mockImplementationOnce(
      async (
        _params: unknown,
        reconcileOpts?: { onTaskCreated?: (taskId: string) => Promise<void> },
      ) => {
        if (reconcileOpts?.onTaskCreated) {
          await reconcileOpts.onTaskCreated("t-test")
        }
        return SUNO_RESULT
      },
    )
    const job = makeJob("suno-generate", { prompt: "reconcile-me" })

    await handler(job as never, makeCtx())

    expect(mocks.mockFrom).toHaveBeenCalledWith("jobs")
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_kind: "kie-suno",
        provider_task_id: "t-test",
        provider_call_started_at: expect.any(String),
      }),
    )
    expect(mocks.mockEq).toHaveBeenCalledWith("id", "job-1")
  })

  // Regression net: Suno always returns 2 tracks per generation. Pre-fix the
  // handler uploaded only tracks[0] and silently discarded the second. Now the
  // worker uploads every track in parallel under suffixed keys and persists
  // both audioUrls + sunoTracks so the frontend version pill surfaces both.
  it("uploads all tracks and surfaces audioUrls + sunoTracks for multi-track results", async () => {
    const t1 = { id: "t1", audioUrl: "https://suno.example.com/a.mp3", title: "Take 1", duration: 100, imageUrl: "https://suno.example.com/a.jpg" }
    const t2 = { id: "t2", audioUrl: "https://suno.example.com/b.mp3", title: "Take 2", duration: 110, imageUrl: "https://suno.example.com/b.jpg" }
    mocks.mockSunoGenerate.mockResolvedValueOnce({ taskId: "suno-task-1", tracks: [t1, t2] })
    // Distinct R2 URLs per call so the assertion can verify suffix-keyed routing.
    mocks.mockUploadToR2
      .mockResolvedValueOnce("https://r2.example.com/audio/job-1.mp3")
      .mockResolvedValueOnce("https://r2.example.com/audio/job-1-v1.mp3")
    const job = makeJob("suno-generate", { prompt: "epic rock song" })
    await handler(job as never, makeCtx())

    expect(mocks.mockUploadToR2).toHaveBeenNthCalledWith(1, t1.audioUrl, "job-1", "audio", "user-1")
    expect(mocks.mockUploadToR2).toHaveBeenNthCalledWith(2, t2.audioUrl, "job-1-v1", "audio", "user-1")
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({
        audioUrl: "https://r2.example.com/audio/job-1.mp3",
        audioUrls: [
          "https://r2.example.com/audio/job-1.mp3",
          "https://r2.example.com/audio/job-1-v1.mp3",
        ],
        sunoTracks: [
          { id: "t1", title: "Take 1", duration: 100, imageUrl: "https://suno.example.com/a.jpg", audioUrl: "https://r2.example.com/audio/job-1.mp3" },
          { id: "t2", title: "Take 2", duration: 110, imageUrl: "https://suno.example.com/b.jpg", audioUrl: "https://r2.example.com/audio/job-1-v1.mp3" },
        ],
        trackCount: 2,
      }),
    }))
  })

  // Inverse case: single-track results must NOT add audioUrls to output_data
  // (so the frontend doesn't mis-trigger the multi-variant fan-out path).
  it("omits audioUrls when only one track returned", async () => {
    const job = makeJob("suno-generate", { prompt: "single take" })
    await handler(job as never, makeCtx())

    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.not.objectContaining({ audioUrls: expect.anything() }),
    }))
  })

  describe("PromptPolicy (B4b)", () => {
    afterEach(() => clearPromptPolicies())

    it("applies the audio PromptPolicy (prompt + forced vocalGender) before the provider call", async () => {
      registerPromptPolicy({
        id: "audio",
        apply: (a) => (a.kind === "audio" ? { ...a, prompt: `${a.prompt} A`, vocalGender: "male" } : a),
      })
      const job = makeJob("suno-generate", { prompt: "a ballad", vocalGender: "female", customMode: false })
      await handler(job as never, makeCtx())
      const call = mocks.mockSunoGenerate.mock.calls[0][0]
      expect(call.prompt).toBe("a ballad A")
      expect(call.vocalGender).toBe("male")
    })

    it("is byte-identical (no policy): keeps the caller's prompt + vocalGender", async () => {
      const job = makeJob("suno-generate", { prompt: "a ballad", vocalGender: "female", customMode: false })
      await handler(job as never, makeCtx())
      const call = mocks.mockSunoGenerate.mock.calls[0][0]
      expect(call.prompt).toBe("a ballad")
      expect(call.vocalGender).toBe("female")
    })
  })
})

describe("suno-cover handler", () => {
  const handler = sunoHandlers["suno-cover"]
  const TAKES = { taskId: "t-id", tracks: [{ id: "c1", audioUrl: "https://kie/a.mp3" }, { id: "c2", audioUrl: "https://kie/b.mp3" }] }
  const refusedAtCreate = async () => {
    const { SunoCoverByIdRefusedError } = await import("@/providers/kie/suno-market.js")
    const { KieError } = await import("@/providers/kie/client.js")
    return new SunoCoverByIdRefusedError(new KieError("Suno refused this request", "audio not found", "Generation"))
  }

  describe("by id (decided 2026-11-17)", () => {
    beforeEach(() => {
      market.coverById.mockReset().mockResolvedValue(TAKES)
    })

    it("my own song goes by its ids: nothing is uploaded, and the output says which lane ran", async () => {
      await handler(makeJob("suno-cover", { prompt: "jazz cover", taskId: "gen", audioId: "trk", uploadUrl: "https://example.com/song.mp3" }) as never, makeCtx())
      expect(market.coverById).toHaveBeenCalledWith(expect.objectContaining({ taskId: "gen", audioId: "trk", prompt: "jazz cover" }), expect.objectContaining({ onTaskCreated: expect.any(Function) }))
      expect(mocks.mockSunoCover).not.toHaveBeenCalled()
      expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({ output_data: expect.objectContaining({ coverLane: "id", sunoTaskId: "t-id", trackCount: 2 }) }))
      expect(mocks.mockCommitJobCredits).toHaveBeenCalledTimes(1)
    })

    it("when Suno refuses to create the cover by id, the same job covers the file: one hold, one commit", async () => {
      market.coverById.mockRejectedValueOnce(await refusedAtCreate())
      await handler(makeJob("suno-cover", { prompt: "jazz cover", taskId: "gen", audioId: "trk", uploadUrl: "https://example.com/song.mp3" }) as never, makeCtx())
      expect(market.coverById).toHaveBeenCalledTimes(1)
      expect(mocks.mockSunoCover).toHaveBeenCalledWith(expect.objectContaining({ prompt: "jazz cover", uploadUrl: "https://example.com/song.mp3" }), expect.anything())
      expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({ output_data: expect.objectContaining({ coverLane: "file" }) }))
      expect(mocks.mockCommitJobCredits).toHaveBeenCalledTimes(1)
    })

    it("a refusal with no file to fall back on fails the job with Suno's own refusal; any other failure is never retried on the file", async () => {
      market.coverById.mockRejectedValueOnce(await refusedAtCreate())
      await expect(handler(makeJob("suno-cover", { prompt: "jazz cover", taskId: "gen", audioId: "trk" }) as never, makeCtx())).rejects.toThrow("Suno refused this request")
      market.coverById.mockRejectedValueOnce(new Error("Suno Music generation task failed"))
      await expect(handler(makeJob("suno-cover", { prompt: "jazz cover", taskId: "gen", audioId: "trk", uploadUrl: "https://example.com/song.mp3" }) as never, makeCtx())).rejects.toThrow("task failed")
      expect(mocks.mockSunoCover).not.toHaveBeenCalled()
      expect(mocks.mockCommitJobCredits).not.toHaveBeenCalled()
    })

    it("a prompt a cover by id cannot say (beside a style) covers the file with the whole prompt, and no by-id call is made", async () => {
      await handler(makeJob("suno-cover", { prompt: "jazz cover", style: "folk", taskId: "gen", audioId: "trk", uploadUrl: "https://example.com/song.mp3" }) as never, makeCtx())
      expect(market.coverById).not.toHaveBeenCalled()
      expect(mocks.mockSunoCover).toHaveBeenCalledWith(expect.objectContaining({ prompt: "jazz cover", style: "folk", uploadUrl: "https://example.com/song.mp3" }), expect.anything())
      expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({ output_data: expect.objectContaining({ coverLane: "file" }) }))
    })

    it("a cover of a plain file is untouched: no by-id call, no lane in its output", async () => {
      await handler(makeJob("suno-cover", { prompt: "jazz cover", uploadUrl: "https://example.com/song.mp3" }) as never, makeCtx())
      expect(market.coverById).not.toHaveBeenCalled()
      const saved = mocks.mockMarkJobCompleted.mock.calls.at(-1)![1] as { output_data: Record<string, unknown> }
      expect(saved.output_data).not.toHaveProperty("coverLane")
    })
  })

  it("happy path with non-social URL", async () => {
    const job = makeJob("suno-cover", { prompt: "jazz cover", uploadUrl: "https://example.com/song.mp3" })
    await handler(job as never, makeCtx())

    expect(mocks.mockDownloadAudioToR2).not.toHaveBeenCalled()
    expect(mocks.mockSunoCover).toHaveBeenCalledWith(
      expect.objectContaining({ uploadUrl: "https://example.com/song.mp3" }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })

  it("downloads audio first for social URLs", async () => {
    mocks.mockIsSocialUrl.mockReturnValueOnce(true)
    const job = makeJob("suno-cover", { prompt: "jazz cover", uploadUrl: "https://youtube.com/watch?v=abc", importVia: "mcp" })
    await handler(job as never, makeCtx())

    // The job's own copy: its scratch folder, emptied when the job ends (decided 2026-10-09).
    // The import rights ride along: the job's owner, the confirmation its route put in the job data, and the way in.
    expect(mocks.mockDownloadAudioToR2).toHaveBeenCalledWith(
      "https://youtube.com/watch?v=abc",
      { userId: "user-1", confirmationId: null, lane: "route", requestId: "job-1", via: "mcp", appId: null, authorizationId: null },
      { scratchJobId: "job-1" },
    )
    expect(mocks.mockSunoCover).toHaveBeenCalledWith(
      expect.objectContaining({ uploadUrl: "https://r2.example.com/downloads/audio.mp3" }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })
})

describe("suno-extend handler", () => {
  const handler = sunoHandlers["suno-extend"]

  it("happy path", async () => {
    const job = makeJob("suno-extend", { audioId: "audio-1" })
    await handler(job as never, makeCtx())

    expect(mocks.mockSunoExtend).toHaveBeenCalledWith(
      expect.objectContaining({ audioId: "audio-1" }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })
})

describe("suno-lyrics handler", () => {
  const handler = sunoHandlers["suno-lyrics"]

  it("happy path: generates lyrics (text output only)", async () => {
    const job = makeJob("suno-lyrics", { prompt: "a love song" })
    await handler(job as never, makeCtx())

    expect(mocks.mockSunoLyrics).toHaveBeenCalledWith(
      { prompt: "a love song" },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: { lyrics: "La la la", sunoTaskId: "suno-task-1" },
    }))
    expect(mocks.mockUploadToR2).not.toHaveBeenCalled()
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })
})

describe("suno-music-video handler", () => {
  const handler = sunoHandlers["suno-music-video"]

  it("happy path: generates video, uploads, creates thumbnail", async () => {
    mocks.mockUploadToR2.mockResolvedValueOnce("https://r2.example.com/video/job-1.mp4")
    const job = makeJob("suno-music-video", { taskId: "suno-task-1", audioId: "audio-1" })
    await handler(job as never, makeCtx())

    expect(mocks.mockSunoMusicVideo).toHaveBeenCalledWith(
      { taskId: "suno-task-1", audioId: "audio-1" },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://suno.example.com/video.mp4", "job-1", "video", "user-1")
    expect(mocks.mockGenerateAndUploadThumbnail).toHaveBeenCalledWith("https://r2.example.com/video/job-1.mp4", "job-1", "user-1")
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: expect.objectContaining({
        videoUrl: "https://r2.example.com/video/job-1.mp4",
        thumbnailUrl: "https://r2.example.com/thumbs/job-1.jpg",
      }),
    }))
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })
})

describe("suno-mashup handler", () => {
  const handler = sunoHandlers["suno-mashup"]

  it("happy path: mashes up two tracks, uploads, saves metadata", async () => {
    const job = makeJob("suno-mashup", { uploadUrlList: ["https://example.com/a.mp3", "https://example.com/b.mp3"] })
    await handler(job as never, makeCtx())

    expect(mocks.mockSunoMashup).toHaveBeenCalledWith(
      expect.objectContaining({ uploadUrlList: ["https://example.com/a.mp3", "https://example.com/b.mp3"] }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://suno.example.com/track.mp3", "job-1", "audio", "user-1")
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })

  it("throws when no tracks returned", async () => {
    mocks.mockSunoMashup.mockResolvedValueOnce({ taskId: "suno-task-1", tracks: [] })
    const job = makeJob("suno-mashup", { uploadUrlList: ["https://example.com/a.mp3", "https://example.com/b.mp3"] })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("Suno mashup returned no tracks")
  })

  const URLS = ["https://example.com/a.mp3", "https://example.com/b.mp3"]
  const sentRun = () => mocks.mockSunoMashup.mock.calls[0]![0] as { lyrics?: string; vocalGender?: string }
  const savedOutput = () => (mocks.mockMarkJobCompleted.mock.calls[0]![1] as { output_data: Record<string, unknown> }).output_data

  it("by default sings both songs' words, read from the files, and says where they came from", async () => {
    await handler(makeJob("suno-mashup", { uploadUrlList: URLS }) as never, makeCtx())
    expect(mashupReads.transcribe).toHaveBeenCalledTimes(2)
    expect(sentRun().lyrics).toContain("ay0")
    expect(sentRun().lyrics).toContain("bee0")
    expect(savedOutput()).toMatchObject({ mashupVocals: "songs", mashupLyricsFrom: { song1: "transcript", song2: "transcript" } })
  })

  it("song2 sings only the second song's words, and reads only that song", async () => {
    await handler(makeJob("suno-mashup", { uploadUrlList: URLS, vocals: "song2" }) as never, makeCtx())
    expect(mashupReads.transcribe).toHaveBeenCalledTimes(1)
    expect(mashupReads.transcribe.mock.calls[0]![0]).toBe(URLS[1])
    expect(sentRun().lyrics).toContain("bee0")
    expect(sentRun().lyrics).not.toContain("ay0")
    expect(savedOutput()).toMatchObject({ mashupVocals: "song2", mashupLyricsFrom: { song2: "transcript" } })
  })

  it.each([2, 4, 8] as const)("with %i lines per turn, each song sings that many lines of its heard words before the other", async (linesPerTurn) => {
    await handler(makeJob("suno-mashup", { uploadUrlList: URLS, linesPerTurn }) as never, makeCtx())
    const [first, second] = sentRun().lyrics!.split("\n\n")
    expect(first!.split("\n")).toHaveLength(linesPerTurn)
    expect(first).toMatch(/^ay0 /)
    expect(second!.split("\n")).toHaveLength(linesPerTurn)
    expect(second).toMatch(/^bee0 /)
  })

  it("a song sung in Japanese, read from its file, is singing: its words are sung as heard, with no spaces added (2026-12-05)", async () => {
    // A language with no spaces between its words: counted by spaces, this was one word and read as no singing.
    const japanese = "朝の電車に揺られて、窓の外は桜色。君の笑顔を思い出す。春の風が吹いている。".repeat(4)
    mashupReads.transcribe.mockResolvedValueOnce({ text: japanese, billedDurationSec: 60, cost: 0.003 })
    await handler(makeJob("suno-mashup", { uploadUrlList: URLS, vocals: "song1" }) as never, makeCtx())
    expect(mocks.mockSunoMashup).toHaveBeenCalled()
    expect(sentRun().lyrics!.replace(/\s/g, "")).toBe(japanese)
    expect(savedOutput()).toMatchObject({ mashupLyricsFrom: { song1: "transcript" } })
  })

  it("song1 takes the first song's saved lyrics without reading the file", async () => {
    mashupReads.sources.mockResolvedValueOnce([{ lyrics: "[Verse]\nsaved words here" }, {}])
    await handler(makeJob("suno-mashup", { uploadUrlList: URLS, vocals: "song1" }) as never, makeCtx())
    expect(mashupReads.transcribe).not.toHaveBeenCalled()
    expect(sentRun().lyrics).toContain("saved words here")
  })

  it("a one-song choice whose song has no singing fails before the mashup is asked for", async () => {
    mashupReads.sources.mockResolvedValueOnce([{ sings: false }, {}])
    await expect(handler(makeJob("suno-mashup", { uploadUrlList: URLS, vocals: "song1" }) as never, makeCtx())).rejects.toThrow(/Song 1 has no singing/)
    expect(mocks.mockSunoMashup).not.toHaveBeenCalled()
  })

  it("music-only reads nothing and sends no lyrics and no voice", async () => {
    await handler(makeJob("suno-mashup", { uploadUrlList: URLS, vocals: "music-only", vocalGender: "female" }) as never, makeCtx())
    expect(mashupReads.transcribe).not.toHaveBeenCalled()
    expect(sentRun().lyrics).toBeUndefined()
    expect(sentRun().vocalGender).toBeUndefined()
  })

  it("an older job's instrumental flag still reads as music only", async () => {
    await handler(makeJob("suno-mashup", { uploadUrlList: URLS, instrumental: true }) as never, makeCtx())
    expect(sentRun().lyrics).toBeUndefined()
    expect(savedOutput()).toMatchObject({ mashupVocals: "music-only" })
  })

  it("lyrics sings the words given, as given", async () => {
    await handler(makeJob("suno-mashup", { uploadUrlList: URLS, vocals: "lyrics", lyrics: "[Chorus]\nmy own words" }) as never, makeCtx())
    expect(mashupReads.transcribe).not.toHaveBeenCalled()
    expect(sentRun().lyrics).toBe("[Chorus]\nmy own words")
  })

  it("a job without two songs is refused before anything is read or asked for", async () => {
    for (const uploadUrlList of [undefined, [URLS[0]], [URLS[0], " "]]) {
      const run = handler(makeJob("suno-mashup", { uploadUrlList }) as never, makeCtx())
      await expect(run).rejects.toBeInstanceOf(DeterministicJobError)
    }
    expect(mashupReads.sources).not.toHaveBeenCalled()
    expect(mocks.mockSunoMashup).not.toHaveBeenCalled()
  })

  it("keeps the words it read in the job, so a retry after a failed mashup does not read the songs again", async () => {
    mocks.mockSunoMashup.mockRejectedValueOnce(new Error("upstream down"))
    const job = makeJob("suno-mashup", { uploadUrlList: URLS })
    job.updateData.mockImplementation(async (next: Record<string, unknown>) => { job.data = next as typeof job.data })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("upstream down")
    expect(mashupReads.transcribe).toHaveBeenCalledTimes(2)

    await handler(job as never, makeCtx())
    expect(mashupReads.transcribe).toHaveBeenCalledTimes(2)
    expect((mocks.mockSunoMashup.mock.calls[1]![0] as { lyrics?: string }).lyrics).toContain("bee0")
  })

  describe("lyrics over the limit after the prompt policy", () => {
    afterEach(() => clearPromptPolicies())
    const addsText = (extra: number) => registerPromptPolicy({
      id: "audio",
      apply: (a) => (a.kind === "audio" ? { ...a, prompt: `${a.prompt} ${"x".repeat(extra)}` } : a),
    })
    const stanza = (tag: string, i: number) =>
      `[Verse ${i}]\n${Array.from({ length: 4 }, (_, l) => `${tag} ${i} line ${l} ${"w".repeat(80)}`).join("\n")}`
    const longLyrics = (tag: string) => Array.from({ length: 14 }, (_, i) => stanza(tag, i)).join("\n\n")

    it("the songs' own words are cut at a section to fit, and still sent", async () => {
      mashupReads.sources.mockResolvedValueOnce([{ lyrics: longLyrics("ay") }, { lyrics: longLyrics("bee") }])
      addsText(400)
      await handler(makeJob("suno-mashup", { uploadUrlList: URLS }) as never, makeCtx())
      const sent = sentRun().lyrics!
      expect(sent.length).toBeLessThanOrEqual(SUNO_MASHUP_LYRICS_MAX)
      expect(sent).toContain("ay 0 line 0")
      expect(sent).toContain("bee 0 line 0")
    })

    it("the person's own lyrics are never cut: over the limit, the run is refused", async () => {
      addsText(400)
      const own = "y".repeat(SUNO_MASHUP_LYRICS_MAX - 100)
      const run = handler(makeJob("suno-mashup", { uploadUrlList: URLS, vocals: "lyrics", lyrics: own }) as never, makeCtx())
      await expect(run).rejects.toBeInstanceOf(DeterministicJobError)
      expect(mocks.mockSunoMashup).not.toHaveBeenCalled()
    })
  })
})

describe("suno-replace-section handler", () => {
  const handler = sunoHandlers["suno-replace-section"]

  it("happy path: replaces section, uploads, saves metadata", async () => {
    const job = makeJob("suno-replace-section", { taskId: "suno-task-1", audioId: "audio-1", infillStartS: 10, infillEndS: 20, prompt: "new verse", tags: "rock" })
    await handler(job as never, makeCtx())

    expect(mocks.mockSunoReplaceSection).toHaveBeenCalledWith(
      expect.objectContaining({ audioId: "audio-1", infillStartS: 10, infillEndS: 20, prompt: "new verse", tags: "rock" }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://suno.example.com/track.mp3", "job-1", "audio", "user-1")
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })

  const SECTION = { taskId: "suno-task-1", audioId: "audio-1", infillStartS: 10, infillEndS: 20, prompt: "new verse", tags: "rock" }
  const sentSection = () => mocks.mockSunoReplaceSection.mock.calls[0]![0] as { title?: string; fullLyrics?: string }

  it("a request without a title or full lyrics takes the song's own from the provider's record", async () => {
    mashupReads.trackTexts.mockResolvedValueOnce([{ id: "other", title: "No", lyrics: "no" }, { id: "audio-1", title: "The Song", lyrics: "[Verse]\nits words" }])
    await handler(makeJob("suno-replace-section", SECTION) as never, makeCtx())
    expect(mashupReads.trackTexts).toHaveBeenCalledWith("suno-task-1")
    expect(sentSection()).toMatchObject({ title: "The Song", fullLyrics: "[Verse]\nits words" })
  })

  it("the request's own title and full lyrics are kept, and the record is not read", async () => {
    await handler(makeJob("suno-replace-section", { ...SECTION, title: "Mine", fullLyrics: "my words" }) as never, makeCtx())
    expect(mashupReads.trackTexts).not.toHaveBeenCalled()
    expect(sentSection()).toMatchObject({ title: "Mine", fullLyrics: "my words" })
  })

  it("a song the record cannot describe takes the fallback title and the new section's words", async () => {
    await handler(makeJob("suno-replace-section", SECTION) as never, makeCtx())
    expect(sentSection()).toMatchObject({ title: "Untitled", fullLyrics: "new verse" })
  })

  it("throws when no tracks returned", async () => {
    mocks.mockSunoReplaceSection.mockResolvedValueOnce({ taskId: "suno-task-1", tracks: [] })
    const job = makeJob("suno-replace-section", { taskId: "suno-task-1", audioId: "audio-1", infillStartS: 10, infillEndS: 20, prompt: "new", tags: "rock" })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("Suno replace-section returned no tracks")
  })
})

describe("suno-add-instrumental handler", () => {
  const handler = sunoHandlers["suno-add-instrumental"]

  it("happy path: a workflow job with ids alone resolves the file and the style, adds instrumental, uploads, saves metadata", async () => {
    const job = makeJob("suno-add-instrumental", { taskId: "suno-task-1", audioId: "audio-1" })
    await handler(job as never, makeCtx())

    expect(addTrackSource.resolve).toHaveBeenCalledWith(expect.objectContaining({ jobType: "suno-add-instrumental", userId: "user-1", taskId: "suno-task-1", audioId: "audio-1" }))
    expect(mocks.mockSunoAddInstrumental).toHaveBeenCalledWith(
      expect.objectContaining({ uploadUrl: "https://cdn.nodaro.ai/audios/original.wav", style: "original style", title: "Original" }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://suno.example.com/track.mp3", "job-1", "audio", "user-1")
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })

  it("the direction reaches the provider call; a prompt is never sent on Add Instrumental", async () => {
    const job = makeJob("suno-add-instrumental", {
      uploadUrl: "https://cdn.example.com/vocal.mp3", style: "acoustic", title: "T", prompt: "x", negativeTags: "drums",
      vocalGender: "male", styleWeight: 0.4, weirdnessConstraint: 0.3, audioWeight: 0.9, model: "V6_MINI",
    })
    await handler(job as never, makeCtx())
    const run = mocks.mockSunoAddInstrumental.mock.calls[0][0]
    expect(run).toMatchObject({ uploadUrl: "https://cdn.example.com/vocal.mp3", style: "acoustic", title: "T", negativeTags: "drums", vocalGender: "male", styleWeight: 0.4, weirdnessConstraint: 0.3, audioWeight: 0.9, model: "V6_MINI" })
    expect(run.prompt).toBeUndefined()
  })

  it("throws when no tracks returned", async () => {
    mocks.mockSunoAddInstrumental.mockResolvedValueOnce({ taskId: "suno-task-1", tracks: [] })
    const job = makeJob("suno-add-instrumental", { taskId: "suno-task-1", audioId: "audio-1" })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("Suno add-instrumental returned no tracks")
  })
})

describe("suno-add-vocals handler", () => {
  const handler = sunoHandlers["suno-add-vocals"]

  it("happy path: adds vocals, uploads, saves metadata", async () => {
    const job = makeJob("suno-add-vocals", { taskId: "suno-task-1", audioId: "audio-1" })
    await handler(job as never, makeCtx())

    expect(mocks.mockSunoAddVocals).toHaveBeenCalledWith(
      expect.objectContaining({ uploadUrl: "https://cdn.nodaro.ai/audios/original.wav", style: "original style" }),
      expect.objectContaining({ onTaskCreated: expect.any(Function), modelKey: "suno-add-vocals" }),
    )
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://suno.example.com/track.mp3", "job-1", "audio", "user-1")
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })

  it("the lyrics, the voice and the rest of the direction reach the provider call", async () => {
    const job = makeJob("suno-add-vocals", {
      uploadUrl: "https://cdn.example.com/beat.mp3", prompt: "[Chorus] la la", style: "soul", negativeTags: "rap",
      vocalGender: "female", styleWeight: 0.7, weirdnessConstraint: 0.1, audioWeight: 0.8,
    })
    await handler(job as never, makeCtx())
    expect(mocks.mockSunoAddVocals.mock.calls[0][0]).toMatchObject({
      uploadUrl: "https://cdn.example.com/beat.mp3", prompt: "[Chorus] la la", style: "soul", negativeTags: "rap",
      vocalGender: "female", styleWeight: 0.7, weirdnessConstraint: 0.1, audioWeight: 0.8,
    })
  })

  it("lyrics over the provider's limit are refused (refunded), never cut — a cut would drop what the prompt policy added", async () => {
    const job = makeJob("suno-add-vocals", { uploadUrl: "https://cdn.example.com/beat.mp3", style: "soul", prompt: "p".repeat(5001) })
    await expect(handler(job as never, makeCtx())).rejects.toThrow(/at most 5000/)
    expect(mocks.mockSunoAddVocals).not.toHaveBeenCalled()
  })

  it("a workflow run's link to a social page is refused before the provider is called", async () => {
    const job = makeJob("suno-add-vocals", { uploadUrl: "https://www.youtube.com/watch?v=abc", style: "soul" })
    await expect(handler(job as never, makeCtx())).rejects.toThrow(/direct link/)
    expect(mocks.mockSunoAddVocals).not.toHaveBeenCalled()
  })

  it("a run with no style to take fails before the provider is called (refunded), with the route's message", async () => {
    addTrackSource.resolve.mockResolvedValueOnce({ ok: false, status: 400, code: "suno_add_track_style", message: "Write a style for the new layer" })
    const job = makeJob("suno-add-vocals", { uploadUrl: "https://cdn.example.com/beat.mp3" })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("Write a style for the new layer")
    expect(mocks.mockSunoAddVocals).not.toHaveBeenCalled()
  })

  it("throws when no tracks returned", async () => {
    mocks.mockSunoAddVocals.mockResolvedValueOnce({ taskId: "suno-task-1", tracks: [] })
    const job = makeJob("suno-add-vocals", { taskId: "suno-task-1", audioId: "audio-1" })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("Suno add-vocals returned no tracks")
  })
})

describe("suno-convert-wav handler", () => {
  const handler = sunoHandlers["suno-convert-wav"]

  it("happy path: converts to WAV, uploads, saves metadata", async () => {
    const job = makeJob("suno-convert-wav", { taskId: "suno-task-1", audioId: "audio-1" })
    await handler(job as never, makeCtx())

    expect(mocks.mockSunoConvertWav).toHaveBeenCalledWith(
      { taskId: "suno-task-1", audioId: "audio-1" },
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://suno.example.com/track.wav", "job-1", "audio", "user-1")
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: { audioUrl: "https://r2.example.com/audio/job-1.mp3", sunoTaskId: "suno-task-1" },
    }))
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })
})

describe("suno-upload-extend handler", () => {
  const handler = sunoHandlers["suno-upload-extend"]

  it("happy path with non-social URL", async () => {
    const job = makeJob("suno-upload-extend", { uploadUrl: "https://example.com/song.mp3", continueAt: 60 })
    await handler(job as never, makeCtx())

    expect(mocks.mockDownloadAudioToR2).not.toHaveBeenCalled()
    expect(mocks.mockSunoUploadExtend).toHaveBeenCalledWith(
      expect.objectContaining({ uploadUrl: "https://example.com/song.mp3", continueAt: 60 }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })

  it("downloads audio first for social URLs", async () => {
    mocks.mockIsSocialUrl.mockReturnValueOnce(true)
    const job = makeJob("suno-upload-extend", { uploadUrl: "https://youtube.com/watch?v=abc", continueAt: 30 })
    await handler(job as never, makeCtx())

    // The job's own copy: its scratch folder, emptied when the job ends (decided 2026-10-09).
    // The import rights ride along: the job's owner, the confirmation its route put in the job data; no way in named = none.
    expect(mocks.mockDownloadAudioToR2).toHaveBeenCalledWith(
      "https://youtube.com/watch?v=abc",
      { userId: "user-1", confirmationId: null, lane: "route", requestId: "job-1", via: null, appId: null, authorizationId: null },
      { scratchJobId: "job-1" },
    )
    expect(mocks.mockSunoUploadExtend).toHaveBeenCalledWith(
      expect.objectContaining({ uploadUrl: "https://r2.example.com/downloads/audio.mp3" }),
      expect.objectContaining({ onTaskCreated: expect.any(Function) }),
    )
  })

  it("throws when no tracks returned", async () => {
    mocks.mockSunoUploadExtend.mockResolvedValueOnce({ taskId: "suno-task-1", tracks: [] })
    const job = makeJob("suno-upload-extend", { uploadUrl: "https://example.com/song.mp3", continueAt: 60 })
    await expect(handler(job as never, makeCtx())).rejects.toThrow("Suno upload-extend returned no tracks")
  })
})

describe("shared suno handler behavior", () => {
  it("returns early when cancelled", async () => {
    mocks.mockShouldSaveJobResult.mockResolvedValueOnce(false)
    const handler = sunoHandlers["suno-generate"]
    const job = makeJob("suno-generate", { prompt: "cancel" })
    await handler(job as never, makeCtx())
    expect(mocks.mockMarkJobCompleted).not.toHaveBeenCalled()
    expect(mocks.mockCommitJobCredits).not.toHaveBeenCalled()
  })
})

describe("bespoke operations replay on the connected cloud when this install has no KIE key (#643)", () => {
  // The .env trap: a developer backend/.env carries a real KIE key, which would
  // silently route every one of these tests down the LOCAL branch. Pin the
  // config rather than inherit ambient env, and restore it after.
  const originalKieKey = config.KIE_API_KEY

  beforeEach(() => {
    config.KIE_API_KEY = ""
    mocks.mockIsNodaroConnected.mockResolvedValue(true)
  })

  afterEach(() => {
    config.KIE_API_KEY = originalKieKey
    mocks.mockIsNodaroConnected.mockResolvedValue(false)
  })

  it("a node unit's tracks job (Suno Speech) is never relayed: its own call runs, so a keyless install hears the missing-key message, not a relay refusal", async () => {
    const call = vi.fn().mockResolvedValue(SUNO_RESULT)
    await runSunoTracksJob(makeJob("suno-speech", { mode: "brief", prompt: "x" }) as never, makeCtx() as never, "Suno Speech returned no takes", call, 0.06, { sunoTrackKind: "speech" })
    expect(call).toHaveBeenCalledTimes(1)
    expect(mocks.mockRunJobOnCloud).not.toHaveBeenCalled()
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      provider: "kie",
      provider_cost: 0.06,
      output_data: expect.objectContaining({ sunoTrackKind: "speech" }),
    }))
  })

  it("suno-add-vocals is relayed with the file, the style and the title resolved here, never the ids the cloud could not look up", async () => {
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({ sunoTracks: [{ id: "c1", audioUrl: "https://cloud.example/out.mp3" }], sunoTaskId: "cloud-task" })
    await sunoHandlers["suno-add-vocals"]!(makeJob("suno-add-vocals", { taskId: "t-1", audioId: "a-1", prompt: "la la", vocalGender: "female", usageLogId: "usage-1" }) as never, makeCtx() as never)
    const [jobType, payload] = mocks.mockRunJobOnCloud.mock.calls[0]
    expect(jobType).toBe("suno-add-vocals")
    expect(payload).toMatchObject({ uploadUrl: "https://cdn.nodaro.ai/audios/original.wav", style: "original style", title: "Original", prompt: "la la", vocalGender: "female" })
    expect(payload).not.toHaveProperty("taskId")
    expect(payload).not.toHaveProperty("audioId")
    expect(mocks.mockSunoAddVocals).not.toHaveBeenCalled()
  })

  it("suno-mashup with one song's words relays the choice when our records do not hold that song's words", async () => {
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({ sunoTracks: [{ id: "c1", audioUrl: "https://cloud.example/out.mp3" }], sunoTaskId: "cloud-task" })
    await sunoHandlers["suno-mashup"]!(makeJob("suno-mashup", { uploadUrlList: ["https://x/a.mp3", "https://x/b.mp3"], vocals: "song2" }) as never, makeCtx() as never)
    const [jobType, payload] = mocks.mockRunJobOnCloud.mock.calls[0]
    expect(jobType).toBe("suno-mashup")
    expect(payload).toMatchObject({ vocals: "song2" })
    expect(payload).not.toHaveProperty("lyrics")
    expect(mashupReads.transcribe).not.toHaveBeenCalled()
    expect(mocks.mockSunoMashup).not.toHaveBeenCalled()
  })

  it("suno-mashup with one song's words relays that song's lyrics when our records hold them", async () => {
    mashupReads.sources.mockResolvedValueOnce([{}, { lyrics: "[Verse]\nsecond song words" }])
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({ sunoTracks: [{ id: "c1", audioUrl: "https://cloud.example/out.mp3" }], sunoTaskId: "cloud-task" })
    await sunoHandlers["suno-mashup"]!(makeJob("suno-mashup", { uploadUrlList: ["https://x/a.mp3", "https://x/b.mp3"], vocals: "song2" }) as never, makeCtx() as never)
    const [, payload] = mocks.mockRunJobOnCloud.mock.calls[0]
    expect(payload).toMatchObject({ lyrics: "[Verse]\nsecond song words" })
    expect(payload).not.toHaveProperty("vocals")
  })

  it("suno-lyrics: cloud text passes straight through — no media, no R2", async () => {
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({
      lyrics: [{ text: "la la", title: "Song" }],
      sunoTaskId: "cloud-task-9",
    })
    await sunoHandlers["suno-lyrics"]!(makeJob("suno-lyrics", { prompt: "a love song" }) as never, makeCtx() as never)

    expect(mocks.mockRunJobOnCloud).toHaveBeenCalledWith(
      "suno-lyrics",
      expect.objectContaining({ prompt: "a love song" }),
      expect.any(Function),
    )
    expect(mocks.mockSunoLyrics).not.toHaveBeenCalled()
    expect(mocks.mockUploadToR2).not.toHaveBeenCalled()
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: { lyrics: [{ text: "la la", title: "Song" }], sunoTaskId: "cloud-task-9" },
    }))
    expect(mocks.mockCommitJobCredits).toHaveBeenCalledWith("usage-1", "job-1")
  })

  it("suno-music-video: cloud video is re-hosted and the thumbnail regenerated locally", async () => {
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({
      videoUrl: "https://cloud.example.com/mv.mp4",
      thumbnailUrl: "https://cloud.example.com/mv.jpg",
      sunoTaskId: "cloud-task-9",
    })
    await sunoHandlers["suno-music-video"]!(
      makeJob("suno-music-video", { taskId: "t-1", audioId: "a-1" }) as never,
      makeCtx() as never,
    )

    expect(mocks.mockSunoMusicVideo).not.toHaveBeenCalled()
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://cloud.example.com/mv.mp4", "job-1", "video", "user-1")
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: {
        videoUrl: "https://r2.example.com/audio/job-1.mp3",
        thumbnailUrl: "https://r2.example.com/thumbs/job-1.jpg",
        sunoTaskId: "cloud-task-9",
      },
    }))
  })

  it("suno-convert-wav: cloud wav is re-hosted into THIS instance's R2", async () => {
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({
      audioUrl: "https://cloud.example.com/track.wav",
      sunoTaskId: "cloud-task-9",
    })
    await sunoHandlers["suno-convert-wav"]!(
      makeJob("suno-convert-wav", { taskId: "t-1", audioId: "a-1" }) as never,
      makeCtx() as never,
    )

    expect(mocks.mockSunoConvertWav).not.toHaveBeenCalled()
    expect(mocks.mockUploadToR2).toHaveBeenCalledWith("https://cloud.example.com/track.wav", "job-1", "audio", "user-1")
    expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith("job-1", expect.objectContaining({
      output_data: { audioUrl: "https://r2.example.com/audio/job-1.mp3", sunoTaskId: "cloud-task-9" },
    }))
  })

  it.each(["suno-cover", "suno-upload-extend"] as const)("%s: a social link as the source is read and its confirmation spent before the relay (the cloud fetches it on this account's behalf)", async (jobType) => {
    const confirmationId = "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e01"
    const page = "https://www.youtube.com/watch?v=abc"
    mocks.mockIsSocialUrl.mockReturnValue(true)
    gate.steps.length = 0
    gate.requireImportAllowed.mockImplementationOnce(async () => { gate.steps.push("read") })
    gate.spendImportConfirmation.mockImplementationOnce(async () => { gate.steps.push("spend"); return confirmationId })
    mocks.mockRunJobOnCloud.mockImplementationOnce(async () => {
      gate.steps.push("relay")
      return { sunoTracks: [{ id: "t1", audioUrl: "https://cloud.example.com/a.mp3" }], sunoTaskId: "cloud-task-9" }
    })
    const data = jobType === "suno-cover"
      ? { prompt: "jazz cover", uploadUrl: page, confirmationId }
      : { uploadUrl: page, continueAt: 30, confirmationId }
    await sunoHandlers[jobType]!(makeJob(jobType, data) as never, makeCtx() as never)
    const rights = { userId: "user-1", confirmationId, lane: "route", requestId: "job-1", via: null, appId: null, authorizationId: null }
    expect(gate.requireImportAllowed).toHaveBeenCalledWith(page, rights)
    expect(gate.spendImportConfirmation).toHaveBeenCalledWith(page, rights)
    expect(gate.steps).toEqual(["read", "spend", "relay"])
    expect(mocks.mockDownloadAudioToR2).not.toHaveBeenCalled()
    mocks.mockIsSocialUrl.mockReturnValue(false)
  })

  it("a refusal before the relay sends nothing to the cloud", async () => {
    mocks.mockIsSocialUrl.mockReturnValue(true)
    gate.requireImportAllowed.mockRejectedValueOnce(Object.assign(new Error("Confirm first."), { code: "rights_confirmation_required" }))
    await expect(
      sunoHandlers["suno-cover"]!(makeJob("suno-cover", { prompt: "jazz cover", uploadUrl: "https://www.youtube.com/watch?v=abc" }) as never, makeCtx() as never),
    ).rejects.toMatchObject({ code: "rights_confirmation_required" })
    expect(gate.spendImportConfirmation).not.toHaveBeenCalled()
    expect(mocks.mockRunJobOnCloud).not.toHaveBeenCalled()
    mocks.mockIsSocialUrl.mockReturnValue(false)
  })

  it("a file as the source is relayed without the gate", async () => {
    mocks.mockRunJobOnCloud.mockResolvedValueOnce({ sunoTracks: [{ id: "t1", audioUrl: "https://cloud.example.com/a.mp3" }], sunoTaskId: "cloud-task-9" })
    await sunoHandlers["suno-cover"]!(makeJob("suno-cover", { prompt: "jazz cover", uploadUrl: "https://example.com/song.mp3" }) as never, makeCtx() as never)
    expect(gate.requireImportAllowed).not.toHaveBeenCalled()
    expect(mocks.mockRunJobOnCloud).toHaveBeenCalled()
  })

  it.each(["suno-cover", "suno-upload-extend"] as const)("%s: whether to relay is asked once, so a connection that comes up mid-job never relays a link the gate did not read", async (jobType) => {
    mocks.mockIsSocialUrl.mockReturnValue(true)
    // Not connected when asked, connected a moment later.
    mocks.mockIsNodaroConnected.mockResolvedValueOnce(false).mockResolvedValue(true)
    const data = jobType === "suno-cover"
      ? { prompt: "jazz cover", uploadUrl: "https://www.youtube.com/watch?v=abc" }
      : { uploadUrl: "https://www.youtube.com/watch?v=abc", continueAt: 30 }
    // The local path takes over from here; how it ends is not this test's.
    await sunoHandlers[jobType]!(makeJob(jobType, data) as never, makeCtx() as never).catch(() => undefined)
    expect(mocks.mockIsNodaroConnected).toHaveBeenCalledOnce()
    expect(mocks.mockRunJobOnCloud).not.toHaveBeenCalled()
    mocks.mockIsSocialUrl.mockReturnValue(false)
  })

  it("a keyed install never calls the cloud — a local key always wins", async () => {
    config.KIE_API_KEY = "local-key"
    await sunoHandlers["suno-convert-wav"]!(
      makeJob("suno-convert-wav", { taskId: "t-1", audioId: "a-1" }) as never,
      makeCtx() as never,
    )
    expect(mocks.mockRunJobOnCloud).not.toHaveBeenCalled()
    expect(mocks.mockSunoConvertWav).toHaveBeenCalled()
  })

  it("an empty cloud result fails loudly instead of completing empty", async () => {
    mocks.mockRunJobOnCloud.mockResolvedValue({})
    await expect(
      sunoHandlers["suno-lyrics"]!(makeJob("suno-lyrics", { prompt: "p" }) as never, makeCtx() as never),
    ).rejects.toThrow("no lyrics")
    await expect(
      sunoHandlers["suno-music-video"]!(makeJob("suno-music-video", { taskId: "t", audioId: "a" }) as never, makeCtx() as never),
    ).rejects.toThrow("no music video")
    await expect(
      sunoHandlers["suno-convert-wav"]!(makeJob("suno-convert-wav", { taskId: "t", audioId: "a" }) as never, makeCtx() as never),
    ).rejects.toThrow("no WAV")
    expect(mocks.mockMarkJobCompleted).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// B3 egress seam — every suno create funnel must receive OUR non-null modelKey
// in the PRODUCTION path. The funnel-level egress test supplies the key itself;
// this proves the WORKER HANDLER threads it (it used to pass bare
// `{ onTaskCreated }` → the seam saw modelKey:null on a billed create). The key
// mirrors each route's reservation identifier EXACTLY: version-aware for
// generate/cover/extend, op-key elsewhere (separate: suno-separate.test.ts).
// ---------------------------------------------------------------------------
describe("B3 egress: handlers thread OUR modelKey into the create funnel", () => {
  const mockFor: Record<string, ReturnType<typeof vi.fn>> = {
    "suno-generate": mocks.mockSunoGenerate,
    "suno-cover": mocks.mockSunoCover,
    "suno-extend": mocks.mockSunoExtend,
    "suno-lyrics": mocks.mockSunoLyrics,
    "suno-music-video": mocks.mockSunoMusicVideo,
    "suno-mashup": mocks.mockSunoMashup,
    "suno-replace-section": mocks.mockSunoReplaceSection,
    "suno-add-instrumental": mocks.mockSunoAddInstrumental,
    "suno-add-vocals": mocks.mockSunoAddVocals,
    "suno-convert-wav": mocks.mockSunoConvertWav,
    "suno-upload-extend": mocks.mockSunoUploadExtend,
  }

  // [jobType, jobData, expectedModelKey]
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ["suno-generate", { prompt: "p", model: "V6" }, "suno-v6"],
    ["suno-generate", { prompt: "p", model: "V6_WILD" }, "suno-v6_wild"],
    ["suno-generate", { prompt: "p", model: "V6_MINI" }, "suno-v6_mini"],
    ["suno-generate", { prompt: "p", model: "V5_5" }, "suno-v5_5"],
    ["suno-generate", { prompt: "p", model: "V5" }, "suno-v5"],
    ["suno-generate", { prompt: "p" }, "suno-generate"], // no model → op fallback (mirrors route)
    ["suno-cover", { prompt: "p", uploadUrl: "https://x/a.mp3", model: "V5" }, "suno-v5"],
    ["suno-cover", { prompt: "p", uploadUrl: "https://x/a.mp3" }, "suno-cover"],
    ["suno-extend", { audioId: "a-1", model: "V5_5" }, "suno-v5_5"],
    ["suno-extend", { audioId: "a-1" }, "suno-extend"],
    ["suno-lyrics", { prompt: "p" }, "suno-lyrics"],
    ["suno-music-video", { taskId: "t", audioId: "a" }, "suno-music-video"],
    ["suno-mashup", { uploadUrlList: ["https://x/a.mp3", "https://x/b.mp3"] }, "suno-mashup"],
    ["suno-replace-section", { taskId: "t", audioId: "a", infillStartS: 1, infillEndS: 2, prompt: "p", tags: "r" }, "suno-replace-section"],
    ["suno-add-instrumental", { taskId: "t", audioId: "a" }, "suno-add-instrumental"],
    ["suno-add-vocals", { taskId: "t", audioId: "a" }, "suno-add-vocals"],
    ["suno-convert-wav", { taskId: "t", audioId: "a" }, "suno-convert-wav"],
    ["suno-upload-extend", { uploadUrl: "https://x/a.mp3", continueAt: 30 }, "suno-upload-extend"],
  ]

  for (const [jobType, data, expected] of cases) {
    const label = data.model ? `${jobType} (model ${data.model})` : jobType
    it(`${label} → modelKey "${expected}"`, async () => {
      await sunoHandlers[jobType]!(makeJob(jobType, data) as never, makeCtx() as never)
      const mock = mockFor[jobType]!
      expect(mock).toHaveBeenCalledTimes(1)
      const reconcileOpts = mock.mock.calls[0][1] as { modelKey?: string | null; onTaskCreated?: unknown }
      expect(reconcileOpts.modelKey).toBe(expected)
      // onTaskCreated must survive alongside the new key (reconciliation wiring).
      expect(reconcileOpts.onTaskCreated).toEqual(expect.any(Function))
    })
  }
})

// ---------------------------------------------------------------------------
// jobs.provider attribution (#753) — suno.ts finalizes via markJobCompleted
// directly (never through job-finalize.ts), so it is the only writer of the
// provider column for Suno jobs. Every finalize tail takes a REQUIRED
// SunoProviderUsed; these tests pin the value per lane so a new completion
// path cannot silently leave jobs.provider NULL again.
// ---------------------------------------------------------------------------
describe("jobs.provider attribution (#753)", () => {
  describe("local KIE path records provider: 'kie'", () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["suno-generate", { prompt: "p" }],                       // finalizeSunoJob
      ["suno-lyrics", { prompt: "p" }],                         // finalizeSunoLyrics
      ["suno-music-video", { taskId: "t", audioId: "a" }],      // finalizeSunoMusicVideo
      ["suno-convert-wav", { taskId: "t", audioId: "a" }],      // finalizeSunoConvertWav
    ]
    for (const [jobType, data] of cases) {
      it(`${jobType} completes with provider: "kie"`, async () => {
        await sunoHandlers[jobType]!(makeJob(jobType, data) as never, makeCtx() as never)
        expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith(
          "job-1",
          expect.objectContaining({ provider: "kie" }),
        )
      })
    }
  })

  describe("cloud-replay path records provider: 'nodaro'", () => {
    const originalKieKey = config.KIE_API_KEY
    beforeEach(() => {
      config.KIE_API_KEY = ""
      mocks.mockIsNodaroConnected.mockResolvedValue(true)
    })
    afterEach(() => {
      config.KIE_API_KEY = originalKieKey
      mocks.mockIsNodaroConnected.mockResolvedValue(false)
    })

    it("suno-generate (multi-track tail) completes with provider: 'nodaro'", async () => {
      mocks.mockRunJobOnCloud.mockResolvedValueOnce({
        sunoTaskId: "cloud-task",
        sunoTracks: [{ audioUrl: "https://cloud.example.com/track.mp3", id: "c-1", title: "Cloud Song" }],
      })
      await sunoHandlers["suno-generate"]!(makeJob("suno-generate", { prompt: "p" }) as never, makeCtx() as never)
      expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith(
        "job-1",
        expect.objectContaining({ provider: "nodaro" }),
      )
    })

    it("suno-lyrics (bespoke tail) completes with provider: 'nodaro'", async () => {
      mocks.mockRunJobOnCloud.mockResolvedValueOnce({
        sunoTaskId: "cloud-task",
        lyrics: [{ text: "la la", title: "t" }],
      })
      await sunoHandlers["suno-lyrics"]!(makeJob("suno-lyrics", { prompt: "p" }) as never, makeCtx() as never)
      expect(mocks.mockMarkJobCompleted).toHaveBeenCalledWith(
        "job-1",
        expect.objectContaining({ provider: "nodaro" }),
      )
    })
  })
})

describe("suno cover and upload-extend on a deployment that turned link imports off (a run reaches them without the route)", () => {
  withLinkImportsOff()

  it.each(["suno-cover", "suno-upload-extend"] as const)("%s refuses a direct file on another site before the provider", async (jobType) => {
    const data = jobType === "suno-cover"
      ? { prompt: "jazz cover", uploadUrl: "https://example.com/song.mp3" }
      : { uploadUrl: "https://example.com/song.mp3", continueAt: 30 }
    await expect(sunoHandlers[jobType]!(makeJob(jobType, data) as never, makeCtx() as never)).rejects.toMatchObject({ code: "link_imports_disabled" })
    expect(mocks.mockSunoCover).not.toHaveBeenCalled()
    expect(mocks.mockDownloadAudioToR2).not.toHaveBeenCalled()
  })
})
