// Project reads and sessions on a version where the deployment has not turned them on (EDITOR_AGENT_FEATURES without
// `projects`, the default): neither project route exists, a session cannot be opened on a version, nothing a tab says
// of one is read or stored, and every answer an agent or a tab gets is what it was before they existed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const projects = vi.hoisted(() => ({ versionReads: 0 }))
vi.mock("@/ee/lib/editor-projects/rows.js", () => ({
  readProject: vi.fn(async (userId: string, id: string) => (id === "00000000-0000-4000-8000-0000000000a1" && userId === "00000000-0000-4000-8000-000000000001" ? { id, user_id: userId } : null)),
  readVersionRecord: vi.fn(async () => {
    projects.versionReads++
    return { number: 7 }
  }),
}))
vi.mock("@/ee/lib/editor-agent/tools-link.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/editor-agent/tools-link.js")>()
  return { ...real, toolsSiteBase: () => "https://tools.example.com" }
})

import { config } from "../../../lib/config.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalProjectsRoutes } from "../editor-agent-internal-projects.js"
import { ME, PROJECT, buildTestApp, jwt, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, heartbeatOf } from "./editor-agent-agent-kit.js"

const featuresBefore = config.EDITOR_AGENT_FEATURES
let open: TestApp | null = null
beforeEach(() => {
  config.EDITOR_AGENT_FEATURES = ["crew", "runs"]
  projects.versionReads = 0
})
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

/** The routes as the app registers them, reading the switch themselves (none is handed `projectsOn`). */
async function testApp(): Promise<TestApp> {
  const t = await buildTestApp(async (app, deps) => {
    await app.register(editorAgentRoutes, deps)
    await app.register(editorAgentInternalRoutes, deps)
    await app.register(editorAgentInternalProjectsRoutes)
  })
  open = t
  return t
}

const openSession = (t: TestApp, payload: Record<string, unknown>) =>
  agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Example App", grant: "edit", ...payload } })
const tokenOf = (link: string) => new URL(link).hash.replace(/^#agent=/, "")

describe("where project reads are off", () => {
  it("neither project route exists: every call finds no route", async () => {
    const t = await testApp()
    for (const url of ["/v1/editor-agent/internal/projects", `/v1/editor-agent/internal/projects/${PROJECT}`, `/v1/editor-agent/internal/projects/${PROJECT}?withFile=true`]) {
      expect((await agentInject(t, { method: "GET", url })).statusCode, url).toBe(404)
    }
  })

  it("a session cannot be opened on a version: refused as a field the route does not know, with no version looked up; one without is as before", async () => {
    const t = await testApp()
    const refused = await openSession(t, { projectId: PROJECT, version: 7 })
    expect([refused.statusCode, refused.json().error.code]).toEqual([400, "validation_error"])
    expect(projects.versionReads).toBe(0)
    const body = (await openSession(t, { projectId: PROJECT })).json()
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "grant", "link", "projectId", "sessionExpiresAt", "sessionId"])
    expect(body.link).toBe(`https://tools.example.com/video/editor?cut=${PROJECT}#agent=${tokenOf(body.link)}`)
  })

  it("what a tab says of a version is not read: the pairing, the rejoin and the heartbeat answer as before, nothing is stored, and the view names no version", async () => {
    const t = await testApp()
    const body = (await openSession(t, { projectId: PROJECT })).json()
    const paired = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: tokenOf(body.link), projectId: PROJECT, editorReady: true, versionOutcome: "restored" } })
    expect(paired.statusCode, paired.body).toBe(200)
    expect(Object.keys(paired.json()).sort()).toEqual(["agentName", "clientName", "crew", "crewOn", "expiresAt", "grant", "panelSecret", "rejoinToken", "sessionId"])
    const rejoined = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${body.sessionId}/rejoin`,
      headers: jwt(),
      payload: { rejoinToken: paired.json().rejoinToken, projectId: PROJECT, editorReady: true, versionOutcome: "kept_latest" },
    })
    expect(rejoined.statusCode, rejoined.body).toBe(200)
    expect(Object.keys(rejoined.json()).sort()).toEqual(["agentName", "clientName", "crew", "crewOn", "expiresAt", "grant", "panelSecret", "rejoinToken", "sessionId"])
    expect((await heartbeatOf(t, { sessionId: body.sessionId, panelSecret: rejoined.json().panelSecret })).json()).toEqual({ state: "tab_away" })
    expect(t.server.dump().join("\n")).not.toMatch(/version/i)
    const view = (await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${body.sessionId}` })).json()
    // The tab is away (no stream): the view as a session whose tab is away reads, runs on, with no version.
    expect(Object.keys(view).sort()).toEqual(["agentName", "clientName", "editorReady", "expiresAt", "grant", "lastSeenAt", "mediaAdds", "personRun", "projectId", "rejoinableUntil", "run", "sessionId", "state"])
  })

  it("turned off after it was on: a session opened on a version no longer names it, and its tab's pairing stores nothing", async () => {
    const t = await testApp()
    // Opened while on (the store keeps the version), then read with the switch off.
    const created = await t.store.create({ userId: ME, appId: "app-1", clientName: "Example App", agentName: null, grant: "edit", projectId: PROJECT, version: 7 })
    const paired = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token: created.token, projectId: PROJECT, editorReady: true, versionOutcome: "restored" } })
    expect(paired.statusCode, paired.body).toBe(200)
    expect((await t.store.load(created.sessionId))!.versionOutcome).toBeUndefined()
    const view = (await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${created.sessionId}` })).json()
    expect(Object.keys(view)).not.toContain("version")
  })
})
