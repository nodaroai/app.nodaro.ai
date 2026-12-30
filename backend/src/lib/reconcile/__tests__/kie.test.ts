import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => {
  const pollKieTaskMock = vi.fn()
  const pollVeoTaskMock = vi.fn()
  const runVeo1080pTaskMock = vi.fn()
  const pollKling3TaskMock = vi.fn()
  const pollKontextTaskMock = vi.fn()
  const pollLumaTaskMock = vi.fn()
  const pollRunwayTaskMock = vi.fn()
  const pollAlephTaskMock = vi.fn()
  const pollSunoTaskMock = vi.fn()
  const pollSunoMarketTracksMock = vi.fn()
  const uploadToR2Mock = vi.fn()
  const finalizeMock = vi.fn().mockResolvedValue({ ok: true })
  const refundMock = vi.fn().mockResolvedValue(undefined)
  const recoverEntityMock = vi.fn().mockResolvedValue(undefined)
  const resubmitMock = vi.fn().mockResolvedValue({ outcome: "stands" })

  // KieError subclass — matches the real one's name property so the runtime
  // check `err instanceof KieError` works inside the handler.
  class FakeKieError extends Error {
    isUpstreamFailure: boolean
    internalDetails: string
    /** Set by the real poll clients from the provider's bare failMsg. */
    contentPolicyClass: "copyright" | "likeness" | "safety" | null = null
    inputVideoRefused = false
    inputImageRefused = false
    promptRefused = false
    audioRefused = false
    constructor(message: string, isUpstreamFailure = false, internalDetails = "task failed: [500] raw provider text") {
      super(message)
      this.name = "KieError"
      this.isUpstreamFailure = isUpstreamFailure
      this.internalDetails = internalDetails
    }
  }

  // Supabase chain — supports both SELECT (for bumpAttempts) and UPDATE
  // (for bumpAttempts + markFailed). Per-table dispatch.
  const jobsSingleMock = vi.fn().mockResolvedValue({
    data: { reconcile_attempts: 0 },
    error: null,
  })
  const jobsSelectEqMock = vi.fn(() => ({ single: jobsSingleMock }))
  const jobsSelectMock = vi.fn(() => ({ eq: jobsSelectEqMock }))

  // markJobFailed (lib/job-failure.ts) ends its CAS with `.select("id")` and
  // reads the returned rows to answer "did WE flip it?" — the mock must model
  // that or every migrated writer sees a lost race.
  const jobsUpdateCasSelectMock = vi.fn().mockResolvedValue({ data: [{ id: "j-1" }], error: null })
  const jobsUpdateInMock = vi.fn(() => ({ select: jobsUpdateCasSelectMock }))
  const jobsUpdateEqMock = vi.fn(() => ({
    in: jobsUpdateInMock,
    // For bumpAttempts, the chain ends at .eq() — no .in()
    then: undefined,
  }))
  // Mock the chain for bumpAttempts (.update().eq()) and markFailed
  // (.update().eq().in(["pending","processing"])) by returning a thenable that
  // resolves directly when awaited.
  const jobsUpdateMock = vi.fn((arg: Record<string, unknown>) => {
    void arg
    return {
      eq: vi.fn((col: string, val: string) => {
        if (col === "id") {
          // Return an object that has both .in() (for markFailed) and is awaitable (for bumpAttempts)
          return Object.assign(
            Promise.resolve({ data: null, error: null }) as Promise<{ data: null; error: null }> & { in: typeof jobsUpdateInMock },
            { in: jobsUpdateInMock },
          )
        }
        return { in: jobsUpdateInMock }
      }),
    }
  })

  const fromMock = vi.fn((_table: string) => ({
    select: jobsSelectMock,
    update: jobsUpdateMock,
  }))

  return {
    pollKieTaskMock,
    pollVeoTaskMock,
    runVeo1080pTaskMock,
    pollKling3TaskMock,
    pollKontextTaskMock,
    pollLumaTaskMock,
    pollRunwayTaskMock,
    pollAlephTaskMock,
    pollSunoTaskMock,
    pollSunoMarketTracksMock,
    uploadToR2Mock,
    finalizeMock,
    refundMock,
    recoverEntityMock,
    resubmitMock,
    FakeKieError,
    jobsUpdateMock,
    jobsUpdateInMock,
    fromMock,
    jobsSingleMock,
  }
})

vi.mock("../../supabase.js", () => ({
  supabase: { from: mocks.fromMock },
}))

vi.mock("../../../providers/kie/client.js", () => ({
  pollKieTask: mocks.pollKieTaskMock,
  pollVeoTask: mocks.pollVeoTaskMock,
  runVeo1080pTask: mocks.runVeo1080pTaskMock,
  KieError: mocks.FakeKieError,
  isUpstreamKieFailure: (err: unknown) =>
    err instanceof mocks.FakeKieError && err.isUpstreamFailure,
}))

vi.mock("../seedance-edit-resubmit.js", () => ({
  resubmitSeedanceEdit: mocks.resubmitMock,
}))

vi.mock("../../../providers/kie/kling3-client.js", () => ({
  pollKling3TaskRecord: mocks.pollKling3TaskMock,
}))

vi.mock("../../../providers/kie/kontext-client.js", () => ({
  pollKontextTask: mocks.pollKontextTaskMock,
}))

vi.mock("../../../providers/kie/luma-client.js", () => ({
  pollLumaTask: mocks.pollLumaTaskMock,
}))

vi.mock("../../../providers/kie/runway-client.js", () => ({
  pollRunwayTask: mocks.pollRunwayTaskMock,
  pollAlephTask: mocks.pollAlephTaskMock,
}))

// Only the poll is replaced: the pure helpers (how a track is stored) are the real ones.
vi.mock("../../../providers/kie/suno-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/kie/suno-client.js")>()),
  pollSunoTask: mocks.pollSunoTaskMock,
}))

// The market lane's poll (Suno Speech, a cover by id): only ever a poll here.
vi.mock("../../../providers/kie/suno-market.js", () => ({
  pollSunoMarketTracks: mocks.pollSunoMarketTracksMock,
  SUNO_SPEECH_PROVIDER_COST_USD: 0.06,
  SUNO_MASHUP_PROVIDER_COST_USD: 0.12,
}))

vi.mock("../../storage.js", () => ({
  uploadToR2: mocks.uploadToR2Mock,
  uploadBufferToR2: vi.fn(),
  uploadFileToR2: vi.fn(),
  uploadFileWithKeyToR2: vi.fn(),
}))

vi.mock("../../job-finalize.js", async (importOriginal) => {
  // isFinalizeJobType + NOT_GENERIC_RECOVERABLE are pure lookups over static
  // sets — keep the REAL ones so the narrowing under test is the real thing,
  // not a re-declared copy that could drift from job-finalize.ts.
  const actual = await importOriginal<typeof import("../../job-finalize.js")>()
  return {
    ...actual,
    finalizeJobWithMedia: mocks.finalizeMock,
  }
})

vi.mock("../../credits-job-lifecycle.js", () => ({
  refundReservedCreditsForJob: mocks.refundMock,
}))

// The Seedance reference-video settlement (core shim over the ee helper): the
// generic recovery must measure like the worker would, or a run whose worker
// died pays the whole worst-case reservation.
const settle = vi.hoisted(() => ({
  measure: vi.fn(async (_args: Record<string, unknown>): Promise<number | undefined> => undefined),
  delivered: {} as { deliveredSec?: number },
}))
vi.mock("../../gpt-image-2-6-settle.js", () => ({
  gptImage26AutoSettledBase: async (k: number | undefined) => (k === undefined ? undefined : Math.ceil(k * 2.5)),
}))

// The recovery takes one measurement (`measureSeedance2Settle`); `settle.measure`
// answers its credits, as the credits-only shim did (and `settle.delivered` its
// unrounded length, when a case sets one).
vi.mock("../../seedance2-ref-video-settle.js", () => ({
  measureSeedance2Settle: async (args: Record<string, unknown>) => ({ baseCredits: await settle.measure(args), seconds: undefined, ...settle.delivered }),
}))

// Seedance Draft: the raw take is measured (ffprobe stubbed) and a recovered
// finalize re-applies the draft's audio mux (ffmpeg half stubbed).
const draft = vi.hoisted(() => ({
  render: vi.fn(async (_args: Record<string, unknown>): Promise<number | undefined> => undefined),
  apply: vi.fn(async (_args: Record<string, unknown>): Promise<{ stored: { videoUrl: string }; warning?: { code: string; message: string } }> => ({ stored: { videoUrl: "https://r2/hd.mp4" } })),
}))
vi.mock("../../seedance-draft-finalize.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../seedance-draft-finalize.js")>()),
  measureSeedanceDraftRenderSec: draft.render,
}))
vi.mock("../../seedance-draft-audio-apply.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../seedance-draft-audio-apply.js")>()),
  applyDraftAudioMux: draft.apply,
}))

// A recovered lip sync's voice-line step (probe + ffmpeg stubbed; which rows
// reach it is the real rule).
const voiceLine = vi.hoisted(() => ({
  add: vi.fn(async (_args: Record<string, unknown>): Promise<{ kind: "muxed"; stored: { videoUrl: string } } | { kind: "has-audio" } | { kind: "probe-failed" } | { kind: "voice-unreadable" }> => ({ kind: "has-audio" })),
}))
vi.mock("../../lip-sync-voice-line.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lip-sync-voice-line.js")>()),
  addVoiceLineIfSilent: voiceLine.add,
}))

// A recovered audio-to-video run's lay-on (the worker's own step, stubbed; which rows reach it is the real rule).
const drivingLay = vi.hoisted(() => ({
  lay: vi.fn(async (_args: Record<string, unknown>): Promise<{ kind: "stored"; url: string; stored: { videoUrl: string } } | { kind: "as-rendered" }> => ({ kind: "as-rendered" })),
}))
vi.mock("../../driving-audio-lay.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../driving-audio-lay.js")>()),
  layDrivingAudioIfSilent: drivingLay.lay,
}))

vi.mock("../entity-recovery.js", async (importOriginal) => {
  // Keep the REAL `isEntityMediaJobType` (the narrowing under test) and stub
  // only the recovery itself — its own behavior is covered end-to-end in
  // `entity-recovery.test.ts`.
  const actual = await importOriginal<typeof import("../entity-recovery.js")>()
  return { ...actual, recoverEntityJob: mocks.recoverEntityMock }
})

// The node units' recoveries (unit-recovery.ts), answered for a stand-in type
// id: the door's real lookup and a real unit's recovery are proven in that
// unit's own tests (backend/src/nodes/<type>/__tests__/).
const OWN_WRITER = "fixture-own-writer"
const unitRecovery = vi.hoisted(() => ({
  recover: vi.fn(async (_task: Record<string, unknown>): Promise<{ ok: boolean }> => ({ ok: true })),
}))
vi.mock("../unit-recovery.js", () => ({
  unitRecoverOf: (jobType: string | null | undefined) => (jobType === "fixture-own-writer" ? unitRecovery.recover : undefined),
}))

// A followed Extend Video's stored task goes to its own reconcile
// (extend-video.ts, tested there): here, only that the generic delivery never
// takes it and which way each poll sends it.
const followedExtend = vi.hoisted(() => ({
  held: vi.fn(async (_row: unknown) => false),
  leaveHeld: vi.fn(async (_row: unknown) => {}),
  requeue: vi.fn(async (_row: unknown) => {}),
}))
vi.mock("../extend-video.js", () => ({
  followedExtendIsHeld: followedExtend.held,
  leaveHeldExtend: followedExtend.leaveHeld,
  requeueFollowedExtend: followedExtend.requeue,
}))

import { DrainAbortError } from "../../worker-drain.js"
import { reconcileKieJob, type KieJobRow } from "../kie.js"
import { KIE_CREDIT_USD } from "../../../providers/kie/models.js"

/** What a recovery records of its saved task beside the result, as the worker does (`buildProviderMeta`). */
const taskMeta = (task: string, providerMs = 1) => ({ providerTaskId: task, kieTaskId: task, providerMs })

