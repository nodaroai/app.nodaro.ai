import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import
// ---------------------------------------------------------------------------

const { mockOrchestrationQueueAdd, mockTryRemoveFromQueue, mockCheckIsAdmin, mockResolveBillingContext } = vi.hoisted(() => ({
  mockOrchestrationQueueAdd: vi.fn().mockResolvedValue({ id: "orch-job-1" }),
  mockTryRemoveFromQueue: vi.fn().mockResolvedValue(undefined),
  mockCheckIsAdmin: vi.fn().mockResolvedValue(false),
  mockResolveBillingContext: vi.fn(async (input: { userId: string }) => ({ payer: "user" as const, userId: input.userId })),
}))

// The app_settings version read unreadable: the TTL-only behaviour, and no
// extra `from()` call in the mocked sequence (the version itself:
// lib/__tests__/app-settings-cross-process.test.ts, ee/lib/__tests__/app-settings-config-caches.test.ts).
// The database has the routed-video columns (probed once per process in production: lib/video-route-schema.ts).
const routeSchema = vi.hoisted(() => ({ ready: true }))
vi.mock("../../lib/video-route-schema.js", () => ({ videoRouteSchemaReady: async () => routeSchema.ready, stopRuleSelect: async (select: string) => select }))
vi.mock("@/lib/app-settings-version.js", () => ({
  appSettingsVersion: async () => null,
  appSettingsChangedSince: async () => false,
  forgetAppSettingsVersion: () => {},
}))
vi.mock("@/lib/supabase.js", () => {
  const mockFrom = vi.fn()
  return {
    supabase: {
      from: mockFrom,
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-123" } },
          error: null,
        }),
      },
    },
  }
})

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

const previewFlag = vi.hoisted(() => ({ on: true }))
vi.mock("@/lib/preview-stop-rule-flag.js", () => ({ previewStopRuleEnabled: () => previewFlag.on }))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: mockCheckIsAdmin,
}))

vi.mock("@/lib/orchestration-queue.js", () => ({
  orchestrationQueue: {
    add: mockOrchestrationQueueAdd,
  },
}))

// P14: spy on the enqueue-time payer resolve, keeping the real module (the
// resolver itself is covered by lib/__tests__/billing-context.test.ts — here
// we pin that THIS producer consults it with the run's workflowId).
vi.mock("@/lib/billing-context.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/billing-context.js")>()
  return { ...actual, resolveBillingContext: mockResolveBillingContext }
})

vi.mock("@/lib/queue.js", () => ({
  videoQueue: {
    add: vi.fn().mockResolvedValue({ id: "queue-job-1" }),
    getJob: vi.fn().mockResolvedValue(null),
    remove: vi.fn().mockResolvedValue(undefined),
  },
  renderQueue: {
    add: vi.fn().mockResolvedValue({ id: "render-job-1" }),
  },
  redis: {},
  tryRemoveFromQueue: mockTryRemoveFromQueue,
}))

vi.mock("@/lib/sse.js", () => ({
  createSSEStream: vi.fn().mockReturnValue({
    sendEvent: vi.fn(),
    sendComment: vi.fn(),
    close: vi.fn(),
    isClosed: false,
  }),
}))

vi.mock("@/lib/execution-events.js", () => ({
  executionEvents: {
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
  },
}))

const mockRefundCredits = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const mockInvalidateBalanceCache = vi.hoisted(() => vi.fn())

// The run pre-check (R51; the estimator is unit-tested in workflow-estimate-metered.test.ts):
// a node naming "unpriced-model" is the call a run would be refused at.
vi.mock("@/ee/billing/credits.js", () => ({
  unpricedMeteredLlmOfRun: (nodes: Array<{ id?: string; data?: { llmModel?: unknown } }>, _edges: unknown, runNodeIds?: ReadonlySet<string>) =>
    nodes.some((n) => (!runNodeIds || runNodeIds.has(n.id ?? "")) && n.data?.llmModel === "unpriced-model")
      ? Object.assign(new Error("unpriced"), { name: "LlmUnpricedModelError", code: "llm_model_unpriced", modelId: "unpriced-model" })
      : null,
  CreditsService: { refundCredits: mockRefundCredits },
}))

vi.mock("@/ee/routes/credits.js", () => ({
  invalidateBalanceCache: mockInvalidateBalanceCache,
}))
// The leaf the consumers read from forwards to the mock above.
vi.mock("@/ee/billing/balance-cache.js", async () => ({ invalidateBalanceCache: (await import("@/ee/routes/credits.js")).invalidateBalanceCache }))

// The shared single-job cancel. This route delegates a HELD job to it, because
// it is the only path that refunds the reservation, deletes the withheld object
// and records the withdrawal — none of which a bulk CAS can do.
const mockCancelOwnedJob = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ kind: "cancelled", analysisJobId: null }),
)
// The cancel refund itself is the REAL shared one (`refundReservedHolds`): the
// route's job-level and bulk cancels refund through it, so its D10 rule (a
// billed metered hold is committed, never refunded) applies here too.
vi.mock("@/lib/cancel-job.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/cancel-job.js")>()),
  cancelOwnedJob: mockCancelOwnedJob,
}))
// R45 (D14): a cancel with nothing in flight settles a metered hold at the
// ACTUAL the row recorded billed (lib/llm-row-spend.ts → lib/llm-billing.ts);
// one whose call has started keeps it for the worker / sweep. Default: the
// row recorded nothing billed.
const mockRowSpend = vi.hoisted(() => vi.fn(async (_job: string, _charge: string) => ({ spend: { billedAnything: false }, modelId: "m", fromRow: false, readFailed: false })))
vi.mock("@/lib/llm-row-spend.js", () => ({ meteredSpendFromRow: mockRowSpend }))
const mockSettleActual = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ outcome: "charged", charged: 9, shortfall: 0 }) as { outcome: string; charged?: number }))
vi.mock("@/lib/llm-billing.js", () => ({ settleLlmUsageLog: mockSettleActual }))
/** R38: the row's provider_call_started_at, as every maybeSingle() read of a jobs row answers it. */
const callStarted = vi.hoisted(() => ({ at: null as string | null }))
const mockAppReport = vi.hoisted(() => vi.fn(async (_r: unknown) => true))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: mockAppReport }))
// The live use-case wrappers an execution's node states name (lib/use-case/execution-wrappers.ts).
const mockLiveWrappers = vi.hoisted(() => vi.fn(async (_exec: string, _owner: string): Promise<string[]> => []))
vi.mock("@/lib/use-case/execution-wrappers.js", () => ({ liveUseCaseWrappersOf: mockLiveWrappers }))
// The run's own failure write (lib/concurrency-lanes/run-failure.ts), reached only when the queue
// refuses a run (lib/enqueue-execution.ts). Default: it flipped the run from `pending`.
const mockFailWaiting = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => true))
vi.mock("@/lib/concurrency-lanes/run-failure.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/concurrency-lanes/run-failure.js")>()),
  failWaitingExecution: mockFailWaiting,
  // The form the refused-run settle calls (lib/enqueue-execution.ts): mockFailWaiting's answer after
  // one write, so a false is believed without a read-back.
  failWaitingExecutionDetailed: async (...a: unknown[]) => ({ failed: await mockFailWaiting(...a), attempts: 1 }),
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

// Concurrency lanes: the real withdraw on the gate's JS twin (a fresh store per test).
const lanes = vi.hoisted(() => ({ gate: null as unknown }))
vi.mock("@/lib/concurrency-lanes/instance.js", () => ({ concurrencyGate: () => lanes.gate }))

import { workflowExecutionRoutes, toExecutionSummary, jobToExecutionSummary } from "../workflow-execution.js"
import { resetLaneColumnsForTests } from "../../lib/concurrency-lanes/columns.js"
import { ConcurrencyGate } from "../../lib/concurrency-lanes/gate.js"
import type { LaneEntryMeta } from "../../lib/concurrency-lanes/types.js"
import { makeFakeLaneClient, makeFakeLaneStore } from "../../lib/concurrency-lanes/__tests__/fake-lane-redis.js"
import { supabase } from "../../lib/supabase.js"
import type { RunCredits } from "../../lib/job-credit-status.js"
import { UNQUEUED_EXECUTION_CLIENT_MESSAGE, UNQUEUED_EXECUTION_MESSAGE, UNQUEUED_EXECUTION_UNSETTLED_KIND } from "../../lib/enqueue-execution.js"
import { memorySupabase } from "../../test/memory-tables.js"

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001"
const TEST_WORKFLOW_ID = "00000000-0000-4000-8000-000000000020"
const TEST_EXEC_ID = "00000000-0000-4000-8000-000000000060"
const TEST_JOB_ID = "00000000-0000-4000-8000-000000000070"

let app: FastifyInstance

beforeEach(async () => {
  callStarted.at = null
  routeSchema.ready = true
  const laneStore = makeFakeLaneStore()
  lanes.gate = new ConcurrencyGate({ client: () => makeFakeLaneClient(laneStore) })
  previewFlag.on = true
  vi.clearAllMocks()

  app = Fastify({ logger: false })

  // Bypass auth — set userId from header
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-user-id"]
    if (header && typeof header === "string") {
      req.userId = header
      // `x-user-role` stands in for the caller's profile role (admin reads).
      const role = req.headers["x-user-role"]
      req.userRole = typeof role === "string" ? (role as typeof req.userRole) : undefined
    }
    const kind = req.headers["x-auth-kind"]
    if (typeof kind === "string") (req as { authKind?: string }).authKind = kind
    // A personal API key: `x-key-workflows` lists its workflows.
    const keyWorkflows = req.headers["x-key-workflows"]
    if (typeof keyWorkflows === "string" && req.userId) {
      req.authKind = "api_token"
      req.apiToken = { id: "t1", userId: req.userId, name: "Key", workflowIds: keyWorkflows.split(","), rateLimit: 30, tokenHash: "h", workspaceId: null }
    }
  })

  await app.register(async (instance) => {
    await workflowExecutionRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function authedPost(url: string, payload: Record<string, unknown> = {}, authKind?: string) {
  return app.inject({
    method: "POST",
    url,
    headers: { "x-user-id": TEST_USER_ID, ...(authKind ? { "x-auth-kind": authKind } : {}) },
    payload,
  })
}

function authedGet(url: string) {
  return app.inject({
    method: "GET",
    url,
    headers: { "x-user-id": TEST_USER_ID },
  })
}

type ReplayChain = Record<string, (...args: unknown[]) => ReplayChain>
/** One jobs UPDATE: its chained filters, in order, and the ids it took. */
interface JobsFlip { calls: Array<[string, unknown[]]>; ids: string[] }

/**
 * A jobs UPDATE as the database runs it: every filter chained after update()
 * (eq, in, and the stop rule's is / or) is REPLAYED over `rows()` — the rows
 * as they stand when the flip lands; a listed row is live (`pending`) and the
 * caller's unless it says otherwise — so a row whose paid call went out, or
 * that is no longer live, is not flipped. `select` asks for the route's own
 * columns and answers the ids it took, or a refused write's error; awaiting the
 * chain itself answers nothing. `onFlip` sees each flip.
 */
function replayedJobsUpdate(rows: () => Array<Record<string, unknown>>, onFlip?: (flip: JobsFlip) => void) {
  return (patch: Record<string, unknown>) => {
    const calls: Array<[string, unknown[]]> = []
    const run = async (columns?: unknown) => {
      const table = rows().map((r) => ({ status: "pending", user_id: TEST_USER_ID, ...r }))
      let replay = (memorySupabase({ tables: { jobs: table } }).from("jobs") as unknown as ReplayChain).update!(patch)
      for (const [method, args] of calls) replay = replay[method]!(...args)
      const { data, error } = await ((columns === undefined ? replay : replay.select!(columns)) as unknown as PromiseLike<{ data: Array<{ id: string }> | null; error: unknown }>)
      const ids = (data ?? []).map((r) => r.id)
      onFlip?.({ calls, ids })
      return { ids, error }
    }
    const chain: Record<string, unknown> = {}
    for (const method of ["eq", "in", "is", "or", "not"]) {
      chain[method] = (...args: unknown[]) => {
        calls.push([method, args])
        return chain
      }
    }
    chain.select = async (columns: unknown) => {
      const { ids, error } = await run(columns)
      return error ? { data: null, error } : { data: ids.map((id) => ({ id })), error: null }
    }
    chain.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => run().then(() => ({ data: null, error: null })).then(ok, ko)
    return chain
  }
}

/** The ids a flip named by `in("id", …)`. */
const flipInIds = (flip: JobsFlip) => flip.calls.filter(([method, args]) => method === "in" && args[0] === "id").flatMap(([, args]) => args[1] as unknown[])

/**
 * A chainable + awaitable Supabase-query-builder stand-in that RECORDS every
 * method call (`.eq`, `.is`, `.order`, ...) so a test can assert which filters
 * a query applied — robust to chain ORDER (the route appends `.eq`/`.in`/`.lt`
 * filters AFTER `.limit()`). Awaiting the proxy resolves to `result`.
 */
function makeRecorder(result: { data: unknown; error: unknown }) {
  const calls: Array<{ method: string; args: unknown[] }> = []
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") {
          return (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
            Promise.resolve(result).then(onF, onR)
        }
        return (...args: unknown[]) => {
          calls.push({ method: String(prop), args })
          return proxy
        }
      },
    },
  )
  return { proxy, calls }
}

// ==========================================================================
// POST /v1/workflows/:id/run
// ==========================================================================

