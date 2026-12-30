// @test-units-by-name names no node type: it cancels and refunds usage logs through the real cancel paths
// @test-watches backend/src/**/*.ts
/**
 * Every way a person cancels a run, with the real code over tables that apply
 * each write's own filters: a run whose text call had already stopped
 * responding is cancelled and its credits come back, whichever way it is
 * cancelled (`lib/cancel-dead-text-call.ts`, whose own rules are in
 * cancel-dead-text-call.test.ts); a run whose call is alive keeps its hold, as
 * before, so nobody keeps an answer free by cancelling.
 *
 * And a census: a file that cancels job rows under the stop rule either asks
 * for the dead run first, or is listed here with the reason it need not.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryDb } from "../../test/memory-tables.js"

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  db: { tables: {} } as unknown as MemoryDb,
  reports: [] as Array<Record<string, unknown>>,
  balanceDropped: vi.fn(),
}))

vi.mock("../supabase.js", async () => {
  const { memorySupabase } = await import("../../test/memory-tables.js")
  return { supabase: { from: (table: string) => memorySupabase(h.db).from(table), rpc: vi.fn(), auth: { getUser: vi.fn() } } }
})
vi.mock("../app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app-settings.js")>()),
  meteredSweepReturnsUnknownCost: async () => true,
}))
vi.mock("../config.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../config.js")>()), hasCredits: () => true }))
vi.mock("../video-route-schema.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../video-route-schema.js")>()),
  videoRouteSchemaReady: async () => true,
  stopRuleSelect: async (select: string) => select,
}))
vi.mock("../queue.js", () => ({
  videoQueue: { add: vi.fn(), getJob: vi.fn(), remove: vi.fn() },
  renderQueue: { add: vi.fn() },
  tryRemoveFromQueue: vi.fn(async () => {}),
  oneScanAtATime: () => (scan: () => Promise<void>) => scan(),
  redis: {},
}))
vi.mock("../orchestration-queue.js", () => ({ orchestrationQueue: { add: vi.fn() } }))
vi.mock("../sse.js", () => ({ createSSEStream: vi.fn() }))
vi.mock("../execution-events.js", () => ({ executionEvents: { on: vi.fn(), off: vi.fn(), emit: vi.fn() } }))
vi.mock("../app-reports.js", () => ({ insertAppReport: vi.fn(async (r: Row) => (h.reports.push(r), true)) }))
vi.mock("../concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async () => {}) }))
vi.mock("../mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: vi.fn(async () => {}) }))
vi.mock("../llm-side-hold.js", () => ({ settleSideHoldsAfterFlip: vi.fn(async () => {}) }))
vi.mock("../use-case/execution-wrappers.js", () => ({ liveUseCaseWrappersOf: async () => [] }))
vi.mock("../../ee/routes/credits.js", () => ({ invalidateBalanceCache: h.balanceDropped }))
vi.mock("../../ee/billing/balance-cache.js", () => ({ invalidateBalanceCache: h.balanceDropped }))

const { CreditsService } = await import("../../ee/billing/credits.js")
const { cancelJobsRoutes } = await import("../../routes/cancel-jobs.js")
const { workflowExecutionRoutes } = await import("../../routes/workflow-execution.js")
const { _resetRegistry, cancelTask, registerTask } = await import("../mcp/tasks.js")
const { DEAD_RUN_RETURNED_MESSAGE } = await import("@nodaro/render-rules")

const MIN = 60_000
const T0 = Date.parse("2026-12-28T10:00:00.000Z")
const ago = (ms: number) => new Date(T0 - ms).toISOString()
const USER = "00000000-0000-4000-8000-000000000001"
const RUN = "00000000-0000-4000-8000-0000000000e1"
const JOB = "00000000-0000-4000-8000-0000000000a1"
const LOG = "00000000-0000-4000-8000-0000000000c1"
const WAITING = "00000000-0000-4000-8000-0000000000a2"
const WAITING_LOG = "00000000-0000-4000-8000-0000000000c2"

const textJob = (lastBeat: string): Row => ({
  id: JOB, user_id: USER, workflow_execution_id: RUN, status: "processing", job_type: "llm-chat", provider: "claude-fable-5",
  provider_kind: "anthropic-sync-heartbeat", provider_call_started_at: lastBeat, provider_task_id: null, video_send_started_at: null,
  finalize_claimed_at: null, provider_cost: null, llm_billing: null, input_data: {}, output_data: null,
  reconcile_attempts: 0, reconcile_last_error: null, error_message: null,
})
const waitingJob = (): Row => ({ ...textJob(ago(0)), id: WAITING, status: "pending", job_type: "generate-image", provider: "m", provider_kind: null, provider_call_started_at: null })
const row = (table: string, id: string) => h.db.tables[table]!.find((r) => r.id === id)!
const reported = () => h.reports.map((r) => `${String(r.node)}: ${String(r.kind)}`)
const patchLog = (id: string, patch: Row) => { h.db.tables.usage_logs = h.db.tables.usage_logs!.map((r) => (r.id === id ? { ...r, ...patch } : r)) }

let app: FastifyInstance
beforeAll(async () => {
  app = Fastify()
  app.addHook("preHandler", async (req) => { req.userId = USER })
  await app.register(cancelJobsRoutes)
  await app.register(workflowExecutionRoutes)
  await app.ready()
})
afterAll(async () => { await app.close() })

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useFakeTimers({ now: T0, toFake: ["Date"] })
  for (const method of ["warn", "error", "log"] as const) vi.spyOn(console, method).mockImplementation(() => {})
  _resetRegistry()
  h.reports = []
  h.balanceDropped.mockClear()
  h.db = {
    tables: {
      workflow_executions: [{ id: RUN, user_id: USER, status: "running", runtime_env: "test" }],
      jobs: [textJob(ago(41 * MIN))],
      usage_logs: [{ id: LOG, job_id: JOB, user_id: USER, action: "llm-chat:claude-fable-5", credits_used: 368, status: "reserved", credits_charged: null }],
    },
  }
  vi.spyOn(CreditsService, "refundCredits").mockImplementation(async (id) => {
    if (row("usage_logs", id).status === "reserved") patchLog(id, { status: "refunded", credits_charged: 0 })
  })
  vi.spyOn(CreditsService, "commitCredits").mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

const post = async (url: string) => (await app.inject({ method: "POST", url, payload: {} })).json() as unknown

/** `alive*`: what the same cancel does to a run whose call is alive, as it always did — and what it files about the hold it keeps. */
const PATHS: ReadonlyArray<{ name: string; cancel: () => Promise<unknown>; answers: unknown; aliveAnswers: unknown; aliveStatus: string; aliveReports: string[] }> = [
  {
    name: "one job (POST /v1/jobs/:id/cancel)",
    cancel: () => post(`/v1/jobs/${JOB}/cancel`),
    answers: { success: true, cancelled: 1, inFlight: false },
    aliveAnswers: { success: true, cancelled: 0, inFlight: true },
    aliveStatus: "processing",
    aliveReports: [],
  },
  {
    name: "Cancel all (POST /v1/jobs/cancel-all)",
    cancel: () => post("/v1/jobs/cancel-all"),
    answers: { success: true, cancelled: 1 },
    aliveAnswers: { success: true, cancelled: 1 },
    aliveStatus: "cancelled",
    aliveReports: ["llm-billing-cancel: metered-hold-unsettled-on-cancel"],
  },
  {
    name: "a single run in the run list (POST /v1/workflow-executions/:id/cancel with a job's id)",
    cancel: () => post(`/v1/workflow-executions/${JOB}/cancel`),
    answers: { success: true },
    aliveAnswers: { success: true },
    aliveStatus: "cancelled",
    aliveReports: ["llm-billing-cancel: metered-hold-unsettled-on-cancel"],
  },
  {
    name: "a workflow run (POST /v1/workflow-executions/:id/cancel)",
    cancel: () => post(`/v1/workflow-executions/${RUN}/cancel`),
    answers: { success: true },
    aliveAnswers: { success: true },
    aliveStatus: "cancelled",
    aliveReports: ["llm-billing-cancel: metered-hold-unsettled-on-cancel"],
  },
  {
    name: "an agent's cancel (MCP tasks/cancel)",
    cancel: () => {
      registerTask({ taskId: JOB, userId: USER, kind: "image" })
      return cancelTask(JOB, USER)
    },
    answers: true,
    aliveAnswers: true,
    aliveStatus: "cancelled",
    aliveReports: [],
  },
]

