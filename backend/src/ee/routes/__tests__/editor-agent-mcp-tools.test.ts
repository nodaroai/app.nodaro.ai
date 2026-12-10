// The MCP editor-session tools against the real editor-session routes: what each tool sends is what the routes take, over the MCP hop as `mcpInject` makes it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const projects = vi.hoisted(() => ({ rows: new Map<string, { id: string; user_id: string }>() }))
vi.mock("@/ee/lib/editor-projects/rows.js", () => ({
  readProject: vi.fn(async (userId: string, id: string) => {
    const row = projects.rows.get(id)
    return row && row.user_id === userId ? row : null
  }),
  claimProject: vi.fn(async () => true),
  releaseProject: vi.fn(async () => true),
}))
vi.mock("@/ee/lib/editor-agent/tools-link.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/editor-agent/tools-link.js")>()
  return { ...real, toolsSiteBase: () => "https://tools.example.com" }
})
const resolveEditorMedia = vi.fn()
vi.mock("../../../lib/mcp/editor-media.js", () => ({ resolveEditorMedia: (...args: unknown[]) => resolveEditorMedia(...args) }))

import type { FastifyRequest } from "fastify"
import { newSession, type McpSession } from "../../../lib/mcp/session.js"
import { registerEditorSessionTools } from "../../../lib/mcp/tools/editor-session.js"
import { registerEditorEditTools } from "../../../lib/mcp/tools/editor-edits.js"
import { buildServer, callTool, type ToolCallResult } from "../../../lib/mcp/tools/__tests__/_helpers.js"
import type { Scope } from "../../../lib/scopes.js"
import { newBatchId } from "../../lib/editor-agent/keys.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { ME, buildTestApp, jwt, type TestApp } from "./editor-agent-test-app.js"

const PROJECT = "00000000-0000-4000-8000-0000000000a1"
const ASSET = "0b9a6f8e-aaaa-4bbb-8ccc-444455556666"
const JPEG = (() => {
  const bytes = Buffer.alloc(48, 1)
  bytes[0] = 0xff
  bytes[1] = 0xd8
  bytes[2] = 0xff
  return bytes.toString("base64")
})()

let open: TestApp | null = null
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
  vi.unstubAllEnvs()
})
beforeEach(() => {
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
  vi.stubEnv("R2_PUBLIC_FALLBACK_DOMAIN", "")
  projects.rows = new Map([[PROJECT, { id: PROJECT, user_id: ME }]])
  resolveEditorMedia.mockReset()
})

/** Both sides' routes, with the MCP hop's internal headers read as the production auth hook reads them. */
async function testApp(): Promise<TestApp> {
  const t = await buildTestApp(async (app, deps) => {
    app.addHook("onRequest", async (req: FastifyRequest) => {
      const user = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] && typeof user === "string") {
        req.headers["x-test-user"] = user
        req.headers["x-test-kind"] = "internal"
      }
    })
    const frames = async (input: { sessionId: string; commandId: string; images: { frames: string[]; sheet?: string } }) => ({
      urls: input.images.frames.map((_, n) => `https://cdn.example.com/editor-frames-tmp/${input.sessionId}/${input.commandId}/${n}.jpg`),
      ...(input.images.sheet ? { sheetUrl: `https://cdn.example.com/editor-frames-tmp/${input.sessionId}/${input.commandId}/sheet.jpg` } : {}),
      expiresAt: 1_800_000_000_000,
      ...(input.images.sheet || input.images.frames.length === 1 ? { image: { mimeType: "image/jpeg" as const, data: input.images.sheet ?? input.images.frames[0]! } } : {}),
    })
    await app.register(editorAgentRoutes, { ...deps, frames })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay: deps.relay })
  })
  open = t
  return t
}

function mcpSession(scopes: Scope[] = ["editor:read", "editor:write"]): McpSession {
  return newSession({
    userId: ME,
    scopes,
    clientName: "Claude",
    callerAuthKind: "app_token",
    callerAppId: "app-1",
    conversation: { client: "claude", key: null, agent: { name: "claude-ai", title: "Claude" } },
  })
}

function toolsOn(t: TestApp, session = mcpSession()) {
  const server = buildServer()
  registerEditorSessionTools({ server, session, fastify: t.app })
  registerEditorEditTools({ server, session, fastify: t.app })
  return (name: string, args: Record<string, unknown>) => callTool(server, name, args)
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const jsonOf = (res: ToolCallResult) => JSON.parse(textOf(res)) as Record<string, unknown>

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error("timed out waiting")
}