describe("reconcileKieJob", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.finalizeMock.mockResolvedValue({ ok: true })
    mocks.refundMock.mockResolvedValue(undefined)
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
  })

  it("kie-standard success → calls finalizeJobWithMedia with the polled result URL", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/result.png"] },
      providerMs: 1234,
      taskId: "t1",
    })
    const row: KieJobRow = {
      id: "j-success",
      provider_kind: "kie-standard",
      provider_task_id: "t1",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileKieJob(row)
    expect(mocks.finalizeMock).toHaveBeenCalledWith({
      jobId: "j-success",
      jobType: "generate-image",
      // Claimant identity (audit H1): the cron must claim as "cron" so it
      // never steals a live worker's fresh claim (and vice versa), while a
      // stall re-pick (inline reconcile, claimant "worker") can immediately
      // re-claim its own crashed predecessor's claim.
      claimant: "cron",
      videoThumbnail: true,
      result: expect.objectContaining({
        url: "https://kie.example/result.png",
        extraUrls: [],
        providerUsed: "kie",
        providerMs: 1234,
      }),
      // The saved task and its time, as the worker records them.
      extraOutputData: { providerTaskId: "t1", kieTaskId: "t1", providerMs: 1234 },
    })
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("a recovered job records its provider, its task and a video still as its worker would", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/clip.mp4"] }, providerMs: 885000, taskId: "t-hw" })
    await reconcileKieJob({
      id: "j-hw", provider_kind: "kie-long-video", provider_task_id: "t-hw", reconcile_attempts: 0,
      job_type: "text-to-video", input_data: { provider: "happywan", duration: 45, resolution: "1080p" },
    })
    const input = mocks.finalizeMock.mock.calls[0]![0]
    expect(input.result.providerUsed).toBe("kie")
    expect(input.videoThumbnail).toBe(true)
    expect(input.extraOutputData).toEqual({ providerTaskId: "t-hw", kieTaskId: "t-hw", providerMs: 885000 })
  })

  it("a Seedance reference-video run recovered by the cron settles to the DELIVERED clip, from the row's own inputs, like the worker would", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/out.mp4"] },
      providerMs: 40000,
      taskId: "t-sd",
    })
    settle.measure.mockResolvedValueOnce(7193)
    const row: KieJobRow = {
      id: "j-seedance",
      provider_kind: "kie-standard",
      provider_task_id: "t-sd",
      reconcile_attempts: 0,
      job_type: "image-to-video",
      input_data: {
        provider: "seedance-2-5", resolution: "1080p", duration: 12,
        referenceVideoUrls: ["https://r2.example.com/videos/ref.mp4"], refVideoDurationsSec: [30],
      },
    }
    await reconcileKieJob(row)
    expect(settle.measure).toHaveBeenCalledWith({
      provider: "seedance-2-5",
      resolution: "1080p",
      outputUrl: "https://kie.example/out.mp4",
      referenceVideoUrls: ["https://r2.example.com/videos/ref.mp4"],
      refVideoDurationsSec: [30],
      duration: 12,
      jobId: "j-seedance",
    })
    expect(mocks.finalizeMock).toHaveBeenCalledWith(expect.objectContaining({ jobId: "j-seedance", meteredBaseCredits: 7193 }))
  })

  it("a Wan 3.0 reference-video run recovered by the cron settles once, from the row's own inputs, like the worker would", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/wan.mp4"] },
      providerMs: 40000,
      taskId: "t-wan",
    })
    settle.measure.mockResolvedValueOnce(600)
    await reconcileKieJob({
      id: "j-wan",
      provider_kind: "kie-standard",
      provider_task_id: "t-wan",
      reconcile_attempts: 0,
      job_type: "text-to-video",
      input_data: { provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: ["https://r2.example.com/videos/ref.mp4"], refVideoDurationsSec: [5] },
    })
    expect(settle.measure).toHaveBeenCalledTimes(1)
    expect(settle.measure).toHaveBeenCalledWith(expect.objectContaining({
      provider: "wan-3", resolution: "720p", outputUrl: "https://kie.example/wan.mp4", refVideoDurationsSec: [5], duration: 10, jobId: "j-wan",
    }))
    expect(mocks.finalizeMock).toHaveBeenCalledTimes(1)
    expect(mocks.finalizeMock).toHaveBeenCalledWith(expect.objectContaining({ jobId: "j-wan", meteredBaseCredits: 600 }))
  })

  it("a recovered run hands the settlement the reference task type its job recorded (the hold it sized)", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/out.mp4"] },
      providerMs: 40000,
      taskId: "t-ref",
    })
    settle.measure.mockResolvedValueOnce(3325)
    await reconcileKieJob({
      id: "j-ref",
      provider_kind: "kie-standard",
      provider_task_id: "t-ref",
      reconcile_attempts: 0,
      job_type: "text-to-video",
      input_data: {
        provider: "seedance-2-5", resolution: "720p", duration: -1, referenceTaskType: "reference",
        referenceVideoUrls: ["https://r2.example.com/videos/ref.mp4"], refVideoDurationsSec: [5],
      },
    })
    expect(settle.measure.mock.calls.at(-1)![0]).toStrictEqual({
      provider: "seedance-2-5",
      resolution: "720p",
      outputUrl: "https://kie.example/out.mp4",
      referenceVideoUrls: ["https://r2.example.com/videos/ref.mp4"],
      refVideoDurationsSec: [5],
      characterReferences: undefined,
      duration: -1,
      referenceTaskType: "reference",
      dynamicRange: undefined,
      jobId: "j-ref",
    })
    expect(mocks.finalizeMock).toHaveBeenCalledWith(expect.objectContaining({ jobId: "j-ref", meteredBaseCredits: 3325 }))
  })

  it("a recovered GPT Image 2.6 Auto run settles on what KIE billed, as the worker would have", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/out.png"] },
      rawRecordInfo: { code: 200, data: { creditsConsumed: 8 } },
      providerMs: 4000,
      taskId: "t-auto",
    })
    await reconcileKieJob({
      id: "j-auto",
      provider_kind: "kie-standard",
      provider_task_id: "t-auto",
      reconcile_attempts: 0,
      job_type: "generate-image",
      input_data: { provider: "gpt-image-2-6-flare", quality: "auto" },
    })
    expect(mocks.finalizeMock).toHaveBeenCalledWith(expect.objectContaining({ jobId: "j-auto", meteredBaseCredits: 20 }))
  })

  it("a recovered Auto run with no figure commits its reservation and says so", async () => {
    const alert = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/out.png"] },
      rawRecordInfo: { code: 200, data: {} },
      providerMs: 4000,
      taskId: "t-none",
    })
    await reconcileKieJob({
      id: "j-none",
      provider_kind: "kie-standard",
      provider_task_id: "t-none",
      reconcile_attempts: 0,
      job_type: "generate-image",
      input_data: { provider: "gpt-image-2-6-flare", quality: "auto" },
    })
    expect(mocks.finalizeMock.mock.calls[0]![0]).not.toHaveProperty("meteredBaseCredits")
    expect(alert.mock.calls.some(([m]) => String(m).startsWith("[ALERT]"))).toBe(true)
    alert.mockRestore()
  })

  it("a run at any other quality is not settled on KIE's figure", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/out.png"] },
      rawRecordInfo: { code: 200, data: { creditsConsumed: 8 } },
      providerMs: 4000,
      taskId: "t-max",
    })
    await reconcileKieJob({
      id: "j-max",
      provider_kind: "kie-standard",
      provider_task_id: "t-max",
      reconcile_attempts: 0,
      job_type: "generate-image",
      input_data: { provider: "gpt-image-2-6-flare", quality: "max" },
    })
    expect(mocks.finalizeMock.mock.calls[0]![0]).not.toHaveProperty("meteredBaseCredits")
  })

  it("a run with nothing to measure finalizes without a measured charge (the reservation is committed, as before)", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/out.mp4"] },
      providerMs: 40000,
      taskId: "t-plain",
    })
    const row: KieJobRow = {
      id: "j-plain",
      provider_kind: "kie-standard",
      provider_task_id: "t-plain",
      reconcile_attempts: 0,
      job_type: "image-to-video",
      input_data: { provider: "minimax", duration: 5 },
    }
    await reconcileKieJob(row)
    expect(mocks.finalizeMock.mock.calls[0]![0]).not.toHaveProperty("meteredBaseCredits")
  })

  it("a recovered Seedance DRAFT records its raw take and draftAudioMux: null — the stored clip got no merge here", async () => {
    // The worker died before the audioUrl merge; the recovery delivers the raw
    // (silent) clip, so the finalize must NOT later infer a copy from it.
    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/draft.mp4"] }, providerMs: 1, taskId: "t-d" })
    draft.render.mockResolvedValueOnce(4.04)
    await reconcileKieJob({
      id: "j-draft", provider_kind: "kie-standard", provider_task_id: "t-d", reconcile_attempts: 0, job_type: "image-to-video",
      input_data: { provider: "seedance-2-5", draft: true, resolution: "480p", duration: 4, audioUrl: "https://a/vo.mp3", generateAudio: false },
    })
    expect(mocks.finalizeMock.mock.calls[0]![0]).toMatchObject({ extraOutputData: { draftRenderSec: 4.04, draftAudioMux: null } })
  })

  it("a recovered draft FINALIZE re-applies the draft's mux; a failed re-apply delivers silent with the warning", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/hd.mp4"] }, providerMs: 1, taskId: "t-hd" })
    mocks.jobsSingleMock.mockResolvedValue({ data: { user_id: "u1", should_watermark: true, reconcile_attempts: 0 }, error: null })
    draft.apply.mockResolvedValueOnce({ stored: { videoUrl: "https://r2/hd-silent.mp4" }, warning: { code: "draft_audio_not_reapplied", message: "no audio" } })
    const mux = { kind: "voice-track", audioUrl: "https://r2/t.mp3" }
    await reconcileKieJob({
      id: "j-hd", provider_kind: "kie-seedance-draft", provider_task_id: "t-hd", reconcile_attempts: 0, job_type: "video-upscale",
      input_data: { provider: "seedance-2-5-hd", draftAudioMux: mux, draftVideoUrl: "https://r2/draft.mp4" },
    })
    expect(draft.apply).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: "https://kie.example/hd.mp4", mux, draftVideoUrl: "https://r2/draft.mp4", jobId: "j-hd" }))
    expect(mocks.finalizeMock.mock.calls[0]![0]).toMatchObject({
      video: { videoUrl: "https://r2/hd-silent.mp4" },
      extraOutputData: { warningCode: "draft_audio_not_reapplied", warningMessage: "no audio" },
    })
  })

  it("a recovered plain draft finalize uploads the render as is (no mux, no warning)", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/hd.mp4"] }, providerMs: 1, taskId: "t-hd2" })
    await reconcileKieJob({
      id: "j-hd2", provider_kind: "kie-seedance-draft", provider_task_id: "t-hd2", reconcile_attempts: 0, job_type: "video-upscale",
      input_data: { provider: "seedance-2-5-hd" },
    })
    expect(draft.apply).not.toHaveBeenCalled()
    const arg = mocks.finalizeMock.mock.calls[0]![0] as Record<string, unknown>
    expect(arg).not.toHaveProperty("video")
    expect(arg.extraOutputData).toEqual(taskMeta("t-hd2"))
  })

  describe("a recovered Lip Sync sent its voice as reference audio (decided 2026-11-17)", () => {
    const lipSyncRow = (provider: string, input: Record<string, unknown> = {}): KieJobRow => ({
      id: "j-ls", provider_kind: "kie-standard", provider_task_id: "t-ls", reconcile_attempts: 0, job_type: "lip-sync",
      input_data: { provider, imageUrl: "https://a/face.png", audioUrl: "https://a/voice.mp3", ...input },
    })
    const polled = () => mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/talk.mp4"] }, providerMs: 1, taskId: "t-ls" })

    it.each(["seedance-2", "seedance-2-5-flash", "minimax-h3"])("%s: a silent clip is finalized with the caller's voice line on it", async (provider) => {
      polled()
      mocks.jobsSingleMock.mockResolvedValue({ data: { user_id: "u1", should_watermark: true, reconcile_attempts: 0 }, error: null })
      voiceLine.add.mockResolvedValueOnce({ kind: "muxed", stored: { videoUrl: "https://r2/talk-voiced.mp4" } })
      await reconcileKieJob(lipSyncRow(provider))
      expect(voiceLine.add).toHaveBeenCalledWith({ videoUrl: "https://kie.example/talk.mp4", voiceUrl: "https://a/voice.mp3", jobId: "j-ls", userId: "u1", watermark: true })
      expect(mocks.finalizeMock.mock.calls[0]![0]).toMatchObject({
        jobType: "lip-sync",
        video: { videoUrl: "https://r2/talk-voiced.mp4" },
        extraOutputData: { voiceLineMuxed: true },
      })
    })

    it("a clip that already has audio is finalized as it came", async () => {
      polled()
      await reconcileKieJob(lipSyncRow("seedance-2-5"))
      expect(voiceLine.add).toHaveBeenCalledTimes(1)
      const arg = mocks.finalizeMock.mock.calls[0]![0] as Record<string, unknown>
      expect(arg).not.toHaveProperty("video")
      expect(arg.extraOutputData).toEqual(taskMeta("t-ls"))
    })

    it.each([
      ["could not be probed (fail-open)", { kind: "probe-failed" } as const, { voiceLineProbeFailed: true }],
      ["is silent and its voice line cannot be read", { kind: "voice-unreadable" } as const, { voiceLineUnreadable: true }],
    ])("a clip that %s is finalized as it came, flagged — never parked", async (_why, outcome, flag) => {
      polled()
      voiceLine.add.mockResolvedValueOnce(outcome)
      await reconcileKieJob(lipSyncRow("seedance-2-5-flash"))
      const arg = mocks.finalizeMock.mock.calls[0]![0] as Record<string, unknown>
      expect(arg).not.toHaveProperty("video")
      expect(arg.extraOutputData).toEqual({ ...taskMeta("t-ls"), ...flag })
      expect(mocks.jobsUpdateMock).not.toHaveBeenCalledWith(expect.objectContaining({ reconcile_attempts: expect.any(Number) }))
    })

    it("a clip that already has audio finalizes as before even when the job's input names no voice line (the probe decides first)", async () => {
      polled()
      await reconcileKieJob(lipSyncRow("seedance-2-5-flash", { audioUrl: undefined }))
      expect(voiceLine.add).toHaveBeenCalledWith(expect.objectContaining({ videoUrl: "https://kie.example/talk.mp4", voiceUrl: undefined }))
      const arg = mocks.finalizeMock.mock.calls[0]![0] as Record<string, unknown>
      expect(arg).not.toHaveProperty("video")
      expect(arg.extraOutputData).toEqual(taskMeta("t-ls"))
    })

    it("when the voice cannot be added (a retryable failure) the silent clip is never finalized: the row bumps", async () => {
      polled()
      mocks.jobsSingleMock.mockResolvedValue({ data: { user_id: "u1", should_watermark: false, reconcile_attempts: 2 }, error: null })
      voiceLine.add.mockRejectedValueOnce(new Error("The voice could not be added to the lip-sync video."))
      await reconcileKieJob(lipSyncRow("seedance-2-5-flash"))
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      expect(mocks.jobsUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ reconcile_attempts: 3 }))
    })

    it.each([
      ["errors", { data: null, error: { message: "connection reset" } }],
      ["returns nothing", { data: null, error: null }],
    ])("when the job-row read %s nothing is muxed without its owner and watermark flag: the row bumps for the next tick", async (_why, read) => {
      polled()
      // The step's read fails; the bump's own read of the row then answers.
      mocks.jobsSingleMock.mockResolvedValueOnce(read).mockResolvedValue({ data: { reconcile_attempts: 2 }, error: null })
      await reconcileKieJob(lipSyncRow("seedance-2-5-flash"))
      expect(voiceLine.add).not.toHaveBeenCalled()
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      expect(mocks.jobsUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ reconcile_attempts: 3 }))
    })

    it("every other row never reaches the step: another lip-sync model, and a Seedance run that is not a lip sync", async () => {
      mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/avatar.mp4"] }, providerMs: 1, taskId: "t-a" })
      await reconcileKieJob({ ...lipSyncRow("kling-avatar"), provider_kind: "kie-lip-sync" })
      mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/i2v.mp4"] }, providerMs: 1, taskId: "t-b" })
      await reconcileKieJob({ ...lipSyncRow("seedance-2-5-flash"), job_type: "image-to-video" })
      expect(voiceLine.add).not.toHaveBeenCalled()
      expect(mocks.finalizeMock).toHaveBeenCalledTimes(2)
    })
  })

  describe("a recovered LTX 2.5 Fast audio-to-video run (decided 2026-11-23)", () => {
    const a2vRow = (input: Record<string, unknown>): KieJobRow => ({
      id: "j-a2v", provider_kind: "kie-standard", provider_task_id: "t-a2v", reconcile_attempts: 0, job_type: "image-to-video",
      input_data: { provider: "ltx-2.5-fast", referenceAudioUrls: ["https://a/song.mp3"], duration: 7.15, ...input },
    })
    const polled = () => mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/a2v.mp4"] }, providerMs: 1, taskId: "t-a2v" })

    it("goes through the worker's lay-on step; its one stored (watermarked) file is the job's media, never uploaded again", async () => {
      polled()
      mocks.jobsSingleMock.mockResolvedValue({ data: { user_id: "u1", should_watermark: true, reconcile_attempts: 0 }, error: null })
      drivingLay.lay.mockResolvedValueOnce({ kind: "stored", url: "https://r2/videos/j-a2v.mp4", stored: { videoUrl: "https://r2/videos/j-a2v.mp4" } })
      await reconcileKieJob(a2vRow({ audioToVideo: true }))
      expect(drivingLay.lay).toHaveBeenCalledWith({ videoUrl: "https://kie.example/a2v.mp4", audioUrl: "https://a/song.mp3", jobId: "j-a2v", userId: "u1", watermark: true })
      expect(mocks.finalizeMock.mock.calls[0]![0]).toMatchObject({ video: { videoUrl: "https://r2/videos/j-a2v.mp4" } })
    })

    it("a render with its sound is finalized as it came", async () => {
      polled()
      mocks.jobsSingleMock.mockResolvedValue({ data: { user_id: "u1", should_watermark: false, reconcile_attempts: 0 }, error: null })
      await reconcileKieJob(a2vRow({ audioToVideo: true }))
      expect(drivingLay.lay).toHaveBeenCalledTimes(1)
      expect(mocks.finalizeMock.mock.calls[0]![0]).not.toHaveProperty("video")
    })

    it("a run the server did not stamp audio-to-video never reaches the step", async () => {
      polled()
      await reconcileKieJob(a2vRow({}))
      expect(drivingLay.lay).not.toHaveBeenCalled()
      expect(mocks.finalizeMock.mock.calls[0]![0]).not.toHaveProperty("video")
    })
  })

  it("inline (stall re-pick) caller: claimant 'worker' is threaded through to finalize", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/result.png"] },
      providerMs: 99,
      taskId: "t-inline",
    })
    const row: KieJobRow = {
      id: "j-inline",
      provider_kind: "kie-standard",
      provider_task_id: "t-inline",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileKieJob(row, { claimant: "worker" })
    expect(mocks.finalizeMock).toHaveBeenCalledWith(
      expect.objectContaining({ claimant: "worker" }),
    )
  })

  it("kie-veo success → uses pollVeoTask + finalize with the resultUrls", async () => {
    mocks.pollVeoTaskMock.mockResolvedValueOnce({
      resultUrls: ["https://veo.example/clip.mp4"],
      providerMs: 30000,
    })
    const row: KieJobRow = {
      id: "j-veo",
      provider_kind: "kie-veo",
      provider_task_id: "t-veo",
      reconcile_attempts: 0,
      job_type: "image-to-video",
    }
    await reconcileKieJob(row)
    expect(mocks.pollVeoTaskMock).toHaveBeenCalledWith("t-veo", "VEO")
    expect(mocks.finalizeMock).toHaveBeenCalled()
  })

  it("kie-aleph success → uses pollAlephTask and finalizes", async () => {
    // Reconcile blind-spot regression: runway-aleph used to be tagged
    // `kie-standard`, which routed singlePoll to the wrong endpoint and
    // force-failed every stuck Aleph row after 18 attempts.
    mocks.pollAlephTaskMock.mockResolvedValueOnce("https://aleph.example/v.mp4")
    const row: KieJobRow = {
      id: "j-aleph",
      provider_kind: "kie-aleph",
      provider_task_id: "t-aleph",
      reconcile_attempts: 0,
      job_type: "video-to-video",
    }
    await reconcileKieJob(row)
    expect(mocks.pollAlephTaskMock).toHaveBeenCalledWith("t-aleph")
    expect(mocks.pollKieTaskMock).not.toHaveBeenCalled()
    expect(mocks.finalizeMock).toHaveBeenCalled()
  })

  it("kie-veo-1080p success → re-calls runVeo1080pTask with parent kieTaskId", async () => {
    // The 1080p endpoint reuses the original VEO task's id (no separate
    // 1080p task is created). singlePoll uses runVeo1080pTask which retries
    // internally; here we just verify the dispatch.
    mocks.runVeo1080pTaskMock.mockResolvedValueOnce({ url: "https://veo.example/1080p.mp4" })
    const row: KieJobRow = {
      id: "j-veo1080",
      provider_kind: "kie-veo-1080p",
      provider_task_id: "parent-veo-id",
      reconcile_attempts: 0,
      job_type: "video-upscale",
    }
    await reconcileKieJob(row)
    expect(mocks.runVeo1080pTaskMock).toHaveBeenCalledWith("parent-veo-id")
    expect(mocks.finalizeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "j-veo1080",
        jobType: "video-upscale",
        result: expect.objectContaining({ url: "https://veo.example/1080p.mp4" }),
      }),
    )
  })

  it("kie-kling3 success → uses pollKling3TaskRecord and finalizes", async () => {
    mocks.pollKling3TaskMock.mockResolvedValueOnce({ videoUrl: "https://kling.example/v.mp4", rawRecordInfo: { data: { creditsConsumed: 101 } } })
    const row: KieJobRow = {
      id: "j-kling3",
      provider_kind: "kie-kling3",
      provider_task_id: "t-kling",
      reconcile_attempts: 0,
      job_type: "image-to-video",
    }
    await reconcileKieJob(row)
    expect(mocks.pollKling3TaskMock).toHaveBeenCalledWith("t-kling")
    // The saved task's own bill: 101 KIE credits at $0.005.
    expect(mocks.finalizeMock).toHaveBeenCalledWith(expect.objectContaining({
      result: expect.objectContaining({ cost: 0.505 }),
    }))
  })

  it("a Kling 3 Omni task saved as kie-kling3 is read off the standard record: one probe from the cron, the worker's whole budget on a re-pick, and the bill it carries", async () => {
    const row: KieJobRow = {
      id: "j-omni", provider_kind: "kie-kling3", provider_task_id: "t-omni", reconcile_attempts: 0,
      job_type: "image-to-video", input_data: { provider: "kling-3-omni", duration: 5, resolution: "720p" },
    }
    const task = { resultJson: { resultUrls: ["https://kie.example/omni.mp4"] }, providerMs: 194000, taskId: "t-omni", rawRecordInfo: { data: { creditsConsumed: 101 } } }
    mocks.pollKieTaskMock.mockResolvedValue(task)
    await reconcileKieJob(row)
    expect(mocks.pollKling3TaskMock).not.toHaveBeenCalled()
    expect(mocks.pollKieTaskMock).toHaveBeenLastCalledWith("t-omni", 1, undefined, expect.anything())
    expect(mocks.finalizeMock).toHaveBeenLastCalledWith(expect.objectContaining({
      jobId: "j-omni",
      result: expect.objectContaining({ url: "https://kie.example/omni.mp4", extraUrls: [], cost: 0.505, costBasis: "provider_bill", providerUsed: "kie", providerMs: 194000 }),
      extraOutputData: taskMeta("t-omni", 194000),
    }))

    await reconcileKieJob(row, { claimant: "worker", pollAttempts: 120 })
    expect(mocks.pollKieTaskMock).toHaveBeenLastCalledWith("t-omni", 120, undefined, expect.anything())
    mocks.pollKieTaskMock.mockReset()
  })

  it("upstream failure (KieError with upstreamFailure flag) → markFailed + refund, no finalize", async () => {
    // Regression: the REAL KieError.message is SANITIZED (e.g. the generic
    // "Generation failed…"), so the old `err.message.includes("task failed")`
    // check never matched and reconcile bumped a TERMINAL failure toward the
    // 18-attempt / 90-min exhaustion (the seedance-2 r2v incident). Classify
    // off the structured `upstreamFailure` flag, never the sanitized message.
    mocks.pollKieTaskMock.mockRejectedValueOnce(
      new mocks.FakeKieError(
        "Generation failed. Please try again or contact support if the issue persists.",
        true, // structured terminal-failure flag (NOT the sanitized message)
      ),
    )
    const row: KieJobRow = {
      id: "j-failed",
      provider_kind: "kie-standard",
      provider_task_id: "t-failed",
      reconcile_attempts: 0,
      job_type: "image-to-video",
    }
    await reconcileKieJob(row)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-failed")
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    // W0: the redacted raw provider text rides along with the sanitized reason.
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error_detail: expect.any(String) }),
    )
    // Spec D11: the shared markJobFailed CAS. "queued" is newly failable (these
    // sweeps could not take a queued row at all before); "pending_review" is
    // absent BY CONSTRUCTION, so no reconcile tick can fail a job under review.
    expect(mocks.jobsUpdateInMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
  })

  it("kie-veo upstream failure → markFailed + refund (fail-fast for non-kie-standard kinds)", async () => {
    // The shared isUpstreamKieFailure must fail-fast for EVERY poll client, not
    // just kie-standard — VEO/Kling-3/Kontext/Luma/Runway/Aleph terminal failures
    // previously rode to the 90-min exhaustion because only the sanitized message
    // was inspected.
    mocks.pollVeoTaskMock.mockRejectedValueOnce(
      new mocks.FakeKieError("Generation failed. Please try again or contact support.", true),
    )
    const row: KieJobRow = {
      id: "j-veo-failed",
      provider_kind: "kie-veo",
      provider_task_id: "t-veo-failed",
      reconcile_attempts: 0,
      job_type: "image-to-video",
    }
    await reconcileKieJob(row)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-veo-failed")
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
  })

  // The worker's one retry on Seedance's edit-mode rejection died with the worker.
  describe("an edit-mode rejection", () => {
    const row: KieJobRow = {
      id: "j-edit",
      provider_kind: "kie-standard",
      provider_task_id: "t-edit-1",
      reconcile_attempts: 4,
      job_type: "image-to-video",
      input_data: { provider: "seedance-2-5" },
    }
    const rejected = () => new mocks.FakeKieError("Invalid input parameters.", true, "ratio must be adaptive")

    it("resent: the job goes on with its new task, on the caller's own poll budget", async () => {
      mocks.pollKieTaskMock
        .mockRejectedValueOnce(rejected())
        .mockResolvedValueOnce({ resultJson: { resultUrls: ["https://cdn.example/out.mp4"] } })
      mocks.resubmitMock.mockResolvedValueOnce({ outcome: "resent", taskId: "t-edit-2" })
      await reconcileKieJob(row, { claimant: "worker", pollAttempts: 7 })
      // The job's settings are in hand and name no ratio a person picks.
      expect(mocks.pollKieTaskMock).toHaveBeenNthCalledWith(1, "t-edit-1", 7, undefined, { requestedAspectRatio: null })
      expect(mocks.pollKieTaskMock).toHaveBeenNthCalledWith(2, "t-edit-2", 7, undefined, { requestedAspectRatio: null })
      expect(mocks.refundMock).not.toHaveBeenCalled()
      expect(mocks.finalizeMock).toHaveBeenCalledTimes(1)
      expect(mocks.finalizeMock.mock.calls[0]![0]).toMatchObject({ claimant: "worker" })
    })

    it("taken: another reconciler has it, so nothing is failed or refunded", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(rejected())
      mocks.resubmitMock.mockResolvedValueOnce({ outcome: "taken" })
      await reconcileKieJob(row)
      expect(mocks.refundMock).not.toHaveBeenCalled()
      expect(mocks.jobsUpdateInMock).not.toHaveBeenCalled()
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
    })

    it("stands: it fails and refunds", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(rejected())
      mocks.resubmitMock.mockResolvedValueOnce({ outcome: "stands" })
      await reconcileKieJob(row)
      expect(mocks.refundMock).toHaveBeenCalledWith("j-edit")
    })
  })

  // A job re-picked after a worker restart ends HERE, not in the worker's
  // catch — so the reconcile failure must carry the same error_hint the worker
  // would have written (a caller such as Cast Swap's auto mode acts on it).
  describe("a terminal failure carries the worker's error_hint", () => {
    /** The error pollKieTask throws for a KIE `state:"fail"` task: its flags
     *  come from the REAL classifiers run on the provider's bare failMsg. */
    async function kieTaskFailure(failMsg: string) {
      const real = await vi.importActual<typeof import("../../../providers/kie/client.js")>(
        "../../../providers/kie/client.js",
      )
      const err = new mocks.FakeKieError("The provider declined this generation.", true, `task failed: [501] ${failMsg}`)
      err.contentPolicyClass = real.classifyContentPolicyClass(failMsg)
      err.inputVideoRefused = real.isInputVideoRefusal(failMsg)
      err.inputImageRefused = err.contentPolicyClass === "copyright" && real.copyrightSubjectOf(failMsg) === "input_image"
      return err
    }
    const COPYRIGHT_VIDEO = "Input video may be related to copyright restrictions. Please try another video."
    const FILE_FAILED = "File processing failed"

    function failedUpdate(): Record<string, unknown> {
      const call = mocks.jobsUpdateMock.mock.calls.find(
        (c) => (c[0] as Record<string, unknown>).status === "failed",
      )
      expect(call).toBeTruthy()
      return call![0] as Record<string, unknown>
    }

    function videoRow(input_data: Record<string, unknown>): KieJobRow {
      return {
        id: "j-refused",
        provider_kind: "kie-standard",
        provider_task_id: "t-refused",
        reconcile_attempts: 0,
        job_type: "image-to-video",
        input_data,
      }
    }

    it("a copyright refusal of the job's reference video → the copyright hint names the input video", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(await kieTaskFailure(COPYRIGHT_VIDEO))
      await reconcileKieJob(videoRow({ provider: "seedance-2", referenceVideoUrls: ["https://cdn.example/src.mp4"] }))
      const update = failedUpdate()
      expect(update.error_hint).toEqual({ kind: "safety-block", class: "copyright", retried: false, subject: "input_video" })
      // The user-facing message is the sanitized one, as before.
      expect(update.error_message).toBe("The provider declined this generation.")
      expect(mocks.refundMock).toHaveBeenCalledWith("j-refused")
    })

    it("a copyright refusal of one of the job's input images → the copyright hint names the input image", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(
        await kieTaskFailure("The request failed because the input image may be related to copyright restrictions."),
      )
      await reconcileKieJob(videoRow({ provider: "seedance-2", imageUrl: "https://cdn.example/a.png" }))
      expect(failedUpdate().error_hint).toEqual({ kind: "safety-block", class: "copyright", retried: false, subject: "input_image" })
      expect(mocks.refundMock).toHaveBeenCalledWith("j-refused")
    })

    it("a copyright refusal whose provider words name the prompt → the copyright hint names the prompt", async () => {
      const err = await kieTaskFailure("The prompt may be related to copyright restrictions")
      err.promptRefused = true
      mocks.pollKieTaskMock.mockRejectedValueOnce(err)
      await reconcileKieJob(videoRow({ provider: "seedance-2", imageUrl: "https://cdn.example/a.png" }))
      expect(failedUpdate().error_hint).toEqual({ kind: "safety-block", class: "copyright", retried: false, subject: "prompt" })
      expect(mocks.refundMock).toHaveBeenCalledWith("j-refused")
    })

    it("a copyright refusal whose provider words blame the generated audio → the copyright hint names the audio", async () => {
      const err = await kieTaskFailure("The generated audio may involve copyright restrictions")
      err.audioRefused = true
      mocks.pollKieTaskMock.mockRejectedValueOnce(err)
      await reconcileKieJob(videoRow({ provider: "seedance-2", imageUrl: "https://cdn.example/a.png" }))
      expect(failedUpdate().error_hint).toEqual({ kind: "safety-block", class: "copyright", retried: false, subject: "audio" })
      expect(mocks.refundMock).toHaveBeenCalledWith("j-refused")
    })

    it("'File processing failed' on a job that sent a source video → the input-refused hint", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(await kieTaskFailure(FILE_FAILED))
      await reconcileKieJob(videoRow({ provider: "kling-o1-edit", videoUrl: "https://cdn.example/src.mp4" }))
      expect(failedUpdate().error_hint).toEqual({ kind: "input-refused", subject: "input_video" })
    })

    it("the copyright message on a job that sent no video → the plain copyright hint (no input-video subject)", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(await kieTaskFailure(COPYRIGHT_VIDEO))
      await reconcileKieJob(videoRow({ provider: "seedance-2", imageUrl: "https://cdn.example/a.png" }))
      expect(failedUpdate().error_hint).toEqual({ kind: "safety-block", class: "copyright", retried: false })
    })

    it("'File processing failed' on a job that sent no video → no hint", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(await kieTaskFailure(FILE_FAILED))
      await reconcileKieJob(videoRow({ provider: "seedance-2" }))
      expect(failedUpdate()).not.toHaveProperty("error_hint")
    })

    it("a refused request (a real KIE error's flag) → the request-refused hint, whether or not the job sent a video", async () => {
      const refused = Object.assign(
        new mocks.FakeKieError("Generation failed: the provider rejected these settings for this model.", true, "task failed: [400] Unsupported file format."),
        { requestRefused: true },
      )
      mocks.pollKieTaskMock.mockRejectedValueOnce(refused)
      await reconcileKieJob(videoRow({ provider: "kling-4", referenceVideoUrls: ["https://cdn.example/src.mp4"] }))
      expect(failedUpdate().error_hint).toEqual({ kind: "request-refused" })
      expect(mocks.refundMock).toHaveBeenCalledWith("j-refused")
    })

    it("a refused request naming the input video keeps it only on a job that sent one", async () => {
      const refused = () => Object.assign(
        new mocks.FakeKieError("Input file exceeds the size or duration limit.", true, "task failed: [400] video_1 duration must be between 2 and 30 seconds"),
        { requestRefused: true, requestRefusedSubject: "input_video" },
      )
      mocks.pollKieTaskMock.mockRejectedValueOnce(refused())
      await reconcileKieJob(videoRow({ provider: "kling-4", referenceVideoUrls: ["https://cdn.example/src.mp4"] }))
      expect(failedUpdate().error_hint).toEqual({ kind: "request-refused", subject: "input_video" })

      mocks.jobsUpdateMock.mockClear()
      mocks.pollKieTaskMock.mockRejectedValueOnce(refused())
      await reconcileKieJob(videoRow({ provider: "kling-4" }))
      expect(failedUpdate().error_hint).toEqual({ kind: "request-refused" })
    })

    it("a failure that is not a refusal → no hint, even on a job that sent a video", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(await kieTaskFailure("internal error, please retry"))
      await reconcileKieJob(videoRow({ provider: "seedance-2", referenceVideoUrls: ["https://cdn.example/src.mp4"] }))
      expect(failedUpdate()).not.toHaveProperty("error_hint")
    })

    it("a row without input_data (legacy caller) still fails cleanly with the class hint only", async () => {
      mocks.pollKieTaskMock.mockRejectedValueOnce(await kieTaskFailure(COPYRIGHT_VIDEO))
      await reconcileKieJob({ ...videoRow({}), input_data: undefined })
      expect(failedUpdate().error_hint).toEqual({ kind: "safety-block", class: "copyright", retried: false })
    })

    it("a Suno content-policy failure carries its plain hint too", async () => {
      mocks.pollSunoTaskMock.mockRejectedValueOnce(
        await kieTaskFailure("The lyrics contain copyrighted material (copyright)."),
      )
      await reconcileKieJob({
        id: "j-suno-refused",
        provider_kind: "kie-suno",
        provider_task_id: "t-suno-refused",
        reconcile_attempts: 0,
        job_type: "suno-generate",
        input_data: { provider: "suno-v5" },
      })
      expect(failedUpdate().error_hint).toEqual({ kind: "safety-block", class: "copyright", retried: false })
    })
  })

  it("still-running (timeout error) → bumps reconcile_attempts, no finalize, no refund", async () => {
    mocks.pollKieTaskMock.mockRejectedValueOnce(
      new Error("task timed out after 1 poll attempts"),
    )
    const row: KieJobRow = {
      id: "j-pending",
      provider_kind: "kie-standard",
      provider_task_id: "t-pending",
      reconcile_attempts: 5,
      job_type: "generate-image",
    }
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { reconcile_attempts: 5 },
      error: null,
    })
    await reconcileKieJob(row)
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    // bumpAttempts read the current value + wrote +1
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({ reconcile_attempts: 6 }),
    )
  })

  it("missing provider_task_id → no-op (returns without polling)", async () => {
    const row: KieJobRow = {
      id: "j-no-task",
      provider_kind: "kie-standard",
      provider_task_id: null,
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileKieJob(row)
    expect(mocks.pollKieTaskMock).not.toHaveBeenCalled()
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("unknown provider_kind → bumps attempts, no failure marked", async () => {
    const row: KieJobRow = {
      id: "j-unknown",
      provider_kind: "kie-mysterious",
      provider_task_id: "t-1",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileKieJob(row)
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalled()
  })

  it("kie-suno with unrecoverable variant (job_type=suno-lyrics) → bumps attempts", async () => {
    const row: KieJobRow = {
      id: "j-suno-lyrics",
      provider_kind: "kie-suno",
      provider_task_id: "t-suno",
      reconcile_attempts: 0,
      job_type: "suno-lyrics",
    }
    await reconcileKieJob(row)
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalled()
  })

  it("a suno-separate row is never polled — bump/exhaust only, whichever lane's task id it holds", async () => {
    // Suno Separate registers BOTH its lanes' task ids (the old vocal-removal
    // endpoint and the market jobs/createTask endpoint) as kie-suno. Polling
    // either with the wrong endpoint, or through a single-URL kind, could
    // "complete" the job with one URL and no stems; a crash must instead ride
    // to exhaustion → refund.
    const row: KieJobRow = {
      id: "j-suno-separate",
      provider_kind: "kie-suno",
      provider_task_id: "market-task-x",
      reconcile_attempts: 0,
      job_type: "suno-separate",
    }
    await reconcileKieJob(row)
    expect(mocks.pollSunoTaskMock).not.toHaveBeenCalled()
    expect(mocks.pollKieTaskMock).not.toHaveBeenCalled()
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    const bumpCall = mocks.jobsUpdateMock.mock.calls.find(
      (c) => (c[0] as Record<string, unknown>).reconcile_attempts === 1,
    )
    expect(bumpCall).toBeTruthy()
  })

  // -------------------------------------------------------------------------
  // Post-poll failures MUST bump reconcile_attempts (P0.1, audit Blocker B1).
  // Before this, a poll-success-but-finalize-failure propagated to the cron's
  // per-row catch (errors++ only) — a deterministic upload failure looped at
  // every tick FOREVER: charged user, credits stranded `reserved`, no refund,
  // no anomaly row. Bumping routes it into the 18-attempt exhaustion path
  // (forceFailExhausted → refund + credit_anomalies), which terminates.
  // -------------------------------------------------------------------------
  it("kie-standard: finalize throws → bumps reconcile_attempts, no markFailed, no refund, no propagation", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/r.png"] },
      providerMs: 1000,
      taskId: "t-fin",
    })
    mocks.finalizeMock.mockRejectedValueOnce(new Error("R2 upload failed"))
    const row: KieJobRow = {
      id: "j-finalize-throw",
      provider_kind: "kie-standard",
      provider_task_id: "t-fin",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }

    await expect(reconcileKieJob(row)).resolves.toBeUndefined()

    expect(mocks.refundMock).not.toHaveBeenCalled()
    const bumpCall = mocks.jobsUpdateMock.mock.calls.find(
      (c) => (c[0] as Record<string, unknown>).reconcile_attempts === 1,
    )
    expect(bumpCall).toBeTruthy()
    expect(String((bumpCall![0] as Record<string, unknown>).reconcile_last_error)).toContain(
      "R2 upload failed",
    )
    const failCall = mocks.jobsUpdateMock.mock.calls.find(
      (c) => (c[0] as Record<string, unknown>).status === "failed",
    )
    expect(failCall).toBeUndefined()
  })

  it("kie-suno music success → finalizes with providerUsed 'kie', matching the worker path (#753)", async () => {
    mocks.pollSunoTaskMock.mockResolvedValueOnce({
      taskId: "t-suno-ok",
      tracks: [
        { id: "tr1", title: "Track", duration: 30, imageUrl: "", audioUrl: "https://suno.example/a.mp3" },
      ],
    })
    mocks.uploadToR2Mock.mockResolvedValueOnce("https://r2.example/audio/j-suno-ok.mp3")
    mocks.finalizeMock.mockResolvedValueOnce({ ok: true })
    const row: KieJobRow = {
      id: "j-suno-ok",
      provider_kind: "kie-suno",
      provider_task_id: "t-suno-ok",
      reconcile_attempts: 0,
      job_type: "suno-generate",
    }

    await reconcileKieJob(row)

    expect(mocks.finalizeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "j-suno-ok",
        // The SERVING provider — the same value the worker's KIE path writes.
        // "suno" here used to split attribution across three values.
        result: expect.objectContaining({ providerUsed: "kie" }),
      }),
    )
  })

  it("a Suno Speech job whose worker died after its task was created is finished from that task: polled where it was made, both takes kept, marked as speech (decided 2026-11-17)", async () => {
    mocks.pollSunoMarketTracksMock.mockResolvedValueOnce({
      taskId: "t-speech",
      tracks: [
        { id: "take-1", duration: 12, audioUrl: "https://suno.example/a.mp3" },
        { id: "take-2", duration: 11, audioUrl: "https://suno.example/b.mp3" },
      ],
    })
    mocks.uploadToR2Mock.mockResolvedValueOnce("https://r2.example/audio/j-speech.mp3").mockResolvedValueOnce("https://r2.example/audio/j-speech-1.mp3")
    mocks.finalizeMock.mockResolvedValueOnce({ ok: true })
    const row: KieJobRow = {
      id: "j-speech",
      provider_kind: "kie-suno-market",
      provider_task_id: "t-speech",
      reconcile_attempts: 0,
      // A node unit's job: not one of the music types, and recovered all the same — the lane says it delivers tracks.
      job_type: "suno-speech",
      input_data: { type: "suno-speech", mode: "brief", prompt: "A short morning news intro" },
    }

    await reconcileKieJob(row)

    // The saved task is polled on the market lane; the old Suno endpoint is never asked.
    expect(mocks.pollSunoMarketTracksMock).toHaveBeenCalledTimes(1)
    expect(mocks.pollSunoMarketTracksMock.mock.calls[0]).toEqual(["t-speech", "Speech generation"])
    expect(mocks.pollSunoTaskMock).not.toHaveBeenCalled()
    expect(mocks.finalizeMock).toHaveBeenCalledTimes(1)
    expect(mocks.finalizeMock).toHaveBeenCalledWith(expect.objectContaining({
      jobId: "j-speech",
      // The provider's flat charge for a speech request, as the worker records it.
      result: expect.objectContaining({ cost: 0.06, providerUsed: "kie" }),
      mediaUrl: "https://r2.example/audio/j-speech.mp3",
      extraOutputData: expect.objectContaining({
        audioUrls: ["https://r2.example/audio/j-speech.mp3", "https://r2.example/audio/j-speech-1.mp3"],
        sunoTaskId: "t-speech",
        trackCount: 2,
        sunoTrackKind: "speech",
      }),
    }))
  })

  it("a cover that ran by id is recovered from its market task, and says which lane ran; a file cover's task stays on the old endpoint", async () => {
    mocks.pollSunoMarketTracksMock.mockResolvedValueOnce({ taskId: "t-cover", tracks: [{ id: "c1", audioUrl: "https://suno.example/c.mp3" }] })
    mocks.uploadToR2Mock.mockResolvedValueOnce("https://r2.example/audio/j-cover.mp3")
    await reconcileKieJob({ id: "j-cover", provider_kind: "kie-suno-market", provider_task_id: "t-cover", reconcile_attempts: 0, job_type: "suno-cover", input_data: { taskId: "gen", audioId: "trk", uploadUrl: "https://example.com/song.mp3" } })
    expect(mocks.pollSunoTaskMock).not.toHaveBeenCalled()
    const extra = mocks.finalizeMock.mock.calls.at(-1)![0].extraOutputData as Record<string, unknown>
    expect(extra).toMatchObject({ coverLane: "id" })
    expect(extra).not.toHaveProperty("sunoTrackKind")

    mocks.pollSunoTaskMock.mockResolvedValueOnce({ taskId: "t-file", tracks: [{ id: "c1", audioUrl: "https://suno.example/c.mp3" }] })
    mocks.uploadToR2Mock.mockResolvedValueOnce("https://r2.example/audio/j-file.mp3")
    // The same saved request (ids beside the file): the lane the task was made on decides, never the request.
    await reconcileKieJob({ id: "j-file", provider_kind: "kie-suno", provider_task_id: "t-file", reconcile_attempts: 0, job_type: "suno-cover", input_data: { taskId: "gen", audioId: "trk", uploadUrl: "https://example.com/song.mp3" } })
    expect(mocks.pollSunoMarketTracksMock).toHaveBeenCalledTimes(1)
    expect(mocks.finalizeMock.mock.calls.at(-1)![0].extraOutputData).not.toHaveProperty("coverLane")
  })

  it("a mashup on the market lane is recovered as a song, with its flat provider charge and each take's own words (2026-12-05)", async () => {
    mocks.pollSunoMarketTracksMock.mockResolvedValueOnce({
      taskId: "t-mash",
      tracks: [
        { id: "m1", audioUrl: "https://suno.example/m1.mp3", lyrics: "[Verse]\nfirst", tags: "pop" },
        { id: "m2", audioUrl: "https://suno.example/m2.mp3" },
      ],
    })
    mocks.uploadToR2Mock
      .mockResolvedValueOnce("https://r2.example/audio/j-mash.mp3")
      .mockResolvedValueOnce("https://r2.example/audio/j-mash-v2.mp3")
    await reconcileKieJob({ id: "j-mash", provider_kind: "kie-suno-market", provider_task_id: "t-mash", reconcile_attempts: 0, job_type: "suno-mashup", input_data: { vocals: "songs" } })
    const call = mocks.finalizeMock.mock.calls.at(-1)![0]
    expect(call.result).toMatchObject({ cost: 0.12, providerUsed: "kie" })
    const extra = call.extraOutputData as Record<string, unknown>
    expect(extra).not.toHaveProperty("sunoTrackKind")
    expect(extra).not.toHaveProperty("coverLane")
    expect(extra.sunoTracks).toEqual([
      { id: "m1", audioUrl: "https://r2.example/audio/j-mash.mp3", lyrics: "[Verse]\nfirst", tags: "pop" },
      { id: "m2", audioUrl: "https://r2.example/audio/j-mash-v2.mp3" },
    ])
  })

  it("a mashup on the old lane is recovered with no flat charge (that lane's songs are not priced here)", async () => {
    mocks.pollSunoTaskMock.mockResolvedValueOnce({ taskId: "t-mash-old", tracks: [{ id: "m1", audioUrl: "https://suno.example/m1.mp3" }] })
    mocks.uploadToR2Mock.mockResolvedValueOnce("https://r2.example/audio/j-mash-old.mp3")
    await reconcileKieJob({ id: "j-mash-old", provider_kind: "kie-suno", provider_task_id: "t-mash-old", reconcile_attempts: 0, job_type: "suno-mashup" })
    expect(mocks.finalizeMock.mock.calls.at(-1)![0].result).toMatchObject({ cost: null })
  })

  it("Add Vocals / Add Instrumental on the market lane are recovered as songs: no cover lane, no speech mark (2026-11-23)", async () => {
    for (const jobType of ["suno-add-vocals", "suno-add-instrumental"]) {
      mocks.pollSunoMarketTracksMock.mockResolvedValueOnce({ taskId: "t-add", tracks: [{ id: "a1", audioUrl: "https://suno.example/a.mp3" }] })
      mocks.uploadToR2Mock.mockResolvedValueOnce("https://r2.example/audio/j-add.mp3")
      await reconcileKieJob({ id: `j-${jobType}`, provider_kind: "kie-suno-market", provider_task_id: "t-add", reconcile_attempts: 0, job_type: jobType, input_data: { uploadUrl: "https://example.com/song.mp3", style: "soul" } })
      const extra = mocks.finalizeMock.mock.calls.at(-1)![0].extraOutputData as Record<string, unknown>
      expect(extra, jobType).not.toHaveProperty("coverLane")
      expect(extra, jobType).not.toHaveProperty("sunoTrackKind")
      expect(extra, jobType).toMatchObject({ sunoTaskId: "t-add" })
    }
  })

  it("kie-suno music: track upload throws → bumps reconcile_attempts, no finalize, no refund", async () => {
    mocks.pollSunoTaskMock.mockResolvedValueOnce({
      taskId: "t-suno-up",
      tracks: [
        { id: "tr1", title: "Track", duration: 30, imageUrl: "", audioUrl: "https://suno.example/a.mp3" },
      ],
    })
    // Generic transient failure — upload-size-exceeded now fast-fails
    // deterministically on the first bump (bump-attempts.test.ts).
    mocks.uploadToR2Mock.mockRejectedValueOnce(new Error("R2 503: service unavailable"))
    const row: KieJobRow = {
      id: "j-suno-upload-throw",
      provider_kind: "kie-suno",
      provider_task_id: "t-suno-up",
      reconcile_attempts: 0,
      job_type: "suno-generate",
    }

    await expect(reconcileKieJob(row)).resolves.toBeUndefined()

    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    const bumpCall = mocks.jobsUpdateMock.mock.calls.find(
      (c) => (c[0] as Record<string, unknown>).reconcile_attempts === 1,
    )
    expect(bumpCall).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// pollAttempts threading (stall-guard resume polling, incident 2026-07-15)
// ---------------------------------------------------------------------------
//
// The worker's stall re-pick (inline reconcile) runs INSIDE a live BullMQ
// handler, so it can afford to RESUME polling a still-running upstream task
// with a full attempt budget instead of the cron's one-shot probe. Without
// this, a job re-picked while the provider is still generating gets one
// failed probe, a bumped attempt counter, and then waits for the cron's
// 20-minute staleness threshold — the exact UX hole the drain fix closes.
describe("reconcileKieJob pollAttempts threading", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.finalizeMock.mockResolvedValue({ ok: true })
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
  })

  const successPoll = {
    resultJson: { resultUrls: ["https://kie.example/r.png"] },
    taskId: "t-poll",
  }

  it("kie-standard: opts.pollAttempts is forwarded to pollKieTask", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce(successPoll)
    await reconcileKieJob(
      { id: "j-pa", provider_kind: "kie-standard", provider_task_id: "t-pa", reconcile_attempts: 0, job_type: "generate-image" },
      { claimant: "worker", pollAttempts: 120 },
    )
    expect(mocks.pollKieTaskMock).toHaveBeenCalledWith("t-pa", 120, undefined, { requestedAspectRatio: undefined })
  })

  it("kie-standard: the ratio the job's own settings chose rides the poll, for the failure sentence", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce(successPoll)
    await reconcileKieJob(
      { id: "j-ar", provider_kind: "kie-standard", provider_task_id: "t-ar", reconcile_attempts: 0, job_type: "generate-image", input_data: { aspectRatio: "3:2" } },
      { claimant: "worker", pollAttempts: 120 },
    )
    expect(mocks.pollKieTaskMock).toHaveBeenCalledWith("t-ar", 120, undefined, { requestedAspectRatio: "3:2" })
  })

  it("kie-standard: defaults to a single probe when opts.pollAttempts is absent (cron path unchanged)", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce(successPoll)
    await reconcileKieJob(
      { id: "j-pa-default", provider_kind: "kie-standard", provider_task_id: "t-pa1", reconcile_attempts: 0, job_type: "generate-image" },
    )
    expect(mocks.pollKieTaskMock).toHaveBeenCalledWith("t-pa1", 1, undefined, { requestedAspectRatio: undefined })
  })

  it("kie-kontext + kie-luma: pollAttempts forwarded to their pollers too", async () => {
    mocks.pollKontextTaskMock.mockResolvedValueOnce(successPoll)
    await reconcileKieJob(
      { id: "j-kontext", provider_kind: "kie-kontext", provider_task_id: "t-k", reconcile_attempts: 0, job_type: "generate-image" },
      { claimant: "worker", pollAttempts: 60 },
    )
    expect(mocks.pollKontextTaskMock).toHaveBeenCalledWith("t-k", 60)

    mocks.pollLumaTaskMock.mockResolvedValueOnce(successPoll)
    await reconcileKieJob(
      { id: "j-luma", provider_kind: "kie-luma", provider_task_id: "t-l", reconcile_attempts: 0, job_type: "image-to-video" },
      { claimant: "worker", pollAttempts: 60 },
    )
    expect(mocks.pollLumaTaskMock).toHaveBeenCalledWith("t-l", 60)
  })
})

