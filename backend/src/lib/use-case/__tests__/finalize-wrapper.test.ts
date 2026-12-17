import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  CLIP_PACK_DEFAULTS,
  EPISODE_CHAPTERS_DEFAULTS,
  EPISODE_TRAILER_DEFAULTS,
  TIGHTEN_EPISODE_DEFAULTS,
  buildClipPackGraph,
  buildEpisodeChaptersGraph,
  buildEpisodeTrailerGraph,
  buildSpeakerLayoutGraph,
  buildTightenEpisodeGraph,
  resolveSpeakerLayoutSettings,
  toStoredInlineGraph,
  type TightenEpisodeSettings,
} from "@nodaro/render-rules"

const settings: TightenEpisodeSettings = { ...TIGHTEN_EPISODE_DEFAULTS, captions: false }
const graph = toStoredInlineGraph(buildTightenEpisodeGraph(settings, { media: { url: "https://r2/ep.mp4", kind: "video" } }), settings)
const chaptersStored = toStoredInlineGraph(
  buildEpisodeChaptersGraph(EPISODE_CHAPTERS_DEFAULTS, { media: { url: "https://r2/ep.mp4", kind: "video" } }),
  EPISODE_CHAPTERS_DEFAULTS,
)
const trailerStored = toStoredInlineGraph(
  buildEpisodeTrailerGraph(EPISODE_TRAILER_DEFAULTS, { media: { url: "https://r2/ep.mp4", kind: "video" } }),
  EPISODE_TRAILER_DEFAULTS,
)
const clipPackStored = toStoredInlineGraph(
  buildClipPackGraph(CLIP_PACK_DEFAULTS, { media: { url: "https://r2/ep.mp4", kind: "video" } }),
  CLIP_PACK_DEFAULTS,
)
const layoutSettings = resolveSpeakerLayoutSettings({ framingSource: "static" }, "video")
const layoutStored = toStoredInlineGraph(buildSpeakerLayoutGraph(layoutSettings, { media: { url: "https://r2/ep.mp4", kind: "video" } }), layoutSettings)
const m = vi.hoisted(() => ({
  exec: null as Record<string, unknown> | null,
  wrapper: null as Record<string, unknown> | null,
  wrapperError: null as { message: string } | null,
  completed: vi.fn(async (_id: string, _fields: Record<string, unknown>) => true),
  failed: vi.fn(async (_id: string, _input: Record<string, unknown>) => true),
  commit: vi.fn(async (_id: string) => {}),
  refund: vi.fn(async (_id: string) => 1),
}))
vi.mock("../../execution-inline-graph.js", () => ({ loadExecutionForWrapper: async () => m.exec }))
vi.mock("../../supabase.js", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: m.wrapper, error: m.wrapperError }) }) }) }) },
}))
vi.mock("../../../workers/shared.js", () => ({ markJobCompleted: m.completed }))
vi.mock("../../job-failure.js", () => ({ markJobFailed: m.failed }))
vi.mock("../../credits-job-lifecycle.js", () => ({ commitReservedCreditsForJob: m.commit, refundReservedCreditsForJob: m.refund }))
import { finalizeUseCaseWrapper } from "../finalize-wrapper.js"
import { UNQUEUED_EXECUTION_MESSAGE } from "../../unqueued-run-message.js"

const done = { "uc-plan": { status: "completed", output: { json: { v: 1 } } }, "uc-render": { status: "completed", output: { videoUrl: "https://r2/cut.mp4" } } }
const exec = (over: Record<string, unknown> = {}) => ({ id: "exec-1", userId: "u1", status: "completed", nodeStates: done, totalCreditsUsed: 872, errorMessage: null, wrapperJobId: "job-w", inlineGraph: graph, ...over })

/** A CAS that one caller wins: the first flip answers true, every later one false. */
function oneWinner(): () => Promise<boolean> {
  let won = false
  return async () => {
    await new Promise((r) => setTimeout(r, 1))
    if (won) return false
    won = true
    return true
  }
}

