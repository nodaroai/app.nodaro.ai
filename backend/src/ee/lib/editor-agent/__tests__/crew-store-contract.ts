/**
 * What the session store promises of a session's crew, and of what the tab
 * says it runs and draws (its command kinds, and whether it draws the crew), run on the in-memory twin (`sessions.test.ts`) and on a real Redis
 * (`sessions.redis.test.ts`): only the second proves the Lua (a crew read that
 * fails before anything is written, a crew kept no longer than its session).
 */
import { expect, it } from "vitest"
import { CREW_WRITES_PER_MINUTE, SESSION_MAX_S, sha256Hex } from "../keys.js"
import { EditorAgentStoreError } from "../errors.js"
import type { CrewEntry } from "../crew.js"
import type { SessionStore } from "../sessions.js"
import type { StoreEnv } from "./session-store-contract.js"

const ME = "00000000-0000-4000-8000-000000000001"
const PROJECT = "00000000-0000-4000-8000-0000000000a1"

const CREW: CrewEntry[] = [
  { agent: "researcher", name: "Researcher", color: "#2dd4bf", role: "Finds the best takes", home: "lane.video" },
  { agent: "trimmer", name: "Trimmer", color: "#a855f7", role: null, home: "lane.audio" },
]

async function opened(store: SessionStore) {
  return store.create({ userId: ME, appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: PROJECT })
}

const pairAs = (store: SessionStore, token: string, commandKinds?: string[], drawsCrew?: boolean) =>
  store.pair({
    tokenHash: sha256Hex(token),
    userId: ME,
    projectId: PROJECT,
    editorReady: true,
    ...(commandKinds ? { commandKinds } : {}),
    ...(drawsCrew !== undefined ? { drawsCrew } : {}),
  })

