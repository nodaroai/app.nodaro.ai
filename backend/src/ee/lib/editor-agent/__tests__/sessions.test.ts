// The session store on the in-memory twin: every promise of the contract, plus
// what only a fake can arrange. The same contract runs on a real Redis in
// sessions.redis.test.ts, which is what proves the Lua.
import { afterEach, describe, expect, it, vi } from "vitest"

// Ending a session must never release the tab's hold on its project: the
// release lives in the project rows, which the store must never call.
const rows = vi.hoisted(() => ({ releaseProject: vi.fn(), claimProject: vi.fn() }))
vi.mock("@/ee/lib/editor-projects/rows.js", () => rows)

const { createSessionStore } = await import("../sessions.js")
const { namespaceFor, sha256Hex } = await import("../keys.js")
const { FakeRedisServer } = await import("./fake-editor-agent-redis.js")
const { sessionStoreContract } = await import("./session-store-contract.js")
const { crewStoreContract } = await import("./crew-store-contract.js")
const { config } = await import("@/lib/config.js")

const featuresBefore = config.EDITOR_AGENT_FEATURES
afterEach(() => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
})

const NAMESPACE = namespaceFor("https://app.test.example")

function fakeEnv() {
  const clock = { now: 1_800_000_000_000 }
  const server = new FakeRedisServer(() => clock.now)
  return {
    server,
    clock,
    makeStore(opts: { broken?: boolean } = {}) {
      const client = server.client()
      const broken = new FakeRedisServer(() => clock.now)
      broken.broken = true
      return createSessionStore({ redis: async () => (opts.broken ? broken.client() : client), namespace: NAMESPACE, now: () => clock.now })
    },
    async dump() {
      return server.dump()
    },
    async ttl(key: string) {
      return server.ttlSeconds(key)
    },
    async poison(key: string) {
      server.run("hset", [key, "wrong", "type"])
    },
  }
}