// ---------------------------------------------------------------------------
// NOT_GENERIC_RECOVERABLE (Task 4, B2b): DAG-node-type, entity-handler, and
// unknown/NULL job_type rows must bump reconcile_attempts with a NAMED reason
// instead of being cast into finalizeJobWithMedia (the old
// `(row.job_type ?? "generate-image") as FinalizeJobType`), which threw
// "unknown jobType" and rode the exhaustion path to a bogus refund.
//
// G-7 harness note: this file has no `bumpMock`/`lastBumpReason` — only
// fal.test.ts mocks `../bump-attempts.js`. Rather than invent a second,
// parallel bump-attempts harness here, `bumpAttemptsOrExhaust` stays the REAL
// implementation (as it already is for every other test in this file) and
// `lastBumpReason` reads the reason back off the same `jobsUpdateMock` every
// other test in this file already asserts against.
// ---------------------------------------------------------------------------
describe("NOT_GENERIC_RECOVERABLE rows", () => {
  const row = (over: Partial<KieJobRow> = {}): KieJobRow => ({
    id: "j-row",
    provider_kind: "kie-standard",
    provider_task_id: "t-row",
    reconcile_attempts: 0,
    job_type: "generate-image",
    ...over,
  })

  const lastJobsUpdate = (): Record<string, unknown> =>
    (mocks.jobsUpdateMock.mock.calls.at(-1)?.[0] as Record<string, unknown> | undefined) ?? {}

  const lastBumpReason = (): string => {
    const last = lastJobsUpdate()
    return typeof last.reconcile_last_error === "string" ? last.reconcile_last_error : ""
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.finalizeMock.mockResolvedValue({ ok: true })
    mocks.refundMock.mockResolvedValue(undefined)
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
    // The guard sits AFTER the poll (M-4a), so every test here except the
    // "still fails fast" one needs the poll to succeed to reach it.
    mocks.pollKieTaskMock.mockResolvedValue({
      resultJson: { resultUrls: ["https://kie.example/should-not-reach-finalize.png"] },
      providerMs: 100,
      taskId: "t-default",
    })
  })

  it("bumps with a named reason instead of calling finalize for a DAG character row", async () => {
    await reconcileKieJob(row({
      id: "job-dag-char",
      provider_kind: "kie-standard",
      provider_task_id: "task-dag-char",
      job_type: "character",
    }))
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    // The poll DOES run — the guard sits after it on purpose (M-4a), so a
    // genuinely-failed provider task still fails fast + refunds on tick 1.
    expect(mocks.pollKieTaskMock).toHaveBeenCalled()
    expect(lastBumpReason()).toMatch(/not generically recoverable: character/)
  })

  it("still fails fast and refunds when the provider task itself failed", async () => {
    mocks.pollKieTaskMock.mockRejectedValue(
      new mocks.FakeKieError("Generation failed. Please try again.", true),
    )
    await reconcileKieJob(row({
      id: "job-dag-char-failed",
      provider_kind: "kie-standard",
      provider_task_id: "task-dag-char-failed",
      job_type: "character",
    }))
    // This is what the after-the-poll placement buys: tick 1 instead of 18.
    expect(mocks.refundMock).toHaveBeenCalled()
    expect(lastJobsUpdate().status).toBe("failed")
  })

  it("RECOVERS a route-origin generate-character row instead of bumping it", async () => {
    // This case used to assert the opposite — "bumps with a named reason" —
    // which is the 2026-09-03/09-07 incident written down as a passing test:
    // the provider had already produced the image, and riding the bump to 18
    // attempts refunded the user ~90 minutes later with nothing to show. The
    // entity studios keep their own completion writer; the reconciler now runs
    // THAT writer (lib/entity-finalize.ts) instead of discarding the result.
    mocks.pollKieTaskMock.mockResolvedValue({
      resultJson: { resultUrls: ["https://cdn.example/char.png"] },
      providerMs: 120,
    })
    await reconcileKieJob(row({
      id: "job-entity-char",
      provider_kind: "kie-standard",
      provider_task_id: "task-entity-char",
      job_type: "generate-character",
    }))
    expect(mocks.recoverEntityMock).toHaveBeenCalledWith({
      jobId: "job-entity-char",
      jobType: "generate-character",
      url: "https://cdn.example/char.png",
      claimant: "cron",
    })
    // Neither the generic finalize (which writes none of the studio rows) nor
    // the bump-toward-refund may fire.
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(lastBumpReason()).toBe("")
  })

  it("bumps the recovery, rather than swallowing it, when the entity tail throws", async () => {
    mocks.pollKieTaskMock.mockResolvedValue({
      resultJson: { resultUrls: ["https://cdn.example/char.png"] },
      providerMs: 120,
    })
    mocks.recoverEntityMock.mockRejectedValueOnce(new Error("r2 upload exploded"))
    await reconcileKieJob(row({
      id: "job-entity-throw",
      provider_kind: "kie-standard",
      provider_task_id: "task-entity-throw",
      job_type: "generate-character",
    }))
    expect(lastBumpReason()).toMatch(/r2 upload exploded/)
  })

  it("bumps rather than finalizing as an image when job_type is null", async () => {
    await reconcileKieJob(row({
      id: "job-null-type",
      provider_kind: "kie-standard",
      provider_task_id: "task-null-type",
      job_type: null,
    }))
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(lastBumpReason()).toMatch(/unknown job_type/)
  })

  it("still finalizes a genuine media row", async () => {
    mocks.pollKieTaskMock.mockResolvedValue({
      resultJson: { resultUrls: ["https://cdn.example/out.png"] },
      providerMs: 50,
      taskId: "t-img",
    })
    await reconcileKieJob(row({
      id: "job-img",
      provider_kind: "kie-standard",
      provider_task_id: "task-img",
      job_type: "generate-image",
    }))
    expect(mocks.finalizeMock).toHaveBeenCalledWith(expect.objectContaining({ jobType: "generate-image" }))
  })

  it("logs one line when the cron fails a job, so a burst is traceable in Railway", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.pollKieTaskMock.mockRejectedValue(
      new mocks.FakeKieError("Generation failed. Please try again.", true),
    )
    await reconcileKieJob(row({
      id: "job-silent-1",
      provider_kind: "kie-standard",
      provider_task_id: "task-silent-1",
      job_type: "generate-image",
    }))
    const lines = spy.mock.calls.map((c) => String(c[0]))
    expect(lines.some((l) => l.includes("[reconcile/kie]") && l.includes("job-silent-1"))).toBe(true)
    spy.mockRestore()
  })
})

