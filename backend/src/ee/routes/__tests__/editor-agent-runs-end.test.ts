// Agent-started Edit with AI runs at their edges, over the agent's side and the tab's: the person's balance shown
// only to a grant that may read credits, a start the store fails after making it, the stop of a run that waits for
// the person, a run read after its session ended, and runs turned off while one is going.
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { config } from "../../../lib/config.js"
import { EditorAgentStoreError } from "../../lib/editor-agent/errors.js"
import { ENDED_KEEP_S } from "../../lib/editor-agent/keys.js"
import { OTHER, jwt, openStream, panel, until, type TestApp } from "./editor-agent-test-app.js"
import { EDITOR_SCOPES, agentInject, heartbeatOf } from "./editor-agent-agent-kit.js"
import { PLAN, RUN_KINDS, TAB_QUOTE, TAB_QUOTE_80, allow, answeredAs, quoted, report, runsApp, runsTab, runsUrl, started, type RunsApp } from "./editor-agent-runs-kit.js"

const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["crew", "runs"]
})

let open: TestApp | null = null
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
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

const startOf = (sid: string, quoteId: string) => ({ method: "POST" as const, url: runsUrl(sid), payload: { action: "start", quoteId, plan: PLAN } })
const tabPost = (t: TestApp, tab: { sessionId: string; panelSecret: string }, path: string, payload: unknown) =>
  t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/${path}`, headers: panel(tab.panelSecret), payload: payload as never })

describe("the person's balance in a quote", () => {
  it("is shown only to a grant holding credits:read (the balance and whether it covers the quote); any other is told nothing of it, in a quote and in the new quote of a start refused quote_changed", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const credits = { scopes: [...EDITOR_SCOPES, "credits:read"] }
    const ask = (who = {}) => answeredAs(t, tab, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN } }, { ok: true, result: TAB_QUOTE }, who)
    expect((await ask(credits)).res.json().balance).toEqual({ available: 500, sufficient: true })
    expect(t.balanceReads).toEqual([60])
    const without = (await ask()).res.json()
    expect(without).not.toHaveProperty("balance")
    expect(JSON.stringify(without)).not.toMatch(/available|sufficient/)
    // Not even read for it.
    expect(t.balanceReads).toEqual([60])

    await allow(t, tab, 500)
    const higher = { ok: false, error: { code: "quote_changed", message: "went up", details: { quote: TAB_QUOTE_80 } } }
    const changed = await answeredAs(t, tab, startOf(tab.sessionId, (await quoted(t, tab)).quoteId), higher)
    expect(changed.res.json().error).toMatchObject({ code: "quote_changed", details: { quote: { total: 80 } } })
    expect(changed.res.json().error.details.quote).not.toHaveProperty("balance")
    const changedForCredits = await answeredAs(t, tab, startOf(tab.sessionId, (await quoted(t, tab)).quoteId), higher, credits)
    expect(changedForCredits.res.json().error.details.quote.balance).toEqual({ available: 500, sufficient: true })
    await tab.detach()
  })
})

describe("a start the store fails after making its run", () => {
  it("names the run, to be read first: it may hold its debit and the tab, and the agent can find and stop it", async () => {
    let relayDown = true
    let abortDown = true
    const down = () => new EditorAgentStoreError(new Error("store down"))
    const t = await testApp({
      relayOf: (real) => ({
        ...real,
        send: async (record, kind, args, opts) => {
          if (kind === "run_start" && relayDown) throw down()
          return real.send(record, kind, args, opts)
        },
      }),
      runsOf: (real) => ({
        ...real,
        abort: async (...args) => {
          if (abortDown) throw down()
          return real.abort(...args)
        },
      }),
    })
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const res = await agentInject(t, startOf(tab.sessionId, (await quoted(t, tab)).quoteId))
    expect([res.statusCode, res.json().error.code]).toEqual([503, "store_unavailable"])
    const runId = res.json().error.details.runId as string
    expect(res.json().error.details).toEqual({ kind: "run_start", runId })
    expect(res.json().error.message).toContain(runId)
    expect(res.json().error.recovery).toMatch(new RegExp(`^First call editor_get_run with run_id ${runId}`))
    expect((await t.runs.runOf(tab.sessionId, runId))!).toMatchObject({ state: "starting", reserved: 60 })
    // Once the tab is reached again, the stop ends it (the tab never held it).
    relayDown = false
    const stop = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/stop`, payload: {} }, { ok: false, error: { code: "run_not_found", message: "not here" } })
    expect(stop.res.json()).toEqual({ runId, state: "interrupted" })

    // The tab refused the start and the store failed to undo it: the run is named too.
    const refused = await answeredAs(t, tab, startOf(tab.sessionId, (await quoted(t, tab)).quoteId), { ok: false, error: { code: "run_busy", message: "busy", details: { by: "person" } } })
    expect(refused.res.json().error).toMatchObject({ code: "store_unavailable", details: { kind: "run_start", runId: refused.command.args.runId } })

    // It holds the tab until it is stopped.
    const held = refused.command.args.runId as string
    const busy = await agentInject(t, startOf(tab.sessionId, (await quoted(t, tab)).quoteId))
    expect(busy.json().error).toMatchObject({ code: "run_busy", details: { runId: held } })
    await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${held}/stop`, payload: {} }, { ok: false, error: { code: "run_not_found", message: "not here" } })

    // When the store does undo a start that was never sent, nothing is held and the agent may simply try again.
    abortDown = false
    relayDown = true
    const plain = await agentInject(t, startOf(tab.sessionId, (await quoted(t, tab)).quoteId))
    expect([plain.statusCode, plain.json().error.code]).toEqual([503, "store_unavailable"])
    expect(plain.json().error.recovery).toBe("Try again in a minute.")
    await tab.detach()
  })
})

describe("a start the store fails after crediting its run back", () => {
  it("is the plain 503: the run holds nothing, so the agent is not told to read it first", async () => {
    let quotesDown = false
    const t = await testApp({
      runsOf: (real) => ({
        ...real,
        putQuote: async (...args) => {
          if (quotesDown) throw new EditorAgentStoreError(new Error("store down"))
          return real.putQuote(...args)
        },
      }),
    })
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const quote = await quoted(t, tab)
    quotesDown = true
    // The tab refused it (the price went up): the run is credited back, then keeping the new quote fails.
    const changed = await answeredAs(t, tab, startOf(tab.sessionId, quote.quoteId), { ok: false, error: { code: "quote_changed", message: "went up", details: { quote: TAB_QUOTE_80 } } })
    expect([changed.res.statusCode, changed.res.json().error.code]).toEqual([503, "store_unavailable"])
    expect(changed.res.json().error.details).toBeUndefined()
    expect(changed.res.json().error.recovery).toBe("Try again in a minute.")
    const runId = changed.command.args.runId as string
    expect((await t.runs.runOf(tab.sessionId, runId))!).toMatchObject({ state: "failed", reason: "quote_changed", reserved: 0 })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    await tab.detach()
  })
})

describe("stopping a run that waits for the person", () => {
  it("ends it on the server at once (nothing was debited), frees the tab and tells it; the person's Allow that comes after starts nothing", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const start = await started(t, tab, (await quoted(t, tab)).quoteId, { ok: true, result: { asking: true } })
    expect(start.res.json()).toMatchObject({ state: "awaiting_person" })
    const runId = start.res.json().runId as string
    const stop = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/stop`, payload: {} }, { ok: true, result: { stopped: true } })
    expect(stop.command).toMatchObject({ kind: "run_stop", args: { runId } })
    expect(stop.res.json()).toEqual({ runId, state: "stopped" })
    expect((await t.runs.runOf(tab.sessionId, runId))!).toMatchObject({ state: "stopped", reserved: 0 })
    expect(await t.runs.sessionRuns(tab.sessionId)).toMatchObject({ active: null, limit: { spent: 0 } })
    const late = await allow(t, tab, 100, runId)
    expect([late.statusCode, late.json().error.code]).toEqual([409, "run_ended"])
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    // The tab is free: the next start begins once the person allows a limit.
    expect((await allow(t, tab, 100)).statusCode).toBe(200)
    expect((await started(t, tab, (await quoted(t, tab)).quoteId)).res.json()).toMatchObject({ state: "starting" })
    await tab.detach()
  })

  it("ends it on the server even when the tab does not hear the stop", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    await tab.detach()
    const stop = await agentInject(t, { method: "POST", url: `${runsUrl(tab.sessionId)}/${runId}/stop`, payload: {} })
    expect(stop.json()).toEqual({ runId, state: "stopped" })
    expect((await t.runs.runOf(tab.sessionId, runId))!.state).toBe("stopped")
  })
})