beforeEach(() => {
  m.exec = exec()
  m.wrapper = { id: "job-w", user_id: "u1", status: "processing", input_data: { type: "tighten-episode", _executionId: "exec-1", _feeCredits: 10 } }
  m.wrapperError = null
  for (const f of [m.completed, m.failed, m.commit, m.refund]) f.mockReset()
  m.completed.mockResolvedValue(true)
  m.failed.mockResolvedValue(true)
  m.refund.mockResolvedValue(1)
})

describe("finalizeUseCaseWrapper", () => {
  it("completed run: completes the wrapper with the result and inner+fee credits, then commits the fee once", async () => {
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
    expect(m.completed).toHaveBeenCalledWith("job-w", expect.objectContaining({
      output_data: expect.objectContaining({ videoUrl: "https://r2/cut.mp4", json: { v: 1 }, _executionId: "exec-1" }),
      credits_actual: 882,
    }))
    expect(m.commit).toHaveBeenCalledTimes(1)
    expect(m.commit).toHaveBeenCalledWith("job-w")
    expect(m.refund).not.toHaveBeenCalled()
  })
  it("the speakers' names the job kept name its speakers on the output (decided 2026-11-17)", async () => {
    const transcript = { words: [{ text: "Hi", startMs: 0, endMs: 500, speaker: "speaker_0" }, { text: " there", startMs: 900, endMs: 1_400, speaker: "speaker_1" }] }
    m.exec = exec({ nodeStates: { ...done, "uc-transcribe": { status: "completed", output: { json: transcript } } } })
    m.wrapper = { ...m.wrapper!, input_data: { ...(m.wrapper!.input_data as Record<string, unknown>), speakerNames: { speaker_1: "Avi" } } }
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
    expect(m.completed.mock.calls[0]![1].output_data).toMatchObject({
      speakers: [{ label: "speaker_0", talkMs: 500 }, { label: "speaker_1", name: "Avi", talkMs: 500 }],
    })
  })
  it("a wrapper whose start stamp never landed is stamped as it settles (completed or failed); a stamped one is left as is", async () => {
    m.wrapper = { ...m.wrapper!, input_data: { type: "tighten-episode", _feeCredits: 10 } }
    await finalizeUseCaseWrapper("exec-1")
    expect(m.completed.mock.calls[0]![1].input_data).toEqual({ type: "tighten-episode", _feeCredits: 10, _executionId: "exec-1" })
    m.exec = exec({ status: "failed", errorMessage: "boom" })
    await finalizeUseCaseWrapper("exec-1")
    expect((m.failed.mock.calls[0]![1].extra as Record<string, unknown>).input_data).toEqual({ type: "tighten-episode", _feeCredits: 10, _executionId: "exec-1" })
    m.wrapper = { ...m.wrapper!, input_data: { type: "tighten-episode", _executionId: "exec-1", _feeCredits: 10 } }
    m.exec = exec()
    await finalizeUseCaseWrapper("exec-1")
    expect(m.completed.mock.calls[1]![1]).not.toHaveProperty("input_data")
  })
  it("a run the queue refused fails the wrapper with the caller's Idempotency-Key released in the same write; any other failure keeps it", async () => {
    m.exec = exec({ status: "failed", nodeStates: {}, errorMessage: UNQUEUED_EXECUTION_MESSAGE })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect(m.failed).toHaveBeenCalledWith("job-w", expect.objectContaining({
      error_message: UNQUEUED_EXECUTION_MESSAGE,
      extra: expect.objectContaining({ idempotency_key: null }),
    }))
    expect(m.refund).toHaveBeenCalledWith("job-w")
    m.failed.mockClear()
    m.exec = exec({ status: "failed", nodeStates: {}, errorMessage: "boom" })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect(m.failed.mock.calls[0]![1].extra).not.toHaveProperty("idempotency_key")
  })
  it("a second call (the sweep after the finally) moves no money", async () => {
    await finalizeUseCaseWrapper("exec-1")
    m.wrapper = { ...m.wrapper!, status: "completed" }
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("already_final")
    expect(m.commit).toHaveBeenCalledTimes(1)
    expect(m.completed).toHaveBeenCalledTimes(1)
  })
  it("a wrapper whose result is held for review is a reviewer's: the finaliser moves nothing", async () => {
    m.wrapper = { ...m.wrapper!, status: "pending_review" }
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("already_final")
    m.exec = exec({ status: "failed" })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("already_final")
    expect(m.completed).not.toHaveBeenCalled(); expect(m.failed).not.toHaveBeenCalled()
  })
  it("a wrapper some cancel writer flipped without settling: its fee is refunded, idempotently (exactly once across calls)", async () => {
    m.wrapper = { ...m.wrapper!, status: "cancelled" }
    m.exec = exec({ status: "cancelled" })
    // The real refund moves only a `reserved` hold: the first call refunds it, every later one finds none.
    m.refund.mockResolvedValueOnce(1).mockResolvedValue(0)
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("already_final")
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("already_final")
    expect(m.refund).toHaveBeenCalledWith("job-w")
    expect(await m.refund.mock.results[0]!.value).toBe(1)
    expect(await m.refund.mock.results[1]!.value).toBe(0)
    expect(m.commit).not.toHaveBeenCalled()
    expect(m.completed).not.toHaveBeenCalled(); expect(m.failed).not.toHaveBeenCalled()
  })
  it("a completed or failed wrapper was settled by whoever flipped it: no money moves", async () => {
    for (const status of ["completed", "failed"]) {
      m.wrapper = { ...m.wrapper!, status }
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("already_final")
    }
    expect(m.refund).not.toHaveBeenCalled(); expect(m.commit).not.toHaveBeenCalled()
  })
  it("a run reporting to another wrapper settles nothing for the expected one", async () => {
    expect(await finalizeUseCaseWrapper("exec-1", "job-other")).toBe("not_use_case")
    expect(m.completed).not.toHaveBeenCalled(); expect(m.failed).not.toHaveBeenCalled()
    expect(await finalizeUseCaseWrapper("exec-1", "job-w")).toBe("completed")
  })
  it("lost the CAS (someone else finalised): no commit", async () => {
    m.completed.mockResolvedValue(false)
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("already_final")
    expect(m.commit).not.toHaveBeenCalled()
  })
  it("two finalisers at once (the finally and the sweep) on a completed run: the fee is committed exactly once", async () => {
    m.completed.mockImplementation(oneWinner())
    const outcomes = await Promise.all([finalizeUseCaseWrapper("exec-1"), finalizeUseCaseWrapper("exec-1")])
    expect([...outcomes].sort()).toEqual(["already_final", "completed"])
    expect(m.commit).toHaveBeenCalledTimes(1)
    expect(m.refund).not.toHaveBeenCalled()
  })
  it("two finalisers at once on a run cancelled from outside: the fee is refunded exactly once", async () => {
    m.exec = exec({ status: "cancelled", nodeStates: { "uc-plan": done["uc-plan"] } })
    m.failed.mockImplementation(oneWinner())
    const outcomes = await Promise.all([finalizeUseCaseWrapper("exec-1"), finalizeUseCaseWrapper("exec-1")])
    expect([...outcomes].sort()).toEqual(["already_final", "failed"])
    expect(m.refund).toHaveBeenCalledTimes(1)
    expect(m.commit).not.toHaveBeenCalled()
  })
  for (const status of ["failed", "cancelled", "timed_out", "discarded"]) {
    it(`${status} run: fails the wrapper keeping completed outputs, refunds the fee once`, async () => {
      m.exec = exec({ status, errorMessage: "Node execution failed: uc-render: boom", nodeStates: { ...done, "uc-render": { status: "failed" } } })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
      expect(m.failed).toHaveBeenCalledWith("job-w", expect.objectContaining({
        extra: { output_data: expect.objectContaining({ json: { v: 1 }, failedNodeId: "uc-render" }) },
        from: ["pending", "queued", "processing"],
      }))
      expect(m.refund).toHaveBeenCalledTimes(1)
      expect(m.refund).toHaveBeenCalledWith("job-w")
      expect(m.commit).not.toHaveBeenCalled()
    })
  }
  it("names the failed step in the user's words, never an inner node id", async () => {
    m.exec = exec({ status: "failed", errorMessage: "Node execution failed: uc-render: boom", nodeStates: { ...done, "uc-render": { status: "failed" } } })
    await finalizeUseCaseWrapper("exec-1")
    const message = (m.failed.mock.calls[0]![1] as { error_message: string }).error_message
    expect(message).toBe("Apply Cut: boom")
    expect(m.failed.mock.calls[0]![1]).not.toHaveProperty("error_hint")
  })
  it("a step a deployment's wallet declined with its reason and offer: the wrapper's hint carries them", async () => {
    const refusal = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
    m.exec = exec({
      status: "failed",
      errorMessage: "Node execution failed: uc-render: Credit reservation failed for apply-edl: The shared wallet could not authorize this generation.",
      nodeStates: { ...done, "uc-render": { status: "failed", errorCode: "external_wallet_denied", walletRefusal: { ...refusal, note: "dropped" } } },
    })
    await finalizeUseCaseWrapper("exec-1")
    const write = m.failed.mock.calls[0]![1] as { error_message: string; error_hint?: unknown }
    expect(write.error_message).toBe("Apply Cut: Credit reservation failed for apply-edl: The shared wallet could not authorize this generation.")
    expect(write.error_hint).toEqual({ kind: "credits", code: "external_wallet_denied", ...refusal })
  })
  it("a wallet decline that said nothing writes the wrapper's failure exactly as before: no hint", async () => {
    m.exec = exec({
      status: "failed",
      errorMessage: "Node execution failed: uc-render: Credit reservation failed for apply-edl: The shared wallet could not authorize this generation.",
      nodeStates: { ...done, "uc-render": { status: "failed", errorCode: "external_wallet_denied" } },
    })
    await finalizeUseCaseWrapper("exec-1")
    expect(m.failed.mock.calls[0]![1]).not.toHaveProperty("error_hint")
  })
  it("a run cancelled with no failed step says it was cancelled", async () => {
    m.exec = exec({ status: "cancelled", errorMessage: null, nodeStates: {} })
    await finalizeUseCaseWrapper("exec-1")
    expect((m.failed.mock.calls[0]![1] as { error_message: string }).error_message).toBe("The run was cancelled")
  })
  it("lost the failure CAS (the wrapper was cancelled first, its hold refunded there): no second refund", async () => {
    m.exec = exec({ status: "cancelled" })
    m.failed.mockResolvedValue(false)
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("already_final")
    expect(m.refund).not.toHaveBeenCalled()
  })
  it("a completed run with no media is a failure (never a completed job without a result)", async () => {
    m.exec = exec({ nodeStates: { "uc-plan": done["uc-plan"] } })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect((m.failed.mock.calls[0]![1] as { error_message: string }).error_message).toBe("The run finished without a result")
    expect(m.refund).toHaveBeenCalledTimes(1)
    expect(m.completed).not.toHaveBeenCalled()
  })
  it("a completed Chapters run completes its wrapper and commits the fee", async () => {
    m.exec = exec({ inlineGraph: chaptersStored, nodeStates: { "uc-plan": { status: "completed", output: { json: { version: 1, chapters: [{ startMs: 0, title: "Intro" }] } } } } })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
    expect(m.completed.mock.calls[0]![1]).toMatchObject({ output_data: { text: "0:00 Intro", json: [{ startMs: 0, title: "Intro" }] } })
    expect(m.commit.mock.calls).toEqual([["job-w"]])
    expect(m.refund).not.toHaveBeenCalled()
  })
  it("a completed Chapters run with no chapters fails, refunds the fee, keeps the transcript", async () => {
    m.exec = exec({
      inlineGraph: chaptersStored,
      nodeStates: {
        "uc-transcribe": { status: "completed", output: { json: { words: [1] } } },
        "uc-plan": { status: "completed", output: { json: { version: 1, chapters: [] } } },
      },
    })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect(m.failed.mock.calls[0]![1]).toMatchObject({ error_message: "The plan found no chapters in this recording.", extra: { output_data: { transcript: { words: [1] } } } })
    expect(m.refund.mock.calls).toEqual([["job-w"]])
    expect(m.completed).not.toHaveBeenCalled()
    expect(m.commit).not.toHaveBeenCalled()
  })
  it("a completed Trailer run completes its wrapper with its formats and commits the fee", async () => {
    m.exec = exec({
      inlineGraph: trailerStored,
      nodeStates: {
        "uc-render": { status: "completed", output: { videoUrl: "https://r2/t.mp4", quality: "final" } },
        "uc-format-9x16": { status: "completed", output: { videoUrl: "https://r2/t-916.mp4" } },
        "uc-format-1x1": { status: "completed", output: { videoUrl: "https://r2/t-11.mp4" } },
        "uc-format-4x5": { status: "completed", output: { videoUrl: "https://r2/t-45.mp4" } },
      },
    })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
    expect(m.completed.mock.calls[0]![1]).toMatchObject({
      output_data: {
        videoUrl: "https://r2/t-916.mp4",
        formats: [{ format: "9:16", url: "https://r2/t-916.mp4" }, { format: "1:1", url: "https://r2/t-11.mp4" }, { format: "4:5", url: "https://r2/t-45.mp4" }],
      },
    })
    expect(m.commit.mock.calls).toEqual([["job-w"]])
    expect(m.refund).not.toHaveBeenCalled()
  })
  it("a completed Trailer run that delivered no format fails and refunds the fee", async () => {
    m.exec = exec({ inlineGraph: trailerStored, nodeStates: { "uc-render": { status: "completed", output: { videoUrl: "https://r2/t.mp4", quality: "final" } } } })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect(m.failed.mock.calls[0]![1]).toMatchObject({ error_message: "The run finished without a result" })
    expect(m.refund.mock.calls).toEqual([["job-w"]])
    expect(m.completed).not.toHaveBeenCalled()
    expect(m.commit).not.toHaveBeenCalled()
  })
  it("one of three formats failed (the run failed on it): the wrapper completes with the two that rendered, names the failed one, keeps the fee", async () => {
    m.exec = exec({
      status: "failed",
      errorMessage: "Node execution failed: uc-format-1x1: render failed",
      totalCreditsUsed: 500,
      inlineGraph: trailerStored,
      nodeStates: {
        "uc-render": { status: "completed", output: { videoUrl: "https://r2/t.mp4", quality: "final" } },
        "uc-format-9x16": { status: "completed", output: { videoUrl: "https://r2/t-916.mp4" } },
        "uc-format-1x1": { status: "failed", error: "render failed" },
        "uc-format-4x5": { status: "completed", output: { videoUrl: "https://r2/t-45.mp4" } },
      },
    })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
    expect(m.completed.mock.calls[0]![1]).toMatchObject({
      output_data: {
        videoUrl: "https://r2/t-916.mp4",
        formats: [{ format: "9:16", url: "https://r2/t-916.mp4" }, { format: "4:5", url: "https://r2/t-45.mp4" }],
        failedFormats: ["1:1"],
      },
      // The failed format's own job refunded itself: it is not in the run's credits.
      credits_actual: 500 + 10,
    })
    // A completed run names no failed step: `failedStep` is a failed run's (failedFormats names the format).
    const kept = (m.completed.mock.calls[0]![1] as { output_data: Record<string, unknown> }).output_data
    expect(kept).not.toHaveProperty("failedStep")
    expect(kept).not.toHaveProperty("failedNodeId")
    expect(m.commit.mock.calls).toEqual([["job-w"]])
    expect(m.refund).not.toHaveBeenCalled()
    expect(m.failed).not.toHaveBeenCalled()
  })
  it("every format failed: the run fails and the fee is refunded", async () => {
    m.exec = exec({
      status: "failed",
      errorMessage: "Node execution failed: uc-format-9x16: render failed",
      inlineGraph: trailerStored,
      nodeStates: {
        "uc-render": { status: "completed", output: { videoUrl: "https://r2/t.mp4", quality: "final" } },
        "uc-format-9x16": { status: "failed", error: "render failed" },
        "uc-format-1x1": { status: "failed", error: "render failed" },
        "uc-format-4x5": { status: "failed", error: "render failed" },
      },
    })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect(m.failed.mock.calls[0]![1]).toMatchObject({ extra: { output_data: { formats: [], failedFormats: ["9:16", "1:1", "4:5"] } } })
    expect(m.refund.mock.calls).toEqual([["job-w"]])
    expect(m.completed).not.toHaveBeenCalled()
    expect(m.commit).not.toHaveBeenCalled()
  })
  it("a cancelled run keeps nothing, even with formats rendered", async () => {
    m.exec = exec({
      status: "cancelled",
      inlineGraph: trailerStored,
      nodeStates: { "uc-format-9x16": { status: "completed", output: { videoUrl: "https://r2/t-916.mp4" } } },
    })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect(m.completed).not.toHaveBeenCalled()
    expect(m.refund.mock.calls).toEqual([["job-w"]])
  })
  describe("a Clip Pack run", () => {
    const CAM = { id: "cam", url: "https://r2/ep.mp4", kind: "video" }
    const clip = (inMs: number) => ({ version: 1, sources: [CAM], segments: [{ id: `s${inMs}`, video: "cam", inMs, outMs: inMs + 30_000 }] })
    const plan = [clip(0), clip(60_000), clip(120_000)]
    it("one clip failed inside the render (the run completed): the wrapper completes with the clips that came back, names how many failed, keeps the fee", async () => {
      m.exec = exec({
        inlineGraph: clipPackStored,
        // The failed clip's own job refunded itself: the run's total holds the two that rendered.
        totalCreditsUsed: 400,
        nodeStates: {
          "uc-plan": { status: "completed", output: { json: plan } },
          "uc-render": { status: "completed", output: { videoUrl: "https://r2/r0.mp4", quality: "final", listResults: ["https://r2/r0.mp4", "", "https://r2/r2.mp4"], listResultStamps: [{ quality: "final" }, { quality: "final" }, { quality: "final" }] } },
          "uc-captions": { status: "completed", output: { videoUrl: "https://r2/c0.mp4", listResults: ["https://r2/c0.mp4", "https://r2/c2.mp4"] } },
        },
      })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
      expect(m.completed.mock.calls[0]![1]).toMatchObject({
        output_data: { videoUrl: "https://r2/c0.mp4", clips: [{ url: "https://r2/c0.mp4" }, { url: "https://r2/c2.mp4" }], failedClips: 1 },
        credits_actual: 400 + 10,
      })
      expect(m.commit.mock.calls).toEqual([["job-w"]])
      expect(m.refund).not.toHaveBeenCalled()
    })
    it("every clip failed (the render failed, so the run did): the wrapper fails saying how many, and the fee is refunded", async () => {
      m.exec = exec({
        status: "failed",
        errorMessage: "Node execution failed: uc-render: render failed",
        inlineGraph: clipPackStored,
        nodeStates: { "uc-plan": { status: "completed", output: { json: plan } }, "uc-render": { status: "failed", error: "render failed" } },
      })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
      expect(m.failed.mock.calls[0]![1]).toMatchObject({ error_message: "None of the 3 clips could be rendered: render failed.", extra: { output_data: { clips: [], failedClips: 3 } } })
      expect(m.refund.mock.calls).toEqual([["job-w"]])
      expect(m.completed).not.toHaveBeenCalled()
      expect(m.commit).not.toHaveBeenCalled()
    })
    it("a plan with no clips: the wrapper fails in the kind's words, and the fee is refunded", async () => {
      m.exec = exec({ inlineGraph: clipPackStored, nodeStates: { "uc-plan": { status: "completed", output: { json: [] } } } })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
      expect(m.failed.mock.calls[0]![1]).toMatchObject({ error_message: "The plan found no clips in this recording." })
      expect(m.refund.mock.calls).toEqual([["job-w"]])
      expect(m.completed).not.toHaveBeenCalled()
    })
    it("a failed run that still delivered clips keeps them (the same keep as a Trailer's formats)", async () => {
      m.exec = exec({
        status: "failed",
        errorMessage: "Node execution failed: uc-x: boom",
        totalCreditsUsed: 200,
        inlineGraph: clipPackStored,
        nodeStates: {
          "uc-plan": { status: "completed", output: { json: plan.slice(0, 1) } },
          "uc-render": { status: "completed", output: { videoUrl: "https://r2/r0.mp4", quality: "final" } },
          "uc-captions": { status: "completed", output: { videoUrl: "https://r2/c0.mp4" } },
        },
      })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
      expect(m.completed.mock.calls[0]![1]).toMatchObject({ output_data: { clips: [{ url: "https://r2/c0.mp4" }] }, credits_actual: 210 })
      expect(m.commit.mock.calls).toEqual([["job-w"]])
    })
    it("every clip rendered but the captions step failed (so the run did): the wrapper completes with the clips uncaptioned, names them, keeps the fee", async () => {
      m.exec = exec({
        status: "failed",
        errorMessage: "Node execution failed: uc-captions: captions failed",
        totalCreditsUsed: 300,
        inlineGraph: clipPackStored,
        nodeStates: {
          "uc-plan": { status: "completed", output: { json: plan } },
          "uc-render": { status: "completed", output: { videoUrl: "https://r2/r0.mp4", quality: "final", listResults: ["https://r2/r0.mp4", "https://r2/r1.mp4", "https://r2/r2.mp4"] } },
          "uc-captions": { status: "failed", error: "captions failed" },
        },
      })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
      expect(m.completed.mock.calls[0]![1]).toMatchObject({
        output_data: {
          videoUrl: "https://r2/r0.mp4",
          clips: [{ url: "https://r2/r0.mp4", captionsFailed: true }, { url: "https://r2/r1.mp4", captionsFailed: true }, { url: "https://r2/r2.mp4", captionsFailed: true }],
          failedCaptions: 3,
        },
        // The failed captions refunded themselves: the run's total holds the renders.
        credits_actual: 300 + 10,
      })
      expect(m.commit.mock.calls).toEqual([["job-w"]])
      expect(m.refund).not.toHaveBeenCalled()
      expect(m.failed).not.toHaveBeenCalled()
    })
    it("the clips rendered but the run stopped before captioning them (a time cap): the wrapper fails, the fee is refunded, nothing kept", async () => {
      m.exec = exec({
        status: "failed",
        errorMessage: "Execution exceeded the time limit",
        inlineGraph: clipPackStored,
        nodeStates: {
          "uc-plan": { status: "completed", output: { json: plan } },
          "uc-render": { status: "completed", output: { videoUrl: "https://r2/r0.mp4", quality: "final", listResults: ["https://r2/r0.mp4", "https://r2/r1.mp4", "https://r2/r2.mp4"] } },
          "uc-captions": { status: "pending" },
        },
      })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
      expect(m.failed.mock.calls[0]![1]).toMatchObject({ error_message: "Execution exceeded the time limit", extra: { output_data: { clips: [] } } })
      // The engine's own flag decided the keep; it is never part of the job's output.
      expect((m.failed.mock.calls[0]![1] as { extra: { output_data: Record<string, unknown> } }).extra.output_data).not.toHaveProperty("captionsNotRun")
      expect(m.refund.mock.calls).toEqual([["job-w"]])
      expect(m.completed).not.toHaveBeenCalled()
      expect(m.commit).not.toHaveBeenCalled()
    })
    it("a cancelled run keeps nothing, even with clips rendered", async () => {
      m.exec = exec({
        status: "cancelled",
        inlineGraph: clipPackStored,
        nodeStates: { "uc-render": { status: "completed", output: { videoUrl: "https://r2/r0.mp4", quality: "final" } }, "uc-captions": { status: "completed", output: { videoUrl: "https://r2/c0.mp4" } } },
      })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
      expect(m.completed).not.toHaveBeenCalled()
      expect(m.refund.mock.calls).toEqual([["job-w"]])
    })
  })
  describe("a Speaker Layout run (decided 2026-10-17)", () => {
    const rendered = { "uc-render": { status: "completed", output: { videoUrl: "https://r2/framed.mp4", json: { version: 1 }, quality: "final" } } }
    it("completed: the wrapper completes with the framed video and the edit it drew, and commits the fee", async () => {
      m.exec = exec({ inlineGraph: layoutStored, nodeStates: rendered })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("completed")
      expect(m.completed.mock.calls[0]![1]).toMatchObject({ output_data: { videoUrl: "https://r2/framed.mp4", json: { version: 1 }, quality: "final" }, credits_actual: 882 })
      expect(m.commit.mock.calls).toEqual([["job-w"]])
      expect(m.refund).not.toHaveBeenCalled()
    })
    it("completed with no framed video: fails in the kind's words, refunds the fee", async () => {
      m.exec = exec({ inlineGraph: layoutStored, nodeStates: { "uc-transcribe": { status: "completed", output: { json: { words: [] } } } } })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
      expect((m.failed.mock.calls[0]![1] as { error_message: string }).error_message).toBe("The run finished without a framed video.")
      expect(m.refund.mock.calls).toEqual([["job-w"]])
      expect(m.completed).not.toHaveBeenCalled()
    })
    it("a failed run is a failure, the step named (a layout is not a list: nothing kept)", async () => {
      m.exec = exec({ inlineGraph: layoutStored, status: "failed", errorMessage: "Node execution failed: uc-render: boom", nodeStates: { "uc-render": { status: "failed", error: "boom" } } })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
      expect((m.failed.mock.calls[0]![1] as { error_message: string }).error_message).toBe("Speaker Layout: boom")
      expect(m.completed).not.toHaveBeenCalled()
      expect(m.refund.mock.calls).toEqual([["job-w"]])
    })
  })
  it("a failed Tighten run is still a failure (only a list keeps what it delivered)", async () => {
    m.exec = exec({ status: "failed", errorMessage: "Node execution failed: uc-captions: boom", nodeStates: { "uc-render": { status: "completed", output: { videoUrl: "https://r2/cut.mp4", quality: "final" } }, "uc-captions": { status: "failed", error: "boom" } } })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect(m.completed).not.toHaveBeenCalled()
  })
  it("a run whose snapshot was erased still settles its wrapper (failed, refunded) — never left processing", async () => {
    m.exec = exec({ inlineGraph: null })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("failed")
    expect(m.failed).toHaveBeenCalledWith("job-w", expect.objectContaining({ extra: { output_data: { quality: "final", _executionId: "exec-1" } } }))
    expect(m.refund).toHaveBeenCalledTimes(1)
  })
  it("a fee of 0 (a Render final) completes with the inner total alone", async () => {
    m.wrapper = { ...m.wrapper!, input_data: { _executionId: "exec-1", _feeCredits: 0 } }
    await finalizeUseCaseWrapper("exec-1")
    expect(m.completed).toHaveBeenCalledWith("job-w", expect.objectContaining({ credits_actual: 872 }))
  })
  it("still running: does nothing", async () => {
    for (const status of ["pending", "running", "stopping"]) {
      m.exec = exec({ status })
      expect(await finalizeUseCaseWrapper("exec-1")).toBe("not_terminal")
    }
    expect(m.completed).not.toHaveBeenCalled(); expect(m.failed).not.toHaveBeenCalled()
  })
  it("not a use-case run, a run that is gone, or a wrapper owned by someone else: does nothing", async () => {
    m.exec = exec({ wrapperJobId: null })
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("not_use_case")
    m.exec = null
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("not_use_case")
    m.exec = exec(); m.wrapper = { ...m.wrapper!, user_id: "u2" }
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("not_use_case")
    m.wrapper = null
    expect(await finalizeUseCaseWrapper("exec-1")).toBe("not_use_case")
    expect(m.completed).not.toHaveBeenCalled(); expect(m.failed).not.toHaveBeenCalled()
  })
  it("an unreadable wrapper throws (a read error is never taken for a missing wrapper)", async () => {
    m.wrapperError = { message: "db down" }
    await expect(finalizeUseCaseWrapper("exec-1")).rejects.toThrow(/db down/)
    expect(m.completed).not.toHaveBeenCalled(); expect(m.failed).not.toHaveBeenCalled()
  })
})
