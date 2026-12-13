/**
 * The MCP Edit with AI run tools of an editor session: which connections see
 * them (and that nothing moves where runs are off), what each sends to the
 * editor-session routes (in the routes' own spelling), how a quote binds its
 * start, and how an answer or a refusal reaches the agent.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"
import { config } from "../../../config.js"
import type { Scope } from "../../../scopes.js"
import { __resetSurfaceProfileCacheForTests } from "../../../surface-profile.js"
import { newSession } from "../../session.js"
import { registerEditorCrewTools } from "../editor-crew.js"
import { registerEditorEditTools } from "../editor-edits.js"
import { registerEditorRunTools } from "../editor-runs.js"
import { registerEditorSessionTools } from "../editor-session.js"
import { buildServer, callTool, listTools, type ToolCallResult } from "./_helpers.js"

const RUN_TOOLS = ["editor_run_ai_edit", "editor_get_run", "editor_answer_run", "editor_stop_run"]
const ACTING_TOOLS = ["editor_run_ai_edit", "editor_answer_run", "editor_stop_run"]
const SID = `eas_${"a".repeat(32)}`
const RUN = "run_0b9a6f8e-1111-4222-8333-444455556666"
const QUOTE = "q_0b9a6f8e-1111-4222-8333-444455556666"
const BOTH: Scope[] = ["editor:read", "editor:write"]
const READ: Scope[] = ["editor:read"]
const RUNS_URL = `/v1/editor-agent/internal/sessions/${SID}/runs`
const EXPIRES = Date.UTC(2026, 11, 12, 12, 10)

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
  fastify.post("/v1/editor-agent/internal/sessions/:sid/runs", handler)
  fastify.get("/v1/editor-agent/internal/sessions/:sid/runs/:rid", handler)
  fastify.post("/v1/editor-agent/internal/sessions/:sid/runs/:rid/answer", handler)
  fastify.post("/v1/editor-agent/internal/sessions/:sid/runs/:rid/stop", handler)
  return { fastify, calls }
}

function serverWith(scopes: Scope[], fastify: FastifyInstance = Fastify()) {
  const server = buildServer()
  const session = newSession({ userId: "11111111-1111-4111-8111-111111111111", scopes, clientName: "Claude", callerAuthKind: "app_token", callerAppId: "app-1" })
  registerEditorSessionTools({ server, session, fastify })
  registerEditorEditTools({ server, session, fastify })
  registerEditorCrewTools({ server, session, fastify })
  registerEditorRunTools({ server, session, fastify })
  return server
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const jsonOf = (res: ToolCallResult): Record<string, unknown> => JSON.parse(textOf(res)) as Record<string, unknown>
const refusalOf = (res: ToolCallResult) => (jsonOf(res) as { error: Record<string, unknown> }).error

/** The quote the route answers (its own spelling): listening and the music, 60 in all. */
const ROUTE_QUOTE = {
  quoteId: QUOTE,
  expiresAt: EXPIRES,
  video: { mediaId: "m_1", name: "talk.mp4", seconds: 95 },
  willDo: [
    { step: "pauses", agent: "cutter" },
    { step: "music", agent: "sound" },
  ],
  cannot: [{ step: "cameras", why: "no_second_camera" }],
  alreadyDone: [],
  parts: [
    { part: "listen", credits: 25, estimate: false },
    { part: "music", credits: 35, estimate: false },
  ],
  total: 60,
  estimate: false,
  limit: { set: false, left: 0 },
  withinLimit: false,
  balance: { sufficient: true },
}
/** The same quote as the agent reads it. */
const AGENT_QUOTE = {
  quote_id: QUOTE,
  expires_at: new Date(EXPIRES).toISOString(),
  video: { media_id: "m_1", name: "talk.mp4", seconds: 95 },
  will_do: ROUTE_QUOTE.willDo,
  cannot: ROUTE_QUOTE.cannot,
  already_done: [],
  parts: ROUTE_QUOTE.parts,
  total: 60,
  estimate: false,
  limit: { set: false, left: 0 },
  within_limit: false,
  balance: { sufficient: true },
}

const PLAN = { steps: ["pauses", "music"], music_style: "calm piano" }
const ROUTE_PLAN = { steps: ["pauses", "music"], musicStyle: "calm piano" }

// Runs on (EDITOR_AGENT_FEATURES=runs) unless a test turns them off: the tools exist only then.
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["runs"]
})
afterEach(() => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  delete process.env.NODARO_SURFACE_PROFILE
  __resetSurfaceProfileCacheForTests()
})

