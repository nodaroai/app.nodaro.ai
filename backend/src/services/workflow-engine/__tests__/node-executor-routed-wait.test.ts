/**
 * The DAG waiter and a ROUTED video run waiting on its route (lib/routed-wait.ts).
 *
 * The route has no cancel, so a node poll that gave up at its 90-minute clocks
 * would cancel and refund a run the route may still finish and bill. The poll
 * grows both clocks to the routed wait the first tick the row reads as a
 * routed plain-generation run held by its route, and the run's cap by the same
 * excess; past the routed wait the node still times out.
 *
 * Mocking mirrors node-executor-held-job.test.ts: only the external boundaries
 * are faked, so the real `pollJobToCompletion` runs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const { mockCheckCredits, mockReserveCredits, mockVideoAdd, mockRenderAdd, mockRefund } = vi.hoisted(() => ({
  mockCheckCredits: vi.fn(),
  mockReserveCredits: vi.fn(),
  mockVideoAdd: vi.fn(),
  mockRenderAdd: vi.fn(),
  mockRefund: vi.fn(),
}))

const JOB_ID = "job-routed-1"

/** The row `pollJobToCompletion` reads on every tick; tests reassign it. */
let jobRecord: Record<string, unknown> = {}
/** `workflow_executions.status` the mid-poll cancel check reads. */
let executionStatus = "running"
/** Every `jobs` UPDATE patch, in order — the assertion surface. */
let jobUpdates: Array<Record<string, unknown>> = []
/** The column list of every select, in order. */
const selectedColumns: string[] = []

vi.mock("../../../lib/supabase.js", () => {
  function jobsBuilder() {
    let op: "select" | "insert" | "update" | "delete" | null = null
    const b: Record<string, unknown> = {}
    const self = () => b
    b.select = (cols?: string) => { op ??= "select"; if (typeof cols === "string") selectedColumns.push(cols); return b }
    for (const m of ["eq", "not", "in", "order", "limit", "is", "neq"]) b[m] = self
    b.insert = () => { op = "insert"; return b }
    b.update = (patch: Record<string, unknown>) => { op = "update"; jobUpdates.push(patch); return b }
    b.delete = () => { op = "delete"; return b }
    b.single = async () => {
      if (op === "insert") return { data: { id: JOB_ID }, error: null }
      return { data: jobRecord, error: null }
    }
    b.maybeSingle = async () => (op === "insert" ? { data: { id: JOB_ID }, error: null } : { data: jobRecord, error: null })
    // Awaited without a terminal: an UPDATE ... RETURNING (cancelJobAndThrow's
    // CAS) yields the flipped rows; anything else yields nothing.
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(
        op === "update" ? { data: [{ id: JOB_ID, user_id: "user-1", provider_task_id: null }], error: null } : { data: null, error: null },
      ).then(res, rej)
    return b
  }
  function otherBuilder() {
    const b: Record<string, unknown> = {}
    const self = () => b
    for (const m of ["select", "eq", "not", "in", "order", "limit", "insert", "update", "delete"]) b[m] = self
    b.single = async () => ({ data: { status: executionStatus }, error: null })
    b.maybeSingle = async () => ({ data: { status: executionStatus }, error: null })
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve({ data: null, error: null }).then(res, rej)
    return b
  }
  return { supabase: { from: (table: string) => (table === "jobs" ? jobsBuilder() : otherBuilder()) } }
})

vi.mock("../../../ee/billing/credits.js", () => ({
  CreditsService: { checkCredits: mockCheckCredits, reserveCredits: mockReserveCredits },
}))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: mockVideoAdd } }))
vi.mock("../../../lib/render-queue.js", () => ({ renderQueue: { add: mockRenderAdd } }))
vi.mock("../../../workers/shared.js", () => ({ refundJobCredits: mockRefund }))
// Concurrency lanes: a cancelled job leaves its line (withdraw.test.ts).
const lanes = vi.hoisted(() => ({ withdrawFromLane: vi.fn(async (_jobId: string) => {}) }))
vi.mock("../../../lib/concurrency-lanes/withdraw.js", () => lanes)
vi.mock("../../../lib/app-settings.js", () => ({
  getAppSettings: vi.fn().mockResolvedValue({ cost_markup_percent: 0 }),
}))
vi.mock("../reference-sheet-stage-a.js", () => ({ ensureWorkflowSheetPanels: vi.fn() }))
// Video Analysis reads a post link's length before it reserves (the network
// lane in providers/video/social-post-video.ts). Here the post says no length,
// so the node takes the ceiling path it always took.
vi.mock("../../../providers/video/social-post-video.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/social-post-video.js")>()),
  probeSocialPostVideo: vi.fn(async () => ({ durationSec: null, title: null, isLive: false })),
}))

