// The editor tab's side of an agent session: pairing, rejoining after a reload, the command stream, heartbeats, answers, media states and the end.
import { afterEach, describe, expect, it, vi } from "vitest"
import { COMMAND_BUDGET_MS, MAX_ANSWER_BYTES, tabBudgetMs } from "../../lib/editor-agent/keys.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { streamRoutesApp, streamRoutesContract, TEST_PING_MS } from "./editor-agent-stream-contract.js"
import { ME, OTHER, PROJECT, buildTestApp, jwt, openStream, pairedSession, panel, until, type TestApp } from "./editor-agent-test-app.js"

let open: TestApp | null = null
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
  vi.restoreAllMocks()
})

async function testApp(): Promise<TestApp> {
  open = await streamRoutesApp()
  return open
}

async function waiting(t: TestApp, userId = ME, projectId: string | null = PROJECT) {
  return t.store.create({ userId, appId: "app-1", clientName: "Claude", agentName: "editor-bot", grant: "edit", projectId })
}

const paired = pairedSession
const stream = openStream

const rejoin = (t: TestApp, sessionId: string, rejoinToken: string, userId = ME, projectId: string | null = PROJECT) =>
  t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/rejoin`, headers: jwt(userId), payload: { rejoinToken, projectId, editorReady: true } })

const heartbeat = (t: TestApp, sessionId: string, headers: Record<string, string>, payload: Record<string, unknown> = { projectId: PROJECT }) =>
  t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/heartbeat`, headers, payload })

describe("editor agent stream routes on the twin", () => {
  streamRoutesContract(() => streamRoutesApp())
})

