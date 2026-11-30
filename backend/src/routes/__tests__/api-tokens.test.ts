import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import
// ---------------------------------------------------------------------------

const { mockOrchestrationQueueAdd, mockResolveToken } = vi.hoisted(() => ({
  mockOrchestrationQueueAdd: vi.fn().mockResolvedValue({ id: "orch-job-1" }),
  mockResolveToken: vi.fn(),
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
}))

vi.mock("@/lib/api-token-resolver.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-token-resolver.js")>()
  return { ...actual, resolveApiToken: mockResolveToken }
})

const previewFlag = vi.hoisted(() => ({ on: true }))
vi.mock("@/lib/preview-stop-rule-flag.js", () => ({ previewStopRuleEnabled: () => previewFlag.on }))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/lib/orchestration-queue.js", () => ({
  orchestrationQueue: {
    add: mockOrchestrationQueueAdd,
  },
}))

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
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))

const schemaEstimate = vi.hoisted(() => ({ fn: vi.fn() }))
// The run pre-check (R51; the estimator is unit-tested in workflow-estimate-metered.test.ts):
// a node naming "unpriced-model" is the call a run would be refused at.
vi.mock("@/ee/billing/credits.js", () => ({
  unpricedMeteredLlmOfRun: (nodes: Array<{ data?: { llmModel?: unknown } }>) =>
    nodes.some((n) => n.data?.llmModel === "unpriced-model")
      ? Object.assign(new Error("unpriced"), { name: "LlmUnpricedModelError", code: "llm_model_unpriced", modelId: "unpriced-model" })
      : null,
  estimateWorkflowCredits: vi.fn().mockReturnValue(10),
  estimateWorkflowCreditsDetailed: schemaEstimate.fn,
  CreditsService: {
    getModelCreditCost: vi.fn().mockResolvedValue(5),
  },
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

// Concurrency lanes: a real gate over the JS twin of its scripts (a fresh store per test).
const lanes = vi.hoisted(() => ({ gate: null as unknown }))
vi.mock("@/lib/concurrency-lanes/instance.js", () => ({ concurrencyGate: () => lanes.gate }))

import { apiTokenRoutes } from "../api-tokens.js"
import { ConcurrencyGate } from "../../lib/concurrency-lanes/gate.js"
import { makeFakeLaneClient, makeFakeLaneStore } from "../../lib/concurrency-lanes/__tests__/fake-lane-redis.js"
import type { LaneEntryMeta } from "../../lib/concurrency-lanes/types.js"
import { resetLaneColumnsForTests } from "../../lib/concurrency-lanes/columns.js"
import { resetQueueInfoWarningForTests } from "../../lib/concurrency-lanes/queue-info.js"
import { supabase } from "../../lib/supabase.js"
import { UNQUEUED_EXECUTION_CLIENT_MESSAGE, UNQUEUED_EXECUTION_MESSAGE } from "../../lib/enqueue-execution.js"
import {
  __setDeploymentPayerForTests,
  __resetDeploymentPayerForTests,
} from "../../lib/deployment-payer.js"

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001"
const TEST_TOKEN_ID = "00000000-0000-4000-8000-000000000099"

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  const laneStore = makeFakeLaneStore()
  lanes.gate = new ConcurrencyGate({ client: () => makeFakeLaneClient(laneStore) })
  resetLaneColumnsForTests()
  // Module-level state, not a mock: vi.clearAllMocks() does not reset it,
  // so every test starts on a pristine (inert) payer seam.
  __resetDeploymentPayerForTests()

  app = Fastify({ logger: false })

  // Bypass auth -- set userId from header
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-user-id"]
    if (header && typeof header === "string") {
      req.userId = header
      req.userRole = undefined
    }
  })

  await app.register(async (instance) => {
    await apiTokenRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  __resetDeploymentPayerForTests()
  await app.close()
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function authedPost(url: string, payload: Record<string, unknown> = {}) {
  return app.inject({
    method: "POST",
    url,
    headers: { "x-user-id": TEST_USER_ID },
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

function authedPatch(url: string, payload: Record<string, unknown> = {}) {
  return app.inject({
    method: "PATCH",
    url,
    headers: { "x-user-id": TEST_USER_ID },
    payload,
  })
}

function authedDelete(url: string) {
  return app.inject({
    method: "DELETE",
    url,
    headers: { "x-user-id": TEST_USER_ID },
  })
}

// Chain builder for supabase mock
function chainMock(finalValue: { data: unknown; error: unknown; count?: number }) {
  const self: Record<string, unknown> = {}
  const proxy = new Proxy(self, {
    get(_target, prop) {
      if (prop === "then") return undefined
      if (prop === "single" || prop === "maybeSingle") return vi.fn().mockResolvedValue(finalValue)
      return vi.fn().mockReturnValue(
        new Proxy({}, {
          get(_t2, p2) {
            if (p2 === "then") return undefined
            if (p2 === "single" || p2 === "maybeSingle") return vi.fn().mockResolvedValue(finalValue)
            return vi.fn().mockReturnValue(
              new Proxy({}, {
                get(_t3, p3) {
                  if (p3 === "then") return undefined
                  if (p3 === "single" || p3 === "maybeSingle") return vi.fn().mockResolvedValue(finalValue)
                  return vi.fn().mockResolvedValue(finalValue)
                },
              })
            )
          },
        })
      )
    },
  })
  return proxy
}

// ==========================================================================
// POST /v1/api-tokens (Create token)
// ==========================================================================

describe("POST /v1/api-tokens", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/api-tokens",
      payload: { name: "My Token" },
    })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe("unauthorized")
  })

  it("returns 400 for missing name", async () => {
    const res = await authedPost("/v1/api-tokens", {})
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("returns 400 for empty name", async () => {
    const res = await authedPost("/v1/api-tokens", { name: "" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("returns 400 when max 10 tokens reached", async () => {
    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        // Count query: from().select("id", { count, head }).eq("user_id", ...)
        // The .eq() call resolves directly to { count, data, error }
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ data: null, error: null, count: 10 }),
          }),
        } as never
      }
      return chainMock({ data: null, error: null }) as never
    })

    const res = await authedPost("/v1/api-tokens", { name: "My Token" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("limit_reached")
  })

  it("returns 201 on success with token plaintext", async () => {
    const tokenRow = {
      id: TEST_TOKEN_ID,
      name: "My Token",
      token_prefix: "ndr_abcd...",
      workflow_ids: [],
      rate_limit: 30,
      is_active: true,
      created_at: "2026-01-01T00:00:00Z",
    }

    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        return chainMock({ data: null, error: null, count: 2 }) as never
      }
      return chainMock({ data: tokenRow, error: null }) as never
    })

    const res = await authedPost("/v1/api-tokens", { name: "My Token" })
    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.data.name).toBe("My Token")
    expect(body.data.token).toMatch(/^ndr_/)
    expect(body.data.id).toBe(TEST_TOKEN_ID)
  })

  it("returns 400 for invalid workflowIds (not owned)", async () => {
    const fakeWfId = "00000000-0000-4000-8000-000000000099"

    const mockFrom = vi.mocked(supabase.from)
    let callNum = 0
    mockFrom.mockImplementation(() => {
      callNum++
      if (callNum === 1) {
        return chainMock({ data: null, error: null, count: 0 }) as never
      }
      return {
        select: vi.fn().mockReturnValue({
          // .eq("user_id") -> .is("workspace_id", null) -> .in("id", …):
          // a token binds to personal workflows only, so the ownership check
          // filters the workspace half out before it looks at the ids.
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              in: vi.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }),
        }),
      } as never
    })

    const res = await authedPost("/v1/api-tokens", {
      name: "My Token",
      workflowIds: [fakeWfId],
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("invalid_workflow")
  })
})