/** get_editor_session's description with runs off, exactly as it read before the run tools existed. */
const SESSION_DESCRIPTION_OFF =
  "Read an editor session: state (waiting_for_tab, connected, tab_away, ended, with ended_reason), whether the editor in the tab is ready, " +
  "when it ends, can_edit, and media_adds: the state of each file editor_add_media asked the tab to add (requested, fetching, importing, then added or placed with its media_id, or failed with a reason). " +
  "Call it after opening a session until state is connected, and after editor_add_media until each item is added, placed or failed. Free."
const SESSION_DESCRIPTION_CREW = SESSION_DESCRIPTION_OFF.replace("can_edit, and", "can_edit, crew (as editor_set_crew declared it), and")

describe("where runs are off (EDITOR_AGENT_FEATURES without runs)", () => {
  it.each([
    ["nothing on", []],
    ["crews on", ["crew"]],
  ] as const)("with %s, none of the four exists for any grant, and every other tool reads exactly as before", async (_, features) => {
    config.EDITOR_AGENT_FEATURES = [...features]
    for (const scopes of [READ, BOTH]) {
      const listed = await listTools(serverWith(scopes))
      for (const tool of RUN_TOOLS) expect(listed.map((t) => t.name), scopes.join(" ")).not.toContain(tool)
      expect(listed.find((t) => t.name === "get_editor_session")?.description).toBe(features.length ? SESSION_DESCRIPTION_CREW : SESSION_DESCRIPTION_OFF)
      // Turning runs on adds the run tools and the run clause, and moves nothing else in any other tool.
      config.EDITOR_AGENT_FEATURES = [...features, "runs"]
      const withRuns = await listTools(serverWith(scopes))
      config.EDITOR_AGENT_FEATURES = [...features]
      const others = (tools: typeof listed) => JSON.stringify(tools.filter((t) => !RUN_TOOLS.includes(t.name) && t.name !== "get_editor_session"))
      expect(others(withRuns)).toBe(others(listed))
      expect(withRuns.length - listed.length).toBe(scopes === BOTH ? 4 : 1)
    }
  })

  it("a call to any of them is refused as a tool that does not exist, and nothing is sent", async () => {
    config.EDITOR_AGENT_FEATURES = []
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: {} }))
    const server = serverWith(BOTH, fastify)
    expect((await callTool(server, "editor_run_ai_edit", { session_id: SID, plan: PLAN })).isError).toBe(true)
    expect((await callTool(server, "editor_get_run", { session_id: SID, run_id: RUN })).isError).toBe(true)
    expect((await callTool(server, "editor_answer_run", { session_id: SID, run_id: RUN, answer: "yes" })).isError).toBe(true)
    expect((await callTool(server, "editor_stop_run", { session_id: SID, run_id: RUN })).isError).toBe(true)
    expect(calls).toEqual([])
  })

  it("with runs on, get_editor_session says it answers the run and person_run", async () => {
    const listed = await listTools(serverWith(READ))
    expect(listed.find((t) => t.name === "get_editor_session")?.description).toBe(
      SESSION_DESCRIPTION_OFF.replace(
        "can_edit, and",
        "can_edit, run (the session's newest Edit with AI run: run_id and state, or null), person_run (true while the person's own run goes: none of yours can start), and",
      ),
    )
  })
})

