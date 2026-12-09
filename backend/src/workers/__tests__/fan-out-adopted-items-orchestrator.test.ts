// @test-reads-none an in-memory database double; reads no repo file
/**
 * A resumed run's adopted fan-out items — REAL orchestrator path (decided
 * 2026-12-09).
 *
 * The resume (`cancelInFlightChildJobs`, unit-tested on its own) hands the run
 * the started jobs of a followed video lane, one per item it belongs to
 * (`ctx.adoptableIterations`). Here the real `processWorkflowExecution` and
 * its real fan-out dispatch (`executeNodeForList`) run a list node over a
 * re-picked run: each item reaches the executor, which takes its item's job
 * through the real `takeAdoptedJob` (the executor's step 0) — the rest of the
 * executor is replaced by a double that answers for the job it took, or for a
 * fresh dispatch. Items run one at a time (a run width of 1), so every order
 * below is the order the dispatch chose.
 *
 * Graph: Upload → Split into Chunks → Clip (Each).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Job } from "bullmq"
import type { AdoptedChildJob, OrchestratorContext, WorkflowExecutionJob } from "../../services/workflow-engine/types.js"
import type { ExecuteNodeResult } from "../../services/workflow-engine/node-executor.js"
import { makeSweepDb, type SweepDb } from "../../lib/concurrency-lanes/__tests__/fake-sweep-db.js"

const h = vi.hoisted(() => ({
  db: null as unknown as { client: { from(t: string): unknown } },
  parts: [] as string[],
  /** What the resume found: the jobs of single-shot nodes, and of fan-out items. */
  adoptable: new Map<string, AdoptedChildJob>(),
  adoptableIterations: new Map<string, Map<number, AdoptedChildJob>>(),
  /** Items the prior attempt finished (`loadCompletedFanOutIterations`). */
  prior: new Map<number, ExecuteNodeResult>(),
  /** Fresh items that fail when dispatched. */
  failFresh: new Set<number>(),
  /** An adopted job that ends in an error instead of its result. */
  adoptedThrows: new Map<string, Error>(),
  /** What happens while an adopted job is polled (a Stop pressed, a Discard). */
  onAdopted: null as null | (() => void),
  /** Every executor call: its node, item, and what it did. */
  calls: [] as Array<{ node: string; item?: number; did: string; finishingAdoptedOnly?: boolean }>,
  ctx: null as OrchestratorContext | null,
  events: [] as Array<{ type: string }>,
  executeNode: vi.fn(async (node: { id: string; type: string }, ...rest: unknown[]): Promise<ExecuteNodeResult> => {
    const ctx = rest[4] as OrchestratorContext
    const item = rest[5] as number | undefined
    h.ctx = ctx
    if (node.type === "split-media") {
      h.calls.push({ node: node.id, did: "ran" })
      return { output: { videoUrl: h.parts[0], videoUrls: h.parts }, creditsUsed: 0 }
    }
    // The executor's step 0, as written: the job this node (or this item) adopts.
    const { takeAdoptedJob } = await import("../../services/workflow-engine/adopted-jobs.js")
    const adopted = takeAdoptedJob(ctx, node.id, item)
    if (adopted) {
      h.calls.push({ node: node.id, item, did: `adopted ${adopted.jobId}`, finishingAdoptedOnly: ctx.finishingAdoptedOnly })
      h.onAdopted?.()
      const err = h.adoptedThrows.get(adopted.jobId)
      if (err) throw err
      return { output: { videoUrl: `https://cdn/${adopted.jobId}.mp4` }, creditsUsed: 0, jobId: adopted.jobId } as ExecuteNodeResult
    }
    h.calls.push({ node: node.id, item, did: "dispatched", finishingAdoptedOnly: ctx.finishingAdoptedOnly })
    if (item !== undefined && h.failFresh.has(item)) throw new Error(`item ${item} failed`)
    return { output: { videoUrl: `https://cdn/fresh-${node.id}-${item ?? "single"}.mp4` }, creditsUsed: 0 }
  }),
}))

