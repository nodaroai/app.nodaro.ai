// @test-units-by-name names no node type: it commits and refunds usage logs through CreditsService
/**
 * What becomes of a text run's credits when the process serving it dies, by
 * what had happened until then. From the request to the sweep everything is the
 * real code: the request's scope, the route's stamp, the text client and its one
 * door, the watch, the cost record, the sweep and the cancel, over tables that
 * apply each write's own filters. The supplier, the clock and the price are
 * stand-ins.
 *
 * The rule: what is on record decides, never whether a call had answered. A
 * watched run whose cost was never recorded gets its hold back, with one admin
 * report; one whose cost is on record pays that cost.
 *
 * A process that dies does nothing more: here its route ends without another
 * write, and a call it had under way is never answered.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { z } from "zod"
import type { MemoryDb } from "../../../test/memory-tables.js"

const h = vi.hoisted(() => ({
  db: { tables: {} } as unknown as MemoryDb,
  setting: true,
  reports: [] as Array<Record<string, unknown>>,
}))

vi.mock("../../supabase.js", async () => {
  const { memorySupabase } = await import("../../../test/memory-tables.js")
  return { supabase: { from: (table: string) => memorySupabase(h.db).from(table), rpc: vi.fn() } }
})
vi.mock("../../app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app-settings.js")>()),
  meteredSweepReturnsUnknownCost: vi.fn(async () => h.setting),
}))
vi.mock("../../config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config.js")>()
  return { ...actual, config: { ...actual.config, KIE_API_KEY: "test-kie-key" }, hasCredits: () => true }
})
vi.mock("../../app-reports.js", () => ({ insertAppReport: vi.fn(async (r: Record<string, unknown>) => (h.reports.push(r), true)) }))
vi.mock("../../job-cost-columns.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../job-cost-columns.js")>()),
  jobCostColumns: vi.fn(async (cost: number | null | undefined) => (cost === undefined ? {} : { provider_cost: cost })),
}))
vi.mock("../../video-route-schema.js", () => ({ videoRouteSchemaReady: async () => true }))
vi.mock("../../concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async () => {}) }))
vi.mock("../../mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: vi.fn(async () => {}) }))
vi.mock("../../llm-side-hold.js", () => ({ settleSideHoldsAfterFlip: vi.fn(async () => {}) }))
// The price: a stand-in that follows the cost, so a charge at the recorded cost and a hold charged whole never look alike.
vi.mock("../../../ee/billing/credit-anomaly.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../ee/billing/credit-anomaly.js")>()),
  computeActualCredits: vi.fn(async (cost: number) => Math.round(cost * 1000)),
}))

const { CreditsService } = await import("../../../ee/billing/credits.js")
const { DEAD_RUN_RETURNED_MESSAGE } = await import("@nodaro/render-rules")
const { cancelDeadTextCalls } = await import("../../cancel-dead-text-call.js")
const { withLiveStreamHeartbeat } = await import("../../live-stream-heartbeat.js")
const { LlmSpend, settleLlmJob, stampSyncLlmCallStart } = await import("../../llm-billing.js")
const { llmComplete, llmCompleteStructured, llmStream } = await import("../../llm-client.js")
const { completeSettledSyncJob } = await import("../../metered-sync-completion.js")
const { recordMeteredJobOutput } = await import("../../metered-text-route.js")
const { registerRequestUserScope } = await import("../../request-user-scope.js")
const { __resetKieLaneBreaker } = await import("../../llm/kie-lane-breaker.js")
const { METERED_SWEEP_MAX_ATTEMPTS } = await import("../metered-sweep-attempts.js")
const { SWEPT_JOB_MESSAGE, SWEPT_SETTLED_JOB_MESSAGE, sweepStaleSyncJob } = await import("../sync-sweep.js")
const { STALE_THRESHOLD_MS, callStampIsStale } = await import("../types.js")

const MIN = 60_000
const T0 = Date.parse("2026-12-28T10:00:00.000Z")
const SILENT = STALE_THRESHOLD_MS["anthropic-sync-heartbeat"] + MIN
const USER = "00000000-0000-4000-8000-000000000001"
const JOB = "11111111-1111-4111-8111-111111111111"
const LOG = "22222222-2222-4222-8222-222222222222"
const MODEL = "claude-sonnet-5"
const CHARGE_ID = `llm-chat:${MODEL}`
const HOLD = 120
const COST = 0.024
const AT_COST = 24
const RESERVE = { metered: true, reservation: { usageLogId: LOG }, chargeId: CHARGE_ID, holdCredits: HOLD } as unknown as Parameters<typeof settleLlmJob>[1]

const job = () => h.db.tables.jobs![0]!
const hold = () => h.db.tables.usage_logs![0]!
const patchHold = (patch: Record<string, unknown>) => { h.db.tables.usage_logs = [{ ...hold(), ...patch }] }
const reported = () => h.reports.map((r) => `${String(r.node)}: ${String(r.kind)}`)

// ── The supplier: each request takes the next answer; with none left it stays silent for good ──

let supplier: Mock<() => Promise<Response>>
/** A whole answer on the wire. */
const answer = (text: string) => new Response([
  `data: {"type":"content_block_delta","delta":{"text":${JSON.stringify(text)}}}\n`,
  'data: {"type":"message_delta","usage":{"input_tokens":5,"output_tokens":5}}\n',
].join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } })
const supplierAnswers = (...texts: string[]) => {
  supplier = vi.fn(() => {
    const text = texts.shift()
    return text === undefined ? new Promise<Response>(() => {}) : Promise.resolve(answer(text))
  })
  // Anything else that goes out (the clean-up of a failed job's files) is refused, and is none of the supplier's calls.
  vi.stubGlobal("fetch", (url: unknown) =>
    String(url).startsWith("https://api.kie.ai/") ? supplier() : Promise.reject(new Error(`no network in this test: ${String(url)}`)))
}
const asked = (times: number) => vi.waitFor(() => expect(supplier).toHaveBeenCalledTimes(times))

