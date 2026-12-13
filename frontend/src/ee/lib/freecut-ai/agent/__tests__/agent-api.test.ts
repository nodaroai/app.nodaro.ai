import { afterEach, describe, expect, it, vi } from "vitest"
import { createAgentApi } from "../agent-api"

afterEach(() => vi.useRealTimers())

/**
 * The panel's calls to the editor agent routes: the person's own sign-in on
 * every call, the panel secret in a header (never in an address), and every
 * refusal read as the server sent it, sorted into the ones worth trying again
 * (the store or the network did not answer) and the final ones.
 */
const SID = `eas_${"a".repeat(32)}`
const SECRET = "S".repeat(43)
const TOKEN = "T".repeat(43)
const GRANT = { sessionId: SID, panelSecret: SECRET, rejoinToken: "R".repeat(43), clientName: "Example App", agentName: null, grant: "edit", expiresAt: 1 }
/** What the panel says of itself on every pairing, rejoin and heartbeat. */
const SAYS = { commandKinds: ["timeline", "apply", "show"], drawsCrew: true }

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })

function setup(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => respond(url, init))
  const api = createAgentApi({ fetch: fetch as unknown as typeof globalThis.fetch, headers: async () => ({ Authorization: "Bearer jwt" }) })
  return { api, fetch, call: (i = 0) => ({ url: fetch.mock.calls[i]![0], init: fetch.mock.calls[i]![1], body: JSON.parse(String(fetch.mock.calls[i]![1].body ?? "null")) }) }
}

