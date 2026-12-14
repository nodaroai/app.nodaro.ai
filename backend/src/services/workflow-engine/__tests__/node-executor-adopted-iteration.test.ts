/**
 * The resume ADOPTS a started job for the fan-out iteration it belongs to
 * (decided 2026-12-09, every model) — the node executor's half.
 *
 * `cancelInFlightChildJobs` hands the resumed run, per node, the iterations
 * whose job was left to finish (`ctx.adoptableIterations`, pinned in
 * cancel-inflight-jobs.test.ts). Here: the fan-out's iteration with such a job
 * polls THAT job — no new row, no second reservation, no second dispatch —
 * through the same poll (and the same ceilings, and the same stop rule at its
 * end) a fresh dispatch and the single-shot adoption use; an iteration
 * without one dispatches as before. An adopted job that fails fails its
 * iteration exactly as a fresh job's failure does, and one that never ends is
 * given up at the poll's ceilings — left to finish, charged — never waited on
 * forever.
 *
 * Harness: as node-executor-budget-ceilings.test.ts (only Supabase, the
 * credits service and the queues are faked; the real dispatch, payload builder
 * and poll loop run), with one row per job id.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { Edl, EdlSegment } from "@nodaro/shared/edl"

const h = vi.hoisted(() => ({
  checkCredits: vi.fn(),
  reserveCredits: vi.fn(),
  videoAdd: vi.fn(),
  renderAdd: vi.fn(),
  refundJob: vi.fn(),
  refundReserved: vi.fn(async () => 0),
  /** Every `jobs` row, by id. */
  jobs: new Map<string, Record<string, unknown>>(),
  inserts: [] as Array<Record<string, unknown>>,
  /** Every `jobs` update, with the id it was issued for. */
  updates: [] as Array<{ id: unknown; patch: Record<string, unknown> }>,
  nextId: 0,
  /** The run's own row status, as the executor reads it. */
  execStatus: "running",
  /** The run's status read answers a database error (every read). */
  execReadFails: false,
}))

vi.mock("../../../lib/supabase.js", () => {
  function builder(table: string) {
    let op: "select" | "insert" | "update" | "delete" | null = null
    let patch: Record<string, unknown> | null = null
    let inserted: Record<string, unknown> | null = null
    const filters: Record<string, unknown> = {}
    const b: Record<string, unknown> = {}
    b.select = () => { if (op === null) op = "select"; return b }
    b.eq = (col: string, v: unknown) => { filters[col] = v; return b }
    for (const m of ["in", "not", "is", "or", "order", "limit", "neq", "gte", "lte", "gt", "lt"]) b[m] = () => b
    b.insert = (row: Record<string, unknown>) => { op = "insert"; inserted = row; return b }
    b.update = (p: Record<string, unknown>) => { op = "update"; patch = p; return b }
    b.delete = () => { op = "delete"; return b }
    const apply = () => {
      if (table !== "jobs") return
      if (op === "insert" && inserted) {
        const id = `new-${++h.nextId}`
        h.inserts.push(inserted)
        h.jobs.set(id, { id, status: "pending", ...inserted })
        filters.id = id
      }
      if (op === "update" && patch) {
        h.updates.push({ id: filters.id, patch })
        const row = h.jobs.get(filters.id as string)
        // A cancel flips only a live row (the poll's cancel CAS); every other write lands.
        if (row && !(patch.status === "cancelled" && ["completed", "failed", "cancelled"].includes(row.status as string))) Object.assign(row, patch)
      }
    }
    const one = () => {
      apply()
      if (table === "jobs") return { data: h.jobs.get(filters.id as string) ?? null, error: null }
      if (table === "workflow_executions") {
        return h.execReadFails ? { data: null, error: { message: "connection reset" } } : { data: { status: h.execStatus, node_states: {} }, error: null }
      }
      return { data: null, error: null }
    }
    const many = () => {
      apply()
      if (table === "jobs" && op === "update" && filters.id !== undefined) {
        return { data: h.jobs.has(filters.id as string) ? [{ id: filters.id }] : [], error: null }
      }
      return { data: [], error: null }
    }
    b.single = async () => one()
    b.maybeSingle = async () => one()
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(many()).then(res, rej)
    return b
  }
  return { supabase: { from: (table: string) => builder(table) } }
})