vi.mock("@/lib/config.js", () => ({
  // A run width of 1: the items run one after another, in the order the dispatch picks.
  config: { REDIS_URL: "redis://localhost:6379", ORCHESTRATOR_CONCURRENCY: 2, MAX_CONCURRENT_NODES_PER_EXECUTION: 1 },
  hasCredits: () => false,
  isCloud: () => false,
  isCommunity: () => true,
  isBusiness: () => false,
  hasAdmin: () => false,
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: (t: string) => h.db.client.from(t) } }))
vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock("@/services/workflow-engine/node-executor.js", () => ({
  executeNode: h.executeNode,
  loadCompletedFanOutIterations: vi.fn(async () => new Map(h.prior)),
}))
vi.mock("@/lib/reconcile/node-states.js", () => ({
  reconcileNodeStatesFromJobs: vi.fn(async (states: unknown) => ({ next: states, changed: false })),
}))
vi.mock("@/lib/reconcile/cancel-inflight-jobs.js", () => ({
  cancelInFlightChildJobs: vi.fn(async () => ({
    cancelled: 0,
    adoptable: new Map(h.adoptable),
    adoptableIterations: new Map([...h.adoptableIterations].map(([k, v]) => [k, new Map(v)])),
  })),
}))
vi.mock("@/services/execution-stats.js", () => ({
  buildStatsKey: vi.fn().mockReturnValue(null),
  upsertExecutionStats: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/lib/execution-events.js", () => ({
  executionEvents: { emit: (_id: string, event: { type: string }) => { h.events.push(event) } },
}))

const { processWorkflowExecution } = await import("../orchestrator-worker.js")
const { DEAD_SEND_STOPPED_CODE, deadSendRunEndedError, deadSendStoppedError } = await import("../../lib/reconcile/dead-send.js")

const EXEC = "00000000-0000-4000-8000-0000000000f1"
let db: SweepDb

const part = (i: number) => `https://cdn/part-${i}.mp4`
const job = (id: string): AdoptedChildJob => ({ jobId: id, usageLogId: `usage-${id}`, creditsReserved: 40 })
const execRow = () => db.row("workflow_executions", EXEC)!
const states = () => execRow().node_states as Record<string, { status: string; error?: string; errorCode?: string; output?: Record<string, unknown> }>
const clipCalls = () => h.calls.filter((c) => c.node === "clip").map((c) => `${c.item ?? "-"}: ${c.did}`)
/** The adoptions nothing took: jobs left running, in the owner's library, charged. */
const untaken = () => [...(h.ctx?.adoptableIterations?.get("clip")?.entries() ?? [])].map(([i, j]) => `${i}: ${j.jobId}`)

function graph(clipEdge: Record<string, unknown> = { outputMode: "each" }): void {
  db.rows("workflows").push({
    id: "wf-1",
    user_id: "owner-1",
    nodes: [
      { id: "up", type: "upload-video", data: { label: "Upload Video", url: "https://cdn/src.mp4" } },
      { id: "split", type: "split-media", data: { label: "Split", chunkDuration: 10, minPartDuration: 4 } },
      { id: "clip", type: "trim-video", data: { label: "Clip", startTime: 0, endTime: 0, fieldMappings: {}, trimMode: "keep-first-seconds", keepFirstSeconds: 2 } },
    ],
    edges: [
      { id: "e1", source: "up", target: "split", sourceHandle: "video", targetHandle: "video" },
      { id: "e2", source: "split", target: "clip", sourceHandle: "video", targetHandle: "in", data: clipEdge },
    ],
    settings: {},
  })
}

function run(): Promise<void> {
  return processWorkflowExecution({ data: { executionId: EXEC, workflowId: "wf-1", userId: "owner-1", triggerType: "manual" } } as unknown as Job<WorkflowExecutionJob>)
}

beforeEach(() => {
  db = makeSweepDb()
  h.db = db
  h.parts = [part(0), part(1), part(2), part(3)]
  h.adoptable = new Map()
  h.adoptableIterations = new Map()
  h.prior = new Map()
  h.failFresh = new Set()
  h.adoptedThrows = new Map()
  h.onAdopted = null
  h.calls.length = 0
  h.ctx = null
  h.events.length = 0
  h.executeNode.mockClear()
  db.rows("profiles").push({ id: "owner-1", tier: "pro", prompt_templates: null })
  // A re-picked run: its first attempt died mid-level.
  db.rows("workflow_executions").push({ id: EXEC, user_id: "owner-1", workflow_id: "wf-1", status: "running", started_at: new Date(Date.now() - 60_000).toISOString(), node_states: {} })
  vi.spyOn(console, "log").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  vi.spyOn(console, "error").mockImplementation(() => undefined)
})

