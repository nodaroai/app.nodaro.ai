// The editor tab's side of an agent's Edit with AI runs: the panel's report of a run, the person's spending
// limit, the run a reloaded tab still holds, and whether the person's own run is on.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { config } from "../../../lib/config.js"
import { OTHER, PROJECT, jwt, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, heartbeatOf, type Tab } from "./editor-agent-agent-kit.js"
import { RUN_KINDS, allow, quoted, report, runsApp, runsTab, runsUrl, started } from "./editor-agent-runs-kit.js"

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
const testApp = async () => {
  const t = await runsApp()
  open = t
  return t
}

const RUN = "run_00000000-0000-4000-8000-000000000000"

describe("who may post the panel's run routes", () => {
  it("only the person's own sign-in, with the session's panel secret, on their own session", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const routes = [
      { url: `/v1/editor-agent/sessions/${tab.sessionId}/runs/${RUN}`, payload: { seq: 1, state: "working" } },
      { url: `/v1/editor-agent/sessions/${tab.sessionId}/limit`, payload: { credits: 1_000 } },
      { url: `/v1/editor-agent/sessions/${tab.sessionId}/limit/lower`, payload: { credits: null } },
      { url: `/v1/editor-agent/sessions/${tab.sessionId}/held-run`, payload: { runId: null } },
      { url: `/v1/editor-agent/sessions/${tab.sessionId}/person-run`, payload: { on: true } },
    ]
    for (const route of routes) {
      for (const kind of ["app_token", "api_token", "internal"]) {
        const res = await t.app.inject({ method: "POST", ...route, headers: { "x-test-user": "00000000-0000-4000-8000-000000000001", "x-test-kind": kind, "x-editor-panel": tab.panelSecret } })
        expect([res.statusCode, res.json().error.code], `${kind} ${route.url}`).toEqual([403, "forbidden"])
      }
      // The MCP hop, as an agent's tool would call it, is never the person.
      const hop = await agentInject(t, { method: "POST", ...route })
      expect(hop.statusCode, route.url).toBe(403)
      const noSecret = await t.app.inject({ method: "POST", ...route, headers: jwt() })
      expect([noSecret.statusCode, noSecret.json().error.code], route.url).toEqual([403, "not_this_panel"])
      const wrong = await t.app.inject({ method: "POST", ...route, headers: { ...jwt(), "x-editor-panel": "x".repeat(43) } })
      expect(wrong.json().error.code, route.url).toBe("not_this_panel")
      const other = await t.app.inject({ method: "POST", ...route, headers: { ...jwt(OTHER), "x-editor-panel": tab.panelSecret } })
      expect([other.statusCode, other.json().error.code], route.url).toEqual([404, "session_not_found"])
    }
    // None of them set anything.
    expect(await t.runs.sessionRuns(tab.sessionId)).toEqual({ newest: null, active: null, personRun: false, limit: { set: false, credits: 0, spent: 0, left: 0 } })
    await tab.detach()
  })

  it("an app token cannot set the limit, and an agent cannot reach it at all", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const appToken = await allow(t, tab, 5_000, undefined, { "x-test-user": "00000000-0000-4000-8000-000000000001", "x-test-kind": "app_token" })
    expect([appToken.statusCode, appToken.json().error.code]).toEqual([403, "forbidden"])
    expect((await agentInject(t, { method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/limit`, payload: { credits: 5_000 } })).statusCode).toBe(403)
    // No route on the agent's side sets a limit.
    expect((await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/limit`, payload: { credits: 5_000 } })).statusCode).toBe(404)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.set).toBe(false)
    await tab.detach()
  })
})

describe("the person's limit", () => {
  it("a limit below the waiting run's total changes nothing; Allow starts it once; an unknown run is not found", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId, { ok: true, result: { asking: true } })).res.json().runId as string
    const below = await allow(t, tab, 59, runId)
    expect([below.statusCode, below.json().error]).toEqual([409, expect.objectContaining({ code: "limit_below_run", details: { required: 60 } })])
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.set).toBe(false)
    expect((await allow(t, tab, 60, runId)).json()).toEqual({ limit: { set: true, credits: 60, spent: 60, left: 0 }, run: { runId, state: "starting" } })
    const twice = await allow(t, tab, 60, runId)
    expect([twice.statusCode, twice.json().error.code]).toEqual([409, "run_not_waiting"])
    expect((await allow(t, tab, 60, RUN)).json().error.code).toBe("run_not_found")
    await report(t, tab, runId, { seq: 1, state: "done" })
    const ended = await allow(t, tab, 60, runId)
    expect([ended.statusCode, ended.json().error.code]).toEqual([409, "run_ended"])
    for (const credits of [-1, 1.5, 1_000_001, "100"]) expect((await allow(t, tab, credits as number)).statusCode, String(credits)).toBe(400)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(60)
    await tab.detach()
  })

  it("Not now in the panel declines the waiting run, with nothing debited", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId, { ok: true, result: { asking: true } })).res.json().runId as string
    expect((await report(t, tab, runId, { seq: 1, state: "declined", reason: "not_now" })).statusCode).toBe(200)
    const read = (await agentInject(t, { method: "GET", url: `${runsUrl(tab.sessionId)}/${runId}` })).json()
    expect(read).toMatchObject({ state: "declined", reason: "not_now", charged: { credits: 12, settled: false } })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(0)
    await tab.detach()
  })
})

