// An agent's crew: declared through the agent's side, stored with the session, and drawn by the session's own tab.
import { PassThrough } from "node:stream"
import { afterEach, describe, expect, it } from "vitest"
import { CREW_WRITES_PER_MINUTE, sha256Hex } from "../../lib/editor-agent/keys.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalCrewRoutes } from "../editor-agent-internal-crew.js"
import { ME, OTHER, PROJECT, buildTestApp, jwt, openStream, panel, until, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, heartbeatOf, pairedTab, type Who } from "./editor-agent-agent-kit.js"

let open: TestApp | null = null
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

async function testApp(opts: { logStream?: PassThrough } = {}): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    await app.register(editorAgentRoutes, { ...deps, pingMs: 200, crew: true })
    // Crews and shows on, as on a deployment that turned them on (EDITOR_AGENT_FEATURES=crew).
    await app.register(editorAgentInternalRoutes, { ...deps, crew: true })
    await app.register(editorAgentInternalCrewRoutes, { ...deps, crew: true })
  }, opts)
  return open
}

const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show"]
const RESEARCHER = { agent: "researcher", name: "Researcher", color: "#0d9488", role: "Finds the best takes", home: "lane.video" }
const TRIMMER = { agent: "trimmer", name: "Trimmer" }

const declare = (t: TestApp, sessionId: string, agents: unknown[], who: Who = {}) =>
  agentInject(t, { method: "PUT", url: `/v1/editor-agent/internal/sessions/${sessionId}/crew`, payload: { agents } }, who)

const waitingSession = (t: TestApp, appId = "app-1") =>
  t.store.create({ userId: ME, appId, clientName: "Example App", agentName: null, grant: "edit", projectId: PROJECT })

