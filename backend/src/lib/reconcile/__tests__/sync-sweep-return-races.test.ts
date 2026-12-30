// @test-units-by-name names no node type: it commits and refunds usage logs through CreditsService
/**
 * The live sweep's return of a cost-unknown hold (`returned`), against every
 * writer that can race it, on a fake database that applies each write's own
 * filters. What a person reads (the job's sentence) and what an admin reads
 * (the reports) must be true in every interleaving:
 *  - the flip is pinned to the call stamp the cron judged stale, so a beat
 *    since the cron's read makes it miss and nothing is returned this pass;
 *  - the flip writes the sentence that makes no claim about credits; only a
 *    job whose metered holds THIS sweep's refund moved — every one of them —
 *    is rewritten to the sentence that says its credits came back;
 *  - the returned report lists only the logs this refund moved; a log another
 *    writer committed is reported as charged by that writer.
 *
 * The writers: the route's own late settle (commits the log at its actual,
 * then marks the job completed while it is live), a peer sweep running older
 * code or with the setting off (commits the hold whole, then fails the job
 * while it is live), and the call's own heartbeat (moves the stamp while the
 * job is live). Each is placed before this sweep's flip, between its flip and
 * its refund, and after its refund.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const JOB = "11111111-1111-4111-8111-111111111111"
const LOG = "22222222-2222-4222-8222-222222222222"
const LOG2 = "33333333-3333-4333-8333-333333333333"
const S = "2026-12-14T09:00:00.000Z"
const WATCHED = "anthropic-sync-heartbeat"
const COST_UNKNOWN = "metered_settle_retry:cost-unknown: confirmed metered + call started (cost unknown)"

type Row = Record<string, unknown>

const h = vi.hoisted(() => {
  const db = {
    job: {} as Record<string, unknown>,
    logs: [] as Array<Record<string, unknown>>,
    reports: [] as Array<Record<string, unknown>>,
    /** Hooks: run once, at the named point of this sweep's own run (may be async: the real route's code runs in them). */
    beforeSettleRead: null as null | (() => unknown),
    beforeFlip: null as null | (() => unknown),
    afterFlip: null as null | (() => unknown),
    beforeRefund: null as null | (() => unknown),
    afterRefund: null as null | (() => unknown),
    /** Make this sweep's refund of a log fail (the log stays reserved). */
    refundFails: new Set<string>(),
    /** Answer every pinned flip (one carrying the nothing-billed filter) with an error, as a database that refuses the filter would. */
    pinnedFlipErrors: false,
    /** Fail this many reads of the row's billing made after the job failed (the return's second read). */
    billingRereadFails: 0,
    /** Fail every read of one log's state (`status, credits_charged`) while set. */
    logStateReadsFail: false,
    /** How many times the job's kind was read on its own (`select("provider_kind")`). */
    kindReads: 0,
    /** Make only the first refund of a log fail; run `onRefundMiss` when it does. */
    refundFailsOnce: new Set<string>(),
    onRefundMiss: null as null | (() => unknown),
  }
  type Filter = (row: Record<string, unknown>) => boolean
  /** One `col.op.value` of a PostgREST `or=(…)` list: `is.null`, `lte.N`, `eq.V`; `col->>key` reads a JSON key as text. */
  const orTerm = (term: string): Filter => {
    const m = /^([a-z_]+)(?:->>([a-z_]+))?\.(is|lte|eq)\.(.+)$/.exec(term)
    if (!m) throw new Error(`fake: unsupported or-term ${term}`)
    const [, col, key, op, val] = m
    return (r) => {
      const base = r[col!]
      const raw = key ? (base && typeof base === "object" ? (base as Record<string, unknown>)[key] : undefined) : base
      const v = key && raw !== undefined && raw !== null ? String(raw) : raw
      if (op === "is") return (v ?? null) === null
      if (op === "eq") return v === val
      return typeof v === "number" && v <= Number(val)
    }
  }
  const take = async (hook: null | (() => unknown), clear: () => void) => {
    if (!hook) return
    clear()
    await hook()
  }
  const chain = (table: string) => {
    const filters: Filter[] = []
    let patch: Record<string, unknown> | null = null
    let selecting = false
    let columns = ""
    const c: Record<string, unknown> = {}
    c.select = (cols?: string) => ((selecting = true), (columns = cols ?? ""), c)
    /** Split a PostgREST list at its top-level commas (an `and(…)` keeps its own). */
    const split = (list: string): string[] => {
      const out: string[] = []
      let depth = 0
      let cur = ""
      for (const ch of list) {
        if (ch === "," && depth === 0) {
          out.push(cur)
          cur = ""
          continue
        }
        if (ch === "(") depth++
        if (ch === ")") depth--
        cur += ch
      }
      return [...out, cur]
    }
    const parse = (term: string): Filter => {
      const nested = /^and\((.*)\)$/.exec(term)
      if (!nested) return orTerm(term)
      const all = split(nested[1]!).map(parse)
      return (r) => all.every((t) => t(r))
    }
    let hasOr = false
    c.or = (expr: string) => {
      hasOr = true
      const terms = split(expr).map(parse)
      filters.push((r) => terms.some((t) => t(r)))
      return c
    }
    c.update = (v: Record<string, unknown>) => ((patch = v), c)
    c.eq = (col: string, val: unknown) => (filters.push((r) => r[col] === val), c)
    c.in = (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), c)
    c.is = (col: string, val: unknown) => (filters.push((r) => (r[col] ?? null) === val), c)
    c.limit = () => c
    c.order = () => c
    const rows = (): Array<Record<string, unknown>> => (table === "jobs" ? [db.job] : table === "usage_logs" ? db.logs : [])
    const run = async (): Promise<{ data: unknown; error: unknown }> => {
      if (table === "app_settings") return { data: [{ key: "metered_sweep_return_unknown_cost", value: true }], error: null }
      if (table === "app_settings_version") return { data: null, error: null }
      // The settle's read of the job's reserved holds (the first thing the sweep reads of them).
      if (table === "usage_logs" && !patch && columns === "id, action, credits_used") await take(db.beforeSettleRead, () => { db.beforeSettleRead = null })
      // The return's second read of the row's billing: the first billing read after the job failed.
      if (table === "jobs" && !patch && columns.includes("llm_billing") && db.job.status === "failed") {
        await take(db.afterFlip, () => { db.afterFlip = null })
        if (db.billingRereadFails > 0) {
          db.billingRereadFails--
          return { data: null, error: { message: "timeout" } }
        }
      }
      if (table === "usage_logs" && !patch && columns === "status, credits_charged" && db.logStateReadsFail) return { data: null, error: { message: "timeout" } }
      if (table === "jobs" && !patch && columns === "provider_kind") db.kindReads++
      // The first failed flip of the job is this sweep's own (the peer's runs inside a hook).
      if (table === "jobs" && patch?.status === "failed") await take(db.beforeFlip, () => { db.beforeFlip = null })
      if (table === "jobs" && patch?.status === "failed" && hasOr && db.pinnedFlipErrors) return { data: null, error: { message: "failed to parse logic tree" } }
      const matched = rows().filter((r) => filters.every((f) => f(r)))
      if (patch) {
        for (const r of matched) Object.assign(r, patch)
        return { data: selecting ? matched.map((r) => ({ id: r.id, user_id: r.user_id ?? null, server_output: null })) : null, error: null }
      }
      // Copies, as a real read answers: a row read earlier does not change under its reader.
      return { data: matched.map((r) => ({ ...r })), error: null }
    }
    c.maybeSingle = async () => {
      const r = await run()
      const list = Array.isArray(r.data) ? r.data : []
      return { data: list[0] ?? null, error: r.error }
    }
    c.single = c.maybeSingle
    c.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => run().then(resolve, reject)
    return c
  }
  return { db, from: (t: string) => chain(t) }
})

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: h.from, rpc: vi.fn() } }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn(async (r: Record<string, unknown>) => (h.db.reports.push(r), true)) }))
vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../config.js")>()),
  hasCredits: () => true,
}))
// The route's own code runs as written below; only its price and display figure are fixed here.
vi.mock("@/ee/billing/credit-anomaly.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../ee/billing/credit-anomaly.js")>()),
  computeActualCredits: vi.fn(async () => 24),
}))
vi.mock("@/lib/job-cost-columns.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../job-cost-columns.js")>()),
  jobCostColumns: vi.fn(async (cost: number | null | undefined) => (cost === undefined ? {} : { provider_cost: cost })),
}))