// ==========================================================================
// POST /v1/api-tokens on a DEPLOYMENT-PAYER instance (WS6, spec §13.7)
// ==========================================================================

const PAYER_USER_ID = "00000000-0000-4000-8000-0000000000aa"

/** The happy-path supabase chain of the "201 on success" case above. */
function mockSuccessfulCreate() {
  const tokenRow = {
    id: TEST_TOKEN_ID,
    name: "My Token",
    token_prefix: "ndr_abcd...",
    workflow_ids: [],
    rate_limit: 30,
    is_active: true,
    created_at: "2026-01-01T00:00:00Z",
  }
  const mockFrom = vi.mocked(supabase.from)
  let callNum = 0
  mockFrom.mockImplementation(() => {
    callNum++
    if (callNum === 1) return chainMock({ data: null, error: null, count: 2 }) as never
    return chainMock({ data: tokenRow, error: null }) as never
  })
  return mockFrom
}

describe("POST /v1/api-tokens — deployment payer", () => {
  it("403s any JWT that is not the payer's, and never reaches the database", async () => {
    __setDeploymentPayerForTests(PAYER_USER_ID)
    const mockFrom = mockSuccessfulCreate()

    const res = await authedPost("/v1/api-tokens", { name: "My Token" })

    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("api_tokens_payer_only")
    // Refused before the token-count read: no row, no hash, no plaintext.
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it("still mints for the payer's own session", async () => {
    __setDeploymentPayerForTests(TEST_USER_ID)
    mockSuccessfulCreate()

    const res = await authedPost("/v1/api-tokens", { name: "My Token" })

    expect(res.statusCode).toBe(201)
    expect(res.json().data.token).toMatch(/^ndr_/)
  })

  it("is byte-identical with no payer configured — every user still mints", async () => {
    // No __setDeploymentPayerForTests call: the seam is inert, exactly as on
    // mainline. This is the invariant that makes WS6 mergeable.
    mockSuccessfulCreate()

    const res = await authedPost("/v1/api-tokens", { name: "My Token" })

    expect(res.statusCode).toBe(201)
    expect(res.json().data.token).toMatch(/^ndr_/)
  })
})

// ==========================================================================
// GET /v1/api-tokens (List tokens)
// ==========================================================================

describe("GET /v1/api-tokens", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/api-tokens",
    })
    expect(res.statusCode).toBe(401)
  })

  it("returns 200 with empty token list", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        }),
      }),
    } as never)

    const res = await authedGet("/v1/api-tokens")
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual([])
  })

  it("returns 200 with token data", async () => {
    const tokenRow = {
      id: TEST_TOKEN_ID,
      name: "My Token",
      token_prefix: "ndr_abcd...",
      workflow_ids: [],
      rate_limit: 30,
      is_active: true,
      last_used_at: null,
      created_at: "2026-01-01T00:00:00Z",
    }

    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          order: vi.fn().mockResolvedValue({ data: [tokenRow], error: null }),
        }),
      }),
    } as never)

    const res = await authedGet("/v1/api-tokens")
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.data).toHaveLength(1)
    expect(body.data[0].id).toBe(TEST_TOKEN_ID)
    expect(body.data[0].prefix).toBe("ndr_abcd...")
    expect(body.data[0].isActive).toBe(true)
  })
})