describe("a resumed fan-out over a followed video lane", () => {
  it("an item the prior attempt finished is reused, a started one polls its own job, the rest dispatch fresh — each result in its item's place", async () => {
    graph()
    h.prior = new Map([[0, { output: { videoUrl: "https://cdn/done-0.mp4" }, creditsUsed: 0 }]])
    h.adoptableIterations = new Map([["clip", new Map([[1, job("job-1")], [3, job("job-3")]])]])
    await run()

    // Item 0 never reaches the executor; 1 and 3 take their own jobs; 2 alone is dispatched.
    expect(clipCalls()).toEqual(["1: adopted job-1", "2: dispatched", "3: adopted job-3"])
    expect(untaken()).toEqual([])
    expect(states().clip?.status).toBe("completed")
    expect(states().clip?.output?.listResults).toEqual([
      "https://cdn/done-0.mp4", "https://cdn/job-1.mp4", "https://cdn/fresh-clip-2.mp4", "https://cdn/job-3.mp4",
    ])
    expect(execRow().status).toBe("completed")
  })

  it("an item the prior attempt finished wins over an adoption for the same item: the finished result is used, and that job is not polled", async () => {
    graph()
    h.parts = [part(0), part(1)]
    h.prior = new Map([[0, { output: { videoUrl: "https://cdn/done-0.mp4" }, creditsUsed: 0 }]])
    h.adoptableIterations = new Map([["clip", new Map([[0, job("job-0")]])]])
    await run()

    expect(clipCalls()).toEqual(["1: dispatched"])
    expect(untaken()).toEqual(["0: job-0"])
    expect(states().clip?.output?.listResults).toEqual(["https://cdn/done-0.mp4", "https://cdn/fresh-clip-1.mp4"])
  })

  it("fail-fast: an item that fails stops the items not started yet — an adoption among them is not polled (its job finishes in the library, charged); the items that succeeded are kept", async () => {
    graph()
    h.parts = [part(0), part(1), part(2)]
    h.adoptableIterations = new Map([["clip", new Map([[0, job("job-0")], [2, job("job-2")]])]])
    h.failFresh = new Set([1])
    await run()

    expect(clipCalls()).toEqual(["0: adopted job-0", "1: dispatched"])
    expect(untaken()).toEqual(["2: job-2"])
    // No item ran twice, and nothing replaced the adopted job that was not polled.
    expect(h.calls.filter((c) => c.node === "clip" && c.item === 2)).toEqual([])
  })

  it("an adopted item whose job fails fails as a fresh item would: the next item is not started, nothing is dispatched in its place", async () => {
    graph()
    h.parts = [part(0), part(1)]
    h.adoptableIterations = new Map([["clip", new Map([[0, job("job-0")]])]])
    h.adoptedThrows = new Map([["job-0", new Error("the model refused")]])
    await run()

    expect(clipCalls()).toEqual(["0: adopted job-0"])
    expect(states().clip?.status).toBe("failed")
    expect(execRow().status).toBe("failed")
  })

  it("a node that no longer runs over the list (an editor run re-reads the graph): it runs once, fresh, and the items' jobs are not taken", async () => {
    graph({})
    h.adoptableIterations = new Map([["clip", new Map([[0, job("job-0")], [1, job("job-1")]])]])
    await run()

    expect(clipCalls()).toEqual(["-: dispatched"])
    expect(untaken()).toEqual(["0: job-0", "1: job-1"])
    expect(states().clip?.status).toBe("completed")
  })
})