describe("who sees the run tools", () => {
  it("none without an editor scope, nor with editor:write alone", async () => {
    for (const scopes of [["workflows:read", "assets:read", "credits:read"], ["editor:write"]] as Scope[][]) {
      const names = (await listTools(serverWith(scopes))).map((t) => t.name)
      for (const tool of RUN_TOOLS) expect(names, scopes.join(" ")).not.toContain(tool)
    }
  })

  it("editor:read alone lists editor_get_run only: reading a run changes nothing", async () => {
    const names = (await listTools(serverWith(READ))).map((t) => t.name)
    expect(names).toContain("editor_get_run")
    for (const tool of ACTING_TOOLS) expect(names).not.toContain(tool)
  })

  it("editor:read with editor:write lists all four", async () => {
    const names = (await listTools(serverWith(BOTH))).map((t) => t.name)
    for (const tool of RUN_TOOLS) expect(names).toContain(tool)
  })

  it("none takes an address: the video is a media id, and no field is a link", async () => {
    const tools = (await listTools(serverWith(BOTH))).filter((t) => RUN_TOOLS.includes(t.name))
    const text = JSON.stringify(tools.map((t) => t.inputSchema))
    expect(text).not.toMatch(/"format":"uri"/)
    expect(text).not.toMatch(/"(url|link|href|address)"/i)
  })

  it("the descriptions say what a run costs is in its quote, that the person's limit holds, who must act, and what to do when an outcome is unclear", async () => {
    const tools = await listTools(serverWith(BOTH))
    const run = tools.find((t) => t.name === "editor_run_ai_edit")!.description!
    expect(run).toMatch(/what a run costs is in its quote/)
    expect(run).toMatch(/spending limit the person allows/)
    expect(run).toMatch(/awaiting_person, and only the person can allow it/)
    expect(run).toMatch(/outcome_unknown or tab_not_responding on a start: read the run first .* never start again until it reads an end/)
    expect(tools.find((t) => t.name === "editor_answer_run")!.description).toMatch(/needs_person means only the person can answer it/)
    expect(tools.find((t) => t.name === "editor_get_run")!.description).toMatch(/awaiting_person \(only the person can allow it/)
    for (const name of RUN_TOOLS) expect(tools.find((t) => t.name === name)!.description).not.toMatch(/nodaro/i)
  })
})

describe("editor_run_ai_edit: the quote", () => {
  it("sends the plan in the route's spelling, with only what the agent gave, and answers the quote in the tools' spelling with what to do next", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: ROUTE_QUOTE }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", {
      session_id: SID,
      video: "m_1",
      plan: {
        steps: ["music", "picture", "broll", "titles", "clips", "layout", "color"],
        music_style: "calm piano",
        picture: { instruction: "Make the sky a warm sunset", what: "the sky" },
        picture_shots: 2,
        broll_count: 4,
        title_count: 3,
        title_look: "sticker",
        clips: 3,
        layout: "side",
        look: "warm",
      },
    })
    expect(res.isError, textOf(res)).toBeFalsy()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: "POST", url: RUNS_URL })
    expect(calls[0]!.body).toEqual({
      action: "quote",
      plan: {
        steps: ["music", "picture", "broll", "titles", "clips", "layout", "color"],
        musicStyle: "calm piano",
        picture: { instruction: "Make the sky a warm sunset", what: "the sky" },
        pictureShots: 2,
        brollCount: 4,
        titleCount: 3,
        titleLook: "sticker",
        clips: 3,
        layout: "side",
        look: "warm",
      },
      video: "m_1",
    })
    const { next, ...quote } = jsonOf(res)
    expect(quote).toEqual(AGENT_QUOTE)
    expect(next).toMatch(/Only once they accept it, start it: editor_run_ai_edit with the same plan and video, confirm: true and this quote_id, within 10 minutes/)
    // Above what is left of the limit: it will wait for the person, who alone can allow it.
    expect(next).toMatch(/awaiting_person\): only the person can allow it, in the editor's Edit with AI panel/)
  })

  it("leaves video out when the agent did (the panel's chosen video)", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: ROUTE_QUOTE }))
    await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN })
    expect(calls[0]!.body).toEqual({ action: "quote", plan: ROUTE_PLAN })
  })

  it("says so when a part is priced by use, and when the balance does not cover the total; within the limit, nothing about the person", async () => {
    const { fastify } = editorRoutes(() => ({ status: 200, body: { ...ROUTE_QUOTE, estimate: true, withinLimit: true, limit: { set: true, left: 100 }, balance: { sufficient: false } } }))
    const { next } = jsonOf(await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN }))
    expect(next).toMatch(/priced by use: it may settle above or below/)
    expect(next).toMatch(/balance does not cover it/)
    expect(next).not.toMatch(/awaiting_person/)
  })

  it("passes the person's balance on only as the server gave it: absent without credits:read, stated when present", async () => {
    const without = editorRoutes(() => ({ status: 200, body: ROUTE_QUOTE }))
    expect(jsonOf(await callTool(serverWith(BOTH, without.fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN })).balance).toEqual({ sufficient: true })
    const withIt = editorRoutes(() => ({ status: 200, body: { ...ROUTE_QUOTE, balance: { available: 480, sufficient: true } } }))
    expect(jsonOf(await callTool(serverWith(BOTH, withIt.fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN })).balance).toEqual({ available: 480, sufficient: true })
  })

  it("on a deployment with its own unit, states every figure in it, the description says so, and the balance key stays as the server gave it", async () => {
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ billing: { unitLabel: "points", unitRate: 0.25, unitDecimals: 2 } })
    __resetSurfaceProfileCacheForTests()
    const { fastify } = editorRoutes(() => ({ status: 200, body: { ...ROUTE_QUOTE, limit: { set: true, left: 200 }, balance: { available: 480, sufficient: true } } }))
    const server = serverWith(BOTH, fastify)
    expect((await listTools(server)).find((t) => t.name === "editor_run_ai_edit")!.description).toMatch(/in points, the deployment's own unit/)
    const quote = jsonOf(await callTool(server, "editor_run_ai_edit", { session_id: SID, plan: PLAN }))
    expect(quote).toMatchObject({
      parts: [
        { part: "listen", credits: 6.25, estimate: false },
        { part: "music", credits: 8.75, estimate: false },
      ],
      total: 15,
      limit: { set: true, left: 50 },
      balance: { available: 120, sufficient: true },
      unit: "points",
      decimals: 2,
    })
    const without = editorRoutes(() => ({ status: 200, body: ROUTE_QUOTE }))
    expect(jsonOf(await callTool(serverWith(BOTH, without.fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN })).balance).toEqual({ sufficient: true })
  })

  const bad: Array<[string, Record<string, unknown>]> = [
    ["no steps", { plan: { steps: [] } }],
    ["an unknown step", { plan: { steps: ["dance"] } }],
    ["seventeen steps", { plan: { steps: Array.from({ length: 17 }, () => "pauses") } }],
    ["a setting in the route's spelling", { plan: { steps: ["music"], musicStyle: "calm" } }],
    ["an unknown setting", { plan: { steps: ["layout"], layout_frame: "wide" } }],
    ["an unknown look", { plan: { steps: ["color"], look: "sepia" } }],
    ["an unknown layout", { plan: { steps: ["layout"], layout: "wide" } }],
    ["too many clips", { plan: { steps: ["clips"], clips: 7 } }],
    ["no b-roll", { plan: { steps: ["broll"], broll_count: 0 } }],
    ["a fraction of a title", { plan: { steps: ["titles"], title_count: 1.5 } }],
    ["a music style over its length", { plan: { steps: ["music"], music_style: "x".repeat(201) } }],
    ["an empty music style", { plan: { steps: ["music"], music_style: "" } }],
    ["a picture change without its instruction", { plan: { steps: ["picture"], picture: { what: "the sky" } } }],
    ["a picture instruction over its length", { plan: { steps: ["picture"], picture: { instruction: "x".repeat(301) } } }],
    ["what the picture change touches over its length", { plan: { steps: ["picture"], picture: { instruction: "Make it blue", what: "x".repeat(81) } } }],
    ["a video named by an address", { video: "https://example.com/talk.mp4", plan: PLAN }],
    ["a video id with a slash", { video: "../m_1", plan: PLAN }],
    ["no plan", {}],
    ["a quote id that is not one", { plan: PLAN, confirm: true, quote_id: "q_1" }],
  ]
  it.each(bad)("refuses %s before anything is sent", async (_, args) => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: ROUTE_QUOTE }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, ...args })
    expect(res.isError).toBe(true)
    expect(calls).toEqual([])
  })

  const issues: Array<[string, string]> = [
    ["plan.musicStyle: musicStyle is taken only with the music step", "plan.music_style: music_style is taken only with the music step"],
    ["plan.titleLook: titleLook is taken only with the titles step", "plan.title_look: title_look is taken only with the titles step"],
    ["plan.pictureShots: pictureShots is taken only with the picture step", "plan.picture_shots: picture_shots is taken only with the picture step"],
    ["plan.brollCount: brollCount is taken only with the broll step", "plan.broll_count: broll_count is taken only with the broll step"],
    ["plan.titleCount: too big", "plan.title_count: too big"],
    ["plan.musicStyle: no web address", "plan.music_style: no web address"],
    ["quoteId: Invalid input", "quote_id: Invalid input"],
    ["plan.steps: each step once", "plan.steps: each step once"],
  ]
  it.each(issues)("a validation issue the route names %j reaches the agent in its own argument names: %j", async (issue, said) => {
    const message = `The request is not valid: ${issue}.`
    const { fastify } = editorRoutes(() => ({ status: 400, body: { error: { code: "validation_error", message, recovery: "Fix the request and send it again.", details: { issue } } } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN })
    expect(refusalOf(res)).toEqual({ status: 400, code: "validation_error", message: `The request is not valid: ${said}.`, recovery: "Fix the request and send it again.", details: { issue: said } })
  })
})