const { CreditsService } = await import("../../../ee/billing/credits.js")
const { SWEPT_JOB_MESSAGE, SWEPT_SETTLED_JOB_MESSAGE, sweepStaleSyncJob } = await import("../sync-sweep.js")
const { invalidateSettingsCache } = await import("../../app-settings.js")
const { recordMeteredJobOutput } = await import("../../metered-text-route.js")
const { settleLlmUsageLogImpl } = await import("../../../ee/billing/llm-billing-impl.js")
const { completeSettledSyncJob } = await import("../../metered-sync-completion.js")
type Spend = Parameters<typeof settleLlmUsageLogImpl>[3]

const log = (id: string, hold: number): Row => ({ id, job_id: JOB, action: "llm-chat:claude-fable-5", credits_used: hold, status: "reserved", credits_charged: null })
const logOf = (id: string) => h.db.logs.find((l) => l.id === id)!

/** The route's own late settle: the log committed at its actual, then the job completed while it is live. */
const routeLateSettle = (id = LOG) => () => {
  const l = logOf(id)
  if (l.status === "reserved") Object.assign(l, { status: "committed", credits_charged: 24 })
  if (["pending", "queued", "processing"].includes(h.db.job.status as string)) Object.assign(h.db.job, { status: "completed" })
}
/** A peer sweep on older code (or the setting off): the hold committed whole, then the job failed while it is live. */
const peerWholeCommit = (id = LOG) => () => {
  const l = logOf(id)
  if (l.status === "reserved") Object.assign(l, { status: "committed", credits_charged: l.credits_used })
  if (["pending", "queued", "processing"].includes(h.db.job.status as string)) Object.assign(h.db.job, { status: "failed", error_message: SWEPT_SETTLED_JOB_MESSAGE })
}
/** The call's heartbeat: the stamp moved while the job is live and watched. */
const beat = () => () => {
  if (["pending", "queued", "processing"].includes(h.db.job.status as string) && h.db.job.provider_kind === WATCHED) {
    h.db.job.provider_call_started_at = "2026-12-14T10:01:00.000Z"
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
  invalidateSettingsCache()
  h.db.job = {
    id: JOB,
    user_id: "user-1",
    status: "pending",
    provider_kind: WATCHED,
    provider_call_started_at: S,
    finalize_claimed_at: null,
    provider_cost: null,
    llm_billing: null,
    reconcile_attempts: 4,
    reconcile_last_error: COST_UNKNOWN,
    error_message: null,
  }
  h.db.logs = [log(LOG, 368)]
  h.db.reports = []
  h.db.beforeSettleRead = null
  h.db.beforeFlip = null
  h.db.afterFlip = null
  h.db.beforeRefund = null
  h.db.afterRefund = null
  h.db.refundFails = new Set()
  h.db.refundFailsOnce = new Set()
  h.db.onRefundMiss = null
  h.db.pinnedFlipErrors = false
  h.db.billingRereadFails = 0
  h.db.logStateReadsFail = false
  h.db.kindReads = 0
  // A commit lands only on a reserved log (the RPC's own CAS).
  vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => {
    const l = logOf(id)
    if (l.status !== "reserved") return undefined
    Object.assign(l, { status: "committed", credits_charged: actual })
    return { charged: actual as number, collectedOverHold: 0, shortfall: 0 }
  })
  // A refund moves only a reserved log; the hooks run around this sweep's refunds.
  vi.spyOn(CreditsService, "refundCredits").mockImplementation(async (id) => {
    if (h.db.beforeRefund) {
      const hook = h.db.beforeRefund
      h.db.beforeRefund = null
      await hook()
    }
    const l = logOf(id)
    if (h.db.refundFailsOnce.has(id)) {
      h.db.refundFailsOnce.delete(id)
      const miss = h.db.onRefundMiss
      h.db.onRefundMiss = null
      await miss?.()
    } else if (l.status === "reserved" && !h.db.refundFails.has(id)) Object.assign(l, { status: "refunded" })
    if (h.db.afterRefund) {
      const hook = h.db.afterRefund
      h.db.afterRefund = null
      await hook()
    }
  })
})

