// The MCP crew and show tools against the real editor-session routes, over the MCP hop as `mcpInject` makes it:
// what each sends is what the routes take, refusals come back in the server's own words, and neither reaches another caller's session.
import { PassThrough } from "node:stream"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { FastifyRequest } from "fastify"
import { config } from "../../../lib/config.js"
import { newSession, type McpSession } from "../../../lib/mcp/session.js"
import { registerEditorCrewTools } from "../../../lib/mcp/tools/editor-crew.js"
import { registerEditorEditTools } from "../../../lib/mcp/tools/editor-edits.js"
import { registerEditorSessionTools } from "../../../lib/mcp/tools/editor-session.js"
import { buildServer, callTool, listTools, type ToolCallResult } from "../../../lib/mcp/tools/__tests__/_helpers.js"
import type { Scope } from "../../../lib/scopes.js"
import { refusalOf } from "../../lib/editor-agent/errors.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalCrewRoutes } from "../editor-agent-internal-crew.js"
import { ME, OTHER, buildTestApp, jwt, until, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, pairedTab, type Tab } from "./editor-agent-agent-kit.js"

const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show"]
const BOTH: Scope[] = ["editor:read", "editor:write"]
const READ: Scope[] = ["editor:read"]

let open: TestApp | null = null
// Crews on (EDITOR_AGENT_FEATURES=crew) unless a test turns them off: the tools read it when they register,
// the routes when they are registered.
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["crew"]
})
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

/** Both sides' routes, with the MCP hop's internal headers read as the production auth hook reads them. */
async function testApp(opts: { logStream?: PassThrough } = {}): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    app.addHook("onRequest", async (req: FastifyRequest) => {
      const user = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] && typeof user === "string") {
        req.headers["x-test-user"] = user
        req.headers["x-test-kind"] = "internal"
      }
    })
    await app.register(editorAgentRoutes, deps)
    await app.register(editorAgentInternalRoutes, deps)
    await app.register(editorAgentInternalCrewRoutes, deps)
  }, opts)
  return open
}

function mcpSession(scopes: Scope[] = BOTH, who: { userId?: string; appId?: string } = {}): McpSession {
  return newSession({
    userId: who.userId ?? ME,
    scopes,
    clientName: "Claude",
    callerAuthKind: "app_token",
    callerAppId: who.appId ?? "app-1",
    conversation: { client: "claude", key: null, agent: { name: "claude-ai", title: "Claude" } },
  })
}

function toolsOn(t: TestApp, session = mcpSession()) {
  const server = buildServer()
  registerEditorSessionTools({ server, session, fastify: t.app })
  registerEditorEditTools({ server, session, fastify: t.app })
  registerEditorCrewTools({ server, session, fastify: t.app })
  return (name: string, args: Record<string, unknown>) => callTool(server, name, args)
}