describe("editor_run_ai_edit: the start names the quote it accepts", () => {
  it("a start sends the quote's id with the same plan and video the quote was asked with, and answers the run with what to do next", async () => {
    const { fastify, calls } = editorRoutes((req) =>
      (req.body as { action: string }).action === "quote" ? { status: 200, body: ROUTE_QUOTE } : { status: 200, body: { runId: RUN, state: "starting", limit: { set: true, left: 40 } } },
    )
    const server = serverWith(BOTH, fastify)
    const plan = { steps: ["music", "pauses"], music_style: "calm piano" }
    const quote = jsonOf(await callTool(server, "editor_run_ai_edit", { session_id: SID, video: "m_1", plan }))
    const res = await callTool(server, "editor_run_ai_edit", { session_id: SID, video: "m_1", plan, confirm: true, quote_id: quote.quote_id })
    expect(res.isError, textOf(res)).toBeFalsy()
    expect(calls).toHaveLength(2)
    const [asked, started] = calls.map((c) => c.body as Record<string, unknown>)
    expect(started).toEqual({ action: "start", quoteId: QUOTE, plan: asked!.plan, video: "m_1" })
    expect(started!.plan).toEqual({ steps: ["music", "pauses"], musicStyle: "calm piano" })
    const { next, ...run } = jsonOf(res)
    expect(run).toEqual({ run_id: RUN, state: "starting", limit: { set: true, left: 40 } })
    expect(next).toMatch(/^Follow it with editor_get_run/)
  })

  it("a start that waits for the person says only they can allow it, in the editor", async () => {
    const { fastify } = editorRoutes(() => ({ status: 200, body: { runId: RUN, state: "awaiting_person", limit: { set: false, left: 0 } } }))
    const res = jsonOf(await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN, confirm: true, quote_id: QUOTE }))
    expect(res).toMatchObject({ run_id: RUN, state: "awaiting_person" })
    expect(res.next).toMatch(/waits for the person to allow a spending limit that covers it: only the person can allow it, in the editor's Edit with AI panel: tell them/)
  })

  it("a confirm without a quote_id is refused before anything is sent: a run starts only from a quote", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: ROUTE_QUOTE }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN, confirm: true })
    expect(calls).toEqual([])
    expect(refusalOf(res)).toMatchObject({ status: 400, code: "validation_error", details: { issue: "quote_id: required with confirm: true" } })
    expect(refusalOf(res).recovery).toMatch(/Ask for a quote without confirm and quote_id/)
  })

  it("a quote_id without confirm: true is refused before anything is sent: nothing starts without the confirm", async () => {
    for (const confirm of [undefined, false]) {
      const { fastify, calls } = editorRoutes(() => ({ status: 200, body: ROUTE_QUOTE }))
      const res = await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN, quote_id: QUOTE, ...(confirm === undefined ? {} : { confirm }) })
      expect(calls).toEqual([])
      expect(refusalOf(res)).toMatchObject({ status: 400, code: "validation_error", details: { issue: "confirm: true is required with quote_id" } })
    }
  })

  it("confirm: false without a quote_id asks for a quote", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: ROUTE_QUOTE }))
    await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN, confirm: false })
    expect(calls[0]!.body).toEqual({ action: "quote", plan: ROUTE_PLAN })
  })

  it("quote_changed carries the new quote as a quote this tool answers: its quote_id, its figures stated, its time a date", async () => {
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ billing: { unitLabel: "points", unitRate: 0.25, unitDecimals: 2 } })
    __resetSurfaceProfileCacheForTests()
    const fresh = { ...ROUTE_QUOTE, quoteId: "q_1b9a6f8e-1111-4222-8333-444455556666", total: 80, parts: [{ part: "music", credits: 80, estimate: false }] }
    const envelope = {
      error: {
        code: "quote_changed",
        message: "The run would now cost more than its quote (the video or the prices changed since). Nothing was started.",
        recovery: "Show the person the new quote in details.quote, and confirm with its quote_id only once they accept it.",
        details: { runId: RUN, quote: fresh },
      },
    }
    const { fastify } = editorRoutes(() => ({ status: 409, body: envelope }))
    const refusal = refusalOf(await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN, confirm: true, quote_id: QUOTE }))
    expect(refusal).toMatchObject({ status: 409, code: "quote_changed", message: envelope.error.message, recovery: envelope.error.recovery })
    expect(refusal.details).toEqual({
      runId: RUN,
      quote: {
        ...AGENT_QUOTE,
        quote_id: "q_1b9a6f8e-1111-4222-8333-444455556666",
        parts: [{ part: "music", credits: 20, estimate: false }],
        total: 20,
        unit: "points",
        decimals: 2,
      },
    })
  })

  it("quote_changed without a new quote is passed on as written", async () => {
    const envelope = { error: { code: "quote_changed", message: "m", recovery: "Ask for a new quote, show the person its parts and total, then confirm it.", details: { runId: RUN } } }
    const { fastify } = editorRoutes(() => ({ status: 409, body: envelope }))
    expect(refusalOf(await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN, confirm: true, quote_id: QUOTE }))).toEqual({ status: 409, ...envelope.error })
  })

  it.each([
    [409, "run_busy", { runId: RUN }],
    [409, "run_busy", { by: "person" }],
    [410, "quote_expired", { quoteId: QUOTE }],
    [409, "quote_mismatch", { quoteId: QUOTE }],
    [409, "video_not_listed", { video: "m_9" }],
    [503, "quote_unavailable", undefined],
    [409, "run_unavailable_here", undefined],
    [429, "runs_rate_limited", { retryAfterSeconds: 12 }],
    [409, "tab_outdated", undefined],
    [409, "tab_not_connected", { rejoinableUntil: EXPIRES }],
    [403, "editor_not_granted", { scope: "editor:write" }],
    [403, "read_only_session", undefined],
    [409, "not_paired_yet", undefined],
    [409, "editor_too_old", undefined],
    [410, "session_ended", { reason: "closed_by_person", by: "person" }],
    [404, "session_not_found", undefined],
    [403, "personal_key_refused", undefined],
  ] as const)("passes on %i %s as the server wrote it", async (status, code, details) => {
    const envelope = { error: { code, message: `the server's message for ${code}`, recovery: `the server's next step for ${code}`, ...(details ? { details } : {}) } }
    const { fastify, calls } = editorRoutes(() => ({ status, body: envelope }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN, confirm: true, quote_id: QUOTE })
    expect(calls).toHaveLength(1)
    expect(refusalOf(res)).toEqual({ status, ...envelope.error })
  })

  it("an unclear start is one request, never a second, its read-the-run-first recovery intact", async () => {
    const recovery = `First call editor_get_run with run_id ${RUN}, and start no other run until it reads an end`
    for (const [status, code] of [
      [502, "outcome_unknown"],
      [504, "tab_not_responding"],
      [413, "answer_too_large"],
      [503, "store_unavailable"],
    ] as const) {
      const { fastify, calls } = editorRoutes(() => ({ status, body: { error: { code, message: "unclear", recovery, details: { kind: "run_start", runId: RUN } } } }))
      const res = await callTool(serverWith(BOTH, fastify), "editor_run_ai_edit", { session_id: SID, plan: PLAN, confirm: true, quote_id: QUOTE })
      expect(calls).toHaveLength(1)
      expect(refusalOf(res)).toMatchObject({ status, code, recovery, details: { kind: "run_start", runId: RUN } })
    }
  })

  it("a failure the server gave no next step for: a start reads the run first, a quote is simply asked again", async () => {
    const { fastify } = editorRoutes(() => ({ status: 500, body: { error: { code: "internal_error", message: "Failed to quote or start the Edit with AI run" } } }))
    const server = serverWith(BOTH, fastify)
    const start = refusalOf(await callTool(server, "editor_run_ai_edit", { session_id: SID, plan: PLAN, confirm: true, quote_id: QUOTE }))
    expect(start.recovery).toMatch(/call get_editor_session \(run names the session's newest run\) and editor_get_run before doing anything else, and start no other run until it reads an end/)
    const quote = refusalOf(await callTool(server, "editor_run_ai_edit", { session_id: SID, plan: PLAN }))
    expect(quote.recovery).toMatch(/^Call again in a few seconds/)
  })
})