/** Every report carries the name an admin looks for it by: the sweep's, or the settle's for the one a route's late settle files. */
afterEach(() => {
  for (const { kind, node } of h.db.reports) {
    expect({ kind, node }).toEqual({ kind, node: kind === "metered-settle-found-hold-returned" ? "llm-billing-settle" : "llm-billing-sweep" })
  }
})

/** One pass of the live sweep over the row as the cron read it. */
const sweep = () =>
  sweepStaleSyncJob({
    id: JOB,
    provider_kind: WATCHED,
    reconcile_attempts: 4,
    reconcile_last_error: COST_UNKNOWN,
    provider_call_started_at: S,
    finalize_claimed_at: null,
  })

const kinds = () => h.db.reports.map((r) => r.kind)
const reportedLogs = (kind: string) => h.db.reports.filter((r) => r.kind === kind).map((r) => (r.payload as { usageLogId: unknown }).usageLogId)

describe("the returned verdict, against every writer that can race it", () => {
  it("no race: the flip, then the refund moves the hold — the credits-returned sentence, one returned report", async () => {
    await sweep()
    expect(h.db.job).toMatchObject({ status: "failed", error_message: SWEPT_JOB_MESSAGE })
    expect(logOf(LOG).status).toBe("refunded")
    expect(kinds()).toEqual(["metered-hold-returned-at-cap"])
    expect(reportedLogs("metered-hold-returned-at-cap")).toEqual([LOG])
  })

  it("a beat between the cron's read and the flip: the pinned flip misses — nothing returned, nothing written, nothing reported", async () => {
    h.db.beforeFlip = beat()
    await sweep()
    expect(h.db.job.status).toBe("pending")
    expect(h.db.job.error_message).toBeNull()
    expect(logOf(LOG).status).toBe("reserved")
    expect(h.db.reports).toEqual([])
  })

  it("the route's late settle before the flip: the job is completed and charged; the flip misses; nothing returned or reported", async () => {
    h.db.beforeFlip = routeLateSettle()
    await sweep()
    expect(h.db.job.status).toBe("completed")
    expect(logOf(LOG)).toMatchObject({ status: "committed", credits_charged: 24 })
    expect(h.db.reports).toEqual([])
  })

  it("a peer's whole commit before the flip: the peer's failure and charge stand; this flip misses; nothing returned or reported by this sweep", async () => {
    h.db.beforeFlip = peerWholeCommit()
    await sweep()
    expect(h.db.job).toMatchObject({ status: "failed", error_message: SWEPT_SETTLED_JOB_MESSAGE })
    expect(logOf(LOG)).toMatchObject({ status: "committed", credits_charged: 368 })
    expect(h.db.reports).toEqual([])
  })

  it.each([
    ["the route's late settle", routeLateSettle(), 24],
    ["a peer's whole commit", peerWholeCommit(), 368],
  ])("%s between the flip and the refund: charged by that writer — the sentence that claims nothing about credits, a charged-by-another-writer report", async (_name, event, charged) => {
    h.db.beforeRefund = event
    await sweep()
    expect(h.db.job).toMatchObject({ status: "failed", error_message: SWEPT_SETTLED_JOB_MESSAGE })
    expect(logOf(LOG)).toMatchObject({ status: "committed", credits_charged: charged })
    expect(kinds()).toEqual(["metered-hold-charged-by-another-writer"])
    expect(h.db.reports[0]!.payload).toMatchObject({ usageLogId: LOG, charged, attempts: 5 })
  })

  it.each([
    ["the route's late settle", routeLateSettle()],
    ["a peer's whole commit", peerWholeCommit()],
    ["a beat", beat()],
  ])("%s after the refund: it lands on nothing — the hold stays returned, the credits-returned sentence, one returned report", async (_name, event) => {
    h.db.afterRefund = event
    await sweep()
    expect(h.db.job).toMatchObject({ status: "failed", error_message: SWEPT_JOB_MESSAGE })
    expect(logOf(LOG).status).toBe("refunded")
    expect(kinds()).toEqual(["metered-hold-returned-at-cap"])
  })

  it("a beat between the flip and the refund lands on nothing (the job is no longer live): the hold is returned", async () => {
    h.db.beforeRefund = beat()
    await sweep()
    expect(h.db.job).toMatchObject({ status: "failed", error_message: SWEPT_JOB_MESSAGE, provider_call_started_at: S })
    expect(logOf(LOG).status).toBe("refunded")
  })
})