describe("the editor-session tools on the real routes", () => {
  it("every tool's request is one the routes take: with no tab yet, each in-session command is refused for that alone", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    resolveEditorMedia.mockResolvedValue({ items: [{ assetId: ASSET, url: "https://cdn.example.com/uploads/a.mp4", name: "a.mp4", mime: "video/mp4", madeName: "video-asset.mp4" }], refused: [] })

    const opened = await call("open_editor_session", { project_id: PROJECT })
    expect(opened.isError, textOf(opened)).toBeFalsy()
    const session = jsonOf(opened)
    expect(session).toMatchObject({ project_id: PROJECT, can_edit: true })
    expect(session.session_id).toMatch(/^eas_[0-9a-f]{32}$/)
    const sid = session.session_id as string
    expect((await t.store.load(sid))?.agentName).toBe("Claude")

    expect(jsonOf(await call("get_editor_session", { session_id: sid }))).toMatchObject({ session_id: sid, state: "waiting_for_tab", can_edit: true })

    const commands: Array<[string, Record<string, unknown>]> = [
      ["editor_get_timeline", { session_id: sid, with_operations: true }],
      ["editor_get_frames", { session_id: sid, at_seconds: [1, 2.5], width: 320, sheet: true }],
      ["editor_apply_edits", { session_id: sid, label: "Trim intro", ops: [{ op: "trimItem", id: "i1" }], expect_revision: 3, agent: "trimmer" }],
      ["editor_undo", { session_id: sid, batch_id: newBatchId(), agent: "trimmer" }],
      ["editor_add_media", { session_id: sid, items: [{ asset_id: ASSET }], place: { at_seconds: 2, track_id: "t1", new_track: "above" }, label: "B-roll", agent: "trimmer" }],
    ]
    for (const [tool, args] of commands) {
      const res = await call(tool, args)
      expect(res.isError, tool).toBe(true)
      expect(jsonOf(res).error, tool).toMatchObject({ status: 409, code: "not_paired_yet" })
    }

    expect(jsonOf(await call("close_editor_session", { session_id: sid }))).toEqual({ closed: true, already_ended: false })
    expect(jsonOf(await call("get_editor_session", { session_id: sid }))).toMatchObject({ state: "ended", ended_reason: "closed_by_agent" })
  })

  it("with a tab connected, each command reaches it in the editor's words and its answer comes back to the agent", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    // Pair a tab by the link the agent was given, and attach its stream.
    const opened = jsonOf(await call("open_editor_session", { project_id: PROJECT }))
    const token = new URL(opened.link as string).hash.slice("#agent=".length)
    const pair = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token, projectId: PROJECT, editorReady: true } })
    expect(pair.statusCode, pair.body).toBe(200)
    const { panelSecret, sessionId } = pair.json() as { panelSecret: string; sessionId: string }
    expect(sessionId).toBe(opened.session_id)
    expect(jsonOf(await call("get_editor_session", { session_id: sessionId }))).toMatchObject({ editor_ready: true, can_edit: true })
    const seen: Array<{ commandId: string; kind: string; args: Record<string, unknown> }> = []
    const detach = await t.relay.attach(sessionId, "stream-1", { onCommand: (c) => seen.push(c), onEnded: () => undefined, onSuperseded: () => undefined })
    if (!detach) throw new Error("the stream did not attach")

    /** Calls a tool, answers its command as the tab, and returns what the tab was sent and what the agent got. */
    async function asTab(tool: string, args: Record<string, unknown>, answer: Record<string, unknown>) {
      const before = seen.length
      const pending = call(tool, { session_id: sessionId, ...args })
      await until(() => seen.length > before)
      const command = seen.at(-1)!
      const reply = await t.app.inject({
        method: "POST",
        url: `/v1/editor-agent/sessions/${sessionId}/replies`,
        headers: { ...jwt(), "x-editor-panel": panelSecret },
        payload: { commandId: command.commandId, ...answer },
      })
      expect(reply.statusCode, reply.body).toBe(204)
      return { command, res: await pending }
    }

    const timeline = { tracks: [{ trackId: "t1", items: [{ itemId: "i1", startFrame: 0 }] }] }
    const read = await asTab("editor_get_timeline", { with_operations: true }, { ok: true, result: { revision: 3, timeline, recentBatches: [] } })
    expect(read.command).toMatchObject({ kind: "timeline", args: { withOperations: true } })
    expect(jsonOf(read.res)).toEqual({ revision: 3, timeline, recent_batches: [] })

    const applied = await asTab(
      "editor_apply_edits",
      { label: "Trim intro", ops: [{ op: "trimItem", itemId: "i1", toFrame: 30 }], expect_revision: 3, agent: "trimmer" },
      { ok: true, result: { revision: 4, results: [{ itemId: "i1" }] } },
    )
    expect(applied.command.kind).toBe("apply")
    expect(applied.command.args).toMatchObject({ label: "Trim intro", ops: [{ op: "trimItem", itemId: "i1", toFrame: 30 }], expectRevision: 3, agent: "trimmer" })
    const batchId = applied.command.args.batchId as string
    expect(jsonOf(applied.res)).toMatchObject({ batch_id: batchId, revision: 4, results: [{ itemId: "i1" }] })

    const undone = await asTab("editor_undo", { batch_id: batchId, agent: "trimmer" }, { ok: true, result: { revision: 5 } })
    expect(undone.command).toMatchObject({ kind: "undo", args: { batchId, agent: "trimmer" } })
    expect(jsonOf(undone.res)).toMatchObject({ revision: 5 })

    resolveEditorMedia.mockResolvedValue({ items: [{ assetId: ASSET, url: "https://cdn.example.com/uploads/a.mp4", name: "a.mp4", mime: "video/mp4", madeName: "video-asset.mp4" }], refused: [] })
    const added = await asTab("editor_add_media", { items: [{ asset_id: ASSET }], place: { at_seconds: 2, new_track: "below" } }, { ok: true, result: { items: [{ assetId: ASSET, state: "added", mediaId: "m1" }] } })
    expect(added.command.kind).toBe("add_media")
    expect(added.command.args).toMatchObject({ items: [{ assetId: ASSET, url: "https://cdn.example.com/uploads/a.mp4", name: "a.mp4", mime: "video/mp4" }], place: { atSeconds: 2, newTrack: "below" } })
    expect(jsonOf(added.res)).toMatchObject({ items: [{ asset_id: ASSET, state: "added", media_id: "m1" }], request_id: expect.any(String) })
    expect(jsonOf(added.res).renamed).toBeUndefined()

    // A file stored under a name that reads as a web address is added all the same, under the name made for it.
    resolveEditorMedia.mockResolvedValue({ items: [{ assetId: ASSET, url: "https://cdn.example.com/uploads/a.mp4", name: "site.com - a.mp4", mime: "video/mp4", madeName: "video-asset.mp4" }], refused: [] })
    const renamed = await asTab("editor_add_media", { items: [{ asset_id: ASSET }] }, { ok: true, result: { items: [{ assetId: ASSET, state: "added", mediaId: "m2" }] } })
    expect(renamed.command.args.items).toEqual([{ assetId: ASSET, url: "https://cdn.example.com/uploads/a.mp4", name: "video-asset.mp4", mime: "video/mp4" }])
    expect(jsonOf(renamed.res)).toMatchObject({ renamed: [{ asset_id: ASSET, name: "video-asset.mp4" }], note: expect.stringContaining(`${ASSET} was added under the name video-asset.mp4`) })

    const framed = await asTab("editor_get_frames", { at_seconds: [1, 2.5] }, { ok: true, result: { revision: 5 }, images: { frames: [JPEG, JPEG], sheet: JPEG } })
    expect(framed.command).toMatchObject({ kind: "frames", args: { seconds: [1, 2.5], width: 640, sheet: true } })
    expect(framed.res.content).toHaveLength(2)
    expect(framed.res.content[1]).toEqual({ type: "image", data: JPEG, mimeType: "image/jpeg" })
    expect(textOf(framed.res)).not.toContain(JPEG)
    expect(jsonOf(framed.res)).toMatchObject({ revision: 5, sheet_url: expect.stringContaining("/sheet.jpg"), urls: [expect.any(String), expect.any(String)] })

    await detach()
  })

  it("a file the routes will not take (not this deployment's storage) is refused and named by the agent's own id", async () => {
    const t = await testApp()
    const call = toolsOn(t)
    const sid = jsonOf(await call("open_editor_session", { project_id: PROJECT })).session_id as string
    resolveEditorMedia.mockResolvedValue({ items: [{ assetId: ASSET, url: "https://elsewhere.example.org/a.mp4", name: "a.mp4", mime: "video/mp4", madeName: "video-asset.mp4" }], refused: [] })
    const res = await call("editor_add_media", { session_id: sid, items: [{ asset_id: ASSET }] })
    expect(res.isError).toBe(true)
    const error = jsonOf(res).error as Record<string, unknown>
    expect(error).toMatchObject({ status: 400, code: "validation_error" })
    expect(error.note).toContain(ASSET)
  })

  it("a read-only connection opens a read session, and the routes refuse it an edit (never reached by the tools, which it is not given)", async () => {
    const t = await testApp()
    const call = toolsOn(t, mcpSession(["editor:read"]))
    const opened = jsonOf(await call("open_editor_session", { project_id: PROJECT }))
    expect(opened).toMatchObject({ can_edit: false })
    expect((await t.store.load(opened.session_id as string))?.grant).toBe("read")
    const refused = await call("editor_apply_edits", { session_id: opened.session_id, label: "x", ops: [{ op: "noop" }], expect_revision: 1 })
    expect(refused.isError).toBe(true)
    expect(textOf(refused)).toMatch(/not found|editor_apply_edits/i)
  })
})