// ── The route: a POST whose job is stamped, then its calls, then nothing more ──

let app: FastifyInstance
let calls: () => Promise<unknown>
beforeAll(async () => {
  app = Fastify()
  registerRequestUserScope(app)
  app.post("/run", async (_req, reply) => {
    expect(await stampSyncLlmCallStart(JOB, RESERVE, reply)).toBe(true)
    await calls()
    return {}
  })
  await app.ready()
})
afterAll(async () => { await app.close() })

/** Start the run; its process is gone once `untilDeath` is, or once its calls have ended. */
async function run(body: () => Promise<unknown>, untilDeath?: () => Promise<unknown>): Promise<void> {
  calls = body
  const served = app.inject({ method: "POST", url: "/run", payload: {} })
  if (untilDeath) return void (await untilDeath())
  const { statusCode, body: answered } = await served
  expect(statusCode, answered).toBe(200)
}

const request = { modelId: MODEL, system: "s", messages: [{ role: "user" as const, content: "hi" }], retryStreamOnError: false }
const schema = z.object({ ok: z.boolean() })
const GOOD = '{"ok":true}'

/** Six calls of one job side by side, the first `answered` of them answered before the process died. */
async function sixSideBySide(answered: number): Promise<void> {
  let handedBack = 0
  supplierAnswers(...Array.from({ length: answered }, () => GOOD))
  await run(
    () => Promise.all(Array.from({ length: 6 }, async () => {
      await llmCompleteStructured(request, schema, { maxRetries: 0 })
      handedBack++
    })),
    async () => {
      await asked(6)
      await vi.waitFor(() => expect(handedBack).toBe(answered))
    },
  )
}

