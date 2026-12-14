// The MCP project tools against the real routes of the agent's side, over the MCP hop as `mcpInject` makes it: only
// the caller's own projects, a page cursor that survives its round trip (microseconds and a `+00:00` offset), a name
// filter holding URL characters, no address of the person's in any answer, the project file exactly as the server
// stripped it, a session opened on a version, and every refusal in the server's own words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { randomUUID } from "node:crypto"

vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./editor-projects-fakes.js")).fakeSupabase }))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))
vi.mock("@/ee/lib/editor-agent/tools-link.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/editor-agent/tools-link.js")>()
  return { ...real, toolsSiteBase: () => "https://tools.example.com" }
})

import type { FastifyRequest } from "fastify"
import { config } from "../../../lib/config.js"
import { newSession, type McpSession } from "../../../lib/mcp/session.js"
import { registerEditorProjectTools } from "../../../lib/mcp/tools/editor-projects.js"
import { registerEditorSessionTools } from "../../../lib/mcp/tools/editor-session.js"
import { buildServer, callTool, type ToolCallResult } from "../../../lib/mcp/tools/__tests__/_helpers.js"
import type { Scope } from "../../../lib/scopes.js"
import { keyMayStay, mayStay } from "../../lib/editor-agent/address-allowlist.js"
import { createEditorProjectGates } from "../../lib/editor-projects/gates.js"
import { PROJECT_FILE_READS_PER_MINUTE } from "../../lib/editor-agent/project-limits.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalProjectsRoutes } from "../editor-agent-internal-projects.js"
import { db, seedProject, storage, type ProjectRow } from "./editor-projects-fakes.js"
import { envelope } from "./editor-projects-harness.js"
import { ME, OTHER, buildTestApp, type TestApp } from "./editor-agent-test-app.js"

let open: TestApp | null = null
const featuresBefore = config.EDITOR_AGENT_FEATURES
beforeEach(() => {
  // The tools read the switch when they register; the routes are given it.
  config.EDITOR_AGENT_FEATURES = ["projects"]
  db.reset()
  storage.reset()
})
afterEach(async () => {
  config.EDITOR_AGENT_FEATURES = featuresBefore
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})

/** The project routes and the session routes with project reads on, and the MCP hop's internal headers read as the production auth hook reads them. */
async function testApp(): Promise<TestApp> {
  open = await buildTestApp(async (app, deps) => {
    app.addHook("onRequest", async (req: FastifyRequest) => {
      const user = req.headers["x-internal-user-id"]
      if (req.headers["x-internal-orchestrator-secret"] && typeof user === "string") {
        req.headers["x-test-user"] = user
        req.headers["x-test-kind"] = "internal"
      }
    })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay: deps.relay, projectsOn: true })
    await app.register(editorAgentInternalProjectsRoutes, { projectsOn: true, gates: createEditorProjectGates({ max: 0, windowMs: 60_000 }) })
  })
  return open
}

function mcpSession(who: { userId?: string; scopes?: Scope[]; credential?: "app_token" | "api_token" } = {}): McpSession {
  return newSession({
    userId: who.userId ?? ME,
    scopes: who.scopes ?? ["editor:read"],
    clientName: "Claude",
    callerAuthKind: who.credential ?? "app_token",
    callerAppId: "app-1",
    conversation: { client: "claude", key: null, agent: { name: "claude-ai", title: "Claude" } },
  })
}

function toolsOn(t: TestApp, session = mcpSession()) {
  const server = buildServer()
  registerEditorSessionTools({ server, session, fastify: t.app })
  registerEditorProjectTools({ server, session, fastify: t.app })
  return (name: string, args: Record<string, unknown>) => callTool(server, name, args)
}