// A recovered inpaint or masked edit gets the paste-back its worker runs before
// finalize (lib/reconcile/mask-paste-back.ts), so a stall re-pick or the cron
// never delivers the model's redraw.
const pasteBack = vi.hoisted(() => ({
  compositeInpaint: vi.fn(async () => "https://r2/inpaint/j.png"),
  pasteSourceOutsideMask: vi.fn(async (): Promise<string | undefined> => "https://scratch/mask-composite.png"),
}))
vi.mock("../../../services/inpaint/composite.js", () => pasteBack)

describe("reconcileKieJob: a recovered mask job is pasted back before it is finalized", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.finalizeMock.mockResolvedValue({ ok: true })
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
    mocks.pollKieTaskMock.mockResolvedValue({ resultJson: { resultUrls: ["https://kie.example/out.png"] }, providerMs: 10, taskId: "t" })
  })
  const row = (job_type: string, input_data: Record<string, unknown>): KieJobRow => ({
    id: "j-mask", provider_kind: "kie-standard", provider_task_id: "t", reconcile_attempts: 0, job_type, input_data,
  })

  it("a GPT Image 2.6 mask edit: the source pasted back outside the mask, recorded as maskComposited", async () => {
    await reconcileKieJob(row("image-to-image", { provider: "gpt-image-2-6-flare-i2i", imageUrl: "https://r2/src.png", maskUrl: "https://r2/mask.png" }))
    expect(pasteBack.pasteSourceOutsideMask).toHaveBeenCalledWith({ sourceUrl: "https://r2/src.png", resultUrl: "https://kie.example/out.png", maskUrl: "https://r2/mask.png", jobId: "j-mask", transparent: false })
    const input = mocks.finalizeMock.mock.calls[0]![0]
    expect(input.result.url).toBe("https://scratch/mask-composite.png")
    expect(input.result).not.toHaveProperty("extraUrls")
    expect(input.extraOutputData).toEqual({ ...taskMeta("t", 10), maskComposited: true })
  })

  it("a recovered mask edit that asked for a transparent background keeps it in the paste-back", async () => {
    await reconcileKieJob(row("image-to-image", { provider: "gpt-image-2-6-flare-i2i", imageUrl: "https://r2/src.png", maskUrl: "https://r2/mask.png", background: "transparent" }))
    expect(pasteBack.pasteSourceOutsideMask).toHaveBeenCalledWith(expect.objectContaining({ transparent: true }))
  })

  it("a Generate Image inpaint: the result composited over its base", async () => {
    await reconcileKieJob(row("generate-image", { provider: "gpt-image-2", baseImageUrl: "https://r2/base.png", maskUrl: "https://r2/mask.png" }))
    expect(pasteBack.compositeInpaint).toHaveBeenCalledWith({ baseUrl: "https://r2/base.png", resultUrl: "https://kie.example/out.png", maskUrl: "https://r2/mask.png", jobId: "j-mask" })
    expect(mocks.finalizeMock.mock.calls[0]![0].result.url).toBe("https://r2/inpaint/j.png")
  })

  it("a failed paste-back is never finalized: the attempt is bumped (and an exhausted job refunded)", async () => {
    pasteBack.pasteSourceOutsideMask.mockRejectedValueOnce(new Error("compositeInpaint: failed to fetch https://r2/src.png (500)"))
    await reconcileKieJob(row("image-to-image", { provider: "gpt-image-2-6-sunburst-i2i", imageUrl: "https://r2/src.png", maskUrl: "https://r2/mask.png" }))
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
  })

  it("an edit without a mask, or on a model that keeps the outside itself, is finalized as before", async () => {
    await reconcileKieJob(row("image-to-image", { provider: "gpt-image-2-6-flare-i2i", imageUrl: "https://r2/src.png" }))
    await reconcileKieJob(row("image-to-image", { provider: "ideogram-edit", imageUrl: "https://r2/src.png", maskUrl: "https://r2/mask.png" }))
    expect(pasteBack.pasteSourceOutsideMask).not.toHaveBeenCalled()
    expect(pasteBack.compositeInpaint).not.toHaveBeenCalled()
    for (const [input] of mocks.finalizeMock.mock.calls) expect(input.result.url).toBe("https://kie.example/out.png")
  })
})

