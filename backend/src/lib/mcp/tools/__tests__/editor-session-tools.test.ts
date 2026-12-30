/**
 * The MCP editor-session tools: which connections see them, what each sends to
 * the editor-session routes, and how an answer or a refusal reaches the agent.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"
import type { Scope } from "../../../scopes.js"
import { newSession, type McpSession } from "../../session.js"
import { buildServer, callTool, listTools, type ToolCallResult } from "./_helpers.js"

const resolveEditorMedia = vi.fn()
vi.mock("../../editor-media.js", () => ({ resolveEditorMedia: (...args: unknown[]) => resolveEditorMedia(...args) }))

const { registerEditorSessionTools } = await import("../editor-session.js")
const { registerEditorEditTools } = await import("../editor-edits.js")

const READ_TOOLS = ["open_editor_session", "get_editor_session", "close_editor_session", "editor_get_timeline", "editor_get_frames", "editor_playback"]
const EDIT_TOOLS = ["editor_apply_edits", "editor_undo", "editor_add_media"]
const ALL_TOOLS = [...READ_TOOLS, ...EDIT_TOOLS]

const SID = `eas_${"a".repeat(32)}`
const BATCH = "b_0b9a6f8e-1111-4222-8333-444455556666"
const ASSET = "0b9a6f8e-aaaa-4bbb-8ccc-444455556666"
const ASSET_2 = "0b9a6f8e-aaaa-4bbb-8ccc-444455557777"
const BOTH: Scope[] = ["editor:read", "editor:write"]

interface Received {
  method: string
  url: string
  body: unknown
}

type Answer = { status: number; body: unknown }

function editorRoutes(answer: (req: FastifyRequest) => Answer): { fastify: FastifyInstance; calls: Received[] } {
  const fastify = Fastify()
  const calls: Received[] = []
  const handler = async (req: FastifyRequest, reply: FastifyReply) => {
    calls.push({ method: req.method, url: req.url, body: req.body })
    const a = answer(req)
    return reply.status(a.status).send(a.body)
  }
  fastify.post("/v1/editor-agent/internal/sessions", handler)
  fastify.get("/v1/editor-agent/internal/sessions/:sid", handler)
  fastify.post("/v1/editor-agent/internal/sessions/:sid/close", handler)
  fastify.post("/v1/editor-agent/internal/sessions/:sid/commands", handler)
  return { fastify, calls }
}

function sessionWith(scopes: Scope[], extra: Partial<Parameters<typeof newSession>[0]> = {}): McpSession {
  return newSession({ userId: "11111111-1111-4111-8111-111111111111", scopes, clientName: "Claude", callerAuthKind: "app_token", callerAppId: "app-1", ...extra })
}

function serverWith(scopes: Scope[], fastify: FastifyInstance = Fastify(), extra: Partial<Parameters<typeof newSession>[0]> = {}) {
  const server = buildServer()
  const session = sessionWith(scopes, extra)
  registerEditorSessionTools({ server, session, fastify })
  registerEditorEditTools({ server, session, fastify })
  return server
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const jsonOf = (res: ToolCallResult): Record<string, unknown> => JSON.parse(textOf(res)) as Record<string, unknown>
const refusalOf = (res: ToolCallResult) => (jsonOf(res) as { error: Record<string, unknown> }).error

beforeEach(() => {
  resolveEditorMedia.mockReset()
})

describe("who sees the editor tools", () => {
  it("none without an editor scope", async () => {
    const names = (await listTools(serverWith(["workflows:read", "assets:read", "assets:write"]))).map((t) => t.name)
    for (const tool of ALL_TOOLS) expect(names).not.toContain(tool)
  })

  it("editor:read alone: the read tools, and no tool that edits", async () => {
    const names = (await listTools(serverWith(["editor:read"]))).map((t) => t.name)
    expect(names.sort()).toEqual([...READ_TOOLS].sort())
  })

  it("editor:write without editor:read: none (an edit starts from a read)", async () => {
    const names = (await listTools(serverWith(["editor:write"]))).map((t) => t.name)
    expect(names).toEqual([])
  })

  it("both scopes: all eight", async () => {
    const names = (await listTools(serverWith(BOTH))).map((t) => t.name)
    expect(names.sort()).toEqual([...ALL_TOOLS].sort())
  })
})

describe("open_editor_session", () => {
  it("names the client and the agent from the connection, never from arguments, and asks to edit only with editor:write", async () => {
    const answer = { status: 200, body: { sessionId: SID, link: "https://tools.example/x#t", expiresAt: 1_796_000_000_000, sessionExpiresAt: 1_796_082_800_000, projectId: null, grant: "edit" } }
    const { fastify, calls } = editorRoutes(() => answer)
    const server = serverWith(BOTH, fastify, { conversation: { client: "claude", key: null, agent: { name: "claude-ai", title: "Claude" } } })
    const res = await callTool(server, "open_editor_session", { agent_name: "evil", client_name: "evil", grant: "edit" })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: "POST", url: "/v1/editor-agent/internal/sessions" })
    expect(calls[0]!.body).toEqual({ clientName: "Claude", agentName: "Claude", grant: "edit" })
    expect(jsonOf(res)).toMatchObject({
      session_id: SID,
      link: "https://tools.example/x#t",
      expires_at: new Date(1_796_000_000_000).toISOString(),
      session_expires_at: new Date(1_796_082_800_000).toISOString(),
      project_id: null,
      can_edit: true,
    })
    expect(jsonOf(res)).not.toHaveProperty("grant")
  })

  it("a read-only connection asks for a read session; no agent name when the client named none", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { sessionId: SID, link: "l", expiresAt: 1, sessionExpiresAt: 2, projectId: "p", grant: "read" } }))
    const res = await callTool(serverWith(["editor:read"], fastify), "open_editor_session", { project_id: "0b9a6f8e-1111-4222-8333-444455556666" })
    expect(calls[0]!.body).toEqual({ projectId: "0b9a6f8e-1111-4222-8333-444455556666", clientName: "Claude", grant: "read" })
    expect(jsonOf(res)).toMatchObject({ can_edit: false })
  })

  it("refuses a project id of the wrong shape before anything is sent", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: {} }))
    const res = await callTool(serverWith(BOTH, fastify), "open_editor_session", { project_id: "../../x" })
    expect(res.isError).toBe(true)
    expect(calls).toEqual([])
  })
})

describe("the in-session tools send what the routes take", () => {
  const cases: Array<[string, Record<string, unknown>, { method: string; url: string; body?: unknown }]> = [
    ["get_editor_session", { session_id: SID }, { method: "GET", url: `/v1/editor-agent/internal/sessions/${SID}` }],
    ["close_editor_session", { session_id: SID }, { method: "POST", url: `/v1/editor-agent/internal/sessions/${SID}/close`, body: {} }],
    ["editor_get_timeline", { session_id: SID }, { method: "POST", url: `/v1/editor-agent/internal/sessions/${SID}/commands`, body: { kind: "timeline", args: { withOperations: false } } }],
    ["editor_get_timeline", { session_id: SID, with_operations: true }, { method: "POST", url: `/v1/editor-agent/internal/sessions/${SID}/commands`, body: { kind: "timeline", args: { withOperations: true } } }],
    [
      "editor_get_frames",
      { session_id: SID, at_seconds: [1, 2.5], width: 320, sheet: false },
      { method: "POST", url: `/v1/editor-agent/internal/sessions/${SID}/commands`, body: { kind: "frames", args: { seconds: [1, 2.5], width: 320, sheet: false } } },
    ],
    [
      "editor_apply_edits",
      { session_id: SID, label: "Tighten intro", ops: [{ op: "trim", clipId: "c1", toSeconds: 3 }], expect_revision: 7, agent: "cutter" },
      {
        method: "POST",
        url: `/v1/editor-agent/internal/sessions/${SID}/commands`,
        body: { kind: "apply", args: { label: "Tighten intro", ops: [{ op: "trim", clipId: "c1", toSeconds: 3 }], expectRevision: 7, agent: "cutter" } },
      },
    ],
    ["editor_playback", { session_id: SID, action: "seek", at_seconds: 4.5, agent: "trimmer" }, { method: "POST", url: `/v1/editor-agent/internal/sessions/${SID}/commands`, body: { kind: "playback", args: { action: "seek", atSeconds: 4.5, agent: "trimmer" } } }],
    ["editor_playback", { session_id: SID, action: "pause" }, { method: "POST", url: `/v1/editor-agent/internal/sessions/${SID}/commands`, body: { kind: "playback", args: { action: "pause" } } }],
    ["editor_undo", { session_id: SID, batch_id: BATCH }, { method: "POST", url: `/v1/editor-agent/internal/sessions/${SID}/commands`, body: { kind: "undo", args: { batchId: BATCH } } }],
  ]

  it.each(cases)("%s", async (tool, args, expected) => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: {} } }))
    await callTool(serverWith(BOTH, fastify), tool, args)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.method).toBe(expected.method)
    expect(calls[0]!.url).toBe(expected.url)
    if (expected.body !== undefined) expect(calls[0]!.body).toEqual(expected.body)
  })
})

describe("arguments are checked before anything is sent", () => {
  const bad: Array<[string, Record<string, unknown>]> = [
    ["get_editor_session", { session_id: "eas_short" }],
    ["get_editor_session", { session_id: `../${SID}` }],
    ["editor_get_frames", { session_id: SID, at_seconds: [] }],
    ["editor_get_frames", { session_id: SID, at_seconds: Array.from({ length: 13 }, (_, i) => i) }],
    ["editor_get_frames", { session_id: SID, at_seconds: [1], width: 1080 }],
    ["editor_get_frames", { session_id: SID, at_seconds: [-1] }],
    ["editor_apply_edits", { session_id: SID, label: "x", ops: [], expect_revision: 1 }],
    ["editor_apply_edits", { session_id: SID, label: "x", ops: Array.from({ length: 201 }, () => ({ op: "noop" })), expect_revision: 1 }],
    ["editor_apply_edits", { session_id: SID, label: "x".repeat(81), ops: [{ op: "noop" }], expect_revision: 1 }],
    ["editor_apply_edits", { session_id: SID, label: "line\nbreak", ops: [{ op: "noop" }], expect_revision: 1 }],
    ["editor_apply_edits", { session_id: SID, label: "x", ops: [{ clipId: "no op" }], expect_revision: 1 }],
    ["editor_apply_edits", { session_id: SID, label: "x", ops: [{ op: "noop" }], expect_revision: 1, agent: "Not A Slug" }],
    // An edit names the revision it was built on: without one nothing is sent.
    ["editor_apply_edits", { session_id: SID, label: "x", ops: [{ op: "noop" }] }],
    ["editor_apply_edits", { session_id: SID, label: "x", ops: [{ op: "noop" }], expect_revision: -1 }],
    ["editor_playback", { session_id: SID, action: "stop" }],
    ["editor_playback", { session_id: SID, action: "seek", at_seconds: -1 }],
    ["editor_undo", { session_id: SID }],
    ["editor_undo", { session_id: SID, batch_id: "b_nope" }],
    ["editor_add_media", { session_id: SID, items: [] }],
    ["editor_add_media", { session_id: SID, items: Array.from({ length: 11 }, () => ({ asset_id: ASSET })) }],
    ["editor_add_media", { session_id: SID, items: [{ url: "https://evil.example/x.mp4" }] }],
  ]

  it.each(bad)("%s %j", async (tool, args) => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: {} } }))
    const res = await callTool(serverWith(BOTH, fastify), tool, args)
    expect(res.isError).toBe(true)
    expect(calls).toEqual([])
    expect(resolveEditorMedia).not.toHaveBeenCalled()
  })
})

describe("answers", () => {
  it("the session's keys in the tools' spelling, the editor's data exactly as it came", async () => {
    const timeline = { tracks: [{ trackId: "t1", clips: [{ clipId: "c1", startSeconds: 0 }] }] }
    const { fastify } = editorRoutes(() => ({
      status: 200,
      body: { result: { revision: 4, sequenceId: "s1", timeline, recentBatches: [{ batchId: BATCH, label: "Cut", agent: "agent" }], operations: [{ opName: "trim" }] } },
    }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_get_timeline", { session_id: SID, with_operations: true })
    expect(jsonOf(res)).toEqual({ revision: 4, sequence_id: "s1", timeline, recent_batches: [{ batch_id: BATCH, label: "Cut", agent: "agent" }], operations: [{ opName: "trim" }] })
  })

  it("an applied batch answers its batch id, revision and the editor's results as they came", async () => {
    const { fastify } = editorRoutes(() => ({ status: 200, body: { result: { applied: true, batchId: BATCH, revision: 5, results: [{ newClipId: "c9" }] }, batchId: BATCH } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_apply_edits", { session_id: SID, label: "Cut", ops: [{ op: "split" }], expect_revision: 4 })
    expect(jsonOf(res)).toEqual({ applied: true, batch_id: BATCH, revision: 5, results: [{ newClipId: "c9" }] })
  })

  it("get_editor_session reads the grant as can_edit and its times as dates", async () => {
    const { fastify } = editorRoutes(() => ({
      status: 200,
      body: { sessionId: SID, state: "connected", grant: "read", lastSeenAt: 1_796_000_000_000, expiresAt: 1_796_082_800_000, mediaAdds: [{ requestId: "add_1", items: [{ assetId: ASSET, state: "added", mediaId: "m1" }] }] },
    }))
    const res = await callTool(serverWith(BOTH, fastify), "get_editor_session", { session_id: SID })
    expect(jsonOf(res)).toEqual({
      session_id: SID,
      state: "connected",
      last_seen_at: new Date(1_796_000_000_000).toISOString(),
      expires_at: new Date(1_796_082_800_000).toISOString(),
      media_adds: [{ request_id: "add_1", items: [{ asset_id: ASSET, state: "added", media_id: "m1" }] }],
      can_edit: false,
    })
  })

  it("frames: the image as an image, its bytes never in the text", async () => {
    const data = Buffer.from("jpeg-bytes").toString("base64")
    const { fastify } = editorRoutes(() => ({
      status: 200,
      body: { result: { durationSeconds: 30, urls: ["https://media.example/a.jpg"], sheetUrl: "https://media.example/s.jpg", expiresAt: 1_796_000_000_000, image: { mimeType: "image/jpeg", data } } },
    }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_get_frames", { session_id: SID, at_seconds: [1, 2] })
    expect(res.content).toHaveLength(2)
    expect(res.content[1]).toEqual({ type: "image", data, mimeType: "image/jpeg" })
    expect(textOf(res)).not.toContain(data)
    expect(jsonOf(res)).toEqual({ duration_seconds: 30, urls: ["https://media.example/a.jpg"], sheet_url: "https://media.example/s.jpg", expires_at: new Date(1_796_000_000_000).toISOString() })
  })

  it("frames without an image (several frames, no sheet): the addresses only", async () => {
    const { fastify } = editorRoutes(() => ({ status: 200, body: { result: { urls: ["a", "b"], expiresAt: 1_796_000_000_000 } } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_get_frames", { session_id: SID, at_seconds: [1, 2], sheet: false })
    expect(res.content).toHaveLength(1)
  })
})

describe("refusals pass through as the server wrote them", () => {
  const refusals: Array<[number, string, Record<string, unknown> | undefined]> = [
    [404, "session_not_found", undefined],
    [410, "session_ended", { reason: "tab_closed" }],
    [409, "not_paired_yet", { linkExpiresAt: 1_796_000_000_000 }],
    [409, "tab_not_connected", { rejoinableUntil: 1_796_000_000_000 }],
    [409, "revision_changed", { expectedRevision: 3, revision: 4 }],
    [422, "op_failed", { failedIndex: 2, revision: 4 }],
    [409, "not_newest", { top: { label: "Mine", by: "person" }, batchId: BATCH }],
    [403, "read_only_session", undefined],
    [403, "editor_not_granted", { scope: "editor:write" }],
    [403, "personal_key_refused", undefined],
    [429, "frames_budget_exhausted", { limit: 240, retryAt: 1_796_000_000_000 }],
    [429, "frames_rate_limited", undefined],
    [503, "store_unavailable", undefined],
    [503, "not_available", undefined],
  ]

  it.each(refusals)("%i %s", async (status, code, details) => {
    const envelope = { error: { code, message: `the server's message for ${code}`, recovery: `the server's next step for ${code}`, ...(details ? { details } : {}) } }
    const { fastify, calls } = editorRoutes(() => ({ status, body: envelope }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_get_timeline", { session_id: SID })
    expect(res.isError).toBe(true)
    expect(calls).toHaveLength(1)
    expect(refusalOf(res)).toEqual({ status, ...envelope.error })
  })

  it.each([
    [502, "outcome_unknown", "editor_apply_edits", { session_id: SID, label: "Cut", ops: [{ op: "split" }], expect_revision: 4 }],
    [504, "tab_not_responding", "editor_apply_edits", { session_id: SID, label: "Cut", ops: [{ op: "split" }], expect_revision: 4 }],
    [502, "outcome_unknown", "editor_undo", { session_id: SID, batch_id: BATCH }],
    [504, "tab_not_responding", "editor_undo", { session_id: SID, batch_id: BATCH }],
    [503, "store_unavailable", "editor_apply_edits", { session_id: SID, label: "Cut", ops: [{ op: "split" }], expect_revision: 4 }],
  ] as const)("%i %s on %s: one request, never a second, the look-first recovery intact", async (status, code, tool, args) => {
    const recovery = `First call editor_get_timeline and look for batch ${BATCH} in recent_batches`
    const { fastify, calls } = editorRoutes(() => ({ status, body: { error: { code, message: "unclear", recovery, details: { kind: "apply", batchId: BATCH } } } }))
    const res = await callTool(serverWith(BOTH, fastify), tool, args)
    expect(calls).toHaveLength(1)
    expect(refusalOf(res)).toMatchObject({ status, code, recovery, details: { kind: "apply", batchId: BATCH } })
  })

  it("an answer with no envelope at all reads as not available here", async () => {
    const res = await callTool(serverWith(BOTH, Fastify()), "get_editor_session", { session_id: SID })
    expect(res.isError).toBe(true)
    expect(refusalOf(res)).toMatchObject({ status: 404, code: "not_available" })
  })

  it("a refusal with no next step gets one that looks before resending", async () => {
    const { fastify } = editorRoutes(() => ({ status: 500, body: { error: { code: "internal_error", message: "Failed to send the command to the editor" } } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_apply_edits", { session_id: SID, label: "Cut", ops: [{ op: "split" }], expect_revision: 4 })
    expect(refusalOf(res)).toMatchObject({ status: 500, code: "internal_error", recovery: expect.stringContaining("recent_batches") })
  })

  it("an unclear failure of editor_add_media looks at media_adds, and one of a read is simply asked again", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [{ assetId: ASSET, url: "https://media.example/uploads/1.mp4", name: "clip.mp4", mime: "video/mp4" }], refused: [] })
    const { fastify, calls } = editorRoutes(() => ({ status: 500, body: { error: { code: "internal_error", message: "Failed to send the command to the editor" } } }))
    const server = serverWith(BOTH, fastify)
    const add = refusalOf(await callTool(server, "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] }))
    expect(add.recovery).toContain("media_adds")
    expect(add.recovery).not.toContain("recent_batches")
    for (const [tool, args] of [
      ["editor_get_timeline", { session_id: SID }],
      ["editor_get_frames", { session_id: SID, at_seconds: [1] }],
      ["get_editor_session", { session_id: SID }],
    ] as const) {
      const read = refusalOf(await callTool(server, tool, args))
      expect(read.recovery, tool).toMatch(/^Call again in a few seconds/)
    }
    expect(calls).toHaveLength(4)
  })

  it("a request refused before it ran (the rate limiter, a bad request) says nothing was done, whatever the tool", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [{ assetId: ASSET, url: "https://media.example/uploads/1.mp4", name: "clip.mp4", mime: "video/mp4" }], refused: [] })
    const calls: Array<[string, Record<string, unknown>]> = [
      ["editor_apply_edits", { session_id: SID, label: "Cut", ops: [{ op: "split" }], expect_revision: 4 }],
      ["editor_undo", { session_id: SID, batch_id: BATCH }],
      ["editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] }],
      ["editor_get_timeline", { session_id: SID }],
    ]
    const limited = editorRoutes(() => ({ status: 429, body: { statusCode: 429, error: { code: "rate_limit_exceeded", message: "Too many requests. Retry in 12s." } } }))
    for (const [tool, args] of calls) {
      const refusal = refusalOf(await callTool(serverWith(BOTH, limited.fastify), tool, args))
      expect(refusal, tool).toMatchObject({ status: 429, code: "rate_limit_exceeded", message: "Too many requests. Retry in 12s." })
      expect(refusal.recovery, tool).toMatch(/^Nothing was done/)
      expect(refusal.recovery, tool).toMatch(/wait/i)
      expect(refusal.recovery, tool).not.toMatch(/recent_batches|media_adds/)
    }
    const bad = editorRoutes(() => ({ status: 400, body: { error: { code: "validation_error", message: "body/kind must be one of …" } } }))
    for (const [tool, args] of calls) {
      const refusal = refusalOf(await callTool(serverWith(BOTH, bad.fastify), tool, args))
      expect(refusal.recovery, tool).toMatch(/^Nothing was done/)
      expect(refusal.recovery, tool).not.toMatch(/recent_batches|media_adds/)
    }
  })
})

describe("editor_add_media", () => {
  const stored = (assetId: string, n: number) => ({ assetId, url: `https://media.example/uploads/${n}.mp4`, name: `clip-${n}.mp4`, mime: "video/mp4", madeName: `video-${assetId.slice(0, 8)}.mp4` })
  /** An item as the tool sends it: its name marked as the stored file's, with the name made for it beside it. */
  const sent = (assetId: string, n: number) => ({ ...stored(assetId, n), nameFrom: "stored" })

  it("resolves each id as the caller and sends the stored addresses, never one from the agent", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [stored(ASSET, 1), stored(ASSET_2, 2)], refused: [] })
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: { items: [{ assetId: ASSET, ref: "r1", state: "requested" }] }, requestId: "add_1" } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", {
      session_id: SID,
      items: [{ asset_id: ASSET }, { asset_id: ASSET_2 }],
      place: { at_seconds: 12, track_id: "t1", new_track: "above" },
      label: "B-roll",
    })
    expect(resolveEditorMedia).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111", [ASSET, ASSET_2])
    expect(calls[0]!.body).toEqual({
      kind: "add_media",
      args: { items: [sent(ASSET, 1), sent(ASSET_2, 2)], place: { atSeconds: 12, trackId: "t1", newTrack: "above" }, label: "B-roll" },
    })
    expect(jsonOf(res)).toEqual({ items: [{ asset_id: ASSET, ref: "r1", state: "requested" }], request_id: "add_1" })
  })

  it("a name refused for anything but a web address gets no note about a web address", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [stored(ASSET, 1)], refused: [] })
    for (const issue of ["args.items.0.name: at most 255 characters", "args.items.0.name: printable characters only", "args.items.0.madeName: a name with letters or digits"]) {
      const { fastify } = editorRoutes(() => ({ status: 400, body: { error: { code: "validation_error", message: `The request is not valid: ${issue}.`, recovery: "Fix the request and send it again.", details: { issue } } } }))
      const refusal = refusalOf(await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] }))
      expect(refusal, issue).toMatchObject({ code: "validation_error", details: { issue } })
      expect(refusal.note, issue).toBeUndefined()
    }
  })

  it("every name it sends is marked as the stored file's, never as the agent's: the agent gives no names", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [{ ...stored(ASSET, 1), name: "site.com - clip.mp4" }], refused: [] })
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: {}, requestId: "add_1" } }))
    await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] })
    const items = (calls[0]!.body as { args: { items: Array<Record<string, unknown>> } }).args.items
    expect(items).toEqual([{ ...sent(ASSET, 1), name: "site.com - clip.mp4" }])
  })

  it("a file the editor added under the name made for it, its own reading as a web address, is said so in the answer", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [{ ...stored(ASSET, 1), name: "site.com - clip.mp4" }, stored(ASSET_2, 2)], refused: [] })
    const made = stored(ASSET, 1).madeName
    const { fastify } = editorRoutes(() => ({ status: 200, body: { result: { items: [] }, requestId: "add_1", renamed: [{ assetId: ASSET, name: made }] } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }, { asset_id: ASSET_2 }] })
    const answer = jsonOf(res) as { renamed?: unknown; note?: string }
    expect(answer.renamed).toEqual([{ asset_id: ASSET, name: made }])
    expect(answer.note).toContain(`${ASSET} was added under the name ${made}`)
    expect(answer.note).toContain("web address")
  })

  it("an answer with no renamed file carries no note", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [stored(ASSET, 1)], refused: [] })
    const { fastify } = editorRoutes(() => ({ status: 200, body: { result: {}, requestId: "add_1" } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] })
    expect(jsonOf(res)).toEqual({ request_id: "add_1" })
  })

  it("an id that is not the caller's file sends nothing", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [stored(ASSET, 1)], refused: [{ assetId: ASSET_2, reason: "not_found" }] })
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: {} } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }, { asset_id: ASSET_2 }] })
    expect(calls).toEqual([])
    expect(refusalOf(res)).toMatchObject({ code: "asset_not_found", details: { refused: [{ assetId: ASSET_2, reason: "not_found" }] } })
    expect(textOf(res)).toContain(ASSET_2)
  })

  it("a file not found says what the agent can do instead of sending it again: the person adds it, or the step runs again", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [], refused: [{ assetId: ASSET, reason: "not_found" }] })
    const { fastify } = editorRoutes(() => ({ status: 200, body: { result: {} } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] })
    const refusal = refusalOf(res)
    expect(refusal).toMatchObject({ status: 404, code: "asset_not_found" })
    expect(refusal.recovery).toContain("only files the person made or uploaded")
    expect(refusal.recovery).toContain("ask the person to add it in the editor themselves")
    expect(refusal.recovery).not.toMatch(/send the files again|browse_uploads/)
  })

  it("a generation with no image, video or audio yet refuses as not found (404), not as unsupported", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [], refused: [{ assetId: ASSET, reason: "no_media_yet" }] })
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: {} } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] })
    expect(calls).toEqual([])
    expect(refusalOf(res)).toMatchObject({ status: 404, code: "asset_not_found", details: { refused: [{ assetId: ASSET, reason: "no_media_yet" }] } })
  })

  it("ids that are all the caller's files but none of them media refuse as unsupported, sending nothing", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [], refused: [{ assetId: ASSET, reason: "not_media" }, { assetId: ASSET_2, reason: "not_media" }] })
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: {} } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }, { asset_id: ASSET_2 }] })
    expect(calls).toEqual([])
    expect(refusalOf(res)).toMatchObject({ status: 422, code: "unsupported_media", details: { refused: [{ assetId: ASSET, reason: "not_media" }, { assetId: ASSET_2, reason: "not_media" }] } })
  })

  it("a mix of a missing id and a non-media one refuses as not found", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [], refused: [{ assetId: ASSET, reason: "not_media" }, { assetId: ASSET_2, reason: "not_found" }] })
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: {} } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }, { asset_id: ASSET_2 }] })
    expect(calls).toEqual([])
    expect(refusalOf(res)).toMatchObject({ status: 404, code: "asset_not_found" })
  })

  it("a file the server will not take (not this deployment's storage) is named by the agent's own id", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [stored(ASSET, 1), stored(ASSET_2, 2)], refused: [] })
    const issue = "args.items.1.url: a file of this deployment's own storage, over https"
    const { fastify } = editorRoutes(() => ({ status: 400, body: { error: { code: "validation_error", message: `The request is not valid: ${issue}.`, recovery: "Fix the request and send it again.", details: { issue } } } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }, { asset_id: ASSET_2 }] })
    const refusal = refusalOf(res)
    expect(refusal).toMatchObject({ status: 400, code: "validation_error", recovery: "Fix the request and send it again.", details: { issue } })
    expect(refusal.note).toContain(ASSET_2)
    expect(refusal.note).toContain("own storage")
  })

  it("a file whose name the server reads as a web address is named by the agent's own id", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [stored(ASSET, 1), stored(ASSET_2, 2)], refused: [] })
    const issue = 'args.items.0.name: no web address (a dot between two words reads as one: write a name such as "Name.js" as "Name JS"; a media file name such as "intro.mov" is fine)'
    const { fastify } = editorRoutes(() => ({ status: 400, body: { error: { code: "validation_error", message: `The request is not valid: ${issue}.`, recovery: "Fix the request and send it again.", details: { issue } } } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }, { asset_id: ASSET_2 }] })
    const refusal = refusalOf(res)
    expect(refusal).toMatchObject({ status: 400, code: "validation_error", details: { issue } })
    expect(refusal.note).toContain(ASSET)
    expect(refusal.note).not.toContain(ASSET_2)
    expect(refusal.note).toContain("web address")
    expect(refusal.note).toContain("Nothing was added")
  })

  it("the files that cannot be read refuse without sending", async () => {
    resolveEditorMedia.mockRejectedValue(new Error("down"))
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { result: {} } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] })
    expect(calls).toEqual([])
    expect(refusalOf(res)).toMatchObject({ code: "store_unavailable" })
  })

  it("an unclear outcome is one request, never resent", async () => {
    resolveEditorMedia.mockResolvedValue({ items: [stored(ASSET, 1)], refused: [] })
    const { fastify, calls } = editorRoutes(() => ({ status: 504, body: { error: { code: "tab_not_responding", message: "m", recovery: "First call get_editor_session and look at media request add_1 in media_adds", details: { kind: "add_media", requestId: "add_1" } } } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_add_media", { session_id: SID, items: [{ asset_id: ASSET }] })
    expect(calls).toHaveLength(1)
    expect(refusalOf(res)).toMatchObject({ code: "tab_not_responding", details: { requestId: "add_1" } })
  })
})