/**
 * Every ordering of the two writers that can charge the hold — the route's own
 * late settle (L) and a peer sweep's whole commit (P) — around this sweep's
 * flip (F) and refund (R): each writer before the flip, between the flip and
 * the refund, or after the refund; two writers in one slot in both orders.
 * Twelve orderings. A writer placed after a flip that missed acts once the
 * pass is over (there is no refund for it to precede).
 */
type Writer = "L" | "P"
type Slots = { beforeFlip: Writer[]; flipToRefund: Writer[]; afterRefund: Writer[] }
type Outcome = { status: string; sentence: string | null; log: { status: string; credits_charged: number | null }; reports: Array<{ kind: string; charged?: number }> }
const COMPLETED_BY_ROUTE: Outcome = { status: "completed", sentence: null, log: { status: "committed", credits_charged: 24 }, reports: [] }
const FAILED_BY_PEER: Outcome = { status: "failed", sentence: SWEPT_SETTLED_JOB_MESSAGE, log: { status: "committed", credits_charged: 368 }, reports: [] }
const CHARGED_BY_ROUTE: Outcome = { status: "failed", sentence: SWEPT_SETTLED_JOB_MESSAGE, log: { status: "committed", credits_charged: 24 }, reports: [{ kind: "metered-hold-charged-by-another-writer", charged: 24 }] }
const CHARGED_BY_PEER: Outcome = { status: "failed", sentence: SWEPT_SETTLED_JOB_MESSAGE, log: { status: "committed", credits_charged: 368 }, reports: [{ kind: "metered-hold-charged-by-another-writer", charged: 368 }] }
const RETURNED: Outcome = { status: "failed", sentence: SWEPT_JOB_MESSAGE, log: { status: "refunded", credits_charged: null }, reports: [{ kind: "metered-hold-returned-at-cap" }] }
const ORDERINGS: Array<[string, Slots, Outcome]> = [
  ["L P F R", { beforeFlip: ["L", "P"], flipToRefund: [], afterRefund: [] }, COMPLETED_BY_ROUTE],
  ["P L F R", { beforeFlip: ["P", "L"], flipToRefund: [], afterRefund: [] }, FAILED_BY_PEER],
  ["L F P R", { beforeFlip: ["L"], flipToRefund: ["P"], afterRefund: [] }, COMPLETED_BY_ROUTE],
  ["L F R P", { beforeFlip: ["L"], flipToRefund: [], afterRefund: ["P"] }, COMPLETED_BY_ROUTE],
  ["P F L R", { beforeFlip: ["P"], flipToRefund: ["L"], afterRefund: [] }, FAILED_BY_PEER],
  ["P F R L", { beforeFlip: ["P"], flipToRefund: [], afterRefund: ["L"] }, FAILED_BY_PEER],
  ["F L P R", { beforeFlip: [], flipToRefund: ["L", "P"], afterRefund: [] }, CHARGED_BY_ROUTE],
  ["F P L R", { beforeFlip: [], flipToRefund: ["P", "L"], afterRefund: [] }, CHARGED_BY_PEER],
  ["F L R P", { beforeFlip: [], flipToRefund: ["L"], afterRefund: ["P"] }, CHARGED_BY_ROUTE],
  ["F P R L", { beforeFlip: [], flipToRefund: ["P"], afterRefund: ["L"] }, CHARGED_BY_PEER],
  ["F R L P", { beforeFlip: [], flipToRefund: [], afterRefund: ["L", "P"] }, RETURNED],
  ["F R P L", { beforeFlip: [], flipToRefund: [], afterRefund: ["P", "L"] }, RETURNED],
]