vi.mock("../../../ee/billing/credits.js", () => ({
  CreditsService: { checkCredits: h.checkCredits, reserveCredits: h.reserveCredits },
  getModelCreditBaseCost: vi.fn(async () => ({ creditCost: 10 })),
}))
vi.mock("../../../ee/billing/service-margin.js", () => ({ applyServiceMarkup: (n: number) => n }))
vi.mock("../../../lib/queue.js", () => ({ videoQueue: { add: h.videoAdd } }))
vi.mock("../../../lib/render-queue.js", () => ({ renderQueue: { add: h.renderAdd } }))
vi.mock("../../../workers/shared.js", () => ({ refundJobCredits: h.refundJob }))
vi.mock("../../../lib/credits-job-lifecycle.js", () => ({ refundReservedCreditsForJob: h.refundReserved }))
vi.mock("../../../lib/app-settings.js", () => ({ getAppSettings: vi.fn().mockResolvedValue({ cost_markup_percent: 0 }) }))
// What a failure write starts on its way out (job-failure.ts), kept out of this unit.
vi.mock("../../../lib/concurrency-lanes/withdraw.js", () => ({ withdrawFromLane: vi.fn(async () => {}) }))
vi.mock("../../../lib/mcp/flows/hydrate.js", () => ({ hydrateFlowNodeForJob: vi.fn(async () => {}) }))
vi.mock("../../../lib/image-set-storage.js", () => ({ discardEndedSetImages: vi.fn(async () => {}) }))

import { executeNode } from "../node-executor.js"
import { POLL_ABSOLUTE_TIMEOUT_MS } from "../types.js"
import type { OrchestratorContext, SimpleNode, AdoptedChildJob } from "../types.js"
import { STOPPED_FINISHING_CODE, TIMED_OUT_FINISHING_CODE } from "../../../lib/stop-rule.js"
import { adoptionSlot } from "../adopted-jobs.js"
import { DEAD_SEND_MARKER, DEAD_SEND_STOPPED_CODE } from "../../../lib/reconcile/dead-send.js"

const MINUTE = 60_000

/** A two-minute cut: a worker node whose real dispatch this harness runs. */
function cutNode(): SimpleNode {
  const edl = {
    version: 1,
    clock: "master",
    sources: [{ id: "A", url: "https://media.test/episode.mp4", kind: "video" }],
    segments: [0, 1].map((i) => ({ id: `s${i}`, inMs: i * MINUTE, outMs: (i + 1) * MINUTE, video: "A" })) as EdlSegment[],
  } as unknown as Edl
  return { id: "cut", type: "apply-edl", data: { edl, output: "video", quality: "final" } }
}

function makeCtx(adopted: Array<[number, AdoptedChildJob]>): OrchestratorContext {
  return {
    executionId: "exec-1",
    workflowId: "wf-1",
    userId: "user-1",
    triggerType: "manual",
    cancelled: false,
    isAppRun: false,
    billingContext: { payer: "user", userId: "user-1" },
    onJobCreated: vi.fn(),
    adoptableIterations: new Map([["cut", new Map(adopted)]]),
  } as unknown as OrchestratorContext
}

/** A job the previous attempt started (its paid call went out) for iteration `i`. */
function startedJob(id: string, over: Record<string, unknown> = {}): void {
  h.jobs.set(id, {
    id, status: "processing", provider_task_id: `task-${id}`, provider_kind: "kie-video", job_type: "apply-edl",
    input_data: { type: "apply-edl", node_id: "cut", provider: "kie" }, output_data: null, error_message: null,
    progress: 40, credits: 40, credits_actual: null, ...over,
  })
}
const finish = (id: string, url: string) => Object.assign(h.jobs.get(id)!, { status: "completed", output_data: { videoUrl: url }, progress: 100 })

