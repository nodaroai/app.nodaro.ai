// The agent's side of an editor agent session: only the MCP hop reaches it, and every call is answered or refused with its next step.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const projects = vi.hoisted(() => ({
  rows: new Map<string, { id: string; user_id: string }>(),
  missingTable: false,
  claims: [] as string[],
}))
vi.mock("@/ee/lib/editor-projects/rows.js", () => ({
  readProject: vi.fn(async (userId: string, id: string) => {
    if (projects.missingTable) throw Object.assign(new Error("relation does not exist"), { code: "42P01" })
    const row = projects.rows.get(id)
    return row && row.user_id === userId ? row : null
  }),
  claimProject: vi.fn(async () => (projects.claims.push("claim"), true)),
  releaseProject: vi.fn(async () => (projects.claims.push("release"), true)),
}))
const tools = vi.hoisted(() => ({ base: "https://tools.example.com" as string | null }))
vi.mock("@/ee/lib/editor-agent/tools-link.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/editor-agent/tools-link.js")>()
  return { ...real, toolsSiteBase: () => tools.base }
})

import { MCP_AUTH_KIND_HEADER } from "../../../lib/mcp-caller-auth.js"
import { FRAME_BUDGET_PER_HOUR } from "../../lib/editor-agent/keys.js"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { ME, OTHER, buildTestApp, jwt, type TestApp } from "./editor-agent-test-app.js"

const PROJECT = "00000000-0000-4000-8000-0000000000a1"

let open: TestApp | null = null
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
  vi.unstubAllEnvs()
})
beforeEach(() => {
  // This deployment's own storage: the only host media are added from.
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
  vi.stubEnv("R2_PUBLIC_FALLBACK_DOMAIN", "")
  projects.rows = new Map([[PROJECT, { id: PROJECT, user_id: ME }]])
  projects.missingTable = false
  projects.claims = []
  tools.base = "https://tools.example.com"
})

const JPEG = (() => {
  const bytes = Buffer.alloc(48, 1)
  bytes[0] = 0xff
  bytes[1] = 0xd8
  bytes[2] = 0xff
  return bytes.toString("base64")
})()

/** The routes of both sides; frames are "stored" in memory. */
async function testApp(): Promise<TestApp & { stored: string[] }> {
  const stored: string[] = []
  const t = await buildTestApp(async (app, deps) => {
    const frames = async (input: { sessionId: string; commandId: string; images: { frames: string[]; sheet?: string } }) => {
      const urls = input.images.frames.map((_, n) => `https://cdn.example.com/editor-frames-tmp/${input.sessionId}/${input.commandId}/${n}.jpg`)
      stored.push(...urls)
      return {
        urls,
        ...(input.images.sheet ? { sheetUrl: `https://cdn.example.com/editor-frames-tmp/${input.sessionId}/${input.commandId}/sheet.jpg` } : {}),
        expiresAt: 1_800_000_000_000,
        image: { mimeType: "image/jpeg" as const, data: input.images.sheet ?? input.images.frames[0]! },
      }
    }
    await app.register(editorAgentRoutes, { ...deps, frames })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay: deps.relay })
  })
  open = t
  return { ...t, stored }
}

/** The MCP hop, acting for `userId`, for an MCP session opened with `credential` (an OAuth app's token by default). */
const mcp = (userId = ME, credential: string | null = "app_token") => ({
  "x-test-user": userId,
  "x-test-kind": "internal",
  "x-internal-import-via": "mcp",
  ...(credential === null ? {} : { [MCP_AUTH_KIND_HEADER]: credential }),
})

async function openSession(t: TestApp, body: Record<string, unknown> = { projectId: PROJECT, clientName: "Claude", agentName: "cutter", grant: "edit" }) {
  const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: mcp(), payload: body })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as { sessionId: string; link: string; expiresAt: number; sessionExpiresAt: number; projectId: string | null; grant: string }
}

