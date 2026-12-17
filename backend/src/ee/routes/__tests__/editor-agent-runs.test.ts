// An agent's Edit with AI runs in the person's editor tab: quoting a plan, starting it within the person's
// spending limit, following it, answering its question and stopping it (the agent's side, over the MCP hop).
import { PassThrough } from "node:stream"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { config } from "../../../lib/config.js"
import { EditorAgentStoreError } from "../../lib/editor-agent/errors.js"
import { COMMAND_BUDGET_MS, MAX_ANSWER_BYTES, RUNS_PER_MINUTE, tabBudgetMs } from "../../lib/editor-agent/keys.js"
import type { Relay, RelayOutcome } from "../../lib/editor-agent/relay.js"
import { OTHER, jwt, until, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, pairedTab } from "./editor-agent-agent-kit.js"
import {
  LLM_TEST_HOLD,
  PLAN,
  PRICED_PARTS,
  TAB_QUOTE,
  TAB_QUOTE_80,
  allow,
  answeredAs,
  answerAsTab,
  deliverUnreadable,
  quoted,
  report,
  runsApp,
  runsTab,
  runsUrl,
  shortWait,
  started,
  type RunsApp,
} from "./editor-agent-runs-kit.js"

// Runs on (EDITOR_AGENT_FEATURES=runs): the store keeps a tab's run kinds only then.
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeAll(() => {
  config.EDITOR_AGENT_FEATURES = ["crew", "runs"]
})
afterAll(() => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
})

let open: TestApp | null = null
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})
const testApp = async (opts: Parameters<typeof runsApp>[0] = {}): Promise<RunsApp> => {
  const t = await runsApp(opts)
  open = t
  return t
}

describe("quoting a plan", () => {
  it("a quote relays run_quote with the plan as the run takes it, and keeps the tab's answer for its start", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const { command, res } = await answeredAs(t, tab, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN, video: "m_1" } }, { ok: true, result: TAB_QUOTE })
    expect(command.kind).toBe("run_quote")
    // In the cards' order; the video by its media id.
    expect(command.args).toEqual({ plan: { steps: ["pauses", "captions", "music"], musicStyle: "calm piano" }, video: "m_1" })
    expect(command.budgetMs).toBeLessThanOrEqual(tabBudgetMs(COMMAND_BUDGET_MS.run_quote))
    expect(res.statusCode, res.body).toBe(200)
    const quote = res.json()
    expect(quote).toMatchObject({
      quoteId: expect.stringMatching(/^q_[0-9a-f-]{36}$/),
      video: TAB_QUOTE.video,
      willDo: TAB_QUOTE.willDo,
      parts: PRICED_PARTS,
      unpriced: [],
      total: 60,
      estimate: false,
      limit: { set: false, left: 0 },
      withinLimit: false,
    })
    // The grant holds no credits:read: nothing of the person's balance, not even whether it covers the quote.
    expect(quote).not.toHaveProperty("balance")
    expect(quote.expiresAt).toBeGreaterThan(Date.now() + 9 * 60_000)
    expect(await t.runs.quoteOf(tab.sessionId, quote.quoteId)).toMatchObject({ total: 60, asked: "m_1" })
    await tab.detach()
  })

  it("the server prices every part, never at the tab's figure: a part answered as costing 500000 is not read, and its server price is what is quoted", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const plan = { steps: ["broll"], brollCount: 3 }
    // A tab driven to name its own price for a part: refused as a quote this server cannot read.
    const attack = { ...TAB_QUOTE, parts: [{ part: "choose", credits: 500_000, estimate: true, price: { kind: "llm", model: "claude-sonnet-5.5" } }] }
    const { res: refused } = await answeredAs(t, tab, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan } }, { ok: true, result: attack })
    expect(refused.statusCode).toBe(422)
    expect(refused.json()).toMatchObject({ error: { code: "editor_error" } })
    // The same part said as what it needs: priced by the server (its model call's ceiling), whatever the tab thought.
    const quote = await quoted(t, tab, { ...TAB_QUOTE, parts: [{ part: "choose", price: { kind: "llm", model: "claude-sonnet-5.5" } }] }, plan)
    expect(quote).toMatchObject({ total: LLM_TEST_HOLD, parts: [{ part: "choose", credits: LLM_TEST_HOLD, estimate: true, chargeIds: ["llm-structured:claude-sonnet-5.5"] }], unpriced: [] })
    expect((await t.runs.quoteOf(tab.sessionId, quote.quoteId))!.total).toBe(LLM_TEST_HOLD)
    await tab.detach()
  })

  it("a quote's parts are held to its plan: no part twice, no reading, none of a step the plan does not take, no more times than the plan can use", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const plan = { steps: ["broll", "music"], brollCount: 3 }
    const choose = { part: "choose", price: { kind: "llm", model: "claude-sonnet-5.5" } }
    const broll = (count: number) => ({ part: "broll", price: { kind: "fixed", items: [{ creditId: "music-a", count }] } })
    for (const parts of [
      // Forty creative passes at the longest video: one part, once.
      Array.from({ length: 40 }, () => choose),
      [choose, choose],
      [{ part: "read", price: { kind: "llm", model: "claude-sonnet-5.5" } }],
      [{ part: "cameras", price: { kind: "fixed", items: [{ creditId: "music-a", count: 1 }] } }],
      [broll(4)],
      [{ part: "music", price: { kind: "fixed", items: [{ creditId: "music-a", count: 3 }] } }],
    ]) {
      const { res } = await answeredAs(t, tab, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan } }, { ok: true, result: { ...TAB_QUOTE, parts } })
      expect(res.statusCode, JSON.stringify(parts).slice(0, 120)).toBe(422)
      expect(res.json()).toMatchObject({ error: { code: "editor_error" } })
    }
    // Within the plan: priced as it says.
    expect(await quoted(t, tab, { ...TAB_QUOTE, parts: [choose, broll(3)] }, plan)).toMatchObject({ total: LLM_TEST_HOLD + 3 * 35, unpriced: [] })
    await tab.detach()
  })

  it("a part the server cannot price is listed unpriced, and an agent cannot start that run", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const plan = { ...PLAN, steps: [...PLAN.steps, "broll"] }
    const quote = await quoted(t, tab, { ...TAB_QUOTE, parts: [...TAB_QUOTE.parts, { part: "broll", price: { kind: "fixed", items: [{ creditId: "no-such-model", count: 4 }] } }] }, plan)
    expect(quote).toMatchObject({ total: 60, unpriced: [{ part: "broll", why: "price_not_configured" }] })
    const res = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: quote.quoteId, plan } })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: "run_unpriced", details: { quoteId: quote.quoteId, parts: [{ part: "broll", why: "price_not_configured" }] } } })
    expect(tab.commands.some((c) => c.kind === "run_start")).toBe(false)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    await tab.detach()
  })

  it("a quote the tab answers with a figure of its own, a part code this server does not price, or an unknown step, is an editor error and keeps nothing", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    for (const result of [{ ...TAB_QUOTE, total: 59 }, { ...TAB_QUOTE, parts: [{ ...TAB_QUOTE.parts[0], credits: 1 }] }, { ...TAB_QUOTE, parts: [{ part: "extra", price: TAB_QUOTE.parts[0]!.price }] }, { ...TAB_QUOTE, parts: [{ part: "teleport", price: TAB_QUOTE.parts[0]!.price }] }, { ...TAB_QUOTE, parts: [{ part: "choose", price: TAB_QUOTE.parts[0]!.price }] }, { ...TAB_QUOTE, willDo: [{ step: "teleport", agent: "cutter" }] }, { ...TAB_QUOTE, video: { mediaId: "https://x.example/v.mp4", name: "v", seconds: 1 } }]) {
      const { res } = await answeredAs(t, tab, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN } }, { ok: true, result })
      expect(res.statusCode).toBe(422)
      expect(res.json()).toMatchObject({ error: { code: "editor_error" } })
    }
    expect(t.server.dump().some((value) => value.startsWith("q:"))).toBe(false)
    await tab.detach()
  })

  it("a plan with a web address, an unknown step or a setting without its step is refused before anything reaches the tab", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    for (const plan of [{ steps: ["music"], musicStyle: "see example.com" }, { steps: ["teleport"] }, { steps: ["pauses"], look: "warm" }, { steps: ["picture"] }]) {
      const res = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan } })
      expect(res.statusCode, JSON.stringify(plan)).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "validation_error" } })
    }
    for (const video of ["https://example.com/v.mp4", "../m_1"]) {
      expect((await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN, video } })).statusCode).toBe(400)
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a refusal from the tab is passed on: no file for the video, prices not loaded, a panel that takes no runs", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    for (const [code, status] of [["video_not_listed", 409], ["quote_unavailable", 503], ["run_unavailable_here", 409]] as const) {
      const { res } = await answeredAs(t, tab, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN, video: "m_9" } }, { ok: false, error: { code, message: "no" } })
      expect(res.statusCode, code).toBe(status)
      expect(res.json()).toMatchObject({ error: { code } })
    }
    await tab.detach()
  })
})

