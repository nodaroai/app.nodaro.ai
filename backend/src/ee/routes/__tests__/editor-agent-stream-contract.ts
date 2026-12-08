/**
 * The editor tab's stream and heartbeat routes where they race: two streams of
 * one session opened at once, and heartbeats landing while a stream leaves. Run
 * on the in-memory twin (editor-agent-routes.test.ts), whose scripts are atomic
 * by construction, and on a real Redis (relay.redis.test.ts), where they race
 * for real.
 */
import { afterEach, expect, it } from "vitest"
import { editorAgentRoutes } from "../editor-agent.js"
import { PROJECT, buildTestApp, openStream, pairedSession, panel, until, type TestApp, type TestRedis } from "./editor-agent-test-app.js"

/** How often the stream is pinged in these tests. */
export const TEST_PING_MS = 40

/** The tab routes on `redis` (the twin when omitted), pinging every `TEST_PING_MS`. */
export function streamRoutesApp(redis?: TestRedis, opts: { forceCloseConnections?: boolean } = {}): Promise<TestApp> {
  return buildTestApp(
    async (app, deps) => {
      await app.register(editorAgentRoutes, { ...deps, pingMs: TEST_PING_MS })
    },
    { ...opts, ...(redis ? { redis } : {}) },
  )
}

export function streamRoutesContract(make: () => Promise<TestApp>): void {
  let open: TestApp | null = null
  afterEach(async () => {
    await open?.relay.close()
    await open?.otherProcess.close()
    await open?.app.close()
    open = null
  })

  const beat = (t: TestApp, sessionId: string, panelSecret: string, streamId?: string) =>
    t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/heartbeat`, headers: panel(panelSecret), payload: { projectId: PROJECT, ...(streamId ? { streamId } : {}) } })

  it("of two streams opened at once exactly one stays: the newer, the one named live, the one commands reach", async () => {
    const t = (open = await make())
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret } = await pairedSession(t)
    for (let round = 0; round < 3; round++) {
      const pair = await Promise.all([openStream(base, sessionId, panel(panelSecret)), openStream(base, sessionId, panel(panelSecret))])
      for (const s of pair) expect(s.res.status, `round ${round}`).toBe(200)
      let survivor: (typeof pair)[number] | undefined
      await until(async () => {
        const alive = pair.filter((s) => !s.isEnded())
        const live = await t.store.liveStream(sessionId)
        survivor = alive[0]
        return alive.length === 1 && live !== null && survivor!.pingedId() === live
      })
      // It stays that way: the one left is not closed by the other's attach arriving late.
      await new Promise((resolve) => setTimeout(resolve, 3 * TEST_PING_MS))
      expect(pair.filter((s) => !s.isEnded()), `round ${round}`).toHaveLength(1)
      expect(await t.store.liveStream(sessionId)).toBe(survivor!.pingedId())

      const call = t.otherProcess.send((await t.store.load(sessionId))!, "timeline", { withOperations: false }, { budgetMs: 5_000 })
      await until(() => survivor!.events.some((e) => e.type === "editor_command"))
      const command = survivor!.events.find((e) => e.type === "editor_command")!.data
      expect(command.streamId).toBe(survivor!.pingedId())
      const answer = await t.app.inject({
        method: "POST",
        url: `/v1/editor-agent/sessions/${sessionId}/replies`,
        headers: panel(panelSecret),
        payload: { commandId: command.commandId, ok: true, result: { round } },
      })
      expect(answer.statusCode).toBe(204)
      expect(await call).toEqual({ status: "answered", reply: { ok: true, result: { round } } })
      survivor!.close()
      await until(async () => (await t.store.liveStream(sessionId)) === null)
    }
  })

  it("a heartbeat racing its stream's leaving never names the stream live once it left", async () => {
    const t = (open = await make())
    const base = await t.app.listen({ port: 0, host: "127.0.0.1" })
    const { sessionId, panelSecret } = await pairedSession(t)
    for (let round = 0; round < 3; round++) {
      const s = await openStream(base, sessionId, panel(panelSecret))
      await until(() => s.pingedId() !== null)
      const streamId = s.pingedId()!
      // The heartbeat a ping asks for names the stream live again.
      const named = await beat(t, sessionId, panelSecret, streamId)
      expect(named.json()).toEqual({ state: "connected" })
      // Heartbeats in flight as the tab goes away.
      const racing = [beat(t, sessionId, panelSecret, streamId), beat(t, sessionId, panelSecret, streamId)]
      s.close()
      racing.push(beat(t, sessionId, panelSecret, streamId))
      const answers = await Promise.all(racing)
      for (const a of answers) {
        expect(a.statusCode).toBe(200)
        expect(["connected", "tab_away"]).toContain((a.json() as { state: string }).state)
      }
      await until(async () => (await t.store.load(sessionId))?.streamId === null)
      expect(await t.store.liveStream(sessionId)).toBeNull()
      // A late heartbeat naming the stream that left reads away, and names nothing live.
      const late = await beat(t, sessionId, panelSecret, streamId)
      expect(late.json()).toEqual({ state: "tab_away" })
      expect(await t.store.liveStream(sessionId)).toBeNull()
      expect((await t.store.load(sessionId))?.state).toBe("paired")
    }
  })
}
