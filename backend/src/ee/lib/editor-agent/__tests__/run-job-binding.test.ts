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
  /** What a read of one row answers, by table (a parent job, its hold). */
  rows: {} as Record<string, { data: unknown; error: { message: string } | null }>,
  /** Answers given once each, in order, before `rows`. */
  once: {} as Record<string, Array<{ data: unknown; error: { message: string } | null }>>,
  reads: [] as string[],
}))

vi.mock("../../../billing/agent-run-cap.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../billing/agent-run-cap.js")>()),
  markAgentRunReservation: h.mark,
}))
vi.mock("../../../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const answer = () => (h.reads.push(table), h.once[table]?.shift() ?? h.rows[table] ?? { data: null, error: null })
      // As the database answers: the filters applied (by job, on the mark) before the page is cut.
      const filters: Array<(row: Record<string, unknown>) => boolean> = []
      const read = {
        eq: (column: string, value: unknown) => (filters.push((row) => !(column in row) || row[column] === value), read),
        not: (column: string, op: string, value: unknown) => {
          const key = column.split("->")[1]!
          if (op === "is" && value === null) filters.push((row) => ((row.metadata as Record<string, unknown> | null)?.[key] ?? null) !== null)
          return read
        },
        maybeSingle: async () => answer(),
        limit: async (n: number) => {
          const got = answer()
          if (!Array.isArray(got.data)) return got
          return { ...got, data: (got.data as Array<Record<string, unknown>>).filter((row) => filters.every((keep) => keep(row))).slice(0, n) }
        },
      }
      return {
        select: () => read,
        update: (patch: Record<string, unknown>) => ({
          eq: async () => {
            h.jobUpdates.push(patch)
            return { error: h.jobUpdateError }
          },
        }),
      }
    },
  },
}))

const { bindClaimedHold, claimForAgentRun, parentAgentRunOf, releaseAgentRunClaim, settleClaims, AgentRunPartRefused } = await import("../run-job-binding.js")
const { AgentRunMarkError } = await import("../../../billing/agent-run-cap.js")
const { EditorAgentStoreError } = await import("../errors.js")
import type { ClaimRequest, ClaimResult, RunClaims } from "../run-claims.js"

