// A session opened on a named version of a project (EDITOR_AGENT_FEATURES lists `projects`): the server only carries
// the version asked for and, later, what the person chose in their tab. It never restores anything, and an agent can
// never say what the person chose.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const projects = vi.hoisted(() => ({
  rows: new Map<string, { id: string; user_id: string }>(),
  versions: new Map<string, Set<number>>(),
  versionReads: 0,
}))
vi.mock("@/ee/lib/editor-projects/rows.js", () => ({
  readProject: vi.fn(async (userId: string, id: string) => {
    const row = projects.rows.get(id)
    return row && row.user_id === userId ? row : null
  }),
  readVersionRecord: vi.fn(async (projectId: string, number: number) => {
    projects.versionReads++
    return projects.versions.get(projectId)?.has(number) ? { number, label: "Manual edit", author: "you", kind: "full", base_number: null, content_hash: "h", size_bytes: 1, blob_key: "k" } : null
  }),
}))
vi.mock("@/ee/lib/editor-agent/tools-link.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/editor-agent/tools-link.js")>()
  return { ...real, toolsSiteBase: () => "https://tools.example.com" }
})

import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { ME, OTHER, PROJECT, buildTestApp, jwt, type TestApp } from "./editor-agent-test-app.js"
import { agentInject } from "./editor-agent-agent-kit.js"

const THEIRS = "00000000-0000-4000-8000-0000000000c3"

let open: TestApp | null = null
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})
beforeEach(() => {
  projects.rows = new Map([
    [PROJECT, { id: PROJECT, user_id: ME }],
    [THEIRS, { id: THEIRS, user_id: OTHER }],
  ])
  projects.versions = new Map([
    [PROJECT, new Set([1, 7])],
    [THEIRS, new Set([7])],
  ])
  projects.versionReads = 0
})

async function testApp(projectsOn = true): Promise<TestApp> {
  const t = await buildTestApp(async (app, deps) => {
    await app.register(editorAgentRoutes, { ...deps, projectsOn })
    await app.register(editorAgentInternalRoutes, { ...deps, projectsOn })
  })
  open = t
  return t
}

const openSession = (t: TestApp, payload: Record<string, unknown>) =>
  agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Example App", grant: "edit", ...payload } })
