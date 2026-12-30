/**
 * `GET /v1/app/:slug/runs/:runId` — a published app's run, as its runner reads
 * it — on a deployment that hides its provider details
 * (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): the run's failure
 * sentence and its nodes' errors name no provider. With the variable unset the
 * run reads as it did.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn(),
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-123" } }, error: null }) },
  },
}))

vi.mock("@/lib/config.js", () => ({
  config: {
    EDITION: "cloud",
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test",
  },
  llmMeteredPricing: () => true,
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

vi.mock("@/lib/admin-check.js", () => ({
  warmAdminCache: vi.fn(),
  checkIsAdmin: vi.fn().mockResolvedValue(false),
}))

vi.mock("@/lib/orchestration-queue.js", () => ({
  orchestrationQueue: { add: vi.fn().mockResolvedValue({}) },
}))

vi.mock("@/lib/app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))

vi.mock("@/lib/private-plugins/edit-plan-per-minute.js", () => ({
  editPlanPerMinuteActive: async () => false,
}))

import { appRunnerRoutes, invalidateAppCache } from "../app-runner.js"
import { supabase } from "../../lib/supabase.js"

const USER_ID = "00000000-0000-4000-8000-000000000001"
const APP_ID = "00000000-0000-4000-8000-000000000010"
const WORKFLOW_ID = "00000000-0000-4000-8000-000000000020"
const EXECUTION_ID = "00000000-0000-4000-8000-000000000030"
const RUN_ID = "00000000-0000-4000-8000-000000000040"
const SLUG = "my-cool-app"
const NAMES = /\b(?:kie|replicate|fal)\b/i

/** The runner's failed run: its sentence and its failed node's error name providers; the node carries the provider's words. */
const runRow = () => ({
  id: RUN_ID,
  app_id: APP_ID,
  runner_id: USER_ID,
  execution_id: EXECUTION_ID,
  created_at: "2026-01-01T12:00:00Z",
  published_apps: { version: 1, workflow_id: WORKFLOW_ID },
  workflow_executions: {
    id: EXECUTION_ID,
    user_id: USER_ID,
    workflow_id: WORKFLOW_ID,
    status: "failed",
    node_states: {
      n1: { status: "failed", error: "Replicate prediction failed", errorDetail: "replicate.delivery returned 503", jobId: "j1" },
      n2: {
        status: "completed",
        output: { imageUrl: "https://cdn.example/x.png", listResults: ["https://cdn.example/x.png"], listResultTasks: [{ kieTaskId: "task-9", fallbackUsed: true }] },
        jobId: "j2",
      },
    },
    total_nodes: 2,
    completed_nodes: 1,
    failed_nodes: 1,
    total_credits_used: 5,
    error_message: "KIE task failed on 1 node",
    completed_at: "2026-01-01T12:05:00Z",
  },
})

/** Every read, whatever its table and chain, answers `value`. */
function createChainMock(value: unknown) {
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(_target, prop) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve(value)
      return () => new Proxy({}, handler)
    },
  }
  return new Proxy({}, handler)
}

const ORIGINAL_HIDE = process.env.HIDE_PROVIDER_DETAILS
let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  delete process.env.HIDE_PROVIDER_DETAILS
  invalidateAppCache(SLUG)
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const header = req.headers["x-user-id"]
    if (typeof header === "string") req.userId = header
  })
  await app.register(async (instance) => {
    await appRunnerRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  if (ORIGINAL_HIDE === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL_HIDE
})

type Execution = { errorMessage: string | null; nodeStates: Record<string, Record<string, unknown>> }

async function readRun(): Promise<{ execution: Execution; finalExecution: unknown; raw: string }> {
  vi.mocked(supabase.from).mockImplementation(() => createChainMock({ data: runRow(), error: null }) as never)
  const res = await app.inject({ method: "GET", url: `/v1/app/${SLUG}/runs/${RUN_ID}`, headers: { "x-user-id": USER_ID } })
  expect(res.statusCode).toBe(200)
  const body = res.json() as { execution: Execution; finalExecution: unknown }
  return { ...body, raw: res.body }
}

describe("GET /v1/app/:slug/runs/:runId — where the deployment hides its provider details", () => {
  it("unset: the run's sentence and its node's error as saved (the words, never the runner's, as before)", async () => {
    const { execution, finalExecution } = await readRun()
    expect(execution.errorMessage).toBe("KIE task failed on 1 node")
    expect(execution.nodeStates.n1).toEqual({ status: "failed", error: "Replicate prediction failed", jobId: "j1" })
    expect(execution.nodeStates.n2).toEqual(runRow().workflow_executions.node_states.n2)
    expect(finalExecution).toBeNull()
  })

  it("hidden: no provider named in the run's sentence or its node's error", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const { execution, raw } = await readRun()
    expect(execution.errorMessage).toBe("The provider task failed on 1 node")
    expect(execution.nodeStates.n1).toEqual({ status: "failed", error: "The provider prediction failed", jobId: "j1" })
    // It ran once for each row of a list: each result's task under its public name.
    expect(execution.nodeStates.n2).toEqual({
      status: "completed",
      output: { imageUrl: "https://cdn.example/x.png", listResults: ["https://cdn.example/x.png"], listResultTasks: [{ providerTaskId: "task-9" }] },
      jobId: "j2",
    })
    expect(raw).not.toMatch(NAMES)
  })
})