export function crewStoreContract(envOf: () => StoreEnv): void {
  it("a crew is stored for the session's life, read back, replaced whole, and cleared by an empty one", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    expect(await store.crewOf(created.sessionId)).toEqual([])
    expect(await store.setCrew(created.sessionId, CREW)).toMatchObject({ state: "set" })
    expect(await store.crewOf(created.sessionId)).toEqual(CREW)
    const ttl = await env.ttl(store.keys.crew(created.sessionId))
    expect(ttl).toBeGreaterThan(SESSION_MAX_S - 5)
    expect(ttl).toBeLessThanOrEqual(SESSION_MAX_S)
    await store.setCrew(created.sessionId, CREW.slice(1))
    expect(await store.crewOf(created.sessionId)).toEqual(CREW.slice(1))
    await store.setCrew(created.sessionId, [])
    expect(await store.crewOf(created.sessionId)).toEqual([])
    expect(await env.dump()).not.toContain(store.keys.crew(created.sessionId))
  })

  it("the crew expires with its session: it is kept no longer than the session has left", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    env.clock.now = created.expiresAt - 5_000
    expect(await store.setCrew(created.sessionId, CREW)).toMatchObject({ state: "set" })
    expect(await env.ttl(store.keys.crew(created.sessionId))).toBeLessThanOrEqual(5)
    // Past its lifetime a session takes no crew at all.
    env.clock.now = created.expiresAt
    expect(await store.setCrew(created.sessionId, CREW)).toEqual({ state: "ended" })
  })

  it("ending a session deletes its crew; an ended or unknown session takes none", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await store.setCrew(created.sessionId, CREW)
    await store.end(created.sessionId, "closed_by_agent", "agent")
    expect(await env.dump()).not.toContain(store.keys.crew(created.sessionId))
    expect(await store.crewOf(created.sessionId)).toEqual([])
    expect(await store.setCrew(created.sessionId, CREW)).toEqual({ state: "ended" })
    expect(await env.dump()).not.toContain(store.keys.crew(created.sessionId))
    expect(await store.setCrew("eas_" + "e".repeat(32), CREW)).toEqual({ state: "missing" })
    expect(await env.dump()).not.toContain(store.keys.crew("eas_" + "e".repeat(32)))
  })

  it("pairing answers the declared crew and stores the kinds the tab runs (only the ones this server knows)", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await store.setCrew(created.sessionId, CREW)
    const paired = await pairAs(store, created.token, ["timeline", "apply", "show", "teleport", "show"])
    expect(paired).toMatchObject({ ok: true, crew: CREW })
    expect((await store.load(created.sessionId))?.panelKinds).toEqual(["timeline", "apply", "show"])
    // A tab that names no kinds (a panel older than the list) is stored as naming none, and gets no crew when none is declared.
    const older = await opened(store)
    expect(await pairAs(store, older.token)).toMatchObject({ ok: true, crew: [] })
    expect((await store.load(older.sessionId))?.panelKinds).toEqual([])
  })

  it("a rejoin answers the crew and stores the kinds the reloaded tab runs", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token, ["timeline"])
    if (!first.ok) throw new Error("unreachable")
    await store.setCrew(created.sessionId, CREW)
    const back = await store.rejoin({ sessionId: created.sessionId, rejoinToken: first.rejoinToken, userId: ME, projectId: PROJECT, editorReady: true, commandKinds: ["timeline", "show"] })
    expect(back).toMatchObject({ ok: true, crew: CREW })
    expect((await store.load(created.sessionId))?.panelKinds).toEqual(["timeline", "show"])
    if (!back.ok) throw new Error("unreachable")
    // A rejoin from an older panel names none: what it runs is its own, not the previous page's.
    await store.rejoin({ sessionId: created.sessionId, rejoinToken: back.rejoinToken, userId: ME, projectId: PROJECT, editorReady: true })
    expect((await store.load(created.sessionId))?.panelKinds).toEqual([])
  })

  it("pairing and a rejoin store whether the tab draws the crew; a tab that does not say draws none", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token, ["timeline", "show"], true)
    if (!first.ok) throw new Error("unreachable")
    expect(await store.load(created.sessionId)).toMatchObject({ panelKinds: ["timeline", "show"], drawsCrew: true })
    await store.rejoin({ sessionId: created.sessionId, rejoinToken: first.rejoinToken, userId: ME, projectId: PROJECT, editorReady: true, commandKinds: ["timeline", "show"] })
    expect(await store.load(created.sessionId)).toMatchObject({ panelKinds: ["timeline", "show"], drawsCrew: false })
  })

  it("every heartbeat says again what the tab runs and whether it draws the crew; one that says neither means none", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    // Paired through a server older than the list: nothing stored.
    expect(await pairAs(store, created.token)).toMatchObject({ ok: true })
    const load = async () => (await store.load(created.sessionId))!
    expect(await load()).toMatchObject({ panelKinds: [], drawsCrew: false })
    // The newer tab's next heartbeat says it runs shows and draws the crew (a kind this server does not know is dropped).
    expect(await store.heartbeat(await load(), PROJECT, null, { commandKinds: ["timeline", "show", "teleport"], drawsCrew: true })).toEqual({ state: "tab_away" })
    expect(await load()).toMatchObject({ panelKinds: ["timeline", "show"], drawsCrew: true })
    // Its view can no longer draw the crew: the next heartbeat says so.
    await store.heartbeat(await load(), PROJECT, null, { commandKinds: ["timeline", "show"], drawsCrew: false })
    expect(await load()).toMatchObject({ panelKinds: ["timeline", "show"], drawsCrew: false })
    // An older panel's heartbeat says neither: none.
    await store.heartbeat(await load(), PROJECT, null)
    expect(await load()).toMatchObject({ panelKinds: [], drawsCrew: false })
    // A heartbeat from another project ends the session and writes nothing of the tab.
    await store.heartbeat(await load(), PROJECT, null, { commandKinds: ["show"], drawsCrew: true })
    const before = await load()
    expect(await store.heartbeat(before, "00000000-0000-4000-8000-0000000000b2", null, { commandKinds: ["timeline"], drawsCrew: false })).toMatchObject({ ended: { reason: "project_changed" } })
    expect(await load()).toMatchObject({ state: "ended", panelKinds: ["show"], drawsCrew: true })
  })

  it("pairing fails closed when the crew read fails: nothing is paired and the link still works", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await env.poison(store.keys.crew(created.sessionId))
    await expect(pairAs(store, created.token)).rejects.toBeInstanceOf(EditorAgentStoreError)
    expect(await store.load(created.sessionId)).toMatchObject({ state: "waiting" })
    expect(await env.dump()).toContain(store.keys.pair(sha256Hex(created.token)))
  })

  it("a rejoin fails closed when the crew read fails: nothing rotates, the old token still rejoins", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token)
    if (!first.ok) throw new Error("unreachable")
    await env.poison(store.keys.crew(created.sessionId))
    const rejoin = () => store.rejoin({ sessionId: created.sessionId, rejoinToken: first.rejoinToken, userId: ME, projectId: PROJECT, editorReady: true })
    await expect(rejoin()).rejects.toBeInstanceOf(EditorAgentStoreError)
    expect(await store.checkPanel(created.sessionId, ME, first.panelSecret)).toMatchObject({ ok: true })
  })

  it("the view lists a declared crew while the session is open, and none once it ended", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    // No crew declared: the view reads as it always did.
    expect(await store.view((await store.load(created.sessionId))!)).not.toHaveProperty("crew")
    await store.setCrew(created.sessionId, CREW)
    expect(await store.view((await store.load(created.sessionId))!)).toMatchObject({ crew: CREW })
    await store.end(created.sessionId, "closed_by_agent", "agent")
    expect(await store.view((await store.load(created.sessionId))!)).not.toHaveProperty("crew")
  })

  it("calls are counted per session and clock minute", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const other = await opened(store)
    env.clock.now = Math.floor(env.clock.now / 60_000) * 60_000 + 15_000
    for (let i = 0; i < CREW_WRITES_PER_MINUTE; i++) expect(await store.countPerMinute("crew-writes", created.sessionId, CREW_WRITES_PER_MINUTE)).toEqual({ ok: true })
    expect(await store.countPerMinute("crew-writes", created.sessionId, CREW_WRITES_PER_MINUTE)).toEqual({ ok: false, retryAfterSeconds: 45 })
    // Another session, and another kind, have their own allowance.
    expect(await store.countPerMinute("crew-writes", other.sessionId, CREW_WRITES_PER_MINUTE)).toEqual({ ok: true })
    expect(await store.countPerMinute("shows", created.sessionId, 60)).toEqual({ ok: true })
    // The next minute starts again.
    env.clock.now += 45_000
    expect(await store.countPerMinute("crew-writes", created.sessionId, CREW_WRITES_PER_MINUTE)).toEqual({ ok: true })
  })
}
