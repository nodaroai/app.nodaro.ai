// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/editor-operations.json
// Operations with an address or a file path, sent by a connected app through the MCP tools and the routes: refused for
// an apply and for a show's edit before anything reaches the tab, the answer naming the field and never the value, and
// nothing of it logged. Ordinary operations still reach the tab exactly as sent.
import { readFileSync } from "node:fs"
import { PassThrough } from "node:stream"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyRequest } from "fastify"
import { config } from "../../../lib/config.js"
import { newSession, type McpSession } from "../../../lib/mcp/session.js"
import { registerEditorCrewTools } from "../../../lib/mcp/tools/editor-crew.js"
import { registerEditorEditTools } from "../../../lib/mcp/tools/editor-edits.js"
import { buildServer, callTool, type ToolCallResult } from "../../../lib/mcp/tools/__tests__/_helpers.js"
import { OP_REFUSALS } from "../../lib/editor-agent/op-addresses.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { ME, buildTestApp, jwt, until, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, pairedTab, roundTrip, type Tab } from "./editor-agent-agent-kit.js"

const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show"]
const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL("../../lib/editor-agent/__tests__/fixtures/editor-operations.json", import.meta.url)), "utf8")) as {
  benign: Array<Record<string, unknown>>
}

/** Operations with a source key, an address or a path, each with the field it is refused at. */
const HOSTILE: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
  [{ op: "addItem", item: { type: "image", trackId: "track-1", from: 0, durationInFrames: 150, label: "logo", src: "https://example.invalid/x.mp4" } }, "0.item.src"],
  [{ op: "updateItem", id: "clip-1", updates: { mediaId: "", src: "https://example.invalid/y.png" } }, "0.updates.src"],
  [
    { op: "updateItem", id: "clip-2", updates: { isReversed: true, reverseConformStatus: "ready", reverseConformPreviewSrc: "https://example.invalid/r.mp4", reverseConformPath: "content/other-project/file.mp4" } },
    "0.updates.reverseConformStatus",
  ],
  [{ op: "addItem", item: { type: "lottie", trackId: "track-1", from: 0, durationInFrames: 30, label: "a", src: "data:application/json,{}", frameRate: 30, totalFrames: 30 } }, "0.item.src"],
  [{ op: "updateItem", id: "clip-3", updates: { audioSrc: "https://example.invalid/a.mp3" } }, "0.updates.audioSrc"],
  [{ op: "updateItem", id: "clip-4", updates: { mediaId: "", thumbnailUrl: "https://example.invalid/t.png" } }, "0.updates.thumbnailUrl"],
  [{ op: "addText", text: "Visit https://example.invalid for more" }, "0.text"],
  [{ op: "addItem", item: { type: "shape", trackId: "t-1", from: 0, durationInFrames: 30, label: "x", shapeType: "rectangle", fillColor: 'image-set("pixel?who=example.invalid" 1x)' } }, "0.item.fillColor"],
  [{ op: "addItem", item: { id: 'x),image-set("example.invalid" 1x)', type: "shape", trackId: "t-1", from: 0, durationInFrames: 30, label: "m", shapeType: "rectangle", isMask: true } }, "0.item.id"],
  [{ op: "addMarkers", markers: [{ frame: 0, label: "https://example.invalid" }] }, "0.markers.0.label"],
  [{ op: "updateItem", id: "clip-5", updates: { future: { nested: ["//example.invalid/x"] } } }, "0.updates.future.nested.0"],
  [{ op: "updateItem", id: "clip-6", updates: { textOverrides: { "https://example.invalid": "x" } } }, "0.updates.textOverrides"],
]
/** No part of what was refused is ever said back. */
const NEVER_SAID = /example\.invalid|content\/other-project|data:application/

let open: TestApp | null = null
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["crew"]
})
afterEach(async () => {
  vi.unstubAllEnvs()
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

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
  }, opts)
  return open
}