// ---------------------------------------------------------------------------
// An own-writer node unit with a recovery (its recover.ts, through
// unit-recovery.ts): still in NOT_GENERIC_RECOVERABLE, so no generic finalize
// takes its row — but a finished task is delivered through the unit's own
// delivery instead of riding the 18-tick bump, and a delivery that cannot
// succeed fails + refunds on the same tick.
// ---------------------------------------------------------------------------
describe("an own-writer unit with a recovery", () => {
  const row = (over: Partial<KieJobRow> = {}): KieJobRow => ({
    id: "j-unit",
    provider_kind: "kie-standard",
    provider_task_id: "t-unit",
    reconcile_attempts: 0,
    job_type: OWN_WRITER,
    input_data: { imageUrl: "https://r2/in.png", maxLayers: 3, size: "2K", type: OWN_WRITER },
    ...over,
  })
  const RESULT = { resultObject: { layers_data: [{ z_index: 0, url: "https://kie/base.png" }] }, resultUrls: ["https://kie/base.png", "https://kie/l1.png"] }
  const failedUpdate = (): Record<string, unknown> | undefined =>
    mocks.jobsUpdateMock.mock.calls.map((c) => c[0] as Record<string, unknown>).find((u) => u.status === "failed")

  beforeEach(() => {
    vi.clearAllMocks()
    unitRecovery.recover.mockResolvedValue({ ok: true })
    mocks.refundMock.mockResolvedValue(undefined)
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
    mocks.pollKieTaskMock.mockResolvedValue({ resultJson: RESULT, providerMs: 25000, rawRecordInfo: { code: 200, data: { creditsConsumed: 15.84 } }, taskId: "t-unit" })
  })

  it("hands the finished task's WHOLE result, its cost, the job's input_data and the claimant to the unit's recovery — no generic finalize, no bump", async () => {
    await reconcileKieJob(row())
    expect(unitRecovery.recover).toHaveBeenCalledTimes(1)
    expect(unitRecovery.recover).toHaveBeenCalledWith({
      jobId: "j-unit",
      input: { imageUrl: "https://r2/in.png", maxLayers: 3, size: "2K", type: OWN_WRITER },
      taskId: "t-unit",
      providerKind: "kie-standard",
      result: RESULT,
      providerCredits: 15.84,
      providerMs: 25000,
      claimant: "cron",
    })
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).not.toHaveBeenCalled()
  })

  it("the worker's stall re-pick (inline reconcile) threads its claimant and full poll budget", async () => {
    await reconcileKieJob(row(), { claimant: "worker", pollAttempts: 120 })
    expect(mocks.pollKieTaskMock).toHaveBeenCalledWith("t-unit", 120, undefined, expect.anything())
    expect(unitRecovery.recover.mock.calls[0]![0]).toMatchObject({ claimant: "worker" })
  })

  it("a task with no result URL still reaches the unit's parser (never the generic 'no result URL' bump)", async () => {
    const empty = { resultObject: { layers_data: [] } }
    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: empty, providerMs: 1, rawRecordInfo: { code: 200, data: {} }, taskId: "t-unit" })
    await reconcileKieJob(row())
    expect(unitRecovery.recover.mock.calls[0]![0]).toMatchObject({ result: empty })
    expect(unitRecovery.recover.mock.calls[0]![0]).not.toHaveProperty("providerCredits")
    expect(mocks.jobsUpdateMock).not.toHaveBeenCalledWith(expect.objectContaining({ reconcile_attempts: 1 }))
  })

  it("a delivery that cannot succeed (an unreadable result, a base that cannot be stored) fails the job and refunds it on THIS tick — never the bump", async () => {
    unitRecovery.recover.mockRejectedValueOnce(new Error("Split the result: the base picture could not be saved (R2 down)"))
    await reconcileKieJob(row())
    const failed = failedUpdate()
    expect(failed).toMatchObject({ status: "failed", error_message: "Split the result: the base picture could not be saved (R2 down)", reconcile_last_error: "delivery_failed" })
    expect(mocks.jobsUpdateInMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
    expect(mocks.refundMock).toHaveBeenCalledWith("j-unit")
    expect(mocks.jobsUpdateMock).not.toHaveBeenCalledWith(expect.objectContaining({ reconcile_attempts: 1 }))
  })

  it("a delivery that completed the job before it threw keeps its charge: no refund when the failure write did not flip the row", async () => {
    unitRecovery.recover.mockRejectedValueOnce(new Error("asset write failed"))
    mocks.jobsUpdateInMock.mockReturnValueOnce({ select: vi.fn().mockResolvedValue({ data: [], error: null }) } as never)
    await reconcileKieJob(row())
    expect(failedUpdate()).toBeDefined()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("a worker drain during the re-pick is rethrown, the row left as it is", async () => {
    unitRecovery.recover.mockRejectedValueOnce(new DrainAbortError())
    await expect(reconcileKieJob(row(), { claimant: "worker" })).rejects.toBeInstanceOf(DrainAbortError)
    expect(failedUpdate()).toBeUndefined()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("a finalize that was not ok (another finalizer won, a held result) is no failure", async () => {
    unitRecovery.recover.mockResolvedValueOnce({ ok: false })
    await reconcileKieJob(row())
    expect(failedUpdate()).toBeUndefined()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("a task that failed upstream still fails fast + refunds, without the recovery", async () => {
    mocks.pollKieTaskMock.mockRejectedValueOnce(new mocks.FakeKieError("Generation failed. Please try again.", true))
    await reconcileKieJob(row())
    expect(unitRecovery.recover).not.toHaveBeenCalled()
    expect(failedUpdate()).toMatchObject({ status: "failed", reconcile_last_error: "upstream_failed" })
    expect(mocks.refundMock).toHaveBeenCalledWith("j-unit")
  })

  it("a task still running is bumped for the next tick, without the recovery", async () => {
    mocks.pollKieTaskMock.mockRejectedValueOnce(new Error("task timed out after 1 poll attempts"))
    await reconcileKieJob(row())
    expect(unitRecovery.recover).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ reconcile_attempts: 1 }))
  })

  it("a unit row on a kind that is not a record-info task is bumped, never misread", async () => {
    await reconcileKieJob(row({ provider_kind: "kie-veo" }))
    expect(unitRecovery.recover).not.toHaveBeenCalled()
    expect(mocks.pollVeoTaskMock).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ reconcile_attempts: 1 }))
  })

  it("a type with no recovery is untouched by it: a DAG character row still bumps with its named reason", async () => {
    await reconcileKieJob(row({ job_type: "character", input_data: null }))
    expect(unitRecovery.recover).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ reconcile_last_error: expect.stringMatching(/not generically recoverable: character/) }))
  })
})

