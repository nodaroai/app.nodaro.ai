import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import { newSession } from "../../session.js"
import type { McpSession } from "../../session.js"
import { buildServer, callTool } from "./_helpers.js"

// ---------------------------------------------------------------------------
// get_workflow_json and export_workflow on a deployment that hides its
// provider details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): the
// failure text a saved node keeps names no provider and the provider's own
// words are withheld, as on the REST reads. With the variable unset, both
// answer the nodes exactly as saved.
// ---------------------------------------------------------------------------

vi.mock("../../../supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../../../workflow-delete.js", () => ({ deleteWorkflowWithPrivateMedia: vi.fn(async () => true) }))

const { registerWorkflows } = await import("../workflows.js")
const { supabase } = await import("../../../supabase.js")

const fromMock = supabase.from as unknown as ReturnType<typeof vi.fn>

const MCP_PROJECT_ID = "11111111-1111-4111-8111-111111111111"
const WORKFLOW_ID = "00000000-0000-4000-8000-000000000001"

const savedNodes = () => [
  {
    id: "n1",
    type: "image-to-video",
    data: {
      prompt: "a slow pan over the city",
      errorMessage: "Replicate prediction failed: out of memory",
      errorDetail: "replicate.delivery returned 500",
    },
  },
  { id: "n2", type: "upload-video", data: { downloadError: "fal.media refused the download" } },
]

function chain(result: { data: unknown; error: unknown }) {
  const obj: Record<string, unknown> = {}
  for (const m of ["select", "eq", "is", "lt", "in", "order", "limit"]) obj[m] = vi.fn(() => obj)
  obj.maybeSingle = vi.fn().mockResolvedValue(result)
  obj.single = vi.fn().mockResolvedValue(result)
  obj.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve)
  return obj
}

function session(): McpSession {
  const s = newSession({ userId: "u1", scopes: ["workflows:read"], clientName: "Claude" })
  s.mcpProjectId = MCP_PROJECT_ID
  return s
}

async function call(tool: "get_workflow_json" | "export_workflow") {
  fromMock.mockReturnValue(
    chain({
      data: { id: WORKFLOW_ID, project_id: MCP_PROJECT_ID, name: "Flow", nodes: savedNodes(), edges: [], settings: {}, updated_at: "2026-04-02T00:00:00Z" },
      error: null,
    }),
  )
  const server = buildServer()
  registerWorkflows({ server, session: session(), fastify: Fastify() })
  const result = await callTool(server, tool, { workflow_id: WORKFLOW_ID })
  expect(result.isError).toBeUndefined()
  const text = result.content[0]?.text ?? "{}"
  return { text, nodes: (JSON.parse(text) as { nodes: Array<{ data: Record<string, unknown> }> }).nodes }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("get_workflow_json", () => {
  it("unset: the nodes exactly as saved", async () => {
    expect((await call("get_workflow_json")).nodes).toStrictEqual(savedNodes())
  })

  it("hidden: a node's failure names no provider and the provider's words are withheld", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const { text, nodes } = await call("get_workflow_json")
    expect(nodes[0]!.data).toStrictEqual({ prompt: "a slow pan over the city", errorMessage: "The provider prediction failed: out of memory" })
    expect(nodes[1]!.data).toStrictEqual({ downloadError: "The provider refused the download" })
    expect(text).not.toMatch(/replicate|fal\.media/i)
  })
})

describe("export_workflow", () => {
  it("unset: a template keeps a download's failure as saved", async () => {
    expect((await call("export_workflow")).nodes[1]!.data.downloadError).toBe("fal.media refused the download")
  })

  it("hidden: a template's download failure names no provider", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const { text, nodes } = await call("export_workflow")
    expect(nodes[1]!.data.downloadError).toBe("The provider refused the download")
    expect(text).not.toMatch(/replicate|fal\.media/i)
  })
})
