// @test-units-by-name names no node type: it commits and refunds usage logs through CreditsService
/**
 * A cancel of a run whose text call had already stopped responding
 * (`lib/cancel-dead-text-call.ts`), on tables that apply each write's own
 * filters. A normal cancel never returns the hold of a call that started, so
 * nobody keeps an answer free by cancelling. A run that was dead before the
 * cancel is no such case: it is cancelled and its credits come back.
 *
 * What is proven here:
 *  - what counts as dead is what the row says at the moment of the cancel, in
 *    the one write that cancels it: the call's last beat is older than the
 *    sweep's own threshold, and nothing about its cost was recorded. A beat, a
 *    cost or a finished job landing between the read and that write makes it
 *    match nothing. (Runs whose calls had answered, and the real calls behind
 *    the row: reconcile/__tests__/sync-sweep-interrupted-calls.test.ts);
 *  - every other row is left exactly as it was, for the cancel's usual rule;
 *  - what the person reads about their credits is true in every ending;
 *  - a return that did not finish is finished later, by the decision the
 *    cancel wrote on the row, never by a new look at the stamps;
 *  - every admin report of it carries the cancel's own name, so it is never
 *    taken for one of the sweep's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryDb } from "../../test/memory-tables.js"

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  db: { tables: {} } as unknown as MemoryDb,
  from: null as unknown as ReturnType<typeof vi.fn>,
  setting: "on" as "on" | "off",
  credits: true,
  reports: [] as Array<Record<string, unknown>>,
  withdrawn: [] as string[],
  hydrated: [] as string[],
  sideHolds: [] as string[],
}))

vi.mock("../supabase.js", async () => {
  const { memorySupabase } = await import("../../test/memory-tables.js")
  h.from = vi.fn((table: string) => memorySupabase(h.db).from(table))
  return { supabase: { from: h.from, rpc: vi.fn() } }
})
vi.mock("../app-settings.js", () => ({ meteredSweepReturnsUnknownCost: vi.fn(async () => h.setting === "on") }))
vi.mock("../video-route-schema.js", () => ({ videoRouteSchemaReady: async () => true }))
vi.mock("../app-reports.js", () => ({ insertAppReport: vi.fn(async (r: Record<string, unknown>) => (h.reports.push(r), true)) }))
vi.mock("../concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async (id: string) => { h.withdrawn.push(id) }) }))
vi.mock("../mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: vi.fn(async (id: string) => { h.hydrated.push(id) }) }))
vi.mock("../llm-side-hold.js", () => ({ settleSideHoldsAfterFlip: vi.fn(async (ids: string[]) => { h.sideHolds.push(...ids) }) }))
vi.mock("../config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config.js")>()),
  hasCredits: () => h.credits,
}))
vi.mock("../../ee/billing/credit-anomaly.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../ee/billing/credit-anomaly.js")>()),
  computeActualCredits: vi.fn(async () => 24),
}))

const { CreditsService } = await import("../../ee/billing/credits.js")
const { DEAD_RUN_CANCELLED_MESSAGE, DEAD_RUN_RETURNED_MESSAGE } = await import("@nodaro/render-rules")
const { cancelDeadTextCalls, finishDeadTextCallReturn } = await import("../cancel-dead-text-call.js")
const { METERED_BILLED_MARKER, METERED_COST_UNKNOWN_MARKER, METERED_DEAD_AT_CANCEL_MARKER } = await import("../reconcile/metered-sweep-attempts.js")
const { STALE_THRESHOLD_MS, callStampIsStale } = await import("../reconcile/types.js")
const { failureGuidance, isPlatformCapacityOutage, isRetryableFailure } = await import("../mcp/tools/_job-error.js")
const { failureClassOf } = await import("../mcp/tools/_failure-class.js")
const { settleLlmUsageLogImpl } = await import("../../ee/billing/llm-billing-impl.js")

const MIN = 60_000
const T0 = Date.parse("2026-12-28T10:00:00.000Z")
const WATCHED = "anthropic-sync-heartbeat"
const PLAIN = "anthropic-sync"
const STALE = STALE_THRESHOLD_MS[WATCHED]
const USER = "00000000-0000-4000-8000-000000000001"
const JOB = "11111111-1111-4111-8111-111111111111"
const LOG = "22222222-2222-4222-8222-222222222222"
const ago = (ms: number) => new Date(T0 - ms).toISOString()

/** A run the live sweep has already looked at once: its call's last beat is 41 minutes old. */
const deadJob = (over: Row = {}): Row => ({
  id: JOB,
  user_id: USER,
  status: "processing",
  provider_kind: WATCHED,
  provider_call_started_at: ago(41 * MIN),
  provider_task_id: null,
  video_send_started_at: null,
  finalize_claimed_at: null,
  provider_cost: null,
  llm_billing: null,
  output_data: null,
  reconcile_attempts: 1,
  reconcile_last_error: `${METERED_COST_UNKNOWN_MARKER}why`,
  error_message: null,
  ...over,
})
const heldLog = (over: Row = {}): Row => ({
  id: LOG,
  job_id: JOB,
  user_id: USER,
  action: "llm-chat:claude-fable-5",
  credits_used: 368,
  status: "reserved",
  credits_charged: null,
  ...over,
})
/** The decision the cancel leaves on the row. */
const DECISION = expect.stringMatching(new RegExp(`^${METERED_DEAD_AT_CANCEL_MARKER}`)) as unknown as string
const jobs = () => h.db.tables.jobs!
const logs = () => h.db.tables.usage_logs!
const job = (id = JOB) => jobs().find((r) => r.id === id)!
const log = (id = LOG) => logs().find((r) => r.id === id)!
const patchRow = (table: string, id: string, patch: Row) => {
  h.db.tables[table] = h.db.tables[table]!.map((r) => (r.id === id ? { ...r, ...patch } : r))
}
/** Another writer lands just before the next write to `jobs`. */
const beforeTheCancelWrites = (write: () => void) => { h.db.beforeWrite = { jobs: write } }
/** Every report filed, each under the name an admin looks for it by. */
const reported = () => h.reports.map((r) => `${String(r.node)}: ${String(r.kind)}`)
/** Run `write` when the return reads the run's holds: the cancel has landed, nothing is returned yet. */
const whenTheReturnStarts = (write: () => void) => {
  const real = h.from.getMockImplementation() as (table: string) => unknown
  h.from.mockImplementation((table: string) => {
    if (table === "usage_logs") {
      h.from.mockImplementation(real)
      write()
    }
    return real(table)
  })
}
/** What the cancel read, then the cancel. */
const cancel = (user = USER) => cancelDeadTextCalls(jobs().map((r) => ({ ...r, id: r.id as string })), user)

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers({ now: T0, toFake: ["Date"] })
  for (const method of ["warn", "error", "log"] as const) vi.spyOn(console, method).mockImplementation(() => {})
  h.from.mockClear()
  h.db = { tables: { jobs: [deadJob()], usage_logs: [heldLog()] } }
  h.setting = "on"
  h.credits = true
  h.reports = []
  h.withdrawn = []
  h.hydrated = []
  h.sideHolds = []
  // The credit functions move only a reserved log, as the database's own do.
  vi.spyOn(CreditsService, "refundCredits").mockImplementation(async (id) => {
    if (log(id).status === "reserved") patchRow("usage_logs", id, { status: "refunded", credits_charged: 0 })
  })
  vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (id, actual) => {
    if (log(id).status !== "reserved") return undefined
    patchRow("usage_logs", id, { status: "committed", credits_charged: actual })
    return { charged: actual as number, collectedOverHold: 0, shortfall: 0 }
  })
})
afterEach(() => { vi.useRealTimers() })