// ---------------------------------------------------------------------------
// A job finished by a recovery path (the cron, or the worker's re-pick after a
// restart — both reach reconcileKieJob) records what KIE billed for its saved
// task, as a job finished normally does: the record's credits at the rate
// `kieRecoveredCostUsd` applies. A record with no figure leaves the column
// unwritten (cost null → omitted by finalize). Recorded only: the settlement
// inputs finalize reads (`meteredCost`, `collectOverHold`, `meteredBaseCredits`)
// are exactly what they were.
// ---------------------------------------------------------------------------
describe("a recovered job records what KIE billed for its saved task", () => {
  const record = (credits: number) => ({ code: 200, data: { creditsConsumed: credits } })
  const lastFinalizeInput = (): Record<string, unknown> =>
    mocks.finalizeMock.mock.calls.at(-1)?.[0] as Record<string, unknown>
  const lastResult = (): Record<string, unknown> => lastFinalizeInput().result as Record<string, unknown>
  const expectSettlementUnchanged = () => {
    const input = lastFinalizeInput()
    const result = lastResult()
    expect(result).not.toHaveProperty("meteredCost")
    expect(result).not.toHaveProperty("collectOverHold")
    expect(input).not.toHaveProperty("meteredBaseCredits")
    expect(input).not.toHaveProperty("extraNonProviderCredits")
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.finalizeMock.mockResolvedValue({ ok: true })
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
  })

  for (const [jobType, provider] of [["video-to-video", "happyhorse-edit"], ["video-to-video", "wan-videoedit"], ["motion-transfer", "kling"]] as const) {
    it(`${jobType} (${provider}) on kie-standard: provider_cost = the record's credits × KIE_CREDIT_USD`, async () => {
      mocks.pollKieTaskMock.mockResolvedValueOnce({
        resultJson: { resultUrls: ["https://kie.example/out.mp4"] },
        providerMs: 50000,
        rawRecordInfo: record(84),
        taskId: "t-v",
      })
      await reconcileKieJob({
        id: "j-v", provider_kind: "kie-standard", provider_task_id: "t-v", reconcile_attempts: 0,
        job_type: jobType, input_data: { provider },
      })
      expect(lastResult().cost).toBeCloseTo(84 * KIE_CREDIT_USD, 10)
      expect(lastResult().providerUsed).toBe("kie")
      expectSettlementUnchanged()
    })
  }

  it("the worker's re-pick after a deploy restart (claimant 'worker') records the same figure", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/out.mp4"] },
      rawRecordInfo: record(30),
      taskId: "t-w",
    })
    await reconcileKieJob(
      { id: "j-w", provider_kind: "kie-standard", provider_task_id: "t-w", reconcile_attempts: 0, job_type: "motion-transfer" },
      { claimant: "worker", pollAttempts: 120 },
    )
    expect(lastFinalizeInput().claimant).toBe("worker")
    expect(lastResult().cost).toBeCloseTo(30 * KIE_CREDIT_USD, 10)
    expectSettlementUnchanged()
  })

  it("a record with no credits figure records nothing (cost null, the column left as it is)", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/out.mp4"] },
      rawRecordInfo: { code: 200, data: { state: "success" } },
      taskId: "t-n",
    })
    await reconcileKieJob({ id: "j-n", provider_kind: "kie-standard", provider_task_id: "t-n", reconcile_attempts: 0, job_type: "video-to-video" })
    expect(lastResult().cost).toBeNull()
    expectSettlementUnchanged()
  })

  it("kie-luma (Luma Modify) reads the same record figure off its poll", async () => {
    mocks.pollLumaTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/luma.mp4"] }, rawRecordInfo: record(120) })
    await reconcileKieJob({ id: "j-l", provider_kind: "kie-luma", provider_task_id: "t-l", reconcile_attempts: 0, job_type: "video-to-video" })
    expect(lastResult().cost).toBeCloseTo(120 * KIE_CREDIT_USD, 10)
    expectSettlementUnchanged()
  })

  it("kie-veo reads the record figure when its record carries one, and records nothing when it does not", async () => {
    mocks.pollVeoTaskMock.mockResolvedValueOnce({ resultUrls: ["https://veo.example/a.mp4"], rawRecordInfo: record(60) })
    await reconcileKieJob({ id: "j-veo1", provider_kind: "kie-veo", provider_task_id: "t-veo1", reconcile_attempts: 0, job_type: "image-to-video" })
    expect(lastResult().cost).toBeCloseTo(60 * KIE_CREDIT_USD, 10)

    mocks.pollVeoTaskMock.mockResolvedValueOnce({ resultUrls: ["https://veo.example/b.mp4"], rawRecordInfo: { code: 200, data: { successFlag: 1 } } })
    await reconcileKieJob({ id: "j-veo2", provider_kind: "kie-veo", provider_task_id: "t-veo2", reconcile_attempts: 0, job_type: "image-to-video" })
    expect(lastResult().cost).toBeNull()
  })

  it("a kind whose poll returns only the result URL (kie-aleph) records nothing", async () => {
    mocks.pollAlephTaskMock.mockResolvedValueOnce("https://kie.example/aleph.mp4")
    await reconcileKieJob({ id: "j-a", provider_kind: "kie-aleph", provider_task_id: "t-a", reconcile_attempts: 0, job_type: "video-to-video" })
    expect(lastResult().cost).toBeNull()
  })

  it("a Seedance run settled on its delivered clip keeps its metered base: the recorded figure rides beside it", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({
      resultJson: { resultUrls: ["https://kie.example/sd.mp4"] },
      rawRecordInfo: record(400),
      taskId: "t-sd2",
    })
    settle.measure.mockResolvedValueOnce(7193)
    await reconcileKieJob({
      id: "j-sd2", provider_kind: "kie-standard", provider_task_id: "t-sd2", reconcile_attempts: 0, job_type: "image-to-video",
      input_data: { provider: "seedance-2-5", resolution: "1080p", duration: 12, referenceVideoUrls: ["https://r2.example.com/videos/ref.mp4"], refVideoDurationsSec: [30] },
    })
    expect(lastFinalizeInput().meteredBaseCredits).toBe(7193)
    expect(lastResult().cost).toBeCloseTo(400 * KIE_CREDIT_USD, 10)
    expect(lastResult()).not.toHaveProperty("meteredCost")
  })

  it("an entity job recovered from its saved task hands the same figure to the entity tail; none when the record has none", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://cdn.example/c.png"] }, rawRecordInfo: record(8), taskId: "t-e" })
    await reconcileKieJob({ id: "j-e", provider_kind: "kie-standard", provider_task_id: "t-e", reconcile_attempts: 0, job_type: "generate-character" })
    const args = mocks.recoverEntityMock.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(args.providerCost).toBeCloseTo(8 * KIE_CREDIT_USD, 10)

    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://cdn.example/d.png"] }, taskId: "t-e2" })
    await reconcileKieJob({ id: "j-e2", provider_kind: "kie-standard", provider_task_id: "t-e2", reconcile_attempts: 0, job_type: "generate-character" })
    expect(mocks.recoverEntityMock.mock.calls.at(-1)?.[0]).not.toHaveProperty("providerCost")
  })
})

