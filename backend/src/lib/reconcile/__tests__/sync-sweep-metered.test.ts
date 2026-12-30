// @test-units-by-name names no node type: it commits and refunds usage logs through CreditsService
/**
 * The C3 sweep and a stale METERED LLM job ("a metered call is never left
 * free"): R59 — a billed job is settled at its ACTUAL from what its row
 * recorded (the hold whole only at the D10 cap or when the row's spend cannot
 * be priced); R60 — a job whose call started with nothing billed recorded
 * keeps its hold to the cap, never refunded; everything else is refunded
 * exactly as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const LOG = "22222222-2222-4222-8222-222222222222"
const JOB = "11111111-1111-4111-8111-111111111111"

const h = vi.hoisted(() => {
  const state = {
    logs: [] as Array<Record<string, unknown>>,
    logsError: null as { message: string } | null,
    /** Fail only the next N reads of the job's reserved logs. */
    logsErrorReads: 0,
    /** Throw (not answer an error) on the next read of the job's reserved logs. */
    logsThrow: false,
    job: null as Record<string, unknown> | null,
    jobError: null as { message: string } | null,
    /** usage_logs.status answered to the cap's confirmation read. */
    logStatus: "reserved" as string,
    logCharged: null as number | null,
    jobUpdates: [] as Array<Record<string, unknown>>,
    reports: [] as Array<Record<string, unknown>>,
    /** Logs a commit settled — no longer `reserved`. */
    committed: new Set<string>(),
    /** Every jobs-row write's status CAS (`.in("status", …)`), in order. */
    jobStatusCas: [] as unknown[][],
    /** The error every jobs-row write answers (B: the billed-marker write's own error is checked). */
    jobUpdateError: null as { message: string } | null,
    /** The terminal flip finds no live row (another writer, or another sweep, finished the job first). */
    flipMisses: false,
    /** The `metered_sweep_return_unknown_cost` app setting's row: stored `true` (on), or none (off, the default). */
    settingOn: false,
  }
  const chain = (table: string) => {
    const c: Record<string, unknown> = {}
    let updating: Record<string, unknown> | null = null
    for (const m of ["select", "eq", "in", "neq", "limit", "is", "or"]) c[m] = vi.fn(() => c)
    c.in = vi.fn((col: string, vals: unknown[]) => {
      if (table === "jobs" && updating && col === "status") state.jobStatusCas.push(vals)
      return c
    })
    c.update = vi.fn((v: Record<string, unknown>) => {
      updating = v
      if (table === "jobs") state.jobUpdates.push(v)
      return c
    })
    c.maybeSingle = vi.fn(async () =>
      table === "jobs"
        ? { data: state.job, error: state.jobError }
        : table === "usage_logs"
          ? { data: { status: state.logStatus, credits_charged: state.logCharged }, error: null }
          : { data: null, error: null },
    )
    c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      if (table === "usage_logs" && !updating && state.logsThrow) {
        state.logsThrow = false
        return Promise.reject(new Error("socket hang up")).then(resolve, reject)
      }
      if (table === "usage_logs" && !updating && state.logsErrorReads > 0) {
        state.logsErrorReads--
        return Promise.resolve({ data: null, error: { message: "timeout" } }).then(resolve, reject)
      }
      return Promise.resolve(
        updating && table === "jobs" && (updating as { status?: unknown }).status === "failed"
          ? { data: state.flipMisses ? [] : [{ id: JOB }], error: null }
          : updating && table === "jobs" && state.jobUpdateError
            ? { data: null, error: state.jobUpdateError }
          : table === "app_settings" && !updating
            ? { data: state.settingOn ? [{ key: "metered_sweep_return_unknown_cost", value: true }] : [], error: null }
          : table === "usage_logs" && !updating
            ? { data: state.logsError ? null : state.logs.filter((l) => !state.committed.has(String(l.id))), error: state.logsError }
            : { data: null, error: null },
      ).then(resolve, reject)
    }
    return c
  }
  return { state, from: vi.fn((t: string) => chain(t)) }
})

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: h.from, rpc: vi.fn() } }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn(async (r: Record<string, unknown>) => (h.state.reports.push(r), true)) }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../config.js")>()),
  hasCredits: () => true,
}))

const { CreditsService } = await import("../../../ee/billing/credits.js")
const { SWEPT_JOB_MESSAGE, SWEPT_SETTLED_JOB_MESSAGE, sweepStaleSyncJob } = await import("../sync-sweep.js")
const { invalidateSettingsCache } = await import("../../app-settings.js")

const job = {
  id: JOB,
  provider_kind: "anthropic-sync" as string | null,
  reconcile_attempts: 0,
  reconcile_last_error: null as string | null,
  provider_call_started_at: "2026-10-20T10:00:00Z" as string | null,
  finalize_claimed_at: null as string | null,
}

const outerJob = job

/**
 * The setting-off blocks run over both kinds a streamed call can carry: a row
 * the stream heartbeat watched gets exactly today's rules while the setting is
 * off, like every other row.
 */
const OFF_KINDS = ["anthropic-sync", "anthropic-sync-heartbeat"] as const

/** The live sweep's mark for a call that started with no cost recorded. */
const COST_UNKNOWN = "metered_settle_retry:cost-unknown: confirmed metered + call started (cost unknown)"

beforeEach(() => {
  vi.restoreAllMocks()
  h.state.logs = []
  h.state.logsError = null
  h.state.job = null
  h.state.jobError = null
  h.state.logStatus = "reserved"
  h.state.logCharged = null
  h.state.logsErrorReads = 0
  h.state.logsThrow = false
  h.state.jobUpdates = []
  h.state.reports = []
  h.state.committed = new Set()
  h.state.jobStatusCas = []
  h.state.jobUpdateError = null
  h.state.flipMisses = false
  // Off, its default: the first describe below is today's sweep, unchanged.
  h.state.settingOn = false
  invalidateSettingsCache()
})

// Whatever the sweep reports, it reports under its own name: the one an admin looks for it by
// (an overrun nothing could collect is the commit's record, under the commit's name).
afterEach(() => {
  for (const { kind, node } of h.state.reports) {
    expect({ kind, node }).toEqual({ kind, node: kind === "metered-uncollected-overrun" ? "llm-billing" : "llm-billing-sweep" })
  }
})

