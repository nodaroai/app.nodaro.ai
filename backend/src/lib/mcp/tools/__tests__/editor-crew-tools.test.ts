/**
 * The MCP crew and show tools of an editor session: which connections see
 * them, what each sends to the editor-session routes (in the routes' own
 * spelling), and how an answer or a refusal reaches the agent.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"
import { config } from "../../../config.js"
import type { Scope } from "../../../scopes.js"
import { newSession } from "../../session.js"
import { registerEditorCrewTools } from "../editor-crew.js"
import { registerEditorEditTools } from "../editor-edits.js"
import { registerEditorSessionTools } from "../editor-session.js"
import { buildServer, callTool, listTools, type ToolCallResult } from "./_helpers.js"

const CREW_TOOLS = ["editor_set_crew", "editor_show"]
const SID = `eas_${"a".repeat(32)}`
const BATCH = "b_0b9a6f8e-1111-4222-8333-444455556666"
const BOTH: Scope[] = ["editor:read", "editor:write"]
const READ: Scope[] = ["editor:read"]
const CREW_URL = `/v1/editor-agent/internal/sessions/${SID}/crew`
const COMMANDS_URL = `/v1/editor-agent/internal/sessions/${SID}/commands`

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
  fastify.get("/v1/editor-agent/internal/sessions/:sid", handler)
  fastify.post("/v1/editor-agent/internal/sessions/:sid/commands", handler)
  fastify.put("/v1/editor-agent/internal/sessions/:sid/crew", handler)
  return { fastify, calls }
}

function serverWith(scopes: Scope[], fastify: FastifyInstance = Fastify()) {
  const server = buildServer()
  const session = newSession({ userId: "11111111-1111-4111-8111-111111111111", scopes, clientName: "Claude", callerAuthKind: "app_token", callerAppId: "app-1" })
  registerEditorSessionTools({ server, session, fastify })
  registerEditorEditTools({ server, session, fastify })
  registerEditorCrewTools({ server, session, fastify })
  return server
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const jsonOf = (res: ToolCallResult): Record<string, unknown> => JSON.parse(textOf(res)) as Record<string, unknown>
const refusalOf = (res: ToolCallResult) => (jsonOf(res) as { error: Record<string, unknown> }).error
const ok = () => ({ status: 200, body: { result: { shown: true } } })

// Crews on (EDITOR_AGENT_FEATURES=crew) unless a test turns them off: the tools exist only then.
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["crew"]
})
afterEach(() => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
})

describe("where crews are off (EDITOR_AGENT_FEATURES without crew)", () => {
  it("neither tool exists for any grant, and get_editor_session names no crew", async () => {
    config.EDITOR_AGENT_FEATURES = []
    for (const scopes of [READ, BOTH]) {
      const listed = await listTools(serverWith(scopes))
      const names = listed.map((t) => t.name)
      for (const tool of CREW_TOOLS) expect(names, scopes.join(" ")).not.toContain(tool)
      expect(listed.find((t) => t.name === "get_editor_session")?.description).not.toMatch(/crew/)
    }
  })

  it("a call to either is refused as a tool that does not exist, and nothing is sent", async () => {
    config.EDITOR_AGENT_FEATURES = []
    const { fastify, calls } = editorRoutes(ok)
    const server = serverWith(BOTH, fastify)
    expect((await callTool(server, "editor_set_crew", { session_id: SID, agents: [] })).isError).toBe(true)
    expect((await callTool(server, "editor_show", { session_id: SID, say: "Hi" })).isError).toBe(true)
    expect(calls).toEqual([])
  })

  it("with crews on, get_editor_session says it answers the crew", async () => {
    const listed = await listTools(serverWith(READ))
    expect(listed.find((t) => t.name === "get_editor_session")?.description).toMatch(/crew \(as editor_set_crew declared it\)/)
  })
})

describe("who sees the crew and show tools", () => {
  it("none without an editor scope, nor with editor:write alone", async () => {
    for (const scopes of [["workflows:read", "assets:read", "assets:write"], ["editor:write"]] as Scope[][]) {
      const names = (await listTools(serverWith(scopes))).map((t) => t.name)
      for (const tool of CREW_TOOLS) expect(names, scopes.join(" ")).not.toContain(tool)
    }
  })

  it("editor:read alone lists both: a reading agent can declare its crew and point at what it reads", async () => {
    const names = (await listTools(serverWith(READ))).map((t) => t.name)
    for (const tool of CREW_TOOLS) expect(names).toContain(tool)
    expect(names).not.toContain("editor_apply_edits")
  })

  it("both scopes list both", async () => {
    const names = (await listTools(serverWith(BOTH))).map((t) => t.name)
    for (const tool of CREW_TOOLS) expect(names).toContain(tool)
  })

  it("neither takes a web address anywhere: every place and id is a named place or an editor id, never a free string", async () => {
    const tools = (await listTools(serverWith(BOTH))).filter((t) => CREW_TOOLS.includes(t.name))
    const text = JSON.stringify(tools.map((t) => t.inputSchema))
    expect(text).not.toMatch(/"format":"uri"/)
    expect(text).not.toMatch(/"(url|link|href|address)"/i)
  })
})

describe("editor_set_crew", () => {
  it("sends the whole crew in the route's spelling with PUT, leaving out what the agent left out", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { crew: [], shown: true } }))
    await callTool(serverWith(READ, fastify), "editor_set_crew", {
      session_id: SID,
      agents: [{ agent: "researcher", name: "Researcher", color: "#0d9488", role: "Finds the best takes", home: "lane.video" }, { agent: "trimmer", name: "Trimmer" }],
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: "PUT", url: CREW_URL })
    expect(calls[0]!.body).toEqual({
      agents: [{ agent: "researcher", name: "Researcher", color: "#0d9488", role: "Finds the best takes", home: "lane.video" }, { agent: "trimmer", name: "Trimmer" }],
    })
  })

  it("an empty list clears the crew", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { crew: [], shown: true } }))
    const res = await callTool(serverWith(READ, fastify), "editor_set_crew", { session_id: SID, agents: [] })
    expect(calls[0]!.body).toEqual({ agents: [] })
    expect(jsonOf(res)).toEqual({ crew: [], shown: true })
  })

  it("answers the crew as stored, and whether the tab draws it, with the server's note when it does not", async () => {
    const crew = [{ agent: "trimmer", name: "Trimmer", color: "#a855f7", role: null, home: "lane.audio" }]
    const note = "The tab has not said it draws crews: an older panel draws the crew after a reload."
    const { fastify } = editorRoutes(() => ({ status: 200, body: { crew, shown: false, note } }))
    const res = await callTool(serverWith(READ, fastify), "editor_set_crew", { session_id: SID, agents: [{ agent: "trimmer", name: "Trimmer" }] })
    expect(res.isError).toBeFalsy()
    expect(jsonOf(res)).toEqual({ crew, shown: false, note })
  })

  const bad: Array<[string, Record<string, unknown>]> = [
    ["nine agents", { agents: Array.from({ length: 9 }, (_, n) => ({ agent: `a${n}`, name: `Agent ${n}` })) }],
    ["an id that is not an agent id", { agents: [{ agent: "Not An Id", name: "X" }] }],
    ["no name", { agents: [{ agent: "x" }] }],
    ["an empty name", { agents: [{ agent: "x", name: "" }] }],
    ["a short hex colour", { agents: [{ agent: "x", name: "X", color: "#fff" }] }],
    ["an eight-digit hex colour", { agents: [{ agent: "x", name: "X", color: "#ffffff00" }] }],
    ["a colour function", { agents: [{ agent: "x", name: "X", color: "rgb(1,2,3)" }] }],
    ["a named colour", { agents: [{ agent: "x", name: "X", color: "teal" }] }],
    ["a home that is not a lane", { agents: [{ agent: "x", name: "X", home: "tool.razor" }] }],
    ["no agents at all", {}],
  ]
  it.each(bad)("refuses %s before anything is sent", async (_, args) => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { crew: [], shown: true } }))
    const res = await callTool(serverWith(READ, fastify), "editor_set_crew", { session_id: SID, ...args })
    expect(res.isError).toBe(true)
    expect(calls).toEqual([])
  })

  const refusals: Array<[number, string, Record<string, unknown> | undefined]> = [
    [400, "reserved_agent", { agent: "cutter", field: "agent" }],
    [400, "color_unreadable", { agent: "x", color: "#111111", freeColors: ["#0d9488"] }],
    [400, "color_taken", { agent: "x", color: "#ff7a5d", takenBy: "cutter", takenByEditor: true, freeColors: ["#0d9488"] }],
    [400, "validation_error", { issue: "agents.0.name: no web address" }],
    [429, "crew_rate_limited", { retryAfterSeconds: 12 }],
    [410, "session_ended", { reason: "closed_by_person", by: "person" }],
    [404, "session_not_found", undefined],
    [403, "personal_key_refused", undefined],
    [503, "store_unavailable", undefined],
  ]
  it("a crew's validation issue names the agent's own arguments, which the route spells the same", async () => {
    const issue = "agents.0.name: no web address"
    const { fastify } = editorRoutes(() => ({ status: 400, body: { error: { code: "validation_error", message: `The request is not valid: ${issue}.`, recovery: "Fix the request and send it again.", details: { issue } } } }))
    const res = await callTool(serverWith(READ, fastify), "editor_set_crew", { session_id: SID, agents: [{ agent: "x", name: "X" }] })
    expect(refusalOf(res)).toMatchObject({ message: `The request is not valid: ${issue}.`, details: { issue } })
  })

  it.each(refusals)("passes on %i %s as the server wrote it, its details in their own spelling", async (status, code, details) => {
    const envelope = { error: { code, message: `the server's message for ${code}`, recovery: `the server's next step for ${code}`, ...(details ? { details } : {}) } }
    const { fastify, calls } = editorRoutes(() => ({ status, body: envelope }))
    const res = await callTool(serverWith(READ, fastify), "editor_set_crew", { session_id: SID, agents: [{ agent: "x", name: "X" }] })
    expect(res.isError).toBe(true)
    expect(calls).toHaveLength(1)
    expect(refusalOf(res)).toEqual({ status, ...envelope.error })
  })
})

describe("editor_show", () => {
  it("a show without an edit, on a connection granted reading only, reaches the route in its own spelling", async () => {
    const { fastify, calls } = editorRoutes(ok)
    const res = await callTool(serverWith(READ, fastify), "editor_show", {
      session_id: SID,
      agent: "researcher",
      at: { item_id: "i2" },
      gesture: { kind: "cut", track_id: "t1", from: 0, to: 48, duration_ms: 700 },
      mood: "needs-you",
      note: "This take has the best light",
      say: "Pointed at the second clip",
      highlights: [{ item_id: "i2" }, { track_id: "t1", from: 0, to: 48 }],
    })
    expect(res.isError).toBeFalsy()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: "POST", url: COMMANDS_URL })
    expect(calls[0]!.body).toEqual({
      kind: "show",
      args: {
        agent: "researcher",
        at: { itemId: "i2" },
        gesture: { kind: "cut", trackId: "t1", from: 0, to: 48, durationMs: 700 },
        mood: "needs-you",
        note: "This take has the best light",
        say: "Pointed at the second clip",
        highlights: [{ itemId: "i2" }, { trackId: "t1", from: 0, to: 48 }],
      },
    })
    expect(jsonOf(res)).toEqual({ shown: true })
  })

  it("leaves out what the agent left out: a bare say, under the default agent", async () => {
    const { fastify, calls } = editorRoutes(ok)
    await callTool(serverWith(READ, fastify), "editor_show", { session_id: SID, say: "Reading the timeline" })
    expect(calls[0]!.body).toEqual({ kind: "show", args: { say: "Reading the timeline" } })
  })

  it("an empty highlights list is sent, to clear the agent's highlights", async () => {
    const { fastify, calls } = editorRoutes(ok)
    await callTool(serverWith(READ, fastify), "editor_show", { session_id: SID, highlights: [] })
    expect(calls[0]!.body).toEqual({ kind: "show", args: { highlights: [] } })
  })

  const places: Array<[Record<string, unknown>, Record<string, unknown>]> = [
    [{ target: "timeline.item:i2" }, { target: "timeline.item:i2" }],
    [{ target: "tool.razor" }, { target: "tool.razor" }],
    [{ item_id: "i2" }, { itemId: "i2" }],
    [{ frame: 120 }, { frame: 120 }],
    [{ frame: 120, track_id: "t1" }, { frame: 120, trackId: "t1" }],
    [{ preview: { x: 0.25, y: 0.5 } }, { preview: { x: 0.25, y: 0.5 } }],
  ]
  it.each(places)("at %j reaches the route as %j", async (at, sent) => {
    const { fastify, calls } = editorRoutes(ok)
    await callTool(serverWith(READ, fastify), "editor_show", { session_id: SID, at })
    expect(calls[0]!.body).toEqual({ kind: "show", args: { at: sent } })
  })

  const gestures: Array<[Record<string, unknown>, Record<string, unknown>]> = [
    [{ kind: "click" }, { kind: "click" }],
    [
      { kind: "drag", to: { target: "lane.audio" }, label: "To the music", duration_ms: 900 },
      { kind: "drag", to: { target: "lane.audio" }, label: "To the music", durationMs: 900 },
    ],
    [{ kind: "drag", to: { frame: 30, track_id: "t2" } }, { kind: "drag", to: { frame: 30, trackId: "t2" } }],
    [{ kind: "type", text: "Opening titles", duration_ms: 1200 }, { kind: "type", text: "Opening titles", durationMs: 1200 }],
    [{ kind: "marquee", track_id: "t1", from: 0, to: 24 }, { kind: "marquee", trackId: "t1", from: 0, to: 24 }],
    [
      { kind: "lasso", points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.6 }], duration_ms: 1000 },
      { kind: "lasso", points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.6 }], durationMs: 1000 },
    ],
    [{ kind: "slide", from: 0.2, to: 0.8, duration_ms: 500 }, { kind: "slide", from: 0.2, to: 0.8, durationMs: 500 }],
    [{ kind: "cut", track_id: "t1", from: 10, to: 40 }, { kind: "cut", trackId: "t1", from: 10, to: 40 }],
    [
      { kind: "frame", from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, duration_ms: 800 },
      { kind: "frame", from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, durationMs: 800 },
    ],
    [{ kind: "progress", value: 0.4, label: "Captions" }, { kind: "progress", value: 0.4, label: "Captions" }],
  ]
  it.each(gestures)("gesture %j reaches the route as %j", async (gesture, sent) => {
    const { fastify, calls } = editorRoutes(ok)
    await callTool(serverWith(READ, fastify), "editor_show", { session_id: SID, gesture })
    expect(calls[0]!.body).toEqual({ kind: "show", args: { gesture: sent } })
  })

  it("a show with an edit sends the batch under its revision, and answers its batch id, the revision and the editor's results as they came", async () => {
    const { fastify, calls } = editorRoutes(() => ({
      status: 200,
      body: { result: { shown: true, applied: true, batchId: BATCH, revision: 5, results: [{ newItemId: "i9" }] }, batchId: BATCH },
    }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_show", {
      session_id: SID,
      agent: "trimmer",
      gesture: { kind: "cut", track_id: "t1", from: 0, to: 48 },
      say: "Cut 2 s of silence at the start",
      edit: { label: "Trim the opening", ops: [{ op: "trimItem", itemId: "i1", toFrame: 48 }], expect_revision: 4 },
    })
    expect(calls[0]!.body).toEqual({
      kind: "show",
      args: {
        agent: "trimmer",
        gesture: { kind: "cut", trackId: "t1", from: 0, to: 48 },
        say: "Cut 2 s of silence at the start",
        edit: { label: "Trim the opening", ops: [{ op: "trimItem", itemId: "i1", toFrame: 48 }], expectRevision: 4 },
      },
    })
    expect(jsonOf(res)).toEqual({ shown: true, applied: true, batch_id: BATCH, revision: 5, results: [{ newItemId: "i9" }] })
  })

  it("a note the tab held back answers note_held", async () => {
    const { fastify } = editorRoutes(() => ({ status: 200, body: { result: { shown: true, noteHeld: true } } }))
    const res = await callTool(serverWith(READ, fastify), "editor_show", { session_id: SID, note: "Looking here" })
    expect(jsonOf(res)).toEqual({ shown: true, note_held: true })
  })

  it("a show with an edit on a connection granted reading only is refused by the tool, naming editor:write, and nothing is sent", async () => {
    const { fastify, calls } = editorRoutes(ok)
    const res = await callTool(serverWith(READ, fastify), "editor_show", {
      session_id: SID,
      say: "Trimmed",
      edit: { label: "Trim", ops: [{ op: "trimItem" }], expect_revision: 1 },
    })
    expect(res.isError).toBe(true)
    expect(calls).toEqual([])
    const refusal = refusalOf(res)
    expect(refusal).toMatchObject({ status: 403, code: "editor_not_granted", details: { scope: "editor:write" } })
    expect(refusal.note).toMatch(/without edit/)
  })

  const bad: Array<[string, Record<string, unknown>]> = [
    ["an edit without expect_revision", { edit: { label: "Trim", ops: [{ op: "trimItem" }] } }],
    ["an edit with no operations", { edit: { label: "Trim", ops: [], expect_revision: 1 } }],
    ["a target with a slash", { at: { target: "timeline.item:a/b" } }],
    ["a target that is an address", { at: { target: "https://example.com/x" } }],
    ["an item id with a slash", { at: { item_id: "../x" } }],
    ["a drag to an address", { gesture: { kind: "drag", to: { target: "//example.com" } } }],
    ["an unknown gesture", { gesture: { kind: "wave" } }],
    ["a gesture longer than the draw may take", { gesture: { kind: "type", text: "Titles", duration_ms: 3001 } }],
    ["an unknown mood", { mood: "angry" }],
    ["a note over its length", { note: "x".repeat(81) }],
    ["a line over its length", { say: "x".repeat(121) }],
    ["nine highlights", { highlights: Array.from({ length: 9 }, (_, n) => ({ item_id: `i${n}` })) }],
    ["a point off the picture", { at: { preview: { x: 1.5, y: 0 } } }],
    ["an agent that is not an agent id", { agent: "Trim Bot", say: "Hi" }],
  ]
  it.each(bad)("refuses %s before anything is sent", async (_, args) => {
    const { fastify, calls } = editorRoutes(ok)
    const res = await callTool(serverWith(BOTH, fastify), "editor_show", { session_id: SID, ...args })
    expect(res.isError).toBe(true)
    expect(calls).toEqual([])
  })

  it.each([
    [409, "tab_outdated", undefined],
    [429, "shows_rate_limited", { retryAfterSeconds: 30 }],
    [400, "reserved_agent", { agent: "cutter", field: "agent" }],
    [403, "read_only_session", undefined],
    [409, "editor_too_old", undefined],
    [409, "revision_changed", { expectedRevision: 3, revision: 4 }],
    [409, "too_late", undefined],
  ] as const)("passes on %i %s as the server wrote it", async (status, code, details) => {
    const envelope = { error: { code, message: `the server's message for ${code}`, recovery: `the server's next step for ${code}`, ...(details ? { details } : {}) } }
    const { fastify, calls } = editorRoutes(() => ({ status, body: envelope }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_show", { session_id: SID, say: "Hi", edit: { label: "Trim", ops: [{ op: "trimItem" }], expect_revision: 3 } })
    expect(calls).toHaveLength(1)
    expect(refusalOf(res)).toEqual({ status, ...envelope.error })
  })

  const issues: Array<[string, string]> = [
    ["args.highlights.0.trackId: to after from", "args.highlights.0.track_id: to after from"],
    ["args.at.itemId: an item or track id", "args.at.item_id: an item or track id"],
    ["args.gesture.durationMs: too big", "args.gesture.duration_ms: too big"],
    ["args.edit.expectRevision: expected a number", "args.edit.expect_revision: expected a number"],
    ['args.gesture: Unrecognized key: "trackId"', 'args.gesture: Unrecognized key: "track_id"'],
    // Unknown segments, array indexes and a longer word that holds a route name are left as they are.
    ["args.gesture.to: Invalid input", "args.gesture.to: Invalid input"],
    ["args.highlights.3: to after from", "args.highlights.3: to after from"],
    ["args.note.trackIds: x", "args.note.trackIds: x"],
  ]
  it.each(issues)("a validation issue the route names %j reaches the agent in its own argument names: %j", async (issue, said) => {
    const message = `The request is not valid: ${issue}.`
    const { fastify } = editorRoutes(() => ({ status: 400, body: { error: { code: "validation_error", message, recovery: "Fix the request and send it again.", details: { issue } } } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_show", { session_id: SID, say: "Hi" })
    expect(refusalOf(res)).toEqual({
      status: 400,
      code: "validation_error",
      message: `The request is not valid: ${said}.`,
      recovery: "Fix the request and send it again.",
      details: { issue: said },
    })
  })

  it("only a validation issue is read in the tool's names: any other refusal's details stay as the server wrote them", async () => {
    const envelope = { error: { code: "revision_changed", message: "The timeline changed (expectRevision 3).", recovery: "Read it again.", details: { expectedRevision: 3, revision: 4, issue: "args.trackId" } } }
    const { fastify } = editorRoutes(() => ({ status: 409, body: envelope }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_show", { session_id: SID, edit: { label: "Trim", ops: [{ op: "trimItem" }], expect_revision: 3 } })
    expect(refusalOf(res)).toEqual({ status: 409, ...envelope.error })
  })

  it("an unclear outcome of a show with an edit is one request, never a second, its look-first recovery intact", async () => {
    const recovery = `First call editor_get_timeline and look for batch ${BATCH} in recent_batches`
    for (const [status, code] of [
      [502, "outcome_unknown"],
      [504, "tab_not_responding"],
    ] as const) {
      const { fastify, calls } = editorRoutes(() => ({ status, body: { error: { code, message: "unclear", recovery, details: { kind: "show", batchId: BATCH } } } }))
      const res = await callTool(serverWith(BOTH, fastify), "editor_show", { session_id: SID, edit: { label: "Trim", ops: [{ op: "trimItem" }], expect_revision: 3 } })
      expect(calls).toHaveLength(1)
      expect(refusalOf(res)).toMatchObject({ status, code, recovery, details: { kind: "show", batchId: BATCH } })
    }
  })

  it("a failure the server gave no next step for: a show with an edit looks first, a show without one is simply sent again", async () => {
    const { fastify } = editorRoutes(() => ({ status: 500, body: { error: { code: "internal_error", message: "Failed to send the command to the editor" } } }))
    const server = serverWith(BOTH, fastify)
    const withEdit = refusalOf(await callTool(server, "editor_show", { session_id: SID, edit: { label: "Trim", ops: [{ op: "trimItem" }], expect_revision: 3 } }))
    expect(withEdit.recovery).toContain("recent_batches")
    const without = refusalOf(await callTool(server, "editor_show", { session_id: SID, say: "Hi" }))
    expect(without.recovery).toMatch(/^Call again in a few seconds/)
  })
})

describe("get_editor_session", () => {
  it("answers the declared crew in the tools' spelling", async () => {
    const crew = [{ agent: "researcher", name: "Researcher", color: "#0d9488", role: "Finds the best takes", home: "lane.video" }]
    const { fastify } = editorRoutes(() => ({ status: 200, body: { sessionId: SID, state: "connected", grant: "read", crew } }))
    const res = await callTool(serverWith(READ, fastify), "get_editor_session", { session_id: SID })
    expect(jsonOf(res)).toEqual({ session_id: SID, state: "connected", crew, can_edit: false })
  })
})
