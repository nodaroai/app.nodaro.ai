// Playback: an agent plays, pauses or moves the playhead of the editor in the person's tab.
import { afterEach, describe, expect, it } from "vitest"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { buildTestApp, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, pairedTab, roundTrip, type Tab } from "./editor-agent-agent-kit.js"

let open: TestApp | null = null
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

async function testApp(): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    await app.register(editorAgentRoutes, deps)
    await app.register(editorAgentInternalRoutes, deps)
  })
  return open
}

const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show", "playback"]
const send = (t: TestApp, tab: Pick<Tab, "sessionId">, args: Record<string, unknown>) =>
  agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/commands`, payload: { kind: "playback", args } })

describe("the playback command", () => {
  it("runs on a read session, with crews off, and hands on what the tab answers", async () => {
    const t = await testApp()
    const tab = await pairedTab(t, { grant: "read", commandKinds: KINDS })
    const args = { action: "seek", atSeconds: 12.5 }
    const result = { action: "seek", atSeconds: 12.5, durationSeconds: 90 }
    const { command, res } = await roundTrip(t, tab, "playback", args, { ok: true, result }, { scopes: ["editor:read"] })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toEqual({ result })
    expect(command).toMatchObject({ kind: "playback", args })
    await tab.detach()
  })

  it("a tab with an older panel is refused tab_outdated, and a request that is not one never reaches the tab", async () => {
    const t = await testApp()
    const old = await pairedTab(t, { commandKinds: KINDS.slice(0, -1) })
    const refused = await send(t, old, { action: "play" })
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toMatchObject({ error: { code: "tab_outdated" } })
    const tab = await pairedTab(t, { commandKinds: KINDS })
    for (const args of [{ action: "seek" }, { action: "stop" }, { action: "seek", atSeconds: -1 }, { action: "play", url: "x" }]) {
      expect((await send(t, tab, args)).statusCode, JSON.stringify(args)).toBe(400)
    }
    expect([...old.commands, ...tab.commands]).toEqual([])
    await old.detach()
    await tab.detach()
  })
})
