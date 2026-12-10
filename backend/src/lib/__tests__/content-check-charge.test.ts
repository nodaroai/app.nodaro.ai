import { describe, it, expect, vi, beforeEach } from "vitest"
import { FakeDb } from "./helpers/fake-jobs-db.js"

/**
 * A result the content check blocks keeps its charge (lib/content-check-charge.ts,
 * decided 2026-12-09): which jobs keep it (only with the completion's own
 * figures), the settle after the failure (finalize's own step-5 settle, once,
 * never a refund), and the sweep that finishes a settle a crash interrupted.
 */

const db = vi.hoisted(() => ({ current: null as unknown as { from: (t: string) => unknown } }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: (t: string) => db.current.from(t) } }))
const credits = vi.hoisted(() => ({ on: true }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  hasCredits: () => credits.on,
}))
vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "env-a" }))
const reports = vi.hoisted(() => ({ insertAppReport: vi.fn(async (_r: Record<string, unknown>) => true) }))
vi.mock("@/lib/app-reports.js", () => reports)
// The job's refund path (refund_credits: a compare-and-set on the hold's `reserved` status).
const refunds = vi.hoisted(() => ({ before: null as null | (() => void), noop: false }))
vi.mock("@/lib/credits-job-lifecycle.js", () => ({
  refundReservedCreditsForJob: vi.fn(async (jobId: string) => {
    refunds.before?.()
    if (refunds.noop) return 0
    let n = 0
    for (const log of fake.tables.usage_logs!) if (log.job_id === jobId && log.status === "reserved") (log.status = "refunded", n++)
    return n
  }),
}))
const llm = vi.hoisted(() => ({ refundSettledLlmCharges: vi.fn(async (_jobId: string) => 0) }))
vi.mock("@/lib/llm-platform-refund.js", () => llm)

// The finalize step-5 settle the caller hands in, as the database answers it: a compare-and-set on the
// hold's `reserved` status (commit_credits), here committing the log.
const settle = vi.hoisted(() => ({
  lands: true,
  calls: [] as Array<Record<string, unknown>>,
}))
const settleFn = vi.fn(async (args: { usageLogId: string | null }) => {
  settle.calls.push(args as Record<string, unknown>)
  if (!settle.lands || !args.usageLogId) return
  const log = fake.row("usage_logs", args.usageLogId)
  if (log && log.status === "reserved") log.status = "committed"
})

import {
  keepBlockedCharge,
  keptChargeStillOpen,
  keptChargeRetryDelayMs,
  readOpenKeptCharges,
  planKeptCharge,
  refundKeptCharge,
  sweepChargedBlocks,
  KEPT_CHARGE_REPORT_AFTER_MS,
  KEPT_CHARGE_REPORT_EVERY_MS,
  KEPT_CHARGE_SWEEP_LIMIT,
} from "../content-check-charge.js"
import { CONTENT_CHECK_RESULT_KEPT_MESSAGE, CONTENT_CHECK_RESULT_MESSAGE } from "../content-check.js"
import { heldCommitArgs, type HeldCommitReplay } from "../job-policy.js"

const JOB = "00000000-0000-4000-8000-0000000000a1"
const LOG = "00000000-0000-4000-8000-0000000000f1"
const CHECK = "00000000-0000-4000-8000-0000000000c1"
const KEPT_HINT = { kind: "policy-block", policyId: "content-check", reason: CONTENT_CHECK_RESULT_KEPT_MESSAGE, hookPoint: "result", creditsKept: true }
const REPLAY = { metered: true, meteredCost: 0.42, extraNonProviderCredits: 3 }

let fake: FakeDb