describe("starting a quoted plan within the person's limit", () => {
  it("a paid start with no limit allowed waits for the person, debits nothing, and tells the tab to ask", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const quote = await quoted(t, tab)
    const { command, res } = await started(t, tab, quote.quoteId, { ok: true, result: { asking: true } })
    expect(res.statusCode, res.body).toBe(200)
    const { runId } = res.json()
    expect(res.json()).toEqual({ runId: expect.stringMatching(/^run_[0-9a-f-]{36}$/), state: "awaiting_person", limit: { set: false, left: 0 } })
    expect(command.kind).toBe("run_start")
    expect(command.args).toMatchObject({ runId, awaitingPerson: true, quote: { quoteId: quote.quoteId, total: 60, plan: { steps: ["pauses", "captions", "music"] } }, limit: { set: false, spent: 0, left: 0 } })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    // The person allows a limit in the panel: the run starts, debited, in one step.
    const allowed = await allow(t, tab, 100, runId)
    expect(allowed.statusCode, allowed.body).toBe(200)
    expect(allowed.json()).toEqual({ limit: { set: true, credits: 100, spent: 60, left: 40 }, run: { runId, state: "starting" } })
    await tab.detach()
  })

  it("within the limit a start is debited at once and the tab starts it; the next start above what is left waits", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    expect((await allow(t, tab, 100)).statusCode).toBe(200)
    const quote = await quoted(t, tab)
    expect(quote).toMatchObject({ limit: { set: true, left: 100 }, withinLimit: true })
    const { command, res } = await started(t, tab, quote.quoteId)
    expect(res.json()).toMatchObject({ state: "starting", limit: { set: true, left: 40 } })
    expect(command.args).toMatchObject({ awaitingPerson: false, limit: { set: true, credits: 100, spent: 60, left: 40 } })
    expect(command.budgetMs).toBeLessThanOrEqual(tabBudgetMs(COMMAND_BUDGET_MS.run_start))
    const runId = res.json().runId as string
    expect((await report(t, tab, runId, { seq: 1, state: "done", jobIds: ["00000000-0000-4000-8000-00000000000a"] })).statusCode).toBe(200)
    const second = await quoted(t, tab)
    expect(second).toMatchObject({ limit: { set: true, left: 40 }, withinLimit: false })
    expect((await started(t, tab, second.quoteId, { ok: true, result: { asking: true } })).res.json()).toMatchObject({ state: "awaiting_person" })
    await tab.detach()
  })

  it("a start with an expired, unknown or used quote is refused quote_expired, and one of another plan or video quote_mismatch: none reaches the tab", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const quote = await quoted(t, tab)
    const before = tab.commands.length
    const start = (payload: Record<string, unknown>) => agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", ...payload } })
    const mismatch = await start({ quoteId: quote.quoteId, plan: { steps: ["pauses"] } })
    expect([mismatch.statusCode, mismatch.json().error.code]).toEqual([409, "quote_mismatch"])
    expect((await start({ quoteId: quote.quoteId, plan: PLAN, video: "m_2" })).json().error.code).toBe("quote_mismatch")
    const unknown = await start({ quoteId: "q_00000000-0000-4000-8000-000000000000", plan: PLAN })
    expect([unknown.statusCode, unknown.json().error.code]).toEqual([410, "quote_expired"])
    expect(tab.commands.length).toBe(before)
    // Used once: the second start of it finds it gone.
    await started(t, tab, quote.quoteId, { ok: true, result: { asking: true } })
    const again = await start({ quoteId: quote.quoteId, plan: PLAN })
    // The quote was used, and the run it started holds the tab: refused before anything else.
    expect(again.json().error.code).toBe("quote_expired")
    // (A quote older than 10 minutes is refused the same way: the store's contract holds it.)
    await tab.detach()
  })

  it("a start while a run holds the tab is refused run_busy, naming it; nothing is debited", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const first = await started(t, tab, (await quoted(t, tab)).quoteId)
    const second = await quoted(t, tab)
    const res = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: second.quoteId, plan: PLAN } })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: "run_busy", details: { runId: first.res.json().runId } } })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(60)
    await tab.detach()
  })

  it("a higher price at start is refused quote_changed with the new quote, and nothing stays debited", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const quote = await quoted(t, tab)
    const higher = TAB_QUOTE_80
    const { res } = await started(t, tab, quote.quoteId, { ok: false, error: { code: "quote_changed", message: "higher", details: { quote: higher } } })
    expect(res.statusCode).toBe(409)
    const body = res.json()
    expect(body.error.code).toBe("quote_changed")
    expect(body.error.details.quote).toMatchObject({ total: 80, estimate: false, quoteId: expect.stringMatching(/^q_/) })
    expect(body.error.details.quote.quoteId).not.toBe(quote.quoteId)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    expect((await t.runs.runOf(tab.sessionId, body.error.details.runId))!).toMatchObject({ state: "failed", reason: "quote_changed" })
    // The new quote starts as any quote does.
    expect((await started(t, tab, body.error.details.quote.quoteId)).res.json()).toMatchObject({ state: "starting" })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(80)
    await tab.detach()
  })

  it("a start the tab refused for its own run is passed on, and nothing stays debited", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const { res } = await started(t, tab, (await quoted(t, tab)).quoteId, { ok: false, error: { code: "run_busy", message: "busy", details: { by: "person" } } })
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatchObject({ code: "run_busy", message: expect.stringMatching(/person's own/) })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    await tab.detach()
  })

  it("a start refused because the tab left the session while it checked it is passed on with its recovery, nothing stays debited, and the next start goes", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const quote = await quoted(t, tab)
    const { res } = await started(t, tab, quote.quoteId, { ok: false, error: { code: "tab_left_session", message: "left", details: { runId: "run_00000000-0000-4000-8000-000000000000" } } })
    expect(res.statusCode).toBe(409)
    const error = res.json().error
    expect(error).toMatchObject({ code: "tab_left_session", message: expect.stringMatching(/Nothing was started, and nothing the start debited stays/) })
    expect(error.recovery).toMatch(/get_editor_session.*open_editor_session/)
    // Credited back: the run failed with the tab's reason, and the session's limit holds nothing of it.
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    const runId = error.details.runId as string
    expect((await t.runs.runOf(tab.sessionId, runId))!).toMatchObject({ state: "failed", reason: "tab_left_session" })
    // Nothing holds the tab: a new quote starts as any does.
    expect((await started(t, tab, (await quoted(t, tab)).quoteId)).res.json()).toMatchObject({ state: "starting" })
    await tab.detach()
  })

  it("a start whose tab is not connected is refused before its quote is used", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const quote = await quoted(t, tab)
    await tab.detach()
    const res = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: quote.quoteId, plan: PLAN } })
    expect([res.statusCode, res.json().error.code]).toEqual([409, "tab_not_connected"])
    expect(await t.runs.quoteOf(tab.sessionId, quote.quoteId)).not.toBeNull()
  })
})

