// The MCP export tools against the real editor-session routes, over the MCP hop as `mcpInject` makes it: which
// grants list them, the revision an export needs, the start reaching the tab in the route's spelling, the follow
// read in the agent's, a finished video named only by its Media id, and the switch.
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { FastifyRequest } from "fastify"
import { config } from "../../../lib/config.js"
import { newSession, type McpSession } from "../../../lib/mcp/session.js"
import { registerEditorExportTools } from "../../../lib/mcp/tools/editor-export.js"
import { registerEditorSessionTools } from "../../../lib/mcp/tools/editor-session.js"
import { buildServer, callTool, listTools, type ToolCallResult } from "../../../lib/mcp/tools/__tests__/_helpers.js"
import type { Scope } from "../../../lib/scopes.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalExportsRoutes } from "../editor-agent-internal-exports.js"
import { editorAgentExportsRoutes } from "../editor-agent-exports.js"
import { ME, buildTestApp, jwt, until, type TestApp } from "./editor-agent-test-app.js"
import { pairedTab, type Tab } from "./editor-agent-agent-kit.js"

const BOTH: Scope[] = ["editor:read", "editor:write"]
const READ: Scope[] = ["editor:read"]
const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show", "export_start", "export_cancel"]
const ASSET = "00000000-0000-4000-8000-0000000000f1"
const EXPORT_TOOLS = ["editor_cancel_export", "editor_export", "editor_get_export"]

let open: TestApp | null = null
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["export"]
})
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

async function testApp(): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    app.addHook("onRequest", async (req: FastifyRequest) => {
      const user = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] && typeof user === "string") {
        req.headers["x-test-user"] = user
        req.headers["x-test-kind"] = "internal"
      }
    })
    await app.register(editorAgentRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs, runsOn: false, exports: deps.exports, exportsOn: true })
    await app.register(editorAgentExportsRoutes, {
      store: deps.store,
      exports: deps.exports,
      exportsOn: true,
      asset: async (userId: string, assetId: string, _since: number, tab: { seconds?: number; width?: number; height?: number }) =>
        userId === ME && assetId === ASSET ? { assetId, name: "nodaro-edit.mp4", bytes: 4_200_000, seconds: tab.seconds ?? null, width: tab.width ?? null, height: tab.height ?? null } : null,
      version: async () => ({ version: { number: 12 }, versionNote: null }),
    })
    await app.register(editorAgentInternalExportsRoutes, { store: deps.store, relay: deps.relay, exports: deps.exports, exportsOn: true })
  })
  return open
}

const mcpSession = (scopes: Scope[] = BOTH): McpSession =>
  newSession({ userId: ME, scopes, clientName: "Claude", callerAuthKind: "app_token", callerAppId: "app-1", conversation: { client: "claude", key: null, agent: { name: "claude-ai", title: "Claude" } } })

function serverOn(t: TestApp, session: McpSession) {
  const server = buildServer()
  registerEditorSessionTools({ server, session, fastify: t.app })
  registerEditorExportTools({ server, session, fastify: t.app })
  return server
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const jsonOf = (res: ToolCallResult) => JSON.parse(textOf(res)) as Record<string, unknown>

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

const exportToolsOf = async (server: ReturnType<typeof buildServer>) => (await listTools(server)).map((tool) => tool.name).filter((name) => EXPORT_TOOLS.includes(name)).sort()

describe("the export tools", () => {
  it("are listed with exports on: all three for a grant that edits, only the follow for one that reads; none with exports off", async () => {
    const t = await testApp()
    expect(await exportToolsOf(serverOn(t, mcpSession(BOTH)))).toEqual(EXPORT_TOOLS)
    expect(await exportToolsOf(serverOn(t, mcpSession(READ)))).toEqual(["editor_get_export"])
    config.EDITOR_AGENT_FEATURES = []
    expect(await exportToolsOf(serverOn(t, mcpSession(BOTH)))).toEqual([])
  })

  it("an export needs the revision the agent checked", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const res = await callTool(serverOn(t, mcpSession()), "editor_export", { session_id: tab.sessionId })
    expect(res.isError).toBe(true)
    expect(tab.commands).toHaveLength(0)
  })

  it("start, the person's Allow, follow to the end: the finished video is a Media id with no address, and get_editor_session names the export", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const server = serverOn(t, mcpSession())
    const { command, res } = await asTab(t, tab, () => callTool(server, "editor_export", { session_id: tab.sessionId, expect_revision: 41, size: "1080" }), { ok: true, result: { state: "awaiting_person" } })
    expect(command.args).toMatchObject({ expectRevision: 41, size: "1080", quality: "high", awaitingPerson: true })
    const started = jsonOf(res)
    expect(started).toMatchObject({ export_id: command.args.exportId, state: "awaiting_person", settings: { size: "1080", quality: "high" } })
    expect(String(started.next)).toMatch(/only the person can allow it/)
    const exportId = String(started.export_id)
    const panel = { ...jwt(), "x-editor-panel": tab.panelSecret }
    expect((await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/exports/${exportId}/allow`, headers: panel, payload: {} })).statusCode).toBe(200)
    const reported = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${tab.sessionId}/exports/${exportId}`,
      headers: panel,
      payload: { seq: 1, state: "done", assetId: ASSET, version: 12, seconds: 30, width: 1920, height: 1080 },
    })
    expect(reported.statusCode, reported.body).toBe(204)
    const followed = jsonOf(await callTool(server, "editor_get_export", { session_id: tab.sessionId, export_id: exportId }))
    expect(followed).toMatchObject({
      export_id: exportId,
      state: "done",
      asset: { asset_id: ASSET, name: "nodaro-edit.mp4", bytes: 4_200_000, seconds: 30, width: 1920, height: 1080 },
      version: { number: 12 },
      created_at: expect.stringMatching(/^\d{4}-/),
    })
    expect(JSON.stringify(followed)).not.toMatch(/https?:|blob:|data:/)
    expect(String(followed.next)).toMatch(/editor_add_media/)
    const shown = jsonOf(await callTool(server, "get_editor_session", { session_id: tab.sessionId }))
    expect(shown.export).toEqual({ export_id: exportId, state: "done" })
  })

  it("a refusal keeps the server's code and its next step", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const server = serverOn(t, mcpSession())
    const { res } = await asTab(t, tab, () => callTool(server, "editor_export", { session_id: tab.sessionId, expect_revision: 41 }), {
      ok: false,
      error: { code: "export_unavailable_here", message: "no", details: { missing: "editor" } },
    })
    expect(res.isError).toBe(true)
    const error = jsonOf(res).error as Record<string, unknown>
    expect(error).toMatchObject({ code: "export_unavailable_here", details: { missing: "editor" } })
    expect(String(error.recovery)).toMatch(/reload the editor tab/)
  })
})