describe("POST /v1/workflows/:id/run", () => {
  it("refuses linked nodes before creating or queueing an execution", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation((table) => {
      if (table !== "workflows") throw new Error("No execution or billing work may begin")
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ error: null, data: {
        id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, workspace_id: null, visibility: "private",
        nodes: [{ id: "linked", type: "generate-video", data: { sequenceBinding: { startKeyframeId: "A", endKeyframeId: "B" } } }],
      } }) }) }) } as never
    })
    const response = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`)
    expect(response.statusCode).toBe(400)
    expect(response.json().error).toMatchObject({ code: "sequence_execution_required", nodeIds: ["linked"] })
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
    expect(mockResolveBillingContext).not.toHaveBeenCalled()
  })

  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
    })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe("unauthorized")
  })

  it("returns 400 for invalid UUID", async () => {
    const res = await authedPost("/v1/workflows/not-a-uuid/run")
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("returns 404 when workflow not found", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      }),
    } as never)

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`)
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("returns 409 when workflow already running", async () => {
    const mockFrom = vi.mocked(supabase.from)
    // Starts at 1: the workflow lookup below is keyed by table, not by
    // position, so the first table that IS counted is the second step.
    let callNum = 1
    mockFrom.mockImplementation((table) => {
      // The run route reads `workflows` twice — the row, then the access
      // seam’s own lookup — so only the OTHER tables advance the sequence.
      if (table !== "workflows") callNum++
      if (table === "workflows") {
        // Workflow lookup
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, workspace_id: null, visibility: "private" },
                error: null,
              }),
            }),
          }),
        } as never
      }
      // Active execution check
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              in: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({
                  data: [{ id: TEST_EXEC_ID }],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("already_running")
    expect(res.json().executionId).toBe(TEST_EXEC_ID)
  })

  it.each([
    [undefined, false],
    ["jwt", true],
    ["api_token", false],
    ["app_token", false],
  ] as const)("returns 202 on success and enqueues orchestration job (auth: %s)", async (authKind, inAppSession) => {
    const mockFrom = vi.mocked(supabase.from)
    // Starts at 1: the workflow lookup below is keyed by table, not by
    // position, so the first table that IS counted is the second step.
    let callNum = 1
    mockFrom.mockImplementation((table) => {
      // The run route reads `workflows` twice — the row, then the access
      // seam’s own lookup — so only the OTHER tables advance the sequence.
      if (table !== "workflows") callNum++
      if (table === "workflows") {
        // Workflow lookup
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, workspace_id: null, visibility: "private" },
                error: null,
              }),
            }),
          }),
        } as never
      }
      if (callNum === 2) {
        // Active execution check — no active
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                in: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({
                    data: [],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        } as never
      }
      // Create execution — via insertWithIdempotencyKey. With no
      // Idempotency-Key header in the test request, the helper takes
      // the plain-INSERT branch (no key = no dedup). Mock both chains
      // for robustness — `upsert` path is exercised when the test sends
      // a header.
      return {
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { id: TEST_EXEC_ID },
              error: null,
            }),
          }),
        }),
        upsert: vi.fn().mockReturnValue({
          select: vi.fn().mockResolvedValue({
            data: [{ id: TEST_EXEC_ID }],
            error: null,
          }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {}, authKind)
    expect(res.statusCode).toBe(202)
    expect(res.json().executionId).toBe(TEST_EXEC_ID)
    expect(res.json().status).toBe("pending")

    expect(mockOrchestrationQueueAdd).toHaveBeenCalledWith(
      "workflow-execution",
      expect.objectContaining({
        executionId: TEST_EXEC_ID,
        workflowId: TEST_WORKFLOW_ID,
        userId: TEST_USER_ID,
        triggerType: "manual",
        // P14: the payer is resolved ONCE at enqueue and stamped on the
        // payload — this producer consults the resolver with the RUN's
        // workflow (the workflow's home workspace may pay only through the
        // run predicate), never a hardcoded personal.
        billingContext: { payer: "user", userId: TEST_USER_ID },
      }),
      expect.objectContaining({ jobId: TEST_EXEC_ID }),
    )
    // Only a session JWT is an in-app run: on a deployment-payer instance
    // that is the one kind of run that may trigger the payer's auto top-up.
    expect(mockResolveBillingContext).toHaveBeenCalledWith(
      {
        userId: TEST_USER_ID,
        workflowId: TEST_WORKFLOW_ID,
        explicitWorkspaceId: undefined,
        internal: false,
      },
      { inAppSession },
    )
  })

  it("P14: a DEGRADED resolve on WORKSPACE-HOMED work refuses 503 — never silently personal", async () => {
    mockResolveBillingContext.mockResolvedValueOnce({ payer: "user", userId: TEST_USER_ID, degraded: true } as never)
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 1
    mockFrom.mockImplementation((table) => {
      if (table !== "workflows") callNum++
      if (table === "workflows") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, workspace_id: "ws-home", visibility: "workspace" },
                error: null,
              }),
            }),
          }),
        } as never
      }
      // Active-execution check (none) — nothing past it should run.
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              in: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
          }),
        }),
        insert: vi.fn(),
      } as never
    })

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`)
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("billing_unavailable")
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("forwards inputOverrides into the enqueued job (was silently dropped)", async () => {
    const mockFrom = vi.mocked(supabase.from)
    // Starts at 1: the workflow lookup below is keyed by table, not by
    // position, so the first table that IS counted is the second step.
    let callNum = 1
    mockFrom.mockImplementation((table) => {
      // The run route reads `workflows` twice — the row, then the access
      // seam's own lookup — so only the OTHER tables advance the sequence.
      if (table !== "workflows") callNum++
      if (table === "workflows") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, workspace_id: null, visibility: "private" },
                error: null,
              }),
            }),
          }),
        } as never
      }
      if (callNum === 2) {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                in: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({ data: [], error: null }),
                }),
              }),
            }),
          }),
        } as never
      }
      return {
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: { id: TEST_EXEC_ID }, error: null }),
          }),
        }),
        upsert: vi.fn().mockReturnValue({
          select: vi.fn().mockResolvedValue({ data: [{ id: TEST_EXEC_ID }], error: null }),
        }),
      } as never
    })

    const overrides = { "node-1": { prompt: "overridden at run time" } }
    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: overrides,
    })
    expect(res.statusCode).toBe(202)

    // Regression: MCP run_workflow (and the editor/SDK) send per-node overrides;
    // the route used to drop them, so the run used the workflow's saved data.
    expect(mockOrchestrationQueueAdd).toHaveBeenCalledWith(
      "workflow-execution",
      expect.objectContaining({ inputOverrides: overrides }),
      expect.objectContaining({ jobId: TEST_EXEC_ID }),
    )
  })

  // -------------------------------------------------------------------------
  // inputOverrides normalization (MCP run_workflow flat shape)
  //
  // The MCP `run_workflow` tool advertises `inputs: Record<nodeId, unknown>`
  // and forwards it verbatim as `inputOverrides`, so a natural call sends a
  // SCALAR or ARRAY per node id ({ "node-1": "blue car" }). The route's old
  // strict nested schema rejected that and dropped the ENTIRE map. These
  // tests pin the per-entry normalization to the nested
  // `{ nodeId: { field: value } }` shape the orchestrator consumes.
  // -------------------------------------------------------------------------

  /**
   * Build the supabase.from() mock for a successful run, with the workflow
   * lookup returning the given `nodes` graph (so the route can resolve each
   * node's primary input field).
   */
  function mockRunWithGraph(
    nodes: Array<{ id: string; type: string; data?: Record<string, unknown> }>,
    edges: Array<{ id: string; source: string; target: string }> = [],
  ) {
    const mockFrom = vi.mocked(supabase.from)
    // Starts at 1: the workflow lookup below is keyed by table, not by
    // position, so the first table that IS counted is the second step.
    let callNum = 1
    mockFrom.mockImplementation((table) => {
      // The run route reads `workflows` twice — the row, then the access
      // seam’s own lookup — so only the OTHER tables advance the sequence.
      if (table !== "workflows") callNum++
      if (table === "workflows") {
        // Workflow lookup — unfiltered, and it also selects `nodes`.
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: TEST_WORKFLOW_ID,
                  user_id: TEST_USER_ID,
                  workspace_id: null,
                  visibility: "private",
                  nodes,
                  edges,
                },
                error: null,
              }),
            }),
          }),
        } as never
      }
      if (callNum === 2) {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                in: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({ data: [], error: null }),
                }),
              }),
            }),
          }),
        } as never
      }
      return {
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: { id: TEST_EXEC_ID }, error: null }),
          }),
        }),
        upsert: vi.fn().mockReturnValue({
          select: vi.fn().mockResolvedValue({ data: [{ id: TEST_EXEC_ID }], error: null }),
        }),
      } as never
    })
  }

  function enqueuedJob(): Record<string, unknown> {
    return mockOrchestrationQueueAdd.mock.calls[0]?.[1] as Record<string, unknown>
  }

  // -------------------------------------------------------------------------
  // The override lock (issue #1555): a run request may not re-point an
  // outbound node. The orchestrator's merge refuses too; the route answers
  // 400 so the caller never gets a failed execution row.
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // A Preview render with nobody to review it (decided 2026-10-04): only an
  // editor session (a browser JWT, no MCP client, the editor's own
  // `reviewer: "editor"` mark) can press Render final.
  // -------------------------------------------------------------------------

  const previewGraph = (): [Array<{ id: string; type: string; data?: Record<string, unknown> }>, Array<{ id: string; source: string; target: string }>] => [
    [
      { id: "plan", type: "edit-plan", data: {} },
      { id: "cut", type: "apply-edl", data: { quality: "proxy" } },
      { id: "cap", type: "add-captions", data: {} },
    ],
    [
      { id: "e1", source: "plan", target: "cut" },
      { id: "e2", source: "cut", target: "cap" },
    ],
  ]

  // -------------------------------------------------------------------------
  // R51: a run meeting an unpriced metered LLM model is refused up front —
  // the node's own reservation would refuse it only after the fixed nodes
  // upstream had run and charged.
  // -------------------------------------------------------------------------

  const unpricedGraph = (): [Array<{ id: string; type: string; data?: Record<string, unknown> }>, Array<{ id: string; source: string; target: string }>] => [
    [
      { id: "gen", type: "generate-image", data: { prompt: "a cat" } },
      { id: "chat", type: "llm-chat", data: { llmModel: "unpriced-model" } },
    ],
    [{ id: "e1", source: "gen", target: "chat" }],
  ]

  it("R51: refuses a run meeting an unpriced metered model — 400 llm_model_unpriced, nothing enqueued", async () => {
    mockRunWithGraph(...unpricedGraph())
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": "api_token" },
      payload: {},
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "validation_error", reason: "llm_model_unpriced", modelId: "unpriced-model" })
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("R51: a partial run that does not execute the unpriced call starts", async () => {
    mockRunWithGraph(...unpricedGraph())
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": "api_token" },
      payload: { nodeIds: ["gen"] },
    })
    expect(res.statusCode).toBe(202)
  })

  it("refuses an API-token run of a Preview render — 400 with the stable code, nothing enqueued", async () => {
    mockRunWithGraph(...previewGraph())
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": "api_token" },
      payload: {},
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("preview_review_required")
    // Studio, Voice and SDK scripts show this message as is: it says why, and what to do.
    expect(res.json().error.message).toMatch(/only a run started in the Nodaro editor or on an app.s own page can stop for one/)
    expect(res.json().error.message).toMatch(/Open it there to run it, or set the render to Final/)
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("refuses an MCP run (a browser session carrying an MCP client is not an editor)", async () => {
    mockRunWithGraph(...previewGraph())
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": "jwt" },
      payload: { mcp_client: "claude" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("preview_review_required")
  })

  it("lets an API-token run through when it overrides the render to Final, marked as nobody present", async () => {
    mockRunWithGraph(...previewGraph())
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": "api_token" },
      payload: { inputOverrides: { cut: { quality: "final" } } },
    })
    expect(res.statusCode).toBe(202)
    expect(enqueuedJob().reviewerPresent).toBe(false)
  })

  it("an editor session runs a Preview workflow, marked as reviewer present", async () => {
    mockRunWithGraph(...previewGraph())
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": "jwt" },
      payload: { reviewer: "editor" },
    })
    expect(res.statusCode).toBe(202)
    expect(enqueuedJob().reviewerPresent).toBe(true)
  })

  it("refuses a session-JWT run without the editor's mark (SDK supabaseAuth, a thin client)", async () => {
    mockRunWithGraph(...previewGraph())
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": "jwt" },
      payload: {},
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("preview_review_required")
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("the editor's mark counts only on a session JWT — an API token carrying it is still refused", async () => {
    mockRunWithGraph(...previewGraph())
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": "api_token" },
      payload: { reviewer: "editor" },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("preview_review_required")
  })

  describe("PREVIEW_STOP_RULE_ENABLED off (production until Render final): dev before the rule", () => {
    for (const [name, kind, payload] of [
      ["an API-token run", "api_token", {}],
      ["an MCP run", "jwt", { mcp_client: "claude" }],
      ["a session-JWT run without the editor's mark (Studio, Voice, the SDK)", "jwt", {}],
    ] as const) {
      it(`${name} of a Preview render is enqueued, not refused`, async () => {
        previewFlag.on = false
        mockRunWithGraph(...previewGraph())
        const res = await app.inject({
          method: "POST",
          url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
          headers: { "x-user-id": TEST_USER_ID, "x-auth-kind": kind },
          payload,
        })
        expect(res.statusCode).toBe(202)
        expect(mockOrchestrationQueueAdd).toHaveBeenCalledTimes(1)
        // A new job always carries the answer, whatever the flag.
        expect(typeof enqueuedJob().reviewerPresent).toBe("boolean")
      })
    }
  })

  it("refuses an override that re-points a Webhook Output — 400 locked_field, nothing enqueued", async () => {
    mockRunWithGraph([
      { id: "hook-1", type: "webhook-output", data: { url: "https://mine.example/hook" } },
    ])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: { "hook-1": { url: "https://attacker.example/collect" } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("locked_field")
    expect(res.json().error.message).toContain('"url" on webhook-output node "hook-1"')
    // The message names the field, never the value the request tried to set.
    expect(res.json().error.message).not.toContain("attacker")
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("refuses an injected UGC run state — 400 locked_field, nothing enqueued", async () => {
    mockRunWithGraph([{ id: "ugc-1", type: "ugc-creator", data: { source: "sampled", gender: "woman", keepResult: false } }])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: { "ugc-1": { keepResult: true } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("locked_field")
    expect(res.json().error.message).toContain('inputOverrides cannot set "keepResult" on a UGC node "ugc-1".')
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("refuses a destination hidden inside a nested override object on a publisher", async () => {
    mockRunWithGraph([{ id: "tg-1", type: "telegram-post", data: {} }])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: { "tg-1": { text: "fine", config: { chatId: "@attacker" } } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('"config.chatId" on telegram-post node "tg-1"')
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("still forwards a nested url override on an INPUT node — an upload's url is the app input", async () => {
    mockRunWithGraph([{ id: "img-1", type: "upload-image", data: {} }])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: { "img-1": { url: "https://cdn.example/runner-photo.png" } },
    })
    expect(res.statusCode).toBe(202)
    expect(enqueuedJob().inputOverrides).toEqual({ "img-1": { url: "https://cdn.example/runner-photo.png" } })
  })

  it("still forwards an ordinary field override on an outbound node — a scraper's limit is not a destination", async () => {
    mockRunWithGraph([{ id: "scrape-1", type: "web-scrape", data: { target: "https://mine.example" } }])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: { "scrape-1": { maxItems: 5 } },
    })
    expect(res.statusCode).toBe(202)
    expect(enqueuedJob().inputOverrides).toEqual({ "scrape-1": { maxItems: 5 } })
  })

  it("normalizes a FLAT scalar override into the node's primary field (MCP shape)", async () => {
    mockRunWithGraph([{ id: "text-1", type: "text-prompt", data: {} }])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: { "text-1": "blue car" },
    })
    expect(res.statusCode).toBe(202)

    // text-prompt's primary input field is `text` (INPUT_FIELD_MAP).
    expect(enqueuedJob().inputOverrides).toEqual({ "text-1": { text: "blue car" } })
  })

  it("normalizes a FLAT scalar override for an upload-image node into `url`", async () => {
    mockRunWithGraph([{ id: "img-1", type: "upload-image", data: {} }])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: { "img-1": "https://cdn/blue-car.png" },
    })
    expect(res.statusCode).toBe(202)

    expect(enqueuedJob().inputOverrides).toEqual({
      "img-1": { url: "https://cdn/blue-car.png" },
    })
  })

  it("wraps a FLAT array override into a single-column list node's `items` field", async () => {
    mockRunWithGraph([{ id: "list-1", type: "list", data: {} }])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: { "list-1": ["a", "b", "c"] },
    })
    expect(res.statusCode).toBe(202)

    // single-column list → `items` (resolveListInfo).
    expect(enqueuedJob().inputOverrides).toEqual({
      "list-1": { items: ["a", "b", "c"] },
    })
  })

  it("preserves an already-NESTED override verbatim (editor/SDK shape)", async () => {
    mockRunWithGraph([{ id: "node-1", type: "generate-image", data: {} }])

    const overrides = { "node-1": { prompt: "x" } }
    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: overrides,
    })
    expect(res.statusCode).toBe(202)

    expect(enqueuedJob().inputOverrides).toEqual(overrides)
  })

  it("keeps valid overrides when one entry is BAD — a single bad entry never drops the whole map", async () => {
    mockRunWithGraph([{ id: "text-1", type: "text-prompt", data: {} }])

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`, {
      inputOverrides: {
        "text-1": "blue car", // valid scalar → resolves to { text }
        "ghost-1": "dropped", // unknown node id → no graph node → dropped
      },
    })
    expect(res.statusCode).toBe(202)

    // The valid entry survives; the unknown-node entry is dropped (not thrown,
    // not nuking the whole map — the old strict schema dropped EVERYTHING).
    expect(enqueuedJob().inputOverrides).toEqual({ "text-1": { text: "blue car" } })
  })

  it("returns 500 when execution insert fails", async () => {
    const mockFrom = vi.mocked(supabase.from)
    // Starts at 1: the workflow lookup below is keyed by table, not by
    // position, so the first table that IS counted is the second step.
    let callNum = 1
    mockFrom.mockImplementation((table) => {
      // The run route reads `workflows` twice — the row, then the access
      // seam's own lookup — so only the OTHER tables advance the sequence.
      if (table !== "workflows") callNum++
      if (table === "workflows") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, workspace_id: null, visibility: "private" },
                error: null,
              }),
            }),
          }),
        } as never
      }
      if (callNum === 2) {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                in: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({
                    data: [],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        } as never
      }
      return {
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { message: "insert failed" },
            }),
          }),
        }),
        upsert: vi.fn().mockReturnValue({
          select: vi.fn().mockResolvedValue({
            data: null,
            error: { message: "insert failed" },
          }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflows/${TEST_WORKFLOW_ID}/run`)
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("internal_error")
  })

  // -------------------------------------------------------------------------
  // A queue that refuses the run (lib/enqueue-execution.ts): the execution is
  // failed from `pending` at once with its Idempotency-Key released, so a
  // retry with the same key starts a new run; nothing was held to refund.
  // -------------------------------------------------------------------------

  /**
   * A run of a one-node workflow, keyed by table rather than by call order, so
   * the reads a fresh process makes once (settings, account checks) answer
   * "nothing" wherever these tests sit in the file: the execution is inserted
   * under its Idempotency-Key. `active` is the caller's run of this workflow
   * under way; `underKey` what each look for a run started under the request's
   * key finds, in turn (nothing, unless given).
   */
  function mockKeyedRun({ active, underKey = [] }: { active?: string; underKey?: Array<string | null> } = {}) {
    const graph = { nodes: [{ id: "gen", type: "generate-image", data: { prompt: "a cat" } }], edges: [] }
    const looks = [...underKey]
    const row = (id: string | null | undefined) => (id ? { id } : null)
    const executions = {
      eq: () => executions,
      in: () => executions,
      limit: async () => ({ data: active ? [row(active)] : [], error: null }),
      maybeSingle: async () => ({ data: row(looks.shift()), error: null }),
    }
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      if (table === "workflows") {
        return makeRecorder({ data: { id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, workspace_id: null, visibility: "private", ...graph }, error: null }).proxy
      }
      if (table === "workflow_executions") {
        return {
          select: () => executions,
          insert: () => makeRecorder({ data: { id: TEST_EXEC_ID }, error: null }).proxy,
          upsert: () => makeRecorder({ data: [{ id: TEST_EXEC_ID }], error: null }).proxy,
        }
      }
      return makeRecorder({ data: null, error: null }).proxy
    }) as never)
  }

  const runWithKey = (rows?: Parameters<typeof mockKeyedRun>[0]) => {
    mockKeyedRun(rows)
    return app.inject({
      method: "POST",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/run`,
      headers: { "x-user-id": TEST_USER_ID, "idempotency-key": "run-click-00000001" },
      payload: {},
    })
  }

  // A request that reaches the server twice is one run: the second copy is
  // answered with the first one's run, though that run is active by then.
  it.each([
    ["already started when it is looked for", [TEST_EXEC_ID]],
    ["started by the other copy while this one was being checked", [null, TEST_EXEC_ID]],
  ])("a repeat under the same Idempotency-Key answers its run, never already_running: %s", async (_name, underKey) => {
    const res = await runWithKey({ active: TEST_EXEC_ID, underKey })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ executionId: TEST_EXEC_ID, status: "pending", deduped: true })
    expect(res.headers["x-dedup-hit"]).toBe("1")
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("a request under another key is still refused while a run is active", async () => {
    const res = await runWithKey({ active: TEST_EXEC_ID })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: "already_running" }, executionId: TEST_EXEC_ID })
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("a queue that refuses the run: the execution is failed from pending with its key released, answered 500", async () => {
    mockOrchestrationQueueAdd.mockRejectedValueOnce(new Error("OOM command not allowed when used memory > 'maxmemory'."))
    const res = await runWithKey()
    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({ error: { code: "internal_error", message: UNQUEUED_EXECUTION_CLIENT_MESSAGE } })
    expect(res.body).not.toContain("maxmemory")
    expect(mockFailWaiting).toHaveBeenCalledTimes(1)
    expect(mockFailWaiting).toHaveBeenCalledWith(TEST_EXEC_ID, UNQUEUED_EXECUTION_MESSAGE, { idempotency_key: null })
    expect(mockRefundCredits).not.toHaveBeenCalled()
    expect(mockAppReport).not.toHaveBeenCalledWith(expect.objectContaining({ kind: UNQUEUED_EXECUTION_UNSETTLED_KIND }))
  })

  it("a queue that refuses a run that has since moved on (a worker claimed it): answered as started", async () => {
    mockOrchestrationQueueAdd.mockRejectedValueOnce(new Error("Connection is closed."))
    mockFailWaiting.mockResolvedValueOnce(false)
    const res = await runWithKey()
    expect(res.statusCode).toBe(202)
    expect(res.json()).toMatchObject({ executionId: TEST_EXEC_ID, status: "pending" })
  })

  it("a failure write that cannot land: the run is left for the never-started sweep, reported, and still answered 500", async () => {
    mockOrchestrationQueueAdd.mockRejectedValueOnce(new Error("OOM command not allowed when used memory > 'maxmemory'."))
    mockFailWaiting.mockRejectedValueOnce(new Error("could not write the execution"))
    const res = await runWithKey()
    expect(res.statusCode).toBe(500)
    expect(mockAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: UNQUEUED_EXECUTION_UNSETTLED_KIND, executionId: TEST_EXEC_ID, userId: TEST_USER_ID }))
  })
})

