// The steps of an agent-started run's jobs that nobody claimed (run-settle.ts): each one's own hold and its side holds
// count once, a step still going or a hold still open leaves the run unsettled, and a read that fails (the step walk,
// a step's state, its hold, its side holds) leaves the charge unread: nothing is given back.
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  steps: new Map<string, Array<{ id: string; parent_job_id: string | null; usage_log_id: string | null; credits: number | null }>>(),
  incomplete: new Set<string>(),
  statuses: [] as Array<{ id: string; status: string | null }>,
  logs: [] as Array<Record<string, unknown>>,
  sides: [] as Array<{ jobId: string; usageLogId: string; holdKey: string | null; log: Record<string, unknown> | null }>,
  fail: null as null | "jobs" | "usage_logs" | "sides",
  roots: [] as unknown[],
}))

vi.mock("../../../../lib/job-run-steps.js", () => ({
  runStepsOf: vi.fn(async (roots: unknown[]) => {
    h.roots = roots
    return { steps: h.steps, incomplete: h.incomplete }
  }),
}))
vi.mock("../../../../lib/job-step-charge.js", () => ({
  sideHoldsOfJobsOrThrow: vi.fn(async () => {
    if (h.fail === "sides") throw new Error("down")
    return h.sides
  }),
}))
vi.mock("../../../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      q.select = () => q
      q.eq = () => q
      q.in = async () => {
        if (h.fail === table) return { data: null, error: { message: "down" } }
        return { data: table === "jobs" ? h.statuses : h.logs, error: null }
      }
      return q
    },
  },
}))

const { runChargeRead } = await import("../run-settle.js")
type Deps = NonNullable<Parameters<typeof runChargeRead>[3]>

const SID = `eas_${"a".repeat(32)}`
const RID = "run_11111111-2222-4333-8444-555555555555"
const JOB = "aaaaaaaa-1111-4111-8111-111111111111"
const LOG = "aaaaaaaa-2222-4222-8222-222222222222"
const STEP = "bbbbbbbb-1111-4111-8111-111111111111"
const STEP_LOG = "bbbbbbbb-2222-4222-8222-222222222222"
const CLAIMED_STEP = "cccccccc-1111-4111-8111-111111111111"

const own = { id: LOG, job_id: JOB, status: "committed", credits_used: 30, credits_charged: 20, user_id: "user-1", on_behalf_of: null }
const deps = (): Deps => ({
  claims: () => ({ snapshot: async () => ({ version: 2, claims: [{ claimKey: JOB, part: "pack", credits: 30, usageLogId: LOG, besideJob: null }] }) }) as never,
  holds: async () => ({ logs: [own], jobs: [{ id: JOB, status: "completed", usage_log_id: LOG, user_id: "user-1", input_data: null }] }),
})

beforeEach(() => {
  h.steps = new Map([[JOB, [{ id: STEP, parent_job_id: JOB, usage_log_id: STEP_LOG, credits: 8 }, { id: CLAIMED_STEP, parent_job_id: JOB, usage_log_id: null, credits: 0 }]]])
  h.incomplete = new Set()
  h.statuses = [{ id: STEP, status: "completed" }]
  h.logs = [{ id: STEP_LOG, job_id: STEP, status: "committed", credits_used: 8, credits_charged: 6, user_id: "user-1", on_behalf_of: null }]
  h.sides = [{ jobId: STEP, usageLogId: "side-1", holdKey: "take:1", log: { status: "committed", credits_used: 2, credits_charged: 1 } }]
  h.fail = null
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("the steps of a run's jobs that nobody claimed", () => {
  it("count their own holds and their side holds once, beside the claims", async () => {
    // CLAIMED_STEP is not among the run's claims here, but has no hold: it adds nothing either way.
    h.statuses.push({ id: CLAIMED_STEP, status: "completed" })
    expect(await runChargeRead("user-1", SID, RID, deps())).toEqual({ credits: 27, settled: true, version: 2 })
    expect(h.roots).toEqual([{ id: JOB, owner: "user-1" }])
  })

  it("leave the run unsettled while a step is still going, its hold or a side hold is still open, its hold is not found, or a step could not be walked", async () => {
    const cases: Array<() => void> = [
      () => (h.statuses = [{ id: STEP, status: "processing" }, { id: CLAIMED_STEP, status: "completed" }]),
      () => (h.logs = [{ ...h.logs[0], status: "reserved", credits_charged: null }]),
      () => (h.logs = []),
      () => (h.sides = [{ ...h.sides[0]!, log: { status: "reserved", credits_used: 2, credits_charged: null } }]),
      () => (h.incomplete = new Set([JOB])),
    ]
    for (const change of cases) {
      h.statuses = [{ id: STEP, status: "completed" }, { id: CLAIMED_STEP, status: "completed" }]
      h.logs = [{ id: STEP_LOG, job_id: STEP, status: "committed", credits_used: 8, credits_charged: 6, user_id: "user-1", on_behalf_of: null }]
      h.sides = [{ jobId: STEP, usageLogId: "side-1", holdKey: "take:1", log: { status: "committed", credits_used: 2, credits_charged: 1 } }]
      h.incomplete = new Set()
      change()
      expect(await runChargeRead("user-1", SID, RID, deps())).toMatchObject({ settled: false })
    }
  })

  it("leave the charge unread when a step's state, its hold or its side holds cannot be read: nothing is given back", async () => {
    for (const fail of ["jobs", "usage_logs", "sides"] as const) {
      h.fail = fail
      expect(await runChargeRead("user-1", SID, RID, deps()), fail).toBeNull()
    }
  })
})