// With `metered_sweep_return_unknown_cost` OFF (its default, set in the beforeEach
// above), every expectation of this block is today's sweep, written before the
// setting existed and left as it was: off is today, in every case below.
describe.each(OFF_KINDS)("sweepStaleSyncJob — metered LLM holds (R59 / R60 / D10), a row of kind %s", (kind) => {
  const job = { ...outerJob, provider_kind: kind as string | null }
  const failedWrites = () => h.state.jobUpdates.filter((u) => u.status === "failed")
  const attemptBumps = () => h.state.jobUpdates.filter((u) => u.reconcile_attempts !== undefined && u.status === undefined)

  it("R59: metered + billed → settled at its ACTUAL from the row (not the hold), before the terminal flip, never refunded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 1 } }
    let failedBeforeCommit = false
    const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => {
      failedBeforeCommit = h.state.jobUpdates.some((u) => u.status === "failed")
      h.state.committed.add(id)
      return { charged: actual as number, collectedOverHold: 0, shortfall: 0 }
    })
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob(job)
    // committed BEFORE the terminal flip (a failed commit must leave the job sweepable)
    expect(failedBeforeCommit).toBe(false)
    // $0.048 at 0 % markup = 24 credits (CREDIT_BASE_USD 0.002) — the actual, not the 368 hold.
    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledWith(LOG, 24, { collectOverHold: true })
    expect(refund).not.toHaveBeenCalled()
    expect(h.state.jobUpdates).toEqual(expect.arrayContaining([expect.objectContaining({ status: "failed" }), expect.objectContaining({ credits_actual: 24 })]))
    // Charged, never refunded: the person is not told its credits came back.
    expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
  })

  it("R59 + D1: an actual ABOVE the hold is charged at the actual (the metered commit collects the overrun)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 10 }]
    h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 2 } }
    const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => (h.state.committed.add(id), { charged: actual as number, collectedOverHold: 14, shortfall: 0 }))
    await sweepStaleSyncJob(job)
    expect(commit).toHaveBeenCalledWith(LOG, 24, { collectOverHold: true })
  })

  it("R59: a settle at the actual that is not confirmed → retried (billed marker, attempts bumped), never refunded or failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 1 } }
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
    expect(failedWrites()).toEqual([])
    expect(refund).not.toHaveBeenCalled()
    expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 2, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:billed: /) })])
  })

  it("R60: a call that STARTED (stamped, no pre-call marker) with nothing billed recorded keeps its hold — retried, never refunded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: null, llm_billing: null, provider_call_started_at: "2026-10-20T10:00:00Z" }
    const commit = vi.spyOn(CreditsService, "commitCredits")
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
    expect(commit).not.toHaveBeenCalled()
    expect(refund).not.toHaveBeenCalled()
    expect(failedWrites()).toEqual([])
    expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 2, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:billed: /) })])
  })

  it("R60: …and at the D10 cap that hold is charged whole (plain commit, confirmed), the job failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: null, llm_billing: null, provider_call_started_at: "2026-10-20T10:00:00Z" }
    const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, _actual, opts) => {
      if (opts?.collectOverHold) return undefined
      h.state.logStatus = "committed"
      h.state.logCharged = 368
      h.state.committed.add(id)
      return undefined
    })
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(commit).toHaveBeenLastCalledWith(LOG, 368)
    expect(refund).not.toHaveBeenCalled()
    expect(failedWrites()).toHaveLength(1)
    expect(failedWrites()[0]!.error_message).toBe(SWEPT_SETTLED_JOB_MESSAGE)
    expect(h.state.reports).toEqual([expect.objectContaining({ kind: "metered-hold-charged-at-cap", jobId: JOB })])
  })

  it("R60: a stamp still carrying the worker's PRE-CALL marker (nothing sent) → refunded as before", async () => {
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: null, llm_billing: { preCall: true, chargeId: "llm-chat:claude-fable-5" }, provider_call_started_at: "2026-10-20T10:00:00Z" }
    const commit = vi.spyOn(CreditsService, "commitCredits")
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob(job)
    expect(commit).not.toHaveBeenCalled()
    expect(refund).toHaveBeenCalledWith(LOG)
    // Refunded: the person is told its credits came back.
    expect(h.state.jobUpdates.filter((u) => u.status === "failed")).toEqual([expect.objectContaining({ error_message: SWEPT_JOB_MESSAGE })])
  })

  it("C: an earlier tick's billed confirmation is consulted BEFORE answering not-metered — a row that now reads unbilled is never refunded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: null, llm_billing: null }
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 2, reconcile_last_error: "metered_settle_retry:billed: confirmed metered + billed" })
    expect(refund).not.toHaveBeenCalled()
    expect(failedWrites()).toEqual([])
  })

  it("B: the billed-marker write's returned error is checked and logged", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 1 } }
    h.state.jobUpdateError = { message: "permission denied" }
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
    expect(err.mock.calls.some((c) => String(c[0]).includes("could not persist the billed marker") && String(c[0]).includes("permission denied"))).toBe(true)
  })

  it("metered + billed by ledger only (an uncomputable cost) → committed too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:gemini-4-argon", credits_used: 50 }]
    h.state.job = { provider_cost: null, llm_billing: { costUsd: null, source: "uncomputable", calls: 1 } }
    const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 50, collectedOverHold: 0, shortfall: 0 }))
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob(job)
    expect(commit).toHaveBeenCalledWith(LOG, 50, { collectOverHold: true })
    expect(refund).not.toHaveBeenCalled()
  })

  it("R38: run for a CANCELLED row (the cancelled-hold sweep), its billed marker and attempts bump touch `cancelled` — the counter advances", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048 }
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    const { settleSweptMeteredLlmJob } = await import("../../llm-billing.js")
    expect(await settleSweptMeteredLlmJob({ id: JOB, reconcile_attempts: 1 }, { statuses: ["cancelled"] })).toBe("retry")
    expect(h.state.jobStatusCas.length).toBeGreaterThanOrEqual(2) // the billed marker, then the bump
    for (const cas of h.state.jobStatusCas) expect(cas).toEqual(["cancelled"])
    expect(h.state.jobUpdates.filter((u) => u.status !== undefined)).toEqual([]) // never flipped
  })

  it("the live sweep's own writes keep CAS-ing on the live statuses", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048 }
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
    expect(h.state.jobStatusCas.length).toBeGreaterThanOrEqual(2)
    for (const cas of h.state.jobStatusCas) expect(cas).not.toContain("cancelled")
  })

  it("metered + billed, no receipt → the job stays sweepable with attempts bumped; nothing failed or refunded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
    expect(failedWrites()).toEqual([])
    expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 2 })])
    expect(refund).not.toHaveBeenCalled()
  })

  it("D10: at the cap the hold is charged through the plain commit, confirmed, and the job failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (_id, _actual, opts) => {
      if (opts?.collectOverHold) return undefined
      h.state.logStatus = "committed"
      h.state.logCharged = 368
      h.state.committed.add(_id)
      return undefined
    })
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(commit).toHaveBeenCalledWith(LOG, 368, { collectOverHold: true })
    expect(commit).toHaveBeenLastCalledWith(LOG, 368)
    expect(failedWrites()).toHaveLength(1)
    expect(refund).not.toHaveBeenCalled()
    expect(h.state.jobUpdates).toEqual(expect.arrayContaining([{ credits_actual: 368 }]))
    expect(h.state.reports).toEqual([expect.objectContaining({ kind: "metered-hold-charged-at-cap", jobId: JOB })])
  })

  it("D10: a plain commit at the cap that cannot be confirmed keeps the job sweepable and alerts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(failedWrites()).toEqual([])
    expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 5 })])
    expect(refund).not.toHaveBeenCalled()
    expect(h.state.reports).toEqual([expect.objectContaining({ kind: "metered-hold-unsettled-at-cap" })])
  })

  it("a transient read error on the job's logs or its row → retry next tick, never a refund", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const commit = vi.spyOn(CreditsService, "commitCredits")
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    h.state.logsError = { message: "timeout" }
    await sweepStaleSyncJob(job)
    h.state.logsError = null
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.jobError = { message: "timeout" }
    await sweepStaleSyncJob(job)
    expect(failedWrites()).toEqual([])
    expect(attemptBumps()).toHaveLength(2)
    expect(commit).not.toHaveBeenCalled()
    expect(refund).not.toHaveBeenCalled()
  })

  it("a throw inside the metered settle → retry, never a refund", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    vi.spyOn(CreditsService, "commitCredits").mockRejectedValue(new Error("rpc down"))
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob(job)
    expect(failedWrites()).toEqual([])
    expect(refund).not.toHaveBeenCalled()
    // the throw counts toward the cap
    expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 1 })])
  })

  it("a throw before classification (in the shim) still bumps the counter", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logsThrow = true
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 2 })
    expect(failedWrites()).toEqual([])
    expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 3 })])
    expect(refund).not.toHaveBeenCalled()
  })

  it("at the cap, a job never confirmed metered + billed falls back to today's fail + refund", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:premium", credits_used: 6 }]
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    // the classifying read fails; the refund's own read then succeeds
    h.state.logsErrorReads = 1
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(failedWrites()).toHaveLength(1)
    expect(refund).toHaveBeenCalledWith(LOG)
    expect(attemptBumps()).toEqual([])
  })

  it("at the cap, a jobs read that keeps failing on a metered job also falls back to fail + refund", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.jobError = { message: "timeout" }
    const commit = vi.spyOn(CreditsService, "commitCredits")
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(commit).not.toHaveBeenCalled()
    expect(failedWrites()).toHaveLength(1)
    expect(refund).toHaveBeenCalledWith(LOG)
  })

  it("at the cap, a log another writer settled is not reported or re-written as our charge", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    // the route's late settle won the CAS: the log is committed at 27 before our plain commit
    vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, _actual, opts) => {
      if (opts?.collectOverHold) {
        h.state.logStatus = "committed"
        h.state.logCharged = 27
        h.state.committed.add(id)
      }
      return undefined
    })
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(h.state.reports).toEqual([])
    expect(h.state.jobUpdates.some((u) => "credits_actual" in u)).toBe(false)
    expect(failedWrites()).toHaveLength(1)
    expect(refund).not.toHaveBeenCalled()
  })

  it("at the cap, a metered commit that keeps THROWING still reaches D10 — charged, never refunded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, _actual, opts) => {
      if (opts?.collectOverHold) throw new Error("rpc down")
      h.state.logStatus = "committed"
      h.state.logCharged = 368
      h.state.committed.add(id)
      return undefined
    })
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(h.state.reports).toEqual([expect.objectContaining({ kind: "metered-hold-charged-at-cap" })])
    expect(failedWrites()).toHaveLength(1)
    expect(refund).not.toHaveBeenCalled()
  })

  it("at the cap, an unreadable hold whose log another writer already settled is not claimed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: null }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    // the route already settled it (committed at 27); our plain commit then changes nothing
    h.state.logStatus = "committed"
    h.state.logCharged = 27
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(h.state.reports).toEqual([])
    expect(h.state.jobUpdates.some((u) => "credits_actual" in u)).toBe(false)
  })

  it("at the cap, a plain commit that lands at another figure is not claimed as ours", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, _actual, opts) => {
      if (!opts?.collectOverHold) {
        // someone else's commit (at 27) landed between our read and our commit
        h.state.logStatus = "committed"
        h.state.logCharged = 27
        h.state.committed.add(id)
      }
      return undefined
    })
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(h.state.reports).toEqual([])
    expect(h.state.jobUpdates.some((u) => "credits_actual" in u)).toBe(false)
    expect(failedWrites()).toHaveLength(1)
  })

  it("metered + NOT billed → refunded exactly as before", async () => {
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: null, output_data: {} }
    const commit = vi.spyOn(CreditsService, "commitCredits")
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob(job)
    expect(commit).not.toHaveBeenCalled()
    expect(refund).toHaveBeenCalledWith(LOG)
  })

  it("non-metered (a tier id), even with a provider cost → refunded, unchanged", async () => {
    h.state.logs = [{ id: LOG, action: "llm-chat:premium", credits_used: 6 }]
    h.state.job = { provider_cost: 0.05, llm_billing: { calls: 1 } }
    const commit = vi.spyOn(CreditsService, "commitCredits")
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob(job)
    expect(commit).not.toHaveBeenCalled()
    expect(refund).toHaveBeenCalledWith(LOG)
  })

  const BILLED = "metered_settle_retry:billed: confirmed metered + billed"
  const markerOf = (u: Record<string, unknown>) => u.reconcile_last_error as string | undefined

  it("our own TS-fallback commit at the cap (credits_charged left NULL) is still OUR charge", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, _actual, opts) => {
      if (opts?.collectOverHold) return undefined
      // an older fallback: status flipped, credits_charged never written
      h.state.logStatus = "committed"
      h.state.logCharged = null
      h.state.committed.add(id)
      return undefined
    })
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
    expect(h.state.reports).toEqual([expect.objectContaining({ kind: "metered-hold-charged-at-cap" })])
    expect(h.state.jobUpdates).toEqual(expect.arrayContaining([{ credits_actual: 368 }]))
    expect(failedWrites()).toHaveLength(1)
  })

  it("the billed confirmation is PERSISTED: confirmed on ticks 1-4, a read error on tick 5 never refunds", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    let marker: string | null = null
    for (let attempts = 0; attempts < 4; attempts++) {
      h.state.jobUpdates = []
      await sweepStaleSyncJob({ ...job, reconcile_attempts: attempts, reconcile_last_error: marker })
      const written = h.state.jobUpdates.map(markerOf).filter((m): m is string => typeof m === "string")
      marker = written[written.length - 1] ?? marker
      expect(marker?.startsWith("metered_settle_retry:billed: ")).toBe(true)
    }
    // tick 5 (the cap): every read fails
    h.state.jobUpdates = []
    h.state.logsError = { message: "timeout" }
    h.state.jobError = { message: "timeout" }
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: marker })
    expect(failedWrites()).toEqual([])
    expect(refund).not.toHaveBeenCalled()
    expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 5, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:billed: /) })])
  })

  it("a confirmed job whose jobs read fails at the cap stays sweepable (never refunded)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.jobError = { message: "timeout" }
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: BILLED })
    expect(failedWrites()).toEqual([])
    expect(refund).not.toHaveBeenCalled()
  })

  it("a throw caught by the shim at the cap keeps a confirmed job sweepable (never refunded)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logsThrow = true
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: BILLED })
    expect(failedWrites()).toEqual([])
    expect(refund).not.toHaveBeenCalled()
    expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_last_error: expect.stringMatching(/^metered_settle_retry:billed: /) })])
  })

  it("minor 3: a throw INSIDE the cap loop (post-classification) keeps the job sweepable, never refunded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
    const { insertAppReport } = await import("../../app-reports.js")
    vi.mocked(insertAppReport).mockRejectedValueOnce(new Error("boom"))
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    // the marker this same tick persisted before committing is what the next tick would read;
    // the shim's catch here still has the row's earlier marker
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: BILLED })
    expect(failedWrites()).toEqual([])
    expect(refund).not.toHaveBeenCalled()
  })

  it("the first confirming tick persists the billed marker before it commits", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, output_data: {} }
    let markerBeforeCommit: string | undefined
    vi.spyOn(CreditsService, "commitCredits").mockImplementation(async () => {
      markerBeforeCommit = h.state.jobUpdates.map(markerOf).find((m) => typeof m === "string")
      return undefined
    })
    await sweepStaleSyncJob(job)
    expect(markerBeforeCommit?.startsWith("metered_settle_retry:billed: ")).toBe(true)
  })

  it("a never-confirmed job still falls back at the cap (no marker)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.state.logs = [{ id: LOG, action: "llm-chat:premium", credits_used: 6 }]
    h.state.logsErrorReads = 1
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: "metered_settle_retry: usage_logs read failed: timeout" })
    expect(failedWrites()).toHaveLength(1)
    expect(refund).toHaveBeenCalledWith(LOG)
  })
})