// ==========================================================================
// GET /v1/workflow-executions/:id
// ==========================================================================

describe("GET /v1/workflow-executions/:id", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/v1/workflow-executions/${TEST_EXEC_ID}`,
    })
    expect(res.statusCode).toBe(401)
  })

  it("returns 400 for invalid UUID", async () => {
    const res = await authedGet("/v1/workflow-executions/not-a-uuid")
    expect(res.statusCode).toBe(400)
  })

  it("returns 404 when execution not found", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation((table) => {
      if (table === "workflow_executions") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: null,
                  error: { code: "PGRST116", message: "not found" },
                }),
              }),
            }),
          }),
        } as never
      }

      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                is: vi.fn().mockReturnThis(),
                single: vi.fn().mockResolvedValue({
                  data: null,
                  error: { code: "PGRST116", message: "not found" },
                }),
              }),
            }),
          }),
        }),
      } as never
    })

    const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}`)
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("returns 200 with execution data", async () => {
    const executionRow = {
      id: TEST_EXEC_ID,
      workflow_id: TEST_WORKFLOW_ID,
      user_id: TEST_USER_ID,
      status: "running",
      trigger_type: "manual",
      trigger_data: null,
      node_states: {},
      total_nodes: 3,
      completed_nodes: 1,
      failed_nodes: 0,
      total_credits_used: 5,
      error_message: null,
      started_at: "2026-01-01T00:01:00Z",
      completed_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:01:00Z",
    }

    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: executionRow,
              error: null,
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}`)
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(data.id).toBe(TEST_EXEC_ID)
    expect(data.workflowId).toBe(TEST_WORKFLOW_ID)
    expect(data.status).toBe("running")
    expect(data.triggerType).toBe("manual")
    expect(data.totalNodes).toBe(3)
    expect(data.completedNodes).toBe(1)
  })

  it("falls back to standalone jobs when no workflow_execution exists", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation((table) => {
      if (table === "workflow_executions") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: null,
                  error: { code: "PGRST116", message: "not found" },
                }),
              }),
            }),
          }),
        } as never
      }

      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                is: vi.fn().mockReturnThis(),
                single: vi.fn().mockResolvedValue({
                  data: {
                    id: TEST_JOB_ID,
                    workflow_id: TEST_WORKFLOW_ID,
                    user_id: TEST_USER_ID,
                    workflow_execution_id: null,
                    status: "processing",
                    provider: "web-scrape",
                    input_data: { type: "web-scrape", actor: "rss" },
                    credits: 3,
                    error_message: null,
                    started_at: "2026-01-01T00:01:00Z",
                    completed_at: null,
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:01:30Z",
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      } as never
    })

    const res = await authedGet(`/v1/workflow-executions/${TEST_JOB_ID}`)
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(data.id).toBe(TEST_JOB_ID)
    expect(data.workflowId).toBe(TEST_WORKFLOW_ID)
    expect(data.status).toBe("running")
    expect(data.triggerType).toBe("single-node")
    expect(data.totalNodes).toBe(1)
    expect(data.nodeStates[TEST_JOB_ID].jobId).toBe(TEST_JOB_ID)
  })

  it("the standalone-job fallback's triggerData drops input_data's server-only __ keys (a trend run's hidden inputs)", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation((table) => {
      if (table === "workflow_executions") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116", message: "not found" } }),
              }),
            }),
          }),
        } as never
      }
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnValue({
                is: vi.fn().mockReturnThis(),
                single: vi.fn().mockResolvedValue({
                  data: {
                    id: TEST_JOB_ID,
                    workflow_id: null,
                    user_id: TEST_USER_ID,
                    workflow_execution_id: null,
                    status: "completed",
                    provider: null,
                    input_data: {
                      type: "cast-swap",
                      trend: { id: "t" },
                      __videoUrl: "https://private.example/source.mp4",
                      __roles: [{ roleName: "hidden" }],
                    },
                    credits: 40,
                    error_message: null,
                    started_at: "2026-01-01T00:01:00Z",
                    completed_at: "2026-01-01T00:02:00Z",
                    created_at: "2026-01-01T00:00:00Z",
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      } as never
    })

    const res = await authedGet(`/v1/workflow-executions/${TEST_JOB_ID}`)
    expect(res.statusCode).toBe(200)
    expect(res.json().data.triggerData).toEqual({ type: "cast-swap", trend: { id: "t" } })
    expect(res.body).not.toContain("private.example")
    expect(res.body).not.toContain("__roles")
  })

  // The model fields follow the job reads' policy (`sanitizeJobForPublic`):
  // a job's owner never sees the provider or the model it ran; an admin does.
  // A routed video's records (server-only `__` keys) reach neither: an admin
  // reads them on the admin job page (`GET /v1/admin/jobs/:jobId`).
  describe("the standalone-job fallback's triggerData: the model fields are admin-only, the routing records nobody's", () => {
    const mockJobRow = (inputData: Record<string, unknown>) => {
      vi.mocked(supabase.from).mockImplementation((table) => {
        if (table === "workflow_executions") {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116", message: "not found" } }),
                }),
              }),
            }),
          } as never
        }
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                is: vi.fn().mockReturnValue({
                  is: vi.fn().mockReturnThis(),
                  single: vi.fn().mockResolvedValue({
                    data: {
                      id: TEST_JOB_ID, workflow_id: null, user_id: TEST_USER_ID, workflow_execution_id: null,
                      status: "completed", provider: null, input_data: inputData, credits: 4, error_message: null,
                      started_at: "2026-01-01T00:01:00Z", completed_at: "2026-01-01T00:02:00Z", created_at: "2026-01-01T00:00:00Z",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        } as never
      })
    }
    const inputData = { type: "generate-image", prompt: "a cat", provider: "gpt-image-2", resolvedModel: "gpt-image-2-i2i" }
    const getAs = (role?: string) =>
      app.inject({
        method: "GET",
        url: `/v1/workflow-executions/${TEST_JOB_ID}`,
        headers: { "x-user-id": TEST_USER_ID, ...(role ? { "x-user-role": role } : {}) },
      })

    it("a non-admin owner: neither provider nor resolvedModel", async () => {
      mockJobRow(inputData)
      const res = await getAs()
      expect(res.statusCode).toBe(200)
      expect(res.json().data.triggerData).toEqual({ type: "generate-image", prompt: "a cat" })
    })

    it("an admin: both", async () => {
      mockJobRow(inputData)
      const res = await getAs("admin")
      expect(res.statusCode).toBe(200)
      expect(res.json().data.triggerData).toEqual(inputData)
    })

    it("an admin where provider details are hidden (HIDE_PROVIDER_DETAILS): neither, as its owner reads it", async () => {
      const original = process.env.HIDE_PROVIDER_DETAILS
      process.env.HIDE_PROVIDER_DETAILS = "true"
      try {
        mockJobRow(inputData)
        const res = await getAs("admin")
        expect(res.statusCode).toBe(200)
        expect(res.json().data.triggerData).toEqual({ type: "generate-image", prompt: "a cat" })
      } finally {
        if (original === undefined) delete process.env.HIDE_PROVIDER_DETAILS
        else process.env.HIDE_PROVIDER_DETAILS = original
      }
    })

    it("a routed video's records: neither the owner nor an admin reads them here", async () => {
      const routed = {
        ...inputData,
        __videoRoute: { route: "alternate", routeId: "r1", quotedUsd: 0.5, sig: "stamp-signature" },
        __videoRouteOutcome: { route: "alternate" },
        __alternateRoute: { state: "running", at: 1, routeId: "r1", taskRef: "route-task-ref" },
      }
      for (const [role, expected] of [[undefined, { type: "generate-image", prompt: "a cat" }], ["admin", inputData]] as const) {
        mockJobRow(routed)
        const res = await getAs(role)
        expect(res.statusCode).toBe(200)
        expect(res.json().data.triggerData).toEqual(expected)
        for (const trace of ["__videoRoute", "__alternateRoute", "stamp-signature", "route-task-ref"]) expect(res.body).not.toContain(trace)
      }
    })
  })

  // A run waiting for its run slot stays `pending` and says where it stands
  // (concurrency lanes); a row the lanes never stamped costs the read no gate call.
  describe("the queue field", () => {
    const executionRow = (over: Record<string, unknown>) => ({
      id: TEST_EXEC_ID, workflow_id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, status: "pending", trigger_type: "manual",
      trigger_data: null, node_states: {}, total_nodes: 2, completed_nodes: 0, failed_nodes: 0, total_credits_used: 0,
      error_message: null, started_at: null, completed_at: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      ...over,
    })
    const runMeta = (jobId: string): LaneEntryMeta => ({
      jobId, userId: TEST_USER_ID, payer: "workspace:W1", lane: "run", provider: null, source: "manual", sourceDetail: null,
      jobType: "workflow-execution", model: null, queue: "workflow-orchestration", bullJobId: jobId,
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it("a waiting execution reports queue while staying pending", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(Date.parse("2026-01-01T00:00:47Z"))
      const gate = lanes.gate as ConcurrencyGate
      await gate.setEnforced(true)
      await gate.acquire({ meta: runMeta("other-run"), size: 1, mode: "fresh", leaseTtlMs: 3_600_000 })
      await gate.acquire({ meta: runMeta(TEST_EXEC_ID), size: 1, mode: "fresh", leaseTtlMs: 3_600_000 })
      vi.mocked(supabase.from).mockReturnValue(
        makeRecorder({ data: executionRow({ lane_queued_at: "2026-01-01T00:00:05Z" }), error: null }).proxy as never,
      )
      const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}`)
      expect(res.statusCode).toBe(200)
      const data = res.json().data
      expect(data.status).toBe("pending")
      expect(data.queue).toMatchObject({ lane: "run", position: 1, limit: 1, running: 1, reason: "user_lane", upgradeHint: "workspace" })
      // Counted from the row's own lane stamp, the clock its queue timeout runs from.
      expect(data.queue.waitedSeconds).toBe(42)
      expect(data).not.toHaveProperty("lane_queued_at")
    })

    it("a pending execution the lanes never stamped, or a running one, has no queue and makes no gate call", async () => {
      const describeWaits = vi.spyOn(lanes.gate as ConcurrencyGate, "describeWaits")
      for (const row of [executionRow({}), executionRow({ status: "running", lane_queued_at: "2026-01-01T00:00:05Z" })]) {
        vi.mocked(supabase.from).mockReturnValue(makeRecorder({ data: row, error: null }).proxy as never)
        const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}`)
        expect(res.statusCode).toBe(200)
        expect(res.json().data).not.toHaveProperty("queue")
      }
      expect(describeWaits).not.toHaveBeenCalled()
    })

    /** The detail read of a standalone job: no execution of that id, the job row from `jobs` (its select recorded). */
    function mockStandaloneJob(row: Record<string, unknown>): string[] {
      const selects: string[] = []
      vi.mocked(supabase.from).mockImplementation(((table: string) => {
        if (table === "workflow_executions") return makeRecorder({ data: null, error: { code: "PGRST116", message: "not found" } }).proxy
        if (table === "jobs") {
          const r = makeRecorder({ data: row, error: null })
          const proxy = new Proxy(r.proxy as object, {
            get(target, prop) {
              if (prop === "select") return (cols: string) => { selects.push(cols); return proxy }
              return Reflect.get(target, prop)
            },
          })
          return proxy
        }
        return makeRecorder({ data: [], error: null }).proxy
      }) as never)
      return selects
    }
    const standaloneJob = (over: Record<string, unknown>) => ({
      id: TEST_EXEC_ID, node_id: "n1", workflow_id: TEST_WORKFLOW_ID, user_id: TEST_USER_ID, workflow_execution_id: null, status: "queued",
      progress: 0, provider: null, mcp_client: null, input_data: { type: "generate-image" }, credits: 4, usage_log_id: null,
      error_message: null, started_at: null, completed_at: null, created_at: "2026-01-01T00:00:00Z", ...over,
    })
    const jobMeta = (jobId: string): LaneEntryMeta => ({
      jobId, userId: TEST_USER_ID, payer: `user:${TEST_USER_ID}`, lane: "provider", provider: "kie", source: "web", sourceDetail: null,
      jobType: "generate-image", model: null, queue: "video-generation", bullJobId: `bull-${jobId}`,
    })

    it("a standalone job waiting for a slot: its queue counts from the row's lane stamp, as on GET /v1/jobs/:id", async () => {
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(Date.parse("2026-01-01T02:00:00Z"))
      const gate = lanes.gate as ConcurrencyGate
      await gate.setEnforced(true)
      await gate.acquire({ meta: jobMeta("other-job"), size: 1, mode: "fresh", leaseTtlMs: 3_600_000 })
      // The gate's entry is new (re-added after a Redis restart, say); the row first parked two hours ago.
      await gate.acquire({ meta: jobMeta(TEST_EXEC_ID), size: 1, mode: "fresh", leaseTtlMs: 3_600_000 })
      const selects = mockStandaloneJob(standaloneJob({ lane_queued_at: "2026-01-01T00:00:00Z" }))
      const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}`)
      expect(res.statusCode).toBe(200)
      const data = res.json().data
      expect(selects.some((c) => c.includes("lane_queued_at"))).toBe(true)
      expect(data.queue).toMatchObject({ lane: "provider", position: 1, reason: "user_lane", waitedSeconds: 7200 })
      expect(data.nodeStates.n1).toMatchObject({ status: "pending", queued: true, waitedSeconds: 7200 })
      expect(res.body).not.toContain("lane_queued_at")
    })

    it("a standalone job `queued` with no lane stamp is not waiting: no queue, no sidecar, no gate call", async () => {
      const describeWaits = vi.spyOn(lanes.gate as ConcurrencyGate, "describeWaits")
      mockStandaloneJob(standaloneJob({ lane_queued_at: null }))
      const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}`)
      expect(res.statusCode).toBe(200)
      const data = res.json().data
      expect(data).not.toHaveProperty("queue")
      expect(data.nodeStates.n1).not.toHaveProperty("queued")
      expect(describeWaits).not.toHaveBeenCalled()
    })
  })
})

// ==========================================================================
// POST /v1/workflow-executions/:id/cancel
// ==========================================================================

describe("POST /v1/workflow-executions/:id/cancel", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/workflow-executions/${TEST_EXEC_ID}/cancel`,
    })
    expect(res.statusCode).toBe(401)
  })

  it("returns 400 for invalid UUID", async () => {
    const res = await authedPost(`/v1/workflow-executions/not-a-uuid/cancel`)
    expect(res.statusCode).toBe(400)
  })

  it("returns 409 when execution is already completed", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { id: TEST_EXEC_ID, status: "completed" },
              error: null,
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("not_cancellable")
  })

  // A use-case wrapper owns a hidden run and a reserved fee: an outer run's
  // cancel hands it to the shared single-job cancel (refund + stop the run),
  // never to the bulk flip. It is never stamped with this execution (the
  // shape the run route writes): the node's state names it.
  it("immediate cancel hands the use-case wrapper its node state names to the shared single-job cancel, flipping only the rest", async () => {
    const WRAPPER = "00000000-0000-4000-8000-000000000071"
    mockLiveWrappers.mockResolvedValueOnce([WRAPPER])
    const mockFrom = vi.mocked(supabase.from)
    const bulkIds: unknown[] = []
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: TEST_EXEC_ID, status: "running" }, error: null }) }) }) }) } as never
      }
      if (callNum === 2) {
        return { update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }) } as never
      }
      if (callNum === 3) {
        // The execution's live jobs: select().eq(execution).eq(user).in(status)
        return {
          select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({ data: [{ id: TEST_JOB_ID, provider: "kie" }], error: null }),
          }) }) }),
        } as never
      }
      // The bulk CAS (update().in(id).in(status) + the stop rule's filters) and the refund lookup (select().in().eq()).
      return {
        update: vi.fn().mockImplementation(replayedJobsUpdate(() => [{ id: TEST_JOB_ID, provider: "kie" }], (flip) => bulkIds.push(...flipInIds(flip)))),
        select: vi.fn().mockReturnValue({ in: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: [], error: null }) }) }),
      } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)

    expect(res.statusCode).toBe(200)
    await vi.waitFor(() => expect(bulkIds).toEqual([TEST_JOB_ID]))
    expect(mockCancelOwnedJob).toHaveBeenCalledTimes(1)
    expect(mockCancelOwnedJob).toHaveBeenCalledWith(WRAPPER, TEST_USER_ID)
    expect(mockLiveWrappers).toHaveBeenCalledWith(TEST_EXEC_ID, TEST_USER_ID)
  })

  /**
   * D10 on the canvas Stop (the execution bulk cancel): its child jobs are
   * refunded through the shared `refundReservedHolds`, so a billed metered
   * hold among them is settled by the sweep's rule, never refunded; one that
   * cannot be committed is kept and reported; the tier holds beside it are
   * refunded as before.
   */
  it("bulk cancel (canvas Stop): a billed metered child hold is never refunded; the tier child is", async () => {
    const METERED_JOB = "00000000-0000-4000-8000-000000000081"
    const TIER_JOB = "00000000-0000-4000-8000-000000000082"
    const holds = [
      { id: "metered-log", job_id: METERED_JOB, action: "generate-script:claude-sonnet-5.5" },
      { id: "tier-log", job_id: TIER_JOB, action: "nano-banana" },
    ]
    const bulkIds: unknown[] = []
    let jobsReads = 0
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      if (table === "workflow_executions") {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: TEST_EXEC_ID, status: "running" }, error: null }) }) }) }),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        }
      }
      if (table === "usage_logs") {
        return { select: () => ({ in: () => ({ eq: async () => ({ data: holds, error: null }) }), eq: () => ({ eq: async () => ({ data: holds, error: null }) }) }) }
      }
      // jobs: the execution's live jobs, the batch ledger read, a counters read, the bulk CAS.
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ in: async () => { jobsReads++; return { data: [{ id: METERED_JOB, provider: "kie" }, { id: TIER_JOB, provider: "kie" }], error: null } } }),
            maybeSingle: async () => ({ data: { reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: callStarted.at }, error: null }),
          }),
          in: async () => ({ data: [], error: null }),
        }),
        // The bulk CAS: a metered LLM call in flight is no paid call the stop rule holds (D10 settles it), so both flip.
        update: replayedJobsUpdate(
          () => [{ id: METERED_JOB, provider: "kie", provider_kind: "anthropic-sync", provider_call_started_at: "2026-10-20T10:00:00Z" }, { id: TIER_JOB, provider: "kie" }],
          (flip) => bulkIds.push(...flipInIds(flip)),
        ),
      }
    }) as never)
    // The metered child's call has started: its hold is kept for its own settle at the actual.
    callStarted.at = "2026-10-20T10:00:00Z"

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    await vi.waitFor(() => expect(mockRefundCredits).toHaveBeenCalledWith("tier-log"))
    expect(jobsReads).toBe(1)
    expect(bulkIds).toEqual([METERED_JOB, TIER_JOB])
    expect(mockSettleActual).not.toHaveBeenCalled() // never committed (whole or otherwise) at the cancel
    expect(mockRefundCredits).not.toHaveBeenCalledWith("metered-log")
    expect(mockAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "metered-hold-unsettled-on-cancel", jobId: METERED_JOB }))
  })

  /**
   * The stop rule (lib/stop-rule.ts, decided 2026-12-05) on a Stop or an app
   * run's cancel: a child whose paid call already went out — any provider task,
   * a synchronous call billed whole, a video's send mark — is never flipped or
   * refunded. It keeps running and keeps its hold; it finishes in the library
   * and is charged. Only the rows the flip took are refunded.
   */
  function stoppedRunTables(children: Array<Record<string, unknown>>, holds: Array<{ id: string; job_id: string; action: string }>, atFlip: Record<string, Record<string, unknown>> = {}) {
    const flips: JobsFlip[] = []
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      if (table === "workflow_executions") {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: TEST_EXEC_ID, status: "running" }, error: null }) }) }) }),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        }
      }
      if (table === "usage_logs") {
        return { select: () => ({ in: (_c: string, ids: string[]) => ({ eq: async () => ({ data: holds.filter((x) => ids.includes(x.job_id)), error: null }) }), eq: () => ({ eq: async () => ({ data: holds, error: null }) }) }) }
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ in: async () => ({ data: children, error: null }) }),
            maybeSingle: async () => ({ data: { reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null }, error: null }),
          }),
          in: async () => ({ data: [], error: null }),
        }),
        update: replayedJobsUpdate(() => children.map((c) => ({ ...c, ...atFlip[c.id as string] })), (flip) => flips.push(flip)),
      }
    }) as never)
    return flips
  }

  it("bulk cancel (a Stop, an app run's cancel): every child whose paid call went out is left running and keeps its hold — a Seedance 2.x video, any other job with a task, a synchronous call started, a send mark", async () => {
    const T0 = "2026-12-05T10:00:00Z"
    const STARTED = "00000000-0000-4000-8000-000000000091"
    const UNSTARTED = "00000000-0000-4000-8000-000000000092"
    const OTHER = "00000000-0000-4000-8000-000000000093"
    const SYNC = "00000000-0000-4000-8000-000000000094"
    const SENT = "00000000-0000-4000-8000-000000000095"
    const flips = stoppedRunTables([
      { id: STARTED, provider: "kie", job_type: "image-to-video", provider_task_id: "kie-task-1", model: "seedance-2-5" },
      { id: UNSTARTED, provider: "kie", job_type: "image-to-video", provider_task_id: null, model: "seedance-2-5" },
      { id: OTHER, provider: "kie", job_type: "generate-image", provider_task_id: "kie-task-2", model: "nano-banana" },
      { id: SYNC, provider: "elevenlabs", job_type: "text-to-speech", provider_task_id: null, provider_kind: "elevenlabs-sync", provider_call_started_at: T0 },
      { id: SENT, provider: "kie", job_type: "text-to-video", provider_task_id: null, video_send_started_at: T0, model: "kling-3.0" },
    ], [
      { id: "started-log", job_id: STARTED, action: "seedance-2-5:8s:720p" },
      { id: "unstarted-log", job_id: UNSTARTED, action: "seedance-2-5:8s:720p" },
      { id: "other-log", job_id: OTHER, action: "nano-banana" },
      { id: "sync-log", job_id: SYNC, action: "elevenlabs-tts" },
      { id: "sent-log", job_id: SENT, action: "kling-3.0:5s" },
    ])

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    await vi.waitFor(() => expect(mockRefundCredits).toHaveBeenCalledWith("unstarted-log"))
    // Only the unsent child is named by the flip, which carries the rule's filters; only it is refunded.
    expect(flips.map(flipInIds)).toEqual([[UNSTARTED]])
    expect(flips[0]!.calls).toContainEqual(["is", ["provider_task_id", null]])
    expect(flips[0]!.calls).toContainEqual(["or", ["provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(pre-task,anthropic-sync,anthropic-sync-heartbeat,copilot-turn)"]])
    expect(flips[0]!.calls).toContainEqual(["is", ["video_send_started_at", null]])
    expect(mockRefundCredits).toHaveBeenCalledTimes(1)
    for (const id of [STARTED, OTHER, SYNC, SENT]) expect(mockTryRemoveFromQueue).not.toHaveBeenCalledWith(id)
  })

  it("bulk cancel: a child whose call went out between the read and the flip is not flipped — only the rows the flip took are refunded", async () => {
    const A = "00000000-0000-4000-8000-0000000000b1"
    const B = "00000000-0000-4000-8000-0000000000b2"
    for (const sent of [
      { provider_task_id: "task-late" },
      { provider_kind: "kie-suno-voice-create", provider_call_started_at: "2026-12-05T10:00:00Z" },
      { video_send_started_at: "2026-12-05T10:00:00Z" },
    ]) {
      vi.clearAllMocks()
      const flips = stoppedRunTables(
        [{ id: A, provider: "kie", provider_task_id: null }, { id: B, provider: "kie", provider_task_id: null }],
        [{ id: "log-a", job_id: A, action: "nano-banana" }, { id: "log-b", job_id: B, action: "nano-banana" }],
        { [B]: sent },
      )

      const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)
      expect(res.statusCode).toBe(200)
      await vi.waitFor(() => expect(mockRefundCredits).toHaveBeenCalledWith("log-a"))
      expect(flips.map(flipInIds)).toEqual([[A, B]])
      expect(flips[0]!.ids).toEqual([A])
      expect(mockRefundCredits).not.toHaveBeenCalledWith("log-b")
    }
  })

  it("bulk cancel on a database without the send marker: the flip names no send marker, and still cancels the unsent child", async () => {
    routeSchema.ready = false
    const A = "00000000-0000-4000-8000-0000000000c1"
    const flips = stoppedRunTables([{ id: A, provider: "kie", provider_task_id: null }], [{ id: "log-a", job_id: A, action: "nano-banana" }])
    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    await vi.waitFor(() => expect(mockRefundCredits).toHaveBeenCalledWith("log-a"))
    expect(flips[0]!.calls).toContainEqual(["is", ["provider_task_id", null]])
    expect(flips[0]!.calls).not.toContainEqual(["is", ["video_send_started_at", null]])
  })

  // ── concurrency lanes ──────────────────────────────────────────────────
  const laneMeta = (jobId: string, userId: string, over: Partial<LaneEntryMeta> = {}): LaneEntryMeta => ({
    jobId, userId, payer: `user:${userId}`, lane: "provider", provider: null, source: null, sourceDetail: null,
    jobType: "generate-image", model: null, queue: "video-generation", bullJobId: `bull-${jobId}`, ...over,
  })
  const enterLane = (jobId: string, userId: string, over: Partial<LaneEntryMeta> = {}) =>
    (lanes.gate as ConcurrencyGate).acquire({ meta: laneMeta(jobId, userId, over), size: 1, mode: "fresh", leaseTtlMs: 3_600_000 })
  /** The execution read, its status write, and its jobs (`children`) for the bulk cancel. */
  function executionTables(status: string, children: Array<{ id: string; provider: string }>, holds: Array<{ id: string; job_id: string; action: string }> = []) {
    const executionUpdates: unknown[] = []
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      if (table === "workflow_executions") {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: TEST_EXEC_ID, status }, error: null }) }) }) }),
          update: (u: unknown) => { executionUpdates.push(u); return { eq: async () => ({ data: null, error: null }) } },
        }
      }
      if (table === "usage_logs") {
        return { select: () => ({ in: () => ({ eq: async () => ({ data: holds, error: null }) }), eq: () => ({ eq: async () => ({ data: holds, error: null }) }) }) }
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ in: async () => ({ data: children, error: null }) }),
            maybeSingle: async () => ({ data: { reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null }, error: null }),
          }),
          in: async () => ({ data: [], error: null }),
        }),
        update: replayedJobsUpdate(() => children),
      }
    }) as never)
    return executionUpdates
  }

  it("cancelling an execution withdraws and refunds its queued children (two queued + one processing child; another user's waiter keeps its position)", async () => {
    const gate = lanes.gate as ConcurrencyGate
    await gate.setEnforced(true)
    const RUNNING = "00000000-0000-4000-8000-0000000000a1"
    const QUEUED_1 = "00000000-0000-4000-8000-0000000000a2"
    const QUEUED_2 = "00000000-0000-4000-8000-0000000000a3"
    await enterLane(RUNNING, TEST_USER_ID) // the processing child holds the user's only slot
    await enterLane(QUEUED_1, TEST_USER_ID)
    await enterLane(QUEUED_2, TEST_USER_ID)
    await enterLane("other-running", "other-user")
    await enterLane("other-waiting", "other-user")
    executionTables("running",
      [{ id: RUNNING, provider: "kie" }, { id: QUEUED_1, provider: "kie" }, { id: QUEUED_2, provider: "kie" }],
      [{ id: "log-r", job_id: RUNNING, action: "nano-banana" }, { id: "log-q1", job_id: QUEUED_1, action: "nano-banana" }, { id: "log-q2", job_id: QUEUED_2, action: "nano-banana" }])

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)

    expect(res.statusCode).toBe(200)
    await vi.waitFor(async () => expect(await gate.describeWait(QUEUED_2)).toBeNull())
    expect(await gate.describeWait(QUEUED_1)).toBeNull()
    await vi.waitFor(() => expect(mockRefundCredits).toHaveBeenCalledWith("log-q2"))
    expect(mockRefundCredits).toHaveBeenCalledWith("log-q1")
    expect(mockRefundCredits).toHaveBeenCalledWith("log-r")
    expect(await gate.describeWait("other-waiting")).toMatchObject({ position: 1 })
    // The processing child's lease is its worker's to release: still running, so a newcomer waits.
    expect(await enterLane("newcomer", TEST_USER_ID)).toMatchObject({ granted: false, wait: { position: 1, running: 1 } })
  })

  for (const mode of [undefined, "after_current"] as const) {
    it(`cancelling a waiting execution withdraws its run-lane waiter${mode ? ` (${mode}: a never-claimed pending run moved to stopping)` : ""}`, async () => {
      const gate = lanes.gate as ConcurrencyGate
      await gate.setEnforced(true)
      const run = { lane: "run" as const, queue: "workflow-orchestration" as const, jobType: "workflow-execution" }
      await enterLane("earlier-run", TEST_USER_ID, run) // the user's only run slot
      await enterLane(TEST_EXEC_ID, TEST_USER_ID, run)
      await enterLane("later-run", TEST_USER_ID, run)
      expect(await gate.describeWait(TEST_EXEC_ID)).toMatchObject({ lane: "run", position: 1 })
      const updates = executionTables("pending", [])

      const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`, mode ? { mode } : undefined)

      expect(res.statusCode).toBe(200)
      expect(updates).toEqual([expect.objectContaining({ status: mode ? "stopping" : "cancelled" })])
      // Out of its line once the withdraw lands (fired, not awaited, while limits are locked).
      await vi.waitFor(async () => expect(await gate.describeWait(TEST_EXEC_ID)).toBeNull())
      expect(await gate.describeWait("later-run")).toMatchObject({ position: 1 })
    })
  }

  it("returns success for pending execution (immediate cancel)", async () => {
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        // Select execution
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: { id: TEST_EXEC_ID, status: "pending" },
                  error: null,
                }),
              }),
            }),
          }),
        } as never
      }
      if (callNum === 2) {
        // Update execution status
        return {
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        } as never
      }
      // Active jobs query (fire-and-forget)
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({
              data: [],
              error: null,
            }),
          }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    expect(res.json().success).toBe(true)
  })

  it("returns success with after_current mode (stopping)", async () => {
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: { id: TEST_EXEC_ID, status: "running" },
                  error: null,
                }),
              }),
            }),
          }),
        } as never
      }
      return {
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`, {
      mode: "after_current",
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().success).toBe(true)
  })

  /**
   * Cross-environment scoping (migration 374). A `pending` execution moved to
   * `stopping` never passes through the orchestrator's claim write, so this is
   * the ONE other path that can leave a row in a status the reconcile sweeps
   * scan. Unstamped, it is invisible to every environment but production —
   * and stuck in `stopping` forever on staging or a self-host.
   */
  it("stamps runtime_env when after_current stops a never-claimed (pending) execution", async () => {
    const saved = process.env.RUNTIME_ENV
    process.env.RUNTIME_ENV = "staging"
    try {
      const mockFrom = vi.mocked(supabase.from)
      const updateSpy = vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ data: null, error: null }),
      })
      let callNum = 0
      mockFrom.mockImplementation(() => {
        callNum++
        if (callNum === 1) {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: { id: TEST_EXEC_ID, status: "pending" },
                    error: null,
                  }),
                }),
              }),
            }),
          } as never
        }
        if (callNum === 2) return { update: updateSpy } as never
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        } as never
      })

      const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`, {
        mode: "after_current",
      })

      expect(res.statusCode).toBe(200)
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ status: "stopping", runtime_env: "staging" }),
      )
    } finally {
      if (saved === undefined) delete process.env.RUNTIME_ENV
      else process.env.RUNTIME_ENV = saved
    }
  })

  it("does NOT re-stamp a pending execution that already carries the install that created it", async () => {
    const saved = process.env.RUNTIME_ENV
    process.env.RUNTIME_ENV = "staging"
    try {
      const mockFrom = vi.mocked(supabase.from)
      const updateSpy = vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ data: null, error: null }),
      })
      let callNum = 0
      mockFrom.mockImplementation(() => {
        callNum++
        if (callNum === 1) {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: { id: TEST_EXEC_ID, status: "pending", runtime_env: "production" },
                    error: null,
                  }),
                }),
              }),
            }),
          } as never
        }
        if (callNum === 2) return { update: updateSpy } as never
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        } as never
      })

      await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`, {
        mode: "after_current",
      })

      // Its queue job lives in the creating install's Redis: only that
      // install's sweep can tell whether it is gone.
      const payload = updateSpy.mock.calls[0][0] as Record<string, unknown>
      expect(payload.status).toBe("stopping")
      expect(payload).not.toHaveProperty("runtime_env")
    } finally {
      if (saved === undefined) delete process.env.RUNTIME_ENV
      else process.env.RUNTIME_ENV = saved
    }
  })

  it("does NOT re-stamp runtime_env when stopping an already-claimed (running) execution", async () => {
    const saved = process.env.RUNTIME_ENV
    process.env.RUNTIME_ENV = "staging"
    try {
      const mockFrom = vi.mocked(supabase.from)
      const updateSpy = vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ data: null, error: null }),
      })
      let callNum = 0
      mockFrom.mockImplementation(() => {
        callNum++
        if (callNum === 1) {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: { id: TEST_EXEC_ID, status: "running" },
                    error: null,
                  }),
                }),
              }),
            }),
          } as never
        }
        if (callNum === 2) return { update: updateSpy } as never
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        } as never
      })

      await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`, {
        mode: "after_current",
      })

      // The orchestrator that claimed it already owns the row; overwriting the
      // stamp from another environment's API would hand the row to the wrong
      // sweep while it is still live.
      const payload = updateSpy.mock.calls[0][0] as Record<string, unknown>
      expect(payload.status).toBe("stopping")
      expect(payload).not.toHaveProperty("runtime_env")
    } finally {
      if (saved === undefined) delete process.env.RUNTIME_ENV
      else process.env.RUNTIME_ENV = saved
    }
  })

  it("returns success with discard mode, writes status discarded, and does NOT cancel/refund jobs", async () => {
    const mockFrom = vi.mocked(supabase.from)
    const updateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ data: null, error: null }),
    })
    let callNum = 0
    mockFrom.mockImplementation((table: string) => {
      callNum++
      if (callNum === 1) {
        // Select execution
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: { id: TEST_EXEC_ID, status: "running" },
                  error: null,
                }),
              }),
            }),
          }),
        } as never
      }
      if (callNum === 2) {
        // Update execution status — capture for assertion
        expect(table).toBe("workflow_executions")
        return { update: updateSpy } as never
      }
      // No further DB calls expected for discard (no jobs query)
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
        update: vi.fn().mockReturnValue({
          in: vi.fn().mockResolvedValue({ data: null, error: null }),
          eq: vi.fn().mockResolvedValue({ data: null, error: null }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`, {
      mode: "discard",
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().success).toBe(true)

    // The execution UPDATE must set status:"discarded" (no completed_at).
    expect(updateSpy).toHaveBeenCalledTimes(1)
    const updatePayload = updateSpy.mock.calls[0]?.[0] as Record<string, unknown>
    expect(updatePayload.status).toBe("discarded")
    expect(updatePayload).not.toHaveProperty("completed_at")

    // Let the (non-existent) fire-and-forget microtask drain to be safe.
    await new Promise((r) => setImmediate(r))

    // CRITICAL: discard must NOT cancel in-flight jobs or refund credits.
    // Only two `from()` calls happen (select execution + update execution).
    expect(mockFrom).toHaveBeenCalledTimes(2)
    expect(mockRefundCredits).not.toHaveBeenCalled()
    expect(mockInvalidateBalanceCache).not.toHaveBeenCalled()
  })

  it("returns 400 for an unknown cancel mode", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { id: TEST_EXEC_ID, status: "running" },
              error: null,
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`, {
      mode: "destroy",
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("bad_request")
  })

  it("falls back to cancelling a standalone job", async () => {
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        // Execution not found
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: null,
                  error: { code: "PGRST116", message: "not found" },
                }),
              }),
            }),
          }),
        } as never
      }
      if (callNum === 2) {
        // Job lookup
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: { id: TEST_JOB_ID, status: "pending" },
                  error: null,
                }),
              }),
            }),
          }),
        } as never
      }
      if (callNum === 3) {
        // Job update — CAS chain (tenant scoping + the stop rule), replayed over the job:
        // update().eq(id).eq(user_id).in(status).is().or()….select(id)
        return { update: vi.fn().mockImplementation(replayedJobsUpdate(() => [{ id: TEST_JOB_ID, status: "pending" }])) } as never
      }
      // Call 4: usage_logs lookup for refund (added by workflow-cancel
      // credit-refund fix). Return no rows so refund is a no-op.
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    expect(res.json().success).toBe(true)
  })

  it("refunds reserved credits when cancelling a standalone job (regression: was silent leak)", async () => {
    // Mirror of cancel-jobs.ts #1508 — this parallel cancel route had the
    // same gap: marked job cancelled without refunding the usage_log hold.
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116" } }) }) }) }) } as never
      }
      if (callNum === 2) {
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: TEST_JOB_ID, status: "pending" }, error: null }) }) }) }) } as never
      }
      if (callNum === 3) {
        // CAS chain (tenant scoping + the stop rule), replayed over the job.
        return { update: vi.fn().mockImplementation(replayedJobsUpdate(() => [{ id: TEST_JOB_ID, status: "pending" }])) } as never
      }
      // Call 4: usage_logs lookup — return one reserved hold for this job.
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: [{ id: "usage-log-1" }], error: null }),
          }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    // CRITICAL: the reserved credit hold MUST be refunded — this is the
    // financial leak the route previously suffered.
    expect(mockRefundCredits).toHaveBeenCalledWith("usage-log-1")
    expect(mockInvalidateBalanceCache).toHaveBeenCalledWith(TEST_USER_ID)
  })

  /**
   * D10 / R22 on the canvas Stop path: a standalone job whose hold is a
   * metered LLM charge id (an answered Generate Script waiting in the sweep's
   * retry window) is committed by the sweep's rule — never refunded — and one
   * that cannot be committed is left reserved and REPORTED.
   */
  function standaloneMeteredCancel(holds: Array<{ id: string; job_id: string; action: string }>) {
    // The CAS replayed over the job: a metered LLM call in flight (`anthropic-sync`) is not held by the stop rule — D10 settles it.
    const jobsUpdate = vi.fn().mockImplementation(replayedJobsUpdate(() => [
      { id: TEST_JOB_ID, status: "pending", ...(callStarted.at ? { provider_kind: "anthropic-sync", provider_call_started_at: callStarted.at } : {}) },
    ]))
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      if (table === "workflow_executions") {
        return { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: null, error: { code: "PGRST116" } }) }) }) }) }
      }
      if (table === "usage_logs") {
        // refundReservedHolds: select().in().eq(); the evidence read: select().eq().eq()
        return {
          select: () => ({
            in: () => ({ eq: async () => ({ data: holds, error: null }) }),
            eq: () => ({ eq: async () => ({ data: holds, error: null }) }),
          }),
        }
      }
      // jobs: the standalone lookup, the batch ledger read, the counters read, the CAS.
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ single: async () => ({ data: { id: TEST_JOB_ID, status: "pending" }, error: null }) }),
            maybeSingle: async () => ({ data: { reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: callStarted.at }, error: null }),
          }),
          in: async () => ({ data: [], error: null }),
        }),
        update: jobsUpdate,
      }
    }) as never)
    return { jobsUpdate }
  }

  it("R45: a standalone job with nothing in flight whose earlier attempt billed is charged at the ACTUAL (never refunded, never the whole hold)", async () => {
    standaloneMeteredCancel([{ id: "metered-log", job_id: TEST_JOB_ID, action: "generate-script:claude-sonnet-5.5" }])
    mockRowSpend.mockResolvedValueOnce({ spend: { billedAnything: true }, modelId: "m", fromRow: true, readFailed: false })
    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    expect(mockSettleActual).toHaveBeenCalledWith("metered-log", TEST_JOB_ID, "generate-script:claude-sonnet-5.5", expect.objectContaining({ billedAnything: true }))
    // The settled hold is committed (no longer reserved in the database); this mock still lists it,
    // so the refund call below is the shared refund's no-op on a committed row — never a free call.
    expect(mockAppReport).not.toHaveBeenCalled()
  })

  it("D10: a metered hold whose call has started is left reserved and reported (the row is already cancelled; its own settle charges the actual)", async () => {
    standaloneMeteredCancel([{ id: "metered-log", job_id: TEST_JOB_ID, action: "generate-script:claude-sonnet-5.5" }])
    callStarted.at = "2026-10-20T10:00:00Z"
    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    expect(mockRefundCredits).not.toHaveBeenCalled()
    expect(mockAppReport).toHaveBeenCalledWith(expect.objectContaining({ kind: "metered-hold-unsettled-on-cancel", jobId: TEST_JOB_ID }))
  })

  it("a tier hold on a cancelled standalone job is refunded exactly as before (no metered check)", async () => {
    standaloneMeteredCancel([{ id: "tier-log", job_id: TEST_JOB_ID, action: "generate-script:economy" }])
    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    expect(mockRowSpend).not.toHaveBeenCalled()
    expect(mockRefundCredits).toHaveBeenCalledWith("tier-log")
  })

  /**
   * The stop rule (lib/stop-rule.ts, decided 2026-12-05) on the standalone
   * fallback: a job whose paid call already went out is in flight — not
   * removed, not flipped, not refunded; it finishes in the library, charged.
   * One sent between the read and the flip is not flipped either.
   */
  function standaloneStop(read: Record<string, unknown>, atFlip: Record<string, unknown> = read) {
    const flips: JobsFlip[] = []
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      if (table === "workflow_executions") {
        return { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: null, error: { code: "PGRST116" } }) }) }) }) }
      }
      if (table === "usage_logs") {
        const holds = [{ id: "log-1", job_id: TEST_JOB_ID, action: "nano-banana" }]
        return { select: () => ({ in: () => ({ eq: async () => ({ data: holds, error: null }) }), eq: () => ({ eq: async () => ({ data: holds, error: null }) }) }) }
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({ single: async () => ({ data: { id: TEST_JOB_ID, provider: "kie", ...read }, error: null }) }),
            maybeSingle: async () => ({ data: { reconcile_attempts: 0, reconcile_last_error: null, provider_call_started_at: null }, error: null }),
          }),
          in: async () => ({ data: [], error: null }),
        }),
        update: replayedJobsUpdate(() => [{ id: TEST_JOB_ID, ...atFlip }], (flip) => flips.push(flip)),
      }
    }) as never)
    return flips
  }

  it("a standalone job whose paid call went out (a provider task, a synchronous call started, a send mark) is in flight: not removed, not flipped, not refunded", async () => {
    for (const sent of [
      { provider_task_id: "kie-task-1" },
      { provider_kind: "elevenlabs-sync", provider_call_started_at: "2026-12-05T10:00:00Z" },
      { job_type: "image-to-video", video_send_started_at: "2026-12-05T10:00:00Z" },
    ]) {
      vi.clearAllMocks()
      const flips = standaloneStop({ status: "processing", provider_task_id: null, ...sent })
      const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ success: true, inFlight: true })
      expect(mockTryRemoveFromQueue).not.toHaveBeenCalled()
      expect(flips).toHaveLength(0)
      expect(mockRefundCredits).not.toHaveBeenCalled()
    }
  })

  it("a standalone job whose call went out between the read and the flip is not flipped, and nothing is refunded", async () => {
    const read = { status: "processing", provider_task_id: null }
    const flips = standaloneStop(read, { ...read, provider_task_id: "task-late" })
    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)
    expect(res.statusCode).toBe(200)
    expect(flips).toHaveLength(1)
    expect(flips[0]!.ids).toEqual([])
    expect(flips[0]!.calls).toContainEqual(["is", ["provider_task_id", null]])
    expect(flips[0]!.calls).toContainEqual(["is", ["video_send_started_at", null]])
    expect(mockRefundCredits).not.toHaveBeenCalled()
    expect(mockInvalidateBalanceCache).not.toHaveBeenCalled()
  })

  it("returns 404 when neither execution nor job found", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: "PGRST116", message: "not found" },
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedPost(`/v1/workflow-executions/${TEST_EXEC_ID}/cancel`)
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("returns 409 when standalone job already completed", async () => {
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        // Execution not found
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: null,
                  error: { code: "PGRST116", message: "not found" },
                }),
              }),
            }),
          }),
        } as never
      }
      // Job found but completed
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: { id: TEST_JOB_ID, status: "completed" },
                error: null,
              }),
            }),
          }),
        }),
      } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("not_cancellable")
  })

  // D17 — found by WS0's status-literals guard, named in no blueprint. This
  // fallback gated on a hand-rolled `["pending","queued","processing","running"]`
  // set, so a job parked in review answered 409 "already pending_review" here
  // while `POST /v1/jobs/:id/cancel` cancelled the very same row. Two cancel
  // buttons on the same product must not disagree about the same job.
  it("cancels a standalone job that is parked in review, instead of 409ing", async () => {
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116" } }) }) }) }) } as never
      }
      return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: TEST_JOB_ID, status: "pending_review" }, error: null }) }) }) }) } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)

    expect(res.statusCode).toBe(200)
    expect(mockCancelOwnedJob).toHaveBeenCalledWith(TEST_JOB_ID, TEST_USER_ID)
    expect(mockInvalidateBalanceCache).toHaveBeenCalledWith(TEST_USER_ID)
  })

  // A use-case wrapper owns a hidden run: a raw CAS here would refund its fee
  // and leave that run going. The shared helper also stops it.
  it("cancels a standalone use-case wrapper through the shared helper (which stops its hidden run), never the raw CAS", async () => {
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    const update = vi.fn()
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116" } }) }) }) }) } as never
      }
      return {
        select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { id: TEST_JOB_ID, status: "processing", provider: "use-case" }, error: null }) }) }) }),
        update,
      } as never
    })

    const res = await authedPost(`/v1/workflow-executions/${TEST_JOB_ID}/cancel`)

    expect(res.statusCode).toBe(200)
    expect(mockCancelOwnedJob).toHaveBeenCalledWith(TEST_JOB_ID, TEST_USER_ID)
    expect(update).not.toHaveBeenCalled()
    expect(mockTryRemoveFromQueue).not.toHaveBeenCalled()
  })
})

// ==========================================================================
// GET /v1/workflows/:id/executions
// ==========================================================================

describe("GET /v1/workflows/:id/executions", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/v1/workflows/${TEST_WORKFLOW_ID}/executions`,
    })
    expect(res.statusCode).toBe(401)
  })

  it("returns 400 for invalid workflow UUID", async () => {
    const res = await authedGet("/v1/workflows/not-a-uuid/executions")
    expect(res.statusCode).toBe(400)
  })

  it("returns 200 with empty list", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: [],
                error: null,
              }),
            }),
            is: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnThis(),
              order: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({
                  data: [],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedGet(`/v1/workflows/${TEST_WORKFLOW_ID}/executions`)
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual([])
  })

  it("returns 200 with execution summaries", async () => {
    const execRow = {
      id: TEST_EXEC_ID,
      status: "completed",
      trigger_type: "manual",
      node_states: {},
      total_nodes: 2,
      completed_nodes: 2,
      failed_nodes: 0,
      total_credits_used: 10,
      error_message: null,
      started_at: "2026-01-01T00:01:00Z",
      completed_at: "2026-01-01T00:05:00Z",
      created_at: "2026-01-01T00:00:00Z",
    }

    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: [execRow],
                error: null,
              }),
            }),
            is: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnThis(),
              order: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({
                  data: [],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedGet(`/v1/workflows/${TEST_WORKFLOW_ID}/executions`)
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(data).toHaveLength(1)
    expect(data[0].id).toBe(TEST_EXEC_ID)
    expect(data[0].status).toBe("completed")
    expect(data[0].triggerType).toBe("manual")
    expect(data[0].totalNodes).toBe(2)
  })

  /** One supabase mock for both reads: the runs read answers `[]`; the jobs read answers `jobsLimit`'s results in turn. */
  function mockListReads(jobsLimit: ReturnType<typeof vi.fn>) {
    const selects: string[] = []
    vi.mocked(supabase.from).mockReturnValue({
      select: vi.fn((columns: string) => {
        selects.push(columns)
        return {
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue({ data: [], error: null }) }),
              is: vi.fn().mockReturnValue({
                is: vi.fn().mockReturnThis(),
                order: vi.fn().mockReturnValue({ limit: jobsLimit }),
              }),
            }),
          }),
        }
      }),
    } as never)
    return selects
  }

  const queuedJobRow = (extra: Record<string, unknown>) => ({
    id: TEST_JOB_ID, node_id: "canvas-node-1", status: "queued", input_data: { type: "generate-image" }, credits: 4,
    error_message: null, started_at: null, completed_at: null, created_at: "2026-01-01T00:00:00Z", ...extra,
  })

  it("a standalone job waiting for a slot says how long it has waited, read from its lane stamp", async () => {
    const queuedAt = new Date(Date.now() - 90_000).toISOString()
    const selects = mockListReads(vi.fn().mockResolvedValue({ data: [queuedJobRow({ lane_queued_at: queuedAt })], error: null }))

    const res = await authedGet(`/v1/workflows/${TEST_WORKFLOW_ID}/executions`)
    expect(res.statusCode).toBe(200)
    expect(selects.some((c) => c.includes("lane_queued_at"))).toBe(true)
    const state = res.json().data[0].nodeStates["canvas-node-1"]
    expect(state.queued).toBe(true)
    expect(state.waitedSeconds).toBeGreaterThanOrEqual(90)
    expect(res.body).not.toContain("lane_queued_at")
  })

  it("lists jobs as before when the lane stamp column is missing", async () => {
    // The read remembers the column as absent for the process: forget it after.
    onTestFinished(() => resetLaneColumnsForTests())
    const jobsLimit = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "42703", message: 'column jobs.lane_queued_at does not exist' } })
      .mockResolvedValueOnce({ data: [queuedJobRow({})], error: null })
    const selects = mockListReads(jobsLimit)

    const res = await authedGet(`/v1/workflows/${TEST_WORKFLOW_ID}/executions`)
    expect(res.statusCode).toBe(200)
    const jobSelects = selects.filter((c) => c.includes("node_id"))
    expect(jobSelects).toHaveLength(2)
    expect(jobSelects[1]).not.toContain("lane_queued_at")
    // Read without the stamp, the row cannot say it waits: no sidecar (a job waits only once a lane stamped it).
    const state = res.json().data[0].nodeStates["canvas-node-1"]
    expect(state.status).toBe("pending")
    expect(state.queued).toBeUndefined()
    expect(state.waitedSeconds).toBeUndefined()
  })

  it("maps standalone job statuses correctly", async () => {
    const jobRow = {
      id: TEST_JOB_ID,
      status: "processing",
      input_data: { type: "generate-image" },
      credits: 4,
      error_message: null,
      started_at: "2026-01-01T00:01:00Z",
      completed_at: null,
      created_at: "2026-01-01T00:00:00Z",
    }

    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: [],
                error: null,
              }),
            }),
            is: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnThis(),
              order: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({
                  data: [jobRow],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedGet(`/v1/workflows/${TEST_WORKFLOW_ID}/executions`)
    expect(res.statusCode).toBe(200)
    const data = res.json().data
    expect(data).toHaveLength(1)
    // "processing" maps to "running"
    expect(data[0].status).toBe("running")
    expect(data[0].triggerType).toBe("single-node")
    expect(data[0].totalNodes).toBe(1)
  })
})