describe("every ordering of the route's late settle (L) and a peer's whole commit (P) around this sweep's flip (F) and refund (R)", () => {
  const act = (writers: Writer[]) => () => {
    for (const w of writers) (w === "L" ? routeLateSettle() : peerWholeCommit())()
  }
  const read = (): Outcome => ({
    status: h.db.job.status as string,
    sentence: (h.db.job.error_message as string | null) ?? null,
    log: { status: logOf(LOG).status as string, credits_charged: (logOf(LOG).credits_charged as number | null) ?? null },
    reports: h.db.reports.map((r) => {
      const charged = (r.payload as { charged?: number }).charged
      return charged === undefined ? { kind: r.kind as string } : { kind: r.kind as string, charged }
    }),
  })

  it.each(ORDERINGS)("%s", async (_order, slots, expected) => {
    if (slots.beforeFlip.length) h.db.beforeFlip = act(slots.beforeFlip)
    if (slots.flipToRefund.length) h.db.beforeRefund = act(slots.flipToRefund)
    if (slots.afterRefund.length) h.db.afterRefund = act(slots.afterRefund)
    await sweep()
    // A flip that missed has no refund: the writers placed after it act now.
    for (const hook of [h.db.beforeRefund, h.db.afterRefund]) await hook?.()
    h.db.beforeRefund = null
    h.db.afterRefund = null
    expect(read()).toEqual(expected)

    // A second pass over the row as the cron read it changes nothing and reports nothing again.
    await sweep()
    expect(read()).toEqual(expected)
  })
})

/**
 * A route that is in fact alive and finishing while the sweep returns its
 * hold (its beats stopped: a stalled process). The route's own code runs, as
 * it is: it records its answer and what the call cost on the job with no
 * status condition (`recordMeteredJobOutput`) — the evidence (E) — then
 * settles (C): it commits its hold at its actual, writes the billing columns
 * (again with no status condition), and marks the job completed while it is
 * live; a commit that finds the hold already refunded charges nothing and is
 * reported by the settle itself (`metered-settle-found-hold-returned`).
 * E and C are placed at each point of the sweep's pass, C never before E:
 * before the settle's read (s0), between it and the flip (s1), between the
 * flip and the return's second read of the billing (s2), between that read and
 * the refund (s3), after the refund (s4). Fifteen orderings. A writer placed
 * at a point the pass never reached acts once the pass is over.
 */
