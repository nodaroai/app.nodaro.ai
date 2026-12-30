import { describe, it, expect, vi, beforeAll } from "vitest"
import Fastify from "fastify"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { ALL_SCOPES, PERSONAL_KEY_MCP_SCOPES, type Scope } from "../../scopes.js"
import { config } from "../../config.js"

// tools/list never runs a tool body; this is only here in case a registration
// codepath touches the client.
vi.mock("../../supabase.js", () => ({ supabase: { from: vi.fn() } }))

const { buildMcpServer } = await import("../server.js")
const { listTools } = await import("../tools/__tests__/_helpers.js")

async function toolNames(scopes: readonly Scope[]): Promise<Set<string>> {
  const server = await buildMcpServer({ userId: "u1", scopes: [...scopes], clientName: "Instinct", fastify: Fastify() })
  return new Set((await listTools(server)).map((t) => t.name))
}

const EDITOR_SESSION_TOOLS = [
  "open_editor_session",
  "get_editor_session",
  "close_editor_session",
  "editor_get_timeline",
  "editor_get_frames",
  "editor_playback",
  "editor_apply_edits",
  "editor_undo",
  "editor_add_media",
  "editor_set_crew",
  "editor_show",
  "editor_run_ai_edit",
  "editor_get_run",
  "editor_answer_run",
  "editor_stop_run",
  "list_editor_projects",
  "get_editor_project",
]
const WITHHELD_FROM_KEYS = ["list_workspaces", "select_workspace", ...EDITOR_SESSION_TOOLS]

describe("the tools a personal API key sees on MCP (decided 2026-12-03)", () => {
  // Each build registers the whole catalog: three builds, once, for every test.
  let built: { personal: Set<string>; none: Set<string>; everything: Set<string> }
  // Crews, runs and project reads on (EDITOR_AGENT_FEATURES=crew,runs,projects): the crew, show, run and project tools exist, and are withheld from a key all the same.
  beforeAll(async () => {
    const featuresBefore = config.EDITOR_AGENT_FEATURES
    config.EDITOR_AGENT_FEATURES = ["crew", "runs", "projects"]
    try {
      const [personal, none, everything] = await Promise.all([toolNames(PERSONAL_KEY_MCP_SCOPES), toolNames([]), toolNames(ALL_SCOPES)])
      built = { personal, none, everything }
    } finally {
      config.EDITOR_AGENT_FEATURES = featuresBefore
    }
  }, scaledTimeout(30_000))

  it("are the generation and job tools an OAuth client sees, not only the unscoped ones", () => {
    for (const tool of ["generate_image", "generate_video", "list_jobs", "get_job", "check_balance", "run_workflow", "list_workflows"]) {
      expect(built.personal, tool).toContain(tool)
    }
    expect(built.personal.size).toBeGreaterThan(built.none.size)
  })

  it("are every tool a client granted every scope sees, but the workspace and editor-session ones", () => {
    const onlyWithEverything = [...built.everything].filter((name) => !built.personal.has(name))
    expect(onlyWithEverything.every((name) => WITHHELD_FROM_KEYS.includes(name)), onlyWithEverything.join(", ")).toBe(true)
    expect([...built.personal].filter((name) => !built.everything.has(name))).toEqual([])
  })

  it("never include an editor-session tool: only an OAuth app the person authorized works in their editor", () => {
    for (const tool of EDITOR_SESSION_TOOLS) {
      expect(built.everything, tool).toContain(tool)
      expect(built.personal, tool).not.toContain(tool)
    }
  })
})