describe.each(PATHS)("cancelled as $name", ({ cancel, answers, aliveAnswers, aliveStatus, aliveReports }) => {
  it("a run whose text call had stopped responding: cancelled, its credits back, and it says so", async () => {
    expect(await cancel()).toEqual(answers)
    // A workflow run's cancel answers before its jobs are cancelled.
    await vi.waitFor(() => expect(row("jobs", JOB)).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_RETURNED_MESSAGE }))
    expect(row("usage_logs", LOG).status).toBe("refunded")
    expect(reported()).toEqual(["llm-billing-cancel: metered-hold-returned-on-cancel"])
  })

  it("a run whose call is alive: its hold is kept for what the call costs, and nothing says otherwise", async () => {
    h.db.tables.jobs = [textJob(ago(1 * MIN))]
    expect(await cancel()).toEqual(aliveAnswers)
    await vi.waitFor(() => expect(row("jobs", JOB)).toMatchObject({ status: aliveStatus, error_message: null }))
    // The kept hold's report is filed where a refund would have been asked: past it, none was.
    await vi.waitFor(() => expect(reported()).toEqual(aliveReports))
    expect(CreditsService.refundCredits).not.toHaveBeenCalled()
    expect(row("usage_logs", LOG).status).toBe("reserved")
  })
})