function seed(opts: {
  status?: string
  marked?: boolean
  forceRefund?: boolean
  logStatus?: string | null
  metadata?: Record<string, unknown>
  usageLogId?: string | null
  replay?: Record<string, unknown> | null
} = {}) {
  fake = new FakeDb()
  db.current = fake
  fake.tables.jobs!.push({
    id: JOB,
    status: opts.status ?? "failed",
    billing_charged_block: opts.marked ?? true,
    charged_block_replay: opts.replay === undefined ? REPLAY : opts.replay,
    billing_force_refund: opts.forceRefund ?? false,
    usage_log_id: opts.usageLogId === undefined ? LOG : opts.usageLogId,
    workflow_execution_id: null,
    provider_cost: 0.42,
    error_message: CONTENT_CHECK_RESULT_KEPT_MESSAGE,
    error_hint: KEPT_HINT,
  })
  if (opts.logStatus !== null) {
    fake.tables.usage_logs!.push({ id: LOG, job_id: JOB, status: opts.logStatus ?? "reserved", credits_used: 40, metadata: opts.metadata ?? {} })
  }
  fake.tables.content_checks = [{
    id: CHECK, job_id: JOB, hook: "result", decision: "blocked", mode: "enforce", runtime_env: "env-a",
    charge_kept: null, charge_attempts: 0, charge_retry_at: null, created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
  }]
}

