/**
 * The run reads of routes/workflow-execution.ts on a deployment that hides its
 * provider details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): a run's
 * failure sentence and its nodes' errors name no provider, and the provider's
 * own words (`errorDetail`) are withheld, from every reader, admins included.
 * With the variable unset, every read is what it was.
 *
 * Covered: the detail read, the stream (its two snapshots and its live
 * events), both run lists, a standalone job read as a run, and
 * `toExecutionSummary` on its own.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import
// ---------------------------------------------------------------------------

const { mockCheckIsAdmin, sse } = vi.hoisted(() => ({
  mockCheckIsAdmin: vi.fn().mockResolvedValue(false),
  /** Every event the stream route sent, in order. */
  sse: { events: [] as Array<{ type: string; data: Record<string, unknown> }> },
}))

vi.mock("@/lib/app-settings-version.js", () => ({
  appSettingsVersion: async () => null,
  appSettingsChangedSince: async () => false,
  forgetAppSettingsVersion: () => {},
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: vi.fn() },
}))

// The content check's mark: unset, so no failure text here is withheld for it.
vi.mock("@/lib/content-check-mark.js", () => ({ replacementsMark: async () => "unset" }))

vi.mock("@/lib/config.js", () => ({
  config: {
    EDITION: "cloud",
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test",
  },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
  hasOrganizations: () => false,
}))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: mockCheckIsAdmin,
}))

vi.mock("@/lib/orchestration-queue.js", () => ({
  orchestrationQueue: { add: vi.fn() },
}))

vi.mock("@/lib/queue.js", () => ({
  videoQueue: { add: vi.fn(), getJob: vi.fn().mockResolvedValue(null), remove: vi.fn() },
  renderQueue: { add: vi.fn() },
  redis: {},
  tryRemoveFromQueue: vi.fn(),
}))

vi.mock("@/lib/concurrency-lanes/instance.js", () => ({ concurrencyGate: () => null }))

vi.mock("@/ee/billing/credits.js", () => ({
  unpricedMeteredLlmOfRun: () => null,
  CreditsService: { refundCredits: vi.fn() },
}))
vi.mock("@/ee/routes/credits.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/ee/billing/balance-cache.js", () => ({ invalidateBalanceCache: vi.fn() }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))