function tools(t: TestApp, session: McpSession = newSession({ userId: ME, scopes: ["editor:read", "editor:write"], clientName: "Example App", callerAuthKind: "app_token", callerAppId: "app-1" })) {
  const server = buildServer()
  registerEditorEditTools({ server, session, fastify: t.app })
  registerEditorCrewTools({ server, session, fastify: t.app })
  return (name: string, args: Record<string, unknown>) => callTool(server, name, args)
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const commands = (t: TestApp, tab: Tab, kind: string, args: Record<string, unknown>) =>
  agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/commands`, payload: { kind, args } })

describe("operations with an address or a file path, from a connected app", () => {
  it("an apply is refused at the field, as validation_error, and the tab gets nothing", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { grant: "edit", commandKinds: KINDS })
    for (const [op, field] of HOSTILE) {
      const res = await commands(t, tab, "apply", { label: "Tidy up", ops: [op], expectRevision: 7 })
      expect(res.statusCode, res.body).toBe(400)
      const { error } = res.json() as { error: { code: string; message: string; recovery: string; details: { issue: string } } }
      expect(error.code).toBe("validation_error")
      expect(error.details.issue.startsWith(`args.ops.${field}: `), error.details.issue).toBe(true)
      expect(res.body).not.toMatch(NEVER_SAID)
    }
    // One bad operation among good ones refuses the batch whole, naming it by its index.
    const mixed = await commands(t, tab, "apply", { label: "Tidy up", ops: [...FIXTURE.benign.slice(0, 3), HOSTILE[0]![0]], expectRevision: 7 })
    expect(mixed.statusCode).toBe(400)
    expect((mixed.json() as { error: { details: { issue: string } } }).error.details.issue).toBe(`args.ops.3.item.src: ${OP_REFUSALS.source_key}`)
    // Every problem is named, each with its operation, field, rule and what to write instead: one round fixes the batch.
    const several = await commands(t, tab, "apply", { label: "Tidy up", ops: HOSTILE.map(([op]) => op), expectRevision: 7 })
    const told = (several.json() as { error: { details: { problems: Array<{ op: number; field: string; rule: string; hint: string }> } } }).error.details.problems
    expect(told.map(({ op, field }) => `${op}.${field}`)).toEqual(expect.arrayContaining(HOSTILE.map(([, field], i) => `${i}${field.slice(1)}`)))
    expect(told.every(({ rule, hint }) => typeof rule === "string" && hint === OP_REFUSALS[rule as keyof typeof OP_REFUSALS])).toBe(true)
    expect(several.body).not.toMatch(NEVER_SAID)
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a show's edit is refused the same way, drawing nothing", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { grant: "edit", commandKinds: KINDS })
    for (const [op, field] of HOSTILE) {
      const res = await commands(t, tab, "show", { agent: "trimmer", note: "Tidying", say: "Tidying up", edit: { label: "Tidy", ops: [op], expectRevision: 8 } })
      expect(res.statusCode, res.body).toBe(400)
      expect((res.json() as { error: { details: { issue: string } } }).error.details.issue.startsWith(`args.edit.ops.${field}: `)).toBe(true)
      expect(res.body).not.toMatch(NEVER_SAID)
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("through editor_apply_edits and editor_show, the agent is told the field and what to do instead, and the tab gets nothing", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { grant: "edit", commandKinds: KINDS })
    const call = tools(t)
    const applied = await call("editor_apply_edits", { session_id: tab.sessionId, label: "Tidy up", ops: HOSTILE.slice(0, 4).map(([op]) => op), expect_revision: 7 })
    expect(applied.isError).toBe(true)
    const said = textOf(applied)
    expect(said).not.toMatch(NEVER_SAID)
    const error = (JSON.parse(said) as { error: { code: string; message: string; details: { issue: string } } }).error
    expect(error.code).toBe("validation_error")
    expect(error.details.issue).toBe(`args.ops.0.item.src: ${OP_REFUSALS.source_key}`)
    expect(error.message).toContain("editor_add_media")
    expect(error.message).toContain("placeMedia or addClip")
    // A show names the field in the editor's own spelling, not the tools' (`trackId`, never `track_id`).
    const shown = await call("editor_show", {
      session_id: tab.sessionId,
      agent: "trimmer",
      note: "Tidying",
      highlights: [{ track_id: "t1", from: 0, to: 10 }],
      edit: { label: "Tidy", ops: [{ op: "moveItem", id: "clip-1", from: 0, trackId: "//example.invalid/x" }], expect_revision: 8 },
    })
    expect(shown.isError).toBe(true)
    expect(textOf(shown)).not.toMatch(NEVER_SAID)
    expect((JSON.parse(textOf(shown)) as { error: { details: { issue: string } } }).error.details.issue).toBe(`args.edit.ops.0.trackId: ${OP_REFUSALS.id_shape}`)
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a placement's track is one of the editor's track ids, never anything else", async () => {
    // This deployment's own storage: the file itself passes, so only the track can be refused.
    vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
    vi.stubEnv("R2_PUBLIC_FALLBACK_DOMAIN", "")
    const t = await testApp()
    const tab = await pairedTab(t, { grant: "edit", commandKinds: KINDS })
    const item = { assetId: "a-1", url: "https://cdn.example.com/videos/x.mp4", name: "x.mp4", mime: "video/mp4" }
    for (const trackId of ["https://example.invalid/track", "//example.invalid", "track 1", "a.b"]) {
      const res = await commands(t, tab, "add_media", { items: [item], place: { atSeconds: 0, trackId } })
      expect(res.statusCode, trackId).toBe(400)
      expect((res.json() as { error: { details: { issue: string } } }).error.details.issue).toMatch(/^args\.place\.trackId: /)
    }
    expect(tab.commands).toEqual([])
    // A track id of the editor's goes through.
    const place = { atSeconds: 0, trackId: "e2366239-9f75-4779-9273-602749030af1" }
    const placed = await roundTrip(t, tab, "add_media", { items: [item], place }, { ok: true, result: { placed: true } })
    expect(placed.res.statusCode, placed.res.body).toBe(200)
    expect(placed.command.args).toMatchObject({ place })
    await tab.detach()
  })

  it("nothing of a refused operation is logged", async () => {
    const lines: string[] = []
    const logStream = new PassThrough()
    logStream.on("data", (chunk: Buffer) => lines.push(chunk.toString("utf8")))
    const t = await testApp({ logStream })
    const tab = await pairedTab(t, { grant: "edit", commandKinds: KINDS })
    for (const [op] of HOSTILE) await commands(t, tab, "apply", { label: "Tidy up", ops: [op], expectRevision: 7 })
    await tools(t)("editor_apply_edits", { session_id: tab.sessionId, label: "Tidy up", ops: [HOSTILE[0]![0]], expect_revision: 7 })
    await until(() => lines.length > 0)
    expect(lines.join("")).not.toMatch(NEVER_SAID)
    await tab.detach()
  })
})

describe("ordinary operations", () => {
  it("every operation the editor takes reaches the tab exactly as the app sent it", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { grant: "edit", commandKinds: KINDS })
    const call = tools(t)
    const ops = FIXTURE.benign.slice(0, 200)
    const pending = call("editor_apply_edits", { session_id: tab.sessionId, label: "Rough cut", ops, expect_revision: 7 })
    await until(() => tab.commands.length > 0)
    const command = tab.commands.at(-1)!
    expect(command.kind).toBe("apply")
    expect((command.args as { ops: unknown }).ops).toEqual(ops)
    const replied = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${tab.sessionId}/replies`,
      headers: { ...jwt(), "x-editor-panel": tab.panelSecret },
      payload: { commandId: command.commandId, ok: true, result: { applied: true, revision: 8, results: [] } },
    })
    expect(replied.statusCode, replied.body).toBe(204)
    expect((await pending).isError).toBeUndefined()
    await tab.detach()
  })
})
