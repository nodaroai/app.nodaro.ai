/**
 * A RUN OF SEEDANCE 2.6 THAT ITS ROUTE CANNOT CARRY, INSIDE A SUB-WORKFLOW — REAL orchestrator path.
 *
 * The pre-run check (lib/route-choice-refusal.ts) reads the graphs the run
 * nests (`loadNestedRunGraphs`, the run's own loader) and, beyond them, the
 * components the run reaches (`componentRunGraphs`). Decided 2026-12-21: that
 * extra read is skipped only where no node of the run, nor of a graph it nests,
 * is a sub-workflow or a component, so no refusal before a hold is lost. Here:
 * a 2.6 node inside a sub-workflow (and two levels down) refuses the run before
 * any node runs or holds; a 2.6 node inside a component the same, through the
 * read; a run with no sub-workflow and no component reads no composed graph at
 * all; a run with a sub-workflow still does. Against the shipped catalog: the
 * fixture-driven rules are route-only-preflight-orchestrator.test.ts's.
 */

import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Job } from "bullmq"
import type { WorkflowExecutionJob } from "../../services/workflow-engine/types.js"
import { ugcComposedKey } from "@nodaro/render-rules"

// ---------------------------------------------------------------------------
// Mocks — leaf I/O only.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const executeNodeCalls: string[] = []
  // A node that runs is a node that holds: nothing dispatched means nothing reserved.
  const executeNode = vi.fn(async (node: { id: string }) => {
    executeNodeCalls.push(node.id)
    return { output: { videoUrl: "https://example.com/v.mp4" }, creditsUsed: 10 }
  })

  const updateExecutionWithRetry = vi.fn().mockResolvedValue({ ok: true, cancelledRace: false, attempts: 1 })

  /** The `workflows` table: id → row. */
  const workflows = new Map<string, Record<string, unknown>>()
  const execSelectRow = { status: "queued", node_states: {} }

  function chain(table: string, columns?: string) {
    const filters: Record<string, unknown> = {}
    const resolve = () => {
      if (table === "workflows") {
        const row = workflows.get(filters.id as string)
        if (!row) return { data: null, error: { message: "nf" } }
        // The nested load is owner-scoped; an unscoped parent load has no filter.
        if (filters.user_id !== undefined && row.user_id !== filters.user_id) return { data: null, error: { message: "nf" } }
        return { data: row, error: null }
      }
      if (table === "profiles") return { data: { prompt_templates: null, tier: "pro" }, error: null }
      if (table === "workflow_executions" && columns === "status, node_states") return { data: execSelectRow, error: null }
      return { data: null, error: null }
    }
    const self = {
      eq: (column: string, value: unknown) => {
        filters[column] = value
        return self
      },
      is: () => self,
      single: async () => resolve(),
      maybeSingle: async () => resolve(),
    }
    return self
  }

  const from = vi.fn((table: string) => ({
    select: (columns?: string) => chain(table, columns),
    update: () => ({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }),
    insert: () => ({ select: () => ({ single: async () => ({ data: null, error: null }) }) }),
  }))

  return { executeNode, executeNodeCalls, updateExecutionWithRetry, from, workflows }
})

vi.mock("@/lib/config.js", () => ({
  config: {
    REDIS_URL: "redis://localhost:6379",
    ORCHESTRATOR_CONCURRENCY: 2,
    MAX_CONCURRENT_NODES_PER_EXECUTION: 12,
  },
  hasCredits: () => true,
  llmMeteredPricing: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => false,
}))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: mocks.from } }))
// No choice is hidden: the route-only reading stands on its own.
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => ({}) }))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/services/workflow-engine/node-executor.js", () => ({
  executeNode: mocks.executeNode,
  loadCompletedFanOutIterations: vi.fn().mockResolvedValue(new Map()),
}))

vi.mock("@/lib/reconcile/node-states.js", () => ({
  reconcileNodeStatesFromJobs: vi.fn(async (states: unknown) => ({ next: states, changed: false })),
}))

vi.mock("@/lib/reconcile/cancel-inflight-jobs.js", () => ({
  cancelInFlightChildJobs: vi.fn().mockResolvedValue({ cancelled: 0, adoptable: new Map(), adoptableIterations: new Map() }),
}))

vi.mock("@/lib/execution-writes.js", () => ({
  updateExecutionWithRetry: mocks.updateExecutionWithRetry,
}))

vi.mock("@/services/execution-stats.js", () => ({
  buildStatsKey: vi.fn().mockReturnValue(null),
  upsertExecutionStats: vi.fn().mockResolvedValue(undefined),
}))

// No metered LLM call in these graphs.
vi.mock("@/ee/billing/credits.js", () => ({ unpricedMeteredLlmOfRun: () => null }))

