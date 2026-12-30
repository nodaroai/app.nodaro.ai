// The crew switch as a kill switch: where crews are turned off (EDITOR_AGENT_FEATURES without `crew`), a tab is
// handed no crew — not by its pairing, its rejoin or its stream — even one declared while they were on. The
// stored crew is left as it is: turned on again while the session lives, the tab is handed it again.
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { config } from "../../../lib/config.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalCrewRoutes } from "../editor-agent-internal-crew.js"
import { PROJECT, buildTestApp, jwt, openStream, panel, until, type TestApp } from "./editor-agent-test-app.js"
import { agentInject } from "./editor-agent-agent-kit.js"

const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show"]
const RESEARCHER = { agent: "researcher", name: "Researcher", color: "#0d9488", role: "Finds the best takes", home: "lane.video" }

let open: TestApp | null = null
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["crew"]
})
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

/** The tab's routes read the switch at each request, as the deployment's setting; the crew can be declared throughout. */
async function testApp(): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    await app.register(editorAgentRoutes, { ...deps, pingMs: 200 })
    await app.register(editorAgentInternalRoutes, { ...deps, crew: true })
    await app.register(editorAgentInternalCrewRoutes, { ...deps, crew: true })
  })
  return open
}

/** The first crew a stream of the session is sent, as it attaches. */
async function crewOnAttach(base: string, sessionId: string, panelSecret: string): Promise<unknown> {
  const stream = await openStream(base, sessionId, panel(panelSecret))
  try {
    await until(() => stream.events.some((e) => e.type === "editor_crew"))
    return stream.events.find((e) => e.type === "editor_crew")!.data
  } finally {
    stream.close()
  }
}

describe("where crews are turned off, a tab is handed no crew", () => {
  it("pairing, a rejoin and the stream give an empty crew; the stored crew is kept, and handed again once crews are back on", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    // Declared while crews are on, before the tab opened the link.
    const waiting = await t.store.create({ userId: "00000000-0000-4000-8000-000000000001", appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: PROJECT })
    const declared = await agentInject(t, { method: "PUT", url: `/v1/editor-agent/internal/sessions/${waiting.sessionId}/crew`, payload: { agents: [RESEARCHER] } })
    expect(declared.statusCode, declared.body).toBe(200)

    config.EDITOR_AGENT_FEATURES = []
    const pair = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: waiting.token, projectId: PROJECT, editorReady: true, commandKinds: KINDS, drawsCrew: true } })
    expect(pair.statusCode, pair.body).toBe(200)
    expect(pair.json().crew).toEqual([])
    // The panel moves an agent with its edits only where it is told crews are on.
    expect(pair.json()).not.toHaveProperty("crewOn")
    const rejoin = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${waiting.sessionId}/rejoin`,
      headers: jwt(),
      payload: { rejoinToken: pair.json().rejoinToken, projectId: PROJECT, editorReady: true, commandKinds: KINDS, drawsCrew: true },
    })
    expect(rejoin.statusCode, rejoin.body).toBe(200)
    expect(rejoin.json().crew).toEqual([])
    expect(rejoin.json()).not.toHaveProperty("crewOn")
    // A rejoin hands the tab a new panel secret: the stream is opened with it.
    expect(await crewOnAttach(base, waiting.sessionId, rejoin.json().panelSecret)).toEqual({ crew: [] })
    // Nothing stored was touched.
    expect(await t.store.crewOf(waiting.sessionId)).toEqual([RESEARCHER])

    config.EDITOR_AGENT_FEATURES = ["crew"]
    const again = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${waiting.sessionId}/rejoin`,
      headers: jwt(),
      payload: { rejoinToken: rejoin.json().rejoinToken, projectId: PROJECT, editorReady: true, commandKinds: KINDS, drawsCrew: true },
    })
    expect(again.statusCode, again.body).toBe(200)
    expect(again.json().crew).toEqual([RESEARCHER])
    expect(again.json().crewOn).toBe(true)
    expect(await crewOnAttach(base, waiting.sessionId, again.json().panelSecret)).toEqual({ crew: [RESEARCHER] })
  })
})