beforeEach(() => {
  credits.on = true
  settle.lands = true
  settle.calls = []
  reports.insertAppReport.mockClear()
  refunds.before = null
  refunds.noop = false
  llm.refundSettledLlmCharges.mockClear()
  // app_reports' (kind, job_id) uniqueness: a second report of a job answers false.
  reports.insertAppReport.mockImplementation(async (r: Record<string, unknown>) => {
    const rows = (fake.tables.app_reports ??= [])
    if (rows.some((x) => x.kind === r.kind && x.job_id === r.jobId)) return false
    rows.push({ id: `report-${rows.length}`, kind: r.kind, job_id: r.jobId, status: "new", created_at: new Date().toISOString() })
    return true
  })
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("planKeptCharge — only with the completion's own figures", () => {
  const row = { parent_job_id: null, input_data: {} }

  it("a finalize completion with its settlement inputs keeps them", async () => {
    seed({ status: "processing" })
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toEqual({ replay: REPLAY, holdId: LOG })
  })

  it("a direct completion, or one without its inputs, is refunded", async () => {
    seed({ status: "processing" })
    expect(await planKeptCharge(JOB, row, { funnel: "direct", commitReplay: REPLAY })).toBeNull()
    expect(await planKeptCharge(JOB, row, { funnel: "finalize" })).toBeNull()
    expect(await planKeptCharge(JOB, row, {})).toBeNull()
  })

  it("a managed hold keeps its charge only once its lane recorded the ready charge, whatever the funnel", async () => {
    seed({ status: "processing", metadata: { reservation_mode: "job-once", job_settlement_checkpoint: { ready: true, actualCredits: 30 } } })
    expect(await planKeptCharge(JOB, row, { funnel: "direct" })).toEqual({ replay: {}, holdId: LOG })
    seed({ status: "processing", metadata: { reservation_mode: "job-once", job_settlement_checkpoint: { ready: false, actualCredits: 30 } } })
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toBeNull()
    // The job's own reservation link must name the hold (the managed settle checks it).
    seed({ status: "processing", usageLogId: null, metadata: { reservation_mode: "job-once", job_settlement_checkpoint: { ready: true, actualCredits: 30 } } })
    expect(await planKeptCharge(JOB, row, { funnel: "direct" })).toBeNull()
  })

  it("a plugin's deferred child is refunded (its parent settles it)", async () => {
    seed({ status: "processing" })
    expect(await planKeptCharge(JOB, { parent_job_id: "parent", input_data: { __deferSettlement: true } }, { funnel: "finalize", commitReplay: REPLAY })).toBeNull()
  })

  it("a deliberate refund already set, nothing held, or no credits: refunded", async () => {
    seed({ status: "processing", forceRefund: true })
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toBeNull()
    seed({ status: "processing", logStatus: null })
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toBeNull()
    seed({ status: "processing" })
    credits.on = false
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toBeNull()
  })

  it("a read that fails refunds (never a guess)", async () => {
    seed({ status: "processing" })
    db.current = { from: () => { throw new Error("connection reset") } }
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toBeNull()
  })
})

describe("keepBlockedCharge — settled once, as the completion would, never refunded", () => {
  it("settles through finalize's own step-5 settle with the kept inputs, and records it", async () => {
    seed()
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("kept")
    // No fallback cost: the replay carries the completion's own (finalize's fallback is that same figure).
    expect(settle.calls).toEqual([{ jobId: JOB, usageLogId: LOG, workflowExecutionId: null, commit: REPLAY, providerCost: null }])
    expect(fake.row("usage_logs", LOG)!.status).toBe("committed")
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(true)
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("a second call commits nothing again (the settle is a compare-and-set on the open hold)", async () => {
    seed()
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("kept")
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("kept")
    expect(settle.calls).toHaveLength(1)
  })

  it("a managed hold kept with no inputs of its own settles itself (an empty replay)", async () => {
    seed({ replay: {}, metadata: { reservation_mode: "job-once" } })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("kept")
    expect(settle.calls[0]).toMatchObject({ commit: {} })
  })

  it("a job without the mark, or one a deliberate refund overrides, is not settled here", async () => {
    seed({ marked: false })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("not-kept")
    seed({ forceRefund: true })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("refunded-by-earlier-decision")
    seed({ status: "processing" })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("not-kept")
    expect(settle.calls).toEqual([])
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
  })

  it("a database without the mark's columns yet holds no mark: not kept, nothing settled", async () => {
    seed()
    const real = fake
    db.current = {
      from: (t: string) => {
        if (t !== "jobs") return real.from(t)
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: "42703", message: "column jobs.billing_charged_block does not exist" } }) }) }) }
      },
    }
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("not-kept")
    expect(settle.calls).toEqual([])
  })

  it("a settle that does not land leaves the hold reserved for the sweep: nothing refunded, nothing recorded", async () => {
    seed()
    settle.lands = false
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("pending")
    expect(fake.row("usage_logs", LOG)!.status).toBe("reserved")
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBeNull()
  })

  it("a metered result with no bill is settled from its own replay, never from a cost the row holds from elsewhere", async () => {
    const replay = { metered: true, meteredCost: null, extraNonProviderCredits: 0 }
    seed({ replay })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("kept")
    const args = settle.calls[0] as { commit: HeldCommitReplay; providerCost: number | null }
    // What finalize commits for that result: its replay, with its own (absent) cost as the fallback.
    expect(heldCommitArgs(args.commit, args.providerCost)).toEqual(heldCommitArgs(replay, null))
    expect(args.providerCost).toBeNull()
  })

  it("a managed hold whose ready charge was 0 charged nothing: recorded as not kept, its sentence corrected, and no report", async () => {
    seed({ replay: {}, logStatus: "refunded", metadata: { reservation_mode: "job-once", job_settlement: { actualCredits: 0, status: "failed" } } })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("charged-nothing")
    expect(fake.row("jobs", JOB)!.error_message).toBe(CONTENT_CHECK_RESULT_MESSAGE)
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("a hold another path refunded first stays refunded: the sentence stops saying the credits are kept, and it is reported", async () => {
    seed({ logStatus: "refunded" })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("refunded")
    expect(settle.calls).toEqual([])
    const job = fake.row("jobs", JOB)!
    expect(job.error_message).toBe(CONTENT_CHECK_RESULT_MESSAGE)
    expect(job.error_hint).toEqual({ kind: "policy-block", policyId: "content-check", reason: CONTENT_CHECK_RESULT_MESSAGE, hookPoint: "result" })
    // The mark itself is never cleared.
    expect(job.billing_charged_block).toBe(true)
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-charge-refunded", jobId: JOB }))
  })
})