// The stream's events are recorded; closing the stream ends the response.
vi.mock("@/lib/sse.js", () => ({
  createSSEStream: vi.fn((_req: unknown, reply: { send: () => void }) => {
    let closed = false
    return {
      sendEvent: (event: { type: string; data: Record<string, unknown> }) => {
        if (!closed) sse.events.push(event)
      },
      sendComment: () => {},
      close: () => {
        if (closed) return
        closed = true
        reply.send()
      },
      get isClosed() {
        return closed
      },
    }
  }),
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { workflowExecutionRoutes, toExecutionSummary } from "../workflow-execution.js"
import { supabase } from "../../lib/supabase.js"
import { executionEvents } from "../../lib/execution-events.js"
import { __resetSurfaceProfileCacheForTests } from "../../lib/surface-profile.js"

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001"
const TEST_WORKFLOW_ID = "00000000-0000-4000-8000-000000000020"
const TEST_EXEC_ID = "00000000-0000-4000-8000-000000000060"
const NAMES = /\b(?:kie|replicate|fal)\b/i

const RUN_ERROR = "Replicate prediction failed on 1 node"
const RUN_ERROR_SHOWN = "The provider prediction failed on 1 node"

/** A failed node whose error names a provider, with the provider's words. */
const failedNode = () => ({ status: "failed", error: "KIE task failed: timeout", errorDetail: "replicate.delivery returned 503", jobId: "j1" })
/** The same node as every reader reads it where the details are hidden. */
const failedNodeShown = () => ({ status: "failed", error: "The provider task failed: timeout", jobId: "j1" })
/** A node with no failure that ran once for each row of a list: beside its results, the task of each. */
const completed = () => ({
  status: "completed",
  output: {
    imageUrl: "https://cdn.example/x.png",
    listResults: ["https://cdn.example/x.png", ""],
    listResultTasks: [{ kieTaskId: "task-9", fallbackUsed: true }, null],
  },
  jobId: "j2",
})
/** The same node as its run's owner reads it where the details are hidden: each task under its public name. */
const completedShown = () => ({
  status: "completed",
  output: {
    imageUrl: "https://cdn.example/x.png",
    listResults: ["https://cdn.example/x.png", ""],
    listResultTasks: [{ providerTaskId: "task-9" }, null],
  },
  jobId: "j2",
})

const nodeStates = () => ({ n1: failedNode(), n2: completed() })
const nodeStatesShown = () => ({ n1: failedNodeShown(), n2: completedShown() })

function executionRow(status = "failed", states: Record<string, unknown> = nodeStates()) {
  return {
    id: TEST_EXEC_ID,
    workflow_id: TEST_WORKFLOW_ID,
    user_id: TEST_USER_ID,
    status,
    trigger_type: "manual",
    trigger_data: null,
    mcp_client: null,
    node_states: states,
    total_nodes: 2,
    completed_nodes: 1,
    failed_nodes: 1,
    total_credits_used: 5,
    error_message: status === "failed" ? RUN_ERROR : null,
    started_at: "2026-01-01T00:01:00Z",
    completed_at: status === "failed" ? "2026-01-01T00:05:00Z" : null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:05:00Z",
  }
}

type Answer = { data: unknown; error: unknown }
const NOT_FOUND: Answer = { data: null, error: { code: "PGRST116", message: "not found" } }
/** The run's workflow, created by the reader: the words on its runs are the reader's to read. */
const READERS_WORKFLOW: Answer = { data: { id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID }, error: null }

/** Every read answered by table: `table` holds `row`; a by-id read of `workflows` gets the reader's workflow; nothing else holds anything. */
function mockReads(row: Record<string, unknown>, table = "workflow_executions") {
  vi.mocked(supabase.from).mockImplementation((asked: string) => {
    const list: Answer = asked === table ? { data: [row], error: null } : { data: [], error: null }
    const single: Answer = asked === table ? { data: row, error: null } : asked === "workflows" ? READERS_WORKFLOW : NOT_FOUND
    const proxy: unknown = new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === "then") return (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(list).then(ok, ko)
        if (prop === "single" || prop === "maybeSingle") return async () => single
        return () => proxy
      },
    })
    return proxy as never
  })
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const ORIGINAL_HIDE = process.env.HIDE_PROVIDER_DETAILS
const prevProfile = process.env.NODARO_SURFACE_PROFILE

function hide(): void {
  process.env.HIDE_PROVIDER_DETAILS = "true"
}

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  sse.events.length = 0
  delete process.env.HIDE_PROVIDER_DETAILS
  delete process.env.NODARO_SURFACE_PROFILE
  __resetSurfaceProfileCacheForTests()

  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-user-id"]
    if (typeof header === "string") {
      req.userId = header
      const role = req.headers["x-user-role"]
      req.userRole = typeof role === "string" ? (role as typeof req.userRole) : undefined
    }
  })
  await app.register(async (instance) => {
    await workflowExecutionRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  executionEvents.removeAllListeners(TEST_EXEC_ID)
  await app.close()
  if (ORIGINAL_HIDE === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL_HIDE
  if (prevProfile === undefined) delete process.env.NODARO_SURFACE_PROFILE
  else process.env.NODARO_SURFACE_PROFILE = prevProfile
  __resetSurfaceProfileCacheForTests()
})

/** A GET as the run's owner; `role` stands in for the reader's profile role. */
function get(url: string, role?: string) {
  return app.inject({
    method: "GET",
    url,
    headers: { "x-user-id": TEST_USER_ID, ...(role ? { "x-user-role": role } : {}) },
  })
}

type States = Record<string, Record<string, unknown>>
type RunRead = { errorMessage: unknown; nodeStates: States }

const READERS: Array<[string, string | undefined]> = [["the owner", undefined], ["an admin", "admin"]]

// ==========================================================================
// GET /v1/workflow-executions/:id
// ==========================================================================

describe("GET /v1/workflow-executions/:id", () => {
  const read = async (role?: string): Promise<RunRead> => {
    mockReads(executionRow())
    const res = await get(`/v1/workflow-executions/${TEST_EXEC_ID}`, role)
    expect(res.statusCode).toBe(200)
    return res.json().data as RunRead
  }

  it("unset: the run's sentence and its nodes as saved", async () => {
    const run = await read()
    expect(run.errorMessage).toBe(RUN_ERROR)
    expect(run.nodeStates).toEqual(nodeStates())
  })

  it.each(READERS)("hidden: %s reads no provider named and no words", async (_who, role) => {
    hide()
    const run = await read(role)
    expect(run.errorMessage).toBe(RUN_ERROR_SHOWN)
    expect(run.nodeStates).toEqual(nodeStatesShown())
    expect(Object.keys(run.nodeStates.n1!)).toEqual(["status", "error", "jobId"])
    expect(JSON.stringify(run)).not.toMatch(NAMES)
  })
})

// ==========================================================================
// GET /v1/workflow-executions/:id/stream
// ==========================================================================

describe("GET /v1/workflow-executions/:id/stream", () => {
  describe("a run that has ended: the metadata and done snapshots", () => {
    const stream = async (role?: string): Promise<RunRead[]> => {
      mockReads(executionRow("failed"))
      const res = await get(`/v1/workflow-executions/${TEST_EXEC_ID}/stream`, role)
      expect(res.statusCode).toBe(200)
      expect(sse.events.map((e) => e.type)).toEqual(["metadata", "done"])
      return sse.events.map((e) => e.data as unknown as RunRead)
    }

    it("unset: both snapshots as saved", async () => {
      for (const run of await stream()) {
        expect(run.errorMessage).toBe(RUN_ERROR)
        expect(run.nodeStates).toEqual(nodeStates())
      }
    })

    it.each(READERS)("hidden: neither snapshot names a provider or carries the words, for %s", async (_who, role) => {
      hide()
      for (const run of await stream(role)) {
        expect(run.errorMessage).toBe(RUN_ERROR_SHOWN)
        expect(run.nodeStates).toEqual(nodeStatesShown())
      }
    })
  })

  describe("a running run: its live events", () => {
    const streamLive = async (role?: string) => {
      mockReads(executionRow("running", { n1: { status: "running", jobId: "j1" }, n2: completed() }))
      const pending = get(`/v1/workflow-executions/${TEST_EXEC_ID}/stream`, role)
      await vi.waitFor(() => expect(executionEvents.listenerCount(TEST_EXEC_ID)).toBe(1))
      executionEvents.emit(TEST_EXEC_ID, {
        type: "node:updated",
        executionId: TEST_EXEC_ID,
        nodeStates: nodeStates(),
        nodeId: "n1",
        completedNodes: 1,
        failedNodes: 1,
        totalNodes: 2,
      })
      executionEvents.emit(TEST_EXEC_ID, {
        type: "execution:failed",
        executionId: TEST_EXEC_ID,
        nodeStates: nodeStates(),
        completedNodes: 1,
        failedNodes: 1,
        totalNodes: 2,
        errorMessage: RUN_ERROR,
      })
      const res = await pending
      expect(res.statusCode).toBe(200)
      expect(sse.events.map((e) => e.type)).toEqual(["metadata", "execution", "done"])
      return sse.events.slice(1).map((e) => e.data)
    }

    it("unset: every live event as the orchestrator sent it", async () => {
      const [live, done] = await streamLive()
      expect(live!.nodeStates).toEqual(nodeStates())
      expect(done!.nodeStates).toEqual(nodeStates())
      expect(done!.errorMessage).toBe(RUN_ERROR)
      expect(Object.keys(done!)).toEqual(["eventType", "nodeStates", "completedNodes", "failedNodes", "totalNodes", "totalCreditsUsed", "errorMessage", "nodeId"])
    })

    it.each(READERS)("hidden: no live event names a provider or carries the words, for %s, the rest as it was", async (_who, role) => {
      hide()
      const [live, done] = await streamLive(role)
      for (const event of [live!, done!]) {
        expect(event.nodeStates).toEqual(nodeStatesShown())
        expect(event.completedNodes).toBe(1)
        expect(event.failedNodes).toBe(1)
        expect(event.totalNodes).toBe(2)
      }
      expect(live!.nodeId).toBe("n1")
      expect(live!.errorMessage).toBeUndefined()
      expect(done!.errorMessage).toBe(RUN_ERROR_SHOWN)
      expect(Object.keys(done!)).toEqual(["eventType", "nodeStates", "completedNodes", "failedNodes", "totalNodes", "totalCreditsUsed", "errorMessage", "nodeId"])
    })
  })
})

// ==========================================================================
// The run lists
// ==========================================================================

describe.each([
  ["GET /v1/workflows/:id/executions", `/v1/workflows/${TEST_WORKFLOW_ID}/executions`],
  ["GET /v1/executions", "/v1/executions"],
])("%s", (_name, url) => {
  const list = async (role?: string): Promise<RunRead> => {
    mockReads(executionRow())
    const res = await get(url, role)
    expect(res.statusCode).toBe(200)
    const rows = res.json().data as Array<RunRead & { id: string }>
    expect(rows.map((r) => r.id)).toEqual([TEST_EXEC_ID])
    return rows[0]!
  }

  it("unset: the row's sentence and nodes as saved", async () => {
    const row = await list()
    expect(row.errorMessage).toBe(RUN_ERROR)
    expect(row.nodeStates).toEqual(nodeStates())
  })

  it.each(READERS)("hidden: %s reads the row without a provider named or the words", async (_who, role) => {
    hide()
    const row = await list(role)
    expect(row.errorMessage).toBe(RUN_ERROR_SHOWN)
    expect(row.nodeStates).toEqual(nodeStatesShown())
  })
})

// ==========================================================================
// GET /v1/executions?viewAll=true: another person's run
// ==========================================================================

describe("GET /v1/executions?viewAll=true — the task on another person's run", () => {
  const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002"
  const TASK_KEYS = /providerTaskId|kieTaskId|fallbackUsed/
  /** A run's states as saved: each node's output copies its job's task (one beside the backup-model flag), an Extend Video's inputs its upstream's. */
  const taskStates = () => ({
    gen: { status: "completed", jobId: "j3", output: { videoUrl: "https://cdn.example/v1.mp4", kieTaskId: "task-1" } },
    each: { status: "completed", jobId: "j5", output: { videoUrl: "https://cdn.example/v3.mp4", listResults: ["https://cdn.example/v3.mp4"], listResultTasks: [{ kieTaskId: "task-3", fallbackUsed: true }] } },
    ext: {
      status: "completed",
      jobId: "j4",
      inputs: { videoUrl: "https://cdn.example/v1.mp4", kieTaskId: "task-1" },
      output: { videoUrl: "https://cdn.example/v2.mp4", kieTaskId: "task-2", fallbackUsed: true },
    },
  })

  /** The list as an admin reads it, holding one run of `owner`'s. */
  const listAs = async (owner: string, url = "/v1/executions?viewAll=true") => {
    mockCheckIsAdmin.mockResolvedValue(true)
    mockReads({ ...executionRow("completed", taskStates()), user_id: owner })
    const res = await get(url, "admin")
    expect(res.statusCode).toBe(200)
    const rows = res.json().data as Array<{ id: string; nodeStates: States }>
    expect(rows.map((r) => r.id)).toEqual([TEST_EXEC_ID])
    return { body: res.body, nodeStates: rows[0]!.nodeStates }
  }

  afterEach(() => {
    mockCheckIsAdmin.mockResolvedValue(false)
  })

  it("hidden: an admin reads another person's run with no task on any node", async () => {
    hide()
    const { body, nodeStates } = await listAs(OTHER_USER_ID)
    expect(nodeStates).toEqual({
      gen: { status: "completed", jobId: "j3", output: { videoUrl: "https://cdn.example/v1.mp4" } },
      each: { status: "completed", jobId: "j5", output: { videoUrl: "https://cdn.example/v3.mp4", listResults: ["https://cdn.example/v3.mp4"] } },
      ext: { status: "completed", jobId: "j4", output: { videoUrl: "https://cdn.example/v2.mp4" } },
    })
    expect(body).not.toMatch(TASK_KEYS)
    expect(body).not.toMatch(/task-[123]|listResultTasks/)
  })

  it("hidden: the run's owner keeps each task as providerTaskId, in the admin view and in their own list", async () => {
    hide()
    for (const url of ["/v1/executions?viewAll=true", "/v1/executions"]) {
      const { nodeStates } = await listAs(TEST_USER_ID, url)
      expect(nodeStates.gen!.output).toEqual({ videoUrl: "https://cdn.example/v1.mp4", providerTaskId: "task-1" })
      expect(nodeStates.ext!.output).toEqual({ videoUrl: "https://cdn.example/v2.mp4", providerTaskId: "task-2" })
      expect(nodeStates.each!.output).toMatchObject({ listResultTasks: [{ providerTaskId: "task-3" }] })
    }
  })

  it.each([undefined, "false"])("HIDE_PROVIDER_DETAILS=%j: another person's run reads byte for byte as the admin's own, each task as saved", async (value) => {
    if (value !== undefined) process.env.HIDE_PROVIDER_DETAILS = value
    const others = await listAs(OTHER_USER_ID)
    const own = await listAs(TEST_USER_ID)
    expect(others.body).toBe(own.body)
    expect(others.nodeStates.gen!.output).toEqual(taskStates().gen.output)
    expect(others.nodeStates.ext!.output).toEqual(taskStates().ext.output)
  })
})

// ==========================================================================
// A standalone job read as a run
// ==========================================================================

describe("a standalone job read as a run", () => {
  const JOB_ID = "00000000-0000-4000-8000-0000000000a1"
  const failedJob = () => ({
    id: JOB_ID,
    node_id: null,
    workflow_id: TEST_WORKFLOW_ID,
    user_id: TEST_USER_ID,
    workflow_execution_id: null,
    status: "failed",
    progress: 0,
    provider: "kie",
    mcp_client: null,
    input_data: { type: "generate-image" },
    credits: 4,
    usage_log_id: null,
    error_message: "KIE task failed: timeout",
    started_at: "2026-01-01T00:01:00Z",
    completed_at: "2026-01-01T00:02:00Z",
    created_at: "2026-01-01T00:00:00Z",
  })

  const read = async (role?: string) => {
    mockReads(failedJob(), "jobs")
    const res = await get(`/v1/workflow-executions/${JOB_ID}`, role)
    expect(res.statusCode).toBe(200)
    const data = res.json().data as RunRead
    return { errorMessage: data.errorMessage, nodeError: Object.values(data.nodeStates)[0]!.error }
  }

  it("unset: its sentence as saved", async () => {
    expect(await read()).toEqual({ errorMessage: "KIE task failed: timeout", nodeError: "KIE task failed: timeout" })
  })

  it.each(READERS)("hidden: %s reads it without the provider's name", async (_who, role) => {
    hide()
    const shown = "The provider task failed: timeout"
    expect(await read(role)).toEqual({ errorMessage: shown, nodeError: shown })
  })
})

// ==========================================================================
// toExecutionSummary
// ==========================================================================

describe("toExecutionSummary", () => {
  it("unset: the sentence as saved, the words for a reader who may read them", () => {
    const summary = toExecutionSummary(executionRow(), { isAdmin: false, canRead: true }) as unknown as RunRead
    expect(summary.errorMessage).toBe(RUN_ERROR)
    expect(summary.nodeStates).toEqual(nodeStates())
  })

  it("hidden: no provider named and no words, for an admin too; the row it was given is untouched", () => {
    hide()
    const row = executionRow()
    for (const reader of [{ isAdmin: true, canRead: true }, { isAdmin: false, canRead: true }]) {
      const summary = toExecutionSummary(row, reader) as unknown as RunRead
      expect(summary.errorMessage).toBe(RUN_ERROR_SHOWN)
      expect(summary.nodeStates).toEqual(nodeStatesShown())
    }
    expect(row).toEqual(executionRow())
  })

  it("hidden: a run with no sentence keeps its null", () => {
    hide()
    expect((toExecutionSummary(executionRow("completed")) as unknown as RunRead).errorMessage).toBeNull()
  })
})