describe("a start or an answer whose outcome the relay could not tell", () => {
  // The tab is given half of a short wait (`shortWait`): it gets the command, and does not answer in time.
  // What the relay itself answers then (decided 2026-12-12): `tab_not_responding`, its pending entry taken back
  // (`withdrawn: true`), although the tab may have started the run, or taken the answer, just before its own budget ran out.

  it("a start the tab did not answer in time keeps its debit and its run: a late report is kept, and the person's limit holds whatever the agent does next", async () => {
    const wait = shortWait(["run_start"])
    const t = await testApp({ relayOf: wait.relayOf })
    const tab = await runsTab(t)
    expect((await allow(t, tab, 100)).statusCode).toBe(200)
    const quote = await quoted(t, tab, TAB_QUOTE_80)
    const res = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: quote.quoteId, plan: PLAN } })
    expect(wait.outcomes).toEqual([expect.objectContaining({ status: "refused", code: "tab_not_responding", withdrawn: true })])
    const command = tab.commands.at(-1)!
    expect(command.kind).toBe("run_start")
    expect([res.statusCode, res.json().error.code]).toEqual([504, "tab_not_responding"])
    const runId = res.json().error.details.runId as string
    expect(command.args).toMatchObject({ runId })
    // The tab may have started it: what it debited stays, the run waits for the panel's report, and its quote is used.
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 80, left: 20 })
    expect((await t.runs.runOf(tab.sessionId, runId))!).toMatchObject({ state: "starting", reserved: 80, reason: null })
    expect(await t.runs.quoteOf(tab.sessionId, quote.quoteId)).toBeNull()
    // The agent is told to read the run, never to start another while this one may be going.
    expect(res.json().error.recovery).toMatch(new RegExp(`^First call editor_get_run with run_id ${runId}, and start no other run until it reads an end`))
    // The tab did start it: its answer comes too late, and its reports are kept.
    expect((await answerAsTab(t, tab, command, { ok: true, result: { started: true } })).statusCode).toBe(410)
    expect((await report(t, tab, runId, { seq: 1, state: "reading" })).statusCode).toBe(204)
    const read = await agentInject(t, { method: "GET", url: `${runsUrl(tab.sessionId)}/${runId}` }, { scopes: ["editor:read"] })
    expect(read.json()).toMatchObject({ runId, state: "reading" })
    // A second start while it goes debits nothing.
    wait.active = false
    const second = await quoted(t, tab, TAB_QUOTE_80)
    const busy = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: second.quoteId, plan: PLAN } })
    expect(busy.json().error).toMatchObject({ code: "run_busy", details: { runId } })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(80)
    // Once it ended, the next 80 does not fit the 20 left: it waits for the person, with nothing debited.
    expect((await report(t, tab, runId, { seq: 2, state: "done", jobIds: ["00000000-0000-4000-8000-00000000000a"] })).statusCode).toBe(200)
    const third = await quoted(t, tab, TAB_QUOTE_80)
    expect((await started(t, tab, third.quoteId, { ok: true, result: { asking: true } })).res.json()).toMatchObject({ state: "awaiting_person" })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ credits: 100, spent: 80 })
    await tab.detach()
  }, scaledTimeout(20_000))

  it("a start the tab never got, unanswered, stays the run that holds the tab until it is stopped: the tab no longer holding it ends it interrupted, keeping its debit", async () => {
    const wait = shortWait(["run_start"])
    const t = await testApp({ relayOf: wait.relayOf })
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const res = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: (await quoted(t, tab, TAB_QUOTE_80)).quoteId, plan: PLAN } })
    expect(wait.outcomes).toEqual([expect.objectContaining({ code: "tab_not_responding", withdrawn: true })])
    const runId = res.json().error.details.runId as string
    expect((await t.runs.runOf(tab.sessionId, runId))!).toMatchObject({ state: "starting", reserved: 80 })
    wait.active = false
    const stop = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/stop`, payload: {} }, { ok: false, error: { code: "run_not_found", message: "not here" } })
    expect(stop.res.json()).toEqual({ runId, state: "interrupted" })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 80, left: 20 })
    // The tab is free again: the next start is the person's to allow (20 left).
    expect((await started(t, tab, (await quoted(t, tab, TAB_QUOTE_80)).quoteId, { ok: true, result: { asking: true } })).res.json()).toMatchObject({ state: "awaiting_person" })
    await tab.detach()
  }, scaledTimeout(20_000))

  it("an agent's yes the tab did not confirm in time stays given, with its debit: it cannot be sent twice, and the panel's report of it is kept", async () => {
    const wait = shortWait(["run_answer"])
    const t = await testApp({ relayOf: wait.relayOf })
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    expect((await report(t, tab, runId, { seq: 1, state: "awaiting_answer", question: { id: "q1", kind: "extra", text: "Add the creative pass?", extraCredits: 40 } })).statusCode).toBe(204)
    const answer = () => agentInject(t, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: "yes" } })
    const res = await answer()
    expect(wait.outcomes).toEqual([expect.objectContaining({ status: "refused", code: "tab_not_responding", withdrawn: true })])
    expect(tab.commands.at(-1)).toMatchObject({ kind: "run_answer", args: { runId, questionId: "q1", answer: "yes" } })
    expect([res.statusCode, res.json().error.code]).toEqual([504, "tab_not_responding"])
    // The tab may have taken it: the yes stays the agent's, with what it debited.
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 100, left: 0 })
    expect((await t.runs.runOf(tab.sessionId, runId))!.answered).toEqual({ questionId: "q1", by: "agent" })
    expect(res.json().error.recovery).toMatch(/cannot be sent again/)
    const again = await answer()
    expect(again.json().error).toMatchObject({ code: "already_answered", details: { runId, by: "agent" } })
    expect(wait.outcomes).toHaveLength(1)
    // The tab did take it: its answer comes too late, and the run goes on with the yes, still within the limit.
    expect((await answerAsTab(t, tab, tab.commands.at(-1)!, { ok: true, result: { answered: true } })).statusCode).toBe(410)
    expect((await report(t, tab, runId, { seq: 2, state: "working", answered: { questionId: "q1", by: "agent" } })).statusCode).toBe(204)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 100, left: 0 })
    await tab.detach()
  }, scaledTimeout(20_000))

  it("a tab saying the agent's answer came first keeps it: it counted, so its debit is never credited back", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    expect((await report(t, tab, runId, { seq: 1, state: "awaiting_answer", question: { id: "q1", kind: "extra", text: "Add the creative pass?", extraCredits: 40 } })).statusCode).toBe(204)
    const res = await answeredAs(
      t,
      tab,
      { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: "yes" } },
      { ok: false, error: { code: "already_answered", message: "answered", details: { by: "agent" } } },
    )
    expect(res.res.json().error).toMatchObject({ code: "already_answered", details: { by: "agent" } })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 100, left: 0 })
    expect((await t.runs.runOf(tab.sessionId, runId))!.answered).toEqual({ questionId: "q1", by: "agent" })
    await tab.detach()
  })

  it("a tab saying the question was answered first without naming who keeps the agent's answer and its debit; a question gone is credited back", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    const asking = (seq: number, id: string) => report(t, tab, runId, { seq, state: "awaiting_answer", question: { id, kind: "extra", text: "Add the creative pass?", extraCredits: 40 } })
    const yes = (answer: Record<string, unknown>) => answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: "yes" } }, answer)
    expect((await asking(1, "q1")).statusCode).toBe(204)
    // It may be the agent's answer that counted: only one naming the person is credited back.
    const unnamed = await yes({ ok: false, error: { code: "already_answered", message: "answered" } })
    expect([unnamed.res.statusCode, unnamed.res.json().error.code]).toEqual([409, "already_answered"])
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 100, left: 0 })
    expect((await t.runs.runOf(tab.sessionId, runId))!.answered).toEqual({ questionId: "q1", by: "agent" })
    // A question the run no longer asks: the yes did not count, and what it debited is credited back.
    await allow(t, tab, 140)
    expect((await asking(2, "q2")).statusCode).toBe(204)
    const gone = await yes({ ok: false, error: { code: "no_question", message: "nothing asked" } })
    expect([gone.res.statusCode, gone.res.json().error.code]).toEqual([409, "no_question"])
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 100, left: 40 })
    expect((await t.runs.runOf(tab.sessionId, runId))!.answered).toBeNull()
    await tab.detach()
  })

  it("an answer to a start or to an agent's yes that cannot be read is never taken for the tab's refusal: the debit stays, and the run is read first", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const quote = await quoted(t, tab)
    /** The agent's call, answered by what cannot be read. */
    const unread = async (request: Parameters<typeof agentInject>[1], value: unknown) => {
      const before = tab.commands.length
      const call = agentInject(t, request)
      await until(() => tab.commands.length > before)
      await deliverUnreadable(t, tab, tab.commands.at(-1)!, value)
      return call
    }
    const start = await unread({ method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: quote.quoteId, plan: PLAN } }, "not an answer")
    const runId = (await t.runs.sessionRuns(tab.sessionId)).newest!.runId
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(60)
    expect((await t.runs.runOf(tab.sessionId, runId))!.state).toBe("starting")
    expect([start.statusCode, start.json().error.code]).toEqual([502, "outcome_unknown"])
    expect(start.json().error.recovery).toMatch(new RegExp(`^First call editor_get_run with run_id ${runId}`))
    // Still the panel's to report.
    expect((await report(t, tab, runId, { seq: 1, state: "awaiting_answer", question: { id: "q1", kind: "extra", text: "Add the creative pass?", extraCredits: 40 } })).statusCode).toBe(204)
    // An error with no code is not the tab's words either: the yes stays given, with its debit.
    const yes = await unread({ method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: "yes" } }, { ok: false, error: { message: "no code" } })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 100, left: 0 })
    expect((await t.runs.runOf(tab.sessionId, runId))!.answered).toEqual({ questionId: "q1", by: "agent" })
    expect([yes.statusCode, yes.json().error.code]).toEqual([502, "outcome_unknown"])
    expect(yes.json().error.recovery).toMatch(/cannot be sent again/)
    await tab.detach()
  })

  /** A relay answering every run_start with `outcome` (as the relay itself answers it), and every other call as the real one. */
  const answering = (outcome: RelayOutcome) => (real: Relay): Relay => ({
    ...real,
    send: async (record, kind, args, opts) => (kind === "run_start" ? outcome : real.send(record, kind, args, opts)),
  })

  it("only a start that provably never reached a tab is credited back, with its quote; any outcome the relay could not tell keeps its debit", async () => {
    for (const [outcome, back] of [
      // No live stream, or nobody received the command.
      [{ status: "refused", code: "tab_not_connected", details: { rejoinableUntil: 1 }, withdrawn: true }, true],
      // This process shut down while waiting; an answer that could not be read.
      [{ status: "refused", code: "tab_not_responding", details: { kind: "run_start" }, withdrawn: false }, false],
      [{ status: "refused", code: "outcome_unknown", details: { kind: "run_start" }, withdrawn: true }, false],
      [{ status: "refused", code: "outcome_unknown", details: { kind: "run_start" }, withdrawn: false }, false],
    ] as const) {
      const t = await testApp({ relayOf: answering(outcome as RelayOutcome) })
      const tab = await runsTab(t)
      await allow(t, tab, 500)
      const quote = await quoted(t, tab)
      const res = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: quote.quoteId, plan: PLAN } })
      const runId = (await t.runs.sessionRuns(tab.sessionId)).newest!.runId
      const label = `${outcome.code} withdrawn: ${outcome.withdrawn}`
      expect(res.json().error.code, label).toBe(outcome.code)
      if (back) {
        expect(res.statusCode, label).toBe(409)
        expect((await t.runs.runOf(tab.sessionId, runId))!, label).toMatchObject({ state: "failed", reason: "tab_not_connected" })
        expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent, label).toBe(0)
        expect(await t.runs.quoteOf(tab.sessionId, quote.quoteId), label).not.toBeNull()
      } else {
        expect(res.json().error.recovery, label).toMatch(new RegExp(`^First call editor_get_run with run_id ${runId}`))
        expect((await t.runs.runOf(tab.sessionId, runId))!.state, label).toBe("starting")
        expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent, label).toBe(60)
        expect(await t.runs.quoteOf(tab.sessionId, quote.quoteId), label).toBeNull()
        // Still the panel's to report.
        expect((await report(t, tab, runId, { seq: 1, state: "reading" })).statusCode, label).toBe(204)
      }
      await tab.detach()
      await t.relay.close()
      await t.otherProcess.close()
      await t.app.close()
      open = null
    }
  })

  it("a start whose answer the server could not pass on (too large) keeps its debit: the tab may have started it", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const quote = await quoted(t, tab)
    const before = tab.commands.length
    const call = agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: quote.quoteId, plan: PLAN } })
    await until(() => tab.commands.length > before)
    const tooLarge = await answerAsTab(t, tab, tab.commands.at(-1)!, { ok: true, result: { started: true, note: "x".repeat(MAX_ANSWER_BYTES + 1) } })
    // The panel is told so too.
    expect(tooLarge.json().error.code).toBe("answer_too_large")
    const res = await call
    expect([res.statusCode, res.json().error.code]).toEqual([413, "answer_too_large"])
    const runId = res.json().error.details.runId as string
    expect((await t.runs.runOf(tab.sessionId, runId))!.state).toBe("starting")
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(60)
    // Read first, as any start whose outcome is not known: never started again blind.
    expect(res.json().error.recovery).toMatch(new RegExp(`^First call editor_get_run with run_id ${runId}`))
    await tab.detach()
  })

  it("a start or an answer the relay could not send (it throws before anything is published) never reached the tab: it is credited back", async () => {
    let failing: string | null = null
    const t = await testApp({
      relayOf: (real) => ({
        ...real,
        send: async (record, kind, args, opts) => {
          if (kind === failing) throw new EditorAgentStoreError(new Error("subscriber down"))
          return real.send(record, kind, args, opts)
        },
      }),
    })
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const quote = await quoted(t, tab)
    failing = "run_start"
    const res = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId: quote.quoteId, plan: PLAN } })
    expect([res.statusCode, res.json().error.code]).toEqual([503, "store_unavailable"])
    const unsent = (await t.runs.sessionRuns(tab.sessionId)).newest!.runId
    expect((await t.runs.runOf(tab.sessionId, unsent))!).toMatchObject({ state: "failed", reserved: 0 })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    // Its quote may start again, and the tab is free for it.
    failing = null
    const runId = (await started(t, tab, quote.quoteId)).res.json().runId as string
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(60)
    // An answer the relay could not send did not count: its debit is credited back, and it may be given again.
    expect((await report(t, tab, runId, { seq: 1, state: "awaiting_answer", question: { id: "q1", kind: "extra", text: "Add the creative pass?", extraCredits: 40 } })).statusCode).toBe(204)
    failing = "run_answer"
    const answered = await agentInject(t, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: "yes" } })
    expect([answered.statusCode, answered.json().error.code]).toEqual([503, "store_unavailable"])
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(60)
    expect((await t.runs.runOf(tab.sessionId, runId))!.answered).toBeNull()
    failing = null
    const yes = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: "yes" } }, { ok: true, result: { answered: true } })
    expect(yes.res.json()).toEqual({ runId, questionId: "q1", answer: "yes" })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(100)
    await tab.detach()
  })
})

describe("following a run", () => {
  it("reads the panel's report and what the run's own jobs charged, while the tab is away too", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    const jobIds = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"]
    const body = {
      seq: 3,
      state: "working",
      stage: "working",
      steps: [{ step: "pauses", agent: "cutter", state: "done", says: "Cut 4 pauses" }],
      working: ["captions"],
      feed: [
        { seq: 1, atS: 0.5, agent: "lead", text: "Reading the request" },
        { seq: 2, atS: 12, agent: "cutter", text: "Cut 4 pauses" },
      ],
      batches: ["p_00000000-0000-4000-8000-000000000001"],
      jobIds,
    }
    expect((await report(t, tab, runId, body)).statusCode).toBe(204)
    await tab.detach()
    const read = await agentInject(t, { method: "GET", url: `${runsUrl(tab.sessionId)}/${runId}?feedAfter=1` }, { scopes: ["editor:read"] })
    expect(read.statusCode, read.body).toBe(200)
    expect(read.json()).toMatchObject({
      runId,
      state: "working",
      tab: "tab_away",
      stage: "working",
      quoted: 60,
      parts: PRICED_PARTS,
      steps: body.steps,
      working: ["captions"],
      feed: [body.feed[1]],
      batches: body.batches,
      // What the server read from the run's own usage logs, never the job ids the panel reports.
      charged: { credits: 12, settled: false },
    })
    expect(t.charges.at(-1)).toEqual({ userId: "00000000-0000-4000-8000-000000000001", sessionId: tab.sessionId, runId })
  })

  it("another session's run, another account's or another app's session is not found", async () => {
    const t = await testApp()
    const mine = await runsTab(t)
    await allow(t, mine, 500)
    const runId = (await started(t, mine, (await quoted(t, mine)).quoteId)).res.json().runId as string
    const another = await runsTab(t)
    const url = (sid: string) => `${runsUrl(sid)}/${runId}`
    expect((await agentInject(t, { method: "GET", url: url(another.sessionId) })).json()).toMatchObject({ error: { code: "run_not_found" } })
    for (const who of [{ userId: OTHER }, { app: "app-2" }]) {
      for (const request of [
        { method: "GET" as const, url: url(mine.sessionId) },
        { method: "POST" as const, url: `${url(mine.sessionId)}/stop`, payload: {} },
        { method: "POST" as const, url: `${url(mine.sessionId)}/answer`, payload: { answer: "yes" } },
        { method: "POST" as const, url: runsUrl(mine.sessionId), payload: { action: "quote", plan: PLAN } },
      ]) {
        const res = await agentInject(t, request, who)
        expect([res.statusCode, res.json().error.code], `${JSON.stringify(who)} ${request.method} ${request.url}`).toEqual([404, "session_not_found"])
      }
    }
    await mine.detach()
    await another.detach()
  })
})

describe("who may quote, start, answer, stop and read a run", () => {
  it("API keys are refused, and anything but an OAuth app's MCP session finds no route", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const requests = [
      { method: "POST" as const, url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN } },
      { method: "GET" as const, url: `${runsUrl(tab.sessionId)}/run_00000000-0000-4000-8000-000000000000` },
      { method: "POST" as const, url: `${runsUrl(tab.sessionId)}/run_00000000-0000-4000-8000-000000000000/stop`, payload: {} },
      { method: "POST" as const, url: `${runsUrl(tab.sessionId)}/run_00000000-0000-4000-8000-000000000000/answer`, payload: { answer: "no" } },
    ]
    for (const request of requests) {
      for (const credential of ["api_token", "billing_key"]) {
        const res = await agentInject(t, request, { credential })
        expect([res.statusCode, res.json().error.code], `${credential} ${request.url}`).toEqual([403, "personal_key_refused"])
      }
      for (const who of [{ credential: "jwt" }, { credential: null }, { app: null }]) expect((await agentInject(t, request, who)).statusCode, JSON.stringify(who)).toBe(404)
      // The person's own sign-in is not the MCP hop.
      expect((await t.app.inject({ ...request, headers: jwt() })).statusCode).toBe(404)
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("quoting, starting, answering and stopping need editor:write and an edit session; reading needs editor:read", async () => {
    const t = await testApp()
    const read = await runsTab(t, { grant: "read" })
    const edit = await runsTab(t)
    for (const request of [
      { method: "POST" as const, url: runsUrl(edit.sessionId), payload: { action: "quote", plan: PLAN } },
      { method: "POST" as const, url: runsUrl(edit.sessionId), payload: { action: "start", quoteId: "q_00000000-0000-4000-8000-000000000000", plan: PLAN } },
      { method: "POST" as const, url: `${runsUrl(edit.sessionId)}/run_00000000-0000-4000-8000-000000000000/stop`, payload: {} },
      { method: "POST" as const, url: `${runsUrl(edit.sessionId)}/run_00000000-0000-4000-8000-000000000000/answer`, payload: { answer: "yes" } },
    ]) {
      const notGranted = await agentInject(t, request, { scopes: ["editor:read"] })
      expect([notGranted.statusCode, notGranted.json().error.code], request.url).toEqual([403, "editor_not_granted"])
      expect(notGranted.json().error.details).toEqual({ scope: "editor:write" })
      const readOnly = await agentInject(t, { ...request, url: request.url.replace(edit.sessionId, read.sessionId) })
      expect([readOnly.statusCode, readOnly.json().error.code], request.url).toEqual([403, "read_only_session"])
      const none = await agentInject(t, request, { scopes: ["workflows:read"] })
      expect([none.statusCode, none.json().error.code]).toEqual([403, "editor_not_granted"])
    }
    const reading = await agentInject(t, { method: "GET", url: `${runsUrl(read.sessionId)}/run_00000000-0000-4000-8000-000000000000` }, { scopes: ["editor:read"] })
    expect([reading.statusCode, reading.json().error.code]).toEqual([404, "run_not_found"])
    expect(read.commands).toEqual([])
    expect(edit.commands).toEqual([])
    await read.detach()
    await edit.detach()
  })

  it("a run kind to a tab that did not list it is refused tab_outdated, before anything is sent or counted", async () => {
    const t = await testApp()
    const old = await pairedTab(t, { commandKinds: ["timeline", "apply", "undo", "add_media", "frames", "show"] })
    const res = await agentInject(t, { method: "POST", url: runsUrl(old.sessionId), payload: { action: "quote", plan: PLAN } })
    expect([res.statusCode, res.json().error.code]).toEqual([409, "tab_outdated"])
    const none = await pairedTab(t)
    expect((await agentInject(t, { method: "POST", url: runsUrl(none.sessionId), payload: { action: "quote", plan: PLAN } })).json().error.code).toBe("tab_outdated")
    expect(old.commands).toEqual([])
    await old.detach()
    await none.detach()
  })

  it("the commands route never takes a run kind: a run is quoted and started only through the runs route", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    for (const kind of ["run_quote", "run_start", "run_answer", "run_stop"]) {
      const res = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/commands`, payload: { kind, args: { runId: "run_x", quote: { total: 0 } } } })
      expect([res.statusCode, res.json().error.code], kind).toEqual([400, "validation_error"])
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it(`the ${RUNS_PER_MINUTE + 1}st quote or start in a minute is refused runs_rate_limited; a refused one is not counted`, async () => {
    const t = await testApp()
    // Keep all quotes in one clock minute, even when the test starts just before rollover.
    t.advance(60_000 - (Date.now() % 60_000) + 1_000)
    const tab = await runsTab(t)
    // Refused before the count: a bad plan, a used quote.
    expect((await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: { steps: [] } } })).statusCode).toBe(400)
    for (let i = 0; i < RUNS_PER_MINUTE; i++) await quoted(t, tab)
    const over = await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN } })
    expect([over.statusCode, over.json().error.code]).toEqual([429, "runs_rate_limited"])
    expect(over.json().error.details.retryAfterSeconds).toBeGreaterThan(0)
    expect(tab.commands.filter((c) => c.kind === "run_quote")).toHaveLength(RUNS_PER_MINUTE)
    await tab.detach()
  })

  it("logs no request body: no plan, no text, no quote", async () => {
    const logStream = new PassThrough()
    const lines: string[] = []
    logStream.on("data", (chunk: Buffer) => lines.push(chunk.toString()))
    const t = await testApp({ logStream })
    const tab = await runsTab(t)
    const secret = { steps: ["music", "picture"], musicStyle: "Zebulon Quixote anthem", picture: { instruction: "Paint Quixote's private garden", what: "Zebulon mug" } }
    const quote = await quoted(t, tab, TAB_QUOTE, secret)
    await started(t, tab, quote.quoteId, { ok: true, result: { asking: true } }, secret)
    expect((await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: { ...secret, musicStyle: "Zebulon www.example.com" } } })).statusCode).toBe(400)
    // A store that does not answer is logged, without the body either.
    t.server.broken = true
    expect((await agentInject(t, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: secret } })).statusCode).toBe(503)
    t.server.broken = false
    await new Promise((r) => setTimeout(r, 20))
    const logged = lines.join("")
    expect(logged).toContain("/runs")
    expect(logged).not.toMatch(/Zebulon|Quixote|talk\.mp4/)
    await tab.detach()
  })
})