/** Every way a run can stand when its process dies with no cost on record. */
const NOTHING_RECORDED: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  ["a stream that was still running", async () => {
    supplierAnswers()
    await run(() => withLiveStreamHeartbeat(JOB, () => llmStream(request, () => {})), () => asked(1))
  }],
  ["a stream that had ended", async () => {
    supplierAnswers("the whole answer")
    const heard: string[] = []
    await run(() => withLiveStreamHeartbeat(JOB, () => llmStream(request, (token) => heard.push(token))))
    expect(heard.join("")).toBe("the whole answer")
  }],
  ["a call that does not stream, still under way", async () => {
    supplierAnswers()
    await run(() => llmComplete(request), () => asked(1))
  }],
  ["a call that does not stream and had answered", async () => {
    supplierAnswers("the whole answer")
    await run(() => llmComplete(request))
  }],
  ["a second ask, after a first answer that failed validation", async () => {
    supplierAnswers("not json")
    await run(() => llmCompleteStructured(request, schema, { maxRetries: 1 }), () => asked(2))
  }],
  ["six calls side by side, none answered", () => sixSideBySide(0)],
  ["six calls side by side, one of them answered", () => sixSideBySide(1)],
  ["six calls side by side, all answered", () => sixSideBySide(6)],
]

/** What a route adds up of an answer whose supplier stated its charge. */
const spendOf = (response: Awaited<ReturnType<typeof llmComplete>>) => {
  const spend = new LlmSpend()
  spend.add(MODEL, request, { response: { ...response, creditsUsd: COST } })
  return spend
}

/** Every way a run can stand when its process dies with its cost on record. */
const COST_RECORDED: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  ["one call", async () => {
    supplierAnswers("the whole answer")
    await run(async () => {
      const { text } = await llmComplete(request)
      await recordMeteredJobOutput(JOB, { text }, COST)
    })
  }],
  ["six calls side by side", async () => {
    supplierAnswers(...Array.from({ length: 6 }, () => GOOD))
    await run(async () => {
      await Promise.all(Array.from({ length: 6 }, () => llmCompleteStructured(request, schema, { maxRetries: 0 })))
      await recordMeteredJobOutput(JOB, { ok: true }, COST)
    })
  }],
  ["one call whose charge ran and was not confirmed", async () => {
    supplierAnswers("the whole answer")
    vi.mocked(CreditsService.commitCredits).mockResolvedValueOnce(undefined)
    await run(async () => {
      expect(await settleLlmJob(JOB, RESERVE, spendOf(await llmComplete(request)))).toEqual({ outcome: "unsettled" })
    })
  }],
]

/** The cron over the row, as it reads it each time, from when its last sign of life is too old until the job has ended. Answers how many passes that took. */
async function sweepUntilEnded(): Promise<number> {
  vi.setSystemTime(Date.now() + SILENT)
  for (let pass = 1; pass <= METERED_SWEEP_MAX_ATTEMPTS; pass++) {
    const row = job()
    expect(callStampIsStale(row as unknown as Parameters<typeof callStampIsStale>[0])).toBe(true)
    await sweepStaleSyncJob({
      id: JOB,
      provider_kind: row.provider_kind as string | null,
      reconcile_attempts: row.reconcile_attempts as number,
      reconcile_last_error: row.reconcile_last_error as string | null,
      provider_call_started_at: row.provider_call_started_at as string | null,
      finalize_claimed_at: row.finalize_claimed_at as string | null,
    })
    if (job().status !== "pending") return pass
    vi.setSystemTime(Date.now() + 5 * MIN)
  }
  throw new Error("the sweep's last pass did not end the job")
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers({ now: T0, toFake: ["Date"] })
  for (const method of ["warn", "error", "log"] as const) vi.spyOn(console, method).mockImplementation(() => {})
  h.setting = true
  h.reports = []
  h.db = {
    tables: {
      jobs: [{
        id: JOB, user_id: USER, status: "pending", provider_kind: null, provider_call_started_at: null, provider_task_id: null,
        video_send_started_at: null, finalize_claimed_at: null, provider_cost: null, llm_billing: null, output_data: null,
        reconcile_attempts: 0, reconcile_last_error: null, error_message: null,
      }],
      usage_logs: [{ id: LOG, job_id: JOB, user_id: USER, action: CHARGE_ID, credits_used: HOLD, status: "reserved", credits_charged: null }],
    },
  }
  __resetKieLaneBreaker()
  // The credit functions move only a reserved log, as the database's own do.
  vi.spyOn(CreditsService, "refundCredits").mockImplementation(async () => {
    if (hold().status === "reserved") patchHold({ status: "refunded", credits_charged: 0 })
  })
  vi.spyOn(CreditsService, "commitCredits").mockImplementation(async (_id, actual) => {
    if (hold().status !== "reserved") return undefined
    patchHold({ status: "committed", credits_charged: actual })
    return { charged: actual as number, collectedOverHold: 0, shortfall: 0 }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the process died with no cost on record: the hold comes back, whether or not a call had answered", () => {
  it.each(NOTHING_RECORDED)("%s: the sweep returns it at its last pass, reported once", async (_name, died) => {
    await died()
    expect(await sweepUntilEnded()).toBe(METERED_SWEEP_MAX_ATTEMPTS)
    expect(hold()).toMatchObject({ status: "refunded", credits_charged: 0 })
    expect(job()).toMatchObject({ status: "failed", error_message: SWEPT_JOB_MESSAGE })
    expect(CreditsService.commitCredits).not.toHaveBeenCalled()
    expect(reported()).toEqual(["llm-billing-sweep: metered-hold-returned-at-cap"])
  })

  it.each(NOTHING_RECORDED)("%s: cancelled after it had been silent that long, the cancel returns it, reported once", async (_name, died) => {
    await died()
    vi.setSystemTime(Date.now() + SILENT)
    expect(await cancelDeadTextCalls([{ ...job(), id: JOB }], USER)).toEqual([JOB])
    expect(hold()).toMatchObject({ status: "refunded", credits_charged: 0 })
    expect(job()).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_RETURNED_MESSAGE })
    expect(CreditsService.commitCredits).not.toHaveBeenCalled()
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-returned-on-cancel"])
  })
})