describe("a run whose text call had already stopped responding when it was cancelled", () => {
  it("is cancelled, its credits come back, and the run says both", async () => {
    expect(await cancel()).toEqual([JOB])
    expect(job()).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_RETURNED_MESSAGE, reconcile_last_error: DECISION })
    expect(log()).toMatchObject({ status: "refunded", credits_charged: 0 })
    expect(CreditsService.commitCredits).not.toHaveBeenCalled()
  })

  it("is reported once, as a cancel's return and not as the sweep's", async () => {
    await cancel()
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-returned-on-cancel"])
    expect(h.reports[0]).toMatchObject({ jobId: JOB, payload: { usageLogId: LOG, hold: 368, status: "refunded" } })
    expect(h.reports[0]!.title).not.toMatch(/sweep/)
  })

  it("leaves its lane, its conversation step and any side hold as every cancelled run does", async () => {
    await cancel()
    await vi.waitFor(() => expect(h.hydrated).toEqual([JOB]))
    expect(h.withdrawn).toEqual([JOB])
    expect(h.sideHolds).toEqual([JOB])
  })

  it("needs no earlier pass of the sweep: a row it never looked at counts the same", async () => {
    patchRow("jobs", JOB, { reconcile_attempts: 0, reconcile_last_error: null })
    expect(await cancel()).toEqual([JOB])
    expect(log().status).toBe("refunded")
  })

  it.each([
    ["no ledger and no cost", {}],
    ["a cost of zero", { provider_cost: 0 }],
    ["a ledger that counts no call", { llm_billing: { calls: 0 } }],
    ["a ledger with no count (a call that had not started)", { llm_billing: { preCall: true } }],
  ])("%s is nothing recorded", async (_name, over) => {
    patchRow("jobs", JOB, over)
    expect(await cancel()).toEqual([JOB])
    expect(log().status).toBe("refunded")
  })

  it("the threshold is the sweep's own: exactly at it the call still counts as alive, one millisecond past it as dead", async () => {
    patchRow("jobs", JOB, { provider_call_started_at: ago(STALE) })
    expect(callStampIsStale(job() as never, T0)).toBe(false)
    expect(await cancel()).toEqual([])
    expect(job().status).toBe("processing")
    patchRow("jobs", JOB, { provider_call_started_at: ago(STALE + 1) })
    expect(callStampIsStale(job() as never, T0)).toBe(true)
    expect(await cancel()).toEqual([JOB])
  })

  it("of several runs cancelled together only the dead one is touched", async () => {
    const [alive, unwatched] = ["33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"]
    h.db.tables.jobs = [
      deadJob(),
      deadJob({ id: alive, provider_call_started_at: ago(1 * MIN) }),
      deadJob({ id: unwatched, provider_kind: PLAIN }),
    ]
    h.db.tables.usage_logs = [heldLog(), heldLog({ id: "l-alive", job_id: alive }), heldLog({ id: "l-unwatched", job_id: unwatched })]
    const before = [structuredClone(job(alive)), structuredClone(job(unwatched))]
    expect(await cancel()).toEqual([JOB])
    expect([job(alive), job(unwatched)]).toEqual(before)
    expect(logs().map((l) => l.status)).toEqual(["refunded", "reserved", "reserved"])
  })
})