describe("a watched default run (lib/platform-run-watch.ts)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.refundMock.mockResolvedValue(undefined)
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
  })

  async function listening() {
    const { setPluginServices } = await import("../../private-plugins/services-registry.js")
    const { platformRunWatch, PLATFORM_RUN_WATCH_KEY, __resetReportedForTests } = await import("../../platform-run-watch.js")
    __resetReportedForTests()
    const platformRunFailed = vi.fn()
    setPluginServices({ alternateRoutes: { platformRunFailed } as never })
    const inputFor = (jobId: string) => ({ provider: "model-a", [PLATFORM_RUN_WATCH_KEY]: platformRunWatch(jobId, { kind: "video", model: "model-a", key: "k-1", baseCredits: 10 }) })
    return { platformRunFailed, inputFor, done: () => setPluginServices({}) }
  }

  const providerFault = (cls = "provider") => Object.assign(new mocks.FakeKieError("Generation failed.", true), { failureClass: cls })

  it("reports a task the provider failed for a reason of its own, after the failure and its refund", async () => {
    const w = await listening()
    mocks.pollKieTaskMock.mockRejectedValueOnce(providerFault())
    await reconcileKieJob({ id: "j-w", provider_kind: "kie-standard", provider_task_id: "t", reconcile_attempts: 0, job_type: "image-to-video", input_data: w.inputFor("j-w") })
    expect(mocks.refundMock).toHaveBeenCalledWith("j-w")
    expect(w.platformRunFailed).toHaveBeenCalledWith(expect.objectContaining({ jobId: "j-w", kind: "video", model: "model-a", key: "k-1", stage: "run" }))
    w.done()
  })

  it("says nothing of a content refusal, of a job with no record, or when another writer had already ended the job", async () => {
    const w = await listening()
    mocks.pollKieTaskMock.mockRejectedValueOnce(providerFault("content"))
    await reconcileKieJob({ id: "j-c", provider_kind: "kie-standard", provider_task_id: "t", reconcile_attempts: 0, job_type: "image-to-video", input_data: w.inputFor("j-c") })
    mocks.pollKieTaskMock.mockRejectedValueOnce(providerFault())
    await reconcileKieJob({ id: "j-n", provider_kind: "kie-standard", provider_task_id: "t", reconcile_attempts: 0, job_type: "image-to-video", input_data: { provider: "model-a" } })
    mocks.pollKieTaskMock.mockRejectedValueOnce(providerFault())
    const cas = mocks.jobsUpdateInMock.getMockImplementation()
    mocks.jobsUpdateInMock.mockImplementationOnce(() => ({ select: vi.fn().mockResolvedValue({ data: [], error: null }) }))
    await reconcileKieJob({ id: "j-m", provider_kind: "kie-standard", provider_task_id: "t", reconcile_attempts: 0, job_type: "image-to-video", input_data: w.inputFor("j-m") })
    if (cas) mocks.jobsUpdateInMock.mockImplementation(cas)
    expect(w.platformRunFailed).not.toHaveBeenCalled()
    w.done()
  })
})