describe("the editor agent session store (in-memory twin)", () => {
  sessionStoreContract(fakeEnv)
  crewStoreContract(fakeEnv)

  it("ending is idempotent and never touches the project claim", async () => {
    const env = fakeEnv()
    const store = env.makeStore()
    const created = await store.create({ userId: "00000000-0000-4000-8000-000000000001", appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: null })
    await store.pair({ tokenHash: sha256Hex(created.token), userId: "00000000-0000-4000-8000-000000000001", projectId: "00000000-0000-4000-8000-0000000000a1", editorReady: true })
    await store.end(created.sessionId, "disconnected_in_tab", "person")
    await store.end(created.sessionId, "closed_by_agent", "agent")
    await store.end(created.sessionId, "project_changed", "person")
    expect(rows.releaseProject).not.toHaveBeenCalled()
    expect(rows.claimProject).not.toHaveBeenCalled()
  })

  it("every key it writes is under the deployment's namespace", async () => {
    const env = fakeEnv()
    const store = env.makeStore()
    const created = await store.create({ userId: "00000000-0000-4000-8000-000000000001", appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: null })
    await store.pair({ tokenHash: sha256Hex(created.token), userId: "00000000-0000-4000-8000-000000000001", projectId: null, editorReady: false })
    await store.attachStream(created.sessionId, "s")
    await store.registerAdd(created.sessionId, "add_1", ["a"])
    expect(env.server.keys().length).toBeGreaterThan(3)
    for (const key of env.server.keys()) expect(key.startsWith(NAMESPACE), key).toBe(true)
  })

  it("ending publishes the end on the session's command channel", async () => {
    const env = fakeEnv()
    const store = env.makeStore()
    const created = await store.create({ userId: "00000000-0000-4000-8000-000000000001", appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: null })
    const listener = env.server.subscriber()
    const messages: string[] = []
    listener.on("message", ((_channel: string, message: string) => messages.push(message)) as never)
    await listener.subscribe(store.keys.commands(created.sessionId))
    await store.end(created.sessionId, "closed_by_agent", "agent")
    await store.end(created.sessionId, "closed_by_agent", "agent")
    await new Promise((r) => setTimeout(r, 0))
    expect(messages.map((m) => JSON.parse(m))).toEqual([{ type: "ended", reason: "closed_by_agent", by: "agent" }])
  })

  it("a crew change is published on its own channel, never on the command channel", async () => {
    const env = fakeEnv()
    const store = env.makeStore()
    const created = await store.create({ userId: "00000000-0000-4000-8000-000000000001", appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: null })
    const listener = env.server.subscriber()
    const heard: Array<[string, string]> = []
    listener.on("message", ((channel: string, message: string) => heard.push([channel, message])) as never)
    await listener.subscribe(store.keys.commands(created.sessionId), store.keys.crewChanges(created.sessionId))
    const crew = [{ agent: "researcher", name: "Researcher", color: "#0d9488", role: null, home: "lane.video" as const }]
    expect(await store.setCrew(created.sessionId, crew)).toEqual({ state: "set", receivers: 1 })
    await new Promise((r) => setTimeout(r, 0))
    expect(heard).toEqual([[store.keys.crewChanges(created.sessionId), "changed"]])
    // The announcement names nothing of the crew: each stream reads it again from the store.
    expect(heard.some(([, message]) => message.includes("Researcher"))).toBe(false)
    expect(store.keys.crewChanges(created.sessionId)).not.toBe(store.keys.commands(created.sessionId))
  })

  it("an ended session reads no crew, even where a process older than crews ended it and left the value", async () => {
    const env = fakeEnv()
    const store = env.makeStore()
    const created = await store.create({ userId: "00000000-0000-4000-8000-000000000001", appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: null })
    await store.setCrew(created.sessionId, [{ agent: "researcher", name: "Researcher", color: "#0d9488", role: null, home: "lane.video" }])
    // What an older process's end leaves: the session ended, the crew value still there.
    env.server.run("hset", [store.keys.session(created.sessionId), "state", "ended", "endedReason", "closed_by_agent", "endedBy", "agent"])
    expect(env.server.keys()).toContain(store.keys.crew(created.sessionId))
    expect(await store.crewOf(created.sessionId)).toEqual([])
    expect(await store.view((await store.load(created.sessionId))!)).not.toHaveProperty("crew")
  })

  it("a tab's run kinds are kept only where the deployment turns runs on: elsewhere they are kinds this server does not know", async () => {
    const ME = "00000000-0000-4000-8000-000000000001"
    const ALL = ["timeline", "apply", "undo", "add_media", "frames", "show", "run_quote", "run_start", "run_answer", "run_stop"]
    for (const [features, kept] of [
      [[], ["timeline", "apply", "undo", "add_media", "frames", "show"]],
      [["crew"], ["timeline", "apply", "undo", "add_media", "frames", "show"]],
      [["runs"], ALL],
    ] as const) {
      config.EDITOR_AGENT_FEATURES = [...features]
      const env = fakeEnv()
      const store = env.makeStore()
      const created = await store.create({ userId: ME, appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: null })
      await store.pair({ tokenHash: sha256Hex(created.token), userId: ME, projectId: null, editorReady: true, commandKinds: [...ALL, "teleport"] })
      expect((await store.load(created.sessionId))!.panelKinds, features.join()).toEqual(kept)
      // What was stored while runs were off is read as it was stored once they are on (a heartbeat says it again).
      config.EDITOR_AGENT_FEATURES = ["runs"]
      expect((await store.load(created.sessionId))!.panelKinds, features.join()).toEqual(kept)
      // Turned off again, kinds stored while they were on read as unknown.
      config.EDITOR_AGENT_FEATURES = []
      expect((await store.load(created.sessionId))!.panelKinds.some((kind) => kind.startsWith("run_")), features.join()).toBe(false)
    }
  })
})