/** The panel's limit line: lower the limit to `credits`, or clear it (`null`). */
const lower = (t: TestApp, tab: Pick<Tab, "sessionId" | "panelSecret">, credits: unknown) =>
  t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/limit/lower`, headers: { ...jwt(), "x-editor-panel": tab.panelSecret }, payload: { credits } })

describe("the session's limit, as the panel shows it and lets the person lower or clear it", () => {
  it("is told the tab that runs agent runs with the pairing, the rejoin and every heartbeat; a tab that runs none is told nothing new", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const none = { set: false, credits: 0, spent: 0, left: 0 }
    expect((await heartbeatOf(t, tab, { commandKinds: RUN_KINDS })).json()).toEqual({ state: "connected", runLimit: none })
    await allow(t, tab, 500)
    await started(t, tab, (await quoted(t, tab)).quoteId)
    const limit = { set: true, credits: 500, spent: 60, left: 440 }
    expect((await heartbeatOf(t, tab, { commandKinds: RUN_KINDS })).json()).toEqual({ state: "connected", runLimit: limit })
    // A tab that names no run kind: the answer is as it was.
    expect((await heartbeatOf(t, tab, { commandKinds: ["timeline", "apply"] })).json()).toEqual({ state: "connected" })
    expect((await heartbeatOf(t, tab)).json()).toEqual({ state: "connected" })
    // After a reload: the rejoin says it, so the panel shows it before any run ends.
    await tab.detach()
    const rejoin = (commandKinds?: string[]) =>
      t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/rejoin`, headers: jwt(), payload: { rejoinToken, projectId: PROJECT, editorReady: true, ...(commandKinds ? { commandKinds } : {}) } })
    let rejoinToken = tab.rejoinToken
    const rejoined = await rejoin(RUN_KINDS)
    expect(rejoined.json()).toMatchObject({ sessionId: tab.sessionId, runLimit: limit })
    rejoinToken = rejoined.json().rejoinToken as string
    const older = await rejoin(["timeline", "apply"])
    expect(older.statusCode, older.body).toBe(200)
    expect(Object.keys(older.json())).not.toContain("runLimit")
  })

  it("is lowered (below what was debited too, leaving nothing) or cleared from the panel; never raised there; the next paid run then asks the person", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    expect((await report(t, tab, runId, { seq: 1, state: "done" })).statusCode).toBe(200)
    // The ended run's charge is read first (12 so far, not all settled: nothing given back yet).
    expect((await lower(t, tab, 100)).json()).toEqual({ limit: { set: true, credits: 100, spent: 60, left: 40 } })
    const raised = await lower(t, tab, 101)
    expect([raised.statusCode, raised.json().error]).toEqual([409, expect.objectContaining({ code: "limit_not_lower", details: { limit: { set: true, credits: 100, spent: 60, left: 40 } } })])
    expect((await lower(t, tab, 30)).json()).toEqual({ limit: { set: true, credits: 30, spent: 60, left: 0 } })
    expect((await quoted(t, tab)).withinLimit).toBe(false)
    expect((await lower(t, tab, null)).json()).toEqual({ limit: { set: false, credits: 0, spent: 60, left: 0 } })
    expect((await heartbeatOf(t, tab, { commandKinds: RUN_KINDS })).json()).toEqual({ state: "connected", runLimit: { set: false, credits: 0, spent: 60, left: 0 } })
    // No limit now: lowering would give the app one, so it is refused; clearing again changes nothing.
    expect((await lower(t, tab, 0)).json().error.code).toBe("limit_not_lower")
    expect((await lower(t, tab, null)).statusCode).toBe(200)
    // The next paid run waits for the person's Allow.
    const waiting = await started(t, tab, (await quoted(t, tab)).quoteId, { ok: true, result: { asking: true } })
    expect(waiting.res.json()).toMatchObject({ state: "awaiting_person" })
    expect(waiting.command.args).toMatchObject({ awaitingPerson: true, limit: { set: false, spent: 60 } })
    for (const credits of [-1, 1.5, 1_000_001, "100", undefined]) expect((await lower(t, tab, credits)).statusCode, String(credits)).toBe(400)
    const extra = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/limit/lower`, headers: { ...jwt(), "x-editor-panel": tab.panelSecret }, payload: { credits: 5, runId } })
    expect(extra.statusCode).toBe(400)
    await tab.detach()
  })

  it("once the session ended, lowering is refused as the session's end", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    await t.store.end(tab.sessionId, "closed_by_agent", "agent")
    const res = await lower(t, tab, 0)
    expect([res.statusCode, res.json().error.code]).toEqual([410, "session_ended"])
    await tab.detach()
  })
})

describe("the panel's report of a run", () => {
  it("is checked to the panel's shape before anything is kept", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    for (const body of [
      { seq: 0, state: "working" },
      { seq: 1, state: "starting" },
      { seq: 1, state: "awaiting_person" },
      { seq: 1, state: "working", url: "https://example.com" },
      { seq: 1, state: "working", steps: [{ step: "teleport", agent: "cutter", state: "done" }] },
      { seq: 1, state: "working", working: ["researcher"] },
      { seq: 1, state: "working", jobIds: ["not-a-job"] },
      { seq: 1, state: "working", batches: ["https://example.com/b"] },
      { seq: 1, state: "working", feed: Array.from({ length: 51 }, (_, i) => ({ seq: i + 1, atS: i, agent: "lead", text: "x" })) },
      { seq: 1, state: "awaiting_answer" },
      { seq: 1, state: "awaiting_answer", question: { id: "q1", kind: "extra", text: "More?", extraCredits: -5 } },
    ]) {
      const res = await report(t, tab, runId, body)
      expect([res.statusCode, res.json().error.code], JSON.stringify(body).slice(0, 80)).toEqual([400, "validation_error"])
    }
    expect((await t.runs.runOf(tab.sessionId, runId))!.seq).toBe(0)
    await tab.detach()
  })

  it("a waiting run is never reported as going; an ended run keeps its end; an unknown run is not found", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId, { ok: true, result: { asking: true } })).res.json().runId as string
    const early = await report(t, tab, runId, { seq: 1, state: "working" })
    expect([early.statusCode, early.json().error.code]).toEqual([409, "run_not_started"])
    await allow(t, tab, 60, runId)
    expect((await report(t, tab, runId, { seq: 1, state: "working" })).statusCode).toBe(204)
    expect((await report(t, tab, runId, { seq: 2, state: "stopped" })).statusCode).toBe(200)
    const after = await report(t, tab, runId, { seq: 3, state: "working" })
    expect([after.statusCode, after.json().error]).toEqual([409, expect.objectContaining({ code: "run_ended", details: { state: "stopped" } })])
    expect((await report(t, tab, RUN, { seq: 1, state: "done" })).json().error.code).toBe("run_not_found")
    await tab.detach()
  })

  it("a reloaded tab names the run it still holds (none): the run it no longer holds ends interrupted, keeping its debit", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    await tab.detach()
    const rejoined = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/rejoin`, headers: jwt(), payload: { rejoinToken: tab.rejoinToken, projectId: PROJECT, editorReady: true, commandKinds: ["run_quote", "run_start", "run_answer", "run_stop"] } })
    expect(rejoined.statusCode, rejoined.body).toBe(200)
    const secret = rejoined.json().panelSecret as string
    const held = (runId: string | null) => t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/held-run`, headers: { ...jwt(), "x-editor-panel": secret }, payload: { runId } })
    expect((await held(runId)).json()).toEqual({ interrupted: null })
    expect((await held(null)).json()).toEqual({ interrupted: runId })
    expect((await held(null)).json()).toEqual({ interrupted: null })
    expect((await t.runs.runOf(tab.sessionId, runId))!.state).toBe("interrupted")
    expect((await t.runs.sessionRuns(tab.sessionId)).limit.spent).toBe(60)
    // The old page's secret no longer works.
    const old = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/held-run`, headers: { ...jwt(), "x-editor-panel": tab.panelSecret }, payload: { runId: null } })
    expect(old.json().error.code).toBe("not_this_panel")
  })

  it("once the session ended, the panel's posts are refused as the session's end", async () => {
    const t = await testApp()
    const tab = await runsTab(t)
    await allow(t, tab, 500)
    const runId = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    await t.store.end(tab.sessionId, "closed_by_agent", "agent")
    for (const res of [await report(t, tab, runId, { seq: 1, state: "done" }), await allow(t, tab, 900)]) {
      expect([res.statusCode, res.json().error.code]).toEqual([410, "session_ended"])
    }
    // Ended with the session (interrupted, keeping its debit): the agent still reads it, for the hour the ended session is kept.
    const read = await agentInject(t, { method: "GET", url: `${runsUrl(tab.sessionId)}/${runId}` })
    expect(read.statusCode, read.body).toBe(200)
    expect(read.json()).toMatchObject({ runId, state: "interrupted", reason: "session_ended", tab: "ended" })
    await tab.detach()
  })
})

