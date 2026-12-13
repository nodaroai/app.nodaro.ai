// What an agent-started run really charged, read from the holds this server bound to it (run-settle.ts), and when
// the part of its debit it did not use is given back: only once it ended, every job of it ended and every hold of it
// settled; never on a charge that cannot be read.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../../../../lib/supabase.js", () => ({ supabase: { from: vi.fn(() => { throw new Error("no database in this test") }) } }))

const { forgetSettleAttempts, runChargeRead, settleEndedRun, settleEndedRuns, RETRY_AFTER_MS } = await import("../run-settle.js")
const { sideClaimKey } = await import("../run-claims.js")
type Deps = NonNullable<Parameters<typeof runChargeRead>[3]>
type RunStoreLike = Parameters<typeof settleEndedRun>[0]

const SID = `eas_${"a".repeat(32)}`
const RID = "run_11111111-2222-4333-8444-555555555555"
const JOB_A = "aaaaaaaa-1111-4111-8111-111111111111"
const JOB_B = "bbbbbbbb-1111-4111-8111-111111111111"
const LOG_A = "aaaaaaaa-2222-4222-8222-222222222222"
const LOG_B = "bbbbbbbb-2222-4222-8222-222222222222"
const LOG_S = "cccccccc-2222-4222-8222-222222222222"

const log = (id: string, status: string, used: number, charged: number | null, over: Record<string, unknown> = {}) => ({
  id, job_id: null as string | null, status: status as string | null, credits_used: used, credits_charged: charged, user_id: "user-1", on_behalf_of: null, reservation_mode: null as string | null, ...over,
})
const job = (id: string, status: string, usageLogId: string | null = null) => ({ id, status, usage_log_id: usageLogId, user_id: "user-1" })

type Claim = { claimKey: string; part: string; credits: number; usageLogId: string | null; besideJob?: string | null }
function claimsWith(claims: Claim[], version = 4): Deps["claims"] {
  const snapshot = vi.fn(async () => ({ version, claims: claims.map((c) => ({ besideJob: null, ...c })) }))
  return () => ({ snapshot }) as never
}

const CLAIMS: Claim[] = [
  { claimKey: JOB_A, part: "read", credits: 30, usageLogId: LOG_A },
  { claimKey: JOB_B, part: "broll", credits: 50, usageLogId: LOG_B },
  // A side hold of A: its usage log carries NO job (as the side-hold reservation writes it).
  { claimKey: "s-side", part: "read", credits: 5, usageLogId: LOG_S, besideJob: JOB_A },
]
const NO_STEPS: Deps["steps"] = async () => ({ credits: 0, settled: true })