describe.each(OFF_KINDS)("with `metered_sweep_return_unknown_cost` OFF — none of the live sweep's cap rules runs, a row of kind %s", (kind) => {
  const job = { ...outerJob, provider_kind: kind as string | null }
  const failedWrites = () => h.state.jobUpdates.filter((u) => u.status === "failed")
  const quiet = () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  }

  it("a billed job with its spend on the row, at the cap: charged whole as today, never tried at its actual", async () => {
    quiet()
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 1 } }
    const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => (h.state.committed.add(id), { charged: actual as number, collectedOverHold: 0, shortfall: 0 }))
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: "metered_settle_retry:billed: confirmed metered + billed" })
    expect(commit.mock.calls.map((c) => c[1])).toEqual([368])
    expect(h.state.reports).toEqual([])
    expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
  })

  it("holds charged whole file no new report (several holds below the cap, a spend that cannot be priced)", async () => {
    quiet()
    const LOG2 = "33333333-3333-4333-8333-333333333333"
    vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => (h.state.committed.add(id), { charged: actual as number, collectedOverHold: 0, shortfall: 0 }))
    h.state.logs = [
      { id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 },
      { id: LOG2, action: "llm-chat:claude-fable-5", credits_used: 12 },
    ]
    h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 2 } }
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
    h.state.committed = new Set()
    h.state.logs = [{ id: LOG, action: "llm-chat:gemini-4-argon", credits_used: 50 }]
    h.state.job = { provider_cost: null, llm_billing: { costUsd: null, source: "uncomputable", calls: 1 } }
    await sweepStaleSyncJob(job)
    expect(h.state.reports).toEqual([])
  })

  it("a row the setting-on sweep marked cost-unknown is charged whole at the cap once the setting is off — never returned", async () => {
    quiet()
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: null, llm_billing: null, provider_call_started_at: "2026-10-20T10:00:00Z" }
    const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: COST_UNKNOWN })
    expect(commit).toHaveBeenCalledWith(LOG, 368, { collectOverHold: true })
    expect(refund).not.toHaveBeenCalled()
    expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
    expect(h.state.reports.some((r) => r.kind === "metered-hold-returned-at-cap")).toBe(false)
  })

  it("never writes the cost-unknown mark: a started call with no cost is kept under the billed mark, as today", async () => {
    quiet()
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = { provider_cost: null, llm_billing: null, provider_call_started_at: "2026-10-20T10:00:00Z" }
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 0 })
    const marks = h.state.jobUpdates.map((u) => u.reconcile_last_error).filter((m): m is string => typeof m === "string")
    expect(marks.length).toBeGreaterThan(0)
    for (const m of marks) expect(m.startsWith("metered_settle_retry:billed: ")).toBe(true)
  })

  /** The mark today's sweep leaves on a cost-unknown job at its first tick. */
  const BILLED_FOR_COST_UNKNOWN = "metered_settle_retry:billed: confirmed metered + call started (cost unknown)"
  const STARTED_UNBILLED = { provider_cost: null, llm_billing: null, provider_call_started_at: "2026-10-20T10:00:00Z" }
  const attemptBumps = () => h.state.jobUpdates.filter((u) => u.reconcile_attempts !== undefined && u.status === undefined)
  const commitsWhole = () =>
    vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))

  it("a cost-unknown job between its first tick and the cap (attempts 2 to 4, its billed mark on the row): retried, nothing committed — and charged whole at the cap", async () => {
    quiet()
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = STARTED_UNBILLED
    const commit = commitsWhole()
    const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
    for (const attempts of [1, 2, 3]) {
      h.state.jobUpdates = []
      await sweepStaleSyncJob({ ...job, reconcile_attempts: attempts, reconcile_last_error: BILLED_FOR_COST_UNKNOWN })
      expect(commit).not.toHaveBeenCalled()
      expect(failedWrites()).toEqual([])
      expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: attempts + 1, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:billed: /) })])
    }
    h.state.jobUpdates = []
    await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: BILLED_FOR_COST_UNKNOWN })
    expect(commit).toHaveBeenCalledWith(LOG, 368, { collectOverHold: true })
    expect(refund).not.toHaveBeenCalled()
    expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
  })

  it("the same sequence through the cancelled-hold sweep's call (the cancelled statuses, no live option): retried at attempts 2 to 4, charged whole at the cap", async () => {
    quiet()
    h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
    h.state.job = STARTED_UNBILLED
    const commit = commitsWhole()
    const { settleSweptMeteredLlmJob } = await import("../../llm-billing.js")
    for (const attempts of [1, 2, 3]) {
      expect(await settleSweptMeteredLlmJob({ id: JOB, reconcile_attempts: attempts, reconcile_last_error: BILLED_FOR_COST_UNKNOWN }, { statuses: ["cancelled"] })).toBe("retry")
    }
    expect(commit).not.toHaveBeenCalled()
    expect(await settleSweptMeteredLlmJob({ id: JOB, reconcile_attempts: 4, reconcile_last_error: BILLED_FOR_COST_UNKNOWN }, { statuses: ["cancelled"] })).toBe("settled")
    expect(commit).toHaveBeenCalledWith(LOG, 368, { collectOverHold: true })
  })
})