import { executeNode } from "../node-executor.js"
import { NODE_TIMEOUT_MS } from "../types.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { nodeCeilings } from "../../../lib/job-budget.js"
import { ROUTED_WAIT_BUDGET_MS, ROUTED_WAIT_COLUMNS } from "../../../lib/routed-wait.js"
import type { SimpleNode, OrchestratorContext } from "../types.js"

const MINUTE = 60_000

function vaNode(): SimpleNode {
  return { id: "va", type: "video-analysis", data: { llmModel: "lite", youtubeUrl: "https://youtu.be/dQw4w9WgXcQ" } }
}

function makeCtx(over: Partial<OrchestratorContext> = {}): OrchestratorContext {
  return {
    executionId: "exec-1",
    workflowId: "wf-1",
    userId: "user-1",
    triggerType: "manual",
    cancelled: false,
    isAppRun: false,
    onJobCreated: vi.fn(),
    ...over,
  } as unknown as OrchestratorContext
}

/** Advance fake time in poll-sized bites so the loop actually iterates. */
async function advance(ms: number): Promise<void> {
  const STEP = 5 * MINUTE
  for (let left = ms; left > 0; left -= STEP) {
    await vi.advanceTimersByTimeAsync(Math.min(STEP, left))
  }
}

const routedRow = (over: Record<string, unknown> = {}) => ({
  status: "processing", output_data: null, error_message: null, progress: 10,
  provider_kind: "alternate-route", job_type: "image-to-video", routed_wait: true,
  ...over,
})

describe("pollJobToCompletion — a routed run waiting on its route", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    jobUpdates = []
    executionStatus = "running"
    mockCheckCredits.mockResolvedValue({ allowed: true, balance: 5000, watermark: false })
    mockReserveCredits.mockResolvedValue({ usageLogId: "usage-routed-1", creditsReserved: 3, watermark: false })
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("the poll reads the routed-wait columns", async () => {
    jobRecord = routedRow({ status: "completed", output_data: { analysis: "ok", text: "t" }, credits_actual: 3 })
    await executeNode(vaNode(), {}, [], [vaNode()], {}, makeCtx())
    expect(selectedColumns.some((c) => c.includes(ROUTED_WAIT_COLUMNS))).toBe(true)
  }, scaledTimeout(30_000))

  it("waits 20 hours without cancelling, grows the run's cap by the routed wait's excess, and returns the late result", async () => {
    jobRecord = routedRow()
    const ctx = makeCtx()
    const settled: Array<{ ok: boolean; value: unknown }> = []
    const running = executeNode(vaNode(), {}, [], [vaNode()], {}, ctx).then(
      (v) => settled.push({ ok: true, value: v }),
      (e) => settled.push({ ok: false, value: e }),
    )
    await advance(20 * 60 * MINUTE)
    expect(settled).toHaveLength(0)
    expect(jobUpdates.filter((u) => u.status === "cancelled")).toHaveLength(0)
    expect(ctx.budgetExcessMs).toBe(nodeCeilings(ROUTED_WAIT_BUDGET_MS).excessMs)

    jobRecord = routedRow({ status: "completed", output_data: { analysis: "ok", text: "late" }, progress: 100, credits_actual: 3 })
    await advance(1 * MINUTE)
    await running
    expect(settled).toHaveLength(1)
    expect(settled[0].ok).toBe(true)
    expect(mockRefund).not.toHaveBeenCalled()
  }, scaledTimeout(120_000))

  it("past the routed wait's budget the node still times out", async () => {
    jobRecord = routedRow()
    const settled: Array<{ ok: boolean; value: unknown }> = []
    const running = executeNode(vaNode(), {}, [], [vaNode()], {}, makeCtx()).then(
      (v) => settled.push({ ok: true, value: v }),
      (e) => settled.push({ ok: false, value: e }),
    )
    await advance(ROUTED_WAIT_BUDGET_MS + 10 * MINUTE)
    await running
    expect(settled).toHaveLength(1)
    expect(settled[0].ok).toBe(false)
  }, scaledTimeout(120_000))

  it.each([
    ["a post-processing lane", { job_type: "lip-sync" }],
    ["a run on the route the policy did not route", { routed_wait: null }],
    ["a run on the default upstream", { provider_kind: "kie-standard" }],
  ])("%s keeps the 90-minute clocks", async (_label, over) => {
    jobRecord = routedRow(over)
    const settled: Array<{ ok: boolean; value: unknown }> = []
    const running = executeNode(vaNode(), {}, [], [vaNode()], {}, makeCtx()).then(
      (v) => settled.push({ ok: true, value: v }),
      (e) => settled.push({ ok: false, value: e }),
    )
    await advance(NODE_TIMEOUT_MS + 10 * MINUTE)
    await running
    expect(settled).toHaveLength(1)
    expect(settled[0].ok).toBe(false)
  }, scaledTimeout(60_000))
})
