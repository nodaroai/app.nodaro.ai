import { describe, it, expect, vi, beforeEach } from "vitest"

// Mock supabase chain
const { selectMock, inMock, eqMock, isMock, orMock, updateMock, fromMock } = vi.hoisted(() => {
  const selectMock = vi.fn<(...args: unknown[]) => unknown>().mockResolvedValue({ data: [{ id: "j1" }], error: null })
  // One chain: every filter returns it, so a pinned flip (`.in(…).eq(…).is(…)`) reads as written.
  const chain: Record<string, unknown> = {}
  const inMock = vi.fn<(...args: unknown[]) => unknown>(() => chain)
  const eqMock = vi.fn<(...args: unknown[]) => unknown>(() => chain)
  const isMock = vi.fn<(...args: unknown[]) => unknown>(() => chain)
  const orMock = vi.fn<(...args: unknown[]) => unknown>(() => chain)
  Object.assign(chain, { in: inMock, eq: eqMock, is: isMock, or: orMock, select: selectMock })
  const updateMock = vi.fn<(arg: Record<string, unknown>) => unknown>(() => chain)
  const fromMock = vi.fn<(...args: unknown[]) => unknown>(() => ({ update: updateMock }))
  return { selectMock, inMock, eqMock, isMock, orMock, updateMock, fromMock }
})

vi.mock("../../supabase.js", () => ({
  supabase: { from: fromMock },
}))

// The metered-LLM half of the sweep (R20 / D10) is pinned in
// sync-sweep-metered.test.ts; these cases are the non-metered sweep, which it
// answers "not-metered" — the refund path, exactly as before.
vi.mock("../../llm-billing.js", () => ({
  settleSweptMeteredLlmJob: vi.fn(async () => "not-metered"),
  returnSweptMeteredHolds: vi.fn(async () => ({ allReturned: true })),
}))

// The switch for the live sweep's cap rules (`metered_sweep_return_unknown_cost`): off unless a test turns it on.
vi.mock("../../app-settings.js", () => ({ meteredSweepReturnsUnknownCost: vi.fn(async () => false) }))

vi.mock("../../credits-job-lifecycle.js", () => ({
  refundReservedCreditsForJob: vi.fn().mockResolvedValue(undefined),
}))