describe("agent api", () => {
  it("pairs with the link as the signed-in person and reads the grant", async () => {
    const { api, call } = setup(() => json(200, GRANT))
    await expect(api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })).resolves.toEqual({ ok: true, value: { ...GRANT, crew: [] } })
    expect(call().url).toBe("/v1/editor-agent/pair")
    expect(call().init.method).toBe("POST")
    expect((call().init.headers as Record<string, string>).Authorization).toBe("Bearer jwt")
    expect(call().body).toEqual({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })
  })

  it("pairing and rejoining say the kinds the panel runs and whether it draws the crew", async () => {
    const { api, call } = setup(() => json(200, GRANT))
    await api.rejoin(SID, { rejoinToken: "R".repeat(43), projectId: null, editorReady: true, commandKinds: ["show"], drawsCrew: false })
    expect(call().body).toEqual({ rejoinToken: "R".repeat(43), projectId: null, editorReady: true, commandKinds: ["show"], drawsCrew: false })
  })

  it("reads the crew a grant hands over, and none from an older server", async () => {
    const crew = [
      { agent: "researcher", name: "Researcher", color: "#2DD4BF", role: null, home: "lane.audio" },
      { agent: "cutter", name: "Cutter", color: "#ff7a5c", role: null, home: "lane.video" },
    ]
    const { api } = setup(() => json(200, { ...GRANT, crew }))
    await expect(api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })).resolves.toEqual({
      ok: true,
      value: { ...GRANT, crew: [{ agent: "researcher", name: "Researcher", color: "#2dd4bf", role: null, home: "lane.audio" }] },
    })
  })

  it("cleans the app's name and the agent's title again before they are shown", async () => {
    const { api } = setup(() => json(200, { ...GRANT, clientName: "Example\u202E App\u200B", agentName: "\u2800\u3164" }))
    const result = await api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })
    expect(result).toMatchObject({ ok: true, value: { clientName: "Example App", agentName: null } })
  })

  it("rejoins with the credential and no panel secret", async () => {
    const { api, call } = setup(() => json(200, GRANT))
    await api.rejoin(SID, { rejoinToken: "R".repeat(43), projectId: "p", editorReady: true, ...SAYS })
    expect(call().url).toBe(`/v1/editor-agent/sessions/${SID}/rejoin`)
    expect(call().init.headers).not.toHaveProperty("X-Editor-Panel")
  })

  it("sends the panel secret only in its header", async () => {
    const { api, call } = setup(() => json(200, { state: "connected" }))
    await expect(api.heartbeat(SID, SECRET, { projectId: null, streamId: "s-1", ...SAYS })).resolves.toEqual({ ok: true, value: { state: "connected" } })
    expect((call().init.headers as Record<string, string>)["X-Editor-Panel"]).toBe(SECRET)
    expect(call().url).not.toContain(SECRET)
    expect(call().body).toEqual({ projectId: null, streamId: "s-1", ...SAYS })
  })

  it("reads the session's spending limit a grant or a heartbeat says, and nothing from an answer without one", async () => {
    const limit = { set: true, credits: 500, spent: 60, left: 440 }
    const paired = setup(() => json(200, { ...GRANT, runLimit: limit }))
    await expect(paired.api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })).resolves.toEqual({ ok: true, value: { ...GRANT, crew: [], runLimit: limit } })
    const beat = setup(() => json(200, { state: "connected", runLimit: limit }))
    await expect(beat.api.heartbeat(SID, SECRET, { projectId: null, streamId: null, ...SAYS })).resolves.toEqual({ ok: true, value: { state: "connected", runLimit: limit } })
    // A figure that is not one is not read.
    const broken = setup(() => json(200, { state: "connected", runLimit: { set: true, credits: -1, spent: 0, left: 0 } }))
    await expect(broken.api.heartbeat(SID, SECRET, { projectId: null, streamId: null, ...SAYS })).resolves.toEqual({ ok: true, value: { state: "connected" } })
  })

  it("lowers or clears the limit with the panel secret, and reads the limit it answers", async () => {
    const limit = { set: false, credits: 0, spent: 60, left: 0 }
    const { api, call } = setup(() => json(200, { limit }))
    await expect(api.runLimitLower(SID, SECRET, null)).resolves.toEqual({ ok: true, value: { limit } })
    expect(call().url).toBe(`/v1/editor-agent/sessions/${SID}/limit/lower`)
    expect((call().init.headers as Record<string, string>)["X-Editor-Panel"]).toBe(SECRET)
    expect(call().body).toEqual({ credits: null })
    const refused = setup(() => json(409, { error: { code: "limit_not_lower", message: "m", recovery: "r", details: { limit: { set: true, credits: 40, spent: 0, left: 40 } } } }))
    await expect(refused.api.runLimitLower(SID, SECRET, 50)).resolves.toMatchObject({ ok: false, code: "limit_not_lower", transient: false, details: { limit: { credits: 40 } } })
  })

  it("a heartbeat that knows no stream yet names none", async () => {
    const { api, call } = setup(() => json(200, { state: "tab_away" }))
    await api.heartbeat(SID, SECRET, { projectId: "p", streamId: null, ...SAYS })
    expect(call().body).toEqual({ projectId: "p", ...SAYS })
  })

  it("reads a refusal's code, and an ended session's reason and by", async () => {
    const { api } = setup(() => json(410, { error: { code: "session_ended", message: "The session ended (closed_by_agent).", recovery: "…", details: { reason: "closed_by_agent" } }, reason: "closed_by_agent", by: "agent" }))
    await expect(api.heartbeat(SID, SECRET, { projectId: null, streamId: null, ...SAYS })).resolves.toMatchObject({ ok: false, status: 410, code: "session_ended", reason: "closed_by_agent", by: "agent", transient: false })
  })

  it("a refusal for another account is final", async () => {
    const { api } = setup(() => json(403, { error: { code: "wrong_account", message: "m", recovery: "r" } }))
    await expect(api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })).resolves.toMatchObject({ ok: false, code: "wrong_account", transient: false })
  })

  it("the store, a limit, an expired sign-in and the network are worth trying again", async () => {
    for (const [status, code] of [[503, "store_unavailable"], [429, "rate_limited"], [401, "unauthorized"], [500, "internal"], [502, "bad_gateway"]] as const) {
      const { api } = setup(() => json(status, { error: { code, message: "m" } }, status === 429 ? { "retry-after": "7" } : {}))
      const result = await api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })
      expect(result).toMatchObject({ ok: false, status, transient: true })
      if (status === 429) expect(result).toMatchObject({ retryAfterMs: 7_000 })
    }
    const { api } = setup(() => Promise.reject(new TypeError("Failed to fetch")))
    await expect(api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })).resolves.toMatchObject({ ok: false, status: 0, code: "network", transient: true })
  })

  it("a grant that is not one is a final refusal, not a pairing", async () => {
    const { api } = setup(() => json(200, { sessionId: SID }))
    await expect(api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })).resolves.toMatchObject({ ok: false, code: "invalid_answer", transient: false })
  })

  describe("no call waits forever", () => {
    /** A server that never answers: the fetch settles only when it is stopped. */
    const hanging = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))
    const settled = (promise: Promise<unknown>) => {
      let done = false
      void promise.then(() => (done = true))
      return () => done
    }

    it("a call the server does not answer is stopped at its limit and is worth trying again", async () => {
      vi.useFakeTimers()
      const { api, call } = setup(hanging)
      const pairing = api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })
      const done = settled(pairing)
      await vi.advanceTimersByTimeAsync(14_999)
      expect(done()).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await expect(pairing).resolves.toMatchObject({ ok: false, status: 0, code: "timeout", transient: true })
      expect(call().init.signal).toBeInstanceOf(AbortSignal)
    })

    it("each call has its own limit: a heartbeat, a media state and an end 8 s, a rejoin 15 s, an answer what its caller allows", async () => {
      vi.useFakeTimers()
      const { api } = setup(hanging)
      const heartbeat = settled(api.heartbeat(SID, SECRET, { projectId: null, streamId: null, ...SAYS }))
      const media = settled(api.media(SID, SECRET, { requestId: "add_1", items: [] }))
      const end = settled(api.end(SID, SECRET, "disconnect"))
      const rejoin = settled(api.rejoin(SID, { rejoinToken: "R".repeat(43), projectId: null, editorReady: true, ...SAYS }))
      const reply = settled(api.reply(SID, SECRET, { commandId: "cmd_1", ok: true, result: {} }, { timeoutMs: 3_000 }))
      await vi.advanceTimersByTimeAsync(3_000)
      expect([heartbeat(), media(), end(), rejoin(), reply()]).toEqual([false, false, false, false, true])
      await vi.advanceTimersByTimeAsync(5_000)
      expect([heartbeat(), media(), end(), rejoin()]).toEqual([true, true, true, false])
      await vi.advanceTimersByTimeAsync(7_000)
      expect(rejoin()).toBe(true)
    })

    it("a body that stops arriving is stopped too, and read as worth trying again, not as a broken answer", async () => {
      vi.useFakeTimers()
      const { api } = setup(
        (_url, init) =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('{"sessionId":'))
                init.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")))
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      )
      const pairing = api.pair({ token: TOKEN, projectId: null, editorReady: true, ...SAYS })
      await vi.advanceTimersByTimeAsync(15_000)
      await expect(pairing).resolves.toMatchObject({ ok: false, code: "timeout", transient: true })
    })

    it("a sign-in lookup that never finishes is stopped too", async () => {
      vi.useFakeTimers()
      const fetch = vi.fn()
      const api = createAgentApi({ fetch: fetch as unknown as typeof globalThis.fetch, headers: () => new Promise(() => undefined) })
      const beat = api.heartbeat(SID, SECRET, { projectId: null, streamId: null, ...SAYS })
      await vi.advanceTimersByTimeAsync(8_000)
      await expect(beat).resolves.toMatchObject({ ok: false, code: "timeout", transient: true })
      expect(fetch).not.toHaveBeenCalled()
    })

    it("an answered call leaves no timer behind", async () => {
      vi.useFakeTimers()
      const { api } = setup(() => json(200, { state: "connected" }))
      await api.heartbeat(SID, SECRET, { projectId: null, streamId: null, ...SAYS })
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  it("posts an answer, a media state and an end", async () => {
    const { api, call } = setup(() => json(204, null))
    await expect(api.reply(SID, SECRET, { commandId: "cmd_1", ok: true, result: { a: 1 } })).resolves.toEqual({ ok: true, value: null })
    expect(call(0).url).toBe(`/v1/editor-agent/sessions/${SID}/replies`)
    await api.media(SID, SECRET, { requestId: "add_1", items: [{ assetId: "a", ref: "r", state: "fetching" }] })
    expect(call(1).url).toBe(`/v1/editor-agent/sessions/${SID}/media`)
    await api.end(SID, SECRET, "disconnect")
    expect(call(2)).toMatchObject({ url: `/v1/editor-agent/sessions/${SID}/end`, body: { reason: "disconnect" } })
    // Never sent as the page unloads: a page cannot tell a reload from a close.
    expect(call(2).init.keepalive).toBeUndefined()
  })
})