// The composed read (a component's published snapshot, and the graphs it references): counted, and
// answering the graphs a test sets. The real `componentRunGraphs` decides whether it is made at all.
const composed = vi.hoisted(() => ({ graph: new Map<string, { nodes: unknown[]; edges: unknown[] }>(), calls: 0 }))
vi.mock("@/lib/ugc-composed-graph.js", () => ({
  loadUgcComposedGraph: async () => {
    composed.calls++
    return { graph: composed.graph, opaque: new Map(), failed: false, loads: composed.graph.size }
  },
}))

import { processWorkflowExecution } from "../orchestrator-worker.js"
const { ROUTE_REFUSAL_MESSAGES } = await import("../../lib/video-route-refusal.js")

// ---------------------------------------------------------------------------
// Fixtures: two paid nodes, then a third node that holds (or nests) a Seedance 2.6 run.
// ---------------------------------------------------------------------------

const OWNER = "owner-1"
const FIRST = { id: "gv1", type: "generate-video", data: { prompt: "a woman says hello" } }
const SECOND = { id: "gi1", type: "generate-image", data: { prompt: "a poster" } }
/** Seedance 2.6 on Lip Sync: a step no route of it runs (`step_not_offered`). */
const LIP_SYNC_2_6 = { id: "ls-inner", type: "lip-sync", data: { provider: "seedance-2-6" } }
const CLEAN = { id: "gi-inner", type: "generate-image", data: { prompt: "a cat" } }

function makeJob(third: { id: string; type: string; data: Record<string, unknown> }, graphs: Record<string, ReadonlyArray<Record<string, unknown>>> = {}): Job<WorkflowExecutionJob> {
  mocks.workflows.set("wf-1", {
    nodes: [FIRST, SECOND, third],
    edges: [{ id: "e1", source: "gv1", target: third.id, sourceHandle: null, targetHandle: null }],
    settings: {},
    user_id: OWNER,
  })
  for (const [id, nodes] of Object.entries(graphs)) mocks.workflows.set(id, { nodes, edges: [], user_id: OWNER })
  return { data: { executionId: "exec-1", workflowId: "wf-1", userId: OWNER, triggerType: "webhook" } } as unknown as Job<WorkflowExecutionJob>
}

function failedWrite(): { error_message?: string } | undefined {
  const call = mocks.updateExecutionWithRetry.mock.calls.find(([, updates]) => (updates as { status?: string })?.status === "failed")
  return call?.[1] as { error_message?: string } | undefined
}

describe("orchestrator pre-run check — Seedance 2.6 inside a sub-workflow or a component", () => {
  beforeEach(() => {
    mocks.executeNode.mockClear()
    mocks.executeNodeCalls.length = 0
    mocks.updateExecutionWithRetry.mockClear()
    mocks.workflows.clear()
    composed.graph = new Map()
    composed.calls = 0
  })

  it("a 2.6 lip sync inside a sub-workflow refuses the run before node 1 runs or holds, with the hold's sentence", async () => {
    await processWorkflowExecution(makeJob({ id: "sw1", type: "sub-workflow", data: { workflowId: "wf-child" } }, { "wf-child": [LIP_SYNC_2_6] }))
    expect(mocks.executeNodeCalls, "nothing dispatched means nothing reserved").toEqual([])
    expect(failedWrite()?.error_message).toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
  })

  it("two sub-workflows down, the same", async () => {
    await processWorkflowExecution(makeJob(
      { id: "sw1", type: "sub-workflow", data: { workflowId: "wf-child" } },
      { "wf-child": [{ id: "sw2", type: "sub-workflow", data: { workflowId: "wf-grandchild" } }], "wf-grandchild": [LIP_SYNC_2_6] },
    ))
    expect(mocks.executeNodeCalls).toEqual([])
    expect(failedWrite()?.error_message).toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
  })

  it("a 2.6 lip sync inside a component refuses the run the same way, through the composed read", async () => {
    const component = { id: "comp1", type: "component", data: { appSlug: "dub" } }
    composed.graph = new Map([
      [ugcComposedKey([]), { nodes: [FIRST, SECOND, component], edges: [] }],
      [ugcComposedKey(["comp1"]), { nodes: [LIP_SYNC_2_6], edges: [] }],
    ])
    await processWorkflowExecution(makeJob(component))
    expect(composed.calls).toBe(1)
    expect(mocks.executeNodeCalls).toEqual([])
    expect(failedWrite()?.error_message).toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
  })

  it("a run with no sub-workflow and no component reads no composed graph, and starts", async () => {
    await processWorkflowExecution(makeJob({ id: "gv2", type: "generate-video", data: { provider: "seedance-2-6", prompt: "a lighthouse" } }))
    expect(composed.calls, "the read is skipped").toBe(0)
    expect(failedWrite()?.error_message ?? "").not.toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
    expect(mocks.executeNodeCalls).toContain("gv1")
  })

  it("a run with a sub-workflow keeps the read (once), and starts when nothing in it is refused", async () => {
    await processWorkflowExecution(makeJob({ id: "sw1", type: "sub-workflow", data: { workflowId: "wf-child" } }, { "wf-child": [CLEAN] }))
    expect(composed.calls).toBe(1)
    expect(mocks.executeNodeCalls).toContain("gv1")
  })
})
