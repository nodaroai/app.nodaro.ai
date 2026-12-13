// An ended agent-started Edit with AI run gives back to the person's limit what it did not use (decided 2026-12-13),
// over the real routes: the charge is what the server reads of the run's own holds, the give-back comes once the
// run ended and every hold of it settled (on the panel's end report, or the session's next read, quote, start or
// Allow), and a charge that cannot be read gives nothing back.
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { config } from "../../../lib/config.js"
import type { RunCharge } from "../../lib/editor-agent/run-wire.js"
import { type TestApp } from "./editor-agent-test-app.js"
import { agentInject } from "./editor-agent-agent-kit.js"
import { TAB_QUOTE, TAB_QUOTE_80, allow, quoted, report, runsApp, runsTab, runsUrl, started, type RunsApp } from "./editor-agent-runs-kit.js"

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

/** The routes with what the server reads of each run's holds set per run (unset: 0 so far, not all settled). */
async function settleApp(): Promise<{ t: RunsApp; charges: Map<string, RunCharge | null> }> {
  const charges = new Map<string, RunCharge | null>()
  const t = await runsApp({ charge: (runId) => (charges.has(runId) ? charges.get(runId)! : { credits: 0, settled: false }) })
  open = t
  return { t, charges }
}

const readRun = (t: TestApp, sessionId: string, runId: string) => agentInject(t, { method: "GET", url: `${runsUrl(sessionId)}/${runId}` }, { scopes: ["editor:read"] })

describe("an ended run's unused debit back in the limit", () => {
  it("a limit of 100, a run quoted 80 and charged 30: 70 is left once its holds settle, and a start of 60 fits", async () => {
    const { t, charges } = await settleApp()
    const tab = await runsTab(t)
    expect((await allow(t, tab, 100)).statusCode).toBe(200)
    const first = await started(t, tab, (await quoted(t, tab, TAB_QUOTE_80)).quoteId)
    expect(first.res.json()).toMatchObject({ state: "starting" })
    const runId = first.res.json().runId as string
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ credits: 100, spent: 80, left: 20 })

    // It ended, but a hold of it is still open: nothing comes back yet.
    expect((await report(t, tab, runId, { seq: 1, state: "done" })).statusCode).toBe(200)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 80, left: 20 })
    expect((await readRun(t, tab.sessionId, runId)).json()).toMatchObject({ state: "done", charged: { credits: 0, settled: false } })

    // The end report answers the limit as it stands (nothing given back yet: a hold is still open).
    expect((await report(t, tab, runId, { seq: 2, state: "done" })).json()).toEqual({ limit: { set: true, credits: 100, spent: 80, left: 20 } })

    // Its holds settle at 30: the next read gives the rest back, once.
    charges.set(runId, { credits: 30, settled: true })
    expect((await readRun(t, tab.sessionId, runId)).json()).toMatchObject({ state: "done", quoted: 80, charged: { credits: 30, settled: true } })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ credits: 100, spent: 30, left: 70 })
    expect(await t.runs.runOf(tab.sessionId, runId)).toMatchObject({ reserved: 30, settled: { charged: 30 } })
    await readRun(t, tab.sessionId, runId)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 30, left: 70 })

    // The next run of 60 fits what is left: it starts without asking the person.
    const next = await quoted(t, tab, TAB_QUOTE)
    expect(next).toMatchObject({ total: 60, withinLimit: true, limit: { set: true, left: 70 } })
    expect((await started(t, tab, next.quoteId)).res.json()).toMatchObject({ state: "starting" })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 90, left: 10 })
  })

  it("tells the tab what is left after a give-back when the next run waits for the person", async () => {
    const { t, charges } = await settleApp()
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const runId = (await started(t, tab, (await quoted(t, tab, TAB_QUOTE_80)).quoteId)).res.json().runId as string
    await report(t, tab, runId, { seq: 1, state: "done" })
    charges.set(runId, { credits: 30, settled: true })
    // 80 does not fit the 70 left: the run waits for the person, and the tab is told the limit as it stands now.
    const { command, res } = await started(t, tab, (await quoted(t, tab, TAB_QUOTE_80)).quoteId)
    expect(res.json()).toMatchObject({ state: "awaiting_person" })
    expect(command.args).toMatchObject({ awaitingPerson: true, limit: { set: true, credits: 100, spent: 30, left: 70 } })
  })

  it("gives back on the panel's end report when every hold already settled, and on the session's next quote", async () => {
    const { t, charges } = await settleApp()
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const runId = (await started(t, tab, (await quoted(t, tab, TAB_QUOTE_80)).quoteId)).res.json().runId as string
    charges.set(runId, { credits: 30, settled: true })
    const ended = await report(t, tab, runId, { seq: 1, state: "stopped" })
    expect(ended.statusCode).toBe(200)
    // The panel is told what is left after the give-back, to show it.
    expect(ended.json()).toEqual({ limit: { set: true, credits: 100, spent: 30, left: 70 } })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 30, left: 70 })

    // A second run interrupted with its holds still open; settled by the time the agent quotes again.
    const second = (await started(t, tab, (await quoted(t, tab)).quoteId)).res.json().runId as string
    expect((await report(t, tab, second, { seq: 1, state: "failed" })).statusCode).toBe(200)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 90, left: 10 })
    charges.set(second, { credits: 5, settled: true })
    expect(await quoted(t, tab)).toMatchObject({ limit: { set: true, left: 65 }, withinLimit: true })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 35, left: 65 })
  })

  it("gives nothing back while the run goes on, never more than its debit, and nothing when its charge cannot be read", async () => {
    const { t, charges } = await settleApp()
    const tab = await runsTab(t)
    await allow(t, tab, 100)
    const runId = (await started(t, tab, (await quoted(t, tab, TAB_QUOTE_80)).quoteId)).res.json().runId as string
    charges.set(runId, { credits: 10, settled: true })
    expect((await report(t, tab, runId, { seq: 1, state: "working" })).statusCode).toBe(204)
    await readRun(t, tab.sessionId, runId)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 80 })

    // Ended, but the charge cannot be read: nothing comes back, and the run reads no charge.
    charges.set(runId, null)
    expect((await report(t, tab, runId, { seq: 2, state: "done" })).statusCode).toBe(200)
    expect((await readRun(t, tab.sessionId, runId)).json()).toMatchObject({ state: "done", charged: null })
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 80 })

    // Charged above its debit (it never is: every job of it is capped at its hold): the debit stays, never raised.
    charges.set(runId, { credits: 95, settled: true })
    await readRun(t, tab.sessionId, runId)
    expect((await t.runs.sessionRuns(tab.sessionId)).limit).toMatchObject({ spent: 80, left: 20 })
    expect(await t.runs.runOf(tab.sessionId, runId)).toMatchObject({ reserved: 80, settled: { charged: 95 } })
  })
})