/** The editor tools a connection is listed on the app `t`. */
function listToolsOn(t: TestApp, session: McpSession) {
  const server = buildServer()
  registerEditorSessionTools({ server, session, fastify: t.app })
  registerEditorEditTools({ server, session, fastify: t.app })
  registerEditorCrewTools({ server, session, fastify: t.app })
  return listTools(server)
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const jsonOf = (res: ToolCallResult) => JSON.parse(textOf(res)) as Record<string, unknown>
const errorOf = (res: ToolCallResult) => jsonOf(res).error as Record<string, unknown>

/** Calls a tool that sends a command, answers it as the tab, and returns what the tab was sent and what the agent got. */
async function asTab(t: TestApp, tab: Tab, call: () => Promise<ToolCallResult>, answer: Record<string, unknown>) {
  const before = tab.commands.length
  const pending = call()
  await until(() => tab.commands.length > before)
  const command = tab.commands.at(-1)!
  const reply = await t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${tab.sessionId}/replies`,
    headers: { ...jwt(), "x-editor-panel": tab.panelSecret },
    payload: { commandId: command.commandId, ...answer },
  })
  expect(reply.statusCode, reply.body).toBe(204)
  return { command, res: await pending }
}

describe("editor_set_crew on the real routes", () => {
  it("declares the crew from a connection granted reading only, answers it as stored and drawn, and get_editor_session reads it back", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS, grant: "read" })
    const call = toolsOn(t, mcpSession(READ))
    const res = await call("editor_set_crew", {
      session_id: tab.sessionId,
      agents: [{ agent: "researcher", name: "Researcher", color: "#0d9488", role: "Finds the best takes" }, { agent: "trimmer", name: "Trimmer", home: "lane.audio" }],
    })
    expect(res.isError, textOf(res)).toBeFalsy()
    const crew = [
      { agent: "researcher", name: "Researcher", color: "#0d9488", role: "Finds the best takes", home: "lane.video" },
      { agent: "trimmer", name: "Trimmer", color: expect.stringMatching(/^#[0-9a-f]{6}$/), role: null, home: "lane.audio" },
    ]
    expect(jsonOf(res)).toEqual({ crew, shown: true })
    expect(tab.crewChanges()).toBeGreaterThan(0)
    expect(jsonOf(await call("get_editor_session", { session_id: tab.sessionId }))).toMatchObject({ crew })
    // [] clears it: the session reads as it did before any crew.
    expect(jsonOf(await call("editor_set_crew", { session_id: tab.sessionId, agents: [] }))).toEqual({ crew: [], shown: true })
    expect(jsonOf(await call("get_editor_session", { session_id: tab.sessionId }))).not.toHaveProperty("crew")
    await tab.detach()
  })

  it("a tab whose panel predates crews answers shown false with the reload note", async () => {
    const t = await testApp()
    const tab = await pairedTab(t)
    const res = jsonOf(await toolsOn(t)("editor_set_crew", { session_id: tab.sessionId, agents: [{ agent: "trimmer", name: "Trimmer" }] }))
    expect(res).toMatchObject({ shown: false, note: expect.stringMatching(/after a reload/) })
    await tab.detach()
  })

  it("passes on the server's refusals in its own words: a reserved id, an unreadable colour with the free ones", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const call = toolsOn(t)
    const reserved = await call("editor_set_crew", { session_id: tab.sessionId, agents: [{ agent: "cutter", name: "Snips" }] })
    expect(reserved.isError).toBe(true)
    const expected = refusalOf("reserved_agent", { agent: "cutter", field: "agent" })
    expect(errorOf(reserved)).toEqual({ status: expected.status, ...expected.body.error })
    const dark = errorOf(await call("editor_set_crew", { session_id: tab.sessionId, agents: [{ agent: "trimmer", name: "Trimmer", color: "#111111" }] }))
    expect(dark).toMatchObject({ status: 400, code: "color_unreadable", recovery: expect.stringContaining("details.freeColors"), details: { freeColors: expect.any(Array) } })
    expect(await t.store.crewOf(tab.sessionId)).toEqual([])
    await tab.detach()
  })
})

describe("editor_show on the real routes", () => {
  it("each place and each of the editor's gestures reaches the tab in the route's spelling, from a connection granted reading only", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS, grant: "read" })
    const call = toolsOn(t, mcpSession(READ))
    const cases: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ at: { target: "timeline.item:i2" } }, { at: { target: "timeline.item:i2" } }],
      [{ at: { item_id: "i2" } }, { at: { itemId: "i2" } }],
      [{ at: { frame: 48, track_id: "t1" } }, { at: { frame: 48, trackId: "t1" } }],
      [{ at: { preview: { x: 0.5, y: 0.25 } } }, { at: { preview: { x: 0.5, y: 0.25 } } }],
      [{ gesture: { kind: "click" } }, { gesture: { kind: "click" } }],
      [{ gesture: { kind: "drag", to: { frame: 30, track_id: "t2" }, label: "Here", duration_ms: 900 } }, { gesture: { kind: "drag", to: { frame: 30, trackId: "t2" }, label: "Here", durationMs: 900 } }],
      [{ gesture: { kind: "type", text: "Opening titles" } }, { gesture: { kind: "type", text: "Opening titles" } }],
      [{ gesture: { kind: "marquee", track_id: "t1", from: 0, to: 24 } }, { gesture: { kind: "marquee", trackId: "t1", from: 0, to: 24 } }],
      [{ gesture: { kind: "lasso", points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.5 }] } }, { gesture: { kind: "lasso", points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.5 }] } }],
      [{ gesture: { kind: "slide", from: 0.2, to: 0.8 } }, { gesture: { kind: "slide", from: 0.2, to: 0.8 } }],
      [{ gesture: { kind: "cut", track_id: "t1", from: 10, to: 40, duration_ms: 700 } }, { gesture: { kind: "cut", trackId: "t1", from: 10, to: 40, durationMs: 700 } }],
      [{ gesture: { kind: "frame", from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 } } }, { gesture: { kind: "frame", from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 } } }],
      [{ gesture: { kind: "progress", value: 0.5, label: "Captions" } }, { gesture: { kind: "progress", value: 0.5, label: "Captions" } }],
      [
        { mood: "needs-you", note: "This take has the best light", say: "Look at the second clip", highlights: [{ item_id: "i2" }, { track_id: "t1", from: 0, to: 48 }] },
        { mood: "needs-you", note: "This take has the best light", say: "Look at the second clip", highlights: [{ itemId: "i2" }, { trackId: "t1", from: 0, to: 48 }] },
      ],
    ]
    for (const [args, sent] of cases) {
      const { command, res } = await asTab(t, tab, () => call("editor_show", { session_id: tab.sessionId, agent: "researcher", ...args }), { ok: true, result: { shown: true } })
      expect(res.isError, `${JSON.stringify(args)}: ${textOf(res)}`).toBeFalsy()
      expect(command.kind).toBe("show")
      expect(command.args, JSON.stringify(args)).toEqual({ agent: "researcher", ...sent })
      expect(jsonOf(res)).toEqual({ shown: true })
    }
    await tab.detach()
  })

  it("a show with an edit reaches the tab under its revision with the server's batch id, and answers it", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const call = toolsOn(t)
    const { command, res } = await asTab(
      t,
      tab,
      () =>
        call("editor_show", {
          session_id: tab.sessionId,
          agent: "trimmer",
          gesture: { kind: "cut", track_id: "t1", from: 0, to: 48 },
          say: "Cut the silence at the start",
          edit: { label: "Trim the opening", ops: [{ op: "trimItem", itemId: "i1", toFrame: 48 }], expect_revision: 7 },
        }),
      { ok: true, result: { shown: true, applied: true, revision: 8, results: [{ itemId: "i1" }] } },
    )
    expect(command.kind).toBe("show")
    expect(command.args).toMatchObject({ agent: "trimmer", edit: { label: "Trim the opening", ops: [{ op: "trimItem", itemId: "i1", toFrame: 48 }], expectRevision: 7 } })
    const batchId = command.args.batchId as string
    expect(batchId).toMatch(/^b_/)
    expect(jsonOf(res)).toEqual({ shown: true, applied: true, revision: 8, results: [{ itemId: "i1" }], batch_id: batchId })
    await tab.detach()
  })

  it("a show with an edit from a connection granted reading only is refused in the server's own words, and never reaches the tab", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const res = await toolsOn(t, mcpSession(READ))("editor_show", {
      session_id: tab.sessionId,
      say: "Trimmed",
      edit: { label: "Trim", ops: [{ op: "trimItem" }], expect_revision: 1 },
    })
    expect(res.isError).toBe(true)
    const server = refusalOf("editor_not_granted", { scope: "editor:write" })
    const { note, ...said } = errorOf(res)
    expect(said).toEqual({ status: server.status, ...server.body.error })
    expect(note).toMatch(/without edit/)
    await new Promise((r) => setTimeout(r, 20))
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a show to a tab whose panel predates shows is refused tab_outdated, with the way on", async () => {
    const t = await testApp()
    const tab = await pairedTab(t)
    const res = await toolsOn(t)("editor_show", { session_id: tab.sessionId, say: "Hello" })
    const expected = refusalOf("tab_outdated")
    expect(errorOf(res)).toEqual({ status: expected.status, ...expected.body.error })
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a show with nothing to show is refused by the server and never reaches the tab", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const res = await toolsOn(t)("editor_show", { session_id: tab.sessionId, agent: "researcher" })
    expect(errorOf(res)).toMatchObject({ status: 400, code: "validation_error" })
    expect(tab.commands).toEqual([])
    await tab.detach()
  })
})

describe("whose sessions the crew and show tools reach", () => {
  it("a session of another account, or of another app, answers session_not_found to both tools and changes nothing", async () => {
    const t = await testApp()
    for (const [label, tabOf, session] of [
      ["another account's", () => pairedTab(t, { commandKinds: KINDS, userId: OTHER }), mcpSession()],
      ["another app's", () => pairedTab(t, { commandKinds: KINDS, appId: "app-2" }), mcpSession()],
    ] as const) {
      const tab = await tabOf()
      const call = toolsOn(t, session)
      const crew = await call("editor_set_crew", { session_id: tab.sessionId, agents: [{ agent: "trimmer", name: "Trimmer" }] })
      expect(errorOf(crew), label).toMatchObject({ status: 404, code: "session_not_found" })
      const shown = await call("editor_show", { session_id: tab.sessionId, say: "Hello" })
      expect(errorOf(shown), label).toMatchObject({ status: 404, code: "session_not_found" })
      expect(await t.store.crewOf(tab.sessionId), label).toEqual([])
      expect(tab.commands, label).toEqual([])
      await tab.detach()
    }
  })

  it("an id shaped to reach another route is refused before any request", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    for (const sessionId of [`../${"a".repeat(32)}`, `eas_${"a".repeat(32)}/../../x`, "eas_%2e%2e"]) {
      expect((await call("editor_set_crew", { session_id: sessionId, agents: [] })).isError).toBe(true)
      expect((await call("editor_show", { session_id: sessionId, say: "Hi" })).isError).toBe(true)
    }
  })

  it("logs none of the agent's words, nor the tab's secrets", async () => {
    const logStream = new PassThrough()
    const lines: string[] = []
    logStream.on("data", (chunk: Buffer) => lines.push(chunk.toString()))
    const t = await testApp({ logStream })
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const call = toolsOn(t)
    expect((await call("editor_set_crew", { session_id: tab.sessionId, agents: [{ agent: "helper", name: "Zebulon Quixote", role: "Private role words" }] })).isError).toBeFalsy()
    await asTab(t, tab, () => call("editor_show", { session_id: tab.sessionId, agent: "helper", note: "Private note words", say: "Private line words" }), { ok: true, result: { shown: true } })
    expect((await call("editor_show", { session_id: tab.sessionId, agent: "helper", say: "Private refused words www.example.com" })).isError).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    const logged = lines.join("")
    expect(logged).toContain("/crew")
    for (const words of ["Zebulon", "Quixote", "Private role words", "Private note words", "Private line words", "Private refused words", tab.panelSecret, tab.rejoinToken]) {
      expect(logged).not.toContain(words)
    }
    await tab.detach()
  })
})

describe("where crews are off (EDITOR_AGENT_FEATURES without crew)", () => {
  it("neither tool exists, the crew route is no route, a show is refused as a kind the route does not know, and the view names no crew", async () => {
    // A crew declared while crews were on, then the deployment turned them off.
    const before = await testApp()
    const tab = await pairedTab(before, { commandKinds: KINDS })
    expect(jsonOf(await toolsOn(before)("editor_set_crew", { session_id: tab.sessionId, agents: [{ agent: "trimmer", name: "Trimmer" }] }))).toMatchObject({ shown: true })
    await tab.detach()
    const store = before.store

    config.EDITOR_AGENT_FEATURES = []
    const t = await buildTestApp(async (app, deps) => {
      await app.register(editorAgentInternalRoutes, { ...deps, store })
      await app.register(editorAgentInternalCrewRoutes, { ...deps, store })
    })
    try {
      const names = (await listToolsOn(t, mcpSession(BOTH))).map((tool) => tool.name)
      expect(names).toContain("get_editor_session")
      expect(names).not.toContain("editor_set_crew")
      expect(names).not.toContain("editor_show")

      const crew = await agentInject(t, { method: "PUT", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/crew`, payload: { agents: [] } })
      expect(crew.statusCode).toBe(404)
      expect(await store.crewOf(tab.sessionId)).toHaveLength(1)

      const shown = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/commands`, payload: { kind: "show", args: { say: "Hi" } } })
      expect(shown.statusCode).toBe(400)
      expect(shown.json()).toMatchObject({ error: { code: "validation_error", details: { issue: expect.stringMatching(/^kind: /) } } })

      const view = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` })
      expect(view.statusCode).toBe(200)
      expect(view.json()).not.toHaveProperty("crew")
    } finally {
      await t.relay.close()
      await t.otherProcess.close()
      await t.app.close()
    }
  })
})