describe("reconcileKieJob — a followed Extend Video's stored task (decided 2026-12-10)", () => {
  const extendRow = (over: Partial<KieJobRow> = {}): KieJobRow => ({
    id: "j-ext",
    provider_kind: "kie-standard",
    provider_task_id: "t-ext",
    reconcile_attempts: 0,
    job_type: "extend-video",
    input_data: { provider: "seedance-2-5-extend" },
    ...over,
  })

  beforeEach(() => {
    vi.clearAllMocks()
    followedExtend.held.mockResolvedValue(false)
    mocks.finalizeMock.mockResolvedValue({ ok: true })
    mocks.refundMock.mockResolvedValue(undefined)
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
  })

  it("a done task is never delivered raw: the job is queued again for its handler to stitch", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/extension.mp4"] }, taskId: "t-ext" })
    await reconcileKieJob(extendRow())
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(followedExtend.requeue).toHaveBeenCalledWith(extendRow())
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  it("a task still running, or one that cannot be read, is queued the same way rather than bumped", async () => {
    mocks.pollKieTaskMock.mockRejectedValueOnce(new Error("task timed out after 1 poll attempts"))
    await reconcileKieJob(extendRow({ provider_kind: "kie-long-video" }))
    expect(followedExtend.requeue).toHaveBeenCalledTimes(1)
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).not.toHaveBeenCalled()
  })

  it("a task the provider failed fails and is refunded, never queued", async () => {
    mocks.pollKieTaskMock.mockRejectedValueOnce(new mocks.FakeKieError("Generation failed.", true))
    await reconcileKieJob(extendRow())
    expect(mocks.refundMock).toHaveBeenCalledWith("j-ext")
    expect(followedExtend.requeue).not.toHaveBeenCalled()
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
  })

  it("a job another environment sent, or a queue entry still holds, is left to the held bound: not polled, not queued, no attempt counted", async () => {
    followedExtend.held.mockResolvedValueOnce(true)
    await reconcileKieJob(extendRow())
    expect(followedExtend.leaveHeld).toHaveBeenCalledWith(extendRow())
    expect(mocks.pollKieTaskMock).not.toHaveBeenCalled()
    expect(followedExtend.requeue).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).not.toHaveBeenCalled()
  })

  it("an Extend Video whose provider stores no task keeps the generic path", async () => {
    mocks.pollKieTaskMock.mockResolvedValueOnce({ resultJson: { resultUrls: ["https://kie.example/x.mp4"] }, taskId: "t-ext" })
    await reconcileKieJob(extendRow({ input_data: { provider: "gemini-omni-flash-1-2-extend" } }))
    expect(followedExtend.held).not.toHaveBeenCalled()
    expect(followedExtend.leaveHeld).not.toHaveBeenCalled()
    expect(followedExtend.requeue).not.toHaveBeenCalled()
  })
})