describe("what is charged, as before", () => {
  it.each(NOTHING_RECORDED)("%s, started while the setting was off: the watch did not switch it, and its hold is charged whole at the last pass", async (_name, died) => {
    h.setting = false
    await died()
    // Switched on later, it changes nothing for a run that started before.
    h.setting = true
    expect(await sweepUntilEnded()).toBe(METERED_SWEEP_MAX_ATTEMPTS)
    expect(hold()).toMatchObject({ status: "committed", credits_charged: HOLD })
    expect(job()).toMatchObject({ status: "failed", error_message: SWEPT_SETTLED_JOB_MESSAGE })
    expect(CreditsService.refundCredits).not.toHaveBeenCalled()
  })

  it.each(COST_RECORDED)("%s, its cost recorded before the process died: the first pass charges that cost, and returns nothing", async (_name, died) => {
    await died()
    expect(await sweepUntilEnded()).toBe(1)
    expect(hold()).toMatchObject({ status: "committed", credits_charged: AT_COST })
    expect(job()).toMatchObject({ status: "failed", error_message: SWEPT_SETTLED_JOB_MESSAGE })
    expect(CreditsService.refundCredits).not.toHaveBeenCalled()
    expect(reported()).toEqual([])
  })

  it.each(COST_RECORDED)("%s, its cost recorded before the process died: a cancel gives nothing back either", async (_name, died) => {
    await died()
    vi.setSystemTime(Date.now() + SILENT)
    const before = { ...job() }
    expect(await cancelDeadTextCalls([{ ...job(), id: JOB }], USER)).toEqual([])
    expect(job()).toEqual(before)
    expect(hold().status).toBe("reserved")
  })

  it("a process that lives settles its own run at its cost, and there is nothing left to return", async () => {
    supplierAnswers("the whole answer")
    await run(async () => {
      const response = await llmComplete(request)
      await recordMeteredJobOutput(JOB, { text: response.text }, COST)
      expect(await settleLlmJob(JOB, RESERVE, spendOf(response))).toMatchObject({ outcome: "charged", charged: AT_COST })
      await completeSettledSyncJob(JOB)
    })
    const ended = { ...job() }
    expect(ended.status).toBe("completed")
    vi.setSystemTime(Date.now() + SILENT)
    expect(await cancelDeadTextCalls([{ ...job(), id: JOB }], USER)).toEqual([])
    expect(job()).toEqual(ended)
    expect(hold()).toMatchObject({ status: "committed", credits_charged: AT_COST })
    expect(reported()).toEqual([])
  })
})