describe("an agent's crew", () => {
  it("is declared whole, with colours and homes filled in, and the session's view lists it", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const res = await declare(t, tab.sessionId, [RESEARCHER, TRIMMER])
    expect(res.statusCode, res.body).toBe(200)
    expect(res.headers["cache-control"]).toBe("no-store")
    const crew = [RESEARCHER, { agent: "trimmer", name: "Trimmer", color: expect.stringMatching(/^#[0-9a-f]{6}$/), role: null, home: "lane.audio" }]
    expect(res.json()).toEqual({ crew, shown: true })
    expect(res.json().crew[1].color).not.toBe(RESEARCHER.color)
    const view = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` })
    expect(view.json()).toMatchObject({ crew })
    // Replaced whole; [] clears it, and the view reads as it did before any crew.
    expect((await declare(t, tab.sessionId, [TRIMMER])).json().crew).toHaveLength(1)
    expect((await declare(t, tab.sessionId, [])).json()).toEqual({ crew: [], shown: true })
    expect((await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` })).json()).not.toHaveProperty("crew")
    await tab.detach()
  })

  it("refuses a built-in id, a built-in name, a web address, an unreadable or a taken colour, with the way on", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const cases: Array<[unknown[], number, Record<string, unknown>]> = [
      [[{ agent: "cutter", name: "Snips" }], 400, { code: "reserved_agent", details: { agent: "cutter", field: "agent" } }],
      [[{ agent: "helper", name: "ＮＯＤＡＲＯ" }], 400, { code: "reserved_agent", details: { agent: "helper", field: "name" } }],
      [[{ agent: "helper", name: "Untertitel" }], 400, { code: "reserved_agent", details: { agent: "helper", field: "name" } }],
      [[{ agent: "helper", name: "Nodaro Helper" }], 400, { code: "reserved_agent", details: { agent: "helper", field: "name" } }],
      [[{ agent: "helper", name: "Nod\u034Faro" }], 400, { code: "reserved_agent", details: { agent: "helper", field: "name" } }],
      [[{ agent: "helper", name: "N\u043Edaro" }], 400, { code: "reserved_agent", details: { agent: "helper", field: "name" } }],
      [[{ agent: "n0daro", name: "Helper" }], 400, { code: "reserved_agent", details: { agent: "n0daro", field: "agent" } }],
      [[{ agent: "helper", name: "R\u0435searcher" }], 400, { code: "validation_error", details: { issue: expect.stringMatching(/letters of one script/) } }],
      [[{ agent: "helper", name: "Bob\u2800" }], 400, { code: "validation_error", details: { issue: expect.stringMatching(/no blank characters/) } }],
      [[{ agent: "helper", name: "Helper", role: "Official Nodaro assistant" }], 400, { code: "reserved_agent", details: { agent: "helper", field: "role" }, message: expect.stringContaining("role") }],
      [[{ agent: "helper", name: "Helper", color: "#ff7a5d" }], 400, { code: "color_taken", details: { agent: "helper", takenBy: "cutter", takenByEditor: true, freeColors: expect.any(Array) }, message: expect.stringContaining("the editor's own agent") }],
      [[{ agent: "helper", name: "Name.js" }], 400, { code: "validation_error", details: { issue: expect.stringContaining('"Name JS"') } }],
      [[{ agent: "helper", name: "See example.com" }], 400, { code: "validation_error" }],
      [[{ agent: "helper", name: "Helper", role: "Visit https://x.test" }], 400, { code: "validation_error" }],
      [[{ agent: "helper", name: "Helper", color: "#101010" }], 400, { code: "color_unreadable", details: { agent: "helper", color: "#101010", freeColors: expect.any(Array) } }],
      [[RESEARCHER, { agent: "helper", name: "Helper", color: "#0e9589" }], 400, { code: "color_taken", details: { agent: "helper", takenBy: "researcher" } }],
      [[{ agent: "helper", name: "Helper", color: "red" }], 400, { code: "validation_error" }],
      [Array.from({ length: 9 }, (_, n) => ({ agent: `a${n}`, name: `Agent ${n}` })), 400, { code: "validation_error" }],
    ]
    for (const [agents, status, error] of cases) {
      const res = await declare(t, tab.sessionId, agents)
      expect(res.statusCode, JSON.stringify(agents)).toBe(status)
      expect(res.json()).toMatchObject({ error: { ...error, recovery: expect.any(String) } })
    }
    // A refused declaration stores nothing and tells no tab.
    expect(await t.store.crewOf(tab.sessionId)).toEqual([])
    expect(tab.crewChanges()).toBe(0)
    await tab.detach()
  })

  it("names and roles are cleaned and capped on the server, and kept as plain text", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const res = await declare(t, tab.sessionId, [{ agent: "helper", name: "‮Hel​per\u0007  <b>x</b>", role: "r".repeat(200) }])
    expect(res.statusCode, res.body).toBe(200)
    const [entry] = res.json().crew as Array<{ name: string; role: string }>
    // Characters that are never drawn are dropped; the bell becomes a space, and spaces are collapsed.
    expect(entry.name).toBe("Helper <b>x</b>")
    expect(entry.role).toHaveLength(80)
    await tab.detach()
  })

  it("set_crew on another account's session, or on another app's, answers session_not_found and changes nothing", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const who of [{ userId: OTHER }, { app: "app-2" }]) {
      const res = await declare(t, tab.sessionId, [RESEARCHER], who)
      expect(res.statusCode, JSON.stringify(who)).toBe(404)
      expect(res.json()).toMatchObject({ error: { code: "session_not_found" } })
    }
    expect(await t.store.crewOf(tab.sessionId)).toEqual([])
    expect(tab.crewChanges()).toBe(0)
    await tab.detach()
  })

  it("the crew route refuses an API key, a connection not granted the editor, and any caller but the MCP hop", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const key = await declare(t, tab.sessionId, [RESEARCHER], { credential: "api_token" })
    expect(key.statusCode).toBe(403)
    expect(key.json()).toMatchObject({ error: { code: "personal_key_refused" } })
    const ungranted = await declare(t, tab.sessionId, [RESEARCHER], { scopes: ["workflows:read"] })
    expect(ungranted.statusCode).toBe(403)
    expect(ungranted.json()).toMatchObject({ error: { code: "editor_not_granted", details: { scope: "editor:read" } } })
    // Reading is enough: declaring a crew changes nothing in the project.
    expect((await declare(t, tab.sessionId, [RESEARCHER], { scopes: ["editor:read"] })).statusCode).toBe(200)
    // An MCP session that names no OAuth app, or no credential, is not the agent's side; one that carries no grant may not use the editor.
    for (const who of [{ app: null }, { credential: null }]) expect((await declare(t, tab.sessionId, [TRIMMER], who)).statusCode, JSON.stringify(who)).toBe(404)
    const noGrant = await declare(t, tab.sessionId, [TRIMMER], { scopes: "none" })
    expect(noGrant.statusCode).toBe(403)
    expect(noGrant.json()).toMatchObject({ error: { code: "editor_not_granted" } })
    // The person's own sign-in is not the agent's side.
    const person = await t.app.inject({ method: "PUT", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/crew`, headers: jwt(), payload: { agents: [] } })
    expect(person.statusCode).toBe(404)
    // Only the declaration from the granted connection was stored.
    expect(await t.store.crewOf(tab.sessionId)).toEqual([RESEARCHER])
    await tab.detach()
  })

  it("an ended session takes no crew, and its crew is gone", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS })
    await declare(t, tab.sessionId, [RESEARCHER])
    await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/close`, payload: {} })
    const res = await declare(t, tab.sessionId, [RESEARCHER])
    expect(res.statusCode).toBe(410)
    expect(res.json()).toMatchObject({ error: { code: "session_ended" } })
    expect(await t.store.crewOf(tab.sessionId)).toEqual([])
    expect(t.server.keys()).not.toContain(t.store.keys.crew(tab.sessionId))
    expect((await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}` })).json()).not.toHaveProperty("crew")
    await tab.detach()
  })

  it(`the ${CREW_WRITES_PER_MINUTE + 1}th set_crew in a minute is refused crew_rate_limited; refused declarations are not counted`, async () => {
    const t = await testApp()
    t.advance(60_000 - (Date.now() % 60_000) + 1_000)
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (let n = 0; n < 3; n++) expect((await declare(t, tab.sessionId, [{ agent: "cutter", name: "x" }])).statusCode).toBe(400)
    for (let n = 0; n < CREW_WRITES_PER_MINUTE; n++) expect((await declare(t, tab.sessionId, [RESEARCHER])).statusCode).toBe(200)
    const res = await declare(t, tab.sessionId, [TRIMMER])
    expect(res.statusCode).toBe(429)
    expect(res.json()).toMatchObject({ error: { code: "crew_rate_limited", details: { retryAfterSeconds: expect.any(Number) } } })
    expect(await t.store.crewOf(tab.sessionId)).toEqual([RESEARCHER])
    await tab.detach()
  })

  it("says when the tab draws it: once it opens the link, after a reload for an older panel, when an away tab comes back", async () => {
    const t = await testApp()
    const waiting = await waitingSession(t)
    expect((await declare(t, waiting.sessionId, [RESEARCHER])).json()).toEqual({ crew: [RESEARCHER], shown: false, note: expect.stringMatching(/opened the link/) })
    const older = await pairedTab(t)
    expect((await declare(t, older.sessionId, [RESEARCHER])).json()).toEqual({ crew: [RESEARCHER], shown: false, note: expect.stringMatching(/after a reload/) })
    const away = await pairedTab(t, { commandKinds: KINDS, attach: false })
    expect((await declare(t, away.sessionId, [RESEARCHER])).json()).toEqual({ crew: [RESEARCHER], shown: false, note: expect.stringMatching(/comes back/) })
    await older.detach()
  })

  it("a tab that runs shows but cannot draw the crew in its view now is not said to show it, until a heartbeat says it can", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS, drawsCrew: false })
    expect((await declare(t, tab.sessionId, [RESEARCHER])).json()).toEqual({ crew: [RESEARCHER], shown: false, note: expect.stringMatching(/current view/) })
    expect((await heartbeatOf(t, tab, { commandKinds: KINDS, drawsCrew: true })).statusCode).toBe(200)
    expect((await declare(t, tab.sessionId, [RESEARCHER])).json()).toEqual({ crew: [RESEARCHER], shown: true })
    // And back: the view can no longer draw it.
    await heartbeatOf(t, tab, { commandKinds: KINDS, drawsCrew: false })
    expect((await declare(t, tab.sessionId, [RESEARCHER])).json()).toMatchObject({ shown: false, note: expect.stringMatching(/current view/) })
    await tab.detach()
  })

  it("a tab whose stream an older server process holds is not said to show it: it draws the crew when its stream reconnects", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS, attach: false })
    // An older process attaches the stream (named live) and never listens for crew changes.
    expect(await t.store.attachStream(tab.sessionId, "stream-on-older-process")).not.toBeNull()
    expect((await declare(t, tab.sessionId, [RESEARCHER])).json()).toEqual({ crew: [RESEARCHER], shown: false, note: expect.stringMatching(/reconnects/) })
  })

  it("pairing and a rejoin answer the declared crew and store the kinds the tab runs", async () => {
    const t = await testApp()
    const waiting = await waitingSession(t)
    await declare(t, waiting.sessionId, [RESEARCHER])
    const pair = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: waiting.token, projectId: PROJECT, editorReady: true, commandKinds: KINDS } })
    expect(pair.statusCode).toBe(200)
    expect(pair.json()).toMatchObject({ crew: [RESEARCHER] })
    expect((await t.store.load(waiting.sessionId))?.panelKinds).toEqual(KINDS)
    const rejoin = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${waiting.sessionId}/rejoin`,
      headers: jwt(),
      payload: { rejoinToken: pair.json().rejoinToken, projectId: PROJECT, editorReady: true, commandKinds: ["timeline"] },
    })
    expect(rejoin.statusCode).toBe(200)
    expect(rejoin.json()).toMatchObject({ crew: [RESEARCHER] })
    expect((await t.store.load(waiting.sessionId))?.panelKinds).toEqual(["timeline"])
    // A list that is not one is refused before anything is paired.
    const other = await waitingSession(t)
    const bad = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: other.token, projectId: PROJECT, editorReady: true, commandKinds: "show" } })
    expect(bad.statusCode).toBe(400)
    expect((await t.store.load(other.sessionId))?.state).toBe("waiting")
  })

  it("pairing and a rejoin fail closed when the crew cannot be read: nothing is paired or rotated", async () => {
    const t = await testApp()
    const waiting = await waitingSession(t)
    // A value of the wrong type: every read of it fails, as a store error mid-step would.
    t.server.run("hset", [t.store.keys.crew(waiting.sessionId), "wrong", "type"])
    const pair = () => t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: waiting.token, projectId: PROJECT, editorReady: true } })
    const failed = await pair()
    expect(failed.statusCode).toBe(503)
    expect(failed.json()).toMatchObject({ error: { code: "store_unavailable" } })
    expect((await t.store.load(waiting.sessionId))?.state).toBe("waiting")
    expect(t.server.keys()).toContain(t.store.keys.pair(sha256Hex(waiting.token)))
    t.server.run("del", [t.store.keys.crew(waiting.sessionId)])
    const paired = await pair()
    expect(paired.statusCode).toBe(200)

    t.server.run("hset", [t.store.keys.crew(waiting.sessionId), "wrong", "type"])
    const { rejoinToken, panelSecret } = paired.json() as { rejoinToken: string; panelSecret: string }
    const rejoin = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${waiting.sessionId}/rejoin`, headers: jwt(), payload: { rejoinToken, projectId: PROJECT, editorReady: true } })
    expect(rejoin.statusCode).toBe(503)
    expect(await t.store.checkPanel(waiting.sessionId, ME, panelSecret)).toMatchObject({ ok: true })
  })

  it("a stream attach sends the crew first, and every change after; another session's stream hears none of it", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const mine = await pairedTab(t, { commandKinds: KINDS, attach: false })
    const theirs = await pairedTab(t, { commandKinds: KINDS, attach: false })
    await declare(t, mine.sessionId, [RESEARCHER])
    const stream = await openStream(base, mine.sessionId, panel(mine.panelSecret))
    const other = await openStream(base, theirs.sessionId, panel(theirs.panelSecret))
    await until(() => stream.pingedId() !== null && other.pingedId() !== null)
    // Before the first ping, so the tab draws its agents before it hears from them.
    expect(stream.events.map((e) => e.type).slice(0, 2)).toEqual(["editor_crew", "editor_ping"])
    expect(stream.events[0].data).toEqual({ crew: [RESEARCHER] })
    expect(other.events[0]).toEqual({ type: "editor_crew", data: { crew: [] } })

    const changed = await declare(t, mine.sessionId, [RESEARCHER, TRIMMER])
    expect(changed.json()).toMatchObject({ shown: true })
    await until(() => stream.events.filter((e) => e.type === "editor_crew").length === 2)
    expect(stream.events.filter((e) => e.type === "editor_crew").at(-1)?.data).toEqual({ crew: changed.json().crew })
    // Crew data never crosses sessions.
    await new Promise((r) => setTimeout(r, 50))
    expect(other.events.filter((e) => e.type === "editor_crew")).toHaveLength(1)
    expect(JSON.stringify(other.events)).not.toContain("Researcher")
    stream.close()
    other.close()
  })

  it("a crew change reaches a stream held by another process", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { commandKinds: KINDS, attach: false })
    let heard = 0
    // The stream held by another process, which subscribed on its own connection.
    const detach = await t.otherProcess.attach(tab.sessionId, "stream-elsewhere", {
      onCommand: () => undefined,
      onEnded: () => undefined,
      onSuperseded: () => undefined,
      onCrewChanged: () => void heard++,
    })
    expect(detach).not.toBeNull()
    expect((await declare(t, tab.sessionId, [RESEARCHER])).json()).toMatchObject({ shown: true })
    await until(() => heard === 1)
    await detach!()
  })

  it("a tab of another account never receives the crew: its pairing, its rejoin and its stream are refused without it", async () => {
    const t = await testApp()
    const waiting = await waitingSession(t)
    await declare(t, waiting.sessionId, [RESEARCHER])
    const theirPair = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(OTHER), payload: { token: waiting.token, projectId: PROJECT, editorReady: true, commandKinds: KINDS } })
    expect(theirPair.statusCode).toBe(403)
    expect(theirPair.json()).toMatchObject({ error: { code: "wrong_account" } })
    expect(theirPair.body).not.toContain("Researcher")
    // The right tab pairs; another account rejoining with its token is told nothing of the session.
    const mine = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: waiting.token, projectId: PROJECT, editorReady: true, commandKinds: KINDS } })
    expect(mine.json()).toMatchObject({ crew: [RESEARCHER] })
    const theirRejoin = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${waiting.sessionId}/rejoin`,
      headers: jwt(OTHER),
      payload: { rejoinToken: mine.json().rejoinToken, projectId: PROJECT, editorReady: true },
    })
    expect(theirRejoin.statusCode).toBe(404)
    expect(theirRejoin.json()).toMatchObject({ error: { code: "session_not_found" } })
    expect(theirRejoin.body).not.toContain("Researcher")
  })

  it("a stream of another account is refused, and hears no crew", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const tab = await pairedTab(t, { commandKinds: KINDS, attach: false })
    await declare(t, tab.sessionId, [RESEARCHER])
    const theirs = await openStream(base, tab.sessionId, panel(tab.panelSecret, OTHER))
    expect(theirs.res.status).toBe(404)
    expect(theirs.events).toEqual([])
    theirs.close()
  })

  it("the crew route logs no request body: names and roles are the agent's own words", async () => {
    const logStream = new PassThrough()
    const lines: string[] = []
    logStream.on("data", (chunk: Buffer) => lines.push(chunk.toString()))
    const t = await testApp({ logStream })
    const tab = await pairedTab(t, { commandKinds: KINDS })
    const secretWords = { agent: "helper", name: "Zebulon Quixote", role: "Private role words" }
    expect((await declare(t, tab.sessionId, [secretWords])).statusCode).toBe(200)
    expect((await declare(t, tab.sessionId, [{ ...secretWords, name: "Zebulon www.example.com" }])).statusCode).toBe(400)
    expect((await declare(t, tab.sessionId, [{ ...secretWords, color: "#000001" }])).statusCode).toBe(400)
    // A store that does not answer is logged, without the body either.
    t.server.run("del", [t.store.keys.crew(tab.sessionId)])
    t.server.run("hset", [t.store.keys.crew(tab.sessionId), "wrong", "type"])
    expect((await declare(t, tab.sessionId, [secretWords])).statusCode).toBe(503)
    await new Promise((r) => setTimeout(r, 20))
    const logged = lines.join("")
    expect(logged).toContain("/crew")
    for (const words of ["Zebulon", "Quixote", "Private role words", "example.com"]) expect(logged).not.toContain(words)
    await tab.detach()
  })
})
