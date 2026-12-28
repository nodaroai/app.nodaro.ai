import { describe, it, expect, vi } from "vitest"
import { settleFinalized, type FinalizedSettleMoves } from "../finalized-settle.js"
import { heldCommitArgs } from "../job-policy.js"

/**
 * Finalize's step-5 settle as one rule (lib/finalized-settle.ts): finalize, a
 * deferred child's settle and a blocked result's kept charge all settle
 * through it, each with the funnel's own two money moves.
 */
function moves(): FinalizedSettleMoves & { commitJobCredits: ReturnType<typeof vi.fn>; refundLoopTrimAddon: ReturnType<typeof vi.fn> } {
  return { commitJobCredits: vi.fn(async () => {}), refundLoopTrimAddon: vi.fn(async () => {}) }
}

describe("settleFinalized", () => {
  it("commits through heldCommitArgs, the mapping the review approve replays", async () => {
    const m = moves()
    const commit = { metered: true, meteredCost: 0.42, extraNonProviderCredits: 3, collectOverHold: true }
    await settleFinalized(m, { jobId: "job-1", usageLogId: "log-1", workflowExecutionId: null, commit, providerCost: 0.1 })
    expect(m.commitJobCredits).toHaveBeenCalledWith("log-1", "job-1", ...heldCommitArgs(commit, 0.1))
    expect(m.refundLoopTrimAddon).not.toHaveBeenCalled()
  })

  it("takes a failed loop trim's add-on off a single-node run instead", async () => {
    const m = moves()
    await settleFinalized(m, { jobId: "job-1", usageLogId: "log-1", workflowExecutionId: null, commit: { loopTrimAddonRefundCredits: 4 }, providerCost: null })
    expect(m.refundLoopTrimAddon).toHaveBeenCalledWith("job-1", "log-1", 4)
    expect(m.commitJobCredits).not.toHaveBeenCalled()
  })

  it("takes an undelivered voice's add-on off the same way, named apart from the loop trim, in one move", async () => {
    for (const [commit, args] of [
      [{ loopTrimAddonRefundCredits: 0, voicedAudioAddonRefundCredits: 40 }, [0, 40]],
      [{ voicedAudioAddonRefundCredits: 40 }, [0, 40]],
      [{ loopTrimAddonRefundCredits: 30, voicedAudioAddonRefundCredits: 40 }, [30, 40]],
    ] as const) {
      const m = moves()
      await settleFinalized(m, { jobId: "job-1", usageLogId: "log-1", workflowExecutionId: null, commit, providerCost: null })
      expect(m.refundLoopTrimAddon.mock.calls).toEqual([["job-1", "log-1", ...args]])
      expect(m.commitJobCredits).not.toHaveBeenCalled()
    }
  })

  it("a workflow run's step, or a measured charge, commits whole through the mapping", async () => {
    for (const [commit, run] of [
      [{ loopTrimAddonRefundCredits: 4 }, "exec-1"],
      [{ loopTrimAddonRefundCredits: 4, meteredBaseCredits: 9 }, null],
      [{ voicedAudioAddonRefundCredits: 4 }, "exec-1"],
      // Seedance with reference videos: its measured price already leaves the voice out.
      [{ voicedAudioAddonRefundCredits: 4, extraNonProviderCredits: 0, meteredBaseCredits: 9 }, null],
    ] as const) {
      const m = moves()
      await settleFinalized(m, { jobId: "job-1", usageLogId: "log-1", workflowExecutionId: run, commit, providerCost: null })
      expect(m.commitJobCredits).toHaveBeenCalledWith("log-1", "job-1", ...heldCommitArgs(commit, null))
      expect(m.refundLoopTrimAddon).not.toHaveBeenCalled()
    }
  })
})