describe("a stop that races the run's own end", () => {
  it("answers the end the run already has, and sends the tab nothing for it: a decline before the stop of a waiting run, a report of its end before a reloaded tab's run_not_found", async () => {
    let race: "declined" | "done" | null = null
    const t = await testApp({
      runsOf: (real) => ({
        ...real,
        // The panel's report lands between the stop's read of the run and its own step.
        stopWaiting: async (sid, rid) => {
          if (race === "declined") await real.report(sid, rid, { seq: 1, state: "declined", body: { seq: 1, state: "declined" }, jobCount: 0 })
          return real.stopWaiting(sid, rid)
        },
        interrupt: async (sid, rid) => {
          if (race === "done") await real.report(sid, rid, { seq: 9, state: "done", body: { seq: 9, state: "done" }, jobCount: 1 })
          return real.interrupt(sid, rid)
        },
      }),
    })
    const tab = await runsTab(t)
    const waiting = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    race = "declined"
    const before = tab.commands.length
    const stop = await agentInject(t, { method: "POST", url: `${runsUrl(tab.sessionId)}/${waiting}/stop`, payload: {} })
    expect(stop.json()).toEqual({ runId: waiting, state: "declined" })
    expect(tab.commands.slice(before).map((c) => c.kind)).toEqual([])
    expect((await t.runs.runOf(tab.sessionId, waiting))!.state).toBe("declined")

    race = "done"
    await allow(t, tab, 500)
    const going = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    const late = await answeredAs(t, tab, { method: "POST", url: `${runsUrl(tab.sessionId)}/${going}/stop`, payload: {} }, { ok: false, error: { code: "run_not_found", message: "not here" } })
    expect(late.res.json()).toEqual({ runId: going, state: "done" })
    expect((await t.runs.runOf(tab.sessionId, going))!.state).toBe("done")
    await tab.detach()
  })
})

