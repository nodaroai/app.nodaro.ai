/**
 * What the session store promises, run on the in-memory twin
 * (`sessions.test.ts`) and on a real Redis (`sessions.redis.test.ts`) — only
 * the second proves the Lua: its atomicity under a race, its nil and string
 * handling. Time is the store's own clock (`env.clock.now`); nothing here waits
 * for a Redis expiry, which a real Redis cannot be made to skip ahead to.
 */
import { expect, it } from "vitest"
import { AWAY_END_S, FRAME_BUDGET_PER_HOUR, LINK_TTL_S, LIVE_TTL_S, MAX_OPEN_PER_USER, SESSION_MAX_S, sha256Hex } from "../keys.js"
import { EditorAgentRefusal, EditorAgentStoreError } from "../errors.js"
import type { SessionStore } from "../sessions.js"

export interface StoreEnv {
  /** A store on the env's Redis; `broken`: one whose every command fails. */
  makeStore(opts?: { broken?: boolean }): SessionStore
  clock: { now: number }
  /** Every key under the env's namespace, with every value stored in it. */
  dump(): Promise<string[]>
  ttl(key: string): Promise<number>
  /** Writes a value of the wrong type at a key, so any read of it fails (a store error mid-step). */
  poison(key: string): Promise<void>
}

const ME = "00000000-0000-4000-8000-000000000001"
const OTHER = "00000000-0000-4000-8000-000000000002"
const PROJECT = "00000000-0000-4000-8000-0000000000a1"
const ELSEWHERE = "00000000-0000-4000-8000-0000000000b2"
/** An account of its own, so one case's sessions and budgets never count toward another's. */
const someone = () => `00000000-0000-4000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, "0")}`

async function opened(store: SessionStore, opts: { userId?: string; projectId?: string | null; grant?: "read" | "edit" } = {}) {
  return store.create({
    userId: opts.userId ?? ME,
    appId: "app-1",
    clientName: "Claude",
    agentName: "editor-bot",
    grant: opts.grant ?? "edit",
    projectId: opts.projectId === undefined ? PROJECT : opts.projectId,
  })
}

const pairAs = (store: SessionStore, token: string, userId = ME, projectId: string | null = PROJECT) =>
  store.pair({ tokenHash: sha256Hex(token), userId, projectId, editorReady: true })

const rejoinAs = (store: SessionStore, sessionId: string, rejoinToken: string, userId = ME, projectId: string | null = PROJECT) =>
  store.rejoin({ sessionId, rejoinToken, userId, projectId, editorReady: true })