describe("anything else keeps the cancel's usual rule: not one column of it is written here", () => {
  it.each<[string, Row]>([
    ["a call that beats", { provider_call_started_at: ago(1 * MIN) }],
    ["a call that beat 39 minutes ago", { provider_call_started_at: ago(39 * MIN) }],
    ["a text call the heartbeat did not watch, however old", { provider_kind: PLAIN, provider_call_started_at: ago(300 * MIN) }],
    ["a background job", { provider_kind: "pre-task" }],
    ["a row with no call stamp", { provider_call_started_at: null }],
    ["a recorded cost", { provider_cost: 0.02 }],
    ["a ledger that counts a billed call", { llm_billing: { calls: 1, costUsd: 0.02 } }],
    ["a run an earlier pass confirmed billed", { reconcile_last_error: `${METERED_BILLED_MARKER}why` }],
    ["a finished run", { status: "completed" }],
    ["a run the sweep already failed", { status: "failed" }],
    ["a result held for review", { status: "pending_review" }],
    ["a run being finalized", { finalize_claimed_at: ago(41 * MIN) }],
    ["a run with a task at its supplier", { provider_task_id: "task-1" }],
  ])("%s", async (_name, over) => {
    patchRow("jobs", JOB, over)
    const before = structuredClone(job())
    expect(await cancel()).toEqual([])
    expect(job()).toEqual(before)
    expect(log().status).toBe("reserved")
    expect(h.reports).toEqual([])
  })

  it("a run that does not read as dead costs the cancel nothing: no table is asked", async () => {
    patchRow("jobs", JOB, { provider_call_started_at: ago(1 * MIN) })
    await cancel()
    expect(h.from).not.toHaveBeenCalled()
  })

  it("another person's run is never touched", async () => {
    const before = structuredClone(job())
    expect(await cancel("00000000-0000-4000-8000-000000000002")).toEqual([])
    expect(job()).toEqual(before)
  })

  it("with the setting off nothing is written", async () => {
    h.setting = "off"
    const before = structuredClone(job())
    expect(await cancel()).toEqual([])
    expect(job()).toEqual(before)
  })

  it("on an install without credits nothing is asked", async () => {
    h.credits = false
    expect(await cancel()).toEqual([])
    expect(h.from).not.toHaveBeenCalled()
  })

  it("a write the database refuses cancels nothing here and never throws", async () => {
    h.db.guards = { jobs: () => ({ code: "PGRST100", message: "failed to parse logic tree" }) }
    await expect(cancel()).resolves.toEqual([])
    expect(job().status).toBe("processing")
    expect(log().status).toBe("reserved")
  })
})