describe("editor_get_run", () => {
  const ROUTE_RUN = {
    runId: RUN,
    state: "awaiting_answer",
    tab: "connected",
    createdAt: EXPIRES - 60_000,
    updatedAt: EXPIRES,
    video: { mediaId: "m_1", name: "talk.mp4", seconds: 95 },
    plan: { steps: ["pauses", "music"], musicStyle: "calm piano" },
    willDo: ROUTE_QUOTE.willDo,
    cannot: [],
    alreadyDone: [],
    parts: ROUTE_QUOTE.parts,
    quoted: 60,
    estimate: false,
    stage: "working",
    steps: [{ step: "pauses", agent: "cutter", state: "done", says: "12 pauses cut" }],
    working: ["sound"],
    feed: [{ seq: 4, atS: 12.5, agent: "cutter", text: "Cut 12 pauses" }],
    question: { id: "qq1", kind: "extra", text: "Add a second music track?", extraCredits: 35 },
    made: [{ kind: "clip", name: "Best moment", seconds: 30, sequenceId: "s_2" }],
    batches: ["p_0b9a6f8e-1111-4222-8333-444455556666"],
    latePictures: 0,
    charged: { credits: 25, settled: false },
  }

  it("reads the run with the feed after the seq given, and answers it in the tools' spelling", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: ROUTE_RUN }))
    const res = await callTool(serverWith(READ, fastify), "editor_get_run", { session_id: SID, run_id: RUN, feed_after: 3 })
    expect(calls[0]).toMatchObject({ method: "GET", url: `${RUNS_URL}/${RUN}?feedAfter=3` })
    expect(jsonOf(res)).toEqual({
      run_id: RUN,
      state: "awaiting_answer",
      tab: "connected",
      created_at: new Date(EXPIRES - 60_000).toISOString(),
      updated_at: new Date(EXPIRES).toISOString(),
      video: { media_id: "m_1", name: "talk.mp4", seconds: 95 },
      plan: PLAN,
      will_do: ROUTE_QUOTE.willDo,
      cannot: [],
      already_done: [],
      parts: ROUTE_QUOTE.parts,
      quoted: 60,
      estimate: false,
      stage: "working",
      steps: [{ step: "pauses", agent: "cutter", state: "done", says: "12 pauses cut" }],
      working: ["sound"],
      feed: [{ seq: 4, at_s: 12.5, agent: "cutter", text: "Cut 12 pauses" }],
      question: { id: "qq1", kind: "extra", text: "Add a second music track?", extra_credits: 35 },
      made: [{ kind: "clip", name: "Best moment", seconds: 30, sequence_id: "s_2" }],
      batches: ["p_0b9a6f8e-1111-4222-8333-444455556666"],
      late_pictures: 0,
      charged: { credits: 25, settled: false },
    })
  })

  it("without feed_after asks for the whole feed; charged null stays null", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { ...ROUTE_RUN, charged: null } }))
    const res = await callTool(serverWith(READ, fastify), "editor_get_run", { session_id: SID, run_id: RUN })
    expect(calls[0]!.url).toBe(`${RUNS_URL}/${RUN}`)
    expect(jsonOf(res).charged).toBeNull()
  })

  it("on a deployment with its own unit, states what it was quoted, each part, what a yes adds and what it charged in it", async () => {
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ billing: { unitLabel: "points", unitRate: 0.25, unitDecimals: 2 } })
    __resetSurfaceProfileCacheForTests()
    const { fastify } = editorRoutes(() => ({ status: 200, body: ROUTE_RUN }))
    const run = jsonOf(await callTool(serverWith(READ, fastify), "editor_get_run", { session_id: SID, run_id: RUN }))
    expect(run).toMatchObject({
      quoted: 15,
      parts: [
        { part: "listen", credits: 6.25 },
        { part: "music", credits: 8.75 },
      ],
      question: { extra_credits: 8.75 },
      charged: { credits: 6.25, settled: false },
      unit: "points",
    })
  })

  it.each([
    ["a run id that is not one", { run_id: "run_1" }],
    ["a run id that walks the path", { run_id: `${RUN}/../x` }],
    ["a negative feed_after", { run_id: RUN, feed_after: -1 }],
  ])("refuses %s before anything is sent", async (_, args) => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: ROUTE_RUN }))
    expect((await callTool(serverWith(READ, fastify), "editor_get_run", { session_id: SID, ...args })).isError).toBe(true)
    expect(calls).toEqual([])
  })

  it("a validation issue on feedAfter is said as feed_after; run_not_found passes as written", async () => {
    const issue = { error: { code: "validation_error", message: "The request is not valid: feedAfter: a whole number of 0 or more.", recovery: "Fix the request and send it again.", details: { issue: "feedAfter: a whole number of 0 or more" } } }
    const one = editorRoutes(() => ({ status: 400, body: issue }))
    expect(refusalOf(await callTool(serverWith(READ, one.fastify), "editor_get_run", { session_id: SID, run_id: RUN }))).toMatchObject({
      message: "The request is not valid: feed_after: a whole number of 0 or more.",
      details: { issue: "feed_after: a whole number of 0 or more" },
    })
    const notFound = { error: { code: "run_not_found", message: `Run ${RUN} is not a run of this session.`, recovery: "Call editor_get_run with the run_id the start answered.", details: { runId: RUN } } }
    const two = editorRoutes(() => ({ status: 404, body: notFound }))
    expect(refusalOf(await callTool(serverWith(READ, two.fastify), "editor_get_run", { session_id: SID, run_id: RUN }))).toEqual({ status: 404, ...notFound.error })
  })
})