export function sessionStoreContract(envOf: () => StoreEnv): void {
  it("a link is stored only as its hash and expires in an hour; the session lasts 24 hours", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const everything = await env.dump()
    expect(everything.some((s) => s.includes(created.token)), "the token itself is stored somewhere").toBe(false)
    const pairKey = store.keys.pair(sha256Hex(created.token))
    expect(everything).toContain(pairKey)
    const ttl = await env.ttl(pairKey)
    expect(ttl).toBeGreaterThan(LINK_TTL_S - 5)
    expect(ttl).toBeLessThanOrEqual(LINK_TTL_S)
    expect(LINK_TTL_S).toBe(3_600)
    expect(SESSION_MAX_S).toBe(86_400)
    expect(created.linkExpiresAt).toBe(env.clock.now + LINK_TTL_S * 1000)
    expect(created.expiresAt).toBe(env.clock.now + SESSION_MAX_S * 1000)
    // It keeps the app whose connection opened it, which alone may use it.
    expect(await store.load(created.sessionId)).toMatchObject({ appId: "app-1", clientName: "Claude", grant: "edit" })
  })

  it("the right account pairs once; a second claim is refused as used or expired", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token)
    expect(first).toMatchObject({ ok: true, sessionId: created.sessionId, clientName: "Claude", agentName: "editor-bot", grant: "edit", expiresAt: created.expiresAt })
    if (!first.ok) throw new Error("unreachable")
    expect(first.panelSecret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(first.rejoinToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(first.rejoinToken).not.toBe(first.panelSecret)
    expect(await pairAs(store, created.token)).toEqual({ ok: false, code: "link_used_or_expired" })
    const record = await store.load(created.sessionId)
    expect(record).toMatchObject({ state: "paired", heldProjectId: PROJECT, editorReady: true })
    const everything = await env.dump()
    expect(everything.some((s) => s.includes(first.panelSecret)), "the panel secret itself is stored").toBe(false)
    expect(everything.some((s) => s.includes(first.rejoinToken)), "the rejoin token itself is stored").toBe(false)
  })

  it("a tab signed in as another account is refused and the link still pairs the right one", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    expect(await pairAs(store, created.token, OTHER)).toEqual({ ok: false, code: "wrong_account" })
    expect((await store.load(created.sessionId))?.state).toBe("waiting")
    expect(await pairAs(store, created.token, ME)).toMatchObject({ ok: true })
  })

  it("two concurrent claims of one link: exactly one pairs", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => pairAs(store, created.token)))
    expect(outcomes.filter((o) => o.ok)).toHaveLength(1)
    for (const o of outcomes.filter((o) => !o.ok)) expect(o).toEqual({ ok: false, code: "link_used_or_expired" })
  })

  it("a store error refuses the pairing", async () => {
    const env = envOf()
    const created = await opened(env.makeStore())
    await expect(pairAs(env.makeStore({ broken: true }), created.token)).rejects.toBeInstanceOf(EditorAgentStoreError)
    // Nothing half-done: the link is still unused.
    expect((await env.makeStore().load(created.sessionId))?.state).toBe("waiting")
  })

  it("a project other than the one asked is refused and the link kept", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    expect(await pairAs(store, created.token, ME, ELSEWHERE)).toEqual({ ok: false, code: "project_mismatch" })
    expect(await pairAs(store, created.token, ME, null)).toEqual({ ok: false, code: "project_mismatch" })
    expect(await pairAs(store, created.token, ME, PROJECT)).toMatchObject({ ok: true })
  })

  it("a link that names no project adopts the tab's", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store, { projectId: null })
    expect(await pairAs(store, created.token, ME, ELSEWHERE)).toMatchObject({ ok: true })
    expect((await store.load(created.sessionId))?.heldProjectId).toBe(ELSEWHERE)
  })

  it("a sixth open session for one account is refused", async () => {
    const env = envOf()
    const store = env.makeStore()
    const user = someone()
    const sessions = []
    for (let i = 0; i < MAX_OPEN_PER_USER; i++) sessions.push(await opened(store, { userId: user }))
    const refused = await opened(store, { userId: user }).catch((err: unknown) => err)
    expect(refused).toBeInstanceOf(EditorAgentRefusal)
    expect((refused as EditorAgentRefusal).code).toBe("too_many_sessions")
    // Another account is not counted, and an ended session frees its place.
    await expect(opened(store, { userId: OTHER })).resolves.toBeTruthy()
    await store.end(sessions[0].sessionId, "closed_by_agent", "agent")
    await expect(opened(store, { userId: user })).resolves.toBeTruthy()
    // Links nobody opened stop counting once they expired.
    env.clock.now += LINK_TTL_S * 1000 + 1
    for (let i = 0; i < MAX_OPEN_PER_USER; i++) await expect(opened(store, { userId: user })).resolves.toBeTruthy()
    await expect(opened(store, { userId: user })).rejects.toBeInstanceOf(EditorAgentRefusal)
  })

  it("concurrent opens for one account never pass the cap", async () => {
    const env = envOf()
    const store = env.makeStore()
    const user = someone()
    const outcomes = await Promise.allSettled(Array.from({ length: 12 }, () => opened(store, { userId: user })))
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(MAX_OPEN_PER_USER)
    for (const o of outcomes.filter((o): o is PromiseRejectedResult => o.status === "rejected")) {
      expect(o.reason).toBeInstanceOf(EditorAgentRefusal)
      expect((o.reason as EditorAgentRefusal).code).toBe("too_many_sessions")
    }
  })

  it("ending is idempotent", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await pairAs(store, created.token)
    expect(await store.end(created.sessionId, "disconnected_in_tab", "person")).toEqual({ found: true, alreadyEnded: false, reason: "disconnected_in_tab", by: "person" })
    expect(await store.end(created.sessionId, "closed_by_agent", "agent")).toEqual({ found: true, alreadyEnded: true, reason: "disconnected_in_tab", by: "person" })
    expect(await store.load(created.sessionId)).toMatchObject({ state: "ended", endedReason: "disconnected_in_tab", endedBy: "person" })
    expect(await store.end("eas_" + "0".repeat(32), "closed_by_agent", "agent")).toEqual({ found: false, alreadyEnded: false, reason: null, by: null })
    // An ended session's link no longer pairs.
    const waiting = await opened(store)
    await store.end(waiting.sessionId, "closed_by_agent", "agent")
    expect(await pairAs(store, waiting.token)).toEqual({ ok: false, code: "link_used_or_expired" })
  })

  it("a paired session whose tab sent nothing for the grace window (3 minutes) reads as ended (tab_closed)", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await pairAs(store, created.token)
    expect(AWAY_END_S).toBe(180)
    env.clock.now += (AWAY_END_S - 1) * 1000
    expect((await store.load(created.sessionId))?.state).toBe("paired")
    env.clock.now += 2_000
    expect(await store.load(created.sessionId)).toMatchObject({ state: "ended", endedReason: "tab_closed", endedBy: "system" })
  })

  it("a link nobody opened reads as ended once it expired (link_expired), and a session past 24 h as session_expired", async () => {
    const env = envOf()
    const store = env.makeStore()
    const waiting = await opened(store)
    env.clock.now += LINK_TTL_S * 1000 + 1
    expect(await store.load(waiting.sessionId)).toMatchObject({ state: "ended", endedReason: "link_expired", endedBy: "system" })

    const paired = await opened(store)
    await pairAs(store, paired.token)
    env.clock.now = paired.expiresAt + 1
    expect(await store.load(paired.sessionId)).toMatchObject({ state: "ended", endedReason: "session_expired", endedBy: "system" })
  })

  it("a heartbeat naming the live stream keeps it live; another project ends the session; a first project is adopted", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await pairAs(store, created.token)
    await store.attachStream(created.sessionId, "stream-1")
    expect(await store.liveStream(created.sessionId)).toBe("stream-1")
    expect(LIVE_TTL_S).toBe(60)
    // Past the live window: a heartbeat names the stream live again.
    env.clock.now += (LIVE_TTL_S + 20) * 1_000
    expect(await store.heartbeat((await store.load(created.sessionId))!, PROJECT, "stream-1")).toEqual({ state: "connected" })
    expect(await store.liveStream(created.sessionId)).toBe("stream-1")
    const ttl = await env.ttl(store.keys.live(created.sessionId))
    expect(ttl).toBeGreaterThan(LIVE_TTL_S - 5)
    expect(ttl).toBeLessThanOrEqual(LIVE_TTL_S)
    expect((await store.load(created.sessionId))?.lastSeenAt).toBe(env.clock.now)
    env.clock.now += (LIVE_TTL_S + 20) * 1_000
    expect((await store.load(created.sessionId))?.state).toBe("paired")
    expect(await store.heartbeat((await store.load(created.sessionId))!, ELSEWHERE, "stream-1")).toEqual({ ended: { reason: "project_changed", by: "person" } })
    expect(await store.liveStream(created.sessionId)).toBeNull()

    const loose = await opened(store, { projectId: null })
    await store.pair({ tokenHash: sha256Hex(loose.token), userId: ME, projectId: null, editorReady: true })
    expect(await store.heartbeat((await store.load(loose.sessionId))!, PROJECT)).toEqual({ state: "tab_away" })
    expect((await store.load(loose.sessionId))?.heldProjectId).toBe(PROJECT)
    expect(await store.heartbeat((await store.load(loose.sessionId))!, null)).toEqual({ ended: { reason: "project_changed", by: "person" } })
  })

  it("a heartbeat naming a stream that is no longer the session's never names it live, nor takes the newer one's place", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await pairAs(store, created.token)
    await store.attachStream(created.sessionId, "old")
    await store.attachStream(created.sessionId, "new")
    const record = (await store.load(created.sessionId))!
    // The old page's heartbeat lands after the new stream attached: the new one stays live.
    expect(await store.heartbeat(record, PROJECT, "old")).toEqual({ state: "connected" })
    expect(await store.liveStream(created.sessionId)).toBe("new")
    await store.detachStream(created.sessionId, "new")
    expect(await store.heartbeat(record, PROJECT, "old")).toEqual({ state: "tab_away" })
    expect(await store.liveStream(created.sessionId)).toBeNull()
    // Without a stream named, a heartbeat keeps the session but names nothing live.
    expect(await store.heartbeat(record, PROJECT)).toEqual({ state: "tab_away" })
    expect(await store.liveStream(created.sessionId)).toBeNull()
  })

  it("a heartbeat never writes a session that is gone, and an ended session stays ended", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await pairAs(store, created.token)
    await store.attachStream(created.sessionId, "s1")
    const record = (await store.load(created.sessionId))!
    const ghost = `eas_${"d".repeat(32)}`
    expect(await store.heartbeat({ ...record, sessionId: ghost }, PROJECT, "s1")).toEqual({ missing: true })
    const keys = await env.dump()
    expect(keys.some((k) => k === store.keys.session(ghost) || k === store.keys.live(ghost))).toBe(false)

    await store.end(created.sessionId, "closed_by_agent", "agent")
    expect(await store.heartbeat(record, PROJECT, "s1")).toEqual({ ended: { reason: "closed_by_agent", by: "agent" } })
    expect(await store.liveStream(created.sessionId)).toBeNull()
    // The ended session keeps its hour, not the 24 hours a heartbeat would never give back.
    expect(await env.ttl(store.keys.session(created.sessionId))).toBeLessThanOrEqual(3_600)
  })

  it("attaching counts up and names the newest stream live; a session that is not paired is never attached", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await pairAs(store, created.token)
    const first = await store.attachStream(created.sessionId, "a")
    const second = await store.attachStream(created.sessionId, "b")
    expect(first).toEqual(expect.any(Number))
    expect(second).toBeGreaterThan(first!)
    expect(await store.liveStream(created.sessionId)).toBe("b")

    const waiting = await opened(store)
    expect(await store.attachStream(waiting.sessionId, "x")).toBeNull()
    expect(await store.liveStream(waiting.sessionId)).toBeNull()
    const ghost = `eas_${"9".repeat(32)}`
    expect(await store.attachStream(ghost, "x")).toBeNull()
    expect((await env.dump()).some((k) => k === store.keys.session(ghost) || k === store.keys.live(ghost))).toBe(false)
  })

  it("frames are budgeted per account and clock hour", async () => {
    const env = envOf()
    const store = env.makeStore()
    const user = someone()
    env.clock.now = Math.floor(env.clock.now / 3_600_000) * 3_600_000 + 60_000
    const nextHour = Math.floor(env.clock.now / 3_600_000) * 3_600_000 + 3_600_000
    expect(FRAME_BUDGET_PER_HOUR).toBe(240)
    const hour = nextHour / 3_600_000 - 1
    expect(await store.reserveFrames(user, FRAME_BUDGET_PER_HOUR - 1)).toEqual({ ok: true, hour })
    expect(await store.reserveFrames(user, 2)).toEqual({ ok: false, limit: FRAME_BUDGET_PER_HOUR, retryAt: nextHour })
    // A refused ask takes nothing: the one left can still be asked.
    expect(await store.reserveFrames(user, 1)).toEqual({ ok: true, hour })
    expect(await store.reserveFrames(user, 1)).toMatchObject({ ok: false })
    expect(await store.reserveFrames(someone(), 13)).toEqual({ ok: true, hour })
    // Frames never asked of a tab are given back to their hour, and never below nothing.
    await store.releaseFrames(user, 12, hour)
    expect(await store.reserveFrames(user, 12)).toEqual({ ok: true, hour })
    expect(await store.reserveFrames(user, 1)).toMatchObject({ ok: false })
    const fresh = someone()
    await store.releaseFrames(fresh, 50, hour)
    expect(await store.reserveFrames(fresh, FRAME_BUDGET_PER_HOUR)).toEqual({ ok: true, hour })
    expect(await store.reserveFrames(fresh, 1)).toMatchObject({ ok: false })
    env.clock.now = nextHour
    expect(await store.reserveFrames(user, 13)).toEqual({ ok: true, hour: hour + 1 })
    // A give-back to the hour before leaves this hour's count alone.
    await store.releaseFrames(user, 13, hour)
    expect(await store.reserveFrames(user, FRAME_BUDGET_PER_HOUR - 13)).toEqual({ ok: true, hour: hour + 1 })
    expect(await store.reserveFrames(user, 1)).toMatchObject({ ok: false })
  })

  it("only the newest stream is live, and a stream that left takes nothing of a newer one", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    await pairAs(store, created.token)
    await store.attachStream(created.sessionId, "old")
    await store.attachStream(created.sessionId, "new")
    await store.detachStream(created.sessionId, "old")
    expect(await store.liveStream(created.sessionId)).toBe("new")
    expect((await store.load(created.sessionId))?.streamId).toBe("new")
    await store.detachStream(created.sessionId, "new")
    expect(await store.liveStream(created.sessionId)).toBeNull()
    expect((await store.load(created.sessionId))?.streamId).toBeNull()
  })

  it("the panel check: the paired secret and the same account only", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    expect((await store.checkPanel(created.sessionId, ME, "x".repeat(43))).ok).toBe(false)
    const paired = await pairAs(store, created.token)
    if (!paired.ok) throw new Error("unreachable")
    expect(await store.checkPanel(created.sessionId, ME, paired.panelSecret)).toMatchObject({ ok: true })
    expect(await store.checkPanel(created.sessionId, ME, undefined)).toEqual({ ok: false, code: "not_this_panel" })
    expect(await store.checkPanel(created.sessionId, ME, "y".repeat(43))).toEqual({ ok: false, code: "not_this_panel" })
    expect(await store.checkPanel(created.sessionId, OTHER, paired.panelSecret)).toEqual({ ok: false, code: "session_not_found" })
    expect(await store.checkPanel("eas_" + "f".repeat(32), ME, paired.panelSecret)).toEqual({ ok: false, code: "session_not_found" })
    expect(await store.checkPanel("not-a-session", ME, paired.panelSecret)).toEqual({ ok: false, code: "session_not_found" })
    await store.end(created.sessionId, "tab_closed", "person")
    expect(await store.checkPanel(created.sessionId, ME, paired.panelSecret)).toMatchObject({ ok: false, code: "session_ended" })
  })

  it("the panel's own end: the session's newest panel secret alone ends it, and anything else is one answer", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    // A session no tab has opened yet has no panel secret.
    expect(await store.endByPanel(created.sessionId, "x".repeat(43), "disconnected_in_tab")).toBe("not_found")
    const first = await pairAs(store, created.token)
    if (!first.ok) throw new Error("unreachable")
    for (const secret of [undefined, "", "y".repeat(43)]) expect(await store.endByPanel(created.sessionId, secret, "disconnected_in_tab")).toBe("not_found")
    expect(await store.endByPanel("eas_" + "f".repeat(32), first.panelSecret, "disconnected_in_tab")).toBe("not_found")
    expect(await store.endByPanel("not-a-session", first.panelSecret, "disconnected_in_tab")).toBe("not_found")
    // A rejoin hands out a new secret: the old one no longer ends the session.
    const back = await rejoinAs(store, created.sessionId, first.rejoinToken)
    if (!back.ok) throw new Error("unreachable")
    expect(await store.endByPanel(created.sessionId, first.panelSecret, "disconnected_in_tab")).toBe("not_found")
    expect((await store.load(created.sessionId))?.state).toBe("paired")

    expect(await store.endByPanel(created.sessionId, back.panelSecret, "disconnected_in_tab")).toBe("ended")
    expect(await store.load(created.sessionId)).toMatchObject({ state: "ended", endedReason: "disconnected_in_tab", endedBy: "person" })
    // Again with its secret: ended before, the first reason kept. Without it: not found, as before.
    expect(await store.endByPanel(created.sessionId, back.panelSecret, "project_changed")).toBe("already_ended")
    expect(await store.endByPanel(created.sessionId, "y".repeat(43), "project_changed")).toBe("not_found")
    expect(await store.endByPanel(created.sessionId, first.panelSecret, "project_changed")).toBe("not_found")
    expect((await store.load(created.sessionId))?.endedReason).toBe("disconnected_in_tab")
  })

  it("media states are kept per request the server made, at most 20 requests", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    expect(await store.recordMediaState(created.sessionId, "add_unknown", [{ assetId: "a1", state: "added" }])).toBe(false)
    for (let i = 0; i < 22; i++) {
      env.clock.now += 1
      await store.registerAdd(created.sessionId, `add_${i}`, [`asset-${i}`])
    }
    expect(await store.recordMediaState(created.sessionId, "add_21", [{ assetId: "asset-21", ref: "r-21", state: "importing" }])).toBe(true)
    const view = await store.view((await store.load(created.sessionId))!)
    expect(view.mediaAdds).toHaveLength(20)
    expect(view.mediaAdds[0].requestId).toBe("add_2")
    expect(view.mediaAdds.at(-1)).toEqual({ requestId: "add_21", items: [{ assetId: "asset-21", ref: "r-21", state: "importing" }] })
  })

  it("the view says where the session is", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store, { grant: "read" })
    expect(await store.view((await store.load(created.sessionId))!)).toMatchObject({
      sessionId: created.sessionId,
      state: "waiting_for_tab",
      linkExpiresAt: created.linkExpiresAt,
      projectId: PROJECT,
      grant: "read",
      clientName: "Claude",
      agentName: "editor-bot",
      mediaAdds: [],
    })
    await pairAs(store, created.token)
    expect(await store.view((await store.load(created.sessionId))!)).toMatchObject({ state: "tab_away", rejoinableUntil: env.clock.now + AWAY_END_S * 1000 })
    await store.attachStream(created.sessionId, "s1")
    expect(await store.view((await store.load(created.sessionId))!)).toMatchObject({ state: "connected", editorReady: true, lastSeenAt: env.clock.now })
    await store.end(created.sessionId, "closed_by_agent", "agent")
    expect(await store.view((await store.load(created.sessionId))!)).toMatchObject({ state: "ended", endedReason: "closed_by_agent" })
  })

  // ── A reloaded tab rejoining ─────────────────────────────────────────────

  it("a reloaded tab rejoins with its token: both secrets rotate, only their hashes are stored, the old ones stop working", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token)
    if (!first.ok) throw new Error("unreachable")
    await store.attachStream(created.sessionId, "old-page")
    env.clock.now += 30_000

    const back = await rejoinAs(store, created.sessionId, first.rejoinToken)
    expect(back).toMatchObject({ ok: true, sessionId: created.sessionId, clientName: "Claude", agentName: "editor-bot", grant: "edit", expiresAt: created.expiresAt })
    if (!back.ok) throw new Error("unreachable")
    expect(back.panelSecret).not.toBe(first.panelSecret)
    expect(back.rejoinToken).not.toBe(first.rejoinToken)
    const everything = await env.dump()
    for (const secret of [back.panelSecret, back.rejoinToken]) expect(everything.some((s) => s.includes(secret))).toBe(false)
    // The old page's stream is no longer the one commands go to, and its secret is done.
    expect(await store.liveStream(created.sessionId)).toBeNull()
    expect(await store.load(created.sessionId)).toMatchObject({ state: "paired", streamId: null, lastSeenAt: env.clock.now })
    expect(await store.checkPanel(created.sessionId, ME, first.panelSecret)).toEqual({ ok: false, code: "not_this_panel" })
    expect(await store.checkPanel(created.sessionId, ME, back.panelSecret)).toMatchObject({ ok: true })
    // The old token is spent; the new one rejoins again.
    expect(await rejoinAs(store, created.sessionId, first.rejoinToken)).toEqual({ ok: false, code: "rejoin_refused" })
    expect(await rejoinAs(store, created.sessionId, back.rejoinToken)).toMatchObject({ ok: true })
  })

  it("another account, a token from nowhere, or an unknown session cannot rejoin, and nothing rotates", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token)
    if (!first.ok) throw new Error("unreachable")
    // Another account is answered as for a session that does not exist, with the right token or
    // without: whether a session id exists is never told to anyone but its own account.
    expect(await rejoinAs(store, created.sessionId, first.rejoinToken, OTHER)).toEqual({ ok: false, code: "session_not_found" })
    expect(await rejoinAs(store, created.sessionId, "x".repeat(43), OTHER)).toEqual({ ok: false, code: "session_not_found" })
    expect(await rejoinAs(store, "eas_" + "e".repeat(32), "x".repeat(43), OTHER)).toEqual({ ok: false, code: "session_not_found" })
    expect(await rejoinAs(store, created.sessionId, "x".repeat(43))).toEqual({ ok: false, code: "rejoin_refused" })
    expect(await rejoinAs(store, created.sessionId, "not a token")).toEqual({ ok: false, code: "rejoin_refused" })
    expect(await rejoinAs(store, "eas_" + "e".repeat(32), first.rejoinToken)).toEqual({ ok: false, code: "session_not_found" })
    expect(await rejoinAs(store, "not-a-session", first.rejoinToken)).toEqual({ ok: false, code: "session_not_found" })
    // A waiting session has no rejoin token yet.
    const waiting = await opened(store)
    expect(await rejoinAs(store, waiting.sessionId, first.rejoinToken)).toEqual({ ok: false, code: "rejoin_refused" })
    expect(await store.checkPanel(created.sessionId, ME, first.panelSecret)).toMatchObject({ ok: true })
    expect(await rejoinAs(store, created.sessionId, first.rejoinToken)).toMatchObject({ ok: true })
  })

  it("a session ended by Disconnect or by the agent cannot be rejoined", async () => {
    const env = envOf()
    const store = env.makeStore()
    for (const [reason, by] of [
      ["disconnected_in_tab", "person"],
      ["closed_by_agent", "agent"],
    ] as const) {
      const created = await opened(store)
      const first = await pairAs(store, created.token)
      if (!first.ok) throw new Error("unreachable")
      await store.end(created.sessionId, reason, by)
      expect(await rejoinAs(store, created.sessionId, first.rejoinToken)).toEqual({ ok: false, code: "session_ended", reason, by })
    }
  })

  it("within the grace window a tab rejoins; past it the session has ended (tab_closed)", async () => {
    const env = envOf()
    const store = env.makeStore()
    const late = await opened(store)
    const lateFirst = await pairAs(store, late.token)
    const inTime = await opened(store)
    const inTimeFirst = await pairAs(store, inTime.token)
    if (!lateFirst.ok || !inTimeFirst.ok) throw new Error("unreachable")
    env.clock.now += (AWAY_END_S - 1) * 1000
    expect(await rejoinAs(store, inTime.sessionId, inTimeFirst.rejoinToken)).toMatchObject({ ok: true })
    env.clock.now += 1_000
    expect(await rejoinAs(store, late.sessionId, lateFirst.rejoinToken)).toEqual({ ok: false, code: "session_ended", reason: "tab_closed", by: "system" })
    expect(await store.load(late.sessionId)).toMatchObject({ state: "ended", endedReason: "tab_closed", endedBy: "system" })
    // The rejoin started the window again.
    expect((await store.load(inTime.sessionId))?.state).toBe("paired")
  })

  it("a rejoin with no project open yet is refused and changes nothing; another project ends the session", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token)
    if (!first.ok) throw new Error("unreachable")
    expect(await rejoinAs(store, created.sessionId, first.rejoinToken, ME, null)).toEqual({ ok: false, code: "project_mismatch" })
    expect(await store.checkPanel(created.sessionId, ME, first.panelSecret)).toMatchObject({ ok: true })
    expect(await rejoinAs(store, created.sessionId, first.rejoinToken, ME, ELSEWHERE)).toEqual({ ok: false, code: "session_ended", reason: "project_changed", by: "person" })
    expect(await store.load(created.sessionId)).toMatchObject({ state: "ended", endedReason: "project_changed" })
  })

  it("a store error refuses the rejoin and rotates nothing", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token)
    if (!first.ok) throw new Error("unreachable")
    await expect(rejoinAs(env.makeStore({ broken: true }), created.sessionId, first.rejoinToken)).rejects.toBeInstanceOf(EditorAgentStoreError)
    expect(await store.checkPanel(created.sessionId, ME, first.panelSecret)).toMatchObject({ ok: true })
    expect(await rejoinAs(store, created.sessionId, first.rejoinToken)).toMatchObject({ ok: true })
  })

  it("two tabs rejoining with one token (a duplicated tab): exactly one rejoins", async () => {
    const env = envOf()
    const store = env.makeStore()
    const created = await opened(store)
    const first = await pairAs(store, created.token)
    if (!first.ok) throw new Error("unreachable")
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => rejoinAs(store, created.sessionId, first.rejoinToken)))
    expect(outcomes.filter((o) => o.ok)).toHaveLength(1)
    for (const o of outcomes.filter((o) => !o.ok)) expect(o).toEqual({ ok: false, code: "rejoin_refused" })
  })

  it("a session opened on a version keeps it; what the person chose is stored with the pairing and stays through a rejoin", async () => {
    const env = envOf()
    const store = env.makeStore()
    const user = someone()
    const created = await store.create({ userId: user, appId: "app-1", clientName: "Claude", agentName: null, grant: "edit", projectId: PROJECT, version: 7 })
    const before = (await store.load(created.sessionId))!
    expect(before.version).toBe(7)
    expect(before.versionOutcome).toBeUndefined()
    const paired = await store.pair({ tokenHash: sha256Hex(created.token), userId: user, projectId: PROJECT, editorReady: true, versionOutcome: "restored", versionAsked: 7 })
    if (!paired.ok) throw new Error("unreachable")
    expect((await store.load(created.sessionId))!.versionOutcome).toBe("restored")
    const again = await store.rejoin({ sessionId: created.sessionId, rejoinToken: paired.rejoinToken, userId: user, projectId: PROJECT, editorReady: true })
    expect(again).toMatchObject({ ok: true })
    expect((await store.load(created.sessionId))!.versionOutcome).toBe("restored")
  })

  it("a refused pairing stores nothing; a pairing that said nothing leaves none, and nothing later writes one", async () => {
    const env = envOf()
    const store = env.makeStore()
    const user = someone()
    const created = await store.create({ userId: user, appId: "app-1", clientName: "Claude", agentName: null, grant: "edit", projectId: PROJECT, version: 2 })
    expect(await store.pair({ tokenHash: sha256Hex(created.token), userId: OTHER, projectId: PROJECT, editorReady: true, versionOutcome: "restored", versionAsked: 2 })).toEqual({ ok: false, code: "wrong_account" })
    expect((await store.load(created.sessionId))!.versionOutcome).toBeUndefined()
    const paired = await store.pair({ tokenHash: sha256Hex(created.token), userId: user, projectId: PROJECT, editorReady: true })
    if (!paired.ok) throw new Error("unreachable")
    await store.rejoin({ sessionId: created.sessionId, rejoinToken: paired.rejoinToken, userId: user, projectId: PROJECT, editorReady: true })
    expect((await store.load(created.sessionId))!.versionOutcome).toBeUndefined()
    expect((await env.dump()).join("\n")).not.toContain("versionOutcome")
  })

  it("a refused restore's reason is stored with its outcome, in the pairing's step", async () => {
    const env = envOf()
    const store = env.makeStore()
    const user = someone()
    const created = await store.create({ userId: user, appId: "app-1", clientName: "Claude", agentName: null, grant: "edit", projectId: PROJECT, version: 3 })
    const paired = await store.pair({ tokenHash: sha256Hex(created.token), userId: user, projectId: PROJECT, editorReady: true, versionOutcome: "not_restored", versionReason: "held_elsewhere", versionAsked: 3 })
    expect(paired).toMatchObject({ ok: true })
    expect(await store.load(created.sessionId)).toMatchObject({ version: 3, versionOutcome: "not_restored", versionReason: "held_elsewhere" })
  })

  it("an outcome is stored only for the version the session was opened on: one said for another version, or for none, is not", async () => {
    const env = envOf()
    const store = env.makeStore()
    for (const asked of [8, undefined]) {
      const user = someone()
      const created = await store.create({ userId: user, appId: "app-1", clientName: "Claude", agentName: null, grant: "edit", projectId: PROJECT, version: 7 })
      const paired = await store.pair({ tokenHash: sha256Hex(created.token), userId: user, projectId: PROJECT, editorReady: true, versionOutcome: "restored", ...(asked !== undefined ? { versionAsked: asked } : {}) })
      expect(paired, String(asked)).toMatchObject({ ok: true })
      expect((await store.load(created.sessionId))!.versionOutcome, String(asked)).toBeUndefined()
    }
  })

  it("a session opened on no version names none and stores nothing a pairing says of one", async () => {
    const env = envOf()
    const store = env.makeStore()
    const user = someone()
    const created = await opened(store, { userId: user })
    const paired = await store.pair({ tokenHash: sha256Hex(created.token), userId: user, projectId: PROJECT, editorReady: true, versionOutcome: "restored", versionAsked: 7 })
    expect(paired).toMatchObject({ ok: true })
    const record = (await store.load(created.sessionId))!
    expect("version" in record || "versionOutcome" in record).toBe(false)
    const session = (await env.dump()).join("\n")
    expect(session).not.toContain("versionOutcome")
  })
}