const ROUTE_COST = 0.012
const routeSpend = {
  billedAnything: true,
  attempts: [{ lane: "direct", modelId: "claude-fable-5" }],
  record: { costUsd: ROUTE_COST, source: "provider-usage", calls: 1, lanes: ["direct"] },
} as unknown as Spend
const routeEvidence = () => recordMeteredJobOutput(JOB, { text: "the whole answer" }, ROUTE_COST)
const routeSettle = async () => {
  const settled = await settleLlmUsageLogImpl(LOG, JOB, "llm-chat:claude-fable-5", routeSpend, 368)
  if (settled.outcome === "charged") await completeSettledSyncJob(JOB)
}
type Slot = "s0" | "s1" | "s2" | "s3" | "s4"
type Read = { status: string; sentence: string | null; charged: number | null; reports: string[] }
const CLAIM_FREE = SWEPT_SETTLED_JOB_MESSAGE
const COMPLETED: Read = { status: "completed", sentence: null, charged: 24, reports: [] }
const ROUTE_ORDERINGS: Array<[Slot, Slot, Read]> = [
  // Evidence before the settle's read: a billed job — settled at its actual, never returned.
  ["s0", "s0", COMPLETED],
  ["s0", "s1", COMPLETED],
  ["s0", "s2", { status: "failed", sentence: CLAIM_FREE, charged: 24, reports: [] }],
  ["s0", "s3", { status: "failed", sentence: CLAIM_FREE, charged: 24, reports: [] }],
  ["s0", "s4", { status: "failed", sentence: CLAIM_FREE, charged: 24, reports: [] }],
  // Evidence between the read and the flip: the flip (pinned to nothing billed) misses; the route completes.
  ["s1", "s1", COMPLETED],
  ["s1", "s2", COMPLETED],
  ["s1", "s3", COMPLETED],
  ["s1", "s4", COMPLETED],
  // Evidence between the flip and the second read: charged, never refunded.
  ["s2", "s2", { status: "failed", sentence: CLAIM_FREE, charged: 24, reports: ["metered-hold-charged-by-another-writer"] }],
  ["s2", "s3", { status: "failed", sentence: CLAIM_FREE, charged: 24, reports: ["metered-hold-charged-when-billing-arrived"] }],
  ["s2", "s4", { status: "failed", sentence: CLAIM_FREE, charged: 24, reports: ["metered-hold-charged-when-billing-arrived"] }],
  // Evidence after the second read, the route's commit before the refund: that writer's charge.
  ["s3", "s3", { status: "failed", sentence: CLAIM_FREE, charged: 24, reports: ["metered-hold-charged-by-another-writer"] }],
  // The route's commit after the refund: nothing charged, the answer went out free — and the admins are told.
  ["s3", "s4", { status: "failed", sentence: SWEPT_JOB_MESSAGE, charged: null, reports: ["metered-settle-found-hold-returned", "metered-hold-returned-at-cap"] }],
  ["s4", "s4", { status: "failed", sentence: SWEPT_JOB_MESSAGE, charged: null, reports: ["metered-settle-found-hold-returned", "metered-hold-returned-at-cap"] }],
]

describe("a route alive and finishing while the sweep returns its hold: evidence (E) and its settle (C) at every point of the pass", () => {
  const readNow = (): Read => ({
    status: h.db.job.status as string,
    sentence: (h.db.job.error_message as string | null) ?? null,
    charged: logOf(LOG).status === "committed" ? (logOf(LOG).credits_charged as number) : null,
    reports: h.db.reports.map((r) => r.kind as string).sort(),
  })
  const place = (slot: Slot, fn: () => Promise<unknown>) => {
    const prev = { s0: h.db.beforeSettleRead, s1: h.db.beforeFlip, s2: h.db.afterFlip, s3: h.db.beforeRefund, s4: h.db.afterRefund }[slot]
    const run = async () => {
      await prev?.()
      await fn()
    }
    if (slot === "s0") h.db.beforeSettleRead = run
    if (slot === "s1") h.db.beforeFlip = run
    if (slot === "s2") h.db.afterFlip = run
    if (slot === "s3") h.db.beforeRefund = run
    if (slot === "s4") h.db.afterRefund = run
  }

  it.each(ROUTE_ORDERINGS)("E at %s, C at %s", async (e, c, expected) => {
    place(e, routeEvidence)
    place(c, routeSettle)
    await sweep()
    // Points the pass never reached: their writers act now, in order.
    for (const hook of [h.db.beforeSettleRead, h.db.beforeFlip, h.db.afterFlip, h.db.beforeRefund, h.db.afterRefund]) await hook?.()
    h.db.beforeSettleRead = h.db.beforeFlip = h.db.afterFlip = h.db.beforeRefund = h.db.afterRefund = null
    expect(readNow()).toEqual({ ...expected, reports: [...expected.reports].sort() })
    // The person never reads that credits came back unless nothing was charged.
    if (readNow().sentence === SWEPT_JOB_MESSAGE) expect(logOf(LOG).status).toBe("refunded")

    // A second pass over the row as the cron read it changes nothing and reports nothing again.
    const before = readNow()
    await sweep()
    expect(readNow()).toEqual(before)
  })
})

