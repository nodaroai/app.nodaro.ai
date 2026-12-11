/**
 * The API key's run reads (`GET /v1/api/status/:execId`, `GET
 * /v1/api/result/:execId`) on a deployment that hides its provider details
 * (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): the run's failure line
 * names no provider. With the variable unset, it reads as saved.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const { mockResolveToken } = vi.hoisted(() => ({ mockResolveToken: vi.fn() }))

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn(), auth: { getUser: vi.fn() } } }))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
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

vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/orchestration-queue.js", () => ({ orchestrationQueue: { add: vi.fn() } }))
vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))
vi.mock("@/ee/billing/credits.js", () => ({
  unpricedMeteredLlmOfRun: () => null,
  estimateWorkflowCredits: vi.fn().mockReturnValue(10),
  estimateWorkflowCreditsDetailed: vi.fn(),
  CreditsService: { getModelCreditCost: vi.fn().mockResolvedValue(5) },
}))
vi.mock("@/lib/concurrency-lanes/instance.js", () => ({ concurrencyGate: () => null }))

import { apiTokenRoutes } from "../api-tokens.js"
import { supabase } from "../../lib/supabase.js"

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001"
const WORKFLOW_ID = "00000000-0000-4000-8000-000000000042"
const RUN = "00000000-0000-4000-8000-0000000000e1"

const RUN_ERROR = "KIE task failed: timeout"
const RUN_ERROR_SHOWN = "The provider task failed: timeout"

const failedRun = () => ({
  id: RUN,
  workflow_id: WORKFLOW_ID,
  status: "failed",
  node_states: { "text-1": { status: "failed", error: RUN_ERROR } },
  total_nodes: 1,
  completed_nodes: 0,
  failed_nodes: 1,
  total_credits_used: 0,
  error_message: RUN_ERROR,
  created_at: "2026-01-01T00:00:00Z",
  completed_at: "2026-01-01T00:00:09Z",
  lane_queued_at: null,
})

/** Every read answers the failed run (workflow_executions) and its workflow (workflows). */
function mockReads() {
  mockResolveToken.mockResolvedValue({ id: "tok", userId: TEST_USER_ID, workflowIds: [], rateLimit: 60, tokenHash: "th-hidden", workspaceId: null })
  vi.mocked(supabase.from).mockImplementation((table: string) => {
    const chain: Record<string, unknown> = {}
    for (const m of ["select", "eq", "in", "is", "order", "limit", "lt"]) chain[m] = vi.fn().mockReturnValue(chain)
    chain.single = vi.fn(async () =>
      table === "workflows"
        ? { data: { id: WORKFLOW_ID, nodes: [{ id: "text-1", type: "text-prompt", data: { label: "Prompt", text: "a cat" } }], edges: [] }, error: null }
        : { data: failedRun(), error: null },
    )
    chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    return chain as never
  })
}

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
  app = Fastify({ logger: false })
  await app.register(async (instance) => {
    await apiTokenRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await app.close()
})

const get = (path: string) => app.inject({ method: "GET", url: path, headers: { authorization: "Bearer ndr_test_token" } })

describe.each([
  ["GET /v1/api/status/:execId", `/v1/api/status/${RUN}`],
  ["GET /v1/api/result/:execId", `/v1/api/result/${RUN}`],
])("%s", (_name, path) => {
  it("unset: the run's failure line as saved", async () => {
    mockReads()
    const res = await get(path)
    expect(res.statusCode).toBe(200)
    expect(res.json().errorMessage).toBe(RUN_ERROR)
  })

  it("hidden: the run's failure line names no provider", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    mockReads()
    const res = await get(path)
    expect(res.statusCode).toBe(200)
    expect(res.json().errorMessage).toBe(RUN_ERROR_SHOWN)
    expect(res.body).not.toMatch(/\bkie\b/i)
  })
})