describe("the decision is the one write's: whatever lands between the cancel's read and that write wins", () => {
  it.each<[string, () => void]>([
    ["the call beats again", () => patchRow("jobs", JOB, { provider_call_started_at: ago(0) })],
    ["its route stamps it again", () => patchRow("jobs", JOB, { provider_kind: PLAIN, provider_call_started_at: ago(0) })],
    ["it is no longer of the watched kind, its stamp as old as it was", () => patchRow("jobs", JOB, { provider_kind: PLAIN })],
    ["its cost is recorded", () => patchRow("jobs", JOB, { provider_cost: 0.02 })],
    ["its billed ledger is recorded", () => patchRow("jobs", JOB, { llm_billing: { calls: 1, costUsd: 0.02 } })],
    ["the run completes", () => patchRow("jobs", JOB, { status: "completed" })],
    ["the sweep fails it", () => patchRow("jobs", JOB, { status: "failed" })],
  ])("%s: not cancelled here, nothing returned", async (_name, write) => {
    beforeTheCancelWrites(write)
    expect(await cancel()).toEqual([])
    expect(job().status).not.toBe("cancelled")
    expect(job().error_message).toBeNull()
    expect(log().status).toBe("reserved")
  })

  it("another pass of the sweep only counts the row: still dead, still returned", async () => {
    beforeTheCancelWrites(() => patchRow("jobs", JOB, { reconcile_attempts: 2, reconcile_last_error: `${METERED_COST_UNKNOWN_MARKER}again` }))
    expect(await cancel()).toEqual([JOB])
    expect(log().status).toBe("refunded")
  })

  it("two cancels at once: one of them cancels it, and the credits come back once", async () => {
    const both = await Promise.all([cancel(), cancel()])
    expect(both.flat()).toEqual([JOB])
    expect(vi.mocked(CreditsService.refundCredits).mock.calls).toEqual([[LOG]])
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-returned-on-cancel"])
  })
})