describe("a settle that finds its hold already refunded", () => {
  it.each([
    [WATCHED, ["metered-settle-found-hold-returned"]],
    ["anthropic-sync", []],
    ["pre-task", []],
  ])("reports it for a job of kind %s: %j (only the live sweep's returns, on the watched kind)", async (kind, expected) => {
    h.db.job.provider_kind = kind
    logOf(LOG).status = "refunded"
    const settled = await settleLlmUsageLogImpl(LOG, JOB, "llm-chat:claude-fable-5", routeSpend, 368)
    expect(settled.outcome).toBe("unsettled")
    expect(kinds()).toEqual(expected)
  })

  it("a commit that misses for another cause (the hold still reserved): nothing new — the job is not read, nothing is reported", async () => {
    h.db.job.provider_kind = "anthropic-sync"
    vi.mocked(CreditsService.commitCredits).mockResolvedValueOnce(undefined)
    const settled = await settleLlmUsageLogImpl(LOG, JOB, "llm-chat:claude-fable-5", routeSpend, 368)
    expect(settled.outcome).toBe("unsettled")
    expect(logOf(LOG).status).toBe("reserved")
    expect(h.db.kindReads).toBe(0)
    expect(h.db.reports).toEqual([])
  })
})

/** One pass of the live sweep over the row as the cron reads it now. */
const sweepAsRead = () =>
  sweepStaleSyncJob({
    id: JOB,
    provider_kind: h.db.job.provider_kind as string,
    reconcile_attempts: h.db.job.reconcile_attempts as number,
    reconcile_last_error: h.db.job.reconcile_last_error as string | null,
    provider_call_started_at: h.db.job.provider_call_started_at as string | null,
    finalize_claimed_at: (h.db.job.finalize_claimed_at as string | null) ?? null,
  })

describe("a returned flip that keeps missing or erroring", () => {
  it("errors every time (a filter the database refuses): each pass counts, and after the last retry one report and the setting-off rule — the hold charged whole, the claim-free sentence", async () => {
    h.db.pinnedFlipErrors = true
    await sweepAsRead()
    await sweepAsRead()
    expect(h.db.job).toMatchObject({ status: "pending", reconcile_attempts: 6 })
    expect(h.db.reports).toEqual([])
    await sweepAsRead()
    expect(h.db.job).toMatchObject({ status: "failed", error_message: SWEPT_SETTLED_JOB_MESSAGE })
    expect(logOf(LOG)).toMatchObject({ status: "committed", credits_charged: 368 })
    expect(kinds()).toEqual(["metered-return-flip-gave-up"])
    expect(h.db.reports[0]!.payload).toMatchObject({ why: "error" })
  })

  it("misses every time with the row unchanged (a billing shape the settle reads as unbilled and the pin as billed): the same", async () => {
    h.db.job.provider_cost = Number.NaN
    await sweepAsRead()
    await sweepAsRead()
    expect(h.db.job).toMatchObject({ status: "pending", reconcile_attempts: 6 })
    expect(h.db.reports).toEqual([])
    await sweepAsRead()
    expect(h.db.job).toMatchObject({ status: "failed", error_message: SWEPT_SETTLED_JOB_MESSAGE })
    expect(logOf(LOG)).toMatchObject({ status: "committed", credits_charged: 368 })
    expect(kinds()).toEqual(["metered-return-flip-gave-up"])
    expect(h.db.reports[0]!.payload).toMatchObject({ why: "missed" })
  })

  it("a miss that clears on the next pass: counted, then returned as usual — no report of its own, no fallback", async () => {
    h.db.beforeFlip = beat()
    await sweepAsRead()
    expect(h.db.job).toMatchObject({ status: "pending", reconcile_attempts: 5 })
    await sweepAsRead()
    expect(h.db.job).toMatchObject({ status: "failed", error_message: SWEPT_JOB_MESSAGE })
    expect(logOf(LOG).status).toBe("refunded")
    expect(kinds()).toEqual(["metered-hold-returned-at-cap"])
  })
})

