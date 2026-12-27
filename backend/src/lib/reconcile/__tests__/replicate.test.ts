import { probeVideoStreamDurationSource } from "../../../providers/video/ffmpeg-utils.js"
vi.mock("../../../providers/video/ffmpeg-utils.js", () => ({probeVideoStreamDurationSource:vi.fn(async () => 29.133333)}))
import { describe, it, expect, vi, beforeEach } from "vitest"

const mocks = vi.hoisted(() => {
  const fetchMock = vi.fn()
  const finalizeMock = vi.fn().mockResolvedValue({ ok: true })
  const refundMock = vi.fn().mockResolvedValue(undefined)
  const recoverEntityMock = vi.fn().mockResolvedValue(undefined)
  const jobsSingleMock = vi.fn().mockResolvedValue({
    data: { reconcile_attempts: 0 },
    error: null,
  })
  const jobsSelectEqMock = vi.fn(() => ({ single: jobsSingleMock }))
  const jobsSelectMock = vi.fn(() => ({ eq: jobsSelectEqMock }))
  const jobsUpdateNeqMock = vi.fn().mockResolvedValue({ data: null, error: null })
  // markJobFailed (lib/job-failure.ts) ends its CAS with `.select("id")` and
  // reads the returned rows to answer "did WE flip it?" — the mock must model
  // that or every migrated writer sees a lost race.
  const jobsUpdateCasSelectMock = vi.fn().mockResolvedValue({ data: [{ id: "j-1" }], error: null })
  const jobsUpdateInMock = vi.fn(() => ({ select: jobsUpdateCasSelectMock }))
  // G-7: capture every jobs.update(payload) so tests can assert on the exact
  // recorded update (lastJobsUpdate below), not just individual fields.
  const jobsUpdates: Array<Record<string, unknown>> = []
  // Fix round 1: applyTrainingTerminalStatus's jobs update chains a SECOND
  // .eq() before .not() (`.eq("id",jobId).eq("user_id",...).not(...)`) —
  // distinct from markFailed's `.eq("id",jobId).in("status",[...])`. The
  // object returned for col==="id" supports both chain shapes.
  // The TRAINING branch scopes its writes `.eq("id").eq("user_id")` and then
  // filters on status. It used a NEGATIVE filter (`.not("status","in",
  // "(completed,failed,cancelled)")`) which matches `pending_review` — spec
  // §17.1 tightens exactly these two writes to a positive `.in`.
  const jobsTrainingNotMock = vi.fn().mockResolvedValue({ data: null, error: null })
  const jobsTrainingInMock = vi.fn().mockResolvedValue({ data: null, error: null })
  const jobsUpdateSecondEqMock = vi.fn(() => ({
    not: jobsTrainingNotMock,
    in: jobsTrainingInMock,
  }))
  const jobsUpdateMock = vi.fn((arg: Record<string, unknown>) => {
    jobsUpdates.push(arg)
    return {
      eq: vi.fn((col: string, _val: string) => {
        if (col === "id") {
          // markFailed now CAS-guards with .in("status",[...]) (M6-consistent),
          // older sites used .neq("status","cancelled") — support both terminals.
          return Object.assign(
            Promise.resolve({ data: null, error: null }),
            { neq: jobsUpdateNeqMock, in: jobsUpdateInMock, eq: jobsUpdateSecondEqMock },
          )
        }
        return { neq: jobsUpdateNeqMock, in: jobsUpdateInMock, eq: jobsUpdateSecondEqMock }
      }),
    }
  })

  // Fix round 1: `characters` table mocks for applyTrainingTerminalStatus's
  // terminal (failed/canceled) branch — findCharacterForTraining's
  // `.select(...).eq(...).limit(1).single()` and the characters `.update(...)
  // .eq(...).eq(...).not(...)` write.
  const character: Record<string, unknown> = {
    id: "char-1",
    user_id: "user-1",
    lora_training_replicate_id: "tr-fail-1",
    deleted_at: null,
  }
  const charactersSingleMock = vi.fn(() => Promise.resolve({ data: character, error: null }))
  const charactersSelectMock = vi.fn(() => ({
    eq: vi.fn(() => ({ limit: vi.fn(() => ({ single: charactersSingleMock })) })),
  }))
  const charactersUpdates: Array<Record<string, unknown>> = []
  const charactersUpdateMock = vi.fn((arg: Record<string, unknown>) => {
    charactersUpdates.push(arg)
    return { eq: vi.fn(() => ({ eq: vi.fn(() => ({ not: vi.fn().mockResolvedValue({ data: null, error: null }) })) })) }
  })

  const fromMock = vi.fn((table: string) => {
    if (table === "characters") {
      return { select: charactersSelectMock, update: charactersUpdateMock }
    }
    return {
      select: jobsSelectMock,
      update: jobsUpdateMock,
    }
  })

  // Task 6 (transcribe recovery): markJobCompleted/commitJobCredits are
  // mocked out entirely (same pattern as elevenlabs.test.ts) — the real
  // implementations reach ee/ billing code and a `usage_logs` query shape
  // this file's generic jobs-table mock doesn't model, and none of that is
  // what these tests are checking (they assert on the jobs.update() the
  // reconcile branch itself drives via markJobCompleted's arguments).
  const markCompletedMock = vi.fn().mockResolvedValue(true)
  const commitMock = vi.fn().mockResolvedValue(undefined)
  // loadUsageLogId is a real (unmocked-by-default) job-finalize.js export —
  // stubbed here for the same reason: its `usage_logs` lookup shape isn't
  // what these tests exercise.
  const loadUsageLogIdMock = vi.fn().mockResolvedValue("usage-log-tr-1")

  return {
    fetchMock,
    finalizeMock,
    refundMock,
    fromMock,
    jobsSingleMock,
    jobsUpdateMock,
    jobsUpdateNeqMock,
    jobsUpdateInMock,
    jobsTrainingNotMock,
    jobsTrainingInMock,
    jobsUpdates,
    charactersUpdates,
    character,
    markCompletedMock,
    commitMock,
    loadUsageLogIdMock,
    // G-7: the prediction the mocked fetch/prediction fetcher resolves with,
    // set per-test via setPrediction below.
    prediction: null as Record<string, unknown> | null,
    recoverEntityMock,
  }
})