describe("what the person reads about their credits is true in every ending", () => {
  it("the refund is not confirmed: the run says it was cancelled and claims nothing about credits", async () => {
    vi.mocked(CreditsService.refundCredits).mockRejectedValue(new Error("timeout"))
    expect(await cancel()).toEqual([JOB])
    expect(job()).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_CANCELLED_MESSAGE, reconcile_last_error: DECISION })
    expect(log().status).toBe("reserved")
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-return-unconfirmed"])
  })

  it("the call's cost is recorded after the cancel landed: it is charged at its actual, and no credits are said to be back", async () => {
    whenTheReturnStarts(() => patchRow("jobs", JOB, { llm_billing: { calls: 1, costUsd: 0.02, entries: [{ modelId: "claude-fable-5", costUsd: 0.02 }] }, provider_cost: 0.02 }))
    expect(await cancel()).toEqual([JOB])
    expect(job()).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_CANCELLED_MESSAGE })
    expect(log().status).toBe("committed")
    expect(CreditsService.refundCredits).not.toHaveBeenCalled()
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-charged-when-billing-arrived"])
  })

  it("its hold is charged elsewhere after the cancel landed: that charge stands, and no credits are said to be back", async () => {
    vi.mocked(CreditsService.refundCredits).mockImplementationOnce(async (id) => { patchRow("usage_logs", id, { status: "committed", credits_charged: 24 }) })
    expect(await cancel()).toEqual([JOB])
    expect(job()).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_CANCELLED_MESSAGE })
    expect(log()).toMatchObject({ status: "committed", credits_charged: 24 })
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-charged-by-another-writer"])
  })

  it("a hold beside the text one is not confirmed returned: the text hold is back, and no credits are said to be back", async () => {
    h.db.tables.usage_logs = [heldLog(), heldLog({ id: "l-other", action: "file-links", credits_used: 5 })]
    const refund = vi.mocked(CreditsService.refundCredits).getMockImplementation()!
    vi.mocked(CreditsService.refundCredits).mockImplementation(async (id, ...rest) => {
      if (id === "l-other") throw new Error("timeout")
      return refund(id, ...rest)
    })
    expect(await cancel()).toEqual([JOB])
    expect(job()).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_CANCELLED_MESSAGE })
    expect([log().status, log("l-other").status]).toEqual(["refunded", "reserved"])
    expect(reported().sort()).toEqual(["llm-billing-cancel: hold-return-unconfirmed", "llm-billing-cancel: metered-hold-returned-on-cancel"])
  })

  it("the call was alive after all, and its route settles it after the return: nothing is charged, and an admin is told of the free answer", async () => {
    await cancel()
    h.reports = []
    const spend = { billedAnything: true, attempts: [{ lane: "direct", modelId: "claude-fable-5" }], record: { costUsd: 0.02, source: "provider-usage", calls: 1, lanes: ["direct"] } } as unknown as Parameters<typeof settleLlmUsageLogImpl>[3]
    expect(await settleLlmUsageLogImpl(LOG, JOB, "llm-chat:claude-fable-5", spend, 368)).toEqual({ outcome: "unsettled" })
    expect(log()).toMatchObject({ status: "refunded", credits_charged: 0 })
    expect(reported()).toEqual(["llm-billing-settle: metered-settle-found-hold-returned"])
  })

  it("the sentences: one claims nothing, the other says the credits came back; neither reads as the request's fault", () => {
    expect(DEAD_RUN_CANCELLED_MESSAGE).not.toMatch(/credit|charge|refund|return/i)
    expect(DEAD_RUN_RETURNED_MESSAGE).toMatch(/credits it held were returned/)
    for (const sentence of [DEAD_RUN_CANCELLED_MESSAGE, DEAD_RUN_RETURNED_MESSAGE]) {
      expect(isRetryableFailure(sentence)).toBe(true)
      expect(isPlatformCapacityOutage(sentence)).toBe(false)
      expect(failureClassOf(sentence)).toBe("provider_error")
      expect(failureGuidance({ error_message: sentence }).retryable).toBe(true)
    }
  })
})

describe("a return the cancel did not finish is finished by its decision, not by a new look", () => {
  /** The cancel's process ended right after its write. */
  const interrupted = (over: Row = {}) => patchRow("jobs", JOB, { status: "cancelled", error_message: DEAD_RUN_CANCELLED_MESSAGE, reconcile_last_error: `${METERED_DEAD_AT_CANCEL_MARKER}why`, ...over })

  it("the hold is returned and the run says so", async () => {
    interrupted()
    await finishDeadTextCallReturn(JOB, 2)
    expect(log().status).toBe("refunded")
    expect(job()).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_RETURNED_MESSAGE })
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-returned-on-cancel"])
  })

  it("the stamps are not asked again, nor the setting", async () => {
    interrupted({ provider_call_started_at: ago(0) })
    h.setting = "off"
    await finishDeadTextCallReturn(JOB, 2)
    expect(log().status).toBe("refunded")
  })

  it("still not confirmed: the pass is counted and the decision kept for the next one", async () => {
    interrupted()
    vi.mocked(CreditsService.refundCredits).mockRejectedValueOnce(new Error("timeout")).mockRejectedValueOnce(new Error("timeout")).mockRejectedValueOnce(new Error("timeout"))
    await finishDeadTextCallReturn(JOB, 2)
    expect(job()).toMatchObject({ status: "cancelled", reconcile_attempts: 2, reconcile_last_error: DECISION, error_message: DEAD_RUN_CANCELLED_MESSAGE })
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-return-unconfirmed"])
    await finishDeadTextCallReturn(JOB, 3)
    expect(log().status).toBe("refunded")
    expect(job().error_message).toBe(DEAD_RUN_RETURNED_MESSAGE)
  })
})