describe("what a run charged", () => {
  const holdsA = log(LOG_A, "committed", 30, 12, { job_id: JOB_A })
  const holdsB = log(LOG_B, "refunded", 50, 0, { job_id: JOB_B })
  const sideA = log(LOG_S, "committed", 5, 3, { reservation_mode: "side" })
  const ended = [job(JOB_A, "completed", LOG_A), job(JOB_B, "failed", LOG_B)]

  it("counts each claim's own hold once (a side hold included), from the logs the server named, and is settled once all of it settled and every job ended", async () => {
    const holds = vi.fn(async () => ({ logs: [holdsA, holdsB, sideA], jobs: ended }))
    const steps = vi.fn(NO_STEPS)
    expect(await runChargeRead("user-1", SID, RID, { claims: claimsWith(CLAIMS), holds, steps })).toEqual({ credits: 15, settled: true, version: 4 })
    // Read from the claims (the server's own record), never job ids someone names.
    expect(holds).toHaveBeenCalledWith("user-1", [LOG_A, LOG_B, LOG_S], [JOB_A, JOB_B])
    // The steps walked are the claimed jobs', and what was claimed is never counted again there.
    expect(steps.mock.calls[0]![1].map((j: { id: string }) => j.id)).toEqual([JOB_A, JOB_B])
    expect([...steps.mock.calls[0]![2]]).toEqual([JOB_A, JOB_B])
  })

  it("adds what the steps nobody claimed charged, once", async () => {
    const read = await runChargeRead("user-1", SID, RID, { claims: claimsWith(CLAIMS), holds: async () => ({ logs: [holdsA, holdsB, sideA], jobs: ended }), steps: async () => ({ credits: 4, settled: true }) })
    expect(read).toEqual({ credits: 19, settled: true, version: 4 })
  })

  it("is not settled while a hold or side hold is still open, a named hold is not found, a step is not settled, or a job is still going", async () => {
    const cases: Array<{ logs: ReturnType<typeof log>[]; jobs?: ReturnType<typeof job>[]; steps?: Deps["steps"] }> = [
      { logs: [holdsA, { ...holdsB, status: "reserved", credits_charged: null }, sideA] },
      { logs: [holdsA, holdsB, { ...sideA, status: "reserved", credits_charged: null }] },
      { logs: [holdsA, sideA] },
      { logs: [holdsA, holdsB, { ...sideA, status: null }] },
      { logs: [holdsA, holdsB, sideA], steps: async () => ({ credits: 0, settled: false }) },
      { logs: [holdsA, holdsB, sideA], jobs: [job(JOB_A, "processing", LOG_A), job(JOB_B, "failed", LOG_B)] },
    ]
    for (const { logs, jobs = ended, steps = NO_STEPS } of cases) {
      expect(await runChargeRead("user-1", SID, RID, { claims: claimsWith(CLAIMS), holds: async () => ({ logs, jobs }), steps })).toMatchObject({ settled: false })
    }
  })

  it("finds the hold of a claim whose request died before it was named: a job's own through its job, a side hold through its job and key", async () => {
    const claims = claimsWith([
      { claimKey: JOB_A, part: "read", credits: 30, usageLogId: null },
      { claimKey: sideClaimKey(JOB_A, "take:1"), part: "read", credits: 5, usageLogId: null, besideJob: JOB_A },
    ])
    const sideHolds = vi.fn(async () => [{ jobId: JOB_A, usageLogId: LOG_S, holdKey: "take:1", log: { status: "committed", credits_used: 5, credits_charged: 2 } }])
    expect(await runChargeRead("user-1", SID, RID, { claims, holds: async () => ({ logs: [holdsA], jobs: [job(JOB_A, "completed", LOG_A)] }), sideHolds, steps: NO_STEPS })).toEqual({ credits: 14, settled: true, version: 4 })
    expect(sideHolds).toHaveBeenCalledWith("user-1", [JOB_A])
    // A job that names its hold, but the hold is not found: not known.
    expect(await runChargeRead("user-1", SID, RID, { claims, holds: async () => ({ logs: [], jobs: [job(JOB_A, "completed", LOG_A)] }), sideHolds, steps: NO_STEPS })).toMatchObject({ settled: false })
  })

  it("counts a claim whose job ended without ever holding anything as nothing charged, and one still under way as not known", async () => {
    const claims = claimsWith([
      { claimKey: JOB_A, part: "read", credits: 30, usageLogId: null },
      { claimKey: sideClaimKey(JOB_A, "take:2"), part: "read", credits: 5, usageLogId: null, besideJob: JOB_A },
    ])
    const none = { holds: async () => ({ logs: [], jobs: [job(JOB_A, "failed")] }), sideHolds: async () => [], steps: NO_STEPS }
    expect(await runChargeRead("user-1", SID, RID, { claims, ...none })).toMatchObject({ credits: 0, settled: true })
    expect(await runChargeRead("user-1", SID, RID, { claims, ...none, holds: async () => ({ logs: [], jobs: [job(JOB_A, "pending")] }) })).toMatchObject({ settled: false })
  })

  it("counts a step the server claimed for the run (a child of one of its jobs) once, as its own claim", async () => {
    const CHILD = "dddddddd-1111-4111-8111-111111111111"
    const LOG_C = "dddddddd-2222-4222-8222-222222222222"
    const claims = claimsWith([...CLAIMS, { claimKey: CHILD, part: "read", credits: 10, usageLogId: LOG_C, besideJob: JOB_A }])
    const read = await runChargeRead("user-1", SID, RID, {
      claims,
      holds: async () => ({ logs: [holdsA, holdsB, sideA, log(LOG_C, "committed", 10, 7, { job_id: CHILD })], jobs: [...ended, { ...job(CHILD, "completed", LOG_C), parent_job_id: JOB_A }] }),
      steps: async (_u, _jobs, claimed) => {
        // The child is claimed: never counted again as a step.
        expect(claimed.has(CHILD)).toBe(true)
        return { credits: 0, settled: true }
      },
    })
    expect(read).toEqual({ credits: 22, settled: true, version: 4 })
  })

  it("is null, never a guess, when any read it depends on fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const ok = { holds: async () => ({ logs: [holdsA, holdsB, sideA], jobs: ended }), steps: NO_STEPS }
    const down = async () => { throw new Error("down") }
    expect(await runChargeRead("user-1", SID, RID, { claims: claimsWith(CLAIMS), ...ok, holds: down })).toBeNull()
    expect(await runChargeRead("user-1", SID, RID, { claims: claimsWith(CLAIMS), ...ok, steps: down })).toBeNull()
    const unnamedSide = claimsWith([{ claimKey: "s-x", part: "read", credits: 5, usageLogId: null, besideJob: JOB_A }])
    expect(await runChargeRead("user-1", SID, RID, { claims: unnamedSide, ...ok, sideHolds: down })).toBeNull()
    expect(await runChargeRead("user-1", SID, RID, { claims: () => ({ snapshot: down }) as never, ...ok })).toBeNull()
  })
})