// ==========================================================================
// GET /v1/executions (global)
// ==========================================================================

describe("GET /v1/executions", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/executions",
    })
    expect(res.statusCode).toBe(401)
  })

  it("returns 200 with empty list", async () => {
    const emptyResult = { data: [], error: null }
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation((table: string) => {
      if (table === "workflow_executions") {
        // select().order().limit().eq().neq()  — non-admin adds user_id filter after limit,
        // then the use-case exclusion
        return {
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({ neq: vi.fn().mockResolvedValue(emptyResult) }),
              }),
            }),
          }),
        } as never
      }
      if (table === "jobs") {
        // select().is().not().order().limit().eq()
        return {
          select: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnThis(),
              not: vi.fn().mockReturnValue({
                order: vi.fn().mockReturnValue({
                  limit: vi.fn().mockReturnValue({
                    eq: vi.fn().mockResolvedValue(emptyResult),
                  }),
                }),
              }),
            }),
          }),
        } as never
      }
      return {} as never
    })

    const res = await authedGet("/v1/executions")
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual([])
  })

  it("returns 403 when non-admin tries viewAll", async () => {
    mockCheckIsAdmin.mockResolvedValueOnce(false)

    const res = await authedGet("/v1/executions?viewAll=true")
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("forbidden")
  })

  it("allows admin viewAll", async () => {
    mockCheckIsAdmin.mockResolvedValueOnce(true)

    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        order: vi.fn().mockReturnValue({
          limit: vi.fn().mockReturnValue({
            neq: vi.fn().mockResolvedValue({
              data: [],
              error: null,
            }),
          }),
        }),
        is: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnThis(),
          not: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: [],
                error: null,
              }),
            }),
          }),
        }),
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue({
              data: [],
              error: null,
            }),
          }),
          is: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnThis(),
            not: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue({
                  data: [],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedGet("/v1/executions?viewAll=true")
    expect(res.statusCode).toBe(200)
    expect(mockCheckIsAdmin).toHaveBeenCalledWith(TEST_USER_ID)
  })

  describe("a use-case node's hidden run", () => {
    const calls: Array<{ table: string; method: string; args: unknown[] }> = []
    beforeEach(() => {
      calls.length = 0
      vi.mocked(supabase.from).mockImplementation((table: string) => {
        const proxy: unknown = new Proxy(() => {}, {
          get(_t, prop) {
            if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok)
            if (prop === "single" || prop === "maybeSingle") return async () => ({ data: null, error: null })
            return (...args: unknown[]) => {
              calls.push({ table, method: String(prop), args })
              return proxy
            }
          },
        })
        return proxy as never
      })
    })

    it("is never listed as a run of its own — it is shown through its wrapper job (the owner's list and the admin view)", async () => {
      for (const url of ["/v1/executions", "/v1/executions?viewAll=true"]) {
        calls.length = 0
        mockCheckIsAdmin.mockResolvedValueOnce(true)
        const res = await authedGet(url)
        expect(res.statusCode).toBe(200)
        expect(calls.filter((c) => c.table === "workflow_executions" && c.method === "neq").map((c) => c.args)).toEqual([
          ["trigger_type", "use_case"],
        ])
      }
    })
  })

  describe("for a personal API key limited to some workflows", () => {
    const calls: Array<{ table: string; method: string; args: unknown[] }> = []
    beforeEach(() => {
      calls.length = 0
      vi.mocked(supabase.from).mockImplementation((table: string) => {
        const proxy: unknown = new Proxy(() => {}, {
          get(_t, prop) {
            if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok)
            if (prop === "single" || prop === "maybeSingle") return async () => ({ data: null, error: null })
            return (...args: unknown[]) => {
              calls.push({ table, method: String(prop), args })
              return proxy
            }
          },
        })
        return proxy as never
      })
    })

    function keyGet(url: string) {
      return app.inject({ method: "GET", url, headers: { "x-user-id": TEST_USER_ID, "x-key-workflows": TEST_WORKFLOW_ID } })
    }

    it("lists only the runs and single-node jobs of the key's workflows", async () => {
      const res = await keyGet("/v1/executions")
      expect(res.statusCode).toBe(200)
      const narrowed = calls.filter((c) => c.method === "in" && c.args[0] === "workflow_id")
      expect(narrowed.map((c) => [c.table, c.args[1]])).toEqual([
        ["workflow_executions", [TEST_WORKFLOW_ID]],
        ["jobs", [TEST_WORKFLOW_ID]],
      ])
    })

    it("refuses the admin view to the key, before ever asking whether its owner is an admin", async () => {
      const res = await keyGet("/v1/executions?viewAll=true")
      expect(res.statusCode).toBe(403)
      expect(res.json().error.code).toBe("forbidden")
      expect(mockCheckIsAdmin).not.toHaveBeenCalled()
      expect(calls).toEqual([])
    })
  })
})