const RUN = { sessionId: `eas_${"a".repeat(32)}`, runId: "run_11111111-2222-4333-8444-555555555555", appId: "app-1" }
const LOG = "11111111-2222-4333-8444-555555555555"
const JOB = "99999999-9999-4999-8999-999999999999"
const A = "aaaaaaaa-1111-4111-8111-111111111111"
const B = "bbbbbbbb-1111-4111-8111-111111111111"
const C = "cccccccc-1111-4111-8111-111111111111"
const D = "dddddddd-1111-4111-8111-111111111111"
const E = "eeeeeeee-2222-4222-8222-222222222222"
const log = (id: string, status: string, used: number, charged: number | null) => ({ id, job_id: null as string | null, status, credits_used: used, credits_charged: charged, user_id: "user-1", on_behalf_of: null, reservation_mode: null as string | null })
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
  const shrink = vi.fn(async (..._a: unknown[]) => 1)
  const snapshot = vi.fn(async () => ({ version: 1, claims: [] as Array<{ claimKey: string; part: string; credits: number; usageLogId: string | null; besideJob: string | null }> }))
  const claims: RunClaims = { claim, release, attach, heldLogs, shrink, snapshot, keyOf: () => "" }
  return { claims: () => claims, claim, release, attach, heldLogs, shrink, snapshot }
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
      await expect(claimForAgentRun(RUN, request(), { claims: c.claims, holds: async () => ({ logs: [], jobs: [] }) })).rejects.toMatchObject({ name: "AgentRunPartRefused", reason: refused, runId: RUN.runId })
    })
  }

  it("brings the run's claims down to their real charges, and claims again before refusing for room", async () => {
    const c = claimsAnswering({ claimed: false, refused: "part_spent" }, claimed())
    c.snapshot.mockResolvedValue({ version: 3, claims: [
      { claimKey: "job-a", part: "choose", credits: 30, usageLogId: A, besideJob: null },
      { claimKey: "job-b", part: "choose", credits: 30, usageLogId: B, besideJob: null },
    ] })
    const holds = vi.fn(async () => ({ logs: [log(A, "refunded", 30, 0), log(B, "reserved", 30, null)], jobs: [] }))
    expect(await claimForAgentRun(RUN, request(), { claims: c.claims, holds })).toMatchObject({ claimKey: JOB, part: "read" })
    expect(holds).toHaveBeenCalledWith("user-1", [A, B], [])
    expect(c.release).toHaveBeenCalledTimes(1)
    expect(c.release).toHaveBeenCalledWith(RUN.sessionId, RUN.runId, "job-a", A)
    expect(c.claim).toHaveBeenCalledTimes(2)
  })

  it("refuses for room when no claim's hold settled below it, without claiming again", async () => {
    const c = claimsAnswering({ claimed: false, refused: "total_spent" })
    c.snapshot.mockResolvedValue({ version: 1, claims: [{ claimKey: "job-a", part: "choose", credits: 30, usageLogId: A, besideJob: null }] })
    await expect(claimForAgentRun(RUN, request(), { claims: c.claims, holds: async () => ({ logs: [log(A, "committed", 30, 30)], jobs: [] }) })).rejects.toBeInstanceOf(AgentRunPartRefused)
    expect(c.claim).toHaveBeenCalledTimes(1)
    expect(c.release).not.toHaveBeenCalled()
    expect(c.shrink).not.toHaveBeenCalled()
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

describe("bringing a run's claims down to their holds' real charges", () => {
  it("gives back a refunded hold's claim, keeps a committed one at its charge, and leaves an open or unknown one whole", async () => {
    const c = claimsAnswering(claimed())
    c.snapshot.mockResolvedValue({ version: 7, claims: [
      { claimKey: "a", part: "choose", credits: 30, usageLogId: A, besideJob: null },
      { claimKey: "b", part: "choose", credits: 30, usageLogId: B, besideJob: null },
      { claimKey: "c", part: "choose", credits: 30, usageLogId: C, besideJob: null },
      // Its reservation's reply was lost: the job's own hold is found through the job.
      { claimKey: JOB, part: "broll", credits: 20, usageLogId: null, besideJob: null },
      // A side hold under way: not known until its log is named.
      { claimKey: "s-side", part: "choose", credits: 5, usageLogId: null, besideJob: null },
    ] })
    const holds = vi.fn(async () => ({
      logs: [log(A, "refunded", 30, 0), log(B, "committed", 30, 12), log(C, "reserved", 30, null), { ...log(D, "refunded", 20, 0), job_id: JOB }, { ...log(E, "reserved", 5, null), job_id: JOB, reservation_mode: "side" }],
      jobs: [{ id: JOB, status: "failed", usage_log_id: D, user_id: "user-1" }],
    }))
    expect(await settleClaims(RUN, "user-1", { claims: c.claims, holds })).toBe(3)
    expect(holds).toHaveBeenCalledWith("user-1", [A, B, C], [JOB])
    expect(c.release.mock.calls).toEqual([[RUN.sessionId, RUN.runId, "a", A], [RUN.sessionId, RUN.runId, JOB, D]])
    expect(c.shrink).toHaveBeenCalledWith(RUN.sessionId, RUN.runId, "b", B, 12)
  })

  it("gives back the claim of a job that ended, or is gone, without ever holding anything; keeps one whose job goes on", async () => {
    const OTHER_JOB = "eeeeeeee-1111-4111-8111-111111111111"
    const GONE_JOB = "ffffffff-1111-4111-8111-111111111111"
    const c = claimsAnswering(claimed())
    c.snapshot.mockResolvedValue({ version: 2, claims: [
      { claimKey: JOB, part: "broll", credits: 20, usageLogId: null, besideJob: null },
      { claimKey: OTHER_JOB, part: "broll", credits: 20, usageLogId: null, besideJob: null },
      { claimKey: GONE_JOB, part: "broll", credits: 20, usageLogId: null, besideJob: null },
    ] })
    const holds = async () => ({ logs: [], jobs: [{ id: JOB, status: "failed", usage_log_id: null, user_id: "user-1" }, { id: OTHER_JOB, status: "processing", usage_log_id: null, user_id: "user-1" }] })
    expect(await settleClaims(RUN, "user-1", { claims: c.claims, holds })).toBe(2)
    expect(c.release.mock.calls).toEqual([[RUN.sessionId, RUN.runId, JOB], [RUN.sessionId, RUN.runId, GONE_JOB]])
  })

  it("never shrinks a claim whose hold was charged in full, or one charged above it", async () => {
    const c = claimsAnswering(claimed())
    c.snapshot.mockResolvedValue({ version: 1, claims: [{ claimKey: "a", part: "choose", credits: 30, usageLogId: A, besideJob: null }, { claimKey: "b", part: "choose", credits: 30, usageLogId: B, besideJob: null }] })
    expect(await settleClaims(RUN, "user-1", { claims: c.claims, holds: async () => ({ logs: [log(A, "committed", 30, 30), log(B, "committed", 30, 45)], jobs: [] }) })).toBe(0)
    expect(c.shrink).not.toHaveBeenCalled()
  })
})

describe("the run a child job's parent belongs to", () => {
  const PARENT = "99999999-1111-4111-8111-111111111111"
  const on = { runsOn: () => true }
  const marked = { metadata: { agent_run: { session_id: RUN.sessionId, run_id: RUN.runId, app_id: RUN.appId } }, user_id: "user-1", on_behalf_of: null }
  beforeEach(() => {
    h.rows = {}
    h.once = {}
    h.reads = []
  })

  it("is the run marked on the parent's own hold, in one read", async () => {
    h.rows.usage_logs = { data: [{ metadata: { reservation_mode: "job-once" }, user_id: "user-1", on_behalf_of: null }, marked], error: null }
    expect(await parentAgentRunOf(PARENT, "user-1", on)).toEqual(RUN)
    expect(h.reads).toEqual(["usage_logs"])
  })

  it("is none for a parent whose holds are no run's, or another account's", async () => {
    h.rows.usage_logs = { data: [{ metadata: { reservation_mode: "job-once" }, user_id: "user-1", on_behalf_of: null }], error: null }
    expect(await parentAgentRunOf(PARENT, "user-1", on)).toBeNull()
    h.rows.usage_logs = { data: [{ ...marked, user_id: "someone-else" }], error: null }
    expect(await parentAgentRunOf(PARENT, "user-1", on)).toBeNull()
  })

  it("finds the marked hold of a parent with many other holds: the read is filtered on the mark, never a page of them", async () => {
    const other = (i: number) => ({ job_id: PARENT, metadata: { reservation_mode: "job-once", n: i }, user_id: "user-1", on_behalf_of: null })
    h.rows.usage_logs = { data: [...Array.from({ length: 25 }, (_, i) => other(i)), { ...marked, job_id: PARENT }], error: null }
    expect(await parentAgentRunOf(PARENT, "user-1", on)).toEqual(RUN)
  })

  it("refuses, never answers none, when the read is a full page or the marks name more than one run", async () => {
    h.rows.usage_logs = { data: Array.from({ length: 5 }, () => ({ ...marked, job_id: PARENT })), error: null }
    await expect(parentAgentRunOf(PARENT, "user-1", on)).rejects.toBeInstanceOf(AgentRunMarkError)
    const another = { ...marked, job_id: PARENT, metadata: { agent_run: { session_id: RUN.sessionId, run_id: "run_99999999-2222-4333-8444-555555555555", app_id: RUN.appId } } }
    h.rows.usage_logs = { data: [{ ...marked, job_id: PARENT }, another], error: null }
    await expect(parentAgentRunOf(PARENT, "user-1", on)).rejects.toBeInstanceOf(AgentRunMarkError)
  })

  it("reads nothing while runs are off", async () => {
    expect(await parentAgentRunOf(PARENT, "user-1", { runsOn: () => false })).toBeNull()
    expect(h.reads).toEqual([])
  })

  it("tries a failed read once more, and fails closed when it fails again", async () => {
    h.once.usage_logs = [{ data: null, error: { message: "down" } }]
    h.rows.usage_logs = { data: [marked], error: null }
    expect(await parentAgentRunOf(PARENT, "user-1", on)).toEqual(RUN)
    expect(h.reads).toEqual(["usage_logs", "usage_logs"])
    h.rows.usage_logs = { data: null, error: { message: "down" } }
    await expect(parentAgentRunOf(PARENT, "user-1", on)).rejects.toBeInstanceOf(AgentRunMarkError)
  })
})