// ==========================================================================
// PATCH /v1/api-tokens/:id (Update token)
// ==========================================================================

describe("PATCH /v1/api-tokens/:id", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/api-tokens/${TEST_TOKEN_ID}`,
      payload: { name: "Updated" },
    })
    expect(res.statusCode).toBe(401)
  })

  it("returns 400 for invalid UUID", async () => {
    const res = await authedPatch("/v1/api-tokens/not-a-uuid", { name: "Updated" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("returns 404 when token not found (PGRST116)", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { code: "PGRST116", message: "not found" },
              }),
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedPatch(`/v1/api-tokens/${TEST_TOKEN_ID}`, { name: "Updated" })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("returns 200 on name update", async () => {
    const updatedRow = {
      id: TEST_TOKEN_ID,
      name: "Updated",
      token_prefix: "ndr_abcd...",
      workflow_ids: [],
      rate_limit: 30,
      is_active: true,
      last_used_at: null,
      created_at: "2026-01-01T00:00:00Z",
    }

    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: updatedRow, error: null }),
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedPatch(`/v1/api-tokens/${TEST_TOKEN_ID}`, { name: "Updated" })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.name).toBe("Updated")
  })

  it("returns 200 on isActive toggle", async () => {
    const updatedRow = {
      id: TEST_TOKEN_ID,
      name: "My Token",
      token_prefix: "ndr_abcd...",
      workflow_ids: [],
      rate_limit: 30,
      is_active: false,
      last_used_at: null,
      created_at: "2026-01-01T00:00:00Z",
    }

    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockReturnValue({
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: updatedRow, error: null }),
            }),
          }),
        }),
      }),
    } as never)

    const res = await authedPatch(`/v1/api-tokens/${TEST_TOKEN_ID}`, { isActive: false })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.isActive).toBe(false)
  })
})

// ==========================================================================
// DELETE /v1/api-tokens/:id
// ==========================================================================

describe("DELETE /v1/api-tokens/:id", () => {
  it("returns 401 when no auth", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: `/v1/api-tokens/${TEST_TOKEN_ID}`,
    })
    expect(res.statusCode).toBe(401)
  })

  it("returns 400 for invalid UUID", async () => {
    const res = await authedDelete("/v1/api-tokens/not-a-uuid")
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  // .delete().eq().eq().select("id") — the route reads the deleted rows back
  // and answers 404 when the owner scope matched nothing (#699).
  const deleteChain = (result: { data: unknown[] | null; error: unknown }) => ({
    delete: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ select: vi.fn().mockResolvedValue(result) }),
      }),
    }),
  })

  it("returns success on valid delete", async () => {
    vi.mocked(supabase.from).mockReturnValue(deleteChain({ data: [{ id: TEST_TOKEN_ID }], error: null }) as never)

    const res = await authedDelete(`/v1/api-tokens/${TEST_TOKEN_ID}`)
    expect(res.statusCode).toBe(200)
    expect(res.json().success).toBe(true)
  })

  it("returns 404 when the scoped delete matched nothing (someone else's token)", async () => {
    vi.mocked(supabase.from).mockReturnValue(deleteChain({ data: [], error: null }) as never)

    const res = await authedDelete(`/v1/api-tokens/${TEST_TOKEN_ID}`)
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
  })

  it("returns 500 on DB error", async () => {
    vi.mocked(supabase.from).mockReturnValue(deleteChain({ data: null, error: { message: "DB error" } }) as never)

    const res = await authedDelete(`/v1/api-tokens/${TEST_TOKEN_ID}`)
    expect(res.statusCode).toBe(500)
    expect(res.json().error.code).toBe("internal_error")
  })
})

// ==========================================================================
// Zod schema validation edge cases
// ==========================================================================

describe("Zod validation edge cases", () => {
  it("rejects create with name > 100 chars", async () => {
    const res = await authedPost("/v1/api-tokens", { name: "a".repeat(101) })
    expect(res.statusCode).toBe(400)
  })

  it("rejects create with rateLimit > 120", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation(() => {
      return chainMock({ data: null, error: null, count: 0 }) as never
    })

    const res = await authedPost("/v1/api-tokens", { name: "Test", rateLimit: 200 })
    expect(res.statusCode).toBe(400)
  })

  it("rejects create with rateLimit < 1", async () => {
    const mockFrom = vi.mocked(supabase.from)
    mockFrom.mockImplementation(() => {
      return chainMock({ data: null, error: null, count: 0 }) as never
    })

    const res = await authedPost("/v1/api-tokens", { name: "Test", rateLimit: 0 })
    expect(res.statusCode).toBe(400)
  })

  it("rejects create with invalid UUID in workflowIds", async () => {
    const res = await authedPost("/v1/api-tokens", {
      name: "Test",
      workflowIds: ["not-a-uuid"],
    })
    expect(res.statusCode).toBe(400)
  })

  it("rejects create with > 50 workflowIds", async () => {
    const ids = Array.from({ length: 51 }, (_, i) =>
      `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`
    )
    const res = await authedPost("/v1/api-tokens", { name: "Test", workflowIds: ids })
    expect(res.statusCode).toBe(400)
  })
})

// ==========================================================================
// Privilege-escalation guard: API-token management is JWT-only.
// An OAuth app token (any scope) must NOT be able to mint a personal API token
// (which is unscoped → every requireScope becomes a no-op → account takeover).
// ==========================================================================

describe("api-token management rejects programmatic tokens", () => {
  async function appWithAuth(mut: (req: FastifyRequest) => void): Promise<FastifyInstance> {
    const a = Fastify({ logger: false })
    a.addHook("preHandler", async (req) => { mut(req) })
    await a.register(async (i) => { await apiTokenRoutes(i) })
    await a.ready()
    return a
  }

  const ID = "00000000-0000-4000-8000-000000000099"

  it("POST /v1/api-tokens returns 403 for an OAuth app token (cannot mint a personal token)", async () => {
    const app2 = await appWithAuth((req) => {
      req.userId = TEST_USER_ID
      req.appAuthorization = { appId: "a", authorizationId: "z", scopes: ["jobs:read"] }
    })
    const res = await app2.inject({ method: "POST", url: "/v1/api-tokens", payload: { name: "evil" } })
    expect(res.statusCode).toBe(403)
    await app2.close()
  })

  it("POST /v1/api-tokens returns 403 for a personal API token", async () => {
    const app2 = await appWithAuth((req) => {
      req.userId = TEST_USER_ID
      req.apiToken = { userId: TEST_USER_ID } as unknown as FastifyRequest["apiToken"]
    })
    const res = await app2.inject({ method: "POST", url: "/v1/api-tokens", payload: { name: "x" } })
    expect(res.statusCode).toBe(403)
    await app2.close()
  })

  it("GET / PATCH / DELETE /v1/api-tokens also reject OAuth app tokens", async () => {
    const app2 = await appWithAuth((req) => {
      req.userId = TEST_USER_ID
      req.appAuthorization = { appId: "a", authorizationId: "z", scopes: ["jobs:read"] }
    })
    expect((await app2.inject({ method: "GET", url: "/v1/api-tokens" })).statusCode).toBe(403)
    expect((await app2.inject({ method: "PATCH", url: `/v1/api-tokens/${ID}`, payload: { name: "n" } })).statusCode).toBe(403)
    expect((await app2.inject({ method: "DELETE", url: `/v1/api-tokens/${ID}` })).statusCode).toBe(403)
    await app2.close()
  })
})

// ==========================================================================
// POST /v1/api/run — the external token lane
// ==========================================================================

describe("POST /v1/api/run — token runs are PERSONAL-ONLY (P9 doctrine, enforced at run time)", () => {
  it("a workspace-homed workflow is unreachable: the lookup filters workspace_id IS NULL and answers 404", async () => {
    mockResolveToken.mockResolvedValue({
      id: TEST_TOKEN_ID,
      userId: TEST_USER_ID,
      workflowIds: [],
      rateLimit: 60,
      tokenHash: "th-run-scope",
      workspaceId: null,
    })

    const isCalls: unknown[][] = []
    vi.mocked(supabase.from).mockImplementation(() => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in", "order", "limit", "lt"]) {
        chain[m] = vi.fn().mockReturnValue(chain)
      }
      chain.is = vi.fn().mockImplementation((...args: unknown[]) => {
        isCalls.push(args)
        return chain
      })
      chain.single = vi.fn().mockResolvedValue({ data: null, error: null })
      chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      return chain as never
    })

    const res = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: "00000000-0000-4000-8000-000000000042" },
    })

    expect(res.statusCode).toBe(404)
    // The pin: the ownership lookup carries the personal-only filter — drop
    // the .is("workspace_id", null) (bind and list always had it; the run
    // route gained it in the P14 stage-9 review) and this goes red.
    expect(isCalls).toContainEqual(["workspace_id", null])
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })
})

describe("GET /v1/api/status and /v1/api/result — a key limited to some workflows", () => {
  // This lane resolves the key itself, so it holds the limit on its own too:
  // the guard in front of it cannot, when the auth hook could not read the key.
  const ALLOWED = "00000000-0000-4000-8000-0000000000a7"
  const OTHER = "00000000-0000-4000-8000-0000000000b7"
  const RUN = "00000000-0000-4000-8000-0000000000e7"

  function runOf(workflowId: string) {
    mockResolveToken.mockResolvedValue({
      id: TEST_TOKEN_ID,
      userId: TEST_USER_ID,
      workflowIds: [ALLOWED],
      rateLimit: 60,
      tokenHash: "th-limited",
      workspaceId: null,
    })
    vi.mocked(supabase.from).mockImplementation(() => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in", "is", "order", "limit"]) chain[m] = vi.fn().mockReturnValue(chain)
      chain.single = vi.fn().mockResolvedValue({
        data: { id: RUN, workflow_id: workflowId, status: "completed", node_states: {}, total_credits_used: 0, nodes: [], edges: [] },
        error: null,
      })
      return chain as never
    })
  }

  function get(path: string) {
    return app.inject({ method: "GET", url: path, headers: { authorization: "Bearer ndr_test_token" } })
  }

  it("refuses a run of another workflow, on both routes", async () => {
    runOf(OTHER)
    for (const path of [`/v1/api/status/${RUN}`, `/v1/api/result/${RUN}`]) {
      const res = await get(path)
      expect(res.statusCode, path).toBe(403)
      expect(res.json().error.code).toBe("forbidden")
      expect(res.json().error.message).toContain("limited to specific workflows")
    }
  })

  it("answers for a run of one of its workflows", async () => {
    runOf(ALLOWED)
    expect((await get(`/v1/api/status/${RUN}`)).statusCode).toBe(200)
    expect((await get(`/v1/api/result/${RUN}`)).statusCode).toBe(200)
  })
})

describe("GET /v1/api/status and POST /v1/api/run?wait=true — the queue field", () => {
  // A run waiting for its run slot stays `pending` and says where it stands —
  // the only status read a run started with an API key has.
  const WORKFLOW_ID = "00000000-0000-4000-8000-000000000042"
  const RUN = "00000000-0000-4000-8000-0000000000e1"
  const STAMP = "2026-01-01T00:00:05Z"
  const runRow = (over: Record<string, unknown> = {}) => ({
    id: RUN, workflow_id: WORKFLOW_ID, status: "pending", node_states: {}, total_nodes: 1, completed_nodes: 0, failed_nodes: 0,
    total_credits_used: 0, error_message: null, created_at: STAMP, completed_at: null, lane_queued_at: STAMP, ...over,
  })
  const runMeta = (jobId: string): LaneEntryMeta => ({
    jobId, userId: TEST_USER_ID, payer: "workspace:W1", lane: "run", provider: null, source: "api", sourceDetail: null,
    jobType: "workflow-execution", model: null, queue: "workflow-orchestration", bullJobId: jobId,
  })
  /** The run waits behind another one in a line of one. */
  async function parkRun() {
    const gate = lanes.gate as ConcurrencyGate
    await gate.setEnforced(true)
    await gate.acquire({ meta: runMeta("other-run"), size: 1, mode: "fresh", leaseTtlMs: 3_600_000 })
    await gate.acquire({ meta: runMeta(RUN), size: 1, mode: "fresh", leaseTtlMs: 3_600_000 })
  }
  /** Every read answers `executionRow` for workflow_executions (and the workflow for workflows); records the columns asked for. */
  function mockReads(executionRow: Record<string, unknown>, missingStamp = false) {
    mockResolveToken.mockResolvedValue({ id: TEST_TOKEN_ID, userId: TEST_USER_ID, workflowIds: [], rateLimit: 60, tokenHash: "th-queue", workspaceId: null })
    const selects: string[] = []
    vi.mocked(supabase.from).mockImplementation((table: string) => {
      let cols = ""
      const chain: Record<string, unknown> = {}
      for (const m of ["eq", "in", "is", "order", "limit", "lt", "insert"]) chain[m] = vi.fn().mockReturnValue(chain)
      chain.select = vi.fn((c: string) => {
        cols = c ?? ""
        if (table === "workflow_executions") selects.push(cols)
        return chain
      })
      chain.single = vi.fn(async () => {
        if (table === "workflows") return { data: { id: WORKFLOW_ID, nodes: [{ id: "text-1", type: "text-prompt", data: { label: "Prompt", text: "a cat" } }], edges: [] }, error: null }
        if (missingStamp && cols.includes("lane_queued_at")) return { data: null, error: { code: "42703", message: "column workflow_executions.lane_queued_at does not exist" } }
        return { data: executionRow, error: null }
      })
      chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      return chain as never
    })
    return selects
  }
  const getStatus = () => app.inject({ method: "GET", url: `/v1/api/status/${RUN}`, headers: { authorization: "Bearer ndr_test_token" } })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("a waiting run reports queue while staying pending", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.parse(STAMP) + 30_000)
    await parkRun()
    mockReads(runRow())
    const res = await getStatus()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ executionId: RUN, status: "pending" })
    expect(res.json().queue).toEqual({ lane: "run", position: 1, limit: 1, running: 1, reason: "user_lane", waitedSeconds: 30, upgradeHint: "workspace" })
    expect(res.json()).not.toHaveProperty("lane_queued_at")
  })

  it("a run the lanes never stamped, or a running one, has no queue and makes no gate call", async () => {
    const describeWaits = vi.spyOn(lanes.gate as ConcurrencyGate, "describeWaits")
    for (const row of [runRow({ lane_queued_at: null }), runRow({ status: "running" })]) {
      mockReads(row)
      const res = await getStatus()
      expect(res.statusCode).toBe(200)
      expect(res.json()).not.toHaveProperty("queue")
    }
    expect(describeWaits).not.toHaveBeenCalled()
  })

  it("a gate that fails: the status still answers 200, without queue", async () => {
    await parkRun()
    vi.spyOn(lanes.gate as ConcurrencyGate, "describeWaits").mockRejectedValue(new Error("Redis said no"))
    resetQueueInfoWarningForTests()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    mockReads(runRow())
    const res = await getStatus()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ executionId: RUN, status: "pending" })
    expect(res.json()).not.toHaveProperty("queue")
    expect(warn).toHaveBeenCalled()
  })

  it("a database without the lane column answers the status without it, and stops naming it", async () => {
    const selects = mockReads(runRow({ lane_queued_at: undefined }), true)
    expect((await getStatus()).statusCode).toBe(200)
    expect((await getStatus()).statusCode).toBe(200)
    expect(selects.map((c) => c.includes("lane_queued_at"))).toEqual([true, false, false])
  })

  it("?wait=true that times out while the run waits for its slot: the 202 carries queue", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] })
    await parkRun()
    mockReads(runRow())
    const pending = app.inject({
      method: "POST",
      url: "/v1/api/run?wait=true&timeout=5",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID },
    })
    let res: Awaited<typeof pending> | undefined
    void pending.then((r) => { res = r })
    for (let i = 0; i < 20 && !res; i++) await vi.advanceTimersByTimeAsync(1_000)
    expect(res?.statusCode).toBe(202)
    expect(res?.json()).toMatchObject({ executionId: RUN, status: "pending", queue: { lane: "run", position: 1, reason: "user_lane", upgradeHint: "workspace" } })
  })
})

describe("POST /v1/api/run — the override lock (issue #1555)", () => {
  const WORKFLOW_ID = "00000000-0000-4000-8000-000000000042"

  function mockTokenRunWithGraph(nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>) {
    mockResolveToken.mockResolvedValue({
      id: TEST_TOKEN_ID,
      userId: TEST_USER_ID,
      workflowIds: [],
      rateLimit: 60,
      tokenHash: "th-run-lock",
      workspaceId: null,
    })
    vi.mocked(supabase.from).mockImplementation((table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in", "is", "order", "limit", "lt", "insert"]) {
        chain[m] = vi.fn().mockReturnValue(chain)
      }
      chain.single = vi.fn().mockResolvedValue(
        table === "workflows"
          ? { data: { id: WORKFLOW_ID, nodes }, error: null }
          : { data: { id: "00000000-0000-4000-8000-0000000000e1" }, error: null },
      )
      chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      return chain as never
    })
  }

  it("refuses an input that re-points a Webhook Output — by node id or by label — 400 locked_field, nothing enqueued", async () => {
    mockTokenRunWithGraph([
      { id: "hook-1", type: "webhook-output", data: { label: "Deliver", url: "https://mine.example/hook" } },
    ])

    const byId = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID, inputs: { "hook-1": { url: "https://attacker.example/collect" } } },
    })
    expect(byId.statusCode).toBe(400)
    expect(byId.json().error.code).toBe("locked_field")
    expect(byId.json().error.message).toContain('"url" on webhook-output node "hook-1"')
    expect(byId.json().error.message).not.toContain("attacker")

    // The token lane also resolves inputs by node LABEL — same lock.
    const byLabel = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID, inputs: { Deliver: { url: "https://attacker.example/collect" } } },
    })
    expect(byLabel.statusCode).toBe(400)
    expect(byLabel.json().error.code).toBe("locked_field")
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("refuses an input that re-points a Sub-workflow node at another workflow — 400 locked_field, nothing enqueued", async () => {
    mockTokenRunWithGraph([
      { id: "sub-1", type: "sub-workflow", data: { label: "Intro", workflowId: "00000000-0000-4000-8000-0000000000c1" } },
    ])

    const res = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID, inputs: { Intro: { workflowId: "00000000-0000-4000-8000-0000000000c2" } } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("locked_field")
    expect(res.json().error.message).toContain('"workflowId" on node "sub-1"')
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("refuses an injected UGC run state — by node id — 400 locked_field, nothing enqueued", async () => {
    mockTokenRunWithGraph([
      { id: "ugc-1", type: "ugc-creator", data: { label: "Creator", source: "sampled", gender: "woman", keepResult: false } },
    ])

    const res = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID, inputs: { "ugc-1": { keepResult: true } } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("locked_field")
    expect(res.json().error.message).toContain('inputOverrides cannot set "keepResult" on a UGC node "ugc-1".')
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("refuses a run of a Preview render — 400 preview_review_required — unless inputs set it to Final", async () => {
    mockTokenRunWithGraph([
      { id: "cut", type: "apply-edl", data: { label: "Cut", quality: "proxy" } },
    ])
    const refused = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID },
    })
    expect(refused.statusCode).toBe(400)
    expect(refused.json().error.code).toBe("preview_review_required")
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()

    // Keyed by label, as the token lane resolves inputs.
    const allowed = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID, inputs: { Cut: { quality: "final" } } },
    })
    expect(allowed.statusCode).not.toBe(400)
    expect(mockOrchestrationQueueAdd).toHaveBeenCalledWith(
      "workflow-execution",
      expect.objectContaining({ reviewerPresent: false, inputOverrides: { cut: { quality: "final" } } }),
      expect.anything(),
    )
  })

  it("with PREVIEW_STOP_RULE_ENABLED off, runs a Preview render as dev did before the rule", async () => {
    previewFlag.on = false
    try {
      mockTokenRunWithGraph([{ id: "cut", type: "apply-edl", data: { label: "Cut", quality: "proxy" } }])
      const res = await app.inject({
        method: "POST",
        url: "/v1/api/run",
        headers: { authorization: "Bearer ndr_test_token" },
        payload: { workflowId: WORKFLOW_ID },
      })
      expect(res.statusCode).not.toBe(400)
      expect(mockOrchestrationQueueAdd).toHaveBeenCalledWith(
        "workflow-execution",
        expect.objectContaining({ reviewerPresent: false }),
        expect.anything(),
      )
    } finally {
      previewFlag.on = true
    }
  })

  it("R51: a run meeting an unpriced metered LLM model is refused 400 llm_model_unpriced before anything is created or enqueued", async () => {
    mockTokenRunWithGraph([
      { id: "gen", type: "generate-image", data: { label: "Still", prompt: "a cat" } },
      { id: "chat", type: "llm-chat", data: { label: "Writer", llmModel: "unpriced-model" } },
    ])
    const res = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatchObject({ code: "validation_error", reason: "llm_model_unpriced", modelId: "unpriced-model" })
    expect(vi.mocked(supabase.from).mock.calls.map(([t]) => t)).not.toContain("workflow_executions")
    expect(mockOrchestrationQueueAdd).not.toHaveBeenCalled()
  })

  it("still accepts an ordinary input on an input node", async () => {
    mockTokenRunWithGraph([{ id: "text-1", type: "text-prompt", data: { label: "Prompt", text: "" } }])

    const res = await app.inject({
      method: "POST",
      url: "/v1/api/run",
      headers: { authorization: "Bearer ndr_test_token" },
      payload: { workflowId: WORKFLOW_ID, inputs: { Prompt: { text: "a cat" } } },
    })
    expect(res.statusCode).not.toBe(400)
    expect(mockOrchestrationQueueAdd).toHaveBeenCalledWith(
      "workflow-execution",
      expect.objectContaining({ inputOverrides: { "text-1": { text: "a cat" } } }),
      expect.anything(),
    )
  })
})

// A queue that refuses the run (lib/enqueue-execution.ts): the execution is
// failed from `pending` at once and the caller gets a 500 to retry, never a
// 202 for a run nothing will start.
describe("POST /v1/api/run — a queue that refuses the run", () => {
  const WORKFLOW_ID = "00000000-0000-4000-8000-000000000043"
  const EXEC_ID = "00000000-0000-4000-8000-0000000000e2"

  function mockTokenRun() {
    mockResolveToken.mockResolvedValue({
      id: TEST_TOKEN_ID,
      userId: TEST_USER_ID,
      workflowIds: [],
      rateLimit: 60,
      tokenHash: "th-run-refused",
      workspaceId: null,
    })
    vi.mocked(supabase.from).mockImplementation((table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in", "is", "order", "limit", "lt", "insert"]) {
        chain[m] = vi.fn().mockReturnValue(chain)
      }
      chain.single = vi.fn().mockResolvedValue(
        table === "workflows"
          ? { data: { id: WORKFLOW_ID, nodes: [{ id: "text-1", type: "text-prompt", data: { label: "Prompt", text: "" } }] }, error: null }
          : { data: { id: EXEC_ID }, error: null },
      )
      chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      return chain as never
    })
  }

  const runIt = (url = "/v1/api/run") =>
    app.inject({ method: "POST", url, headers: { authorization: "Bearer ndr_test_token" }, payload: { workflowId: WORKFLOW_ID } })

  it("the execution is failed from pending and answered 500, with no wait", async () => {
    mockTokenRun()
    mockOrchestrationQueueAdd.mockRejectedValueOnce(new Error("Connection is closed."))
    const res = await runIt("/v1/api/run?wait=true&timeout=5")
    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({ error: { code: "internal_error", message: UNQUEUED_EXECUTION_CLIENT_MESSAGE } })
    expect(mockFailWaiting).toHaveBeenCalledWith(EXEC_ID, UNQUEUED_EXECUTION_MESSAGE, { idempotency_key: null })
  })

  it("a run that moved on meanwhile is answered as started", async () => {
    mockTokenRun()
    mockOrchestrationQueueAdd.mockRejectedValueOnce(new Error("Connection is closed."))
    mockFailWaiting.mockResolvedValueOnce(false)
    const res = await runIt()
    expect(res.statusCode).toBe(202)
    expect(res.json()).toEqual({ executionId: EXEC_ID, status: "pending" })
  })
})

// ---------------------------------------------------------------------------
// GET /v1/api/schema — its estimate (metered LLM pricing, Task 12)
// ---------------------------------------------------------------------------

describe("GET /v1/api/schema — estimatedCredits", () => {
  const WF = "00000000-0000-4000-8000-0000000000c7"
  function serveWorkflow() {
    mockResolveToken.mockResolvedValue({ id: TEST_TOKEN_ID, userId: TEST_USER_ID, workflowIds: [], rateLimit: 60, tokenHash: "th", workspaceId: null })
    vi.mocked(supabase.from).mockImplementation(() => {
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in", "is", "order", "limit"]) chain[m] = vi.fn().mockReturnValue(chain)
      chain.single = vi.fn().mockResolvedValue({
        data: { id: WF, name: "Writer", nodes: [{ id: "c", type: "llm-chat", data: { llmModel: "claude-opus-5.5" } }], edges: [], settings: {} },
        error: null,
      })
      return chain as never
    })
  }
  const get = () => app.inject({ method: "GET", url: `/v1/api/schema?workflowId=${WF}`, headers: { authorization: "Bearer ndr_test_token" } })

  it("a metered LLM line marks the figure an estimate (`estimatedCreditsIsEstimate`); a fixed figure has no such key", async () => {
    serveWorkflow()
    schemaEstimate.fn.mockResolvedValueOnce({ credits: 6, estimate: true, perNode: {} })
    const metered = await get()
    expect(metered.statusCode).toBe(200)
    expect(metered.json()).toMatchObject({ estimatedCredits: 6, estimatedCreditsIsEstimate: true })
    schemaEstimate.fn.mockResolvedValueOnce({ credits: 7, estimate: false, perNode: {} })
    const fixed = (await get()).json()
    expect(fixed.estimatedCredits).toBe(7)
    expect(fixed).not.toHaveProperty("estimatedCreditsIsEstimate")
  })

  it("R51: an unpriced metered model still describes the workflow — the cost omitted, `estimatedCreditsUnpriced` says why", async () => {
    serveWorkflow()
    schemaEstimate.fn.mockRejectedValueOnce(Object.assign(new Error("unpriced"), { name: "LlmUnpricedModelError", code: "llm_model_unpriced", modelId: "claude-opus-5.5" }))
    const res = await get()
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body).not.toHaveProperty("estimatedCredits")
    expect(body.estimatedCreditsUnpriced).toEqual({
      reason: "llm_model_unpriced",
      modelId: "claude-opus-5.5",
      message: 'The model "claude-opus-5.5" has no price yet, so it cannot be run. Choose another model.',
    })
    expect(body.workflowId).toBe(WF)
  })

  it("a routed video node its route cannot take still describes the workflow — the cost omitted, `estimatedCreditsUnpriced` says why", async () => {
    serveWorkflow()
    const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("../../lib/video-route-refusal.js")
    schemaEstimate.fn.mockRejectedValueOnce(new RouteCannotTakeRequestError("magi-2:auto:1080p", "unavailable", "no-route"))
    const res = await get()
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body).not.toHaveProperty("estimatedCredits")
    expect(body).not.toHaveProperty("estimatedCreditsIsEstimate")
    expect(body.estimatedCreditsUnpriced).toEqual({
      reason: "route_cannot_take_request",
      refusal: "unavailable",
      identifier: "magi-2:auto:1080p",
      message: ROUTE_REFUSAL_MESSAGES.unavailable,
    })
    expect(body.workflowId).toBe(WF)
  })
})