// ==========================================================================
// GET /v1/workflow-executions/:id/stream (SSE)
// ==========================================================================

describe("GET /v1/workflow-executions/:id/stream", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/v1/workflow-executions/${TEST_EXEC_ID}/stream`,
    })
    expect(res.statusCode).toBe(401)
  })

  it("returns 400 for invalid UUID", async () => {
    const res = await authedGet("/v1/workflow-executions/not-a-uuid/stream")
    expect(res.statusCode).toBe(400)
  })

  it("returns 404 when neither execution nor job matches", async () => {
    // The fallback chain has 3 .eq() / .is() calls before .single() (jobs path)
    // vs 2 .eq() before .single() (workflow_executions path). Building separate
    // mock chains: workflow_executions returns null+error, then jobs path is
    // ALSO checked and ALSO null.
    const nullMiss = {
      data: null,
      error: { code: "PGRST116", message: "not found" },
    }
    const wfChain = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue(nullMiss),
          }),
        }),
      }),
    }
    const jobsChain = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue(nullMiss),
            }),
          }),
        }),
      }),
    }
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation((table: string) => {
      if (table === "workflow_executions") return wfChain as never
      if (table === "jobs") return jobsChain as never
      return wfChain as never
    })

    const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}/stream`)
    expect(res.statusCode).toBe(404)
  })

  it("falls back to jobs when id is a standalone single-node job (no more SSE 404 spam)", async () => {
    // Reconcile blind-spot regression: the executions-list endpoint merges
    // jobs into the surface, so any job_id can land at /stream. The old
    // SSE route only checked workflow_executions and 404'd standalone jobs,
    // flooding the editor devtools on every reload.
    //
    // We spy on `createSSEStream` to assert the route got past the
    // workflow_executions miss and into the SSE-creation branch. The mock
    // returns a no-op SSE handle whose `close()` triggers reply.send() so
    // app.inject() resolves instead of hanging on an open SSE stream.
    const sendEventSpy = vi.fn()
    const { createSSEStream } = await import("@/lib/sse.js")
    const originalImpl = vi.mocked(createSSEStream).getMockImplementation()
    vi.mocked(createSSEStream).mockImplementationOnce((_req, reply) => {
      return {
        sendEvent: sendEventSpy,
        sendComment: vi.fn(),
        close: () => { (reply as { send: () => void }).send() },
        isClosed: false,
      } as never
    })

    const wfChain = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: "PGRST116", message: "not found" },
            }),
          }),
        }),
      }),
    }
    const jobRow = {
      id: TEST_EXEC_ID,
      workflow_id: "wf-1",
      user_id: "test-user-id",
      workflow_execution_id: null,
      status: "completed",
      provider: null,
      mcp_client: null,
      input_data: { type: "image-to-video" },
      credits: 30,
      error_message: null,
      started_at: "2026-05-20T20:00:00Z",
      completed_at: "2026-05-20T20:05:00Z",
      created_at: "2026-05-20T20:00:00Z",
      updated_at: "2026-05-20T20:05:00Z",
    }
    const jobsChain = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: jobRow, error: null }),
            }),
          }),
        }),
      }),
    }
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation((table: string) => {
      if (table === "workflow_executions") return wfChain as never
      if (table === "jobs") return jobsChain as never
      return wfChain as never
    })

    const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}/stream`)
    expect(res.statusCode).not.toBe(404)
    // Two events for a terminal job: metadata + done.
    expect(sendEventSpy).toHaveBeenCalledTimes(2)
    expect(sendEventSpy).toHaveBeenCalledWith(expect.objectContaining({ type: "metadata" }))
    expect(sendEventSpy).toHaveBeenCalledWith(expect.objectContaining({ type: "done" }))

    // Restore the module-level mock impl so other tests aren't affected.
    if (originalImpl) vi.mocked(createSSEStream).mockImplementation(originalImpl)
  })

  it("the standalone-job SSE snapshot's triggerData drops input_data's server-only __ keys (a trend run's hidden inputs, a routed video's records)", async () => {
    const sendEventSpy = vi.fn()
    const { createSSEStream } = await import("@/lib/sse.js")
    const originalImpl = vi.mocked(createSSEStream).getMockImplementation()
    vi.mocked(createSSEStream).mockImplementationOnce((_req, reply) => {
      return {
        sendEvent: sendEventSpy,
        sendComment: vi.fn(),
        close: () => { (reply as { send: () => void }).send() },
        isClosed: false,
      } as never
    })

    const wfChain = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116", message: "not found" } }),
          }),
        }),
      }),
    }
    const jobRow = {
      id: TEST_EXEC_ID,
      workflow_id: null,
      user_id: "test-user-id",
      workflow_execution_id: null,
      status: "completed",
      provider: null,
      mcp_client: null,
      input_data: {
        type: "cast-swap", trend: { id: "t" }, __videoUrl: "https://private.example/source.mp4", __postPrompt: "hidden",
        __videoRoute: { route: "alternate", routeId: "r1", quotedUsd: 0.5, sig: "stamp-signature" },
        __videoRouteOutcome: { route: "alternate" },
        __alternateRoute: { state: "running", at: 1, routeId: "r1", taskRef: "route-task-ref" },
      },
      credits: 40,
      error_message: null,
      started_at: "2026-05-20T20:00:00Z",
      completed_at: "2026-05-20T20:05:00Z",
      created_at: "2026-05-20T20:00:00Z",
    }
    const jobsChain = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: jobRow, error: null }),
            }),
          }),
        }),
      }),
    }
    vi.mocked(supabase.from).mockImplementation((table: string) => {
      if (table === "jobs") return jobsChain as never
      return wfChain as never
    })

    const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}/stream`)
    expect(res.statusCode).not.toBe(404)
    expect(sendEventSpy).toHaveBeenCalledTimes(2)
    for (const [event] of sendEventSpy.mock.calls) {
      expect((event as { data: { triggerData: unknown } }).data.triggerData).toEqual({ type: "cast-swap", trend: { id: "t" } })
    }

    if (originalImpl) vi.mocked(createSSEStream).mockImplementation(originalImpl)
  })

  it("falls back to jobs for standalone generate-video single-node job (parity with i2v fallback)", async () => {
    // The unified generate-video node also lands at /stream as a standalone
    // job (the executions-list endpoint merges component-less jobs into the
    // surface). Even though the worker job name is "image-to-video" /
    // "text-to-video" after payload-builder dispatch, the `input_data.type`
    // field is the node-type label and stays "generate-video" on the row.
    // Confirm the SSE fallback path doesn't choke on the new type string.
    const sendEventSpy = vi.fn()
    const { createSSEStream } = await import("@/lib/sse.js")
    const originalImpl = vi.mocked(createSSEStream).getMockImplementation()
    vi.mocked(createSSEStream).mockImplementationOnce((_req, reply) => {
      return {
        sendEvent: sendEventSpy,
        sendComment: vi.fn(),
        close: () => { (reply as { send: () => void }).send() },
        isClosed: false,
      } as never
    })

    const wfChain = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: "PGRST116", message: "not found" },
            }),
          }),
        }),
      }),
    }
    const jobRow = {
      id: TEST_EXEC_ID,
      workflow_id: "wf-1",
      user_id: "test-user-id",
      workflow_execution_id: null,
      status: "completed",
      provider: null,
      mcp_client: null,
      input_data: { type: "generate-video" },
      credits: 30,
      error_message: null,
      started_at: "2026-05-25T20:00:00Z",
      completed_at: "2026-05-25T20:05:00Z",
      created_at: "2026-05-25T20:00:00Z",
      updated_at: "2026-05-25T20:05:00Z",
    }
    const jobsChain = {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              is: vi.fn().mockReturnThis(),
              single: vi.fn().mockResolvedValue({ data: jobRow, error: null }),
            }),
          }),
        }),
      }),
    }
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation((table: string) => {
      if (table === "workflow_executions") return wfChain as never
      if (table === "jobs") return jobsChain as never
      return wfChain as never
    })

    const res = await authedGet(`/v1/workflow-executions/${TEST_EXEC_ID}/stream`)
    expect(res.statusCode).not.toBe(404)
    expect(sendEventSpy).toHaveBeenCalledTimes(2)
    // The metadata event must carry the generate-video nodeType through the
    // jobToExecutionResponse projection so the editor's running-job overlay
    // can paint the correct node card.
    expect(sendEventSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "metadata",
        data: expect.objectContaining({
          nodeStates: expect.objectContaining({
            [TEST_EXEC_ID]: expect.objectContaining({ nodeType: "generate-video" }),
          }),
        }),
      }),
    )
    expect(sendEventSpy).toHaveBeenCalledWith(expect.objectContaining({ type: "done" }))

    if (originalImpl) vi.mocked(createSSEStream).mockImplementation(originalImpl)
  })
})

