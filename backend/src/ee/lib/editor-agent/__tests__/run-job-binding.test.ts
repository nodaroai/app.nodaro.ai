/**
 * Binding a job of an agent-started run around its hold (run-job-binding.ts):
 * the hold is claimed before it is reserved, and a job the run's quote does not
 * cover is REFUSED (nothing of an agent's run runs unbound); before refusing for
 * room, claims whose hold was refunded since are given back and the claim is
 * tried again; a claim that cannot be made (even one whose script ran before
 * the error) is given back; once the hold stands, the claim names it, the hold
 * is marked and the job names the app, or the claim is given back.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  mark: vi.fn(async (_log: string, _run: unknown) => {}),
  jobUpdates: [] as Array<Record<string, unknown>>,
  jobUpdateError: null as { message: string } | null,
}))

vi.mock("../../../billing/agent-run-cap.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../billing/agent-run-cap.js")>()),
  markAgentRunReservation: h.mark,
}))
vi.mock("../../../../lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      update: (patch: Record<string, unknown>) => ({
        eq: async () => {
          h.jobUpdates.push(patch)
          return { error: h.jobUpdateError }
        },
      }),
    }),
  },
}))

const { bindClaimedHold, claimForAgentRun, releaseAgentRunClaim, releaseRefundedClaims, AgentRunPartRefused } = await import("../run-job-binding.js")
const { AgentRunMarkError } = await import("../../../billing/agent-run-cap.js")
const { EditorAgentStoreError } = await import("../errors.js")
import type { ClaimRequest, ClaimResult, RunClaims } from "../run-claims.js"

const RUN = { sessionId: `eas_${"a".repeat(32)}`, runId: "run_11111111-2222-4333-8444-555555555555", appId: "app-1" }
const LOG = "11111111-2222-4333-8444-555555555555"
const JOB = "99999999-9999-4999-8999-999999999999"
const request = (over: Partial<ClaimRequest> = {}): ClaimRequest => ({ route: "/v1/llm/structured", userId: "user-1", credits: 30, claimKey: JOB, creditId: "llm-structured:m", ...over })

function claimsAnswering(...results: Array<ClaimResult | Error>) {
  const claim = vi.fn(async () => {
    const next = results.length > 1 ? results.shift()! : results[0]!
    if (next instanceof Error) throw next
    return next
  })
  const release = vi.fn(async () => {})
  const attach = vi.fn(async () => true)
  const heldLogs = vi.fn(async () => [] as Array<{ claimKey: string; usageLogId: string }>)
  const claims: RunClaims = { claim, release, attach, heldLogs, keyOf: () => "" }
  return { claims: () => claims, claim, release, attach, heldLogs }
}
const claimed = (over: Partial<Extract<ClaimResult, { claimed: true }>> = {}): ClaimResult => ({ claimed: true, part: "read", credits: 30, replayed: false, ...over })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  h.mark.mockImplementation(async () => {})
  h.jobUpdates = []
  h.jobUpdateError = null
})

describe("claiming a job's hold for its run, before it is reserved", () => {
  it("answers what was claimed", async () => {
    const c = claimsAnswering(claimed())
    expect(await claimForAgentRun(RUN, request(), { claims: c.claims })).toEqual({ run: RUN, claimKey: JOB, credits: 30, part: "read", replayed: false })
    expect(c.claim).toHaveBeenCalledWith(RUN.sessionId, RUN.runId, request())
  })

  for (const refused of ["not_in_plan", "part_spent", "total_spent", "not_live", "session_closed", "zero_hold", "not_a_run_route"] as const) {
    it(`refuses the job when the run's quote does not cover it (${refused})`, async () => {
      const c = claimsAnswering({ claimed: false, refused })
      await expect(claimForAgentRun(RUN, request(), { claims: c.claims, refundedLogs: async () => new Set() })).rejects.toMatchObject({ name: "AgentRunPartRefused", reason: refused, runId: RUN.runId })
    })
  }

  it("gives back the claims whose hold was refunded since, and claims again before refusing for room", async () => {
    const c = claimsAnswering({ claimed: false, refused: "part_spent" }, claimed())
    c.heldLogs.mockResolvedValue([
      { claimKey: "job-a", usageLogId: "aaaaaaaa-1111-4111-8111-111111111111" },
      { claimKey: "job-b", usageLogId: "bbbbbbbb-1111-4111-8111-111111111111" },
    ])
    const refundedLogs = vi.fn(async () => new Set(["aaaaaaaa-1111-4111-8111-111111111111"]))
    expect(await claimForAgentRun(RUN, request(), { claims: c.claims, refundedLogs })).toMatchObject({ claimKey: JOB, part: "read" })
    expect(refundedLogs).toHaveBeenCalledWith("user-1", ["aaaaaaaa-1111-4111-8111-111111111111", "bbbbbbbb-1111-4111-8111-111111111111"])
    expect(c.release).toHaveBeenCalledTimes(1)
    expect(c.release).toHaveBeenCalledWith(RUN.sessionId, RUN.runId, "job-a", "aaaaaaaa-1111-4111-8111-111111111111")
    expect(c.claim).toHaveBeenCalledTimes(2)
  })

  it("refuses for room when nothing was refunded, without claiming again", async () => {
    const c = claimsAnswering({ claimed: false, refused: "total_spent" })
    c.heldLogs.mockResolvedValue([{ claimKey: "job-a", usageLogId: "aaaaaaaa-1111-4111-8111-111111111111" }])
    await expect(claimForAgentRun(RUN, request(), { claims: c.claims, refundedLogs: async () => new Set() })).rejects.toBeInstanceOf(AgentRunPartRefused)
    expect(c.claim).toHaveBeenCalledTimes(1)
    expect(c.release).not.toHaveBeenCalled()
  })

  it("fails closed when the claim cannot be made, giving back a claim its script may have made before the error", async () => {
    const c = claimsAnswering(new EditorAgentStoreError(new Error("Command timed out")))
    await expect(claimForAgentRun(RUN, request(), { claims: c.claims })).rejects.toBeInstanceOf(AgentRunMarkError)
    expect(c.release).toHaveBeenCalledWith(RUN.sessionId, RUN.runId, JOB)
  })
})

describe("binding a hold that stands to its claim", () => {
  const handle = { run: RUN, claimKey: JOB, credits: 30, part: "read", replayed: false }

  it("names its usage log on the claim, marks it, and names the app on the job", async () => {
    const c = claimsAnswering(claimed())
    await bindClaimedHold(handle, { usageLogId: LOG, creditsReserved: 30, jobId: JOB, sourceDetail: "app.nodaro.ai" }, { claims: c.claims })
    expect(c.attach).toHaveBeenCalledWith(RUN.sessionId, RUN.runId, JOB, LOG)
    expect(h.mark).toHaveBeenCalledWith(LOG, RUN)
    expect(h.jobUpdates).toEqual([{ source_detail: "app.nodaro.ai · editor agent app-1" }])
    expect(c.release).not.toHaveBeenCalled()
  })

  it("names no job for a side hold", async () => {
    const c = claimsAnswering(claimed())
    await bindClaimedHold(handle, { usageLogId: LOG, creditsReserved: 10 }, { claims: c.claims })
    expect(h.jobUpdates).toEqual([])
  })

  it("fails closed, giving the claim back, when the hold is more than was claimed", async () => {
    const c = claimsAnswering(claimed())
    await expect(bindClaimedHold(handle, { usageLogId: LOG, creditsReserved: 31, jobId: JOB }, { claims: c.claims })).rejects.toBeInstanceOf(AgentRunMarkError)
    expect(c.release).toHaveBeenCalledWith(RUN.sessionId, RUN.runId, JOB, LOG)
    expect(h.mark).not.toHaveBeenCalled()
  })

  it("fails closed, giving the claim back, when the claim is gone or cannot name the hold", async () => {
    for (const attach of [async () => false, async () => Promise.reject(new EditorAgentStoreError(new Error("down")))]) {
      const c = claimsAnswering(claimed())
      c.attach.mockImplementation(attach)
      await expect(bindClaimedHold(handle, { usageLogId: LOG, creditsReserved: 30, jobId: JOB }, { claims: c.claims })).rejects.toBeInstanceOf(AgentRunMarkError)
      expect(c.release).toHaveBeenCalledTimes(1)
    }
  })

  it("fails closed, giving the claim back, when the mark cannot be written", async () => {
    const c = claimsAnswering(claimed())
    h.mark.mockRejectedValue(new AgentRunMarkError(LOG, "boom"))
    await expect(bindClaimedHold(handle, { usageLogId: LOG, creditsReserved: 30, jobId: JOB }, { claims: c.claims })).rejects.toBeInstanceOf(AgentRunMarkError)
    expect(c.release).toHaveBeenCalledWith(RUN.sessionId, RUN.runId, JOB, LOG)
    expect(h.jobUpdates).toEqual([])
  })

  it("never gives back a replayed claim when its mark cannot be written: an earlier request's hold may stand on it", async () => {
    const c = claimsAnswering(claimed())
    h.mark.mockRejectedValue(new AgentRunMarkError(LOG, "boom"))
    await expect(bindClaimedHold({ ...handle, replayed: true }, { usageLogId: LOG, creditsReserved: 30, jobId: JOB }, { claims: c.claims })).rejects.toBeInstanceOf(AgentRunMarkError)
    expect(c.release).not.toHaveBeenCalled()
    await releaseAgentRunClaim({ ...handle, replayed: true }, LOG, { claims: c.claims })
    expect(c.release).not.toHaveBeenCalled()
  })

  it("is bound even when naming the app fails: the charge does not depend on it", async () => {
    const c = claimsAnswering(claimed())
    h.jobUpdateError = { message: "boom" }
    await bindClaimedHold(handle, { usageLogId: LOG, creditsReserved: 30, jobId: JOB }, { claims: c.claims })
    expect(c.release).not.toHaveBeenCalled()
  })
})

describe("giving back the claims of refunded holds", () => {
  it("releases only the claims whose usage log was refunded", async () => {
    const c = claimsAnswering(claimed())
    c.heldLogs.mockResolvedValue([
      { claimKey: "a", usageLogId: "aaaaaaaa-1111-4111-8111-111111111111" },
      { claimKey: "b", usageLogId: "bbbbbbbb-1111-4111-8111-111111111111" },
      { claimKey: "c", usageLogId: "cccccccc-1111-4111-8111-111111111111" },
    ])
    const released = await releaseRefundedClaims(RUN, "user-1", { claims: c.claims, refundedLogs: async () => new Set(["aaaaaaaa-1111-4111-8111-111111111111", "cccccccc-1111-4111-8111-111111111111"]) })
    expect(released).toBe(2)
    expect(c.release.mock.calls.map((call) => (call as unknown[])[2])).toEqual(["a", "c"])
  })
})