describe("a run after its session ended", () => {
  it("is read by the app and account that started it, read-only, for the hour the ended session is kept", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    expect((await report(t, tab, runId, { seq: 1, state: "working", jobIds: ["00000000-0000-4000-8000-00000000000a"] })).statusCode).toBe(204)
    await t.store.end(tab.sessionId, "closed_by_agent", "agent")
    const runUrl = `${runsUrl(tab.sessionId)}/${runId}`

    const read = await agentInject(t, { method: "GET", url: runUrl }, { scopes: ["editor:read"] })
    expect(read.statusCode, read.body).toBe(200)
    expect(read.json()).toMatchObject({ runId, state: "interrupted", reason: "session_ended", tab: "ended", quoted: 60, charged: { credits: 12, settled: false } })
    const view = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` })
    expect(view.json()).toMatchObject({ state: "ended", run: { runId, state: "interrupted" }, personRun: false })
    // Another app or another account finds no session.
    for (const who of [{ app: "app-2" }, { userId: OTHER }]) {
      const theirs = await agentInject(t, { method: "GET", url: runUrl }, who)
      expect([theirs.statusCode, theirs.json().error.code], JSON.stringify(who)).toEqual([404, "session_not_found"])
    }
    // Every call that would change it is refused as the session's end, on both sides.
    for (const request of [
      { method: "POST" as const, url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN } },
      startOf(tab.sessionId, "q_00000000-0000-4000-8000-000000000000"),
      { method: "POST" as const, url: `${runUrl}/answer`, payload: { answer: "yes" } },
      { method: "POST" as const, url: `${runUrl}/stop`, payload: {} },
    ]) {
      const res = await agentInject(t, request)
      expect([res.statusCode, res.json().error.code], request.url).toEqual([410, "session_ended"])
    }
    for (const [path, payload] of [[`runs/${runId}`, { seq: 2, state: "done" }], ["limit", { credits: 900, runId }], ["held-run", { runId: null }], ["person-run", { on: true }]] as const) {
      const res = await tabPost(t, tab, path, payload)
      expect([res.statusCode, res.json().error.code], path).toEqual([410, "session_ended"])
    }
    expect((await t.runs.runOf(tab.sessionId, runId, { afterEnd: true }))!).toMatchObject({ state: "interrupted", reserved: 60 })
    // The hour after, it is read no more.
    t.advance(ENDED_KEEP_S * 1000)
    const gone = await agentInject(t, { method: "GET", url: runUrl })
    expect([gone.statusCode, gone.json().error.code]).toEqual([404, "run_not_found"])
    await tab.detach()
  })
})

describe("runs turned off while one is going", () => {
  it("the tab's next heartbeat tells it to stop the runs an agent started, and the server ends them interrupted with their debits; the person's own run is untouched", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    expect((await tabPost(t, tab, "person-run", { on: true })).statusCode).toBe(204)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    expect((await report(t, tab, runId, { seq: 1, state: "working" })).statusCode).toBe(204)

    config.EDITOR_AGENT_FEATURES = ["crew"]
    const beat = await heartbeatOf(t, tab, { commandKinds: RUN_KINDS })
    expect(beat.json()).toEqual({ state: "connected", agentRuns: "off" })
    expect((await t.runs.runOf(tab.sessionId, runId))!).toMatchObject({ state: "interrupted", reason: "runs_off", reserved: 60 })
    expect(await t.runs.sessionRuns(tab.sessionId)).toMatchObject({ active: null, personRun: true, limit: { spent: 60 } })
    // Said again with every heartbeat of a tab that runs them; a tab that names no run kind hears nothing of it.
    expect((await heartbeatOf(t, tab, { commandKinds: RUN_KINDS })).json()).toEqual({ state: "connected", agentRuns: "off" })
    expect((await heartbeatOf(t, tab, { commandKinds: ["timeline", "apply"] })).json()).toEqual({ state: "connected" })
    // On again: runs are not said off (the session's limit is told, as to every tab that runs them), and the run keeps its end.
    config.EDITOR_AGENT_FEATURES = ["crew", "runs"]
    expect((await heartbeatOf(t, tab, { commandKinds: RUN_KINDS })).json()).toEqual({ state: "connected", runLimit: { set: true, credits: 500, spent: 60, left: 440 } })
    expect((await t.runs.runOf(tab.sessionId, runId))!.state).toBe("interrupted")
    await tab.detach()
  })

  it("a stream that attaches while one is going is told, before its first ping, which runs ended; one with none going hears nothing new", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    await tab.detach()

    config.EDITOR_AGENT_FEATURES = ["crew"]
    const stream = await openStream(base, tab.sessionId, panel(tab.panelSecret))
    await until(() => stream.pingedId() !== null)
    const types = stream.events.map((e) => e.type)
    expect(stream.events.filter((e) => e.type === "editor_agent_runs_off")).toEqual([{ type: "editor_agent_runs_off", data: { interrupted: [runId] } }])
    expect(types.indexOf("editor_agent_runs_off")).toBeLessThan(types.indexOf("editor_ping"))
    expect((await t.runs.runOf(tab.sessionId, runId))!).toMatchObject({ state: "interrupted", reason: "runs_off", reserved: 60 })
    stream.close()
    await until(() => stream.isEnded())

    const again = await openStream(base, tab.sessionId, { ...jwt(), "x-editor-panel": tab.panelSecret })
    await until(() => again.pingedId() !== null)
    expect(again.events.map((e) => e.type)).not.toContain("editor_agent_runs_off")
    again.close()
  })
})