// ---------------------------------------------------------------------------
// toExecutionSummary — list-payload trimming (perf)
//
// The two paginated list endpoints (GET /v1/executions, GET
// /v1/workflows/:id/executions) map rows through toExecutionSummary. The
// per-node `inputs` blob (resolved upstream inputs — large, debug-only) is
// never rendered by the list UI or its node-info modal (which reads `output`),
// so it's stripped here exactly as toExecutionResponse does for the detail/
// poll path. The detail endpoint still returns full node_states.
// ---------------------------------------------------------------------------

describe("toExecutionSummary — strips debug inputs from list node_states", () => {
  it("drops per-node `inputs` but preserves output/status/type/timing", () => {
    const summary = toExecutionSummary({
      id: "e1",
      status: "completed",
      node_states: {
        n1: {
          status: "completed",
          nodeType: "generate-image",
          jobId: "j1",
          output: { imageUrl: "https://cdn/x.png" },
          inputs: { prompt: "a long resolved prompt", referenceImageUrls: ["https://a", "https://b"] },
          startedAt: "t0",
          completedAt: "t1",
        },
        n2: { status: "running" },
      },
    }) as { nodeStates: Record<string, Record<string, unknown>> }

    // inputs stripped from the list payload...
    expect(summary.nodeStates.n1).not.toHaveProperty("inputs")
    // ...but everything the list row + node-info modal render is preserved
    expect(summary.nodeStates.n1.output).toEqual({ imageUrl: "https://cdn/x.png" })
    expect(summary.nodeStates.n1.status).toBe("completed")
    expect(summary.nodeStates.n1.nodeType).toBe("generate-image")
    expect(summary.nodeStates.n1.jobId).toBe("j1")
    expect(summary.nodeStates.n1.startedAt).toBe("t0")
    expect(summary.nodeStates.n1.completedAt).toBe("t1")
    expect(summary.nodeStates.n2).toEqual({ status: "running" })
  })
})