describe("sweepChargedBlocks — keeps trying an open kept charge, never refunds", () => {
  const HOUR = 3_600_000
  function candidate(over: Record<string, unknown>) {
    return { id: `check-${Math.random()}`, job_id: JOB, hook: "result", decision: "blocked", mode: "enforce", runtime_env: "env-a", charge_kept: null, charge_attempts: 0, charge_retry_at: null, created_at: new Date(Date.now() - 10 * 60_000).toISOString(), ...over }
  }
  const check = () => fake.row("content_checks", CHECK)!

  it("settles this install's enforce blocks whose record is still open, past the grace", async () => {
    seed()
    expect(await sweepChargedBlocks(settleFn)).toMatchObject({ settled: 1, pending: 0 })
    expect(fake.row("usage_logs", LOG)!.status).toBe("committed")
    expect(check().charge_kept).toBe(true)
  })

  it("leaves another install's rows, younger ones, recorded ones and record-mode ones alone", async () => {
    seed()
    fake.tables.content_checks = [
      candidate({ runtime_env: "env-b" }),
      candidate({ created_at: new Date(Date.now() - 60_000).toISOString() }),
      candidate({ charge_kept: true }),
      candidate({ mode: "record" }),
    ]
    expect(await sweepChargedBlocks(settleFn)).toMatchObject({ settled: 0, pending: 0 })
    expect(settle.calls).toEqual([])
  })

  it("never gives up: a charge open for days is still tried, each time later as it ages, and never refunded", async () => {
    seed()
    settle.lands = false
    const blocked = Date.now() - 4 * 24 * HOUR
    check().created_at = new Date(blocked).toISOString()
    const t0 = Date.now()
    expect(await sweepChargedBlocks(settleFn, t0)).toMatchObject({ settled: 0, pending: 1 })
    expect(check()).toMatchObject({ charge_attempts: 1, charge_retry_reason: "settle_not_landed", charge_retry_at: new Date(t0 + keptChargeRetryDelayMs(t0 - blocked)).toISOString() })
    expect(keptChargeRetryDelayMs(t0 - blocked)).toBe(6 * HOUR)
    // Not due an hour later: not tried.
    expect(await sweepChargedBlocks(settleFn, t0 + HOUR)).toMatchObject({ settled: 0, pending: 0 })
    expect(settle.calls).toHaveLength(1)
    // Due again past its wait: tried again.
    expect(await sweepChargedBlocks(settleFn, t0 + 6 * HOUR + 1)).toMatchObject({ pending: 1 })
    expect(settle.calls).toHaveLength(2)
    expect(check().charge_attempts).toBe(2)
    expect(fake.row("usage_logs", LOG)!.status).toBe("reserved")
    // Once it lands, it is kept and leaves the candidates.
    settle.lands = true
    expect(await sweepChargedBlocks(settleFn, t0 + 13 * HOUR)).toMatchObject({ settled: 1 })
    expect(check().charge_kept).toBe(true)
  })

  it("the wait grows with the charge's age", () => {
    expect(keptChargeRetryDelayMs(10 * 60_000)).toBe(5 * 60_000)
    expect(keptChargeRetryDelayMs(2 * HOUR)).toBe(30 * 60_000)
    expect(keptChargeRetryDelayMs(3 * 24 * HOUR)).toBe(6 * HOUR)
  })

  it("reads never-tried and overdue rows first, at most a tick's worth: a row that keeps failing never starves a newer one", async () => {
    seed()
    const orphan = candidate({ id: "check-orphan", job_id: null })
    fake.tables.content_checks!.push(orphan)
    const real = fake
    const calls: unknown[][] = []
    db.current = {
      from: (t: string) => {
        const b = real.from(t) as unknown as Record<string, (...a: unknown[]) => unknown>
        for (const m of ["order", "or", "limit"] as const) {
          const original = b[m]!
          b[m] = (...a: unknown[]) => (calls.push([m, ...a]), original(...a))
        }
        return b
      },
    }
    const now = Date.now()
    expect(await sweepChargedBlocks(settleFn, now)).toMatchObject({ settled: 1, pending: 0 })
    expect(fake.row("content_checks", "check-orphan")!.charge_kept).toBe(false)
    expect(calls).toEqual([
      ["or", `charge_retry_at.is.null,charge_retry_at.lte.${new Date(now).toISOString()}`],
      ["order", "charge_retry_at", { ascending: true, nullsFirst: true }],
      ["order", "created_at", { ascending: true }],
      ["limit", KEPT_CHARGE_SWEEP_LIMIT],
    ])
  })

  it("past the hour it is reported, and the report comes back as new at most once a day while it stays open", async () => {
    seed()
    settle.lands = false
    const t0 = Date.now()
    check().created_at = new Date(t0 - KEPT_CHARGE_REPORT_AFTER_MS - 60_000).toISOString()
    await sweepChargedBlocks(settleFn, t0)
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-charge-not-kept", severity: "error", jobId: JOB }))
    const report = () => fake.tables.app_reports!.find((r) => r.job_id === JOB)!
    report().status = "reviewed"
    report().created_at = new Date(t0).toISOString()
    // Tried again within the day: not brought back.
    check().charge_retry_at = null
    await sweepChargedBlocks(settleFn, t0 + 2 * HOUR)
    expect(report().status).toBe("reviewed")
    // A day later and still open: brought back as new.
    check().charge_retry_at = null
    await sweepChargedBlocks(settleFn, t0 + KEPT_CHARGE_REPORT_EVERY_MS + HOUR)
    expect(report().status).toBe("new")
    expect(fake.tables.app_reports!.filter((r) => r.job_id === JOB)).toHaveLength(1)
    expect(fake.row("usage_logs", LOG)!.status).toBe("reserved")
  })

  it("a routed run's open hold is left to its routed settlement, recorded with its own reason", async () => {
    seed({ metadata: { reservation_mode: "video-route" } })
    expect(await sweepChargedBlocks(settleFn)).toMatchObject({ settled: 0, pending: 1 })
    expect(settle.calls).toEqual([])
    expect(check().charge_retry_reason).toBe("routed_pending")
  })

  it("reads nothing without credits", async () => {
    seed()
    credits.on = false
    const from = vi.fn()
    db.current = { from }
    expect(await sweepChargedBlocks(settleFn)).toEqual({ settled: 0, pending: 0, errors: 0 })
    expect(from).not.toHaveBeenCalled()
  })
})

