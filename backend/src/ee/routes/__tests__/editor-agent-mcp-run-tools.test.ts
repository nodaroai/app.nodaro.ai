// The MCP Edit with AI run tools against the real editor-session routes, over the MCP hop as `mcpInject` makes it:
// a quote binds its start, the person's limit holds, refusals come back in the server's own words (each naming its
// next step), and no tool reaches another caller's session.
import { PassThrough } from "node:stream"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { FastifyRequest } from "fastify"
import { config } from "../../../lib/config.js"
import { newSession, type McpSession } from "../../../lib/mcp/session.js"
import { registerEditorCrewTools } from "../../../lib/mcp/tools/editor-crew.js"
import { registerEditorEditTools } from "../../../lib/mcp/tools/editor-edits.js"
import { registerEditorRunTools } from "../../../lib/mcp/tools/editor-runs.js"
import { registerEditorSessionTools } from "../../../lib/mcp/tools/editor-session.js"
import { buildServer, callTool, listTools, type ToolCallResult } from "../../../lib/mcp/tools/__tests__/_helpers.js"
import type { Scope } from "../../../lib/scopes.js"
import { refusalOf } from "../../lib/editor-agent/errors.js"
import { RUN_ERRORS } from "../../lib/editor-agent/run-errors.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalRunsRoutes } from "../editor-agent-internal-runs.js"
import { editorAgentRunsRoutes } from "../editor-agent-runs.js"
import { ME, OTHER, buildTestApp, jwt, until, type TestApp } from "./editor-agent-test-app.js"
import { pairedTab, type Tab } from "./editor-agent-agent-kit.js"
import { PRICED_PARTS, RUN_KINDS, TAB_QUOTE, TAB_QUOTE_80, TEST_PRICING, allow, report, runsTab } from "./editor-agent-runs-kit.js"

const BOTH: Scope[] = ["editor:read", "editor:write"]
const READ: Scope[] = ["editor:read"]
const OLD_KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show"]
/** The kit's plan (PLAN) as the agent writes it. */
const PLAN = { steps: ["captions", "pauses", "music"], music_style: "calm piano" }
const JOB = "a1000000-0000-4000-8000-0000000000a1"

let open: TestApp | null = null
// Runs on (EDITOR_AGENT_FEATURES=runs) unless a test turns them off: the tools read it when they register.
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["runs"]
})
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

/** Both sides' routes with runs on, and the MCP hop's internal headers read as the production auth hook reads them. */
async function testApp(opts: { logStream?: PassThrough } = {}): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    app.addHook("onRequest", async (req: FastifyRequest) => {
      const user = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] && typeof user === "string") {
        req.headers["x-test-user"] = user
        req.headers["x-test-kind"] = "internal"
      }
    })
    await app.register(editorAgentRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs, runsOn: true })
    // What the server reads of a run's holds: 12 charged so far, every hold settled.
    const runCharge = async () => ({ credits: 12, settled: true, version: 0 })
    await app.register(editorAgentRunsRoutes, { store: deps.store, runs: deps.runs, runsOn: true, runCharge })
    await app.register(editorAgentInternalRunsRoutes, {
      store: deps.store,
      relay: deps.relay,
      runs: deps.runs,
      runsOn: true,
      runCharge,
      balance: async (_userId: string, total: number) => ({ available: 500, sufficient: total <= 500 }),
      pricing: TEST_PRICING,
    })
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

function serverOn(t: TestApp, session: McpSession) {
  const server = buildServer()
  registerEditorSessionTools({ server, session, fastify: t.app })
  registerEditorEditTools({ server, session, fastify: t.app })
  registerEditorCrewTools({ server, session, fastify: t.app })
  registerEditorRunTools({ server, session, fastify: t.app })
  return server
}