describe("answering a run's question and stopping it", () => {
  it("an agent's yes above what is left answers needs_person; within it, the tab is told; whoever answers first decides", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    const asking = (seq: number, id: string, extraCredits: number) => report(t, tab, runId, { seq, state: "awaiting_answer", question: { id, kind: "extra", text: "Add the creative pass?", extraCredits } })
    const answer = (yes: boolean) => agentInject(t, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: yes ? "yes" : "no" } })
    expect((await answer(true)).json().error.code).toBe("no_question")
    expect((await asking(1, "q1", 41)).statusCode).toBe(204)
    const above = await answer(true)
    expect([above.statusCode, above.json().error.code]).toEqual([409, "needs_person"])
    expect(tab.commands.filter((c) => c.kind === "run_answer")).toEqual([])
    expect((await asking(2, "q2", 40)).statusCode).toBe(204)
    const yes = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: "yes" } }, { ok: true, result: { answered: true } })
    expect(yes.command).toMatchObject({ kind: "run_answer", args: { runId, questionId: "q2", answer: "yes" } })
    expect(yes.res.json()).toEqual({ runId, questionId: "q2", answer: "yes" })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 100, left: 0 })
    const second = await answer(false)
    expect([second.statusCode, second.json().error]).toEqual([409, expect.objectContaining({ code: "already_answered", details: { runId, by: "agent" } })])
    // A question the person answered first in the panel: the agent's yes did not count, and is credited back.
    expect((await asking(3, "q3", 0)).statusCode).toBe(204)
    expect((await asking(4, "q4", 30)).statusCode).toBe(204)
    await report(t, tab, runId, { seq: 5, state: "working" })
    await allow(t, tab, 130)
    await asking(6, "q5", 30)
    const late = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/answer`, payload: { answer: "yes" } }, { ok: false, error: { code: "already_answered", message: "answered", details: { by: "person" } } })
    expect([late.res.statusCode, late.res.json().error.code]).toEqual([409, "already_answered"])
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 100, left: 30 })
    expect((await t.runs.runOf(tab.sessionId, runId))!.answered).toEqual({ questionId: "q5", by: "person" })
    await tab.detach()
  })

  it("stop relays run_stop; a run the tab no longer holds ends interrupted; a run that ended is answered as it is", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    const stop = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/stop`, payload: {} }, { ok: true, result: { stopping: true } })
    expect(stop.command).toMatchObject({ kind: "run_stop", args: { runId } })
    expect(stop.command.budgetMs).toBeLessThanOrEqual(tabBudgetMs(COMMAND_BUDGET_MS.run_stop))
    expect(stop.res.json()).toEqual({ runId, state: "stopping" })
    const gone = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/stop`, payload: {} }, { ok: false, error: { code: "run_not_found", message: "not here" } })
    expect(gone.res.json()).toEqual({ runId, state: "interrupted" })
    const before = tab.commands.length
    const again = await agentInject(t, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/stop`, payload: {} })
    expect(again.json()).toEqual({ runId, state: "interrupted" })
    expect(tab.commands.length).toBe(before)
    // The debit stays: jobs it started may still be charged.
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(60)
    await tab.detach()
  })
})

describe("the session view", () => {
  it("names the session's newest run and whether the person's own run is on", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const view = async () => (await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` }, { scopes: ["editor:read"] })).json()
    expect(await view()).toMatchObject({ run: null, personRun: false })
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId, { ok: true, result: { asking: true } })).res.json().runId as string
    expect(await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/person-run`, headers: { ...jwt(), "x-editor-panel": tab.panelSecret }, payload: { on: true } })).toMatchObject({ statusCode: 204 })
    expect(await view()).toMatchObject({ run: { runId, state: "awaiting_person" }, personRun: true })
    await tab.detach()
  })
})