/** Opens a session, pairs a tab with it and attaches its stream (driven straight through the relay). */
async function connected(t: TestApp, grant: "read" | "edit" = "edit", editorReady = true) {
  const opened = await openSession(t, { projectId: PROJECT, clientName: "Claude", grant })
  const token = new URL(opened.link).hash.slice("#agent=".length)
  const pair = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token, projectId: PROJECT, editorReady } })
  expect(pair.statusCode).toBe(200)
  const { panelSecret } = pair.json() as { panelSecret: string }
  const commands: Array<{ commandId: string; kind: string; args: Record<string, unknown> }> = []
  const detach = await t.relay.attach(opened.sessionId, "stream-1", { onCommand: (c) => commands.push(c), onEnded: () => undefined, onSuperseded: () => undefined })
  if (!detach) throw new Error("the stream did not attach")
  return { sessionId: opened.sessionId, panelSecret, commands, detach }
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error("timed out waiting")
}

/** Sends a command as the agent and answers it as the tab with `answer`. */
async function roundTrip(t: TestApp, s: Awaited<ReturnType<typeof connected>>, kind: string, args: Record<string, unknown>, answer: Record<string, unknown>) {
  const before = s.commands.length
  const call = t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, headers: mcp(), payload: { kind, args } })
  await until(() => s.commands.length > before)
  const command = s.commands.at(-1)!
  const panelAnswer = await t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${s.sessionId}/replies`,
    headers: { ...jwt(), "x-editor-panel": s.panelSecret },
    payload: { commandId: command.commandId, ...answer },
  })
  return { command, panelAnswer, res: await call }
}

describe("editor agent internal routes", () => {
  it("a request that is not the MCP hop gets 404", async () => {
    const t = await testApp()
    const { sessionId } = await openSession(t)
    const routes = [
      { method: "POST" as const, url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Claude", grant: "read" } },
      { method: "GET" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}` },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/close`, payload: {} },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/commands`, payload: { kind: "timeline", args: {} } },
    ]
    const callers = [jwt(), { "x-test-user": ME, "x-test-kind": "api_token" }, { "x-test-user": ME, "x-test-kind": "app_token" }, { "x-test-user": ME, "x-test-kind": "internal" }]
    for (const headers of callers) {
      for (const route of routes) {
        const res = await t.app.inject({ ...route, headers })
        expect(res.statusCode, `${JSON.stringify(headers)} ${route.method} ${route.url}`).toBe(404)
      }
    }
    expect((await t.store.load(sessionId))?.state).toBe("waiting")
  })

  it("an MCP session opened with an API key is refused; one with no credential named is not found; a sign-in or an app's token may", async () => {
    const t = await testApp()
    const { sessionId } = await openSession(t)
    const routes = [
      { method: "POST" as const, url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Claude", grant: "read" } },
      { method: "GET" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}` },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/close`, payload: {} },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/commands`, payload: { kind: "timeline", args: {} } },
    ]
    for (const credential of ["api_token", "billing_key"]) {
      for (const route of routes) {
        const res = await t.app.inject({ ...route, headers: mcp(ME, credential) })
        expect(res.statusCode, `${credential} ${route.url}`).toBe(403)
        expect(res.json()).toMatchObject({ error: { code: "personal_key_refused", recovery: expect.stringContaining("sign-in (OAuth)") } })
      }
    }
    for (const credential of [null, "unknown", "internal", "", "APP_TOKEN"]) {
      for (const route of routes) {
        const res = await t.app.inject({ ...route, headers: mcp(ME, credential) })
        expect(res.statusCode, `${String(credential)} ${route.url}`).toBe(404)
      }
    }
    // Nothing of the session moved.
    expect((await t.store.load(sessionId))?.state).toBe("waiting")
    for (const credential of ["jwt", "app_token"]) {
      const res = await t.app.inject({ method: "GET", url: `/v1/editor-agent/internal/sessions/${sessionId}`, headers: mcp(ME, credential) })
      expect(res.statusCode, credential).toBe(200)
    }
  })

  it("a refused caller never reaches the rate limiter, so it cannot spend the agent's budget", async () => {
    const t = await testApp()
    for (let i = 0; i < 35; i++) {
      const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: jwt(), payload: { clientName: "Claude", grant: "read" } })
      expect(res.statusCode).toBe(404)
      const key = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: mcp(ME, "api_token"), payload: { clientName: "Claude", grant: "read" } })
      expect(key.statusCode).toBe(403)
    }
    const agent = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: mcp(), payload: { clientName: "Claude", grant: "read" } })
    expect(agent.statusCode).toBe(200)
  })

  it("opens a session with a link to the tools site's editor, for the caller's own project", async () => {
    const t = await testApp()
    const opened = await openSession(t)
    expect(opened).toMatchObject({ sessionId: expect.stringMatching(/^eas_[0-9a-f]{32}$/), projectId: PROJECT, grant: "edit" })
    expect(opened.link).toMatch(new RegExp(`^https://tools\\.example\\.com/video/editor\\?cut=${PROJECT}#agent=[A-Za-z0-9_-]{43}$`))
    expect(opened.sessionExpiresAt).toBeGreaterThan(opened.expiresAt)

    const without = await openSession(t, { clientName: "Claude", grant: "read" })
    expect(without.projectId).toBeNull()
    expect(without.link).toMatch(/^https:\/\/tools\.example\.com\/video\/editor#agent=/)

    for (const projectId of ["00000000-0000-4000-8000-0000000000ff", "not-a-uuid"]) {
      const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: mcp(), payload: { projectId, clientName: "Claude", grant: "edit" } })
      expect(res.statusCode).toBe(404)
      expect(res.json()).toMatchObject({ error: { code: "project_not_found", recovery: expect.any(String) } })
    }
    const someoneElses = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: mcp(OTHER), payload: { projectId: PROJECT, clientName: "Claude", grant: "edit" } })
    expect(someoneElses.statusCode).toBe(404)
  })

  it("is not available without the project tables or a tools site", async () => {
    const t = await testApp()
    projects.missingTable = true
    const noTable = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: mcp(), payload: { projectId: PROJECT, clientName: "Claude", grant: "edit" } })
    expect(noTable.statusCode).toBe(503)
    expect(noTable.json()).toMatchObject({ error: { code: "not_available" } })
    tools.base = null
    const noSite = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: mcp(), payload: { clientName: "Claude", grant: "edit" } })
    expect(noSite.statusCode).toBe(503)
    expect(noSite.json()).toMatchObject({ error: { code: "not_available" } })
  })

  it("a malformed body, or a userId in it, is a 400", async () => {
    const t = await testApp()
    for (const payload of [
      { clientName: "", grant: "edit" },
      { clientName: "Claude", grant: "admin" },
      { clientName: "Claude", grant: "edit", extra: 1 },
      { clientName: "Claude", grant: "edit", userId: OTHER },
    ]) {
      const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: mcp(), payload })
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "validation_error" } })
    }
  })

  it("another account's session reads as not found", async () => {
    const t = await testApp()
    const { sessionId } = await openSession(t)
    for (const route of [
      { method: "GET" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}` },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/close`, payload: {} },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/commands`, payload: { kind: "timeline", args: {} } },
    ]) {
      const res = await t.app.inject({ ...route, headers: mcp(OTHER) })
      expect(res.statusCode, route.url).toBe(404)
      expect(res.json()).toMatchObject({ error: { code: "session_not_found" } })
    }
    const mine = await t.app.inject({ method: "GET", url: `/v1/editor-agent/internal/sessions/${sessionId}`, headers: mcp() })
    expect(mine.statusCode).toBe(200)
    expect(mine.json()).toMatchObject({ sessionId, state: "waiting_for_tab", clientName: "Claude", agentName: "cutter", grant: "edit", projectId: PROJECT, mediaAdds: [] })
  })

  it("close ends the session without releasing the project claim, and closing again says so", async () => {
    const t = await testApp()
    const s = await connected(t)
    const closed = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/close`, headers: mcp(), payload: {} })
    expect(closed.statusCode).toBe(200)
    expect(closed.json()).toEqual({ closed: true, alreadyEnded: false })
    expect(await t.store.load(s.sessionId)).toMatchObject({ state: "ended", endedReason: "closed_by_agent", endedBy: "agent" })
    expect(projects.claims).toEqual([])
    const again = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/close`, headers: mcp() })
    expect(again.json()).toEqual({ closed: true, alreadyEnded: true })
    const command = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, headers: mcp(), payload: { kind: "timeline", args: {} } })
    expect(command.statusCode).toBe(410)
    expect(command.json()).toMatchObject({ error: { code: "session_ended", details: { reason: "closed_by_agent", by: "agent" } } })
    await s.detach()
  })

  it("a command before pairing, an edit on a read session, and an editor too old are refused with their next step", async () => {
    const t = await testApp()
    const { sessionId } = await openSession(t)
    const early = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${sessionId}/commands`, headers: mcp(), payload: { kind: "timeline", args: {} } })
    expect(early.statusCode).toBe(409)
    expect(early.json()).toMatchObject({ error: { code: "not_paired_yet", recovery: expect.stringContaining("get_editor_session") } })

    const reader = await connected(t, "read")
    const edit = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/internal/sessions/${reader.sessionId}/commands`,
      headers: mcp(),
      payload: { kind: "undo", args: {} },
    })
    expect(edit.statusCode).toBe(403)
    expect(edit.json()).toMatchObject({ error: { code: "read_only_session" } })
    expect(reader.commands).toEqual([])
    await reader.detach()

    const old = await connected(t, "edit", false)
    const tooOld = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${old.sessionId}/commands`, headers: mcp(), payload: { kind: "timeline", args: {} } })
    expect(tooOld.statusCode).toBe(409)
    expect(tooOld.json()).toMatchObject({ error: { code: "editor_too_old" } })
    await old.detach()
  })

  it("an edit carries a server-made batch id, and the tab's refusal reaches the agent in the tab's words", async () => {
    const t = await testApp()
    const s = await connected(t)
    const ok = await roundTrip(t, s, "apply", { label: "Trim intro", ops: [{ op: "trimItem", id: "i1" }] }, { ok: true, result: { revision: 4 } })
    expect(ok.command.args).toEqual({ label: "Trim intro", agent: "agent", ops: [{ op: "trimItem", id: "i1" }], batchId: expect.stringMatching(/^b_[0-9a-f-]{36}$/) })
    expect(ok.res.statusCode).toBe(200)
    expect(ok.res.json()).toEqual({ result: { revision: 4 }, batchId: ok.command.args.batchId })

    const refused = await roundTrip(t, s, "apply", { label: "Again", ops: [{ op: "trimItem" }], expectRevision: 3 }, {
      ok: false,
      error: { code: "revision_changed", message: "Revision 3 is gone (now 4).", details: { revision: 4 } },
    })
    expect(refused.res.statusCode).toBe(409)
    expect(refused.res.json()).toMatchObject({ error: { code: "revision_changed", details: { revision: 4 } } })

    // A code the tab may not use becomes editor_error.
    const forged = await roundTrip(t, s, "timeline", {}, { ok: false, error: { code: "session_not_found", message: "no" } })
    expect(forged.res.statusCode).toBe(422)
    expect(forged.res.json()).toMatchObject({ error: { code: "editor_error" } })
    await s.detach()
  })

  it("add media registers the request the tab reports on", async () => {
    const t = await testApp()
    const s = await connected(t)
    const items = [{ assetId: "asset-1", url: "https://cdn.example.com/videos/a.mp4", name: "a.mp4", mime: "video/mp4" }]
    const { command, res } = await roundTrip(t, s, "add_media", { items, place: { atSeconds: 2 } }, { ok: true, result: { placed: true } })
    const requestId = command.args.requestId as string
    expect(requestId).toMatch(/^add_[0-9a-f-]{36}$/)
    expect(command.args).toMatchObject({ items, place: { atSeconds: 2 }, label: "Add media", agent: "agent" })
    expect(res.json()).toEqual({ result: { placed: true }, requestId })
    const view = await t.app.inject({ method: "GET", url: `/v1/editor-agent/internal/sessions/${s.sessionId}`, headers: mcp() })
    // The tab has not reported on it yet: requested, until it does.
    expect(view.json()).toMatchObject({ mediaAdds: [{ requestId, items: [{ assetId: "asset-1", state: "requested" }] }] })
    await s.detach()
  })

  it("a frames command answers addresses and the sheet's bytes", async () => {
    const t = await testApp()
    const s = await connected(t)
    const { command, panelAnswer, res } = await roundTrip(t, s, "frames", { seconds: [1, 2.5] }, {
      ok: true,
      result: { revision: 7, frames: [{ seconds: 1, frame: 30 }, { seconds: 2.5, frame: 75 }] },
      images: { frames: [JPEG, JPEG], sheet: JPEG },
    })
    expect(command.args).toEqual({ seconds: [1, 2.5], width: 640, sheet: true })
    expect(panelAnswer.statusCode).toBe(204)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      result: {
        revision: 7,
        frames: [{ seconds: 1, frame: 30 }, { seconds: 2.5, frame: 75 }],
        urls: t.stored,
        sheetUrl: `https://cdn.example.com/editor-frames-tmp/${s.sessionId}/${command.commandId}/sheet.jpg`,
        expiresAt: 1_800_000_000_000,
        image: { mimeType: "image/jpeg", data: JPEG },
      },
    })
    await s.detach()
  })

  it("frames the server cannot take are refused to the agent and to the panel", async () => {
    const t = await testApp()
    const s = await connected(t)
    const { panelAnswer, res } = await roundTrip(t, s, "frames", { seconds: [1] }, { ok: true, result: { revision: 1 } })
    expect(panelAnswer.statusCode).toBe(422)
    expect(panelAnswer.json()).toMatchObject({ error: { code: "frames_refused" } })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({ error: { code: "frames_refused", recovery: expect.any(String) } })
    await s.detach()
  })

  it("while the tab is reloading (or gone) a command fails at once, saying when the session ends and what to do", async () => {
    const t = await testApp()
    const s = await connected(t)
    // The page reloads: its stream closes, and it has not rejoined yet.
    await s.detach()
    const record = (await t.store.load(s.sessionId))!
    const started = Date.now()
    const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, headers: mcp(), payload: { kind: "apply", args: { label: "x", ops: [{ op: "a" }] } } })
    // Far inside the command's own budget: it never waited for the tab.
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(res.statusCode).toBe(409)
    const rejoinableUntil = (record.lastSeenAt ?? 0) + 180_000
    expect(res.json()).toMatchObject({
      error: {
        code: "tab_not_connected",
        message: expect.stringContaining(new Date(rejoinableUntil).toISOString()),
        recovery: expect.stringMatching(/reloaded tab rejoins by itself.*new link/),
        details: { rejoinableUntil },
      },
    })
    const view = await t.app.inject({ method: "GET", url: `/v1/editor-agent/internal/sessions/${s.sessionId}`, headers: mcp() })
    expect(view.json()).toMatchObject({ state: "tab_away", rejoinableUntil })
  })

  it("once the grace window is over, a command and the tab's heartbeat both hear the session ended (tab_closed), with a new link as the way on", async () => {
    const t = await testApp()
    const s = await connected(t)
    await s.detach()
    t.advance(180_000)
    const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, headers: mcp(), payload: { kind: "timeline", args: {} } })
    expect(res.statusCode).toBe(410)
    expect(res.json()).toMatchObject({
      error: {
        code: "session_ended",
        message: expect.stringContaining("tab_closed"),
        recovery: expect.stringContaining("open_editor_session"),
        details: { reason: "tab_closed", by: "system" },
      },
    })
    const beat = await t.app.inject({
      method: "POST",
      url: `/v1/editor-agent/sessions/${s.sessionId}/heartbeat`,
      headers: { ...jwt(), "x-editor-panel": s.panelSecret },
      payload: { projectId: PROJECT },
    })
    expect(beat.statusCode).toBe(410)
    expect(beat.json()).toMatchObject({ reason: "tab_closed", error: { code: "session_ended" } })
  })

  it("a command's arguments are checked per kind", async () => {
    const t = await testApp()
    const s = await connected(t)
    for (const payload of [
      { kind: "frames", args: { seconds: [] } },
      { kind: "frames", args: { seconds: [1], width: 300 } },
      { kind: "apply", args: { label: "x", ops: [] } },
      { kind: "apply", args: { label: "x", ops: [{ op: "a" }], batchId: "b_mine" } },
      { kind: "add_media", args: { items: [{ assetId: "a", url: "https://cdn.example.com/a.txt", name: "a", mime: "text/plain" }] } },
      // Only a file of this deployment's own storage, over https.
      ...[
        "http://cdn.example.com/videos/a.mp4",
        "https://elsewhere.example/videos/a.mp4",
        "https://cdn.example.com.elsewhere.example/videos/a.mp4",
        "https://someone@cdn.example.com/videos/a.mp4",
        "https://cdn.example.com/cdn-cgi/image/width=9/https://elsewhere.example/a.mp4",
        "https://cdn.example.com\\videos/a.mp4",
        "javascript:alert(1)",
      ].map((url) => ({ kind: "add_media", args: { items: [{ assetId: "a", url, name: "a.mp4", mime: "video/mp4" }] } })),
      // What the person reads in the panel: printable characters only.
      { kind: "apply", args: { label: "Trim \u202Eecnalab", ops: [{ op: "a" }] } },
      { kind: "apply", args: { label: "Line\nbreak", ops: [{ op: "a" }] } },
      { kind: "add_media", args: { items: [{ assetId: "a", url: "https://cdn.example.com/videos/a.mp4", name: "a.mp4", mime: "video/mp4" }], label: "\u200Fhidden" } },
      { kind: "undo", args: { agent: "Not An Id" } },
      { kind: "launch", args: {} },
    ]) {
      const res = await t.app.inject({ method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, headers: mcp(), payload })
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
    }
    expect(s.commands).toEqual([])
    await s.detach()
  })
  it("frames come out of the account's hourly budget; frames never asked of a tab are given back", async () => {
    const t = await testApp()
    const s = await connected(t)
    const commands = `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`
    expect(await t.store.reserveFrames(ME, FRAME_BUDGET_PER_HOUR - 2)).toMatchObject({ ok: true })
    // Two frames and their sheet are three: one more than is left.
    const over = await t.app.inject({ method: "POST", url: commands, headers: mcp(), payload: { kind: "frames", args: { seconds: [1, 2] } } })
    expect(over.statusCode).toBe(429)
    const nextHour = (Math.floor(Date.now() / 3_600_000) + 1) * 3_600_000
    expect(over.json()).toMatchObject({
      error: { code: "frames_budget_exhausted", details: { limit: FRAME_BUDGET_PER_HOUR, retryAt: nextHour }, recovery: expect.stringContaining(new Date(nextHour).toISOString()) },
    })
    expect(s.commands).toEqual([])
    // One frame without a sheet fits.
    const one = await roundTrip(t, s, "frames", { seconds: [1], sheet: false }, { ok: true, result: { revision: 1, frames: [{ seconds: 1, frame: 30 }] }, images: { frames: [JPEG] } })
    expect(one.res.statusCode).toBe(200)
    // With no tab connected the frame is never asked for, and is given back.
    await s.detach()
    const away = await t.app.inject({ method: "POST", url: commands, headers: mcp(), payload: { kind: "frames", args: { seconds: [1] } } })
    expect(away.statusCode).toBe(409)
    expect(away.json()).toMatchObject({ error: { code: "tab_not_connected" } })
    expect(await t.store.reserveFrames(ME, 1)).toMatchObject({ ok: true })
    expect(await t.store.reserveFrames(ME, 1)).toMatchObject({ ok: false })
  })

  it("frames are asked for at most 10 times a minute per account; other commands are not held to it", async () => {
    const t = await testApp()
    const s = await connected(t)
    await s.detach()
    const commands = `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`
    for (let i = 0; i < 10; i++) {
      const res = await t.app.inject({ method: "POST", url: commands, headers: mcp(), payload: { kind: "frames", args: { seconds: [i] } } })
      expect(res.json(), `ask ${i}`).toMatchObject({ error: { code: "tab_not_connected" } })
    }
    const eleventh = await t.app.inject({ method: "POST", url: commands, headers: mcp(), payload: { kind: "frames", args: { seconds: [1] } } })
    expect(eleventh.statusCode).toBe(429)
    expect(eleventh.json()).toMatchObject({ error: { code: "frames_rate_limited", recovery: expect.any(String) } })
    const timeline = await t.app.inject({ method: "POST", url: commands, headers: mcp(), payload: { kind: "timeline", args: {} } })
    expect(timeline.json()).toMatchObject({ error: { code: "tab_not_connected" } })
    // The refused ask took no frames: only the ten asks given back left the hour untouched.
    expect(await t.store.reserveFrames(ME, FRAME_BUDGET_PER_HOUR)).toMatchObject({ ok: true })
  })
})
