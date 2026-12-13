import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// A workflow's saved nodes as the workflow reads serve them (GET
// /v1/workflows/:id and its export) on a deployment that hides its provider
// details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): the failure text
// a node keeps from its last run names no provider, and the provider's own
// words (`errorDetail`) are withheld. What is saved is never changed. With the
// variable unset, every read is byte for byte what it was.
// ---------------------------------------------------------------------------

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getUser: vi.fn() } },
}))

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud", SUPABASE_URL: "https://test.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test" },
  isCloud: () => true,
  hasCredits: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
  hasOrganizations: () => false,
}))

vi.mock("@/lib/admin-check.js", () => ({ warmAdminCache: vi.fn(), checkIsAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock("@/lib/workflow-delete.js", () => ({ deleteWorkflowWithPrivateMedia: vi.fn() }))

import { workflowRoutes } from "../workflows.js"
import { supabase } from "../../lib/supabase.js"

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001"
const TEST_PROJECT_ID = "00000000-0000-4000-8000-000000000010"
const TEST_WORKFLOW_ID = "00000000-0000-4000-8000-000000000020"

/** A node whose last run failed, and an upload whose file could not be fetched. */
const savedNodes = () => [
  {
    id: "n1",
    type: "image-to-video",
    data: {
      prompt: "a slow pan over the city",
      errorMessage: "KIE task failed: the model is overloaded",
      errorDetail: "upstream said: kie.ai queue full (code 503)",
    },
  },
  {
    id: "n2",
    type: "upload-image",
    data: { uploadError: "Could not fetch https://tempfile.aiquickdraw.com/x.png" },
  },
]

const row = (nodes: unknown[] = savedNodes()) => ({
  id: TEST_WORKFLOW_ID,
  project_id: TEST_PROJECT_ID,
  user_id: TEST_USER_ID,
  workspace_id: null,
  visibility: "private",
  folder_id: null,
  name: "My Workflow",
  description: "Test workflow",
  is_template: false,
  thumbnail_url: null,
  version: 1,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  source_prompt: null,
  nodes,
  edges: [],
  settings: {},
})

/** Every read of the workflow answers `row()`. */
function mockWorkflowRead(nodes?: unknown[]) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: row(nodes), error: null })
  const eq = vi.fn().mockReturnValue({ maybeSingle })
  vi.mocked(supabase.from).mockReturnValue({ select: vi.fn().mockReturnValue({ eq }) } as never)
}

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    req.userId = TEST_USER_ID
  })
  await app.register(async (instance) => {
    await workflowRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await app.close()
})

async function read(path: string, nodes?: unknown[]) {
  mockWorkflowRead(nodes)
  const res = await app.inject({ method: "GET", url: path })
  expect(res.statusCode).toBe(200)
  return res
}

const nodesOf = (body: string, path: string) => {
  const parsed = JSON.parse(body) as { data?: { nodes: unknown[] }; nodes?: unknown[] }
  return (path.includes("/export") ? parsed.nodes : parsed.data?.nodes) as Array<{ id: string; data: Record<string, unknown> }>
}

describe("GET /v1/workflows/:id", () => {
  const path = `/v1/workflows/${TEST_WORKFLOW_ID}`

  it("unset: the nodes exactly as saved", async () => {
    const res = await read(path)
    expect(nodesOf(res.body, path)).toStrictEqual(savedNodes())
  })

  it("hidden: the failure text names no provider and the provider's words are withheld", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const res = await read(path)
    const [failed, upload] = nodesOf(res.body, path)
    expect(failed!.data).toStrictEqual({ prompt: "a slow pan over the city", errorMessage: "The provider task failed: the model is overloaded" })
    expect(upload!.data).toStrictEqual({ uploadError: "Could not fetch the provider" })
    expect(res.body).not.toMatch(/\bkie\b|aiquickdraw/i)
  })

  // Words kept for admins (a private plugin's, by their mark; decided
  // 2026-12-13) that an admin's editor saved are left out for every reader of
  // the workflow; every other node's words stay as saved.
  it("unset: a node's words kept for admins are left out, every other node as saved", async () => {
    const kept = { id: "n3", type: "image-to-video", data: { errorMessage: "The clip could not be made.", errorDetail: "[admin only] step two: the model refused" } }
    const res = await read(path, [...savedNodes(), kept])
    const nodes = nodesOf(res.body, path)
    expect(nodes.slice(0, 2)).toStrictEqual(savedNodes())
    expect(nodes[2]).toStrictEqual({ id: "n3", type: "image-to-video", data: { errorMessage: "The clip could not be made." } })
  })

  it("hidden: the rest of the answer is as it was", async () => {
    const unset = JSON.parse((await read(path)).body) as { data: Record<string, unknown> }
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const hidden = JSON.parse((await read(path)).body) as { data: Record<string, unknown> }
    expect({ ...hidden.data, nodes: unset.data.nodes }).toStrictEqual(unset.data)
  })
})

describe("GET /v1/workflows/:id/export", () => {
  it("unset: a template keeps an upload's failure as saved (its run's failure was never exported)", async () => {
    const path = `/v1/workflows/${TEST_WORKFLOW_ID}/export`
    const [failed, upload] = nodesOf((await read(path)).body, path)
    expect(failed!.data).toStrictEqual({ prompt: "a slow pan over the city" })
    expect(upload!.data.uploadError).toBe("Could not fetch https://tempfile.aiquickdraw.com/x.png")
  })

  it("hidden: a template's upload failure names no provider", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const path = `/v1/workflows/${TEST_WORKFLOW_ID}/export`
    const res = await read(path)
    const [, upload] = nodesOf(res.body, path)
    expect(upload!.data.uploadError).toBe("Could not fetch the provider")
    expect(res.body).not.toMatch(/\bkie\b|aiquickdraw/i)
  })

  it("unset: an export with its assets keeps every node's failure as saved", async () => {
    const path = `/v1/workflows/${TEST_WORKFLOW_ID}/export?assets=true`
    expect(nodesOf((await read(path)).body, path)).toStrictEqual(savedNodes())
  })

  it("hidden: an export with its assets names no provider and withholds the provider's words", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const path = `/v1/workflows/${TEST_WORKFLOW_ID}/export?assets=true`
    const res = await read(path)
    const [failed] = nodesOf(res.body, path)
    expect(failed!.data).toStrictEqual({ prompt: "a slow pan over the city", errorMessage: "The provider task failed: the model is overloaded" })
    expect(res.body).not.toMatch(/\bkie\b|aiquickdraw/i)
  })
})