describe("Stop after current on a re-picked run", () => {
  it("with only items adopted: the run settles at once — nothing runs, the items' jobs finish in the library, and it ends cancelled", async () => {
    graph()
    Object.assign(execRow(), { status: "stopping" })
    h.adoptableIterations = new Map([["clip", new Map([[0, job("job-0")], [1, job("job-1")]])]])
    await run()

    expect(h.executeNode).not.toHaveBeenCalled()
    expect(execRow().status).toBe("cancelled")
    expect(h.events.map((e) => e.type)).not.toContain("execution:completed")
  })

  it("with a single-shot send adopted: that node alone is finished, told nothing new may start", async () => {
    graph({})
    Object.assign(execRow(), { status: "stopping", node_states: { split: { status: "completed", output: { videoUrl: part(0), videoUrls: h.parts } }, up: { status: "completed", output: { videoUrl: "https://cdn/src.mp4" } } } })
    h.adoptable = new Map([["clip", { ...job("job-sent"), watchDeadSend: true }]])
    await run()

    expect(h.calls.map((c) => `${c.node}: ${c.did}`)).toEqual(["clip: adopted job-sent"])
    expect(h.calls[0]!.finishingAdoptedOnly).toBe(true)
    expect(states().clip?.status).toBe("completed")
    expect(execRow().status).toBe("cancelled")
  })

  it("with a single-shot send adopted whose worker is gone: its node ends without a second job, and the run ends cancelled, not failed", async () => {
    graph({})
    Object.assign(execRow(), { status: "stopping", node_states: { split: { status: "completed", output: { videoUrl: part(0), videoUrls: h.parts } }, up: { status: "completed", output: { videoUrl: "https://cdn/src.mp4" } } } })
    h.adoptable = new Map([["clip", { ...job("job-sent"), watchDeadSend: true }]])
    // What the executor ends the node with when the dead send is replaced under a Stop.
    h.adoptedThrows = new Map([["job-sent", deadSendStoppedError()]])
    await run()

    expect(h.calls.map((c) => `${c.node}: ${c.did}`)).toEqual(["clip: adopted job-sent"])
    expect(states().clip?.errorCode).toBe(DEAD_SEND_STOPPED_CODE)
    expect(execRow().status).toBe("cancelled")
    expect(h.events.map((e) => e.type)).toContain("execution:cancelled")
    expect(h.events.map((e) => e.type)).not.toContain("execution:failed")
  })

  it("a dead send left unrun beside a node that really failed: the run ends failed, as any failure ends it", async () => {
    db.rows("workflows").push({
      id: "wf-1",
      user_id: "owner-1",
      nodes: [
        { id: "up", type: "upload-video", data: { label: "Upload Video", url: "https://cdn/src.mp4" } },
        { id: "clip", type: "trim-video", data: { label: "Clip", startTime: 0, endTime: 0, fieldMappings: {}, trimMode: "keep-first-seconds", keepFirstSeconds: 2 } },
        { id: "other", type: "trim-video", data: { label: "Other", startTime: 0, endTime: 0, fieldMappings: {}, trimMode: "keep-first-seconds", keepFirstSeconds: 2 } },
      ],
      edges: [
        { id: "e1", source: "up", target: "clip", sourceHandle: "video", targetHandle: "in" },
        { id: "e2", source: "up", target: "other", sourceHandle: "video", targetHandle: "in" },
      ],
      settings: {},
    })
    // One level, two adopted nodes: one ends with the dead-send stopped code, the other fails for real.
    h.adoptable = new Map([["clip", { ...job("job-sent"), watchDeadSend: true }], ["other", job("job-other")]])
    h.adoptedThrows = new Map([["job-sent", deadSendStoppedError()], ["job-other", new Error("the model refused")]])
    await run()

    expect(states().clip?.errorCode).toBe(DEAD_SEND_STOPPED_CODE)
    expect(states().other?.status).toBe("failed")
    expect(execRow().status).toBe("failed")
  })

  it("a Stop pressed while a fan-out's items poll sends that died: no item runs again (fail-fast leaves the next one unpolled), the node carries the Stop's code, and the run ends cancelled, not failed", async () => {
    graph()
    h.parts = [part(0), part(1)]
    h.adoptableIterations = new Map([["clip", new Map([[0, job("job-0")], [1, job("job-1")]])]])
    h.adoptedThrows = new Map([["job-0", deadSendStoppedError()], ["job-1", deadSendStoppedError()]])
    h.onAdopted = () => { execRow().status = "stopping" }
    await run()

    expect(clipCalls()).toEqual(["0: adopted job-0"])
    expect(untaken()).toEqual(["1: job-1"])
    expect(states().clip).toMatchObject({ status: "failed", errorCode: DEAD_SEND_STOPPED_CODE })
    expect(execRow().status).toBe("cancelled")
  })

  it("Discard Run while a single-shot send that died is polled: the run ends discarded, never rewritten as cancelled", async () => {
    graph({})
    h.adoptable = new Map([["clip", { ...job("job-sent"), watchDeadSend: true }]])
    h.adoptedThrows = new Map([["job-sent", deadSendStoppedError()]])
    h.onAdopted = () => { execRow().status = "discarded" }
    await run()

    expect(states().clip?.errorCode).toBe(DEAD_SEND_STOPPED_CODE)
    expect(execRow().status).toBe("discarded")
    expect(h.events.map((e) => e.type)).toContain("execution:discarded")
    expect(h.events.map((e) => e.type)).not.toContain("execution:cancelled")
  })
})

// Decided 2026-12-09: a sweep onto a live run can write its end while this
// attempt still runs. A step whose adopted send died then starts nothing new
// (the executor's `ended` verdict, `ctx.runAlreadyEnded`), and this attempt
// ends at its level boundary without writing a status over that end.
describe("a run another writer already ended", () => {
  it("a single-shot send that died after the run was ended elsewhere: the run keeps that end, the step keeps its own failed state", async () => {
    graph({})
    h.adoptable = new Map([["clip", { ...job("job-sent"), watchDeadSend: true }]])
    h.adoptedThrows = new Map([["job-sent", deadSendRunEndedError()]])
    const endedAt = "2026-12-09T10:00:00.000Z"
    h.onAdopted = () => {
      Object.assign(execRow(), { status: "timed_out", error_message: "Workflow execution timed out", completed_at: endedAt })
      h.ctx!.runAlreadyEnded = true
    }
    await run()

    expect(execRow()).toMatchObject({ status: "timed_out", error_message: "Workflow execution timed out", completed_at: endedAt })
    expect(states().clip).toMatchObject({ status: "failed" })
    expect(states().clip?.error).toMatch(/already ended/)
    const types = h.events.map((e) => e.type)
    expect(types).not.toContain("execution:failed")
    expect(types).not.toContain("execution:cancelled")
    expect(types).not.toContain("execution:completed")
  })
})