function toolsOn(t: TestApp, session = mcpSession()) {
  const server = serverOn(t, session)
  return (name: string, args: Record<string, unknown>) => callTool(server, name, args)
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

/** A quote of PLAN on video m_1, answered by the tab with `quote`: what the agent got. */
async function quoteOf(t: TestApp, tab: Tab, call: ReturnType<typeof toolsOn>, quote: Record<string, unknown> = TAB_QUOTE, plan: Record<string, unknown> = PLAN) {
  const { command, res } = await asTab(t, tab, () => call("editor_run_ai_edit", { session_id: tab.sessionId, video: "m_1", plan }), { ok: true, result: quote })
  expect(command.kind).toBe("run_quote")
  expect(res.isError, textOf(res)).toBeFalsy()
  return { command, quote: jsonOf(res) }
}

describe("an Edit with AI run through the MCP tools, on the real routes", () => {
  it("quote, start (the person allows it), follow, answer and stop: each reaches the tab in the route's spelling, and the agent reads each in its own", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const call = toolsOn(t)
    const { command: asked, quote } = await quoteOf(t, tab, call)
    // The plan in the route's spelling and the cards' order.
    expect(asked.args).toEqual({ plan: { steps: ["pauses", "captions", "music"], musicStyle: "calm piano" }, video: "m_1" })
    expect(quote).toMatchObject({
      quote_id: expect.stringMatching(/^q_/),
      video: { media_id: "m_1", name: "talk.mp4", seconds: 95 },
      // The parts as the server priced them, in the agent's spelling.
      parts: PRICED_PARTS.map(({ price, ...part }) => ({ ...part, price: { kind: price.kind, items: price.items.map(({ creditId, count }) => ({ credit_id: creditId, count })) } })),
      total: 60,
      limit: { set: false, left: 0 },
      within_limit: false,
    })
    // No credits:read in the grant: nothing of the person's balance, and the next step promises none.
    expect(quote).not.toHaveProperty("balance")
    expect(quote.next).not.toMatch(/balance/)
    expect(quote.next).toMatch(/awaiting_person/)

    // No limit yet: the start waits for the person, with nothing debited.
    const { command: start, res: started } = await asTab(
      t,
      tab,
      () => call("editor_run_ai_edit", { session_id: tab.sessionId, video: "m_1", plan: PLAN, confirm: true, quote_id: quote.quote_id }),
      { ok: true, result: { started: false } },
    )
    expect(start.kind).toBe("run_start")
    expect(start.args).toMatchObject({ awaitingPerson: true, quote: { quoteId: quote.quote_id, total: 60 } })
    const run = jsonOf(started)
    expect(run).toMatchObject({ run_id: expect.stringMatching(/^run_/), state: "awaiting_person", limit: { set: false, left: 0 } })
    expect(run.next).toMatch(/only the person can allow it, in the editor's Edit with AI panel/)
    const runId = run.run_id as string

    // The person allows a limit in the panel: the run starts, and the panel reports it.
    expect((await allow(t, tab, 100, runId)).statusCode).toBe(200)
    expect((await report(t, tab, runId, { seq: 1, state: "working", stage: "working", feed: [{ seq: 1, atS: 2, agent: "cutter", text: "Cutting pauses" }], jobIds: [JOB] })).statusCode).toBe(204)
    const followed = jsonOf(await call("editor_get_run", { session_id: tab.sessionId, run_id: runId }))
    expect(followed).toMatchObject({
      run_id: runId,
      state: "working",
      tab: "connected",
      plan: { steps: ["pauses", "captions", "music"], music_style: "calm piano" },
      quoted: 60,
      feed: [{ seq: 1, at_s: 2, agent: "cutter", text: "Cutting pauses" }],
      charged: { credits: 12, settled: true },
    })
    expect(jsonOf(await call("editor_get_run", { session_id: tab.sessionId, run_id: runId, feed_after: 1 })).feed).toEqual([])
    expect(jsonOf(await call("get_editor_session", { session_id: tab.sessionId }))).toMatchObject({ run: { run_id: runId, state: "working" }, person_run: false })

    // Its question, answered by the agent first.
    expect((await report(t, tab, runId, { seq: 2, state: "awaiting_answer", question: { id: "qq1", kind: "cannot", text: "Captions cannot be laid here", extraCredits: 0 } })).statusCode).toBe(204)
    const { command: answer, res: answered } = await asTab(t, tab, () => call("editor_answer_run", { session_id: tab.sessionId, run_id: runId, answer: "yes" }), { ok: true, result: {} })
    expect(answer).toMatchObject({ kind: "run_answer", args: { runId, questionId: "qq1", answer: "yes" } })
    expect(jsonOf(answered)).toEqual({ run_id: runId, question_id: "qq1", answer: "yes" })

    const { command: stop, res: stopped } = await asTab(t, tab, () => call("editor_stop_run", { session_id: tab.sessionId, run_id: runId }), { ok: true, result: {} })
    expect(stop).toMatchObject({ kind: "run_stop", args: { runId } })
    expect(jsonOf(stopped)).toEqual({ run_id: runId, state: "stopping" })
    await tab.detach()
  })

  it("a grant holding credits:read is told the person's balance, as the server gives it", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const call = toolsOn(t, mcpSession([...BOTH, "credits:read"]))
    const { quote } = await quoteOf(t, tab, call)
    expect(quote.balance).toEqual({ available: 500, sufficient: true })
    expect(quote.next).not.toMatch(/balance/)
    await tab.detach()
  })

  it("a quote is bound: another plan is refused quote_mismatch, a used quote quote_expired, and neither reaches the tab", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const call = toolsOn(t)
    expect((await allow(t, tab, 1_000)).statusCode).toBe(200)
    const { quote } = await quoteOf(t, tab, call)
    const sent = tab.commands.length

    const other = await call("editor_run_ai_edit", { session_id: tab.sessionId, video: "m_1", plan: { ...PLAN, music_style: "loud drums" }, confirm: true, quote_id: quote.quote_id })
    expect(errorOf(other)).toMatchObject({ status: 409, code: "quote_mismatch", recovery: expect.stringMatching(/ask for a new quote/) })
    const otherVideo = await call("editor_run_ai_edit", { session_id: tab.sessionId, plan: PLAN, confirm: true, quote_id: quote.quote_id })
    expect(errorOf(otherVideo)).toMatchObject({ status: 409, code: "quote_mismatch" })
    expect(tab.commands.length).toBe(sent)

    // Within the limit: it starts at once.
    const { res } = await asTab(t, tab, () => call("editor_run_ai_edit", { session_id: tab.sessionId, video: "m_1", plan: PLAN, confirm: true, quote_id: quote.quote_id }), { ok: true, result: { started: true } })
    expect(jsonOf(res)).toMatchObject({ state: "starting", limit: { set: true, left: 940 } })
    const again = await call("editor_run_ai_edit", { session_id: tab.sessionId, video: "m_1", plan: PLAN, confirm: true, quote_id: quote.quote_id })
    expect(errorOf(again)).toMatchObject({ status: 410, code: "quote_expired", recovery: expect.stringMatching(/editor_run_ai_edit without confirm/) })
    expect(tab.commands.length).toBe(sent + 1)
    await tab.detach()
  })

  it("a price that went up is refused quote_changed, with the new quote to show the person and start by its quote_id", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const call = toolsOn(t)
    expect((await allow(t, tab, 1_000)).statusCode).toBe(200)
    const { quote } = await quoteOf(t, tab, call)
    const { res } = await asTab(t, tab, () => call("editor_run_ai_edit", { session_id: tab.sessionId, video: "m_1", plan: PLAN, confirm: true, quote_id: quote.quote_id }), {
      ok: false,
      error: { code: "quote_changed", message: "The price went up.", details: { quote: TAB_QUOTE_80 } },
    })
    const refusal = errorOf(res)
    expect(refusal).toMatchObject({ status: 409, code: "quote_changed", recovery: expect.stringMatching(/details\.quote, and confirm with its quote_id/) })
    const fresh = (refusal.details as { quote: Record<string, unknown> }).quote
    expect(fresh).toMatchObject({ quote_id: expect.stringMatching(/^q_/), total: 80, within_limit: true, expires_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) })
    expect(fresh.quote_id).not.toBe(quote.quote_id)
    // The new quote starts the same plan.
    const { res: restarted } = await asTab(t, tab, () => call("editor_run_ai_edit", { session_id: tab.sessionId, video: "m_1", plan: PLAN, confirm: true, quote_id: fresh.quote_id }), {
      ok: true,
      result: { started: true },
    })
    expect(jsonOf(restarted)).toMatchObject({ state: "starting" })
    await tab.detach()
  })

  it("a confirm without its quote reaches nothing; a yes above the limit is the person's to give", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const call = toolsOn(t)
    expect(errorOf(await call("editor_run_ai_edit", { session_id: tab.sessionId, plan: PLAN, confirm: true }))).toMatchObject({ status: 400, code: "validation_error" })
    expect(tab.commands).toEqual([])

    expect((await allow(t, tab, 60)).statusCode).toBe(200)
    const { quote } = await quoteOf(t, tab, call)
    const { res } = await asTab(t, tab, () => call("editor_run_ai_edit", { session_id: tab.sessionId, video: "m_1", plan: PLAN, confirm: true, quote_id: quote.quote_id }), { ok: true, result: { started: true } })
    const runId = jsonOf(res).run_id as string
    expect((await report(t, tab, runId, { seq: 1, state: "awaiting_answer", question: { id: "qq1", kind: "extra", text: "Add a second track?", extraCredits: 30 } })).statusCode).toBe(204)
    const sent = tab.commands.length
    const yes = errorOf(await call("editor_answer_run", { session_id: tab.sessionId, run_id: runId, answer: "yes" }))
    expect(yes).toMatchObject({ status: 409, code: "needs_person", recovery: expect.stringMatching(/Tell the person the run waits for them in the editor's Edit with AI panel/) })
    expect(tab.commands.length).toBe(sent)
    await tab.detach()
  })

  it("a run of another session, or a session of another account or app, is not found; a tab older than runs is outdated", async () => {
    const t = await testApp()
    const mine = await runsTab(t)
    const call = toolsOn(t)
    const missing = errorOf(await call("editor_get_run", { session_id: mine.sessionId, run_id: "run_0b9a6f8e-1111-4222-8333-444455556666" }))
    expect(missing).toMatchObject({ status: 404, code: "run_not_found", recovery: expect.stringMatching(/editor_get_run/) })
    for (const [label, tabOf] of [
      ["another account's", () => pairedTab(t, { commandKinds: RUN_KINDS, userId: OTHER })],
      ["another app's", () => pairedTab(t, { commandKinds: RUN_KINDS, appId: "app-2" })],
    ] as const) {
      const tab = await tabOf()
      expect(errorOf(await call("editor_run_ai_edit", { session_id: tab.sessionId, plan: PLAN })), label).toMatchObject({ status: 404, code: "session_not_found" })
      expect(tab.commands, label).toEqual([])
      await tab.detach()
    }
    const old = await pairedTab(t, { commandKinds: OLD_KINDS })
    expect(errorOf(await call("editor_run_ai_edit", { session_id: old.sessionId, plan: PLAN }))).toMatchObject({ status: 409, code: "tab_outdated" })
    expect(old.commands).toEqual([])
    const readOnly = await runsTab(t, { grant: "read" })
    expect(errorOf(await call("editor_run_ai_edit", { session_id: readOnly.sessionId, plan: PLAN }))).toMatchObject({ status: 403, code: "read_only_session" })
    await Promise.all([mine.detach(), old.detach(), readOnly.detach()])
  })

  it("a connection granted reading only can follow a run, and is offered nothing that quotes, starts, answers or stops one", async () => {
    const t = await testApp()
    const names = (await listTools(serverOn(t, mcpSession(READ)))).map((tool) => tool.name)
    expect(names).toContain("editor_get_run")
    for (const tool of ["editor_run_ai_edit", "editor_answer_run", "editor_stop_run"]) expect(names).not.toContain(tool)
  })

  it("logs none of the plan's words, nor the tab's secrets", async () => {
    const logStream = new PassThrough()
    const lines: string[] = []
    logStream.on("data", (chunk: Buffer) => lines.push(chunk.toString()))
    const t = await testApp({ logStream })
    const tab = await runsTab(t)
    const call = toolsOn(t)
    const plan = { steps: ["music", "picture"], music_style: "Zebulon Quixote waltz", picture: { instruction: "Private picture words", what: "Private thing" } }
    await quoteOf(t, tab, call, TAB_QUOTE, plan)
    await new Promise((r) => setTimeout(r, 20))
    const logged = lines.join("")
    expect(logged).toContain("/runs")
    for (const words of ["Zebulon", "Quixote", "Private picture words", "Private thing", tab.panelSecret, tab.rejoinToken]) expect(logged).not.toContain(words)
    await tab.detach()
  })
})

