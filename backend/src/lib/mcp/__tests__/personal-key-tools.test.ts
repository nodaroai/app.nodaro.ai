import { describe, it, expect, vi, beforeAll } from "vitest"
import Fastify from "fastify"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { ALL_SCOPES, PERSONAL_KEY_MCP_SCOPES, type Scope } from "../../scopes.js"

// tools/list never runs a tool body; this is only here in case a registration
// codepath touches the client.
vi.mock("../../supabase.js", () => ({ supabase: { from: vi.fn() } }))

const { buildMcpServer } = await import("../server.js")
const { listTools } = await import("../tools/__tests__/_helpers.js")

async function toolNames(scopes: readonly Scope[]): Promise<Set<string>> {
  const server = await buildMcpServer({ userId: "u1", scopes: [...scopes], clientName: "Instinct", fastify: Fastify() })
  return new Set((await listTools(server)).map((t) => t.name))
}

describe("the tools a personal API key sees on MCP (decided 2026-12-03)", () => {
  // Each build registers the whole catalog: three builds, once, for every test.
  let built: { personal: Set<string>; none: Set<string>; everything: Set<string> }
  beforeAll(async () => {
    const [personal, none, everything] = await Promise.all([toolNames(PERSONAL_KEY_MCP_SCOPES), toolNames([]), toolNames(ALL_SCOPES)])
    built = { personal, none, everything }
  }, scaledTimeout(30_000))

  it("are the generation and job tools an OAuth client sees, not only the unscoped ones", () => {
    for (const tool of ["generate_image", "generate_video", "list_jobs", "get_job", "check_balance", "run_workflow", "list_workflows"]) {
      expect(built.personal, tool).toContain(tool)
    }
    expect(built.personal.size).toBeGreaterThan(built.none.size)
  })

  it("are every tool a client granted every scope sees, but the workspace ones", () => {
    const onlyWithEverything = [...built.everything].filter((name) => !built.personal.has(name))
    expect(onlyWithEverything.every((name) => ["list_workspaces", "select_workspace"].includes(name)), onlyWithEverything.join(", ")).toBe(true)
    expect([...built.personal].filter((name) => !built.everything.has(name))).toEqual([])
  })
})