describe("giving back what an ended run did not use", () => {
  const settle = vi.fn(async () => ({ state: "given_back" as const, back: 50 }))
  const runOf = vi.fn()
  const runIdsOf = vi.fn(async () => [RID, "run_22222222-2222-4333-8444-555555555555"])
  const runs = { runOf, settle, runIdsOf } as unknown as RunStoreLike

  beforeEach(() => {
    settle.mockClear()
    runOf.mockReset()
    forgetSettleAttempts()
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  it("settles an ended run at what its holds charged, at the claims' version they were read at", async () => {
    runOf.mockResolvedValue({ state: "done", settled: null })
    const read = vi.fn(async () => ({ credits: 30, settled: true, version: 4 }))
    expect(await settleEndedRun(runs, read, "user-1", SID, RID)).toEqual({ state: "given_back", back: 50 })
    expect(read).toHaveBeenCalledWith("user-1", SID, RID)
    expect(settle).toHaveBeenCalledWith(SID, RID, 30, 4)
  })

  it("asks nothing of the store for a run going on, one settled already, or one whose charge is not all known or cannot be read", async () => {
    const cases: Array<[unknown, { credits: number; settled: boolean; version: number } | null]> = [
      [{ state: "working", settled: null }, { credits: 0, settled: true, version: 1 }],
      [{ state: "done", settled: { charged: 30 } }, { credits: 0, settled: true, version: 1 }],
      [{ state: "stopped", settled: null }, { credits: 10, settled: false, version: 1 }],
      [{ state: "interrupted", settled: null }, null],
      [null, { credits: 0, settled: true, version: 1 }],
    ]
    for (const [run, charge] of cases) {
      runOf.mockResolvedValue(run)
      expect(await settleEndedRun(runs, async () => charge, "user-1", SID, RID)).toBeNull()
    }
    expect(settle).not.toHaveBeenCalled()
  })

  it("never throws: a store that fails gives nothing back", async () => {
    runOf.mockRejectedValue(new Error("down"))
    expect(await settleEndedRun(runs, async () => ({ credits: 0, settled: true, version: 1 }), "user-1", SID, RID)).toBeNull()
  })

  it("settles every ended run of the session (its next quote or start)", async () => {
    runOf.mockResolvedValue({ state: "declined", settled: null })
    await settleEndedRuns(runs, async () => ({ credits: 0, settled: true, version: 0 }), "user-1", SID)
    expect(settle.mock.calls.map((call) => (call as unknown[])[1])).toEqual([RID, "run_22222222-2222-4333-8444-555555555555"])
  })

  it("reads an ended run whose charge is not settled yet again at most once per interval there, and again after it: never skipped for good", async () => {
    runOf.mockResolvedValue({ state: "done", settled: null })
    const read = vi.fn(async () => ({ credits: 10, settled: false, version: 1 }))
    let now = 1_000_000
    await settleEndedRuns(runs, read, "user-1", SID, () => now)
    expect(read).toHaveBeenCalledTimes(2)
    now += RETRY_AFTER_MS - 1
    await settleEndedRuns(runs, read, "user-1", SID, () => now)
    expect(read).toHaveBeenCalledTimes(2)
    now += 1
    read.mockResolvedValue({ credits: 10, settled: true, version: 1 })
    await settleEndedRuns(runs, read, "user-1", SID, () => now)
    expect(read).toHaveBeenCalledTimes(4)
    expect(settle).toHaveBeenCalledTimes(2)
    // The panel's end report and the agent's read always read it.
    await settleEndedRun(runs, read, "user-1", SID, RID)
    expect(read).toHaveBeenCalledTimes(5)
  })

  it("settles from what the caller read already, reading nothing twice", async () => {
    const read = vi.fn()
    expect(await settleEndedRun(runs, read, "user-1", SID, RID, { run: { state: "stopped", settled: null } as never, charge: { credits: 3, settled: true, version: 2 } })).toEqual({ state: "given_back", back: 50 })
    expect(read).not.toHaveBeenCalled()
    expect(runOf).not.toHaveBeenCalled()
    expect(settle).toHaveBeenCalledWith(SID, RID, 3, 2)
  })
})
