/**
 * The in-app Copilot never works in a person's editor tab. No Copilot surface
 * carries an editor scope (those reach a token only through the consent
 * screen), so the tool server each surface runs on lists none of the
 * editor-session tools, and the surface its model is given names none either:
 * a tool added to the family later is held here too, by its scope.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"
import type { Scope } from "../../../lib/scopes.js"
import { copilotSurface } from "../surfaces.js"
import { THREAD_SURFACES } from "../store.js"
import { buildToolSurface } from "../tools/registry.js"

vi.mock("../../../lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../../../lib/config.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>
  return { ...orig, hasCredits: () => true }
})
const { buildMcpServer } = await import("../../../lib/mcp/server.js")
const { config } = await import("../../../lib/config.js")
const { createMcpInvoker } = await import("../../../lib/mcp/invoke.js")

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

async function invokerWith(scopes: readonly Scope[], clientName: string) {
  return createMcpInvoker(await buildMcpServer({ userId: "u1", scopes: [...scopes], clientName, fastify: Fastify() }))
}

describe("the Copilot and the editor-session tools", () => {
  // Crews, runs and project reads on (EDITOR_AGENT_FEATURES=crew,runs,projects), so the crew, show, run and project tools are there to be withheld too.
  const featuresBefore = config.EDITOR_AGENT_FEATURES
  beforeAll(() => {
    config.EDITOR_AGENT_FEATURES = ["crew", "runs", "projects"]
  })
  afterAll(() => {
    config.EDITOR_AGENT_FEATURES = featuresBefore
  })

  it("the same build lists every editor-session tool for a connection granted the editor, so the checks below can see one", async () => {
    const names = (await (await invokerWith(["editor:read", "editor:write"], "Claude")).listTools()).map((t) => t.name)
    for (const tool of EDITOR_SESSION_TOOLS) expect(names, tool).toContain(tool)
  })

  it.each(THREAD_SURFACES)("the %s surface lists none of them, on its tool server or to its model", async (surface) => {
    const profile = copilotSurface(surface)
    const invoker = await invokerWith(profile.scopes as Scope[], profile.clientName)
    const listed = (await invoker.listTools()).map((t) => t.name)
    expect(listed.length).toBeGreaterThan(0)
    const { definitions } = await buildToolSurface(invoker, profile)
    const given = definitions.map((d) => d.name)
    for (const tool of EDITOR_SESSION_TOOLS) {
      expect(listed, tool).not.toContain(tool)
      expect(given, tool).not.toContain(tool)
      expect(profile.toolSurface.has(tool), tool).toBe(false)
    }
  })
})