vi.mock("../../supabase.js", () => ({ supabase: { from: mocks.fromMock } }))
vi.mock("../../job-finalize.js", async (importOriginal) => {
  // isFinalizeJobType + NOT_GENERIC_RECOVERABLE are pure lookups over static
  // sets — keep the REAL ones so the narrowing under test is the real thing,
  // not a re-declared copy that could drift from job-finalize.ts.
  const actual = await importOriginal<typeof import("../../job-finalize.js")>()
  return { ...actual, finalizeJobWithMedia: mocks.finalizeMock, loadUsageLogId: mocks.loadUsageLogIdMock }
})
vi.mock("../../credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: mocks.refundMock }))
vi.mock("../entity-recovery.js", async (importOriginal) => {
  // Real `isEntityMediaJobType` (the narrowing under test), stubbed recovery —
  // its own behavior is covered end-to-end in `entity-recovery.test.ts`.
  const actual = await importOriginal<typeof import("../entity-recovery.js")>()
  return { ...actual, recoverEntityJob: mocks.recoverEntityMock }
})
vi.mock("../../config.js", () => ({ config: { REPLICATE_API_TOKEN: "test-token" } }))
// Face Swap's settle reads its live row (lib/face-swap-input.ts): within it by default.
const faceSwap = vi.hoisted(() => ({ settle: vi.fn(async (_cost: unknown): Promise<Record<string, unknown>> => ({})) }))
vi.mock("../../face-swap-input.js", () => ({ faceSwapSettle: faceSwap.settle }))
// A recovered Face Swap's sound (face-swap-audio.ts, its own tests): none restored by default.
const swapAudio = vi.hoisted(() => ({ recover: vi.fn(async (_row: unknown, _url: string): Promise<string | undefined> => undefined) }))
vi.mock("../face-swap-audio.js", () => ({ recoveredFaceSwapWithAudio: swapAudio.recover }))
vi.mock("../../../workers/shared.js", () => ({
  markJobCompleted: mocks.markCompletedMock,
  commitJobCredits: mocks.commitMock,
}))

import { reconcileReplicateJob, type ReplicateJobRow } from "../replicate.js"
import { MASK_NO_REGION_MESSAGE } from "../../../providers/replicate/failure-messages.js"
import { REPLICATE_MODEL_USD_PER_SEC, extractCost } from "../../../providers/replicate/client.js"
import { FACE_SWAP_COST_MODEL_KEY } from "../../../providers/replicate/face-swap.js"
import { usdToCredits } from "@nodaro/shared/credits"

// G-7 harness accessors (did not exist before this task).
const lastJobsUpdate = (): Record<string, unknown> => mocks.jobsUpdates.at(-1) ?? {}
const lastCharactersUpdate = (): Record<string, unknown> => mocks.charactersUpdates.at(-1) ?? {}
const setPrediction = (p: Record<string, unknown>) => {
  mocks.prediction = p
}

// Task 6: shared row builder for the "transcribe recovery" describe block,
// mirroring elevenlabs.test.ts's `row()` helper.
function row(overrides: Partial<ReplicateJobRow> = {}): ReplicateJobRow {
  return {
    id: "j-tr",
    provider_kind: "replicate-prediction",
    provider_task_id: "pred-tr",
    reconcile_attempts: 0,
    job_type: "transcribe",
    ...overrides,
  }
}

describe("reconcileReplicateJob", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = mocks.fetchMock as unknown as typeof fetch
    mocks.finalizeMock.mockResolvedValue({ ok: true })
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
    mocks.markCompletedMock.mockResolvedValue(true)
    mocks.commitMock.mockResolvedValue(undefined)
    mocks.loadUsageLogIdMock.mockResolvedValue("usage-log-tr-1")
    mocks.jobsUpdates.length = 0
    mocks.charactersUpdates.length = 0
    mocks.prediction = null
    // Default fetch behavior reads whatever setPrediction() last set. Tests
    // that need finer control over the raw HTTP response (non-ok, etc.) still
    // override with mockResolvedValueOnce, which takes priority per-call.
    mocks.fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => mocks.prediction,
    }))
  })

  it("succeeded with output URL → finalizes with the URL", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: "p-1",
        status: "succeeded",
        output: "https://replicate.example/result.png",
        metrics: { predict_time: 4.5 },
      }),
    })
    const row: ReplicateJobRow = {
      id: "j-r",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-1",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(mocks.finalizeMock).toHaveBeenCalledWith({
      jobId: "j-r",
      jobType: "generate-image",
      claimant: "cron",
      result: expect.objectContaining({
        url: "https://replicate.example/result.png",
        providerUsed: "replicate",
        providerMs: 4500,
      }),
    })
  })

  it("succeeded video-depth row → finalizes as video-depth with the provider URL", async () => {
    // Crash recovery finalizes the delivered URL as-is: the worker's grayscale
    // pass (videoDepthNeedsGrayscalePass) does not run on this lane.
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: "p-depth",
        status: "succeeded",
        output: "https://replicate.example/depth.mp4",
        metrics: { predict_time: 30 },
      }),
    })
    await reconcileReplicateJob({
      id: "j-depth",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-depth",
      reconcile_attempts: 0,
      job_type: "video-depth",
      input_data: { provider: "depth-anything-frames" },
    })
    expect(mocks.finalizeMock).toHaveBeenCalledWith({
      jobId: "j-depth",
      jobType: "video-depth",
      claimant: "cron",
      result: expect.objectContaining({
        url: "https://replicate.example/depth.mp4",
        cost: null,
        providerUsed: "replicate",
        providerMs: 30000,
      }),
    })
  })

  it("recovers output-based lip-sync cost without using prediction time", async () => {
    mocks.fetchMock.mockResolvedValueOnce({ok:true,json:async () => ({id:"p-1",status:"succeeded",output:"https://replicate.example/result.mp4",metrics:{predict_time:164.1}})})
    vi.mocked(probeVideoStreamDurationSource).mockResolvedValue(29.133333)
    await reconcileReplicateJob({id:"j-r",provider_kind:"replicate-prediction",provider_task_id:"p-1",reconcile_attempts:0,job_type:"lip-sync",input_data:{provider:"lipsync-2-pro",audioDurationSec:29.281338}})
    expect(mocks.finalizeMock).toHaveBeenCalledWith(expect.objectContaining({result:expect.objectContaining({cost:29.133333 * 0.08325})}))
  })

  it("a recovered Face Swap within its row records what Replicate billed (its GPU seconds at the model's rate), with nothing metered", async () => {
    setPrediction({ id: "p-fs", status: "succeeded", output: "https://replicate.example/swap.mp4", metrics: { predict_time: 40 } })
    await reconcileReplicateJob({ id: "j-fs", provider_kind: "replicate-prediction", provider_task_id: "p-fs", reconcile_attempts: 0, job_type: "face-swap" })
    const input = mocks.finalizeMock.mock.calls.at(-1)![0] as Record<string, unknown> & { result: Record<string, unknown> }
    expect(input.result.cost).toBeCloseTo(40 * REPLICATE_MODEL_USD_PER_SEC[FACE_SWAP_COST_MODEL_KEY]!, 10)
    expect(faceSwap.settle).toHaveBeenCalledWith(input.result.cost)
    expect(input.result).not.toHaveProperty("displayCost")
    expect(input.result).not.toHaveProperty("meteredCost")
    expect(input.result).not.toHaveProperty("collectOverHold")
    expect(input).not.toHaveProperty("meteredBaseCredits")
  })

  it("a recovered Face Swap is delivered with the source clip's sound, as its worker delivers it", async () => {
    swapAudio.recover.mockResolvedValueOnce("https://r2.example/tmp/provider-input/j-fs3/face-swap-audio-x.mp4")
    setPrediction({ id: "p-fs3", status: "succeeded", output: "https://replicate.example/swap.mp4", metrics: { predict_time: 40 } })
    const row = { id: "j-fs3", provider_kind: "replicate-prediction", provider_task_id: "p-fs3", reconcile_attempts: 0, job_type: "face-swap", input_data: { videoUrl: "https://cdn.example/clip.mp4" } }
    await reconcileReplicateJob(row)
    expect(swapAudio.recover).toHaveBeenCalledWith(row, "https://replicate.example/swap.mp4")
    const input = mocks.finalizeMock.mock.calls.at(-1)![0] as Record<string, unknown> & { result: Record<string, unknown> }
    expect(input.result.url).toBe("https://r2.example/tmp/provider-input/j-fs3/face-swap-audio-x.mp4")
  })

  it("a recovered Face Swap Replicate billed past its row is settled as its worker settles it: the run's cost, collected above the hold", async () => {
    faceSwap.settle.mockResolvedValueOnce({ meteredCost: true, collectOverHold: true })
    setPrediction({ id: "p-fs2", status: "succeeded", output: "https://replicate.example/swap.mp4", metrics: { predict_time: 300 } })
    await reconcileReplicateJob({ id: "j-fs2", provider_kind: "replicate-prediction", provider_task_id: "p-fs2", reconcile_attempts: 0, job_type: "face-swap" })
    const input = mocks.finalizeMock.mock.calls.at(-1)![0] as Record<string, unknown> & { result: Record<string, unknown> }
    expect(input.result).toMatchObject({ meteredCost: true, collectOverHold: true })
  })

  it("a recovered LatentSync run is charged what its prediction cost, never the whole hold", async () => {
    setPrediction({ id: "p-ls", status: "succeeded", output: "https://replicate.example/lips.mp4", metrics: { predict_time: 100 } })
    await reconcileReplicateJob({ id: "j-ls", provider_kind: "replicate-prediction", provider_task_id: "p-ls", reconcile_attempts: 0, job_type: "lip-sync", input_data: { provider: "latentsync" } })
    const input = mocks.finalizeMock.mock.calls.at(-1)![0] as Record<string, unknown> & { result: Record<string, unknown> }
    const cost = 100 * REPLICATE_MODEL_USD_PER_SEC.latentsync!
    expect(input.result.cost).toBeCloseTo(cost, 10)
    // The count-based settle: marked up once, never above the hold.
    expect(input.meteredBaseCredits).toBe(usdToCredits(cost))
    expect(input.result).not.toHaveProperty("collectOverHold")
  })

  it("a recovered Kling 3 Omni run records Replicate's rate for the seconds, resolution and sound its request renders, never its GPU time", async () => {
    // 0.168 / 0.224 USD a second at 720p, 0.224 / 0.28 at 1080p (silent / with sound).
    for (const [input, cost] of [
      [{ duration: 7, resolution: "1080p", generateAudio: false }, 7 * 0.224],
      [{ duration: 7, resolution: "720p", sound: false }, 7 * 0.168],
      [{ duration: 15, resolution: "1080p" }, 15 * 0.28],
      [{}, 5 * 0.224],
    ] as const) {
      setPrediction({ id: "p-omni", status: "succeeded", output: "https://replicate.example/omni.mp4", metrics: { predict_time: 164.1 } })
      await reconcileReplicateJob({ id: "j-omni", provider_kind: "replicate-prediction", provider_task_id: "p-omni", reconcile_attempts: 0, job_type: "image-to-video", input_data: { provider: "kling-3-omni", ...input } })
      const { result } = mocks.finalizeMock.mock.calls.at(-1)![0] as { result: Record<string, unknown> }
      expect(result.cost, JSON.stringify(input)).toBeCloseTo(cost, 10)
      expect(result.costBasis).toBe("formula")
      expect(result).not.toHaveProperty("meteredCost")
    }
  })

  it("succeeded with output array → uses first URL + extras", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: "p-2",
        status: "succeeded",
        output: ["https://r.example/v0.png", "https://r.example/v1.png"],
      }),
    })
    const row: ReplicateJobRow = {
      id: "j-r2",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-2",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(mocks.finalizeMock).toHaveBeenCalledWith({
      jobId: "j-r2",
      jobType: "generate-image",
      claimant: "cron",
      result: expect.objectContaining({
        url: "https://r.example/v0.png",
        extraUrls: ["https://r.example/v1.png"],
      }),
    })
  })

  it("failed status → markFailed + refund", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: "p-fail",
        status: "failed",
        error: "model crashed",
      }),
    })
    const row: ReplicateJobRow = {
      id: "j-fail",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-fail",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-fail")
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    // Spec D11: the shared markJobFailed CAS. "queued" is newly failable (these
    // sweeps could not take a queued row at all before); "pending_review" is
    // absent BY CONSTRUCTION, so no reconcile tick can fail a job under review.
    expect(mocks.jobsUpdateInMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
  })

  it("canceled status → markFailed + refund", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: "p-c", status: "canceled" }),
    })
    const row: ReplicateJobRow = {
      id: "j-c",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-c",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-c")
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
  })

  it("starting status → bumpAttempts, no finalize, no refund", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: "p-s", status: "starting" }),
    })
    mocks.jobsSingleMock.mockResolvedValueOnce({
      data: { reconcile_attempts: 3 },
      error: null,
    })
    const row: ReplicateJobRow = {
      id: "j-s",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-s",
      reconcile_attempts: 3,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({ reconcile_attempts: 4 }),
    )
  })

  it("fetch failure → bumpAttempts (HTTP error)", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({}),
    })
    const row: ReplicateJobRow = {
      id: "j-err",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-err",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
    expect(mocks.jobsUpdateMock).toHaveBeenCalled()
  })

  it("missing provider_task_id → no-op", async () => {
    const row: ReplicateJobRow = {
      id: "j-no",
      provider_kind: "replicate-prediction",
      provider_task_id: null,
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(mocks.fetchMock).not.toHaveBeenCalled()
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
  })

  it("replicate-training still-running → bumps attempts, no fetch character", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ status: "processing" }),
    })
    const row: ReplicateJobRow = {
      id: "j-tr",
      provider_kind: "replicate-training",
      provider_task_id: "tr-1",
      reconcile_attempts: 0,
      job_type: "character-lora-training",
    }
    await reconcileReplicateJob(row)
    expect(mocks.fetchMock).toHaveBeenCalledTimes(1)
    expect(mocks.fetchMock.mock.calls[0]![0]).toContain("/v1/trainings/tr-1")
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
    expect(mocks.refundMock).not.toHaveBeenCalled()
  })

  // Fix round 1: applyTrainingTerminalStatus wrote raw remote.error straight
  // into jobs.error_message AND characters.lora_training_error — the second
  // is read directly by the owner via GET /v1/character-training/:id/status.
  // Both must now carry the same redacted/generic text (M-2b).
  it("replicate-training failed → sanitizes error_message + lora_training_error, keeps raw text in error_detail", async () => {
    setPrediction({
      status: "failed",
      error: "CUDA driver crash https://replicate.delivery/pbxt/x/log.txt?token=zz",
    })
    const row: ReplicateJobRow = {
      id: "job-train-fail",
      provider_kind: "replicate-training",
      provider_task_id: "tr-fail-1", // matches mocks.character.lora_training_replicate_id
      reconcile_attempts: 0,
      job_type: "character-lora-training",
    }
    await reconcileReplicateJob(row)

    const jobUpdate = lastJobsUpdate()
    expect(jobUpdate.status).toBe("failed")
    expect(jobUpdate.error_message).toBe("Character training failed. Please try again.")
    expect(jobUpdate.error_message).not.toContain("token=")
    expect(jobUpdate.error_message).not.toMatch(/https?:\/\//)
    expect(jobUpdate.error_detail).toContain("CUDA driver crash")
    expect(jobUpdate.error_detail).not.toContain("token=zz")

    const charUpdate = lastCharactersUpdate()
    expect(charUpdate.lora_training_status).toBe("failed")
    expect(charUpdate.lora_training_error).toContain("CUDA driver crash")
    expect(charUpdate.lora_training_error).not.toContain("token=")

    expect(mocks.refundMock).toHaveBeenCalledWith("job-train-fail")

    // Spec §17.1: the negative `.not("status","in","(completed,failed,cancelled)")`
    // filter MATCHES a pending_review row. The failed arm goes through
    // markJobFailed, whose CAS is positive and cannot.
    expect(mocks.jobsUpdateInMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
    expect(mocks.jobsTrainingNotMock).not.toHaveBeenCalled()
  })

  it("replicate-training canceled → sanitizes error_message (cancel wording, no refund claim)", async () => {
    setPrediction({ status: "canceled", error: null })
    const row: ReplicateJobRow = {
      id: "job-train-cancel",
      provider_kind: "replicate-training",
      provider_task_id: "tr-fail-1",
      reconcile_attempts: 0,
      job_type: "character-lora-training",
    }
    await reconcileReplicateJob(row)

    const jobUpdate = lastJobsUpdate()
    expect(jobUpdate.status).toBe("cancelled")
    expect(jobUpdate.error_message).toBe("Character training was cancelled.")
    // A cancel is not a failure, so it stays a direct write — but its filter is
    // positive now, so it cannot cancel a job parked in review either (§17.1).
    expect(mocks.jobsTrainingInMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
    expect(mocks.jobsTrainingNotMock).not.toHaveBeenCalled()
  })

  // §17.1 + WS2's COMPLETED_ALLOWLIST: a LoRA training completion is a MODEL,
  // not a media publication — it stays a direct write (routing it through
  // markJobCompleted would run the result gate over an empty output). What it
  // must NOT keep is the negative status filter.
  it("replicate-training succeeded → completes with a positive status filter, never .not(TERMINAL)", async () => {
    setPrediction({ status: "succeeded", output: null, version: "nodaroai/char-1:abc" })
    await reconcileReplicateJob({
      id: "job-train-ok",
      provider_kind: "replicate-training",
      provider_task_id: "tr-fail-1",
      reconcile_attempts: 0,
      job_type: "character-lora-training",
    })
    expect(lastJobsUpdate().status).toBe("completed")
    expect(mocks.jobsTrainingInMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
    expect(mocks.jobsTrainingNotMock).not.toHaveBeenCalled()
  })

  it("succeeded with no output → markFailed + refund", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: "p-empty", status: "succeeded", output: null }),
    })
    const row: ReplicateJobRow = {
      id: "j-empty",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-empty",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(mocks.refundMock).toHaveBeenCalledWith("j-empty")
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
  })

  // P0.1 (audit Blocker B1): a poll-success-but-finalize-failure must bump
  // reconcile_attempts so a deterministic failure exhausts to refund+anomaly
  // instead of looping at every cron tick forever.
  it("succeeded but finalize throws → bumps reconcile_attempts, no markFailed, no refund, no propagation", async () => {
    mocks.fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: "p-fin",
        status: "succeeded",
        output: ["https://replicate.example/out.png"],
      }),
    })
    mocks.finalizeMock.mockRejectedValueOnce(new Error("R2 upload failed"))
    const row: ReplicateJobRow = {
      id: "j-finalize-throw",
      provider_kind: "replicate-prediction",
      provider_task_id: "p-fin",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }

    await expect(reconcileReplicateJob(row)).resolves.toBeUndefined()

    expect(mocks.refundMock).not.toHaveBeenCalled()
    const bumpCall = mocks.jobsUpdateMock.mock.calls.find(
      (c) => (c[0] as Record<string, unknown>).reconcile_attempts === 1,
    )
    expect(bumpCall).toBeTruthy()
    const failCall = mocks.jobsUpdateMock.mock.calls.find(
      (c) => (c[0] as Record<string, unknown>).status === "failed",
    )
    expect(failCall).toBeUndefined()
  })

  // Task 2 (app-reports W4): jobs.error_message is user-visible (GET /v1/jobs/:id,
  // MCP job tools, the app-report sweep) — it must never carry raw provider text
  // (vendor stack fragments, signed URLs). The raw text belongs in error_detail
  // (admin-only), redacted through redactProviderDetail.
  it("puts a user-safe sentence in error_message and the raw provider text in error_detail", async () => {
    setPrediction({
      id: "pred-raw-1",
      status: "failed",
      error: "CUDA out of memory at https://replicate.delivery/pbxt/secret-path/out.mp4?token=abc",
    })
    const row: ReplicateJobRow = {
      id: "job-raw-1",
      provider_kind: "replicate-prediction",
      provider_task_id: "pred-raw-1",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    const update = lastJobsUpdate()
    expect(update.status).toBe("failed")
    expect(update.error_message).toBe("Generation failed on the provider. Please try again.")
    expect(update.error_message).not.toContain("CUDA")
    expect(update.error_detail).toContain("CUDA out of memory")
    expect(update.error_detail).not.toContain("token=abc")
  })

  // app-reports lane G: two generate-mask rows failed with Grounded SAM's
  // zero-detection crash and were written as the generic retryable sentence,
  // so the user was told to re-run a request that cannot succeed. The
  // recognised signature now gets the honest sentence — from the SAME
  // normalizer the worker lane uses (providers/replicate/failure-messages.ts).
  it("writes the no-region sentence for a generate-mask zero-detection crash", async () => {
    setPrediction({
      id: "pred-mask-1",
      status: "failed",
      error:
        "cannot reshape tensor of 0 elements into shape [0, -1, 256, 256] because " +
        "the unspecified dimension size -1 can be any value and is ambiguous",
    })
    const row: ReplicateJobRow = {
      id: "job-mask-1",
      provider_kind: "replicate-prediction",
      provider_task_id: "pred-mask-1",
      reconcile_attempts: 0,
      job_type: "generate-mask",
    }
    await reconcileReplicateJob(row)
    const update = lastJobsUpdate()
    expect(update.status).toBe("failed")
    expect(update.error_message).toBe(MASK_NO_REGION_MESSAGE)
    expect(update.error_message).not.toContain("Please try again")
    // The raw provider text still reaches the operator-facing column.
    expect(update.error_detail).toContain("0 elements")
    expect(mocks.refundMock).toHaveBeenCalled()
  })

  // The signature is a generic PyTorch string — it is only a verdict for the
  // job type whose model is known to fail that way.
  it("keeps the generic sentence for the same text on another job type", async () => {
    setPrediction({
      id: "pred-notmask-1",
      status: "failed",
      error: "cannot reshape tensor of 0 elements into shape [0, -1, 256, 256]",
    })
    const row: ReplicateJobRow = {
      id: "job-notmask-1",
      provider_kind: "replicate-prediction",
      provider_task_id: "pred-notmask-1",
      reconcile_attempts: 0,
      job_type: "generate-image",
    }
    await reconcileReplicateJob(row)
    expect(lastJobsUpdate().error_message).toBe(
      "Generation failed on the provider. Please try again.",
    )
  })

  // Task 4 (B2b): DAG-node-type and unknown/NULL job_type rows must bump with
  // a named reason instead of being cast into finalizeJobWithMedia. Mirrors
  // the kie.ts twin — bump-attempts.js is NOT mocked here either, so
  // bumpAttemptsOrExhaust is the real implementation and lastJobsUpdate()
  // (already defined above for the error_message/error_detail assertions)
  // reads the bump reason straight off the same jobs.update() capture.
  describe("NOT_GENERIC_RECOVERABLE rows", () => {
    it("bumps with a named reason instead of finalizing a DAG scene row", async () => {
      mocks.fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "p-dag-scene",
          status: "succeeded",
          output: "https://replicate.example/dag-scene.png",
        }),
      })
      const row: ReplicateJobRow = {
        id: "j-dag-scene",
        provider_kind: "replicate-prediction",
        provider_task_id: "p-dag-scene",
        reconcile_attempts: 0,
        job_type: "scene",
      }
      await reconcileReplicateJob(row)
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      expect(lastJobsUpdate().reconcile_last_error).toMatch(/not generically recoverable: scene/)
    })

    it("bumps rather than finalizing as an image when job_type is null", async () => {
      mocks.fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "p-null-type",
          status: "succeeded",
          output: "https://replicate.example/null-type.png",
        }),
      })
      const row: ReplicateJobRow = {
        id: "j-null-type",
        provider_kind: "replicate-prediction",
        provider_task_id: "p-null-type",
        reconcile_attempts: 0,
        job_type: null,
      }
      await reconcileReplicateJob(row)
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      expect(lastJobsUpdate().reconcile_last_error).toMatch(/unknown job_type/)
    })

    it("still finalizes a genuine media row", async () => {
      mocks.fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "p-genuine",
          status: "succeeded",
          output: "https://replicate.example/genuine.png",
        }),
      })
      const row: ReplicateJobRow = {
        id: "j-genuine",
        provider_kind: "replicate-prediction",
        provider_task_id: "p-genuine",
        reconcile_attempts: 0,
        job_type: "generate-image",
      }
      await reconcileReplicateJob(row)
      expect(mocks.finalizeMock).toHaveBeenCalledWith(
        expect.objectContaining({ jobType: "generate-image" }),
      )
    })

    // Task 4 review ruling (in scope for Task 6): a NOT_GENERIC_RECOVERABLE
    // row whose prediction succeeded with an EMPTY output (empty string or
    // empty array — an object output, e.g. transcribe's shape, still counts
    // as "has output") must markFailed + refund immediately instead of
    // bumping for up to 18 ticks first.
    it("succeeded with EMPTY output on a NOT_GENERIC_RECOVERABLE row → markFailed + refund instead of bumping", async () => {
      mocks.fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "p-dag-empty",
          status: "succeeded",
          output: [],
        }),
      })
      const row: ReplicateJobRow = {
        id: "j-dag-empty",
        provider_kind: "replicate-prediction",
        provider_task_id: "p-dag-empty",
        reconcile_attempts: 0,
        job_type: "generate-character",
      }
      await reconcileReplicateJob(row)
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      const update = lastJobsUpdate()
      expect(update.status).toBe("failed")
      expect(update.error_detail).toContain("empty provider output for generate-character")
      expect(mocks.refundMock).toHaveBeenCalledWith("j-dag-empty")
    })

    it("succeeded with an EMPTY STRING output on a NOT_GENERIC_RECOVERABLE row → markFailed + refund instead of bumping", async () => {
      mocks.fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "p-dag-empty-str",
          status: "succeeded",
          output: "",
        }),
      })
      const row: ReplicateJobRow = {
        id: "j-dag-empty-str",
        provider_kind: "replicate-prediction",
        provider_task_id: "p-dag-empty-str",
        reconcile_attempts: 0,
        job_type: "generate-character",
      }
      await reconcileReplicateJob(row)
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      const update = lastJobsUpdate()
      expect(update.status).toBe("failed")
      expect(update.error_detail).toContain("empty provider output for generate-character")
      expect(mocks.refundMock).toHaveBeenCalledWith("j-dag-empty-str")
    })

    it("succeeded with an OBJECT output on a NOT_GENERIC_RECOVERABLE row → still bumps (object output counts as 'has output')", async () => {
      // `scene`, not `generate-character`: the entity types are recovered
      // before this denylist now, so a DAG-origin type is what exercises it.
      mocks.fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "p-dag-object",
          status: "succeeded",
          output: {},
        }),
      })
      const row: ReplicateJobRow = {
        id: "j-dag-object",
        provider_kind: "replicate-prediction",
        provider_task_id: "p-dag-object",
        reconcile_attempts: 0,
        job_type: "scene",
      }
      await reconcileReplicateJob(row)
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      expect(lastJobsUpdate().reconcile_last_error).toMatch(/not generically recoverable/)
      expect(mocks.refundMock).not.toHaveBeenCalled()
    })
  })

  // Entity images reach Replicate through providerKindForImageModel (every
  // REPLICATE_IMAGE_MODEL_IDS member + flux-lora-character), so this writer
  // discarded finished studio results exactly like the KIE twin did.
  describe("entity recovery lane", () => {
    it("recovers a generate-character prediction instead of bumping it", async () => {
      mocks.fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "p-entity",
          status: "succeeded",
          output: ["https://replicate.example/char.png"],
        }),
      })
      await reconcileReplicateJob({
        id: "j-entity",
        provider_kind: "replicate-prediction",
        provider_task_id: "p-entity",
        reconcile_attempts: 0,
        job_type: "generate-character",
      })
      expect(mocks.recoverEntityMock).toHaveBeenCalledWith({
        jobId: "j-entity",
        jobType: "generate-character",
        url: "https://replicate.example/char.png",
        claimant: "cron",
      })
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      expect(mocks.refundMock).not.toHaveBeenCalled()
    })

    it("fails+refunds an entity prediction whose succeeded output carries no URL", async () => {
      // An object output is not a URL list and never will be on a re-poll, so
      // failing honestly beats 18 ticks of bumping toward the same answer.
      mocks.fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "p-entity-obj", status: "succeeded", output: {} }),
      })
      await reconcileReplicateJob({
        id: "j-entity-obj",
        provider_kind: "replicate-prediction",
        provider_task_id: "p-entity-obj",
        reconcile_attempts: 0,
        job_type: "generate-object-asset",
      })
      expect(mocks.recoverEntityMock).not.toHaveBeenCalled()
      expect(lastJobsUpdate().status).toBe("failed")
      expect(mocks.refundMock).toHaveBeenCalledWith("j-entity-obj")
    })
  })

  // Task 6 (app-reports W4): transcribe's completion writer is {text,
  // language, segments} (audio-ai.ts:279), not a media URL — so a stalled
  // prediction must be recovered through mapWhisperOutput/mapFastWhisperOutput
  // + markJobCompleted, never through the generic finalizeJobWithMedia path.
  describe("transcribe recovery", () => {
    it("completes a succeeded whisper prediction with its transcript instead of failing it", async () => {
      setPrediction({
        id: "pred-tr-1",
        status: "succeeded",
        output: { transcription: "recovered text", detected_language: "english", segments: [] },
        metrics: { predict_time: 4 },
      })
      await reconcileReplicateJob(row({
        id: "job-tr-1",
        provider_kind: "replicate-prediction",
        provider_task_id: "pred-tr-1",
        job_type: "transcribe",
        input_data: { provider: "whisper" },
      }))
      expect(mocks.finalizeMock).not.toHaveBeenCalled()
      expect(mocks.refundMock).not.toHaveBeenCalled()
      expect(mocks.markCompletedMock).toHaveBeenCalledWith(
        "job-tr-1",
        expect.objectContaining({
          output_data: expect.objectContaining({ text: "recovered text", language: "english" }),
        }),
      )
      // Pin the usage-log lookup to THIS job — a wrong-job lookup (e.g. a
      // copy-paste bug passing some other id) must not silently pass.
      expect(mocks.loadUsageLogIdMock).toHaveBeenCalledWith("job-tr-1")
      expect(mocks.commitMock).toHaveBeenCalledWith("usage-log-tr-1", "job-tr-1")
    })

    it.each(["whisper", "incredibly-fast-whisper"])(
      "%s: records what Replicate billed for the prediction; the commit is unchanged",
      async (engine) => {
        setPrediction({
          id: "pred-tr-cost",
          status: "succeeded",
          output: engine === "whisper"
            ? { transcription: "recovered text", detected_language: "english", segments: [] }
            : { text: "recovered text", chunks: [{ timestamp: [0, 1], text: "recovered text" }] },
          metrics: { predict_time: 4 },
        })
        await reconcileReplicateJob(row({ id: "job-tr-cost", provider_task_id: "pred-tr-cost", input_data: { provider: engine } }))
        const fields = mocks.markCompletedMock.mock.calls.at(-1)![1] as Record<string, unknown>
        expect(fields.provider_cost).toBeCloseTo(extractCost({ predict_time: 4 }, engine)!, 10)
        // The same two arguments as before: no cost, no metered flag — the reservation is committed.
        expect(mocks.commitMock.mock.calls.at(-1)).toEqual(["usage-log-tr-1", "job-tr-cost"])
      },
    )

    it("records no provider_cost when the prediction reports no GPU time", async () => {
      setPrediction({ id: "pred-tr-nm", status: "succeeded", output: { transcription: "t", detected_language: "english", segments: [] } })
      await reconcileReplicateJob(row({ id: "job-tr-nm", provider_task_id: "pred-tr-nm", input_data: { provider: "whisper" } }))
      expect(mocks.markCompletedMock.mock.calls.at(-1)![1]).not.toHaveProperty("provider_cost")
    })

    it("fails a genuinely empty transcribe prediction honestly", async () => {
      setPrediction({ id: "pred-tr-2", status: "succeeded", output: null })
      await reconcileReplicateJob(row({
        id: "job-tr-2",
        provider_kind: "replicate-prediction",
        provider_task_id: "pred-tr-2",
        job_type: "transcribe",
        input_data: { provider: "whisper" },
      }))
      const update = lastJobsUpdate()
      expect(update.status).toBe("failed")
      expect(update.error_message).toMatch(/could not be read|no transcript/i)
      expect(mocks.refundMock).toHaveBeenCalledWith("job-tr-2")
      expect(mocks.markCompletedMock).not.toHaveBeenCalled()
    })

    it("routes incredibly-fast-whisper output through mapFastWhisperOutput with the row's language", async () => {
      setPrediction({
        id: "pred-tr-3",
        status: "succeeded",
        output: { text: "fast recovered", chunks: [{ timestamp: [0, 1], text: "fast recovered" }] },
      })
      await reconcileReplicateJob(row({
        id: "job-tr-3",
        provider_kind: "replicate-prediction",
        provider_task_id: "pred-tr-3",
        job_type: "transcribe",
        input_data: { provider: "incredibly-fast-whisper", language: "fr" },
      }))
      expect(mocks.markCompletedMock).toHaveBeenCalledWith(
        "job-tr-3",
        expect.objectContaining({
          output_data: expect.objectContaining({ text: "fast recovered", language: "fr" }),
        }),
      )
      expect(mocks.refundMock).not.toHaveBeenCalled()
    })

    it("defaults to the whisper mapper when input_data carries no provider key", async () => {
      // routes/transcribe.ts stores `provider` only when the caller chose one
      // (z.enum(...).optional(), no default) — an absent key must fall back
      // to "whisper", matching transcribe.ts's own `provider ?? "whisper"`.
      setPrediction({
        id: "pred-tr-4",
        status: "succeeded",
        output: { transcription: "no provider key", detected_language: "en" },
      })
      await reconcileReplicateJob(row({
        id: "job-tr-4",
        provider_kind: "replicate-prediction",
        provider_task_id: "pred-tr-4",
        job_type: "transcribe",
        input_data: {},
      }))
      expect(mocks.markCompletedMock).toHaveBeenCalledWith(
        "job-tr-4",
        expect.objectContaining({
          output_data: expect.objectContaining({ text: "no provider key" }),
        }),
      )
    })
  })
})