describe("a dead run cancelled beside one that had not started", () => {
  beforeEach(() => {
    h.db.tables.jobs = [...h.db.tables.jobs!, waitingJob()]
    h.db.tables.usage_logs = [...h.db.tables.usage_logs!, { id: WAITING_LOG, job_id: WAITING, user_id: USER, action: "nano-banana", credits_used: 10, status: "reserved", credits_charged: null }]
  })

  it.each([
    ["Cancel all", () => post("/v1/jobs/cancel-all"), { success: true, cancelled: 2 }],
    ["a workflow run", () => post(`/v1/workflow-executions/${RUN}/cancel`), { success: true }],
  ] as const)("%s: both are cancelled and both get their credits back, each once", async (_name, cancel, answers) => {
    expect(await cancel()).toEqual(answers)
    await vi.waitFor(() => expect(row("usage_logs", WAITING_LOG).status).toBe("refunded"))
    expect(row("jobs", WAITING)).toMatchObject({ status: "cancelled", error_message: null })
    expect(row("jobs", JOB)).toMatchObject({ status: "cancelled", error_message: DEAD_RUN_RETURNED_MESSAGE })
    expect(vi.mocked(CreditsService.refundCredits).mock.calls.map(([id]) => id).sort()).toEqual([LOG, WAITING_LOG])
    await vi.waitFor(() => expect(h.balanceDropped).toHaveBeenCalledWith(USER))
  })
})

describe("every file that cancels job rows under the stop rule asks for the dead run first", () => {
  const SRC = join(__dirname, "..", "..")
  /** Files that cancel under the stop rule and need not ask, with why. */
  const NEED_NOT: Readonly<Record<string, string>> = {
    "services/workflow-engine/node-executor.ts": "a step whose metered call has started is left live, never cancelled: the live sweep ends a dead one and returns its hold",
    "lib/reconcile/cancel-inflight-jobs.ts": "the same: a started metered call is left live (adopted on a resume), and the live sweep ends a dead one",
  }

  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (e.name === "__tests__" || e.name === "test" ? [] : files(join(dir, e.name))) : e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [join(dir, e.name)] : [],
    )

  it("no cancel under the stop rule forgets it", () => {
    const cancels = files(SRC)
      .map((path) => ({ file: path.slice(SRC.length + 1), source: readFileSync(path, "utf8") }))
      .filter((f) => /\bwithUnsentFilters\(/.test(f.source) && f.file !== "lib/stop-rule.ts" && f.file !== "lib/cancel-dead-text-call.ts")
    expect(cancels.length).toBeGreaterThanOrEqual(6)
    const silent = cancels.filter((f) => !/\bcancelDeadTextCalls\(/.test(f.source)).map((f) => f.file)
    expect(silent.sort()).toEqual(Object.keys(NEED_NOT).sort())
  })
})