describe("editor agent panel routes", () => {
  it("pairs the right account once, and answers what the panel needs", async () => {
    const t = await testApp()
    const created = await waiting(t)
    const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: created.token, projectId: PROJECT, editorReady: true } })
    expect(res.statusCode).toBe(200)
    expect(res.headers["cache-control"]).toBe("no-store")
    expect(res.json()).toEqual({
      sessionId: created.sessionId,
      panelSecret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      rejoinToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      clientName: "Claude",
      agentName: "editor-bot",
      grant: "edit",
      expiresAt: created.expiresAt,
      // The session's declared crew: none yet.
      crew: [],
    })
    const again = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: created.token, projectId: PROJECT, editorReady: true } })
    expect(again.statusCode).toBe(410)
    expect(again.json()).toMatchObject({ error: { code: "link_used_or_expired", recovery: expect.any(String) } })
  })

  it("a tab of another account, or with another project, is refused and the link kept", async () => {
    const t = await testApp()
    const created = await waiting(t)
    const wrong = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(OTHER), payload: { token: created.token, projectId: PROJECT, editorReady: true } })
    expect(wrong.statusCode).toBe(403)
    expect(wrong.json()).toMatchObject({ error: { code: "wrong_account" } })
    const elsewhere = await t.app.inject({
      method: "POST",
      url: "/v1/editor-agent/pair",
      headers: jwt(),
      payload: { token: created.token, projectId: "00000000-0000-4000-8000-0000000000b2", editorReady: true },
    })
    expect(elsewhere.statusCode).toBe(409)
    expect(elsewhere.json()).toMatchObject({ error: { code: "project_mismatch" } })
    const right = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: created.token, projectId: PROJECT, editorReady: true } })
    expect(right.statusCode).toBe(200)
  })

  it("an app token or API key cannot pair, rejoin, stream, heartbeat or answer", async () => {
    const t = await testApp()
    const { sessionId, panelSecret, token, rejoinToken } = await paired(t)
    const routes = [
      { method: "POST" as const, url: "/v1/editor-agent/pair", payload: { token, projectId: PROJECT, editorReady: true } },
      { method: "POST" as const, url: `/v1/editor-agent/sessions/${sessionId}/rejoin`, payload: { rejoinToken, projectId: PROJECT, editorReady: true } },
      { method: "GET" as const, url: `/v1/editor-agent/sessions/${sessionId}/stream` },
      { method: "POST" as const, url: `/v1/editor-agent/sessions/${sessionId}/heartbeat`, payload: { projectId: PROJECT } },
      { method: "POST" as const, url: `/v1/editor-agent/sessions/${sessionId}/replies`, payload: { commandId: "cmd_00000000-0000-4000-8000-000000000000", ok: true } },
      { method: "POST" as const, url: `/v1/editor-agent/sessions/${sessionId}/media`, payload: { requestId: "add_00000000-0000-4000-8000-000000000000", items: [] } },
      { method: "POST" as const, url: `/v1/editor-agent/sessions/${sessionId}/end`, payload: { reason: "disconnect" } },
    ]
    for (const kind of ["app_token", "api_token", "internal"]) {
      for (const route of routes) {
        const res = await t.app.inject({ ...route, headers: { "x-test-user": ME, "x-test-kind": kind, "x-editor-panel": panelSecret } })
        expect(res.statusCode, `${kind} ${route.method} ${route.url}`).toBe(403)
        expect(res.json(), `${kind} ${route.url}`).toMatchObject({ error: { code: "forbidden" } })
      }
    }
    // Nothing was ended or rotated by any of them.
    expect((await t.store.load(sessionId))?.state).toBe("paired")
    expect((await rejoin(t, sessionId, rejoinToken)).statusCode).toBe(200)
  })

  it("a caller refused as not the person never reaches the rate limiter", async () => {
    const t = await testApp()
    for (let i = 0; i < 25; i++) {
      const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: { "x-test-user": ME, "x-test-kind": "api_token" }, payload: { token: "A".repeat(43), projectId: null, editorReady: true } })
      expect(res.statusCode).toBe(403)
    }
    const person = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: "A".repeat(43), projectId: null, editorReady: true } })
    expect(person.statusCode).toBe(410)
  })

  it("a second tab with only the session id cannot attach", async () => {
    const t = await testApp()
    const { sessionId, panelSecret } = await paired(t)
    const bare = await t.app.inject({ method: "GET", url: `/v1/editor-agent/sessions/${sessionId}/stream`, headers: jwt() })
    expect(bare.statusCode).toBe(403)
    expect(bare.json()).toMatchObject({ error: { code: "not_this_panel" } })
    const guessed = await t.app.inject({ method: "GET", url: `/v1/editor-agent/sessions/${sessionId}/stream`, headers: panel("x".repeat(43)) })
    expect(guessed.statusCode).toBe(403)
    const otherAccount = await t.app.inject({ method: "GET", url: `/v1/editor-agent/sessions/${sessionId}/stream`, headers: panel(panelSecret, OTHER) })
    expect(otherAccount.statusCode).toBe(404)
    expect(otherAccount.json()).toMatchObject({ error: { code: "session_not_found" } })
    expect(await t.store.liveStream(sessionId)).toBeNull()
  })

  it("attaching again with the panel secret and the same account works, and commands reach the newest stream", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret } = await paired(t)

    const first = await stream(base, sessionId, panel(panelSecret))
    expect(first.res.status).toBe(200)
    expect(first.res.headers.get("content-type")).toContain("text/event-stream")
    // The command stream is never stored by anything between the server and the tab.
    expect(first.res.headers.get("cache-control")).toBe("no-store")
    await until(async () => (await t.store.liveStream(sessionId)) !== null)
    const firstId = await t.store.liveStream(sessionId)
    // The network drops; the stream's close is seen and it leaves.
    first.close()
    await until(async () => (await t.store.liveStream(sessionId)) === null)

    const second = await stream(base, sessionId, panel(panelSecret))
    expect(second.res.status).toBe(200)
    await until(async () => (await t.store.liveStream(sessionId)) !== null)
    expect(await t.store.liveStream(sessionId)).not.toBe(firstId)

    const record = (await t.store.load(sessionId))!
    const call = t.otherProcess.send(record, "timeline", { withOperations: false }, { budgetMs: COMMAND_BUDGET_MS.timeline })
    await until(() => second.events.some((e) => e.type === "editor_command"))
    const command = second.events.find((e) => e.type === "editor_command")!.data
    expect(command).toMatchObject({ kind: "timeline", args: { withOperations: false }, streamId: await t.store.liveStream(sessionId) })
    // The tab's budget: the call's wait less the grace, so the tab gives up before the server does.
    expect(command.budgetMs).toBeGreaterThan(tabBudgetMs(COMMAND_BUDGET_MS.timeline) - 2_000)
    expect(command.budgetMs).toBeLessThanOrEqual(tabBudgetMs(COMMAND_BUDGET_MS.timeline))

    const answer = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${sessionId}/replies`,
      headers: panel(panelSecret),
      payload: { commandId: command.commandId, ok: true, result: { revision: 3 } },
    })
    expect(answer.statusCode).toBe(204)
    expect(await call).toEqual({ status: "answered", reply: { ok: true, result: { revision: 3 } } })

    const late = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${sessionId}/replies`,
      headers: panel(panelSecret),
      payload: { commandId: command.commandId, ok: true, result: { revision: 3 } },
    })
    expect(late.statusCode).toBe(410)
    expect(late.json()).toMatchObject({ error: { code: "late_answer" } })
    second.close()
  })

  it("Disconnect ends the session at once; the stream is told, the agent's next look says so, and the tab cannot rejoin", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret, rejoinToken } = await paired(t)
    const open = await stream(base, sessionId, panel(panelSecret))
    await until(async () => (await t.store.liveStream(sessionId)) !== null)

    const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/end`, headers: panel(panelSecret), payload: { reason: "disconnect" } })
    expect(res.statusCode).toBe(204)
    await until(() => open.isEnded())
    expect(open.events.at(-1)).toEqual({ type: "editor_session_ended", data: { reason: "disconnected_in_tab", by: "person" } })
    expect(await t.store.load(sessionId)).toMatchObject({ state: "ended", endedReason: "disconnected_in_tab", endedBy: "person" })
    expect(await t.store.liveStream(sessionId)).toBeNull()

    const back = await rejoin(t, sessionId, rejoinToken)
    expect(back.statusCode).toBe(410)
    expect(back.json()).toMatchObject({ reason: "disconnected_in_tab", by: "person", error: { code: "session_ended" } })

    // Ending again is answered the same and changes nothing.
    const again = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/end`, headers: panel(panelSecret), payload: { reason: "project_changed" } })
    expect(again.statusCode).toBe(204)
    expect((await t.store.load(sessionId))?.endedReason).toBe("disconnected_in_tab")
  })

  it("the end is held by the panel secret alone: another person signed in to the tab ends the first one's session", async () => {
    const t = await testApp()
    const { sessionId, panelSecret, rejoinToken } = await paired(t)
    // The tab calls with whoever is signed in now; the secret is the first person's session's.
    const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/end`, headers: panel(panelSecret, OTHER), payload: { reason: "disconnect" } })
    expect(res.statusCode).toBe(204)
    expect(await t.store.load(sessionId)).toMatchObject({ state: "ended", endedReason: "disconnected_in_tab", endedBy: "person" })
    // The first person signing back in and reloading within the away window finds it ended: it is not rejoined.
    const back = await rejoin(t, sessionId, rejoinToken)
    expect(back.statusCode).toBe(410)
    expect(back.json()).toMatchObject({ reason: "disconnected_in_tab", by: "person", error: { code: "session_ended" } })
  })

  it("ending tells a caller nothing: an unknown session, a missing secret and a wrong one are one answer, whoever asks", async () => {
    const t = await testApp()
    const { sessionId, panelSecret } = await paired(t)
    const unknown = "eas_" + "f".repeat(32)
    const end = (sid: string, headers: Record<string, string>) =>
      t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sid}/end`, headers, payload: { reason: "disconnect" } })
    const answers = [
      await end(sessionId, jwt()),
      await end(sessionId, jwt(OTHER)),
      await end(sessionId, panel("y".repeat(43))),
      await end(sessionId, panel("y".repeat(43), OTHER)),
      await end(unknown, panel(panelSecret)),
      await end(unknown, panel(panelSecret, OTHER)),
    ]
    const first = answers[0]!
    expect(first.statusCode).toBe(404)
    expect(first.json()).toMatchObject({ error: { code: "session_not_found" } })
    for (const res of answers) {
      expect(res.statusCode).toBe(first.statusCode)
      expect(res.json()).toEqual(first.json())
      expect(res.headers["cache-control"]).toBe(first.headers["cache-control"])
    }
    expect((await t.store.load(sessionId))?.state).toBe("paired")
    // An ended session as well: only its own secret hears that it ended.
    await t.store.end(sessionId, "closed_by_agent", "agent")
    for (const headers of [panel("y".repeat(43)), panel("y".repeat(43), OTHER), jwt(OTHER)]) {
      const res = await end(sessionId, headers)
      expect(res.statusCode).toBe(404)
      expect(res.json()).toEqual(first.json())
    }
    expect((await end(sessionId, panel(panelSecret, OTHER))).statusCode).toBe(204)
    expect(await t.store.load(sessionId)).toMatchObject({ endedReason: "closed_by_agent", endedBy: "agent" })
  })

  it("every other panel route stays the session's own account's, even with the right secret", async () => {
    const t = await testApp()
    const { sessionId, panelSecret } = await paired(t)
    const routes = [
      { method: "GET" as const, url: `/v1/editor-agent/sessions/${sessionId}/stream` },
      { method: "POST" as const, url: `/v1/editor-agent/sessions/${sessionId}/heartbeat`, payload: { projectId: PROJECT } },
      { method: "POST" as const, url: `/v1/editor-agent/sessions/${sessionId}/replies`, payload: { commandId: "cmd_00000000-0000-4000-8000-000000000000", ok: true } },
      {
        method: "POST" as const,
        url: `/v1/editor-agent/sessions/${sessionId}/media`,
        payload: { requestId: "add_00000000-0000-4000-8000-000000000000", items: [{ assetId: "a1", ref: "r1", state: "added" }] },
      },
    ]
    const before = await t.store.load(sessionId)
    for (const route of routes) {
      const res = await t.app.inject({ ...route, headers: panel(panelSecret, OTHER) })
      expect(res.statusCode, route.url).toBe(404)
      expect(res.json(), route.url).toMatchObject({ error: { code: "session_not_found" } })
    }
    expect(await t.store.load(sessionId)).toEqual(before)
    expect(before?.state).toBe("paired")
  })

  it("a tab never ends the session as it unloads: tab_closed is not a reason it may send", async () => {
    const t = await testApp()
    const { sessionId, panelSecret } = await paired(t)
    const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/end`, headers: panel(panelSecret), payload: { reason: "tab_closed" } })
    expect(res.statusCode).toBe(400)
    expect((await t.store.load(sessionId))?.state).toBe("paired")
  })

  it("a reloaded tab rejoins: new secrets, the old panel secret and stream are done, and commands reach the new stream", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret, rejoinToken } = await paired(t)
    const before = await stream(base, sessionId, panel(panelSecret))
    await until(async () => (await t.store.liveStream(sessionId)) !== null)

    const res = await rejoin(t, sessionId, rejoinToken)
    expect(res.statusCode).toBe(200)
    expect(res.headers["cache-control"]).toBe("no-store")
    const fresh = res.json() as { sessionId: string; panelSecret: string; rejoinToken: string }
    expect(fresh).toEqual({
      sessionId,
      panelSecret: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      rejoinToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      clientName: "Claude",
      agentName: "editor-bot",
      grant: "edit",
      expiresAt: expect.any(Number),
      crew: [],
    })
    expect(fresh.panelSecret).not.toBe(panelSecret)
    expect(fresh.rejoinToken).not.toBe(rejoinToken)
    // The old page's stream closes, and nothing names it live any more.
    await until(() => before.isEnded())
    expect(await t.store.liveStream(sessionId)).toBeNull()
    for (const url of [`/v1/editor-agent/sessions/${sessionId}/stream`, `/v1/editor-agent/sessions/${sessionId}/heartbeat`]) {
      const old = await t.app.inject({ method: url.endsWith("stream") ? "GET" : "POST", url, headers: panel(panelSecret), payload: url.endsWith("stream") ? undefined : { projectId: PROJECT } })
      expect(old.statusCode, url).toBe(403)
      expect(old.json()).toMatchObject({ error: { code: "not_this_panel" } })
    }
    // The rotated token is spent.
    const stale = await rejoin(t, sessionId, rejoinToken)
    expect(stale.statusCode).toBe(403)
    expect(stale.json()).toMatchObject({ error: { code: "rejoin_refused", recovery: expect.any(String) } })

    const after = await stream(base, sessionId, panel(fresh.panelSecret))
    expect(after.res.status).toBe(200)
    await until(async () => (await t.store.liveStream(sessionId)) !== null)
    const call = t.otherProcess.send((await t.store.load(sessionId))!, "timeline", { withOperations: false }, { budgetMs: 5_000 })
    await until(() => after.events.some((e) => e.type === "editor_command"))
    const command = after.events.find((e) => e.type === "editor_command")!.data
    const answer = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${sessionId}/replies`,
      headers: panel(fresh.panelSecret),
      payload: { commandId: command.commandId, ok: true, result: { revision: 1 } },
    })
    expect(answer.statusCode).toBe(204)
    expect(await call).toEqual({ status: "answered", reply: { ok: true, result: { revision: 1 } } })
    after.close()
  })

  it("a rejoin as another account, with a token from nowhere, or on a broken store is refused and rotates nothing", async () => {
    const t = await testApp()
    const { sessionId, rejoinToken } = await paired(t)
    // Another account is answered as for a session that does not exist, whatever token it holds.
    const unknownSid = "eas_" + "0".repeat(32)
    const answers = await Promise.all([rejoin(t, sessionId, rejoinToken, OTHER), rejoin(t, sessionId, "C".repeat(43), OTHER), rejoin(t, unknownSid, rejoinToken, OTHER)])
    for (const other of answers) {
      expect(other.statusCode).toBe(404)
      expect(other.json()).toEqual(answers[2]!.json())
    }
    const nowhere = await rejoin(t, sessionId, "B".repeat(43))
    expect(nowhere.statusCode).toBe(403)
    expect(nowhere.json()).toMatchObject({ error: { code: "rejoin_refused" } })
    const unknown = await rejoin(t, "eas_" + "0".repeat(32), rejoinToken)
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json()).toMatchObject({ error: { code: "session_not_found" } })
    t.server.broken = true
    const broken = await rejoin(t, sessionId, rejoinToken)
    expect(broken.statusCode).toBe(503)
    expect(broken.json()).toMatchObject({ error: { code: "store_unavailable" } })
    t.server.broken = false
    // The token still works: none of the refusals spent it.
    expect((await rejoin(t, sessionId, rejoinToken)).statusCode).toBe(200)
  })

  it("closing the server ends open streams instead of waiting for them", async () => {
    open = await buildTestApp(
      async (app, deps) => {
        await app.register(editorAgentRoutes, deps)
      },
      { forceCloseConnections: false },
    )
    const t = open
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret } = await paired(t)
    const held = await stream(base, sessionId, panel(panelSecret))
    await until(async () => (await t.store.liveStream(sessionId)) !== null)
    const started = Date.now()
    await t.app.close()
    expect(Date.now() - started).toBeLessThan(10_000)
    await until(() => held.isEnded())
    // The session stays: the panel reconnects to another instance.
    expect((await t.store.load(sessionId))?.state).toBe("paired")
    await t.relay.close()
    await t.otherProcess.close()
    open = null
  })

  it("disconnect and project_changed are ended by the person", async () => {
    const t = await testApp()
    for (const [reason, stored] of [
      ["disconnect", "disconnected_in_tab"],
      ["project_changed", "project_changed"],
    ] as const) {
      const { sessionId, panelSecret } = await paired(t)
      const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/end`, headers: panel(panelSecret), payload: { reason } })
      expect(res.statusCode).toBe(204)
      expect(await t.store.load(sessionId)).toMatchObject({ state: "ended", endedReason: stored, endedBy: "person" })
    }
  })

  it("heartbeat keeps the session, and for an ended session answers 410 with the reason", async () => {
    const t = await testApp()
    const { sessionId, panelSecret } = await paired(t)
    const beat = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/heartbeat`, headers: panel(panelSecret), payload: { projectId: PROJECT } })
    expect(beat.statusCode).toBe(200)
    expect(beat.json()).toEqual({ state: "tab_away" })

    const moved = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${sessionId}/heartbeat`,
      headers: panel(panelSecret),
      payload: { projectId: "00000000-0000-4000-8000-0000000000b2" },
    })
    expect(moved.statusCode).toBe(410)
    expect(moved.json()).toMatchObject({ reason: "project_changed", by: "person", error: { code: "session_ended" } })

    const after = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/heartbeat`, headers: panel(panelSecret), payload: { projectId: PROJECT } })
    expect(after.statusCode).toBe(410)
    expect(after.json()).toMatchObject({ reason: "project_changed", by: "person", error: { code: "session_ended", recovery: expect.any(String) } })
  })

  it("media states are taken only for a request the server made", async () => {
    const t = await testApp()
    const { sessionId, panelSecret } = await paired(t)
    const requestId = "add_00000000-0000-4000-8000-0000000000c3"
    const item = { assetId: "asset-1", ref: "r-1", state: "importing" }
    const unknown = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/media`, headers: panel(panelSecret), payload: { requestId, items: [item] } })
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json()).toMatchObject({ error: { code: "unknown_request" } })
    await t.store.registerAdd(sessionId, requestId, ["asset-1"])
    const known = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/media`, headers: panel(panelSecret), payload: { requestId, items: [item] } })
    expect(known.statusCode).toBe(204)
    const view = await t.store.view((await t.store.load(sessionId))!)
    expect(view.mediaAdds).toEqual([{ requestId, items: [item] }])
  })

  it("a malformed body is a 400 naming the field", async () => {
    const t = await testApp()
    const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: "short", projectId: PROJECT, editorReady: true } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: "validation_error" } })
  })

  it("a store that does not answer refuses (503), never pairs", async () => {
    const t = await testApp()
    const created = await waiting(t)
    t.server.broken = true
    const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: created.token, projectId: PROJECT, editorReady: true } })
    expect(res.statusCode).toBe(503)
    expect(res.json()).toMatchObject({ error: { code: "store_unavailable" } })
    t.server.broken = false
    expect((await t.store.load(created.sessionId))?.state).toBe("waiting")
  })

  it("pairing is rate-limited per account", async () => {
    const t = await testApp()
    const pair = (userId: string) =>
      t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(userId), payload: { token: "A".repeat(43), projectId: null, editorReady: true } })
    for (let i = 0; i < 20; i++) expect((await pair(ME)).statusCode).toBe(410)
    const limited = await pair(ME)
    expect(limited.statusCode).toBe(429)
    expect((await pair(OTHER)).statusCode).toBe(410)
  })
  it("the stream is pinged at once and every ping interval, naming the live stream, until it ends", async () => {
    const intervals = vi.spyOn(globalThis, "setInterval")
    const cleared = vi.spyOn(globalThis, "clearInterval")
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret } = await paired(t)
    const s = await stream(base, sessionId, panel(panelSecret))
    await until(() => s.events.filter((e) => e.type === "editor_ping").length >= 3)
    const pings = s.events.filter((e) => e.type === "editor_ping").map((e) => e.data as { streamId: string; seq: number })
    expect(pings.map((p) => p.seq)).toEqual(pings.map((_, n) => n + 1))
    expect(new Set(pings.map((p) => p.streamId))).toEqual(new Set([await t.store.liveStream(sessionId)]))
    // The first ping comes before any wait: only the session's crew is sent before it.
    expect(s.events[0]).toMatchObject({ type: "editor_crew", data: { crew: [] } })
    expect(s.events[1]).toMatchObject({ type: "editor_ping", data: { seq: 1 } })
    const pingTimers = intervals.mock.results.filter((_, n) => intervals.mock.calls[n]![1] === TEST_PING_MS).map((r) => r.value as unknown)
    expect(pingTimers).toHaveLength(1)

    // The person disconnects: the stream ends and its pings stop.
    const end = await t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/end`, headers: panel(panelSecret), payload: { reason: "disconnect" } })
    expect(end.statusCode).toBe(204)
    await until(() => s.isEnded())
    expect(cleared.mock.calls.map((c) => c[0] as unknown)).toContain(pingTimers[0])
    const seen = s.events.length
    await new Promise((resolve) => setTimeout(resolve, 3 * TEST_PING_MS))
    expect(s.events).toHaveLength(seen)
    expect(s.events.at(-1)).toMatchObject({ type: "editor_session_ended" })
  })

  it("a heartbeat naming the stream keeps it live; one naming another stream, or none, does not", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret } = await paired(t)
    // No stream yet: away.
    expect((await heartbeat(t, sessionId, panel(panelSecret))).json()).toEqual({ state: "tab_away" })
    const s = await stream(base, sessionId, panel(panelSecret))
    await until(() => s.pingedId() !== null)
    const named = await heartbeat(t, sessionId, panel(panelSecret), { projectId: PROJECT, streamId: s.pingedId() })
    expect(named.statusCode).toBe(200)
    expect(named.headers["cache-control"]).toBe("no-store")
    expect(named.json()).toEqual({ state: "connected" })
    // A stream id that is not the session's names nothing live, and takes nothing from the live one.
    const stranger = await heartbeat(t, sessionId, panel(panelSecret), { projectId: PROJECT, streamId: "00000000-0000-4000-8000-0000000000ff" })
    expect(stranger.json()).toEqual({ state: "connected" })
    expect(await t.store.liveStream(sessionId)).toBe(s.pingedId())
    // Not a stream id at all: a 400.
    const malformed = await heartbeat(t, sessionId, panel(panelSecret), { projectId: PROJECT, streamId: "not-a-stream" })
    expect(malformed.statusCode).toBe(400)
    s.close()
    await until(async () => (await t.store.liveStream(sessionId)) === null)
    expect((await heartbeat(t, sessionId, panel(panelSecret), { projectId: PROJECT, streamId: s.pingedId() })).json()).toEqual({ state: "tab_away" })
  })

  it("another account's requests on a session never use up the session's own allowance", async () => {
    const t = await testApp()
    const { sessionId, panelSecret, rejoinToken } = await paired(t)
    // Another signed-in account knows the session id (it is not a secret) and keeps calling.
    for (let i = 0; i < 30; i++) {
      const res = await heartbeat(t, sessionId, jwt(OTHER))
      expect(res.statusCode).toBe(404)
    }
    expect((await heartbeat(t, sessionId, jwt(OTHER))).statusCode).toBe(429)
    for (let i = 0; i < 20; i++) expect((await rejoin(t, sessionId, rejoinToken, OTHER)).statusCode).toBe(404)
    expect((await rejoin(t, sessionId, rejoinToken, OTHER)).statusCode).toBe(429)
    // The person's own heartbeat and rejoin still answer.
    const mine = await heartbeat(t, sessionId, panel(panelSecret))
    expect(mine.statusCode).toBe(200)
    expect((await rejoin(t, sessionId, rejoinToken)).statusCode).toBe(200)
  })

  it("an answer too large to pass on is refused to the panel as it is to the agent", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret } = await paired(t)
    const s = await stream(base, sessionId, panel(panelSecret))
    await until(() => s.pingedId() !== null)
    const call = t.otherProcess.send((await t.store.load(sessionId))!, "timeline", { withOperations: true }, { budgetMs: 5_000 })
    await until(() => s.events.some((e) => e.type === "editor_command"))
    const command = s.events.find((e) => e.type === "editor_command")!.data
    const answer = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${sessionId}/replies`,
      headers: panel(panelSecret),
      payload: { commandId: command.commandId, ok: true, result: { blob: "x".repeat(MAX_ANSWER_BYTES) } },
    })
    expect(answer.statusCode).toBe(413)
    expect(answer.json()).toMatchObject({ error: { code: "answer_too_large", details: { kind: "timeline", limitBytes: MAX_ANSWER_BYTES } } })
    expect(await call).toMatchObject({ status: "answered", reply: { ok: false, refusal: { code: "answer_too_large" } } })
    s.close()
  })

  it("a stream opened on a session that has ended is told so and closed", async () => {
    const t = await testApp()
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret } = await paired(t)
    // Ended between the panel check and the attach: what the attach finds.
    const check = t.store.checkPanel.bind(t.store)
    vi.spyOn(t.store, "checkPanel").mockImplementation(async (...args) => {
      const verdict = await check(...args)
      await t.store.end(sessionId, "closed_by_agent", "agent")
      return verdict
    })
    const s = await stream(base, sessionId, panel(panelSecret))
    await until(() => s.isEnded())
    expect(s.events).toEqual([{ type: "editor_session_ended", data: { reason: "closed_by_agent", by: "agent" } }])
    expect(await t.store.liveStream(sessionId)).toBeNull()
  })
})