import { SWEPT_JOB_MESSAGE, SWEPT_SETTLED_JOB_MESSAGE, sweepStaleSyncJob } from "../sync-sweep.js"
import { refundReservedCreditsForJob } from "../../credits-job-lifecycle.js"
import { returnSweptMeteredHolds, settleSweptMeteredLlmJob } from "../../llm-billing.js"
import { meteredSweepReturnsUnknownCost } from "../../app-settings.js"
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
    await sweepStaleSyncJob({ id: "j-settled", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    const updateArg = updateMock.mock.calls[0]![0]
    expect(updateArg.error_message).toBe(SWEPT_SETTLED_JOB_MESSAGE)
    expect(updateArg.reconcile_last_error).toBe("reconcile_no_recovery")
  })

  it("not-metered: the sentence that says its credits were returned", async () => {
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("not-metered")
    await sweepStaleSyncJob({ id: "j-refund", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    expect(updateMock.mock.calls[0]![0].error_message).toBe(SWEPT_JOB_MESSAGE)
  })

  it.each(["anthropic-sync", "anthropic-sync-heartbeat"])("with the setting OFF (its default) asks the metered settle for today's rules for a row of kind %s — no live option", async (kind) => {
    await sweepStaleSyncJob({ id: "j-off", provider_kind: kind, reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    const opts = vi.mocked(settleSweptMeteredLlmJob).mock.calls[0]![1] as Record<string, unknown> | undefined
    expect(opts?.liveSweep).toBeUndefined()
  })

  it("with the setting ON asks for the live sweep's own cap rules for a row the heartbeat watched (the cancelled-hold sweep never does)", async () => {
    vi.mocked(meteredSweepReturnsUnknownCost).mockResolvedValueOnce(true)
    await sweepStaleSyncJob({ id: "j-opt", provider_kind: "anthropic-sync-heartbeat", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    expect(settleSweptMeteredLlmJob).toHaveBeenCalledWith(expect.objectContaining({ id: "j-opt" }), { liveSweep: true })
  })

  it.each(["anthropic-sync", "pre-task", null, "kie-llm", "copilot-turn"])("with the setting ON, a row of kind %s keeps today's cap rule — no live option", async (kind) => {
    vi.mocked(meteredSweepReturnsUnknownCost).mockResolvedValue(true)
    await sweepStaleSyncJob({ id: "j-other", provider_kind: kind, reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    const opts = vi.mocked(settleSweptMeteredLlmJob).mock.calls[0]![1] as Record<string, unknown> | undefined
    expect(opts?.liveSweep).toBeUndefined()
    vi.mocked(meteredSweepReturnsUnknownCost).mockResolvedValue(false)
  })

  const RETURNED_ROW = {
    id: "j-returned",
    provider_kind: "anthropic-sync-heartbeat",
    reconcile_attempts: 4,
    reconcile_last_error: null,
    provider_call_started_at: "2026-12-14T09:00:00.000Z",
    finalize_claimed_at: null,
  }

  it("(g) returned: a flip pinned to the stamps the scan read and to a row with nothing billed, with the claim-free sentence; the holds returned and reported; then the credits-returned sentence — in that order", async () => {
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("returned")
    const order: string[] = []
    updateMock.mockImplementation((arg) => (order.push(`flip:${arg.error_message === SWEPT_JOB_MESSAGE ? "returned" : "claim-free"}`), { in: inMock, eq: eqMock, is: isMock, or: orMock, select: selectMock }))
    vi.mocked(returnSweptMeteredHolds).mockImplementationOnce(async () => (order.push("return"), { allReturned: true }))
    await sweepStaleSyncJob(RETURNED_ROW)
    expect(order).toEqual(["flip:claim-free", "return", "flip:returned"])
    // The first flip only: a row that records no billed call (the rewrite needs no such pin — the holds are settled by then).
    expect(orMock.mock.calls.map((c) => c[0])).toEqual(["and(provider_cost.is.null,llm_billing.is.null),and(provider_cost.is.null,llm_billing->>calls.is.null),and(provider_cost.is.null,llm_billing->>calls.eq.0),and(provider_cost.lte.0,llm_billing.is.null),and(provider_cost.lte.0,llm_billing->>calls.is.null),and(provider_cost.lte.0,llm_billing->>calls.eq.0)"])
    expect(updateMock.mock.calls[0]![0]).toMatchObject({ status: "failed", error_message: SWEPT_SETTLED_JOB_MESSAGE, reconcile_attempts: 5, reconcile_last_error: "reconcile_no_recovery" })
    expect(updateMock.mock.calls[1]![0]).toMatchObject({ status: "failed", error_message: SWEPT_JOB_MESSAGE, reconcile_attempts: 5, reconcile_last_error: "reconcile_no_recovery" })
    // Both writes pinned to what the scan read; the rewrite only on the failed row.
    expect(eqMock).toHaveBeenCalledWith("provider_call_started_at", "2026-12-14T09:00:00.000Z")
    expect(isMock).toHaveBeenCalledWith("finalize_claimed_at", null)
    expect(inMock.mock.calls.map((c) => c[1])).toEqual([["pending", "queued", "processing"], ["failed"]])
    expect(returnSweptMeteredHolds).toHaveBeenCalledWith("j-returned", 5)
    expect(refundReservedCreditsForJob).not.toHaveBeenCalled()
    updateMock.mockImplementation(() => ({ in: inMock, eq: eqMock, is: isMock, or: orMock, select: selectMock }))
  })

  it("(g) returned, but the pass did not return every hold (another writer charged one, the call was recorded billed, a refund did not land, something else is held): the claim-free sentence stays", async () => {
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("returned")
    vi.mocked(returnSweptMeteredHolds).mockResolvedValueOnce({ allReturned: false })
    await sweepStaleSyncJob(RETURNED_ROW)
    expect(updateMock).toHaveBeenCalledTimes(1)
    expect(updateMock.mock.calls[0]![0].error_message).toBe(SWEPT_SETTLED_JOB_MESSAGE)
    expect(refundReservedCreditsForJob).not.toHaveBeenCalled()
  })

  it("(g) returned, but the row is no longer as the scan read it (a beat, a restamp, a finalizer, another writer): nothing returned, nothing reported", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("returned")
    selectMock.mockResolvedValueOnce({ data: [], error: null })
    await sweepStaleSyncJob(RETURNED_ROW)
    // The flip, then the count of the miss (attempts advanced, the mark kept) — nothing else.
    expect(updateMock).toHaveBeenCalledTimes(2)
    expect(updateMock.mock.calls[1]![0]).toEqual({ reconcile_attempts: 5, reconcile_last_error: expect.stringMatching(/^metered_settle_retry: the return's flip matched no row/) })
    expect(returnSweptMeteredHolds).not.toHaveBeenCalled()
    expect(refundReservedCreditsForJob).not.toHaveBeenCalled()
    vi.mocked(console.log).mockRestore()
  })

  it("not-metered and settled return nothing of their own: one flip, no pin, the refund as before", async () => {
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("not-metered").mockResolvedValueOnce("settled")
    await sweepStaleSyncJob({ id: "a", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: "x", finalize_claimed_at: null })
    await sweepStaleSyncJob({ id: "b", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: "x", finalize_claimed_at: null })
    expect(returnSweptMeteredHolds).not.toHaveBeenCalled()
    expect(updateMock).toHaveBeenCalledTimes(2)
    expect(eqMock).not.toHaveBeenCalledWith("provider_call_started_at", expect.anything())
    expect(refundReservedCreditsForJob).toHaveBeenCalledTimes(2)
  })

  it("retry: no failure written at all", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.mocked(settleSweptMeteredLlmJob).mockResolvedValueOnce("retry")
    await sweepStaleSyncJob({ id: "j-retry", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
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
    await sweepStaleSyncJob({ id: "j1", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    expect(updateMock).toHaveBeenCalledTimes(1)
    const updateArg = updateMock.mock.calls[0]![0]
    expect(updateArg.status).toBe("failed")
    expect(updateArg.error_message).toBe(SWEPT_JOB_MESSAGE)
    expect(typeof updateArg.completed_at).toBe("string")
    expect(updateArg.reconcile_attempts).toBe(1)
    expect(updateArg.reconcile_last_error).toBe("reconcile_no_recovery")
  })

  it("uses the shared CAS guard: .eq(\"id\", jobId).in(\"status\", FAILABLE_STATUSES) — preserves ANY terminal state, and can never take a pending_review row", async () => {
    await sweepStaleSyncJob({ id: "j-cas", provider_kind: "kie-llm", reconcile_attempts: 2, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    expect(eqMock).toHaveBeenCalledWith("id", "j-cas")
    // Widened by the markJobFailed consolidation (spec D11): "queued" rows (the
    // MCP pipeline/app creation paths write it) could not be failed by this
    // sweep at all before. "pending_review" is absent BY CONSTRUCTION — a job a
    // human is reviewing is exempt from every liveness sweep.
    expect(inMock).toHaveBeenCalledWith("status", ["pending", "queued", "processing"])
    expect(inMock.mock.calls.every((c) => !(c[1] as string[]).includes("pending_review"))).toBe(true)
  })

  it("calls refundReservedCreditsForJob with the job id when CAS UPDATE found the row", async () => {
    await sweepStaleSyncJob({ id: "j-refund", provider_kind: "kie-llm", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    expect(refundReservedCreditsForJob).toHaveBeenCalledWith("j-refund")
  })

  it("skips refund when CAS UPDATE returns 0 rows (another writer won)", async () => {
    selectMock.mockResolvedValueOnce({ data: [], error: null })
    await sweepStaleSyncJob({ id: "j-skip", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    expect(refundReservedCreditsForJob).not.toHaveBeenCalled()
  })

  it("handles null provider_kind (legacy rows) without throwing", async () => {
    await sweepStaleSyncJob({ id: "j-legacy", provider_kind: null, reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    const updateArg = updateMock.mock.calls[0]![0]
    expect(updateArg.status).toBe("failed")
    expect(updateArg.reconcile_last_error).toBe("reconcile_no_recovery")
  })

  it("does not throw or refund on a Supabase error during UPDATE", async () => {
    selectMock.mockResolvedValueOnce({ data: null, error: { message: "transient" } })
    await sweepStaleSyncJob({ id: "j-error", provider_kind: "anthropic-sync", reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null, finalize_claimed_at: null })
    expect(refundReservedCreditsForJob).not.toHaveBeenCalled()
  })
})