// A recovered Generate Image inpaint gets its worker's composite before finalize
// (lib/reconcile/mask-paste-back.ts), never the raw result.
const inpaint = vi.hoisted(() => ({
  compositeInpaint: vi.fn(async () => "https://r2/inpaint/j-ip.png"),
  pasteSourceOutsideMask: vi.fn(async () => undefined),
}))
vi.mock("../../../services/inpaint/composite.js", () => inpaint)

describe("reconcileReplicateJob: a recovered inpaint", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = mocks.fetchMock as unknown as typeof fetch
    mocks.finalizeMock.mockResolvedValue({ ok: true })
    mocks.jobsSingleMock.mockResolvedValue({ data: { reconcile_attempts: 0 }, error: null })
    mocks.fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: "p-ip", status: "succeeded", output: "https://replicate.example/raw.png" }) })
  })

  it("is composited over its base before it is finalized", async () => {
    await reconcileReplicateJob({
      id: "j-ip", provider_kind: "replicate-prediction", provider_task_id: "p-ip", reconcile_attempts: 0, job_type: "generate-image",
      input_data: { provider: "flux-2-pro", baseImageUrl: "https://r2/base.png", maskUrl: "https://r2/mask.png" },
    } as ReplicateJobRow)
    expect(inpaint.compositeInpaint).toHaveBeenCalledWith({ baseUrl: "https://r2/base.png", resultUrl: "https://replicate.example/raw.png", maskUrl: "https://r2/mask.png", jobId: "j-ip" })
    expect(mocks.finalizeMock.mock.calls[0]![0].result.url).toBe("https://r2/inpaint/j-ip.png")
  })

  it("a failed composite is never finalized", async () => {
    inpaint.compositeInpaint.mockRejectedValueOnce(new Error("compositeInpaint: failed to fetch https://r2/base.png (500)"))
    await reconcileReplicateJob({
      id: "j-ip", provider_kind: "replicate-prediction", provider_task_id: "p-ip", reconcile_attempts: 0, job_type: "generate-image",
      input_data: { provider: "flux-2-pro", baseImageUrl: "https://r2/base.png", maskUrl: "https://r2/mask.png" },
    } as ReplicateJobRow)
    expect(mocks.finalizeMock).not.toHaveBeenCalled()
  })

  it("an image-to-image mask on FLUX Fill (which keeps the outside itself) is finalized as it is", async () => {
    await reconcileReplicateJob({
      id: "j-ff", provider_kind: "replicate-prediction", provider_task_id: "p-ip", reconcile_attempts: 0, job_type: "image-to-image",
      input_data: { provider: "flux-fill", imageUrl: "https://r2/src.png", maskUrl: "https://r2/mask.png" },
    } as ReplicateJobRow)
    expect(inpaint.compositeInpaint).not.toHaveBeenCalled()
    expect(inpaint.pasteSourceOutsideMask).not.toHaveBeenCalled()
    expect(mocks.finalizeMock.mock.calls[0]![0].result.url).toBe("https://replicate.example/raw.png")
  })
})