describe("refundKeptCharge — an admin's refund, decided once against a settle running at the same moment", () => {
  it("sets the deliberate-refund precedence, gives the hold back, corrects the sentence, records it, files nothing", async () => {
    seed()
    expect(await refundKeptCharge(JOB, CHECK)).toBe("refunded")
    const job = fake.row("jobs", JOB)!
    expect(job.billing_force_refund).toBe(true)
    expect(fake.row("usage_logs", LOG)!.status).toBe("refunded")
    expect(job.error_message).toBe(CONTENT_CHECK_RESULT_MESSAGE)
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("a refund is never followed by a charge: a settle or a sweep afterwards moves nothing", async () => {
    seed()
    await refundKeptCharge(JOB, CHECK)
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("refunded-by-earlier-decision")
    fake.row("content_checks", CHECK)!.charge_kept = null
    await sweepChargedBlocks(settleFn)
    expect(settle.calls).toEqual([])
    expect(fake.row("usage_logs", LOG)!.status).toBe("refunded")
    // A second refund moves nothing either: it only finds the run refunded.
    expect(await refundKeptCharge(JOB, CHECK)).toBe("refunded")
    expect(fake.row("usage_logs", LOG)!.status).toBe("refunded")
    expect(settle.calls).toEqual([])
  })

  it("a settle that landed first wins: nothing is given back, and the precedence this call set is taken back", async () => {
    seed()
    // The sweep's settle commits the hold in the moment between this refund's precedence and its refund.
    refunds.before = () => {
      fake.row("usage_logs", LOG)!.status = "committed"
    }
    expect(await refundKeptCharge(JOB, CHECK)).toBe("already_settled")
    expect(fake.row("usage_logs", LOG)!.status).toBe("committed")
    expect(fake.row("jobs", JOB)!.billing_force_refund).toBe(false)
    expect(fake.row("jobs", JOB)!.error_message).toBe(CONTENT_CHECK_RESULT_KEPT_MESSAGE)
  })

  it("a job without the mark is not touched", async () => {
    seed({ marked: false })
    expect(await refundKeptCharge(JOB, CHECK)).toBe("not_kept")
    expect(fake.row("usage_logs", LOG)!.status).toBe("reserved")
  })

  const settledCall = () => fake.tables.usage_logs!.push({ id: "log-metered", job_id: JOB, status: "committed", credits_used: 2, metadata: {} })

  it("decides by the kept charge's own hold: a separately settled metered call of the job is not the charge settled", async () => {
    seed()
    settledCall()
    expect(await refundKeptCharge(JOB, CHECK)).toBe("refunded")
    expect(fake.row("usage_logs", LOG)!.status).toBe("refunded")
    expect(llm.refundSettledLlmCharges).toHaveBeenCalledWith(JOB)
  })

  it("when a settle wins, nothing is given back: not the hold, and not the job's settled metered calls either", async () => {
    seed()
    settledCall()
    refunds.before = () => {
      fake.row("usage_logs", LOG)!.status = "committed"
    }
    expect(await refundKeptCharge(JOB, CHECK)).toBe("already_settled")
    expect(llm.refundSettledLlmCharges).not.toHaveBeenCalled()
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBeNull()
  })

  it("a sweep that read the charge before an admin's refund and settles after it charges nothing and reports nothing", async () => {
    seed()
    // The admin's refund lands between the sweep's read and its settle: the precedence, then the hold given back.
    const racing = vi.fn(async (args: { usageLogId: string | null }) => {
      fake.row("jobs", JOB)!.billing_force_refund = true
      fake.row("usage_logs", LOG)!.status = "refunded"
      return settleFn(args)
    })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: racing, fromSweep: true })).toBe("refunded-by-earlier-decision")
    expect(fake.row("usage_logs", LOG)!.status).toBe("refunded")
    expect(reports.insertAppReport).not.toHaveBeenCalled()
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
    expect(fake.row("jobs", JOB)!.error_message).toBe(CONTENT_CHECK_RESULT_MESSAGE)
  })

  it("a refund that stopped before the hold was given back is finished by the sweep: refunded, never charged, not reported", async () => {
    seed({ forceRefund: true })
    await sweepChargedBlocks(settleFn)
    expect(settle.calls).toEqual([])
    expect(fake.row("usage_logs", LOG)!.status).toBe("refunded")
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
    expect(fake.row("jobs", JOB)!.error_message).toBe(CONTENT_CHECK_RESULT_MESSAGE)
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })
})