describe("with `metered_sweep_return_unknown_cost` ON — the live sweep's cap rules (liveSweep): a cost never recorded is returned, a billed job pays its actual, every whole hold is reported", () => {
  const failedWrites = () => h.state.jobUpdates.filter((u) => u.status === "failed")
  const attemptBumps = () => h.state.jobUpdates.filter((u) => u.reconcile_attempts !== undefined && u.status === undefined)
  const markers = () => h.state.jobUpdates.map((u) => u.reconcile_last_error).filter((m): m is string => typeof m === "string")
  const BILLED = "metered_settle_retry:billed: confirmed metered + billed"
  const STARTED_UNBILLED = { provider_cost: null, llm_billing: null, provider_call_started_at: "2026-10-20T10:00:00Z" }
  const quiet = () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  }
  const settleSwept = async (...a: Parameters<typeof import("../../llm-billing.js").settleSweptMeteredLlmJob>) =>
    (await import("../../llm-billing.js")).settleSweptMeteredLlmJob(...a)

  beforeEach(() => {
    h.state.settingOn = true
  })

  /** A refund that moves the hold (the log leaves the reserved ones, and reads refunded). */
  const refundMoves = async (id: string) => {
    h.state.committed.add(id)
    h.state.logStatus = "refunded"
  }

  /** A row the heartbeat watched: the only kind the live sweep's cap rules apply to. */
  const job = { ...outerJob, provider_kind: "anthropic-sync-heartbeat" as string | null }

  describe("only a row the heartbeat watched gets these rules", () => {
    it.each(["anthropic-sync", "pre-task", null])("a cost-unknown row of kind %s at the cap is charged whole, as today, even with the setting on", async (kind) => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, provider_kind: kind, reconcile_attempts: 4, reconcile_last_error: "metered_settle_retry:billed: confirmed metered + call started (cost unknown)" })
      expect(commit).toHaveBeenCalledWith(LOG, 368, { collectOverHold: true })
      expect(refund).not.toHaveBeenCalled()
      expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
      expect(h.state.reports).toEqual([])
    })

    it("a row of another kind is never marked cost-unknown, even with the setting on", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      await sweepStaleSyncJob({ ...job, provider_kind: "anthropic-sync", reconcile_attempts: 0 })
      for (const m of markers()) expect(m.startsWith("metered_settle_retry:billed: ")).toBe(true)
    })
  })

  describe("the cases of the block above whose answer the setting changes", () => {
    it("R60 (setting on): a call that STARTED with nothing billed recorded keeps its hold — retried, never refunded, under the cost-unknown mark", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {})
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      const commit = vi.spyOn(CreditsService, "commitCredits")
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
      expect(commit).not.toHaveBeenCalled()
      expect(refund).not.toHaveBeenCalled()
      expect(failedWrites()).toEqual([])
      expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 2, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:cost-unknown: /) })])
    })

    it("R60 (setting on): …and at the attempt cap that hold is RETURNED — nothing committed, the job failed (claim-free, then once the refund moved it, the credits-returned sentence) and refunded, an admin report filed", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368, status: "reserved" }]
      h.state.job = STARTED_UNBILLED
      const commit = vi.spyOn(CreditsService, "commitCredits")
      const refund = vi.spyOn(CreditsService, "refundCredits").mockImplementation(refundMoves)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: COST_UNKNOWN })
      expect(commit).not.toHaveBeenCalled()
      expect(refund).toHaveBeenCalledWith(LOG)
      expect(failedWrites()).toEqual([
        expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE, reconcile_last_error: "reconcile_no_recovery" }),
        expect.objectContaining({ error_message: SWEPT_JOB_MESSAGE, reconcile_last_error: "reconcile_no_recovery" }),
      ])
      expect(h.state.reports).toEqual([
        expect.objectContaining({
          node: "llm-billing-sweep",
          kind: "metered-hold-returned-at-cap",
          jobId: JOB,
          payload: expect.objectContaining({ usageLogId: LOG, action: "llm-chat:claude-fable-5", hold: 368, attempts: 5 }),
        }),
      ])
    })

    it("(setting on) at the cap, a log another writer settled is not reported or re-written as our charge — on the whole-hold path (no spend the row can be priced from)", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      // With a spend on the row the actual is tried first at the cap: the "(e)" cases below.
      h.state.job = { provider_cost: null, llm_billing: { costUsd: null, source: "uncomputable", calls: 1 } }
      vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, _actual, opts) => {
        if (opts?.collectOverHold) {
          h.state.logStatus = "committed"
          h.state.logCharged = 27
          h.state.committed.add(id)
        }
        return undefined
      })
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
      expect(h.state.reports).toEqual([])
      expect(h.state.jobUpdates.some((u) => "credits_actual" in u)).toBe(false)
      expect(failedWrites()).toHaveLength(1)
      expect(refund).not.toHaveBeenCalled()
    })

    it("(setting on) at the cap, an unreadable hold whose log another writer already settled is not claimed — on the whole-hold path", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: null }]
      h.state.job = { provider_cost: null, llm_billing: { costUsd: null, source: "uncomputable", calls: 1 } }
      h.state.logStatus = "committed"
      h.state.logCharged = 27
      vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
      expect(h.state.reports).toEqual([])
      expect(h.state.jobUpdates.some((u) => "credits_actual" in u)).toBe(false)
    })
  })

  describe("cost unknown (the call started, no cost recorded)", () => {
    it("(a) below the cap: kept and retried exactly as before — only its mark is the live sweep's own, never the billed one", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      const commit = vi.spyOn(CreditsService, "commitCredits")
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      for (let attempts = 0; attempts < 4; attempts++) {
        await sweepStaleSyncJob({ ...job, reconcile_attempts: attempts, reconcile_last_error: attempts === 0 ? null : COST_UNKNOWN })
      }
      expect(commit).not.toHaveBeenCalled()
      expect(refund).not.toHaveBeenCalled()
      expect(failedWrites()).toEqual([])
      expect(attemptBumps().map((u) => u.reconcile_attempts)).toEqual([1, 2, 3, 4])
      expect(markers().length).toBeGreaterThan(0)
      for (const m of markers()) expect(m.startsWith("metered_settle_retry:cost-unknown: ")).toBe(true)
    })

    it("(a) an earlier tick's cost-unknown mark keeps the hold without re-reading the call's start", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      // No stamp on the row: without the mark this would read as a call that never started (refunded).
      h.state.job = { provider_cost: null, llm_billing: null }
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 2, reconcile_last_error: COST_UNKNOWN })
      expect(refund).not.toHaveBeenCalled()
      expect(failedWrites()).toEqual([])
      expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 3, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:cost-unknown: /) })])
    })

    it("(b) at the cap, the verdict is `returned`: nothing committed or refunded by the settle itself, no report before the caller's flip", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      const commit = vi.spyOn(CreditsService, "commitCredits")
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      expect(await settleSwept({ ...job, reconcile_attempts: 4, reconcile_last_error: COST_UNKNOWN }, { liveSweep: true })).toBe("returned")
      expect(commit).not.toHaveBeenCalled()
      expect(refund).not.toHaveBeenCalled()
      expect(h.state.reports).toEqual([])
      expect(failedWrites()).toEqual([])
    })

    it("(b) first seen at the cap (no earlier mark, an earlier read failed): returned too, one report per metered hold", async () => {
      quiet()
      const LOG2 = "33333333-3333-4333-8333-333333333333"
      h.state.logs = [
        { id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368, status: "reserved" },
        { id: LOG2, action: "llm-chat:claude-fable-5", credits_used: 12, status: "reserved" },
      ]
      h.state.job = STARTED_UNBILLED
      const commit = vi.spyOn(CreditsService, "commitCredits")
      const refund = vi.spyOn(CreditsService, "refundCredits").mockImplementation(refundMoves)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: "metered_settle_retry: usage_logs read failed: timeout" })
      expect(commit).not.toHaveBeenCalled()
      expect(refund).toHaveBeenCalledWith(LOG)
      expect(refund).toHaveBeenCalledWith(LOG2)
      expect(failedWrites().at(-1)).toEqual(expect.objectContaining({ error_message: SWEPT_JOB_MESSAGE }))
      expect(h.state.reports.map((r) => (r.payload as { usageLogId: string }).usageLogId).sort()).toEqual([LOG, LOG2].sort())
      for (const r of h.state.reports) expect(r).toMatchObject({ kind: "metered-hold-returned-at-cap", node: "llm-billing-sweep", payload: { attempts: 5 } })
    })

    it("(b) two sweeps on the same row: only the one whose flip lands refunds and reports", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      h.state.flipMisses = true
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      vi.spyOn(console, "log").mockImplementation(() => {})
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: COST_UNKNOWN })
      expect(refund).not.toHaveBeenCalled()
      expect(h.state.reports).toEqual([])
    })

    it("(c) through the cancelled-hold sweep (no live option) at the cap: today's rule — charged whole, never returned, its billed mark", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      expect(await settleSwept({ id: JOB, reconcile_attempts: 4, reconcile_last_error: null }, { statuses: ["cancelled"] })).toBe("settled")
      expect(commit).toHaveBeenCalledWith(LOG, 368, { collectOverHold: true })
      expect(refund).not.toHaveBeenCalled()
      // No report on a metered-commit success, exactly as today; no cost-unknown mark ever written.
      expect(h.state.reports).toEqual([])
      for (const m of markers()) expect(m.startsWith("metered_settle_retry:billed: ")).toBe(true)
      for (const cas of h.state.jobStatusCas) expect(cas).toEqual(["cancelled"])
      expect(h.state.jobUpdates.filter((u) => u.status !== undefined)).toEqual([])
    })

    it("(c) the cancelled-hold sweep on the mark it writes for this state (the billed mark), and on a cost-unknown mark the live sweep left before the cancel: charged whole either way", async () => {
      quiet()
      for (const mark of ["metered_settle_retry:billed: cancelled hold: its call started with no billed figure recorded (cost unknown) — kept to the D10 cap", COST_UNKNOWN]) {
        h.state.committed = new Set()
        h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
        h.state.job = { provider_cost: null, llm_billing: null }
        const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
        expect(await settleSwept({ id: JOB, reconcile_attempts: 4, reconcile_last_error: mark }, { statuses: ["cancelled"] })).toBe("settled")
        expect(commit).toHaveBeenCalledWith(LOG, 368, { collectOverHold: true })
        commit.mockRestore()
      }
    })

    it("(c) below the cap through the cancelled statuses (a test-only call: that sweep settles its own ticks): kept, under the billed mark", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      expect(await settleSwept({ id: JOB, reconcile_attempts: 1, reconcile_last_error: null }, { statuses: ["cancelled"] })).toBe("retry")
      expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 2, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:billed: /) })])
    })
  })

  describe("(d) a job an earlier tick confirmed billed", () => {
    it("whose row now reads unbilled, at attempts 2 to 4: retried — never returned, never charged below the cap", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = { provider_cost: null, llm_billing: null }
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      for (const attempts of [1, 2, 3]) {
        h.state.jobUpdates = []
        await sweepStaleSyncJob({ ...job, reconcile_attempts: attempts, reconcile_last_error: BILLED })
        expect(failedWrites()).toEqual([])
        expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: attempts + 1, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:billed: /) })])
      }
      expect(commit).not.toHaveBeenCalled()
      expect(refund).not.toHaveBeenCalled()
      expect(h.state.reports).toEqual([])
    })

    it("pinned beside it: a cost-unknown mark at attempts 2 to 4 is retried too — nothing committed, refunded or returned", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      for (const attempts of [1, 2, 3]) {
        h.state.jobUpdates = []
        await sweepStaleSyncJob({ ...job, reconcile_attempts: attempts, reconcile_last_error: COST_UNKNOWN })
        expect(failedWrites()).toEqual([])
        expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: attempts + 1, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:cost-unknown: /) })])
      }
      expect(commit).not.toHaveBeenCalled()
      expect(refund).not.toHaveBeenCalled()
      expect(h.state.reports).toEqual([])
    })

    it("whose row now reads unbilled, at the cap: never refunded or returned — its hold charged whole, reported", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = { provider_cost: null, llm_billing: null }
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: BILLED })
      expect(commit).toHaveBeenCalledWith(LOG, 368, { collectOverHold: true })
      expect(refund).not.toHaveBeenCalled()
      expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
      expect(h.state.reports).toEqual([
        expect.objectContaining({ kind: "metered-hold-charged-whole", jobId: JOB, payload: expect.objectContaining({ usageLogId: LOG, hold: 368, attempts: 5, charged: 368 }) }),
      ])
      expect(h.state.reports.some((r) => r.kind === "metered-hold-returned-at-cap")).toBe(false)
    })

    it("whose row now reads unbilled, below the cap: retried under the billed mark (never downgraded to cost unknown)", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = { provider_cost: null, llm_billing: null }
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 2, reconcile_last_error: BILLED })
      expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_last_error: expect.stringMatching(/^metered_settle_retry:billed: /) })])
    })

    it("a row an earlier version of this sweep marked billed for an unknown cost is charged at the cap, never returned (the safe side of the change)", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = STARTED_UNBILLED
      vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: "metered_settle_retry:billed: confirmed metered + call started (cost unknown)" })
      expect(refund).not.toHaveBeenCalled()
      expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
    })
  })

  describe("(e) billed, with its spend on the row, at the cap", () => {
    it("settled at its ACTUAL first — no whole hold, no report", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 1 } }
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => (h.state.committed.add(id), { charged: actual as number, collectedOverHold: 0, shortfall: 0 }))
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: BILLED })
      expect(commit).toHaveBeenCalledTimes(1)
      expect(commit).toHaveBeenCalledWith(LOG, 24, { collectOverHold: true })
      expect(refund).not.toHaveBeenCalled()
      expect(h.state.reports).toEqual([])
      expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
    })

    it("the actual not confirmed: falls back to the hold whole, reported", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 1 } }
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => {
        if (actual === 24) return undefined // the actual's receipt never comes; the log stays reserved
        h.state.committed.add(id)
        return { charged: actual as number, collectedOverHold: 0, shortfall: 0 }
      })
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: BILLED })
      expect(commit.mock.calls.map((c) => c[1])).toEqual([24, 368])
      expect(h.state.reports).toEqual([
        expect.objectContaining({ kind: "metered-hold-charged-whole", payload: expect.objectContaining({ usageLogId: LOG, action: "llm-chat:claude-fable-5", hold: 368, attempts: 5, charged: 368 }) }),
      ])
      expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
    })

    it("the actual finds the log another writer committed: charged at that writer's figure, nothing whole, no report", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = { provider_cost: 0.048, output_data: {} }
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => {
        h.state.logStatus = "committed"
        h.state.logCharged = 27
        h.state.committed.add(id)
        return undefined
      })
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
      expect(commit).toHaveBeenCalledTimes(1)
      expect(refund).not.toHaveBeenCalled()
      expect(h.state.reports).toEqual([])
      expect(failedWrites()).toHaveLength(1)
      // What the job records is that writer's figure, never a hold of ours.
      const recorded = h.state.jobUpdates.filter((u) => "credits_actual" in u).map((u) => u.credits_actual)
      expect(recorded.every((c) => c === 27)).toBe(true)
    })
  })

  describe("every whole-hold charge the live sweep makes is reported", () => {
    it("below the cap, several metered holds on one job: each committed whole, each reported", async () => {
      quiet()
      const LOG2 = "33333333-3333-4333-8333-333333333333"
      h.state.logs = [
        { id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 },
        { id: LOG2, action: "llm-chat:claude-fable-5", credits_used: 12 },
      ]
      h.state.job = { provider_cost: 0.048, llm_billing: { costUsd: 0.048, calls: 2 } }
      vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => (h.state.committed.add(id), { charged: actual as number, collectedOverHold: 0, shortfall: 0 }))
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
      expect(h.state.reports.map((r) => r.kind)).toEqual(["metered-hold-charged-whole", "metered-hold-charged-whole"])
      expect(h.state.reports.map((r) => (r.payload as { usageLogId: string }).usageLogId)).toEqual([LOG, LOG2])
      expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
    })

    it("below the cap, a billed row whose spend cannot be priced: committed whole, reported", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:gemini-4-argon", credits_used: 50 }]
      h.state.job = { provider_cost: null, llm_billing: { costUsd: null, source: "uncomputable", calls: 1 } }
      vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 50, collectedOverHold: 0, shortfall: 0 }))
      await sweepStaleSyncJob(job)
      expect(h.state.reports).toEqual([expect.objectContaining({ kind: "metered-hold-charged-whole", payload: expect.objectContaining({ usageLogId: LOG, hold: 50, charged: 50 }) })])
    })

    // A ledger whose one attempt names a model with no rate: billed, its cost not computable.
    const UNPRICEABLE = { provider_cost: null, llm_billing: { costUsd: null, source: "uncomputable", calls: 1, attempts: [{ lane: "kie", modelId: "no-such-model", requestChars: 0, inputTokens: 10, outputTokens: 10 }] } }

    it("a billed row whose recorded spend cannot be priced, committed whole by this sweep's own commit: reported", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = UNPRICEABLE
      vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => (h.state.committed.add(id), { charged: actual as number, collectedOverHold: 0, shortfall: 0 }))
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
      expect(h.state.reports).toEqual([expect.objectContaining({ kind: "metered-hold-charged-whole", payload: expect.objectContaining({ usageLogId: LOG, charged: 368 }) })])
    })

    it("…but one whose log another writer had already committed is charged at that writer's figure and NOT reported as this sweep's whole-hold charge", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = UNPRICEABLE
      const commit = vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => {
        // The route's late settle committed it first: this sweep's commit finds the log no longer reserved.
        h.state.logStatus = "committed"
        h.state.logCharged = 27
        h.state.committed.add(id)
        return undefined
      })
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
      expect(commit).toHaveBeenCalled()
      expect(h.state.reports.filter((r) => r.kind === "metered-hold-charged-whole")).toEqual([])
      expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_SETTLED_JOB_MESSAGE })])
    })

    it("the cancelled-hold sweep's whole-hold charge files no new report (today's behaviour kept)", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.job = { provider_cost: 0.048 }
      vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id) => (h.state.committed.add(id), { charged: 368, collectedOverHold: 0, shortfall: 0 }))
      expect(await settleSwept({ id: JOB, reconcile_attempts: 4, reconcile_last_error: BILLED }, { statuses: ["cancelled"] })).toBe("settled")
      expect(h.state.reports).toEqual([])
    })
  })

  describe("(f) the shim's catch path (the settle threw), by the row's mark", () => {
    it("no mark, below the cap: retried under no mark", async () => {
      quiet()
      h.state.logsThrow = true
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 1 })
      expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 2, reconcile_last_error: expect.stringMatching(/^metered_settle_retry: /) })])
    })

    it("no mark, at the cap: today's fail + refund", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.logsThrow = true
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4 })
      expect(failedWrites()).toEqual([expect.objectContaining({ error_message: SWEPT_JOB_MESSAGE })])
      expect(refund).toHaveBeenCalledWith(LOG)
      expect(h.state.reports).toEqual([])
    })

    it.each([
      ["billed", BILLED, /^metered_settle_retry:billed: /],
      ["cost unknown", COST_UNKNOWN, /^metered_settle_retry:cost-unknown: /],
    ])("%s mark, below the cap and at it: retried, the mark kept — never refunded, returned or charged on a throw", async (_name, mark, kept) => {
      quiet()
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      const commit = vi.spyOn(CreditsService, "commitCredits")
      for (const attempts of [1, 4, 7]) {
        h.state.logsThrow = true
        h.state.jobUpdates = []
        await sweepStaleSyncJob({ ...job, reconcile_attempts: attempts, reconcile_last_error: mark })
        expect(failedWrites()).toEqual([])
        expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: attempts + 1, reconcile_last_error: expect.stringMatching(kept) })])
      }
      expect(refund).not.toHaveBeenCalled()
      expect(commit).not.toHaveBeenCalled()
      expect(h.state.reports).toEqual([])
    })

    it("a cost-unknown mark through the cancelled statuses at the cap: retried, never refunded", async () => {
      quiet()
      h.state.logsThrow = true
      expect(await settleSwept({ id: JOB, reconcile_attempts: 4, reconcile_last_error: COST_UNKNOWN }, { statuses: ["cancelled"] })).toBe("retry")
      expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_last_error: expect.stringMatching(/^metered_settle_retry:cost-unknown: /) })])
    })
  })

  describe("(f) a read that fails at the cap on a cost-unknown job", () => {
    it("is retried past the cap, never returned on a guess: a return needs this tick's own reading", async () => {
      quiet()
      h.state.logs = [{ id: LOG, action: "llm-chat:claude-fable-5", credits_used: 368 }]
      h.state.jobError = { message: "timeout" }
      const refund = vi.spyOn(CreditsService, "refundCredits").mockResolvedValue(undefined)
      await sweepStaleSyncJob({ ...job, reconcile_attempts: 4, reconcile_last_error: COST_UNKNOWN })
      expect(refund).not.toHaveBeenCalled()
      expect(failedWrites()).toEqual([])
      expect(attemptBumps()).toEqual([expect.objectContaining({ reconcile_attempts: 5, reconcile_last_error: expect.stringMatching(/^metered_settle_retry:cost-unknown: /) })])
    })
  })
})
