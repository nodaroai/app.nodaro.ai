/**
 * `GET /v1/present/:token/status/:execId` — a shared workflow viewer's own run,
 * polled — on a deployment that hides its provider details
 * (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): the run's failure
 * sentence and its nodes' errors name no provider and the provider's own words
 * are withheld, for every viewer, admins included, in an answer whose keys are
 * in the same order. With the variable unset the answer is byte for byte what
 * it was.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: vi.fn() },
}))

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

vi.mock("@/lib/orchestration-queue.js", () => ({
  orchestrationQueue: { add: vi.fn() },
}))

vi.mock("@/ee/billing/credits.js", () => ({
  unpricedMeteredLlmOfRun: () => null,
  estimateWorkflowCredits: vi.fn().mockResolvedValue(0),
  estimateWorkflowCreditsDetailed: vi.fn().mockResolvedValue({ credits: 0, estimate: false, perNode: {} }),
}))

import { executionOutcome } from "@nodaro/shared/workflow"
import { presentationRoutes } from "../presentation.js"
import { supabase } from "../../lib/supabase.js"
import { __resetSurfaceProfileCacheForTests } from "../../lib/surface-profile.js"

const VIEWER_ID = "00000000-0000-4000-8000-000000000002"
const WORKFLOW_ID = "00000000-0000-4000-8000-000000000020"
const EXEC_ID = "00000000-0000-4000-8000-000000000060"
const TOKEN = "share-token-abc"
const NAMES = /\b(?:kie|replicate|fal)\b/i

const failedNode = () => ({ status: "failed", error: "KIE task failed: timeout", errorDetail: "replicate.delivery returned 503", jobId: "j1" })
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

/** The viewer's run as the answer carries it (the route's columns, in its select's order). */
const executionRow = (status: "failed" | "completed" = "failed") => ({
  id: EXEC_ID,
  status,
  node_states: { n1: failedNode(), n2: completed() },
  total_nodes: 2,
  completed_nodes: 1,
  failed_nodes: 1,
  total_credits_used: 5,
  error_message: status === "failed" ? "Replicate prediction failed on 1 node" : null,
  completed_at: "2026-01-01T00:05:00Z",
})

/** The run as the route reads it (its `workflow_id` last), and its workflow, created by the viewer. */
function mockRun(status: "failed" | "completed") {
  vi.mocked(supabase.from).mockImplementation((table: string) => {
    const answer =
      table === "workflow_executions"
        ? { data: { ...executionRow(status), workflow_id: WORKFLOW_ID }, error: null }
        : table === "workflows"
          ? { data: { user_id: VIEWER_ID }, error: null }
          : { data: null, error: null }
    const chain: Record<string, unknown> = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      single: vi.fn().mockResolvedValue(answer),
      maybeSingle: vi.fn().mockResolvedValue(answer),
    }
    return chain as never
  })
}

const ORIGINAL_HIDE = process.env.HIDE_PROVIDER_DETAILS
const prevProfile = process.env.NODARO_SURFACE_PROFILE

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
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
    await presentationRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  if (ORIGINAL_HIDE === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL_HIDE
  if (prevProfile === undefined) delete process.env.NODARO_SURFACE_PROFILE
  else process.env.NODARO_SURFACE_PROFILE = prevProfile
  __resetSurfaceProfileCacheForTests()
})

async function poll(status: "failed" | "completed", role?: string) {
  mockRun(status)
  const res = await app.inject({
    method: "GET",
    url: `/v1/present/${TOKEN}/status/${EXEC_ID}`,
    headers: { "x-user-id": VIEWER_ID, ...(role ? { "x-user-role": role } : {}) },
  })
  expect(res.statusCode).toBe(200)
  return res
}

describe("GET /v1/present/:token/status/:execId — where the deployment hides its provider details", () => {
  it.each(["failed", "completed"] as const)("unset: the answer for a %s run is byte for byte as before", async (status) => {
    const res = await poll(status)
    const row = executionRow(status)
    expect(res.body).toBe(JSON.stringify({ ...row, outcome: executionOutcome(row.status, row.node_states) }))
  })

  it.each([
    ["failed", undefined],
    ["failed", "admin"],
    ["completed", undefined],
  ] as const)("hidden: a %s run (viewer role %s) names no provider and carries no words, its keys in their order", async (status, role) => {
    const before = Object.keys((await poll(status)).json())
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const res = await poll(status, role)
    const body = res.json()
    expect(Object.keys(body)).toEqual(before)
    expect(body.node_states).toEqual({ n1: failedNodeShown(), n2: completedShown() })
    expect(body.error_message).toBe(status === "failed" ? "The provider prediction failed on 1 node" : null)
    const { node_states: _states, error_message: _error, ...rest } = executionRow(status)
    expect(body).toMatchObject(rest)
    expect(res.body).not.toMatch(NAMES)
  })
})