describe("keepBlockedCharge — what came of the charge is read from its own hold", () => {
  it("a hold another path refunded is not read as kept because another log of the job is committed", async () => {
    seed({ logStatus: "refunded" })
    fake.tables.usage_logs!.push({ id: "log-metered", job_id: JOB, status: "committed", credits_used: 2, metadata: {} })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("refunded")
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-charge-refunded" }))
  })

  it("a job with no hold at all kept nothing, and nothing went wrong: no report", async () => {
    seed({ logStatus: null })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("charged-nothing")
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })
})

describe("one hold decides everything: the job's own reservation, kept with the mark", () => {
  const row = { parent_job_id: null, input_data: {} }

  it("a job whose link names another log keeps nothing (refunded)", async () => {
    seed({ status: "processing", usageLogId: "log-other" })
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toBeNull()
  })

  it("a job with no link keeps nothing, even with a hold of its own beside it (a side hold)", async () => {
    seed({ status: "processing", usageLogId: null })
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toBeNull()
  })

  it("a committed side log beside the reserved main hold: kept on the main hold, settled and decided by it", async () => {
    seed({ status: "processing" })
    fake.tables.usage_logs!.unshift({ id: "log-side", job_id: JOB, status: "committed", credits_used: 2, metadata: {} })
    expect(await planKeptCharge(JOB, row, { funnel: "finalize", commitReplay: REPLAY })).toEqual({ replay: REPLAY, holdId: LOG })
    fake.row("jobs", JOB)!.status = "failed"
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("kept")
    expect(settle.calls[0]).toMatchObject({ usageLogId: LOG })
    expect(fake.row("usage_logs", LOG)!.status).toBe("committed")
  })

  it("decides by the hold the mark names, never another of the job's logs", async () => {
    seed({ replay: { ...REPLAY, keptHoldId: "log-kept" } })
    fake.tables.usage_logs!.push({ id: "log-kept", job_id: JOB, status: "reserved", credits_used: 30, metadata: {} })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("kept")
    expect(settle.calls[0]).toMatchObject({ usageLogId: "log-kept" })
  })

  it("a kept hold missing from the job's logs never closes the record while another of them is still reserved", async () => {
    seed({ replay: { ...REPLAY, keptHoldId: "log-gone" } })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: settleFn })).toBe("pending")
    expect(settle.calls).toEqual([])
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBeNull()
  })
})

