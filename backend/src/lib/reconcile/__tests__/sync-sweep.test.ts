import { describe, it, expect, vi, beforeEach } from "vitest"

// Mock supabase chain
const { selectMock, inMock, eqMock, updateMock, fromMock } = vi.hoisted(() => {
  const selectMock = vi.fn<(...args: unknown[]) => unknown>().mockResolvedValue({ data: [{ id: "j1" }], error: null })
  const inMock = vi.fn<(...args: unknown[]) => unknown>(() => ({ select: selectMock }))
  const eqMock = vi.fn<(...args: unknown[]) => unknown>(() => ({ in: inMock }))
  const updateMock = vi.fn<(arg: Record<string, unknown>) => unknown>(() => ({ eq: eqMock }))
  const fromMock = vi.fn<(...args: unknown[]) => unknown>(() => ({ update: updateMock }))
  return { selectMock, inMock, eqMock, updateMock, fromMock }
})

vi.mock("../../supabase.js", () => ({
  supabase: { from: fromMock },
}))

// The metered-LLM half of the sweep (R20 / D10) is pinned in
// sync-sweep-metered.test.ts; these cases are the non-metered sweep, which it
// answers "not-metered" — the refund path, exactly as before.
vi.mock("../../llm-billing.js", () => ({ settleSweptMeteredLlmJob: vi.fn(async () => "not-metered") }))

vi.mock("../../credits-job-lifecycle.js", () => ({
  refundReservedCreditsForJob: vi.fn().mockResolvedValue(undefined),
}))

import { SWEPT_JOB_MESSAGE, SWEPT_SETTLED_JOB_MESSAGE, sweepStaleSyncJob } from "../sync-sweep.js"
import { refundReservedCreditsForJob } from "../../credits-job-lifecycle.js"
import { settleSweptMeteredLlmJob } from "../../llm-billing.js"
import { isPlatformCapacityOutage, isRetryableFailure } from "../../mcp/tools/_job-error.js"
import { failureClassOf } from "../../mcp/tools/_failure-class.js"

// The sentence a person reads on a job this sweep failed. Its wording lives in
// ONE constant (`SWEPT_JOB_MESSAGE`); these pin what it must say, not its words.
describe("SWEPT_JOB_MESSAGE", () => {
  it("says plainly that the run was not finished and that the credits it held came back — no internal word", () => {
    expect(SWEPT_JOB_MESSAGE).toMatch(/could not be finished/i)
    expect(SWEPT_JOB_MESSAGE).toMatch(/credits it held were returned/i)
    expect(SWEPT_JOB_MESSAGE).not.toMatch(/reconcil/i)
  })

  it("the job tools still read it as a failure worth running again, and never as a credits, quota or capacity problem", () => {
    expect(isRetryableFailure(SWEPT_JOB_MESSAGE)).toBe(true)
    expect(failureClassOf(SWEPT_JOB_MESSAGE)).toBe("provider_error")
    expect(isPlatformCapacityOutage(SWEPT_JOB_MESSAGE)).toBe(false)
  })
})

// A job whose metered charge the sweep settled ("settled": at the actual, the
// hold whole, or the hold whole at the attempt cap): no sentence about how much
// was charged is true for all three, and none was refunded — so it says nothing about credits.
describe("SWEPT_SETTLED_JOB_MESSAGE", () => {
  it("says plainly that the run was not finished, and says nothing about credits", () => {
    expect(SWEPT_SETTLED_JOB_MESSAGE).toMatch(/could not be finished/i)
    expect(SWEPT_SETTLED_JOB_MESSAGE).not.toMatch(/credit|charge|refund|return/i)
    expect(SWEPT_SETTLED_JOB_MESSAGE).not.toMatch(/reconcil/i)
  })

  it("the job tools read it as a failure worth running again, and never as a credits, quota or capacity problem", () => {
    expect(isRetryableFailure(SWEPT_SETTLED_JOB_MESSAGE)).toBe(true)
    expect(failureClassOf(SWEPT_SETTLED_JOB_MESSAGE)).toBe("provider_error")
    expect(isPlatformCapacityOutage(SWEPT_SETTLED_JOB_MESSAGE)).toBe(false)
  })
})