describe("editor_answer_run and editor_stop_run", () => {
  it("an answer reaches the run's answer route and is answered in the tools' spelling", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { runId: RUN, questionId: "qq1", answer: "no" } }))
    const res = await callTool(serverWith(BOTH, fastify), "editor_answer_run", { session_id: SID, run_id: RUN, answer: "no" })
    expect(calls[0]).toMatchObject({ method: "POST", url: `${RUNS_URL}/${RUN}/answer`, body: { answer: "no" } })
    expect(jsonOf(res)).toEqual({ run_id: RUN, question_id: "qq1", answer: "no" })
  })

  it("a stop reaches the run's stop route and answers the state", async () => {
    for (const state of ["stopping", "stopped", "interrupted", "done"]) {
      const { fastify, calls } = editorRoutes(() => ({ status: 200, body: { runId: RUN, state } }))
      const res = await callTool(serverWith(BOTH, fastify), "editor_stop_run", { session_id: SID, run_id: RUN })
      expect(calls[0]).toMatchObject({ method: "POST", url: `${RUNS_URL}/${RUN}/stop`, body: {} })
      expect(jsonOf(res)).toEqual({ run_id: RUN, state })
    }
  })

  it("an answer that is neither yes nor no is refused before anything is sent", async () => {
    const { fastify, calls } = editorRoutes(() => ({ status: 200, body: {} }))
    expect((await callTool(serverWith(BOTH, fastify), "editor_answer_run", { session_id: SID, run_id: RUN, answer: "maybe" })).isError).toBe(true)
    expect(calls).toEqual([])
  })

  it.each([
    ["editor_answer_run", 409, "needs_person", { runId: RUN }],
    ["editor_answer_run", 409, "already_answered", { runId: RUN, by: "person" }],
    ["editor_answer_run", 409, "no_question", { runId: RUN }],
    ["editor_answer_run", 404, "run_not_found", { runId: RUN }],
    ["editor_answer_run", 504, "tab_not_responding", { kind: "run_answer", runId: RUN }],
    ["editor_stop_run", 404, "run_not_found", { runId: RUN }],
    ["editor_stop_run", 502, "outcome_unknown", { kind: "run_stop", runId: RUN }],
    ["editor_stop_run", 410, "session_ended", { reason: "lifetime", by: "system" }],
  ] as const)("%s passes on %i %s as the server wrote it", async (tool, status, code, details) => {
    const envelope = { error: { code, message: `the server's message for ${code}`, recovery: `the server's next step for ${code}`, details } }
    const { fastify, calls } = editorRoutes(() => ({ status, body: envelope }))
    const res = await callTool(serverWith(BOTH, fastify), tool, { session_id: SID, run_id: RUN, ...(tool === "editor_answer_run" ? { answer: "yes" } : {}) })
    expect(calls).toHaveLength(1)
    expect(refusalOf(res)).toEqual({ status, ...envelope.error })
  })

  it("a failure the server gave no next step for reads the run first", async () => {
    const { fastify } = editorRoutes(() => ({ status: 500, body: { error: { code: "internal_error", message: "Failed" } } }))
    const server = serverWith(BOTH, fastify)
    for (const [tool, extra] of [
      ["editor_answer_run", { answer: "yes" }],
      ["editor_stop_run", {}],
    ] as const) {
      expect(refusalOf(await callTool(server, tool, { session_id: SID, run_id: RUN, ...extra })).recovery).toMatch(/editor_get_run before doing anything else/)
    }
  })
})

describe("get_editor_session", () => {
  it("answers the session's newest run and person_run in the tools' spelling", async () => {
    const { fastify } = editorRoutes(() => ({ status: 200, body: { sessionId: SID, state: "connected", grant: "edit", run: { runId: RUN, state: "working" }, personRun: false } }))
    const res = await callTool(serverWith(READ, fastify), "get_editor_session", { session_id: SID })
    expect(jsonOf(res)).toEqual({ session_id: SID, state: "connected", run: { run_id: RUN, state: "working" }, person_run: false, can_edit: true })
  })
})
