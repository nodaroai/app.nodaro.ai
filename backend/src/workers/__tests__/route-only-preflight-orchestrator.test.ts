/**
 * A RUN OF A MODEL SERVED ONLY BY A ROUTE THAT ITS ROUTE CANNOT CARRY — REAL orchestrator path.
 *
 * Such a run is refused at its own hold (lib/route-only-gate.ts), but by then
 * every node upstream of it has run and charged. The orchestrator's pre-run
 * check (lib/route-choice-refusal.ts) reads every node the run executes, and
 * every component it runs, as its hold will read it, and refuses the whole
 * execution before any node dispatches, with the hold's own sentence
 * (`step_not_offered`). Harness mirrors llm-unpriced-preflight-orchestrator.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Job } from "bullmq"
import type { WorkflowExecutionJob } from "../../services/workflow-engine/types.js"

await vi.hoisted(async () => (await import("../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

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
        return row ? { data: row, error: null } : { data: null, error: { message: "nf" } }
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

// The graphs reached through a component node: a component's snapshot holds the lip sync named by its `holds` data.
vi.mock("@/lib/llm-unpriced-component-graphs.js", () => ({
  componentRunGraphs: async (runNodes: Array<{ id: string; type: string; data?: { holds?: string } }>) =>
    runNodes
      .filter((n) => n.type === "component")
      .map((n) => ({ nodes: [{ id: "inner", type: "lip-sync", data: { provider: n.data?.holds } }], edges: [], path: [n.id] })),
}))

import { processWorkflowExecution } from "../orchestrator-worker.js"
const { ROUTE_REFUSAL_MESSAGES } = await import("../../lib/video-route-refusal.js")
const { ROUTE_ONLY_FIXTURE_VIDEO } = await import("../../__tests__/helpers/route-only-fixture.js")

// ---------------------------------------------------------------------------
// Fixtures: two paid nodes, then a lip sync on the clip the first one makes.
// ---------------------------------------------------------------------------

const OWNER = "owner-1"
const FIRST = { id: "gv1", type: "generate-video", data: { prompt: "a woman says hello" } }
const SECOND = { id: "gi1", type: "generate-image", data: { prompt: "a poster" } }

function makeJob(third: { id: string; type: string; data: Record<string, unknown> }): Job<WorkflowExecutionJob> {
  mocks.workflows.set("wf-1", {
    nodes: [FIRST, SECOND, third],
    edges: [{ id: "e1", source: "gv1", target: third.id, sourceHandle: null, targetHandle: "video" }],
    settings: {},
    user_id: OWNER,
  })
  return { data: { executionId: "exec-1", workflowId: "wf-1", userId: OWNER, triggerType: "webhook" } } as unknown as Job<WorkflowExecutionJob>
}

function failedWrite(): { error_message?: string } | undefined {
  const call = mocks.updateExecutionWithRetry.mock.calls.find(([, updates]) => (updates as { status?: string })?.status === "failed")
  return call?.[1] as { error_message?: string } | undefined
}

describe("orchestrator pre-run check — a run of a model served only by a route that its route cannot carry", () => {
  beforeEach(() => {
    mocks.executeNode.mockClear()
    mocks.executeNodeCalls.length = 0
    mocks.updateExecutionWithRetry.mockClear()
    mocks.workflows.clear()
  })

  it("its third node, a lip sync on such a model, refuses the run before node 1 runs or is charged, with the hold's sentence", async () => {
    await processWorkflowExecution(makeJob({ id: "ls1", type: "lip-sync", data: { provider: ROUTE_ONLY_FIXTURE_VIDEO } }))

    expect(mocks.executeNodeCalls, "nothing dispatched means nothing reserved").toEqual([])
    const failed = failedWrite()
    expect(failed, "the execution row must be failed, not left running").toBeDefined()
    expect(failed!.error_message).toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
  })

  it("a component the run runs, holding such a node, refuses it the same way", async () => {
    await processWorkflowExecution(makeJob({ id: "comp1", type: "component", data: { appSlug: "dub", holds: ROUTE_ONLY_FIXTURE_VIDEO } }))
    expect(mocks.executeNodeCalls).toEqual([])
    expect(failedWrite()!.error_message).toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
  })

  it("the same graph with the lip sync on another model starts: node 1 runs", async () => {
    await processWorkflowExecution(makeJob({ id: "ls1", type: "lip-sync", data: { provider: "kling-avatar" } }))
    expect(failedWrite()?.error_message ?? "").not.toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
    expect(mocks.executeNodeCalls).toContain("gv1")
  })
})
