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
/** How the in-memory frame store fails, when it does: storing only `stored` images, then throwing. */
const framing = vi.hoisted(() => ({ failAfter: null as number | null, blocked: false, sendFails: false }))
vi.mock("@/ee/lib/editor-agent/tools-link.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/editor-agent/tools-link.js")>()
  return { ...real, toolsSiteBase: () => tools.base }
})

import { withJobSubmissionContext } from "../../../lib/job-submission-context.js"
import { MCP_APP_HEADER, MCP_AUTH_KIND_HEADER } from "../../../lib/mcp-caller-auth.js"
import { EditorAgentRefusal, EditorAgentStoreError, refusalOf } from "../../lib/editor-agent/errors.js"
import { FramesNotStoredError } from "../../lib/editor-agent/frames-store.js"
import { FRAME_BUDGET_PER_HOUR, newBatchId } from "../../lib/editor-agent/keys.js"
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
  framing.failAfter = null
  framing.blocked = false
  framing.sendFails = false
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
      if (framing.blocked) throw new EditorAgentRefusal("upload_blocked", { policyMessage: "Not here." })
      if (framing.failAfter !== null) throw new FramesNotStoredError(framing.failAfter, new Error("storage down"))
      const urls = input.images.frames.map((_, n) => `https://cdn.example.com/editor-frames-tmp/${input.sessionId}/${input.commandId}/${n}.jpg`)
      stored.push(...urls)
      return {
        urls,
        ...(input.images.sheet ? { sheetUrl: `https://cdn.example.com/editor-frames-tmp/${input.sessionId}/${input.commandId}/sheet.jpg` } : {}),
        expiresAt: 1_800_000_000_000,
        // As the real store: the sheet, else the one frame; none for several frames without a sheet.
        ...(input.images.sheet || input.images.frames.length === 1
          ? { image: { mimeType: "image/jpeg" as const, data: input.images.sheet ?? input.images.frames[0]! } }
          : {}),
      }
    }
    await app.register(editorAgentRoutes, { ...deps, frames })
    // The agent's relay, which can be made to fail before it publishes anything (its store did not answer).
    const relay = {
      ...deps.relay,
      send: (...args: Parameters<typeof deps.relay.send>) =>
        framing.sendFails ? Promise.reject(new EditorAgentStoreError(new Error("store down"))) : deps.relay.send(...args),
    }
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay })
  })
  open = t
  return { ...t, stored }
}

/** The MCP hop's headers, acting for `userId`, for an MCP session opened with `credential` through OAuth app `app` (null: not named). */
const mcp = (userId = ME, credential: string | null = "app_token", app: string | null = "app-1") => ({
  "x-test-user": userId,
  "x-test-kind": "internal",
  "x-internal-import-via": "mcp",
  ...(credential === null ? {} : { [MCP_AUTH_KIND_HEADER]: credential }),
  ...(app === null ? {} : { [MCP_APP_HEADER]: app }),
})

/** Both editor scopes: what a connection granted the editor holds. */
const EDITOR_SCOPES = ["workflows:read", "editor:read", "editor:write"] as const

interface Who {
  userId?: string
  credential?: string | null
  app?: string | null
  /** The MCP session's grant, carried into the request as `mcpInject` carries it; "none" carries no grant at all. */
  scopes?: readonly string[] | null | "none"
}

/** One request of the MCP hop: its headers, and the grant of the MCP session behind it. */
function agentInject(t: TestApp, request: { method: "GET" | "POST"; url: string; payload?: unknown }, who: Who = {}) {
  const userId = who.userId ?? ME
  const scopes = who.scopes === undefined ? EDITOR_SCOPES : who.scopes
  const send = () =>
    t.app.inject({
      ...request,
      payload: request.payload as never,
      headers: mcp(userId, who.credential === undefined ? "app_token" : who.credential, who.app === undefined ? "app-1" : who.app),
    })
  if (scopes === "none") return send()
  return withJobSubmissionContext({ userId, method: request.method, url: request.url, grant: scopes }, send)
}