describe("a deliberate refund is finished, never charged, and never left silent", () => {
  it("the sweep finishes a refund whose hold was not given back: the hold, then the job's settled metered calls and side holds", async () => {
    seed({ forceRefund: true })
    expect(await sweepChargedBlocks(settleFn)).toMatchObject({ settled: 1, pending: 0 })
    expect(settle.calls).toEqual([])
    expect(fake.row("usage_logs", LOG)!.status).toBe("refunded")
    expect(llm.refundSettledLlmCharges).toHaveBeenCalledWith(JOB)
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(false)
    expect(reports.insertAppReport).not.toHaveBeenCalled()
  })

  it("a refund whose hold is not given back yet says so, and keeps its precedence; the sweep finishes it", async () => {
    seed()
    refunds.noop = true
    expect(await refundKeptCharge(JOB, CHECK)).toBe("refund_pending")
    expect(fake.row("jobs", JOB)!.billing_force_refund).toBe(true)
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBeNull()
    expect(llm.refundSettledLlmCharges).not.toHaveBeenCalled()
    // Meanwhile a sweep tick that cannot refund either keeps it open, with its own reason.
    expect(await sweepChargedBlocks(settleFn)).toMatchObject({ pending: 1 })
    expect(fake.row("content_checks", CHECK)!.charge_retry_reason).toBe("refund_not_landed")
    refunds.noop = false
    fake.row("content_checks", CHECK)!.charge_retry_at = null
    expect(await sweepChargedBlocks(settleFn)).toMatchObject({ settled: 1 })
    expect(fake.row("usage_logs", LOG)!.status).toBe("refunded")
    expect(llm.refundSettledLlmCharges).toHaveBeenCalledWith(JOB)
    expect(settle.calls).toEqual([])
  })

  it("a settle already under way that lands after the refund asked: the charge stands, recorded as kept, and reported", async () => {
    seed()
    refunds.noop = true
    expect(await refundKeptCharge(JOB, CHECK)).toBe("refund_pending")
    // The settle that read the mark before the precedence commits the hold.
    fake.row("usage_logs", LOG)!.status = "committed"
    await sweepChargedBlocks(settleFn)
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(true)
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-charge-kept-despite-refund", severity: "error", jobId: JOB }))
    expect(llm.refundSettledLlmCharges).not.toHaveBeenCalled()
  })

  it("the same when the refund asks while the settle runs: never silent", async () => {
    seed()
    const racing = vi.fn(async (args: { usageLogId: string | null }) => {
      fake.row("jobs", JOB)!.billing_force_refund = true
      return settleFn(args)
    })
    expect(await keepBlockedCharge(JOB, CHECK, { settle: racing })).toBe("charged-despite-refund")
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(true)
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-charge-kept-despite-refund" }))
  })

  it("a precedence that cannot be taken back after a settle won is reported by the sweep, not left silent", async () => {
    seed()
    refunds.before = () => {
      fake.row("usage_logs", LOG)!.status = "committed"
    }
    const real = fake
    db.current = {
      from: (t: string) => {
        const b = real.from(t) as unknown as Record<string, (...a: unknown[]) => unknown>
        if (t !== "jobs") return b
        const update = b.update!
        b.update = (fields: unknown) => {
          if ((fields as Record<string, unknown>).billing_force_refund === false) {
            const failing: Record<string, unknown> = { eq: () => failing, select: async () => ({ data: null, error: { message: "down" } }) }
            return failing
          }
          return update(fields)
        }
        return b
      },
    }
    expect(await refundKeptCharge(JOB, CHECK)).toBe("already_settled")
    expect(fake.row("jobs", JOB)!.billing_force_refund).toBe(true)
    await sweepChargedBlocks(settleFn)
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(true)
    expect(reports.insertAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "content-check-charge-kept-despite-refund" }))
  })
})