describe("sweepStaleSyncJob — which sentence by the metered settle's answer", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    selectMock.mockResolvedValue({ data: [{ id: "j1" }], error: null })
    ;(refundReservedCreditsForJob as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
  })

  it("settled: the sentence that claims no refund", async () => {
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("settled")
    await sweepStaleSyncJob({ id: "j-settled", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null })
    const updateArg = updateMock.mock.calls[0]![0]
    expect(updateArg.error_message).toBe(SWEPT_SETTLED_JOB_MESSAGE)
    expect(updateArg.reconcile_last_error).toBe("reconcile_no_recovery")
  })

  it("not-metered: the sentence that says its credits were returned", async () => {
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("not-metered")
    await sweepStaleSyncJob({ id: "j-refund", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null })
    expect(updateMock.mock.calls[0]![0].error_message).toBe(SWEPT_JOB_MESSAGE)
  })

  it("retry: no failure written at all", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("retry")
    await sweepStaleSyncJob({ id: "j-retry", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null })
    expect(updateMock).not.toHaveBeenCalled()
    vi.mocked(console.log).mockRestore()
  })
})

describe("sweepStaleSyncJob", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    selectMock.mockResolvedValue({ data: [{ id: "j1" }], error: null })
    ;(refundReservedCreditsForJob as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
  })

  it("marks the job failed with human-readable error_message + machine reconcile_last_error tag", async () => {
    await sweepStaleSyncJob({ id: "j1", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null })
    expect(updateMock).toHaveBeenCalledTimes(1)
    const updateArg = updateMock.mock.calls[0]![0]
    expect(updateArg.status).toBe("failed")
    expect(updateArg.error_message).toBe(SWEPT_JOB_MESSAGE)
    expect(typeof updateArg.completed_at).toBe("string")
    expect(updateArg.reconcile_attempts).toBe(1)
    expect(updateArg.reconcile_last_error).toBe("reconcile_no_recovery")
  })

  it("uses the shared CAS guard: .eq(\"id\", jobId).in(\"status\", FAILABLE_STATUSES) — preserves ANY terminal state, and can never take a pending_review row", async () => {
    await sweepStaleSyncJob({ id: "j-cas", provider_kind: "kie-llm", reconcile_attempts: 2, reconcile_last_error: null })
    expect(eqMock).toHaveBeenCalledWith("id", "j-cas")
    // Widened by the markJobFailed consolidation (spec D11): "queued" rows (the
    // MCP pipeline/app creation paths write it) could not be failed by this
    // sweep at all before. "pending_review" is absent BY CONSTRUCTION — a job a
    // human is reviewing is exempt from every liveness sweep.
    expect(inMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
    expect(inMock.mock.calls.every((c) => !(c[1] as string[]).includes("pending_review"))).toBe(true)
  })

  it("calls refundReservedCreditsForJob with the job id when CAS UPDATE found the row", async () => {
    await sweepStaleSyncJob({ id: "j-refund", provider_kind: "kie-llm", reconcile_attempts: 0, reconcile_last_error: null })
    expect(refundReservedCreditsForJob).toHaveBeenCalledWith("j-refund")
  })

  it("skips refund when CAS UPDATE returns 0 rows (another writer won)", async () => {
    selectMock.mockResolvedValueOnce({ data: [], error: null })
    await sweepStaleSyncJob({ id: "j-skip", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null })
    expect(refundReservedCreditsForJob).not.toHaveBeenCalled()
  })

  it("handles null provider_kind (legacy rows) without throwing", async () => {
    await sweepStaleSyncJob({ id: "j-legacy", provider_kind: null, reconcile_attempts: 0, reconcile_last_error: null })
    const updateArg = updateMock.mock.calls[0]![0]
    expect(updateArg.status).toBe("failed")
    expect(updateArg.reconcile_last_error).toBe("reconcile_no_recovery")
  })

  it("does not throw or refund on a Supabase error during UPDATE", async () => {
    selectMock.mockResolvedValueOnce({ data: null, error: { message: "transient" } })
    await sweepStaleSyncJob({ id: "j-error", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null })
    expect(refundReservedCreditsForJob).not.toHaveBeenCalled()
  })
})