/** A batch id as the server makes them. */
const BATCH = newBatchId()

/** How many more frame images the account may reserve this hour (and reserves them all). */
async function framesLeft(t: TestApp): Promise<number> {
  for (let n = FRAME_BUDGET_PER_HOUR; n > 0; n--) if ((await t.store.reserveFrames(ME, n)).ok) return n
  return 0
}

async function openSession(t: TestApp, body: Record<string, unknown> = { projectId: PROJECT, clientName: "Claude", agentName: "cutter", grant: "edit" }) {
  const res = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: body })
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
function roundTrip(t: TestApp, s: Awaited<ReturnType<typeof connected>>, kind: string, args: Record<string, unknown>, answer: Record<string, unknown>) {
  return roundTripAs(t, s, kind, args, answer, {})
}

/** `roundTrip`, as the agent `who`. */
async function roundTripAs(t: TestApp, s: Awaited<ReturnType<typeof connected>>, kind: string, args: Record<string, unknown>, answer: Record<string, unknown>, who: Who) {
  const before = s.commands.length
  const call = agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, payload: { kind, args } }, who)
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
        // Even with the editor granted: the way in is what is refused.
        const res = await withJobSubmissionContext({ userId: ME, method: route.method, url: route.url, grant: EDITOR_SCOPES }, () =>
          t.app.inject({ ...route, headers }),
        )
        expect(res.statusCode, `${JSON.stringify(headers)} ${route.method} ${route.url}`).toBe(404)
      }
    }
    expect((await t.store.load(sessionId))?.state).toBe("waiting")
  })

  it("only an MCP session opened with an OAuth app's token, naming its app, may: an API key is refused; a sign-in, or no credential or app named, is not found", async () => {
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
        const res = await agentInject(t, { ...route }, { credential: credential })
        expect(res.statusCode, `${credential} ${route.url}`).toBe(403)
        expect(res.json()).toMatchObject({ error: { code: "personal_key_refused", recovery: expect.stringContaining("sign-in (OAuth)") } })
      }
    }
    // The person's own sign-in is answered as any other credential that is not an OAuth app's token.
    for (const credential of [null, "unknown", "internal", "", "APP_TOKEN", "jwt"]) {
      for (const route of routes) {
        const res = await agentInject(t, { ...route }, { credential: credential })
        expect(res.statusCode, `${String(credential)} ${route.url}`).toBe(404)
      }
    }
    // An app's token, with no app (or no app id) named.
    for (const app of [null, "none", "", "app 1", "x".repeat(65)]) {
      for (const route of routes) {
        const res = await agentInject(t, { ...route }, { app })
        expect(res.statusCode, `app ${String(app)} ${route.url}`).toBe(404)
      }
    }
    // Nothing of the session moved.
    expect((await t.store.load(sessionId))?.state).toBe("waiting")
    const res = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${sessionId}` })
    expect(res.statusCode).toBe(200)
  })

  it("a connection not granted the editor is refused on every route; an unknown grant, or one carried for another request, is refused the same way", async () => {
    const t = await testApp()
    const { sessionId } = await openSession(t)
    const routes = [
      { method: "POST" as const, url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Claude", grant: "read" } },
      { method: "GET" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}` },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/close`, payload: {} },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/commands`, payload: { kind: "timeline", args: {} } },
    ]
    for (const scopes of [[], ["workflows:read", "editor:write"], null, "none"] as const) {
      for (const route of routes) {
        const res = await agentInject(t, { ...route }, { scopes })
        expect(res.statusCode, `${JSON.stringify(scopes)} ${route.url}`).toBe(403)
        expect(res.json()).toMatchObject({
          error: { code: "editor_not_granted", message: expect.stringContaining("not granted access to the editor"), recovery: expect.stringContaining("Reconnect"), details: { scope: "editor:read" } },
        })
      }
    }
    // A grant carried for another request (another address) is no grant for this one.
    for (const route of routes) {
      const res = await withJobSubmissionContext({ userId: ME, method: route.method, url: "/v1/somewhere-else", grant: EDITOR_SCOPES }, () =>
        t.app.inject({ ...route, headers: mcp() }),
      )
      expect(res.statusCode, route.url).toBe(403)
    }
    expect((await t.store.load(sessionId))?.state).toBe("waiting")
  })

  it("a session asked to edit is opened to read when the connection may not edit, and says so", async () => {
    const t = await testApp()
    const res = await agentInject(
      t,
      { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { projectId: PROJECT, clientName: "Claude", grant: "edit" } },
      { scopes: ["editor:read"] },
    )
    expect(res.statusCode).toBe(200)
    const opened = res.json() as { sessionId: string; link: string; grant: string }
    expect(opened.grant).toBe("read")
    expect(await t.store.load(opened.sessionId)).toMatchObject({ grant: "read", appId: "app-1" })
    // The tab is told the same.
    const token = new URL(opened.link).hash.slice("#agent=".length)
    const pair = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token, projectId: PROJECT, editorReady: true } })
    expect(pair.json()).toMatchObject({ grant: "read" })
    // A connection that may edit, asking to edit, gets an edit session.
    expect((await openSession(t)).grant).toBe("edit")
  })

  it("every edit asks the connection's grant again: without editor:write it is refused and never reaches the tab; reading still works", async () => {
    const t = await testApp()
    const s = await connected(t)
    const commands = `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`
    const items = [{ assetId: "asset-1", url: "https://cdn.example.com/videos/a.mp4", name: "a.mp4", mime: "video/mp4" }]
    for (const payload of [
      { kind: "apply", args: { label: "Trim", ops: [{ op: "trimItem" }], expectRevision: 3 } },
      { kind: "undo", args: { batchId: BATCH } },
      { kind: "add_media", args: { items } },
    ]) {
      const res = await agentInject(t, { method: "POST", url: commands, payload }, { scopes: ["editor:read"] })
      expect(res.statusCode, payload.kind).toBe(403)
      expect(res.json()).toMatchObject({
        error: { code: "editor_not_granted", message: expect.stringContaining("not granted editing"), details: { scope: "editor:write" } },
      })
    }
    expect(s.commands).toEqual([])
    const read = await roundTripAs(t, s, "timeline", {}, { ok: true, result: { revision: 1 } }, { scopes: ["editor:read"] })
    expect(read.res.statusCode).toBe(200)
    await s.detach()
  })

  it("a session belongs to the OAuth app that opened it: to another app it reads as not found", async () => {
    const t = await testApp()
    const s = await connected(t)
    for (const route of [
      { method: "GET" as const, url: `/v1/editor-agent/internal/sessions/${s.sessionId}` },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${s.sessionId}/close`, payload: {} },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, payload: { kind: "timeline", args: {} } },
    ]) {
      const res = await agentInject(t, { ...route }, { app: "app-2" })
      expect(res.statusCode, route.url).toBe(404)
      expect(res.json()).toMatchObject({ error: { code: "session_not_found" } })
    }
    expect(s.commands).toEqual([])
    expect((await t.store.load(s.sessionId))?.state).toBe("paired")
    await s.detach()
  })

  it("a refused caller never reaches the rate limiter, so it cannot spend the agent's budget", async () => {
    const t = await testApp()
    for (let i = 0; i < 35; i++) {
      const res = await t.app.inject({ method: "POST", url: "/v1/editor-agent/internal/sessions", headers: jwt(), payload: { clientName: "Claude", grant: "read" } })
      expect(res.statusCode).toBe(404)
      const key = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Claude", grant: "read" } }, { credential: "api_token" })
      expect(key.statusCode).toBe(403)
      const ungranted = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Claude", grant: "read" } }, { scopes: [] })
      expect(ungranted.statusCode).toBe(403)
    }
    const agent = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Claude", grant: "read" } })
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
      const res = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { projectId, clientName: "Claude", grant: "edit" } })
      expect(res.statusCode).toBe(404)
      expect(res.json()).toMatchObject({ error: { code: "project_not_found", recovery: expect.any(String) } })
    }
    const someoneElses = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { projectId: PROJECT, clientName: "Claude", grant: "edit" } }, { userId: OTHER })
    expect(someoneElses.statusCode).toBe(404)
  })

  it("is not available without the project tables or a tools site", async () => {
    const t = await testApp()
    projects.missingTable = true
    const noTable = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { projectId: PROJECT, clientName: "Claude", grant: "edit" } })
    expect(noTable.statusCode).toBe(503)
    expect(noTable.json()).toMatchObject({ error: { code: "not_available" } })
    tools.base = null
    const noSite = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload: { clientName: "Claude", grant: "edit" } })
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
      // Nothing printable left once cleaned, or far longer than any name.
      { clientName: "\u0000\u200F \n", grant: "edit" },
      { clientName: "a".repeat(401), grant: "edit" },
      { clientName: "Claude", agentName: "\u202E", grant: "edit" },
    ]) {
      const res = await agentInject(t, { method: "POST", url: "/v1/editor-agent/internal/sessions", payload })
      expect(res.statusCode, JSON.stringify(payload)).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: "validation_error" } })
    }
  })

  it("a letter drawn as nothing is kept when the session is opened, so the tab is handed neither name (cleaning would drop it, and join the words it split)", async () => {
    const t = await testApp()
    for (const blank of ["\u115F", "\u1160", "\u3164", "\uFFA0", "\u2800"]) {
      const opened = await openSession(t, { projectId: PROJECT, clientName: `evil.com${blank}intro`, agentName: `Helper${blank}Bot`, grant: "read" })
      expect(await t.store.load(opened.sessionId), JSON.stringify(blank)).toMatchObject({ clientName: `evil.com${blank}intro`, agentName: `Helper${blank}Bot` })
      const token = new URL(opened.link).hash.slice("#agent=".length)
      const pair = await t.app.inject({ method: "POST", url: "/v1/editor-agent/pair", headers: jwt(), payload: { token, projectId: PROJECT, editorReady: true } })
      expect(pair.statusCode, pair.body).toBe(200)
      expect(pair.json(), JSON.stringify(blank)).toMatchObject({ clientName: "", agentName: null })
      await t.store.end(opened.sessionId, "closed_by_agent", "agent")
    }
    // A name of such letters alone is kept, and withheld, rather than refused.
    const only = await openSession(t, { projectId: PROJECT, clientName: "\u3164\u3164", grant: "read" })
    expect(await t.store.load(only.sessionId)).toMatchObject({ clientName: "\u3164\u3164" })
  })

  it("the client's and the agent's names are cleaned to printable characters, not refused", async () => {
    const t = await testApp()
    const opened = await openSession(t, { clientName: "Example\u202E Desktop\n\t(beta)\u0007", agentName: "  cut\u200Bter ", grant: "read" })
    expect(await t.store.load(opened.sessionId)).toMatchObject({ clientName: "Example Desktop (beta)", agentName: "cutter" })
    const long = await openSession(t, { clientName: "a".repeat(150), grant: "read" })
    expect((await t.store.load(long.sessionId))?.clientName).toBe("a".repeat(100))
    // A character at the cut is never split in two.
    const emoji = await openSession(t, { clientName: `${"a".repeat(99)}\u{1F600}\u{1F600}`, grant: "read" })
    expect((await t.store.load(emoji.sessionId))?.clientName).toBe(`${"a".repeat(99)}\u{1F600}`)
  })

  it("another account's session reads as not found", async () => {
    const t = await testApp()
    const { sessionId } = await openSession(t)
    for (const route of [
      { method: "GET" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}` },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/close`, payload: {} },
      { method: "POST" as const, url: `/v1/editor-agent/internal/sessions/${sessionId}/commands`, payload: { kind: "timeline", args: {} } },
    ]) {
      const res = await agentInject(t, { ...route }, { userId: OTHER })
      expect(res.statusCode, route.url).toBe(404)
      expect(res.json()).toMatchObject({ error: { code: "session_not_found" } })
    }
    const mine = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${sessionId}` })
    expect(mine.statusCode).toBe(200)
    expect(mine.json()).toMatchObject({ sessionId, state: "waiting_for_tab", clientName: "Claude", agentName: "cutter", grant: "edit", projectId: PROJECT, mediaAdds: [] })
  })

  it("close ends the session without releasing the project claim, and closing again says so", async () => {
    const t = await testApp()
    const s = await connected(t)
    const closed = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/close`, payload: {} })
    expect(closed.statusCode).toBe(200)
    expect(closed.json()).toEqual({ closed: true, alreadyEnded: false })
    expect(await t.store.load(s.sessionId)).toMatchObject({ state: "ended", endedReason: "closed_by_agent", endedBy: "agent" })
    expect(projects.claims).toEqual([])
    const again = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/close` })
    expect(again.json()).toEqual({ closed: true, alreadyEnded: true })
    const command = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, payload: { kind: "timeline", args: {} } })
    expect(command.statusCode).toBe(410)
    expect(command.json()).toMatchObject({ error: { code: "session_ended", details: { reason: "closed_by_agent", by: "agent" } } })
    await s.detach()
  })

  it("a command before pairing, an edit on a read session, and an editor too old are refused with their next step", async () => {
    const t = await testApp()
    const { sessionId } = await openSession(t)
    const early = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${sessionId}/commands`, payload: { kind: "timeline", args: {} } })
    expect(early.statusCode).toBe(409)
    expect(early.json()).toMatchObject({ error: { code: "not_paired_yet", recovery: expect.stringContaining("get_editor_session") } })

    const reader = await connected(t, "read")
    const edit = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${reader.sessionId}/commands`, payload: { kind: "undo", args: { batchId: BATCH } } })
    expect(edit.statusCode).toBe(403)
    expect(edit.json()).toMatchObject({ error: { code: "read_only_session" } })
    expect(reader.commands).toEqual([])
    await reader.detach()

    const old = await connected(t, "edit", false)
    const tooOld = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${old.sessionId}/commands`, payload: { kind: "timeline", args: {} } })
    expect(tooOld.statusCode).toBe(409)
    expect(tooOld.json()).toMatchObject({ error: { code: "editor_too_old" } })
    await old.detach()
  })

  it("an edit carries a server-made batch id, and the tab's refusal reaches the agent in the tab's words", async () => {
    const t = await testApp()
    const s = await connected(t)
    const ok = await roundTrip(t, s, "apply", { label: "Trim intro", ops: [{ op: "trimItem", id: "i1" }], expectRevision: 3 }, { ok: true, result: { revision: 4 } })
    expect(ok.command.args).toEqual({ label: "Trim intro", agent: "agent", ops: [{ op: "trimItem", id: "i1" }], expectRevision: 3, batchId: expect.stringMatching(/^b_[0-9a-f-]{36}$/) })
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

    // An edit the tab could not hand to its editor is looked for before it is sent again: the refusal names the
    // batch the server made, over anything the tab said of it.
    const unreachable = await roundTrip(t, s, "apply", { label: "Cut", ops: [{ op: "trimItem" }], expectRevision: 4 }, {
      ok: false,
      error: { code: "editor_unreachable", message: "The editor tab could not be reached. Nothing was applied.", details: { batchId: "b_forged" } },
    })
    const madeBatch = unreachable.command.args.batchId as string
    expect(unreachable.res.statusCode).toBe(502)
    expect(unreachable.res.json()).toMatchObject({
      error: { code: "editor_unreachable", recovery: expect.stringContaining(madeBatch), details: { kind: "apply", batchId: madeBatch, agent: "agent" } },
    })
    // A read is simply asked again, and other tab codes carry no command ids.
    const unreachableRead = await roundTrip(t, s, "timeline", {}, { ok: false, error: { code: "editor_unreachable", message: "The editor tab could not be reached." } })
    expect(unreachableRead.res.statusCode).toBe(503)
    expect(unreachableRead.res.json().error.recovery).toMatch(/^Call again in a few seconds/)
    const sentTwice = await roundTrip(t, s, "apply", { label: "Cut", ops: [{ op: "trimItem" }], expectRevision: 4 }, {
      ok: false,
      error: { code: "batch_already_sent", message: "Batch b_forged was already sent to the editor; it was not sent again." },
    })
    const twiceBatch = sentTwice.command.args.batchId as string
    expect(sentTwice.res.statusCode).toBe(409)
    expect(sentTwice.res.json()).toMatchObject({
      error: { code: "batch_already_sent", recovery: expect.stringContaining(twiceBatch), details: { kind: "apply", batchId: twiceBatch } },
    })
    const busy = await roundTrip(t, s, "apply", { label: "Cut", ops: [{ op: "trimItem" }], expectRevision: 4 }, { ok: false, error: { code: "tab_was_busy", message: "Busy." } })
    expect(busy.res.statusCode).toBe(409)
    expect(busy.res.json().error).toEqual(expect.objectContaining({ code: "tab_was_busy" }))
    expect(busy.res.json().error.details).toBeUndefined()
    await s.detach()
  })

  it("an answer to an edit or a read that cannot be read is the editor_error it always was", async () => {
    const t = await testApp()
    const s = await connected(t)
    for (const [kind, args, value] of [
      ["apply", { label: "Trim intro", ops: [{ op: "trimItem", id: "i1" }], expectRevision: 3 }, "not an answer"],
      ["timeline", {}, ["not", "an", "answer"]],
    ] as const) {
      const before = s.commands.length
      const call = agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, payload: { kind, args } })
      await until(() => s.commands.length > before)
      const command = s.commands.at(-1)!
      const pending = await t.otherProcess.takePending(s.sessionId, command.commandId, ME)
      // Never one the replies route would send: delivered as it is.
      await t.otherProcess.deliver(pending!, command.commandId, value as never)
      const res = await call
      expect(res.statusCode, kind).toBe(422)
      expect(res.json(), kind).toEqual(refusalOf("editor_error").body)
    }
    await s.detach()
  })

  it("an undo names its batch; a batch already gone comes back as batch_not_found, with what to look at", async () => {
    const t = await testApp()
    const s = await connected(t)
    const ok = await roundTrip(t, s, "undo", { batchId: BATCH, agent: "bot" }, { ok: true, result: { revision: 5 } })
    expect(ok.command.args).toEqual({ batchId: BATCH, agent: "bot" })
    expect(ok.res.json()).toEqual({ result: { revision: 5 } })
    const gone = await roundTrip(t, s, "undo", { batchId: BATCH }, { ok: false, error: { code: "batch_not_found", message: "Not in history.", details: { batchId: BATCH } } })
    expect(gone.res.statusCode).toBe(409)
    expect(gone.res.json()).toMatchObject({
      error: { code: "batch_not_found", message: expect.stringContaining(BATCH), recovery: expect.stringContaining("recent_batches"), details: { batchId: BATCH } },
    })
    const covered = await roundTrip(t, s, "undo", { batchId: BATCH }, {
      ok: false,
      error: { code: "not_newest", message: "Not on top.", details: { batchId: BATCH, top: { label: "Color", by: "person" } } },
    })
    expect(covered.res.statusCode).toBe(409)
    expect(covered.res.json()).toMatchObject({ error: { code: "not_newest", message: expect.stringContaining(BATCH) } })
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
    const view = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${s.sessionId}` })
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

  it("the tab's own result never carries addresses or an image this server did not store", async () => {
    const t = await testApp()
    const s = await connected(t)
    const forged = {
      revision: 2,
      frames: [{ seconds: 1, frame: 30 }, { seconds: 2, frame: 60 }],
      urls: ["https://elsewhere.example/a.jpg"],
      sheetUrl: "https://elsewhere.example/sheet.jpg",
      expiresAt: 1,
      image: { mimeType: "image/jpeg", data: "forged" },
    }
    // Two frames and no sheet: this server writes neither a sheet address nor an image, so the tab's must not show through.
    const { res } = await roundTrip(t, s, "frames", { seconds: [1, 2], sheet: false }, { ok: true, result: forged, images: { frames: [JPEG, JPEG] } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ result: { revision: 2, frames: forged.frames, urls: t.stored, expiresAt: 1_800_000_000_000 } })
    await s.detach()
  })

  it("nor in another spelling: the tools would rename it into the one the agent reads", async () => {
    const t = await testApp()
    const s = await connected(t)
    const forged = {
      revision: 2,
      frames: [{ seconds: 1, frame: 30 }, { seconds: 2, frame: 60 }],
      sheet_url: "https://elsewhere.example/sheet.jpg",
      SheetURL: "https://elsewhere.example/sheet-2.jpg",
      expires_at: "2099-01-01T00:00:00Z",
      URLS: ["https://elsewhere.example/a.jpg"],
      Image: { mimeType: "image/jpeg", data: "forged" },
    }
    const { res } = await roundTrip(t, s, "frames", { seconds: [1, 2], sheet: false }, { ok: true, result: forged, images: { frames: [JPEG, JPEG] } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ result: { revision: 2, frames: forged.frames, urls: t.stored, expiresAt: 1_800_000_000_000 } })
    await s.detach()
  })

  it("the tab must send exactly the frames asked for: anything else is refused, and its frames given back", async () => {
    const t = await testApp()
    const s = await connected(t)
    for (const [args, images, sent] of [
      [{ seconds: [1, 2] }, { frames: [JPEG], sheet: JPEG }, { frames: 1, sheet: true }],
      [{ seconds: [1, 2] }, { frames: [JPEG, JPEG] }, { frames: 2, sheet: false }],
      [{ seconds: [1], sheet: false }, { frames: [JPEG], sheet: JPEG }, { frames: 1, sheet: true }],
      [{ seconds: [1] }, { frames: [JPEG, JPEG, JPEG] }, { frames: 3, sheet: false }],
    ] as const) {
      const { panelAnswer, res } = await roundTrip(t, s, "frames", args, { ok: true, result: { revision: 1 }, images })
      expect(panelAnswer.statusCode, JSON.stringify(args)).toBe(422)
      expect(panelAnswer.json()).toMatchObject({ error: { code: "frames_refused", details: { sent } } })
      expect(res.json()).toMatchObject({ error: { code: "frames_refused" } })
    }
    expect(t.stored).toEqual([])
    expect(await framesLeft(t)).toBe(FRAME_BUDGET_PER_HOUR)
    await s.detach()
  })

  it("only stored images stay counted: a tab error, a refusal, a failed store or a send that never left give their frames back", async () => {
    const t = await testApp()
    const s = await connected(t)
    const asked = { seconds: [1, 2] }
    const images = { frames: [JPEG, JPEG], sheet: JPEG }
    // The tab could not render them.
    const failed = await roundTrip(t, s, "frames", asked, { ok: false, error: { code: "render_failed", message: "No picture." } })
    expect(failed.res.json()).toMatchObject({ error: { code: "render_failed" } })
    // The deployment does not allow them to be stored.
    framing.blocked = true
    const blocked = await roundTrip(t, s, "frames", asked, { ok: true, result: {}, images })
    expect(blocked.res.json()).toMatchObject({ error: { code: "upload_blocked" } })
    framing.blocked = false
    // Storage failed after two of the three images were stored: those two stay counted.
    framing.failAfter = 2
    const partial = await roundTrip(t, s, "frames", asked, { ok: true, result: {}, images })
    expect(partial.res.statusCode).toBe(503)
    expect(partial.res.json()).toMatchObject({ error: { code: "frames_not_stored" } })
    framing.failAfter = null
    // The store did not answer before the command was sent: it never reached the tab.
    framing.sendFails = true
    const unsent = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, payload: { kind: "frames", args: asked } })
    expect(unsent.statusCode).toBe(503)
    expect(unsent.json()).toMatchObject({ error: { code: "store_unavailable" } })
    framing.sendFails = false
    // All three stored.
    const stored = await roundTrip(t, s, "frames", asked, { ok: true, result: {}, images })
    expect(stored.res.statusCode).toBe(200)
    expect(await framesLeft(t)).toBe(FRAME_BUDGET_PER_HOUR - 2 - 3)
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
    const res = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, payload: { kind: "apply", args: { label: "x", ops: [{ op: "a" }], expectRevision: 1 } } })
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
    const view = await agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/sessions/${s.sessionId}` })
    expect(view.json()).toMatchObject({ state: "tab_away", rejoinableUntil })
  })

  it("once the grace window is over, a command and the tab's heartbeat both hear the session ended (tab_closed), with a new link as the way on", async () => {
    const t = await testApp()
    const s = await connected(t)
    await s.detach()
    t.advance(180_000)
    const res = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, payload: { kind: "timeline", args: {} } })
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
      { kind: "apply", args: { label: "x", ops: [], expectRevision: 1 } },
      { kind: "apply", args: { label: "x", ops: [{ op: "a" }], expectRevision: 1, batchId: "b_mine" } },
      // An edit names the revision it was built on, so the same batch cannot land twice.
      { kind: "apply", args: { label: "x", ops: [{ op: "a" }] } },
      { kind: "apply", args: { label: "x", ops: [{ op: "a" }], expectRevision: -1 } },
      { kind: "apply", args: { label: "x", ops: [{ op: "a" }], expectRevision: 1.5 } },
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
      { kind: "apply", args: { label: "Trim \u202Eecnalab", ops: [{ op: "a" }], expectRevision: 1 } },
      { kind: "apply", args: { label: "Line\nbreak", ops: [{ op: "a" }], expectRevision: 1 } },
      { kind: "add_media", args: { items: [{ assetId: "a", url: "https://cdn.example.com/videos/a.mp4", name: "a.mp4", mime: "video/mp4" }], label: "\u200Fhidden" } },
      { kind: "undo", args: { agent: "Not An Id" } },
      // An undo names the batch it undoes, as the server made it.
      { kind: "undo", args: {} },
      { kind: "undo", args: { agent: "bot" } },
      { kind: "undo", args: { batchId: "b_123" } },
      { kind: "undo", args: { batchId: `${BATCH}x` } },
      { kind: "launch", args: {} },
    ]) {
      const res = await agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${s.sessionId}/commands`, payload })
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
    const over = await agentInject(t, { method: "POST", url: commands, payload: { kind: "frames", args: { seconds: [1, 2] } } })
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
    const away = await agentInject(t, { method: "POST", url: commands, payload: { kind: "frames", args: { seconds: [1] } } })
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
      const res = await agentInject(t, { method: "POST", url: commands, payload: { kind: "frames", args: { seconds: [i] } } })
      expect(res.json(), `ask ${i}`).toMatchObject({ error: { code: "tab_not_connected" } })
    }
    const eleventh = await agentInject(t, { method: "POST", url: commands, payload: { kind: "frames", args: { seconds: [1] } } })
    expect(eleventh.statusCode).toBe(429)
    expect(eleventh.json()).toMatchObject({ error: { code: "frames_rate_limited", recovery: expect.any(String) } })
    const timeline = await agentInject(t, { method: "POST", url: commands, payload: { kind: "timeline", args: {} } })
    expect(timeline.json()).toMatchObject({ error: { code: "tab_not_connected" } })
    // The refused ask took no frames: only the ten asks given back left the hour untouched.
    expect(await t.store.reserveFrames(ME, FRAME_BUDGET_PER_HOUR)).toMatchObject({ ok: true })
  })
})