describe("every refusal a run tool can meet names its next step", () => {
  // The codes an agent's run calls are answered with (the tab's own routes' codes are the panel's).
  const AGENT_CODES = ["run_busy", "quote_expired", "quote_mismatch", "quote_changed", "tab_left_session", "video_not_listed", "quote_unavailable", "run_unpriced", "run_not_found", "no_question", "already_answered", "needs_person", "runs_rate_limited", "run_unavailable_here"] as const
  /** A next step: a tool to call, the person to ask, or what to send again. */
  const NEXT = /\b(editor_[a-z_]+|get_editor_session|the person|ask for|wait|confirm with)\b/i

  it("holds every agent-side run code of the catalogue", () => {
    const tabOnly = ["run_ended", "run_not_started", "run_not_waiting", "limit_below_run", "limit_not_lower"]
    expect([...AGENT_CODES, ...tabOnly].sort()).toEqual(Object.keys(RUN_ERRORS).sort())
  })

  it.each(AGENT_CODES)("%s", (code) => {
    for (const details of [{}, { runId: "run_0b9a6f8e-1111-4222-8333-444455556666", quoteId: "q_0b9a6f8e-1111-4222-8333-444455556666", retryAfterSeconds: 12 }]) {
      const { error } = refusalOf(code, details).body
      expect(error.message.length, code).toBeGreaterThan(10)
      expect(error.recovery, code).toMatch(NEXT)
    }
  })

  it.each(["run_start", "run_answer", "run_stop"])("an unclear %s says to read the run first, never to send it again blind", (kind) => {
    for (const code of ["outcome_unknown", "tab_not_responding", "answer_too_large"] as const) {
      const { error } = refusalOf(code, { kind, runId: "run_0b9a6f8e-1111-4222-8333-444455556666" }).body
      expect(error.recovery, `${code} ${kind}`).toMatch(/^First call editor_get_run with run_id run_0b9a6f8e-1111-4222-8333-444455556666/)
    }
  })
})

describe("where runs are off (EDITOR_AGENT_FEATURES without runs)", () => {
  it("no run tool exists for any grant, and the runs route is no route", async () => {
    config.EDITOR_AGENT_FEATURES = []
    const t = await buildTestApp(async (app, deps) => {
      await app.register(editorAgentInternalRoutes, { ...deps })
      await app.register(editorAgentInternalRunsRoutes, { ...deps })
    })
    try {
      for (const scopes of [READ, BOTH]) {
        const names = (await listTools(serverOn(t, mcpSession(scopes)))).map((tool) => tool.name)
        expect(names).toContain("get_editor_session")
        for (const tool of ["editor_run_ai_edit", "editor_get_run", "editor_answer_run", "editor_stop_run"]) expect(names).not.toContain(tool)
      }
      const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/eas_${"a".repeat(32)}/runs`, payload: {} })
      expect(res.statusCode).toBe(404)
    } finally {
      await t.relay.close()
      await t.otherProcess.close()
      await t.app.close()
    }
  })
})