describe("a database without migration 940 yet (staging runs ahead of production's migrations)", () => {
  function missingColumns() {
    const real = fake
    const answer = { data: null, error: { code: "42703", message: "column content_checks.charge_attempts does not exist" } }
    db.current = {
      from: (t: string) => {
        if (t !== "content_checks") return real.from(t)
        const chain: Record<string, unknown> = new Proxy({}, { get: (_o, key) => (key === "limit" ? async () => answer : key === "then" ? undefined : () => chain) })
        return chain
      },
    }
  }

  it("the sweep has nothing to do, and logs nothing", async () => {
    seed()
    missingColumns()
    const error = vi.spyOn(console, "error")
    error.mockClear()
    expect(await sweepChargedBlocks(settleFn)).toEqual({ settled: 0, pending: 0, errors: 0 })
    expect(error).not.toHaveBeenCalled()
    expect(settle.calls).toEqual([])
  })

  it("the admin list is empty", async () => {
    seed()
    missingColumns()
    expect(await readOpenKeptCharges(50)).toEqual([])
  })
})

describe("the record and its report", () => {
  it("the report of an open charge is resolved when the charge closes", async () => {
    seed()
    settle.lands = false
    const t0 = Date.now()
    fake.row("content_checks", CHECK)!.created_at = new Date(t0 - KEPT_CHARGE_REPORT_AFTER_MS - 60_000).toISOString()
    await sweepChargedBlocks(settleFn, t0)
    expect(fake.tables.app_reports!.find((r) => r.job_id === JOB)!.status).toBe("new")
    settle.lands = true
    fake.row("content_checks", CHECK)!.charge_retry_at = null
    await sweepChargedBlocks(settleFn, t0 + 60_000)
    expect(fake.row("content_checks", CHECK)!.charge_kept).toBe(true)
    expect(fake.tables.app_reports!.find((r) => r.job_id === JOB)!.status).toBe("resolved")
  })

  it("the count of tries is a compare-and-set: two sweeps that read the same count add one, not two", async () => {
    seed()
    const charge = { checkId: CHECK, jobId: JOB, blockedAt: new Date().toISOString(), attempts: 0 }
    await keptChargeStillOpen(charge, "settle_not_landed", Date.now())
    await keptChargeStillOpen(charge, "settle_not_landed", Date.now())
    expect(fake.row("content_checks", CHECK)!.charge_attempts).toBe(1)
  })
})