const textOf = (res: ToolCallResult): string => (res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text ?? ""
const jsonOf = (res: ToolCallResult) => JSON.parse(textOf(res)) as Record<string, unknown>
const errorOf = (res: ToolCallResult) => jsonOf(res).error as Record<string, unknown>

/** A project of `user`'s whose saved content is `value` (the page's envelope), stored as the save route stores it. */
function savedProject(value: unknown, partial: Partial<ProjectRow> = {}, user = ME): ProjectRow {
  const e = envelope(value)
  const id = partial.id ?? randomUUID()
  const key = `editor-projects/${user}/${id}/${randomUUID()}.json.gz`
  storage.objects.set(key, { body: e.gz })
  return seedProject({ id, user_id: user, content_hash: e.hash, blob_key: key, size_bytes: e.gz.length, revision: 4, ...partial })
}

/** Version `number` of `p` holding `value`, stored whole. */
function versionOf(p: ProjectRow, number: number, value: unknown, label = "Manual edit") {
  const e = envelope(value)
  const key = `editor-projects/${p.user_id}/${p.id}/v-${randomUUID()}.json.gz`
  storage.objects.set(key, { body: e.gz })
  db.versions.push({ id: randomUUID(), project_id: p.id, number, label, author: "you", kind: "full", base_number: null, content_hash: e.hash, size_bytes: e.gz.length, blob_key: key, created_at: new Date(Date.UTC(2026, 11, 1, 0, number)).toISOString() })
}

const CDN = "https://cdn.example.com/user-uploads/me/1.mov"
const ENVELOPE = {
  format: 1,
  projectJson: {
    name: "Wedding",
    thumbnail: "data:image/jpeg;base64,/9j/4AAQ",
    items: [{ id: "i1", mediaId: "m1", src: "blob:https://tools.example.com/77", label: "Intro", startFrame: 0 }],
    mediaReferences: [{ id: "m1", fileName: "intro.mov", mimeType: "video/quicktime" }],
  },
  media: {
    m1: { ref: "r1", name: "intro.mov", type: "video/quicktime", assetUrl: CDN, assetId: "asset-1" },
    m2: { ref: "r2", name: "phone.mp4", type: "video/mp4", deviceOnly: true },
  },
}
/** A time as the database writes one: microseconds and an offset with a `+`. */
const stamp = (minute: number) => `2026-12-10T09:0${minute}:00.123456+00:00`

describe("list_editor_projects on the real route", () => {
  it("pages the caller's own projects by the cursor it answered, which survives its round trip", async () => {
    const t = await testApp()
    const ids = [1, 2, 3].map((n) => savedProject(ENVELOPE, { name: `Cut ${n}`, updated_at: stamp(n) }).id)
    savedProject(ENVELOPE, { name: "Someone else's", updated_at: stamp(9) }, OTHER)
    const call = toolsOn(t)
    const first = jsonOf(await call("list_editor_projects", { limit: 2 }))
    expect((first.projects as Array<Record<string, unknown>>).map((p) => p.project_id)).toEqual([ids[2], ids[1]])
    expect(first.projects).toEqual([
      { project_id: ids[2], name: "Cut 3", updated_at: stamp(3), revision: 4, size_bytes: expect.any(Number), open_in_tab: false },
      { project_id: ids[1], name: "Cut 2", updated_at: stamp(2), revision: 4, size_bytes: expect.any(Number), open_in_tab: false },
    ])
    // An opaque cursor: the time as the database wrote it, then the project's id.
    expect(first.next_before).toBe(`${stamp(2)}|${ids[1]}`)
    expect(first.next).toMatch(/call again with before set to next_before/)
    const second = await call("list_editor_projects", { limit: 2, before: first.next_before })
    expect(second.isError, textOf(second)).toBeFalsy()
    expect(jsonOf(second)).toMatchObject({ projects: [{ project_id: ids[0], name: "Cut 1" }], next_before: null })
  })

  it("never skips a project updated at the same moment as the last one of a page", async () => {
    const t = await testApp()
    const ids = [1, 2, 3].map((n) => savedProject(ENVELOPE, { name: `Take ${n}`, updated_at: stamp(5) }).id)
    const call = toolsOn(t)
    const seen: unknown[] = []
    let before: unknown
    for (let page = 0; page < 4 && before !== null; page++) {
      const res = jsonOf(await call("list_editor_projects", { limit: 1, ...(before ? { before } : {}) }))
      seen.push(...(res.projects as Array<Record<string, unknown>>).map((p) => p.project_id))
      before = res.next_before
    }
    expect([...seen].sort()).toEqual([...ids].sort())
  })

  it("filters by a name holding characters a query string would otherwise read as its own", async () => {
    const t = await testApp()
    const qa = savedProject(ENVELOPE, { name: "Q&A #1 +50% take", updated_at: stamp(1) })
    savedProject(ENVELOPE, { name: "Q", updated_at: stamp(2) })
    savedProject(ENVELOPE, { name: "A 1 50 take", updated_at: stamp(3) })
    const page = jsonOf(await toolsOn(t)("list_editor_projects", { name_contains: "q&a #1 +50%" }))
    expect(page.projects).toEqual([expect.objectContaining({ project_id: qa.id, name: "Q&A #1 +50% take" })])
  })
})

describe("get_editor_project on the real route", () => {
  it("answers the versions and the media, and with with_file the file exactly as the server stripped it, with no address anywhere", async () => {
    const t = await testApp()
    const p = savedProject(ENVELOPE, { name: "Wedding" })
    versionOf(p, 1, ENVELOPE, "Manual edit")
    versionOf(p, 2, ENVELOPE, "Before restore")
    const res = await toolsOn(t)("get_editor_project", { project_id: p.id, with_file: true })
    expect(res.isError, textOf(res)).toBeFalsy()
    const project = jsonOf(res)
    expect(project).toMatchObject({ project_id: p.id, name: "Wedding", revision: 4, open_in_tab: false })
    expect(project.versions).toEqual([
      { number: 2, label: "Before restore", author: "you", created_at: expect.any(String), size_bytes: expect.any(Number) },
      { number: 1, label: "Manual edit", author: "you", created_at: expect.any(String), size_bytes: expect.any(Number) },
    ])
    const content = project.content as Record<string, unknown>
    expect(content.version).toBeNull()
    expect(content.media).toEqual([
      { media_id: "m1", name: "intro.mov", type: "video/quicktime", asset_id: "asset-1", on_one_device_only: false },
      { media_id: "m2", name: "phone.mp4", type: "video/mp4", asset_id: null, on_one_device_only: true },
    ])
    // The editor's own file, in its own spelling: nothing renamed, no number turned into a date.
    expect(content.file).toEqual({
      name: "Wedding",
      thumbnail: null,
      items: [{ id: "i1", mediaId: "m1", src: null, label: "Intro", startFrame: 0 }],
      mediaReferences: [{ id: "m1", fileName: "intro.mov", mimeType: "video/quicktime" }],
    })
    expect(content.removed_addresses).toBe(2)
    expect(textOf(res)).not.toMatch(/https?:|blob:|data:|cdn\.example|assetUrl|asset_url|"ref"/)
  })

  it("with a version reads that version's content", async () => {
    const t = await testApp()
    const p = savedProject(ENVELOPE)
    versionOf(p, 3, { format: 1, projectJson: { name: "Earlier" }, media: { m9: { ref: "r9", name: "old.mov", type: "video/quicktime", deviceOnly: true } } })
    const content = jsonOf(await toolsOn(t)("get_editor_project", { project_id: p.id, version: 3 })).content
    expect(content).toEqual({ version: 3, media: [{ media_id: "m9", name: "old.mov", type: "video/quicktime", asset_id: null, on_one_device_only: true }] })
  })

  it("another account's project is not found, with where the ids are; a version it does not have is version_not_found", async () => {
    const t = await testApp()
    const theirs = savedProject(ENVELOPE, {}, OTHER)
    versionOf(theirs, 1, ENVELOPE)
    const mine = savedProject(ENVELOPE)
    const call = toolsOn(t)
    for (const args of [{ project_id: theirs.id }, { project_id: theirs.id, version: 1 }, { project_id: randomUUID() }]) {
      const refusal = errorOf(await call("get_editor_project", args))
      expect(refusal).toMatchObject({ status: 404, code: "project_not_found", note: "list_editor_projects lists the person's projects with their project_id." })
    }
    const missing = errorOf(await call("get_editor_project", { project_id: mine.id, version: 9 }))
    expect(missing).toMatchObject({ status: 404, code: "version_not_found", details: { projectId: mine.id, version: 9 } })
    expect(missing.recovery).toMatch(/get_editor_project/)
  })

  it("a file too large once its addresses are removed is refused with what to do instead", async () => {
    const t = await testApp()
    const p = savedProject({ format: 1, projectJson: { captions: Array.from({ length: 6_000 }, (_, n) => `caption number ${n} of a long talk`) }, media: {} })
    const refusal = errorOf(await toolsOn(t)("get_editor_project", { project_id: p.id, with_file: true }))
    expect(refusal).toMatchObject({ status: 413, code: "file_too_large", details: { limit: 96 * 1024 } })
    expect(refusal.recovery).toMatch(/open_editor_session/)
    expect(refusal.recovery).toMatch(/editor_get_timeline/)
  })

  it(`reads a file ${PROJECT_FILE_READS_PER_MINUTE} times a minute, then says how long to wait`, async () => {
    const t = await testApp()
    const p = savedProject(ENVELOPE)
    const call = toolsOn(t)
    for (let n = 0; n < PROJECT_FILE_READS_PER_MINUTE; n++) expect((await call("get_editor_project", { project_id: p.id, with_file: true })).isError).toBeFalsy()
    const refusal = errorOf(await call("get_editor_project", { project_id: p.id, with_file: true }))
    expect(refusal).toMatchObject({ status: 429, code: "projects_rate_limited", details: { retryAfterSeconds: expect.any(Number), scope: "file" } })
    expect(refusal.recovery).toMatch(/^Wait \d+ s, then ask again\.$/)
  })

  it("a connection made with a personal API key is refused by the server, even holding the editor scope", async () => {
    const t = await testApp()
    const p = savedProject(ENVELOPE)
    const call = toolsOn(t, mcpSession({ credential: "api_token" }))
    expect(errorOf(await call("list_editor_projects", {}))).toMatchObject({ status: 403, code: "personal_key_refused" })
    expect(errorOf(await call("get_editor_project", { project_id: p.id }))).toMatchObject({ status: 403, code: "personal_key_refused" })
  })
})

describe("open_editor_session on a version, on the real route", () => {
  it("links to the version, answers it, and the session reads it pending until a tab pairs", async () => {
    const t = await testApp()
    const p = savedProject(ENVELOPE)
    versionOf(p, 7, ENVELOPE)
    const call = toolsOn(t)
    const opened = jsonOf(await call("open_editor_session", { project_id: p.id, version: 7 }))
    expect(opened).toMatchObject({ project_id: p.id, version: 7, can_edit: false })
    const link = new URL(opened.link as string)
    expect([...link.searchParams.entries()]).toEqual([
      ["cut", p.id],
      ["v", "7"],
    ])
    expect(opened.next).toMatch(/restore version 7 or keep the latest/)
    const view = jsonOf(await call("get_editor_session", { session_id: opened.session_id }))
    expect(view.version).toEqual({ asked: 7, outcome: "pending" })
  })

  it("a version the project does not have is version_not_found, and nothing is opened", async () => {
    const t = await testApp()
    const p = savedProject(ENVELOPE)
    const refusal = errorOf(await toolsOn(t)("open_editor_session", { project_id: p.id, version: 4 }))
    expect(refusal).toMatchObject({ status: 404, code: "version_not_found", details: { projectId: p.id, version: 4 } })
  })

  it("a session opened without a version names none", async () => {
    const t = await testApp()
    const p = savedProject(ENVELOPE)
    const call = toolsOn(t)
    const opened = jsonOf(await call("open_editor_session", { project_id: p.id }))
    expect(opened).not.toHaveProperty("version")
    expect(new URL(opened.link as string).searchParams.has("v")).toBe(false)
    expect(jsonOf(await call("get_editor_session", { session_id: opened.session_id }))).not.toHaveProperty("version")
  })
})

describe("every string an agent is told of a project passes the allowlist", () => {
  /**
   * The keys of the tools' answers, in their spelling. A key the answer gains later fails here until it is listed:
   * a new field is then held to the allowlist by the walk below, or declared in `SERVER_WORDS`.
   */
  const ANSWER_KEYS = new Set([
    "projects", "project_id", "name", "updated_at", "revision", "size_bytes", "open_in_tab", "next_before", "next",
    "versions", "number", "label", "author", "created_at", "versions_more",
    "content", "version", "media", "media_id", "type", "asset_id", "on_one_device_only", "media_more", "file", "removed_addresses",
  ])
  /** Fields whose text is the tool's own words, never the person's: each is held to the words it may say. */
  const SERVER_WORDS: Readonly<Record<string, (value: string) => boolean>> = {
    next: (value) => value.startsWith("Open one with open_editor_session { project_id } and give the person the link;"),
  }

  /** Every string in `value`: each must pass the allowlist (or be a declared field's own words); a key of the file must pass it as a key, any other key be one of the answers' own. */
  function walk(value: unknown, path: string, inFile: boolean, seen: { strings: number }): string[] {
    const problems: string[] = []
    if (typeof value === "string") {
      seen.strings++
      const field = path.split(".").at(-1)!.replace(/\[\d+\]$/, "")
      const words = inFile ? undefined : SERVER_WORDS[field]
      if (!(words ? words(value) : mayStay(value))) problems.push(`${path}: ${JSON.stringify(value)}`)
    } else if (Array.isArray(value)) {
      value.forEach((entry, n) => problems.push(...walk(entry, `${path}[${n}]`, inFile, seen)))
    } else if (typeof value === "object" && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        if (inFile ? !keyMayStay(key) : !ANSWER_KEYS.has(key)) problems.push(`${path}: key ${JSON.stringify(key)}`)
        problems.push(...walk(inner, `${path}.${key}`, inFile || key === "file", seen))
      }
    }
    return problems
  }

  const HOSTILE = {
    format: 1,
    projectJson: {
      "https://evil.com": 1,
      "x.y": { name: "application/vnd.evil.com" },
      a: "evil•́com",
      b: ["Wedding", "nas.local", "evilׅcom", `${"word ".repeat(30)}see evil.mp4`],
      n: 2130706433,
    },
    media: {
      m1: { ref: "r1", name: "intro.mov", type: "video/quicktime", assetUrl: CDN, assetId: "asset-1" },
      m2: { ref: "r2", name: `${"a ".repeat(56)}see evil.mp4`, type: "application/vnd.pub-x.r2.dev", assetUrl: CDN, assetId: "evil.com" },
      m3: { ref: "r3", name: "evil•com", type: "application/vnd.evil.com", assetUrl: CDN },
      m4: { ref: "r4", name: "nas dot local", type: "application/prs.nas.local", deviceOnly: true },
      m5: { ref: "r5", name: "evilׅcom", type: "APPLICATION/VND.EVIL.COM", deviceOnly: true },
      "evil.com": { ref: "r6", name: "clip.mp4", type: "video/mp4", deviceOnly: true },
      "m6": { ref: "r7", name: "Studio • Live", type: "application/vnd.ms-excel", deviceOnly: true },
    },
  }

  it("in every answer of both tools, with hostile names, labels, authors, media and file, and no media type that names a host", async () => {
    const t = await testApp()
    const p = savedProject(HOSTILE, { name: "Visit evil.com today", updated_at: stamp(3) })
    versionOf(p, 1, HOSTILE, "see https://evil.com")
    db.versions.push({ ...db.versions.at(-1)!, id: randomUUID(), number: 2, label: "Final cut", author: "evil dot com" })
    savedProject(ENVELOPE, { name: `${"Family holiday at the lake, ".repeat(4)}take 2 clip.mp4`, updated_at: stamp(2) })
    savedProject(ENVELOPE, { name: "Wedding", updated_at: stamp(1) })
    const call = toolsOn(t)
    const answers = {
      list: await call("list_editor_projects", { limit: 2 }),
      filtered: await call("list_editor_projects", { name_contains: "a" }),
      project: await call("get_editor_project", { project_id: p.id }),
      file: await call("get_editor_project", { project_id: p.id, with_file: true }),
      version: await call("get_editor_project", { project_id: p.id, version: 1, with_file: true }),
    }
    const seen = { strings: 0 }
    for (const [label, res] of Object.entries(answers)) {
      expect(res.isError, `${label}: ${textOf(res)}`).toBeFalsy()
      expect(walk(jsonOf(res), label, false, seen), label).toEqual([])
    }
    // Anti-vacuity: the answers held many strings, and the media types that name a host were read and not passed.
    expect(seen.strings).toBeGreaterThan(40)
    const media = (jsonOf(answers.project).content as { media: Array<{ media_id: string; type: string | null }> }).media
    expect(Object.fromEntries(media.map((m) => [m.media_id, m.type]))).toEqual({
      m1: "video/quicktime", m2: null, m3: null, m4: null, m5: null, m6: "application/vnd.ms-excel",
    })
  })
})