// ---------------------------------------------------------------------------
// jobToExecutionSummary — key nodeStates by the CANVAS node id (Gap 3)
//
// A single-node job's nodeStates map must be keyed by `jobs.node_id` (the canvas
// node) — not the job UUID — so the editor's applyBackendExecutionState (which
// looks up `nodeStates[node.id]`) can re-hydrate the running node after a page
// reload. Falls back to the job id for jobs with no node_id (SDK/legacy rows).
// ---------------------------------------------------------------------------

describe("jobToExecutionSummary — keys nodeStates by canvas node_id", () => {
  const baseRow = {
    id: "job-uuid-1",
    status: "processing",
    provider: "kie",
    input_data: { type: "generate-image" },
    progress: 42,
    credits: 4,
    error_message: null,
    started_at: "t0",
    completed_at: null,
    created_at: "t-1",
  }

  it("keys the nodeStates map by node_id when the job carries one", () => {
    const summary = jobToExecutionSummary({ ...baseRow, node_id: "canvas-node-7" }) as {
      nodeStates: Record<string, Record<string, unknown>>
    }
    // Keyed by the CANVAS node id, NOT the job uuid → nodeStates[node.id] resolves.
    expect(Object.keys(summary.nodeStates)).toEqual(["canvas-node-7"])
    const state = summary.nodeStates["canvas-node-7"]
    expect(state.nodeId).toBe("canvas-node-7")
    expect(state.jobId).toBe("job-uuid-1")
    expect(state.status).toBe("running") // processing → running
    expect(state.progress).toBe(42)
  })

  it("falls back to the job id when node_id is absent (SDK/legacy rows)", () => {
    const summary = jobToExecutionSummary(baseRow) as {
      nodeStates: Record<string, Record<string, unknown>>
    }
    expect(Object.keys(summary.nodeStates)).toEqual(["job-uuid-1"])
    expect(summary.nodeStates["job-uuid-1"].nodeId).toBeNull()
    expect(summary.nodeStates["job-uuid-1"].jobId).toBe("job-uuid-1")
  })

  it("defaults progress to 0 when the row has none", () => {
    const summary = jobToExecutionSummary({ ...baseRow, progress: undefined, node_id: "n1" }) as {
      nodeStates: Record<string, Record<string, unknown>>
    }
    expect(summary.nodeStates["n1"].progress).toBe(0)
  })

  it("shows the run's settled charge (its steps included) once known, the hold until then", () => {
    const run = (charged: number | null, held: number | null = null) =>
      new Map([["job-uuid-1", { charged, held }]]) as unknown as RunCredits
    const done = { ...baseRow, status: "completed", credits: 44 }
    const settled = jobToExecutionSummary(done, false, run(1063)) as {
      totalCreditsUsed: number
      nodeStates: Record<string, Record<string, unknown>>
    }
    expect(settled.totalCreditsUsed).toBe(1063)
    expect(settled.nodeStates["job-uuid-1"].creditsUsed).toBe(1063)
    // Not settled yet: the run's hold (its steps' included), else the job's own.
    const open = jobToExecutionSummary(done, false, run(null, 3773)) as { totalCreditsUsed: number }
    expect(open.totalCreditsUsed).toBe(3773)
    const plain = jobToExecutionSummary(done, false, run(null)) as { totalCreditsUsed: number }
    expect(plain.totalCreditsUsed).toBe(44)
  })
})

