// Agent-started Edit with AI runs where the deployment has not turned them on (EDITOR_AGENT_FEATURES without
// `runs`, the default), and as a kill switch: none of their routes exists, no run command is known or sent, and
// everything an agent or a tab sees is what it was before runs existed — but for a tab that says it runs them,
// which is told they are off (and stops what an agent started: editor-agent-runs-end.test.ts).
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { config } from "../../../lib/config.js"
import { PROJECT, jwt, openStream, panel, until, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, heartbeatOf, pairedTab } from "./editor-agent-agent-kit.js"
import { PLAN, RUN_KINDS, runsApp, runsUrl } from "./editor-agent-runs-kit.js"

const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["crew"]
})

let open: TestApp | null = null
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

const RID = "run_00000000-0000-4000-8000-000000000000"

describe("where runs are off", () => {
  it("none of the runs' routes exists: the agent's and the tab's calls find no route", async () => {
    const t = await runsApp({ runsOn: false })
    open = t
    const tab = await pairedTab(t, { commandKinds: RUN_KINDS })
    for (const request of [
      { method: "POST" as const, url: runsUrl(tab.sessionId), payload: { action: "quote", plan: PLAN } },
      { method: "GET" as const, url: `${runsUrl(tab.sessionId)}/${RID}` },
      { method: "POST" as const, url: `${runsUrl(tab.sessionId)}/${RID}/answer`, payload: { answer: "yes" } },
      { method: "POST" as const, url: `${runsUrl(tab.sessionId)}/${RID}/stop`, payload: {} },
    ]) {
      expect((await agentInject(t, request)).statusCode, request.url).toBe(404)
    }
    for (const [path, payload] of [[`runs/${RID}`, { seq: 1, state: "done" }], ["limit", { credits: 100 }], ["limit/lower", { credits: null }], ["held-run", { runId: null }], ["person-run", { on: true }]] as const) {
      const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${tab.sessionId}/${path}`, headers: { ...jwt(), "x-editor-panel": tab.panelSecret }, payload })
      expect(res.statusCode, path).toBe(404)
    }
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("a tab's run kinds are stored as unknown, the commands route refuses every run kind, and the session view is as before", async () => {
    const t = await runsApp({ runsOn: false })
    open = t
    const tab = await pairedTab(t, { commandKinds: RUN_KINDS })
    expect((await t.store.load(tab.sessionId))!.panelKinds).toEqual(["timeline", "apply", "undo", "add_media", "frames", "show"])
    for (const kind of ["run_quote", "run_start", "run_answer", "run_stop"]) {
      const res = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/commands`, payload: { kind, args: {} } })
      expect([res.statusCode, res.json().error.code], kind).toEqual([400, "validation_error"])
    }
    const view = (await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` })).json()
    expect(Object.keys(view).sort()).toEqual(["agentName", "clientName", "editorReady", "expiresAt", "grant", "lastSeenAt", "mediaAdds", "projectId", "sessionId", "state"])
    expect(tab.commands).toEqual([])
    await tab.detach()
  })

  it("turned off after it was on: the session's run kinds read as unknown at once, so no run command can be sent to its tab", async () => {
    // On: a tab says it runs them.
    config.EDITOR_AGENT_FEATURES = ["crew", "runs"]
    const on = await runsApp({ runsOn: true })
    open = on
    const tab = await pairedTab(on, { commandKinds: RUN_KINDS })
    expect((await on.store.load(tab.sessionId))!.panelKinds).toContain("run_start")
    // Off (a restart applies it): the same session reads its run kinds as unknown, so no run command is sent.
    config.EDITOR_AGENT_FEATURES = ["crew"]
    expect((await on.store.load(tab.sessionId))!.panelKinds).not.toContain("run_start")
    await tab.detach()
  })

  it("a tab's heartbeat and stream are as before unless the tab says it runs them, which is told they are off; a session that never had a run is not written to", async () => {
    const t = await runsApp({ runsOn: false })
    open = t
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show"]
    const older = await pairedTab(t, { commandKinds: KINDS })
    expect((await heartbeatOf(t, older, { commandKinds: KINDS })).json()).toEqual({ state: "connected" })
    expect((await heartbeatOf(t, older)).json()).toEqual({ state: "connected" })
    const runner = await pairedTab(t, { commandKinds: RUN_KINDS })
    // No limit is told where runs are off, whatever the tab runs.
    expect((await heartbeatOf(t, runner, { commandKinds: RUN_KINDS })).json()).toEqual({ state: "connected", agentRuns: "off" })
    const rejoined = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${runner.sessionId}/rejoin`, headers: jwt(), payload: { rejoinToken: runner.rejoinToken, projectId: PROJECT, editorReady: true, commandKinds: RUN_KINDS } })
    expect(rejoined.statusCode, rejoined.body).toBe(200)
    expect(Object.keys(rejoined.json())).not.toContain("runLimit")
    // The stream: the crew, then the pings, as before.
    await older.detach()
    const stream = await openStream(base, older.sessionId, panel(older.panelSecret))
    await until(() => stream.pingedId() !== null)
    expect(stream.events.map((e) => e.type)).toEqual(["editor_crew", "editor_ping"])
    stream.close()
    expect(t.server.dump().filter((key) => key.endsWith(`runs:${older.sessionId}`) || key.endsWith(`runs:${runner.sessionId}`))).toEqual([])
    await runner.detach()
  })
})