const tokenOf = (link: string) => new URL(link).hash.replace(/^#agent=/, "")
const viewOf = async (t: TestApp, sessionId: string) => (await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${sessionId}` })).json()
const pair = (t: TestApp, token: string, extra: Record<string, unknown> = {}) =>
  t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token, projectId: PROJECT, editorReady: true, ...extra } })
const rejoin = (t: TestApp, sessionId: string, rejoinToken: string, extra: Record<string, unknown> = {}) =>
  t.app.inject({ method: "POST", url: `/v1/editor-agent/sessions/${sessionId}/rejoin`, headers: jwt(), payload: { rejoinToken, projectId: PROJECT, editorReady: true, ...extra } })

describe("opening a session on a version", () => {
  it("names the version in the link's query (the token stays in the fragment) and in the answer; the view reads pending until a tab pairs", async () => {
    const t = await testApp()
    const res = await openSession(t, { projectId: PROJECT, version: 7 })
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json()
    expect(body.version).toBe(7)
    const link = new URL(body.link)
    expect([...link.searchParams.entries()]).toEqual([["cut", PROJECT], ["v", "7"]])
    expect(link.href.split("#")[0]).not.toContain(tokenOf(body.link))
    expect((await viewOf(t, body.sessionId)).version).toEqual({ asked: 7, outcome: "pending" })
  })

  it("a version the project does not have answers version_not_found; another account's project answers project_not_found before any version is looked at", async () => {
    const t = await testApp()
    const missing = await openSession(t, { projectId: PROJECT, version: 3 })
    expect([missing.statusCode, missing.json().error.code]).toEqual([404, "version_not_found"])
    projects.versionReads = 0
    const theirs = await openSession(t, { projectId: THEIRS, version: 7 })
    expect([theirs.statusCode, theirs.json().error.code]).toEqual([404, "project_not_found"])
    expect(projects.versionReads).toBe(0)
  })

  it("a version needs a project, and is a whole number from 1", async () => {
    const t = await testApp()
    for (const payload of [{ version: 7 }, { projectId: PROJECT, version: 0 }, { projectId: PROJECT, version: 1.5 }, { projectId: PROJECT, version: "7" }]) {
      const res = await openSession(t, payload)
      expect([res.statusCode, res.json().error.code], JSON.stringify(payload)).toEqual([400, "validation_error"])
    }
  })

  it("a session opened on no version is as before: no v in its link, no version in its answer or its view", async () => {
    const t = await testApp()
    const body = (await openSession(t, { projectId: PROJECT })).json()
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "grant", "link", "projectId", "sessionExpiresAt", "sessionId"])
    expect(new URL(body.link).searchParams.has("v")).toBe(false)
    expect(Object.keys(await viewOf(t, body.sessionId))).not.toContain("version")
  })

  it("an agent cannot say what the person chose: the create route refuses it as a field it does not know", async () => {
    const t = await testApp()
    const res = await openSession(t, { projectId: PROJECT, version: 7, versionOutcome: "restored" })
    expect([res.statusCode, res.json().error.code]).toEqual([400, "validation_error"])
  })
})

describe("what the person chose", () => {
  it("the pairing says it and it is stored once: a rejoin saying otherwise changes nothing, and the pairing's answer is as before", async () => {
    const t = await testApp()
    const body = (await openSession(t, { projectId: PROJECT, version: 7 })).json()
    const paired = await pair(t, tokenOf(body.link), { versionOutcome: "restored", version: 7 })
    expect(paired.statusCode, paired.body).toBe(200)
    expect(Object.keys(paired.json()).sort()).toEqual(["agentName", "clientName", "crew", "expiresAt", "grant", "panelSecret", "rejoinToken", "sessionId"])
    expect((await viewOf(t, body.sessionId)).version).toEqual({ asked: 7, outcome: "restored" })
    const rejoined = await rejoin(t, body.sessionId, paired.json().rejoinToken, { versionOutcome: "kept_latest", version: 7 })
    expect(rejoined.statusCode, rejoined.body).toBe(200)
    expect((await viewOf(t, body.sessionId)).version).toEqual({ asked: 7, outcome: "restored" })
  })

  it("a tab that pairs without saying reads unknown (a page older than version links opens the latest), and stays unknown: no rejoin can change it", async () => {
    const t = await testApp()
    const body = (await openSession(t, { projectId: PROJECT, version: 1 })).json()
    const paired = await pair(t, tokenOf(body.link))
    expect((await viewOf(t, body.sessionId)).version).toEqual({ asked: 1, outcome: "unknown" })
    const rejoined = await rejoin(t, body.sessionId, paired.json().rejoinToken, { versionOutcome: "restored", version: 1 })
    expect(rejoined.statusCode, rejoined.body).toBe(200)
    expect((await viewOf(t, body.sessionId)).version).toEqual({ asked: 1, outcome: "unknown" })
  })

  it("a refused restore says why, from a closed list and only with not_restored", async () => {
    const t = await testApp()
    const cases: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ versionOutcome: "not_restored", versionReason: "storage_full", version: 7 }, { asked: 7, outcome: "not_restored", reason: "storage_full" }],
      [{ versionOutcome: "not_restored", versionReason: "held_elsewhere", version: 7 }, { asked: 7, outcome: "not_restored", reason: "held_elsewhere" }],
      [{ versionOutcome: "not_restored", versionReason: "the disk is on fire", version: 7 }, { asked: 7, outcome: "not_restored" }],
      [{ versionOutcome: "restored", versionReason: "failed", version: 7 }, { asked: 7, outcome: "restored" }],
      // The outcome is tied to the version the page asked about: another one, or none, is not this session's.
      [{ versionOutcome: "restored", version: 6 }, { asked: 7, outcome: "unknown" }],
      [{ versionOutcome: "restored" }, { asked: 7, outcome: "unknown" }],
      [{ versionOutcome: "restored", version: "7" }, { asked: 7, outcome: "unknown" }],
    ]
    for (const [said, shown] of cases) {
      const created = (await openSession(t, { projectId: PROJECT, version: 7 })).json()
      const paired = await pair(t, tokenOf(created.link), said)
      expect(paired.statusCode, JSON.stringify(said)).toBe(200)
      expect((await viewOf(t, created.sessionId)).version, JSON.stringify(said)).toEqual(shown)
      await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${created.sessionId}/close`, payload: {} })
    }
  })

  it("an outcome the server does not know never fails a pairing, and is not stored", async () => {
    const t = await testApp()
    const body = (await openSession(t, { projectId: PROJECT, version: 7 })).json()
    for (const odd of ["maybe", 7, { a: 1 }]) {
      const created = (await openSession(t, { projectId: PROJECT, version: 7 })).json()
      const paired = await pair(t, tokenOf(created.link), { versionOutcome: odd, version: 7 })
      expect(paired.statusCode, JSON.stringify(odd)).toBe(200)
      expect((await viewOf(t, created.sessionId)).version).toEqual({ asked: 7, outcome: "unknown" })
    }
    expect(body.version).toBe(7)
  })

  it("a session opened on no version stores nothing a pairing says of one", async () => {
    const t = await testApp()
    const body = (await openSession(t, { projectId: PROJECT })).json()
    const paired = await pair(t, tokenOf(body.link), { versionOutcome: "restored", version: 7 })
    expect(paired.statusCode).toBe(200)
    expect(Object.keys(await viewOf(t, body.sessionId))).not.toContain("version")
    expect(t.server.dump().join("\n")).not.toContain("versionOutcome")
  })

  it("a pairing refused for another account stores nothing it says", async () => {
    const t = await testApp()
    const body = (await openSession(t, { projectId: PROJECT, version: 7 })).json()
    const refused = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(OTHER), payload: { token: tokenOf(body.link), projectId: PROJECT, editorReady: true, versionOutcome: "restored", version: 7 } })
    expect(refused.json().error.code).toBe("wrong_account")
    expect((await viewOf(t, body.sessionId)).version).toEqual({ asked: 7, outcome: "pending" })
    await pair(t, tokenOf(body.link), { versionOutcome: "kept_latest", version: 7 })
    expect((await viewOf(t, body.sessionId)).version).toEqual({ asked: 7, outcome: "kept_latest" })
  })
})