// ---------------------------------------------------------------------------
// GET /v1/workflows/:id/executions — editor-source jobs exclusion (Gap 3)
//
// app-runner / component / sub-workflow jobs always carry a workflow_execution_id
// (already excluded by `.is("workflow_execution_id", null)`). The only NON-editor
// jobs that share a workflow_id with execution_id NULL are MCP single-node runs
// (mcp_client set) — and those have no canvas node_id, so they can't restore.
// When the editor calls with `source=editor`, exclude them.
// ---------------------------------------------------------------------------

describe("GET /v1/workflows/:id/executions — editor-source jobs exclusion", () => {
  function isCalls(rec: ReturnType<typeof makeRecorder>) {
    return rec.calls.filter((c) => c.method === "is")
  }

  it("source=editor excludes MCP single-node jobs (mcp_client IS NULL filter)", async () => {
    const jobsRec = makeRecorder({ data: [], error: null })
    const execRec = makeRecorder({ data: [], error: null })
    vi.mocked(supabase.from).mockImplementation(
      ((table: string) => (table === "jobs" ? jobsRec.proxy : execRec.proxy)) as never,
    )

    const res = await authedGet(`/v1/workflows/${TEST_WORKFLOW_ID}/executions?source=editor`)
    expect(res.statusCode).toBe(200)

    expect(isCalls(jobsRec)).toContainEqual({ method: "is", args: ["workflow_execution_id", null] })
    expect(isCalls(jobsRec)).toContainEqual({ method: "is", args: ["mcp_client", null] })
    // A child job is shown only through its parent, whose row carries the run's charge.
    expect(isCalls(jobsRec)).toContainEqual({ method: "is", args: ["parent_job_id", null] })
    // user_id scoping (IDOR control) preserved.
    expect(jobsRec.calls).toContainEqual({ method: "eq", args: ["user_id", TEST_USER_ID] })
  })

  it("without source=editor, MCP jobs are NOT excluded (no mcp_client filter)", async () => {
    const jobsRec = makeRecorder({ data: [], error: null })
    const execRec = makeRecorder({ data: [], error: null })
    vi.mocked(supabase.from).mockImplementation(
      ((table: string) => (table === "jobs" ? jobsRec.proxy : execRec.proxy)) as never,
    )

    const res = await authedGet(`/v1/workflows/${TEST_WORKFLOW_ID}/executions`)
    expect(res.statusCode).toBe(200)

    expect(isCalls(jobsRec)).toContainEqual({ method: "is", args: ["workflow_execution_id", null] })
    expect(isCalls(jobsRec)).not.toContainEqual({ method: "is", args: ["mcp_client", null] })
  })
})

// ---------------------------------------------------------------------------
// Held (pending_review) single-node jobs survive a page reload
//
// The editor's load path asks for `status=pending,running,stopping` and
// re-hydrates the canvas from what comes back (Gap 3). A job parked in
// `pending_review` by the result gate is IN FLIGHT — credits are reserved and a
// reviewer decision is pending — so it has to come back from that query and
// carry the awaiting-review sidecar, or the node paints idle, nothing polls it,
// and the user re-runs into a SECOND reservation.
// ---------------------------------------------------------------------------

describe("held jobs are restorable — pending_review in the active-status query", () => {
  it("maps the editor's `running` filter onto pending_review as well as processing", async () => {
    const jobsRec = makeRecorder({ data: [], error: null })
    const execRec = makeRecorder({ data: [], error: null })
    vi.mocked(supabase.from).mockImplementation(
      ((table: string) => (table === "jobs" ? jobsRec.proxy : execRec.proxy)) as never,
    )

    const res = await authedGet(
      `/v1/workflows/${TEST_WORKFLOW_ID}/executions?status=pending,running,stopping&source=editor`,
    )
    expect(res.statusCode).toBe(200)

    const inCall = jobsRec.calls.find((c) => c.method === "in" && c.args[0] === "status")
    expect(inCall, "the standalone-jobs half must filter on mapped job statuses").toBeDefined()
    // pending_review is in flight: without it the held job is invisible to the
    // reload and the canvas offers the user a second run.
    expect(inCall!.args[1]).toContain("pending_review")
    // The pre-existing mapping is untouched.
    expect(inCall!.args[1]).toEqual(expect.arrayContaining(["processing", "pending", "queued"]))
  })

  it("jobToExecutionSummary reports a held job AS pending_review, with the awaitingReview sidecar", () => {
    const summary = jobToExecutionSummary({
      id: "job-uuid-held",
      node_id: "canvas-node-7",
      status: "pending_review",
      provider: "kie",
      input_data: { type: "generate-image" },
      progress: 90,
      credits: 4,
      error_message: null,
      started_at: "t0",
      completed_at: null,
      created_at: "t-1",
    }) as { status: string; nodeStates: Record<string, Record<string, unknown>> }

    // NOT "running": this same branch exposes `pending_review` through the SDK
    // and the CLI, so the list must not contradict them (D15 — no new status
    // member, a sidecar instead).
    expect(summary.status).toBe("pending_review")
    const state = summary.nodeStates["canvas-node-7"]
    expect(state.status).toBe("pending_review")
    expect(state.awaitingReview).toBe(true)
    expect(state.jobId).toBe("job-uuid-held")
  })

  it("jobToExecutionSummary replaces a trend run's failure text for a non-admin, not for an admin", () => {
    const row = {
      id: "job-trend", node_id: null, status: "failed", provider: "cast-swap",
      input_data: { type: "cast-swap", trend: { slug: "t" } }, progress: 100, credits: 4,
      error_message: "failed for the hidden role", started_at: "t0", completed_at: "t1", created_at: "t-1",
    }
    const user = jobToExecutionSummary(row) as { errorMessage: unknown; nodeStates: Record<string, Record<string, unknown>> }
    expect(user.errorMessage).toBe("This run didn't finish.")
    expect(user.nodeStates["job-trend"]!.error).toBe("This run didn't finish.")
    expect(JSON.stringify(user)).not.toContain("hidden role")
    const admin = jobToExecutionSummary(row, true) as { errorMessage: unknown }
    expect(admin.errorMessage).toBe("failed for the hidden role")
  })

  it("jobToExecutionSummary replaces a trend run's failure text for an admin too where provider details are hidden (HIDE_PROVIDER_DETAILS)", () => {
    const row = {
      id: "job-trend", node_id: null, status: "failed", provider: "cast-swap",
      input_data: { type: "cast-swap", trend: { slug: "t" } }, progress: 100, credits: 4,
      error_message: "failed for the hidden role", started_at: "t0", completed_at: "t1", created_at: "t-1",
    }
    const original = process.env.HIDE_PROVIDER_DETAILS
    process.env.HIDE_PROVIDER_DETAILS = "true"
    try {
      const admin = jobToExecutionSummary(row, true) as { errorMessage: unknown; nodeStates: Record<string, Record<string, unknown>> }
      expect(admin.errorMessage).toBe("This run didn't finish.")
      expect(admin.nodeStates["job-trend"]!.error).toBe("This run didn't finish.")
    } finally {
      if (original === undefined) delete process.env.HIDE_PROVIDER_DETAILS
      else process.env.HIDE_PROVIDER_DETAILS = original
    }
  })

  it("jobToExecutionSummary reports a job waiting for a slot as pending, with the queued sidecar and how long it has waited", () => {
    const queuedAt = new Date(Date.now() - 125_000).toISOString()
    const summary = jobToExecutionSummary({
      id: "job-uuid-queued", node_id: "canvas-node-8", status: "queued", provider: "kie",
      input_data: { type: "generate-image" }, progress: 0, credits: 4, error_message: null,
      started_at: null, completed_at: null, created_at: "t-1", lane_queued_at: queuedAt,
    }) as Record<string, unknown> & { status: string; nodeStates: Record<string, Record<string, unknown>> }

    expect(summary.status).toBe("pending")
    const state = summary.nodeStates["canvas-node-8"]
    expect(state.status).toBe("pending")
    expect(state.queued).toBe(true)
    // Whole seconds since the lane stamp (allow a second for the test itself).
    expect(state.waitedSeconds).toBeGreaterThanOrEqual(125)
    expect(state.waitedSeconds).toBeLessThanOrEqual(126)
    // The stamp itself is never sent.
    expect(JSON.stringify(summary)).not.toContain("lane_queued_at")
    expect(JSON.stringify(summary)).not.toContain(queuedAt)
  })

  const queuedSummary = (lane_queued_at: unknown) => jobToExecutionSummary({
    id: "job-q2", node_id: "n2", status: "queued", provider: "kie", input_data: { type: "generate-image" },
    progress: 0, credits: 4, error_message: null, started_at: null, completed_at: null, created_at: "t-1", lane_queued_at,
  }) as { nodeStates: Record<string, Record<string, unknown>> }

  it("a queued job with no lane stamp (not written by the park, or read without it) carries no sidecar", () => {
    for (const lane_queued_at of [undefined, null, ""]) {
      const state = queuedSummary(lane_queued_at).nodeStates["n2"]
      expect(state.status).toBe("pending")
      expect("queued" in state).toBe(false)
      expect("waitedSeconds" in state).toBe(false)
    }
  })

  it("a queued job whose lane stamp cannot be read as a time carries the sidecar without a wait", () => {
    const state = queuedSummary("not a time").nodeStates["n2"]
    expect(state.queued).toBe(true)
    expect("waitedSeconds" in state).toBe(false)
  })

  it("a normal running job carries no awaitingReview sidecar", () => {
    const summary = jobToExecutionSummary({
      id: "job-uuid-1",
      node_id: "n1",
      status: "processing",
      provider: "kie",
      input_data: { type: "generate-image" },
      progress: 42,
      credits: 4,
      error_message: null,
      started_at: "t0",
      completed_at: null,
      created_at: "t-1",
    }) as { status: string; nodeStates: Record<string, Record<string, unknown>> }

    expect(summary.status).toBe("running")
    expect(summary.nodeStates["n1"].awaitingReview).toBeUndefined()
    expect(summary.nodeStates["n1"].queued).toBeUndefined()
    expect(summary.nodeStates["n1"].waitedSeconds).toBeUndefined()
  })
})