describe("every hold of the return ends in exactly one true report", () => {
  it("the row's billing cannot be read again after the flip: the holds are returned as with nothing billed (the flip proved nothing was), and the report says the billing was not read again", async () => {
    h.db.billingRereadFails = 2
    await sweep()
    expect(logOf(LOG).status).toBe("refunded")
    expect(kinds()).toEqual(["metered-hold-returned-at-cap"])
    expect(h.db.reports[0]!.payload).toMatchObject({ billingReread: "failed" })
    expect(String(h.db.reports[0]!.title)).toMatch(/could not be read again/)
    expect(h.db.job.error_message).toBe(SWEPT_JOB_MESSAGE)
  })

  it("a hold that is not metered and whose refund does not land: one report of its own, and the sentence that claims nothing about credits", async () => {
    const OTHER = "44444444-4444-4444-8444-444444444444"
    h.db.logs = [log(LOG, 368), { ...log(OTHER, 5), action: "file-links" }]
    h.db.refundFails.add(OTHER)
    await sweep()
    expect(logOf(LOG).status).toBe("refunded")
    expect(kinds().sort()).toEqual(["hold-return-unconfirmed", "metered-hold-returned-at-cap"])
    expect(reportedLogs("hold-return-unconfirmed")).toEqual([OTHER])
    expect(h.db.job.error_message).toBe(SWEPT_SETTLED_JOB_MESSAGE)
  })

  it("billed after the flip, the sweep's own commit lands but its read-back fails: reported as charged (the receipt says so), never as not confirmed", async () => {
    h.db.afterFlip = async () => {
      await routeEvidence()
      h.db.logStateReadsFail = true
    }
    await sweep()
    expect(logOf(LOG)).toMatchObject({ status: "committed", credits_charged: 24 })
    expect(kinds()).toEqual(["metered-hold-charged-when-billing-arrived"])
    expect(h.db.reports[0]!.payload).toMatchObject({ charged: 24, readBack: "failed" })
  })
})

describe("what the reports name", () => {
  it("two holds, one charged by another writer before the refund: the claim-free sentence; the returned report names only the hold this refund moved", async () => {
    h.db.logs = [log(LOG, 368), log(LOG2, 12)]
    h.db.beforeRefund = peerWholeCommit(LOG2)
    await sweep()
    expect(h.db.job.error_message).toBe(SWEPT_SETTLED_JOB_MESSAGE)
    expect(reportedLogs("metered-hold-returned-at-cap")).toEqual([LOG])
    expect(reportedLogs("metered-hold-charged-by-another-writer")).toEqual([LOG2])
  })

  it("a hold refunded for another reason before this sweep's return is not listed as returned by it", async () => {
    h.db.logs = [log(LOG, 368), log(LOG2, 12)]
    h.db.beforeFlip = () => {
      logOf(LOG2).status = "refunded"
    }
    await sweep()
    expect(reportedLogs("metered-hold-returned-at-cap")).toEqual([LOG])
  })

  it("a refund that lands only when asked again: one report, of where the hold ended (returned) — never an interim 'unconfirmed'", async () => {
    h.db.refundFailsOnce.add(LOG)
    await sweep()
    expect(logOf(LOG).status).toBe("refunded")
    expect(kinds()).toEqual(["metered-hold-returned-at-cap"])
    expect(h.db.job.error_message).toBe(SWEPT_JOB_MESSAGE)
  })

  it("a refund that misses while the route commits the hold: one report, of where it ended (that writer's charge)", async () => {
    h.db.refundFailsOnce.add(LOG)
    h.db.onRefundMiss = routeLateSettle()
    await sweep()
    expect(logOf(LOG)).toMatchObject({ status: "committed", credits_charged: 24 })
    expect(kinds()).toEqual(["metered-hold-charged-by-another-writer"])
    expect(h.db.job.error_message).toBe(SWEPT_SETTLED_JOB_MESSAGE)
  })

  it("a refund that does not move the hold: the claim-free sentence and a report that the return is unconfirmed — never the credits-returned sentence", async () => {
    h.db.refundFails.add(LOG)
    await sweep()
    expect(h.db.job.error_message).toBe(SWEPT_SETTLED_JOB_MESSAGE)
    expect(logOf(LOG).status).toBe("reserved")
    expect(kinds()).toEqual(["metered-hold-return-unconfirmed"])
    expect(reportedLogs("metered-hold-returned-at-cap")).toEqual([])
  })
})