function runIteration(node: SimpleNode, ctx: OrchestratorContext, i: number) {
  const settled: Array<{ ok: boolean; value: unknown }> = []
  const done = executeNode(node, {}, [], [node], {}, ctx, i).then(
    (v) => settled.push({ ok: true, value: v }),
    (e) => settled.push({ ok: false, value: e }),
  )
  return { settled, done }
}

async function advance(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 5 * MINUTE) await vi.advanceTimersByTimeAsync(Math.min(5 * MINUTE, left))
}

beforeEach(() => {
  vi.clearAllMocks()
  h.jobs.clear()
  h.inserts.length = 0
  h.updates.length = 0
  h.nextId = 0
  h.execStatus = "running"
  h.execReadFails = false
  h.checkCredits.mockResolvedValue({ allowed: true, balance: 50_000, watermark: false })
  h.reserveCredits.mockResolvedValue({ usageLogId: "usage-new", creditsReserved: 40, watermark: false })
  // The worker a fresh dispatch reaches finishes its job.
  const work = async (_name: string, payload: { jobId?: string }) => {
    if (payload.jobId) finish(payload.jobId, `https://out.test/${payload.jobId}.mp4`)
  }
  h.videoAdd.mockImplementation(work)
  h.renderAdd.mockImplementation(work)
  vi.spyOn(console, "log").mockImplementation(() => undefined)
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("a resumed fan-out polls the job each started iteration already has", () => {
  it("iterations 0 and 2 adopted, 1 not: one new job, one reservation, one dispatch — for iteration 1 only; each adopted iteration returns its own job's result, charged once", async () => {
    startedJob("old-0")
    startedJob("old-2")
    finish("old-0", "https://out.test/old-0.mp4")
    const ctx = makeCtx([
      [0, { jobId: "old-0", usageLogId: "usage-0", creditsReserved: 40 }],
      [2, { jobId: "old-2", usageLogId: "usage-2", creditsReserved: 40 }],
    ])
    const node = cutNode()

    const runs = [0, 1, 2].map((i) => runIteration(node, ctx, i))
    // Iteration 2's job is still being made: its iteration waits for it…
    await advance(1 * MINUTE)
    expect(runs[2]!.settled).toHaveLength(0)
    // …until the worker (or the reconcile sweep, its worker gone) finishes it.
    finish("old-2", "https://out.test/old-2.mp4")
    await advance(1 * MINUTE)
    await Promise.all(runs.map((r) => r.done))

    const results = runs.map((r) => r.settled[0]!)
    expect(results.every((r) => r.ok)).toBe(true)
    const value = (i: number) => results[i]!.value as { output: { videoUrl?: string }; jobId?: string; creditsUsed?: number }
    expect(value(0)).toMatchObject({ jobId: "old-0", output: { videoUrl: "https://out.test/old-0.mp4" }, creditsUsed: 40 })
    expect(value(2)).toMatchObject({ jobId: "old-2", output: { videoUrl: "https://out.test/old-2.mp4" }, creditsUsed: 40 })
    expect(value(1).jobId).toBe("new-1")

    // Exactly one of everything, for the iteration that had no job.
    expect(h.inserts).toHaveLength(1)
    expect((h.inserts[0]!.input_data as Record<string, unknown>).iterationIndex).toBe(1)
    expect(h.reserveCredits).toHaveBeenCalledTimes(1)
    expect(h.videoAdd.mock.calls.length + h.renderAdd.mock.calls.length).toBe(1)
    // Nothing was cancelled or refunded, and each adoption was taken once.
    expect(h.updates.filter((u) => u.patch.status === "cancelled")).toEqual([])
    expect(h.refundJob).not.toHaveBeenCalled()
    expect(ctx.adoptableIterations?.size ?? 0).toBe(0)
    // The run links each iteration to its job, the adopted ones included.
    expect(vi.mocked(ctx.onJobCreated!).mock.calls.map((c) => c[1]).sort()).toEqual(["new-1", "old-0", "old-2"])
  })

  it("an adopted job that fails fails its iteration with the job's own error, as a fresh job's failure does — no new job, nothing cancelled or refunded here", async () => {
    startedJob("old-0", { status: "failed", error_message: "The provider could not make this video." })
    const ctx = makeCtx([[0, { jobId: "old-0", usageLogId: "usage-0", creditsReserved: 40 }]])

    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await done

    expect(settled[0]!.ok).toBe(false)
    expect((settled[0]!.value as Error).message).toBe("The provider could not make this video.")
    expect(h.inserts).toHaveLength(0)
    expect(h.reserveCredits).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
    expect(h.refundJob).not.toHaveBeenCalled()
  })

  it("an adopted job that never ends is given up at the poll's own ceiling: the iteration fails as stopped-waiting, the job is left to finish (not cancelled, not refunded)", async () => {
    startedJob("old-0")
    const ctx = makeCtx([[0, { jobId: "old-0", usageLogId: "usage-0", creditsReserved: 40 }]])

    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(POLL_ABSOLUTE_TIMEOUT_MS - 5 * MINUTE)
    expect(settled).toHaveLength(0)
    await advance(10 * MINUTE)
    await done

    expect(settled[0]!.ok).toBe(false)
    expect((settled[0]!.value as Error & { errorCode?: string }).errorCode).toBe(TIMED_OUT_FINISHING_CODE)
    expect(h.jobs.get("old-0")?.status).toBe("processing")
    expect(h.refundJob).not.toHaveBeenCalled()
    expect(h.refundReserved).not.toHaveBeenCalled()
    expect(h.inserts).toHaveLength(0)
  })

  it("an adoption belongs to its own iteration only: another iteration, and a single-shot run of the node, dispatch fresh and leave it untouched", async () => {
    startedJob("old-2")
    const ctx = makeCtx([[2, { jobId: "old-2", creditsReserved: 40 }]])
    const node = cutNode()

    const other = runIteration(node, ctx, 0)
    await other.done
    const single = executeNode(node, {}, [], [node], {}, ctx)
    await single

    expect(other.settled[0]!.ok).toBe(true)
    expect(h.inserts).toHaveLength(2)
    expect(h.inserts.map((r) => (r.input_data as Record<string, unknown>).iterationIndex)).toEqual([0, undefined])
    expect(ctx.adoptableIterations?.get("cut")?.get(2)?.jobId).toBe("old-2")
    expect(h.jobs.get("old-2")?.status).toBe("processing")
  })
})

// Sub-workflow identity (decided 2026-12-09): two sub-workflow nodes running the
// same child workflow share its inner node ids. A job is stamped with the
// sub-workflow path its node ran under, and an adoption is taken only by the
// node of that path.
describe("a node inside a sub-workflow", () => {
  const scopedCtx = (slot: string, job: AdoptedChildJob): OrchestratorContext =>
    ({ ...makeCtx([]), adoptableIterations: undefined, adoptableJobs: new Map([[slot, job]]) }) as unknown as OrchestratorContext

  it("its job carries the sub-workflow path it ran under, at the insert and in the stored request; a top-level node's carries the empty path", async () => {
    const node = cutNode()
    await executeNode(node, {}, [], [node], {}, makeCtx([]), undefined, undefined, ["sw-a", "sw-x"])
    await executeNode(node, {}, [], [node], {}, makeCtx([]))

    expect((h.inserts[0]!.input_data as Record<string, unknown>).subWorkflowScope).toEqual(["sw-a", "sw-x"])
    expect((h.jobs.get("new-1")!.input_data as Record<string, unknown>).subWorkflowScope).toEqual(["sw-a", "sw-x"])
    expect((h.jobs.get("new-1")!.input_data as Record<string, unknown>).node_id).toBe("cut")
    expect((h.inserts[1]!.input_data as Record<string, unknown>).subWorkflowScope).toEqual([])
    expect((h.jobs.get("new-2")!.input_data as Record<string, unknown>).subWorkflowScope).toEqual([])
  })

  it("an adoption is taken by the node of its own path only: another instance of the same inner node, and the top-level node of that id, dispatch fresh", async () => {
    startedJob("old-a")
    const ctx = scopedCtx(adoptionSlot("cut", ["sw-a"]), { jobId: "old-a", creditsReserved: 40 })
    const node = cutNode()

    await executeNode(node, {}, [], [node], {}, ctx, undefined, undefined, ["sw-b"])
    await executeNode(node, {}, [], [node], {}, ctx)
    expect(h.inserts).toHaveLength(2)
    expect(ctx.adoptableJobs?.get(adoptionSlot("cut", ["sw-a"]))?.jobId).toBe("old-a")

    finish("old-a", "https://out.test/old-a.mp4")
    const own = await executeNode(node, {}, [], [node], {}, ctx, undefined, undefined, ["sw-a"])
    expect(own).toMatchObject({ jobId: "old-a", output: { videoUrl: "https://out.test/old-a.mp4" } })
    expect(h.inserts).toHaveLength(2)
    expect(ctx.adoptableJobs?.size).toBe(0)
  })
})

// A dead send (decided 2026-12-09): an adopted video whose send mark is set but
// whose task id never came back is waited for only while its worker beats. Once
// the heartbeat is stale it is failed and refunded, and the node or item runs
// fresh — unless the run is stopping, which starts nothing new.
describe("an adopted send whose task id never comes back", () => {
  const STALE_AFTER = 30 * MINUTE
  /** A send-marked job on the default provider, its worker last beating `beatAgoMs` ago. */
  function sentJob(id: string, beatAgoMs: number, over: Record<string, unknown> = {}): void {
    startedJob(id, {
      provider_task_id: null, provider_kind: "pre-task", provider_call_started_at: new Date(Date.now() - beatAgoMs).toISOString(),
      video_send_started_at: new Date(Date.now() - 40 * MINUTE).toISOString(), reconcile_attempts: 0, reconcile_last_error: null, ...over,
    })
  }
  const watched = (jobId: string): AdoptedChildJob => ({ jobId, usageLogId: `usage-${jobId}`, creditsReserved: 40, watchDeadSend: true })
  const beat = (id: string) => { h.jobs.get(id)!.provider_call_started_at = new Date(Date.now()).toISOString() }

  it("while its worker beats it is waited for, past the heartbeat threshold, and its result is the item's", async () => {
    sentJob("old-0", 1 * MINUTE)
    const ctx = makeCtx([[0, watched("old-0")]])
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    for (let m = 0; m < 45; m += 5) { await advance(5 * MINUTE); beat("old-0") }
    expect(settled).toHaveLength(0)
    finish("old-0", "https://out.test/old-0.mp4")
    await advance(1 * MINUTE)
    await done

    expect(settled[0]!.value).toMatchObject({ jobId: "old-0", output: { videoUrl: "https://out.test/old-0.mp4" } })
    expect(h.inserts).toHaveLength(0)
    expect(h.refundReserved).not.toHaveBeenCalled()
  })

  it("its heartbeat goes stale with no task id: failed and refunded, released from its node, and the item runs fresh — one new job, its result returned", async () => {
    sentJob("old-0", 25 * MINUTE, { idempotency_key: "wf-exec-1-cut-0", workflow_execution_id: "exec-1" })
    const ctx = makeCtx([[0, watched("old-0")]])
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(10 * MINUTE)
    await done

    const old = h.jobs.get("old-0")!
    expect(old.status).toBe("failed")
    expect(old.reconcile_last_error).toBe(DEAD_SEND_MARKER)
    expect((old.input_data as Record<string, unknown>).node_id).toBeUndefined()
    // Its request key is given back with the fail, so the item's new request is not answered with it.
    expect(old.idempotency_key).toBeNull()
    expect(h.refundReserved).toHaveBeenCalledWith("old-0")
    expect(h.inserts).toHaveLength(1)
    expect((h.inserts[0]!.input_data as Record<string, unknown>).iterationIndex).toBe(0)
    expect(settled[0]).toMatchObject({ ok: true, value: { jobId: "new-1", output: { videoUrl: "https://out.test/new-1.mp4" } } })
  })

  it("the reconcile sweep fails it first: the item runs fresh, and the swept job is released from its node", async () => {
    sentJob("old-0", STALE_AFTER + MINUTE, {
      status: "failed", reconcile_last_error: "reconcile_no_recovery", error_message: "This run was interrupted on our side and could not be finished. Any credits it held were returned. Please run it again.",
      idempotency_key: "wf-exec-1-cut-0", workflow_execution_id: "exec-1",
    })
    const ctx = makeCtx([[0, watched("old-0")]])
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(1 * MINUTE)
    await done

    expect((h.jobs.get("old-0")!.input_data as Record<string, unknown>).node_id).toBeUndefined()
    // Its request key is given back, so the item's new request is not answered with the swept job.
    expect(h.jobs.get("old-0")!.idempotency_key).toBeNull()
    expect(h.refundReserved).not.toHaveBeenCalledWith("old-0")
    expect(settled[0]).toMatchObject({ ok: true, value: { jobId: "new-1" } })
  })

  it("its task id comes back: it is watched no more, and waited for past the heartbeat threshold like any adopted job", async () => {
    sentJob("old-0", 25 * MINUTE)
    const ctx = makeCtx([[0, watched("old-0")]])
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    Object.assign(h.jobs.get("old-0")!, { provider_task_id: "task-0", provider_kind: "kie-video" })
    await advance(20 * MINUTE)
    expect(settled).toHaveLength(0)
    finish("old-0", "https://out.test/old-0.mp4")
    await advance(1 * MINUTE)
    await done

    expect(settled[0]!.value).toMatchObject({ jobId: "old-0" })
    expect(h.jobs.get("old-0")!.status).toBe("completed")
    expect(h.inserts).toHaveLength(0)
  })

  it("the run is stopping: the dead send is failed and refunded, but nothing new is dispatched — the node ends without a second job", async () => {
    sentJob("old-0", 25 * MINUTE)
    const ctx = makeCtx([[0, watched("old-0")]])
    h.execStatus = "stopping"
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(10 * MINUTE)
    await done

    expect(h.jobs.get("old-0")!.status).toBe("failed")
    expect(h.refundReserved).toHaveBeenCalledWith("old-0")
    expect(h.inserts).toHaveLength(0)
    expect(settled[0]!.ok).toBe(false)
    expect((settled[0]!.value as Error & { errorCode?: string }).errorCode).toBe(DEAD_SEND_STOPPED_CODE)
  })

  it("the run already ended (a sweep wrote its end): the dead send is failed and refunded, nothing new is dispatched, and the node fails plainly — not as a Stop", async () => {
    sentJob("old-0", 25 * MINUTE)
    const ctx = makeCtx([[0, watched("old-0")]])
    h.execStatus = "timed_out"
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(10 * MINUTE)
    await done

    expect(h.jobs.get("old-0")!.status).toBe("failed")
    expect(h.refundReserved).toHaveBeenCalledWith("old-0")
    expect(h.inserts).toHaveLength(0)
    expect(settled[0]!.ok).toBe(false)
    expect((settled[0]!.value as Error & { errorCode?: string }).errorCode).toBeUndefined()
    // This attempt then ends at its level boundary without writing a status over that end.
    expect(ctx.runAlreadyEnded).toBe(true)
  })

  it("the run's status cannot be read, even on a second try: the dead send is failed and refunded, nothing new is dispatched, and the node fails plainly", async () => {
    sentJob("old-0", 25 * MINUTE)
    const ctx = makeCtx([[0, watched("old-0")]])
    h.execReadFails = true
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(10 * MINUTE)
    await done

    expect(h.jobs.get("old-0")!.status).toBe("failed")
    expect(h.refundReserved).toHaveBeenCalledWith("old-0")
    expect(h.inserts).toHaveLength(0)
    expect(settled[0]!.ok).toBe(false)
    const err = settled[0]!.value as Error & { errorCode?: string }
    expect(err.errorCode).toBeUndefined()
    expect(err.message).toMatch(/could not be read/)
    expect(ctx.runAlreadyEnded).toBeFalsy()
  })

  it("a run still `pending` (its claim write failed) is one nobody stopped: the item runs fresh", async () => {
    sentJob("old-0", 25 * MINUTE)
    const ctx = makeCtx([[0, watched("old-0")]])
    h.execStatus = "pending"
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(10 * MINUTE)
    await done

    expect(h.inserts).toHaveLength(1)
    expect(settled[0]).toMatchObject({ ok: true, value: { jobId: "new-1" } })
  })

  it("a Stop after current finishing the adopted level starts nothing new either", async () => {
    sentJob("old-0", 25 * MINUTE)
    const ctx = { ...makeCtx([]), adoptableIterations: undefined, adoptableJobs: new Map([["cut", watched("old-0")]]), finishingAdoptedOnly: true } as unknown as OrchestratorContext
    const node = cutNode()
    const run = executeNode(node, {}, [], [node], {}, ctx).then((v) => ({ ok: true, v }), (e: unknown) => ({ ok: false, v: e }))
    await advance(10 * MINUTE)
    const out = await run

    expect(out.ok).toBe(false)
    expect((out.v as Error & { errorCode?: string }).errorCode).toBe(DEAD_SEND_STOPPED_CODE)
    expect(h.jobs.get("old-0")!.status).toBe("failed")
    expect(h.inserts).toHaveLength(0)
  })
})

// A Stop while an adopted job is polled (decided 2026-12-09): the job's paid
// call went out, so neither kind of Stop cancels or refunds it.
describe("a Stop while an adopted job is polled", () => {
  it("Stop after current: the adopted job is waited for to its end, and its result is the item's", async () => {
    startedJob("old-0")
    const ctx = makeCtx([[0, { jobId: "old-0", usageLogId: "usage-0", creditsReserved: 40 }]])
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(5 * MINUTE)
    h.execStatus = "stopping"
    await advance(15 * MINUTE)
    expect(settled).toHaveLength(0)
    finish("old-0", "https://out.test/old-0.mp4")
    await advance(1 * MINUTE)
    await done

    expect(settled[0]).toMatchObject({ ok: true, value: { jobId: "old-0", output: { videoUrl: "https://out.test/old-0.mp4" } } })
    expect(h.inserts).toHaveLength(0)
    expect(h.refundReserved).not.toHaveBeenCalled()
  })

  it("a Cancel: the started job is left to finish (not cancelled, not refunded), the item ends stopped-finishing, and nothing new is dispatched", async () => {
    startedJob("old-0")
    const ctx = makeCtx([[0, { jobId: "old-0", usageLogId: "usage-0", creditsReserved: 40 }]])
    const { settled, done } = runIteration(cutNode(), ctx, 0)
    await advance(5 * MINUTE)
    h.execStatus = "cancelled"
    await advance(5 * MINUTE)
    await done

    expect(settled[0]!.ok).toBe(false)
    expect((settled[0]!.value as Error & { errorCode?: string }).errorCode).toBe(STOPPED_FINISHING_CODE)
    expect(h.jobs.get("old-0")!.status).toBe("processing")
    expect(h.updates.filter((u) => u.id === "old-0" && u.patch.status !== undefined)).toEqual([])
    expect(h.refundReserved).not.toHaveBeenCalled()
    expect(h.refundJob).not.toHaveBeenCalled()
    expect(h.inserts).toHaveLength(0)
  })
})
