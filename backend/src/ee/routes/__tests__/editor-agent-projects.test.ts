// The person's editor projects as an agent reads them, without a tab: only the MCP hop of an OAuth app granted
// editor:read, only the caller's own projects, no address of theirs in any answer, every read limited.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { randomUUID } from "node:crypto"
import { Writable } from "node:stream"

vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./editor-projects-fakes.js")).fakeSupabase }))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))

import type { FastifyInstance } from "fastify"
import { createEditorProjectGates, type EditorProjectGates } from "../../lib/editor-projects/gates.js"
import { requestLogSerializer } from "../../../lib/log-redaction.js"
import { db, seedProject, storage, type ProjectRow } from "./editor-projects-fakes.js"
import { envelope } from "./editor-projects-harness.js"
import { editorAgentInternalProjectsRoutes } from "../editor-agent-internal-projects.js"
import { ME, OTHER, buildTestApp, type TestApp } from "./editor-agent-test-app.js"
import { agentInject } from "./editor-agent-agent-kit.js"
import { PROJECT_FILE_READS_PER_MINUTE, PROJECT_READS_PER_MINUTE } from "../../lib/editor-agent/project-limits.js"
import { __forgetSummariesForTests } from "../../lib/editor-agent/project-reads.js"
import { createAgentReadQueue, type AgentReadQueue } from "../../lib/editor-agent/agent-read-queue.js"

let open: TestApp | null = null
let gates: EditorProjectGates
/** The instance's agent-read slots, as the routes make them (one fewer than the heavy-work threads: one today). */
let queue: AgentReadQueue
afterEach(async () => {
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
})
beforeEach(() => {
  db.reset()
  storage.reset()
  gates = createEditorProjectGates({ max: 0, windowMs: 60_000 })
  queue = createAgentReadQueue({ slots: 1, holdMaxMs: 60_000 })
  __forgetSummariesForTests()
})

async function projectsApp(opts: { logStream?: Writable; turnWaitMs?: number; slotWaitMs?: number } = {}): Promise<TestApp> {
  const t = await buildTestApp(
    async (app: FastifyInstance) => {
      await app.register(editorAgentInternalProjectsRoutes, {
        projectsOn: true,
        gates,
        queue,
        ...(opts.turnWaitMs !== undefined ? { turnWaitMs: opts.turnWaitMs, slotWaitMs: opts.slotWaitMs ?? opts.turnWaitMs } : {}),
      })
    },
    opts.logStream ? { logStream: opts.logStream } : {},
  )
  open = t
  return t
}

const get = (t: TestApp, url: string, who: Parameters<typeof agentInject>[2] = {}) => agentInject(t, { method: "GET", url }, who)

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
    items: [{ id: "i1", mediaId: "m1", src: "blob:https://tools.example.com/77", label: "Intro" }],
    mediaReferences: [{ id: "m1", fileName: "intro.mov", mimeType: "video/quicktime" }],
  },
  media: {
    m1: { ref: "r1", name: "intro.mov", type: "video/quicktime", assetUrl: CDN, assetId: "asset-1" },
    m2: { ref: "r2", name: "phone.mp4", type: "video/mp4", deviceOnly: true },
  },
}
const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 9, minute)).toISOString()

describe("listing the person's projects", () => {
  it("is the caller's own live projects, newest first, with whether a tab holds each, and never the claim's holder", async () => {
    const t = await projectsApp()
    const older = savedProject(ENVELOPE, { name: "Older cut", updated_at: at(1) })
    const newer = savedProject(ENVELOPE, { name: "Newer cut", updated_at: at(5), holder_id: "tab-holder-secret-1", holder_seen_at: new Date().toISOString() })
    savedProject(ENVELOPE, { name: "Someone else's", updated_at: at(9) }, OTHER)
    savedProject(ENVELOPE, { name: "Deleted", updated_at: at(8), deleted_at: at(8) })
    const res = await get(t, "/v1/editor-agent/internal/projects")
    expect(res.statusCode, res.body).toBe(200)
    expect(res.headers["cache-control"]).toBe("no-store")
    expect(res.json()).toEqual({
      projects: [
        { projectId: newer.id, name: "Newer cut", updatedAt: at(5), revision: 4, sizeBytes: newer.size_bytes, openInTab: true },
        { projectId: older.id, name: "Older cut", updatedAt: at(1), revision: 4, sizeBytes: older.size_bytes, openInTab: false },
      ],
      nextBefore: null,
    })
    expect(res.body).not.toContain("tab-holder-secret-1")
  })

  it("is paged by before, the nextBefore of the page before", async () => {
    const t = await projectsApp()
    const ids = [1, 2, 3, 4, 5].map((m) => savedProject(ENVELOPE, { name: `Cut ${m}`, updated_at: at(m) }).id)
    const first = (await get(t, "/v1/editor-agent/internal/projects?limit=2")).json()
    expect(first.projects.map((p: { projectId: string }) => p.projectId)).toEqual([ids[4], ids[3]])
    expect(first.nextBefore).toBe(`${at(4)}|${ids[3]}`)
    const second = (await get(t, `/v1/editor-agent/internal/projects?limit=2&before=${encodeURIComponent(first.nextBefore)}`)).json()
    expect(second.projects.map((p: { projectId: string }) => p.projectId)).toEqual([ids[2], ids[1]])
    const third = (await get(t, `/v1/editor-agent/internal/projects?limit=2&before=${encodeURIComponent(second.nextBefore)}`)).json()
    expect(third).toEqual({ projects: [expect.objectContaining({ projectId: ids[0] })], nextBefore: null })
  })

  it("pages by updatedAt as the database writes it (microseconds and an offset), percent-encoded; a raw + is refused", async () => {
    const t = await projectsApp()
    const stamp = (n: number) => `2026-12-10T09:0${n}:00.123456+00:00`
    const ids = [1, 2, 3].map((n) => savedProject(ENVELOPE, { name: `Cut ${n}`, updated_at: stamp(n) }).id)
    const first = (await get(t, "/v1/editor-agent/internal/projects?limit=1")).json()
    expect(first).toEqual({ projects: [expect.objectContaining({ projectId: ids[2], updatedAt: stamp(3) })], nextBefore: `${stamp(3)}|${ids[2]}` })
    const second = await get(t, `/v1/editor-agent/internal/projects?limit=1&before=${encodeURIComponent(first.nextBefore)}`)
    expect(second.statusCode, second.body).toBe(200)
    expect(second.json()).toEqual({ projects: [expect.objectContaining({ projectId: ids[1] })], nextBefore: `${stamp(2)}|${ids[1]}` })
    // A time alone still reads the projects updated before it.
    const byTime = await get(t, `/v1/editor-agent/internal/projects?limit=5&before=${encodeURIComponent(stamp(3))}`)
    expect(byTime.json().projects.map((p: { projectId: string }) => p.projectId)).toEqual([ids[1], ids[0]])
    // Unencoded, the + of the offset arrives as a space: not a time.
    const raw = await get(t, `/v1/editor-agent/internal/projects?limit=1&before=${first.nextBefore}`)
    expect([raw.statusCode, raw.json().error.code]).toEqual([400, "validation_error"])
  })

  it("reads limit + 1 rows without a filter, and with one reads in pages until the page is full", async () => {
    const t = await projectsApp()
    for (let n = 0; n < 30; n++) savedProject(ENVELOPE, { name: n % 10 === 0 ? `Match ${n}` : `Other ${n}`, updated_at: at(n) })
    db.projectReadLimits = []
    expect((await get(t, "/v1/editor-agent/internal/projects?limit=5")).json().projects).toHaveLength(5)
    expect(db.projectReadLimits).toEqual([6])
    db.projectReadLimits = []
    const filtered = (await get(t, "/v1/editor-agent/internal/projects?limit=2&nameContains=match")).json()
    expect(filtered.projects.map((p: { name: string }) => p.name)).toEqual(["Match 20", "Match 10"])
    expect(db.projectReadLimits).toEqual([100])
  })

  it("pages through any number of projects saved at the same moment: the keyset is compared by the database", async () => {
    const t = await projectsApp()
    const same = "2026-12-10T09:00:00.123456+00:00"
    const ids = new Set(Array.from({ length: 1_200 }, () => savedProject(ENVELOPE, { name: "Bulk", updated_at: same }).id))
    const seen: string[] = []
    let before: string | null = null
    for (let page = 0; page < 40; page++) {
      const res = await get(t, `/v1/editor-agent/internal/projects?limit=50${before ? `&before=${encodeURIComponent(before)}` : ""}`, { userId: ME })
      expect(res.statusCode, res.body).toBe(200)
      const body: { projects: Array<{ projectId: string }>; nextBefore: string | null } = res.json()
      seen.push(...body.projects.map((p) => p.projectId))
      before = body.nextBefore
      if (before === null) break
    }
    expect(seen).toHaveLength(1_200)
    expect(new Set(seen)).toEqual(ids)
  }, scaledTimeout(30_000))

  it("never skips projects updated at the same moment at a page's edge: the cursor holds the id too", async () => {
    const t = await projectsApp()
    const same = "2026-12-10T09:00:00.123456+00:00"
    const ids = [0, 1, 2].map(() => savedProject(ENVELOPE, { updated_at: same }).id).sort().reverse()
    savedProject(ENVELOPE, { updated_at: "2026-12-10T08:00:00.000000+00:00" })
    const seen: string[] = []
    let before: string | null = null
    for (let page = 0; page < 6; page++) {
      const body: { projects: Array<{ projectId: string }>; nextBefore: string | null } = (await get(t, `/v1/editor-agent/internal/projects?limit=1${before ? `&before=${encodeURIComponent(before)}` : ""}`)).json()
      seen.push(...body.projects.map((p) => p.projectId))
      before = body.nextBefore
      if (before === null) break
    }
    expect(seen.slice(0, 3)).toEqual(ids)
    expect(seen).toHaveLength(4)
  })

  it("a name filter matches only the names the agent is shown: a withheld name never matches, so it cannot be read back a character at a time", async () => {
    const t = await projectsApp()
    savedProject(ENVELOPE, { name: "Backup drive.example.com/secret-a" })
    const shown = savedProject(ENVELOPE, { name: "Secret garden" })
    const ids = async (filter: string) => (await get(t, `/v1/editor-agent/internal/projects?nameContains=${encodeURIComponent(filter)}`)).json().projects.map((p: { projectId: string }) => p.projectId)
    // The withheld name: no part of it matches, address or not.
    expect(await ids("drive.example.com/secret-a")).toEqual([])
    expect(await ids("drive.example.com/secret-b")).toEqual([])
    expect(await ids("Backup")).toEqual([])
    expect(await ids("secret")).toEqual([shown.id])
    // The match is read on the text shown, which is cut to its length: what lies past it never matches.
    const long = savedProject(ENVELOPE, { name: `${"word ".repeat(30)}hidden tail` })
    expect(await ids("word word")).toEqual([long.id])
    expect(await ids("hidden tail")).toEqual([])
  })

  it("is filtered by name, case and width ignored, with no character of the filter read as a wildcard", async () => {
    const t = await projectsApp()
    const wedding = savedProject(ENVELOPE, { name: "Summer WEDDING", updated_at: at(1) })
    savedProject(ENVELOPE, { name: "Birthday", updated_at: at(2) })
    const percent = savedProject(ENVELOPE, { name: "Sale 50% off", updated_at: at(3) })
    savedProject(ENVELOPE, { name: "Sale 50 off", updated_at: at(4) })
    const star = savedProject(ENVELOPE, { name: "Take *2*", updated_at: at(5) })
    savedProject(ENVELOPE, { name: "Take 22", updated_at: at(6) })
    const names = async (filter: string) => (await get(t, `/v1/editor-agent/internal/projects?nameContains=${encodeURIComponent(filter)}`)).json().projects.map((p: { projectId: string }) => p.projectId)
    expect(await names("wedding")).toEqual([wedding.id])
    expect(await names("ｗｅｄｄｉｎｇ")).toEqual([wedding.id])
    expect(await names("50%")).toEqual([percent.id])
    expect(await names("*2*")).toEqual([star.id])
    expect(await names("_")).toEqual([])
  })

  it("passes a name holding an address on as null, never the address", async () => {
    const t = await projectsApp()
    savedProject(ENVELOPE, { name: "Promo for www.shop.example" })
    const res = await get(t, "/v1/editor-agent/internal/projects")
    expect(res.json().projects[0].name).toBeNull()
    expect(res.body).not.toContain("shop.example")
  })

  it("refuses a query it does not know, or one out of its bounds, with what is wrong", async () => {
    const t = await projectsApp()
    for (const query of ["limit=0", "limit=51", "limit=abc", "before=yesterday", "nameContains=", "other=1", `nameContains=${"x".repeat(121)}`, "nameContains=%0A"]) {
      const res = await get(t, `/v1/editor-agent/internal/projects?${query}`)
      expect([res.statusCode, res.json().error.code], query).toEqual([400, "validation_error"])
    }
  })
})

describe("reading one project", () => {
  it("answers its versions, newest first, and its media by id, name and type, with no address and no reference of the page's", async () => {
    const t = await projectsApp()
    const p = savedProject(ENVELOPE, { name: "Wedding" })
    versionOf(p, 1, ENVELOPE, "Manual edit")
    versionOf(p, 2, ENVELOPE, "Before restore")
    const res = await get(t, `/v1/editor-agent/internal/projects/${p.id}`)
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json()
    expect(body).toEqual({
      projectId: p.id,
      name: "Wedding",
      revision: 4,
      updatedAt: p.updated_at,
      openInTab: false,
      versions: [
        { number: 2, label: "Before restore", author: "you", createdAt: expect.any(String), sizeBytes: expect.any(Number) },
        { number: 1, label: "Manual edit", author: "you", createdAt: expect.any(String), sizeBytes: expect.any(Number) },
      ],
      content: {
        version: null,
        media: [
          { mediaId: "m1", name: "intro.mov", type: "video/quicktime", assetId: "asset-1", onOneDeviceOnly: false },
          { mediaId: "m2", name: "phone.mp4", type: "video/mp4", assetId: null, onOneDeviceOnly: true },
        ],
      },
    })
    expect(res.body).not.toMatch(/https?:|blob:|data:|"ref"|assetUrl|content_hash|blob_key|editor-projects\//)
  })

  it("with_file gives the editor's project file with every web, blob and data address removed, and counts them", async () => {
    const t = await projectsApp()
    const p = savedProject(ENVELOPE)
    const res = await get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`)
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().content).toMatchObject({
      file: { name: "Wedding", thumbnail: null, items: [{ id: "i1", mediaId: "m1", src: null, label: "Intro" }] },
      removedAddresses: 2,
    })
    expect(res.body).not.toMatch(/https?:|blob:|data:|cdn\.example/)
  })

  it("with a version, reads that version's content, rebuilt and verified", async () => {
    const t = await projectsApp()
    const p = savedProject(ENVELOPE)
    versionOf(p, 3, { format: 1, projectJson: { name: "Earlier" }, media: { m9: { ref: "r9", name: "old.mov", type: "video/quicktime", deviceOnly: true } } })
    const res = await get(t, `/v1/editor-agent/internal/projects/${p.id}?version=3&withFile=1`)
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().content).toEqual({
      version: 3,
      media: [{ mediaId: "m9", name: "old.mov", type: "video/quicktime", assetId: null, onOneDeviceOnly: true }],
      file: { name: "Earlier" },
      removedAddresses: 0,
    })
  })

  it("a version the project does not have answers version_not_found", async () => {
    const t = await projectsApp()
    const p = savedProject(ENVELOPE)
    const res = await get(t, `/v1/editor-agent/internal/projects/${p.id}?version=9`)
    expect([res.statusCode, res.json().error.code]).toEqual([404, "version_not_found"])
    expect(res.json().error.recovery).toContain("get_editor_project")
  })

  it("another account's project answers exactly as one that does not exist, its versions included", async () => {
    const t = await projectsApp()
    const theirs = savedProject(ENVELOPE, {}, OTHER)
    versionOf(theirs, 1, ENVELOPE)
    const missing = randomUUID()
    const a = await get(t, `/v1/editor-agent/internal/projects/${theirs.id}`)
    const b = await get(t, `/v1/editor-agent/internal/projects/${missing}`)
    const c = await get(t, `/v1/editor-agent/internal/projects/${theirs.id}?version=1`)
    for (const res of [a, b, c]) expect([res.statusCode, res.json().error.code]).toEqual([404, "project_not_found"])
    expect(a.json().error.message).toBe(b.json().error.message)
    expect((await get(t, "/v1/editor-agent/internal/projects/not-a-uuid")).json().error.code).toBe("project_not_found")
  })

  it("a file over 96 KB once its addresses are removed answers file_too_large, with its size", async () => {
    const t = await projectsApp()
    const p = savedProject({ format: 1, projectJson: { captions: Array.from({ length: 6_000 }, (_, n) => `caption number ${n} of a long talk`) }, media: {} })
    const res = await get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`)
    expect([res.statusCode, res.json().error.code]).toEqual([413, "file_too_large"])
    expect(res.json().error.details).toEqual({ limit: 96 * 1024 })
    // Without the file it reads as any project does.
    expect((await get(t, `/v1/editor-agent/internal/projects/${p.id}`)).statusCode).toBe(200)
  })

  it("a project never saved has no media and no file", async () => {
    const t = await projectsApp()
    const p = seedProject({ user_id: ME, name: "New" })
    const res = await get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`)
    expect(res.json().content).toEqual({ version: null, media: [], file: null, removedAddresses: 0 })
  })

  it("a saved file missing from storage answers project_unreadable, never other content", async () => {
    const t = await projectsApp()
    const p = savedProject(ENVELOPE)
    storage.objects.delete(p.blob_key!)
    const res = await get(t, `/v1/editor-agent/internal/projects/${p.id}`)
    expect([res.statusCode, res.json().error.code]).toEqual([500, "project_unreadable"])
  })

  it("one read of stored bytes at a time per account: another account's read is not held back by it", async () => {
    const t = await projectsApp({ turnWaitMs: 50 })
    const mine = savedProject(ENVELOPE)
    const theirs = savedProject({ ...ENVELOPE, projectJson: { name: "Theirs" } }, {}, OTHER)
    // A read of mine is running.
    const release = gates.heavyTurn(ME)
    const busy = await get(t, `/v1/editor-agent/internal/projects/${mine.id}?withFile=true`)
    expect([busy.statusCode, busy.json().error.code]).toEqual([429, "busy"])
    expect(busy.headers["retry-after"]).toBe("1")
    expect((await get(t, `/v1/editor-agent/internal/projects/${theirs.id}?withFile=true`, { userId: OTHER })).statusCode).toBe(200)
    release()
    expect((await get(t, `/v1/editor-agent/internal/projects/${mine.id}`)).statusCode).toBe(200)
  })

  it("the instance's agent-read slot is shared fairly: a read waits for it while another account's read runs, then runs, and is busy only past its wait", async () => {
    const t = await projectsApp({ turnWaitMs: 2_000 })
    const mine = savedProject(ENVELOPE)
    // Another account's read holds the one slot; it ends a moment later.
    const theirs = await queue.take(OTHER, 1_000)
    setTimeout(theirs, 100)
    expect((await get(t, `/v1/editor-agent/internal/projects/${mine.id}?withFile=true`)).statusCode).toBe(200)
  })

  it("past its wait for the shared slot a read is busy, with when to ask again; the list never waits for it", async () => {
    const t = await projectsApp({ turnWaitMs: 50 })
    const mine = savedProject(ENVELOPE)
    const held = await queue.take(OTHER, 1_000)
    const busy = await get(t, `/v1/editor-agent/internal/projects/${mine.id}?withFile=true`)
    expect([busy.statusCode, busy.json().error.code, busy.headers["retry-after"]]).toEqual([429, "busy", "1"])
    expect((await get(t, "/v1/editor-agent/internal/projects")).statusCode).toBe(200)
    held()
  })

  it("a read without the file answers from the summary kept for its content: nothing stored is read and the turn is not taken", async () => {
    const t = await projectsApp({ turnWaitMs: 50 })
    const p = savedProject(ENVELOPE)
    versionOf(p, 2, { format: 1, projectJson: {}, media: { m7: { ref: "r", name: "old.mov", type: "video/quicktime", deviceOnly: true } } })
    const first = (await get(t, `/v1/editor-agent/internal/projects/${p.id}`)).json()
    const firstVersion = (await get(t, `/v1/editor-agent/internal/projects/${p.id}?version=2`)).json()
    // Nothing stored can be read now, and another account's read holds the instance's slot.
    storage.objects.clear()
    const release = await queue.take(OTHER, 1_000)
    const again = await get(t, `/v1/editor-agent/internal/projects/${p.id}`)
    expect(again.statusCode, again.body).toBe(200)
    expect(again.json().content).toEqual(first.content)
    expect((await get(t, `/v1/editor-agent/internal/projects/${p.id}?version=2`)).json().content).toEqual(firstVersion.content)
    // The file itself is always read, from storage first (outside the slot): here it is gone.
    expect((await get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`)).json().error.code).toBe("project_unreadable")
    release()
  })

  it("a slow storage read never holds the shared slot: another account's read runs meanwhile", async () => {
    const t = await projectsApp({ turnWaitMs: 2_000 })
    const mine = savedProject(ENVELOPE)
    const theirs = savedProject({ ...ENVELOPE, projectJson: { name: "Theirs" } }, {}, OTHER)
    // My read's storage read stalls until released; meanwhile no slot is held, and the other account's read runs.
    let stalled = false
    let unstall: () => void = () => undefined
    storage.beforeRead = () => {
      stalled = true
      return new Promise<void>((resolve) => (unstall = resolve))
    }
    const slow = get(t, `/v1/editor-agent/internal/projects/${mine.id}?withFile=true`)
    await vi.waitFor(() => expect(stalled).toBe(true))
    expect(queue.running()).toBe(0)
    expect((await get(t, `/v1/editor-agent/internal/projects/${theirs.id}?withFile=true`, { userId: OTHER })).statusCode).toBe(200)
    unstall()
    expect((await slow).statusCode).toBe(200)
  })

  it("two accounts' heavy jobs never run at once: a save always has a heavy-work thread", async () => {
    let running = 0
    let most = 0
    const watched = createAgentReadQueue({ slots: 1, holdMaxMs: 60_000 })
    queue = {
      running: () => watched.running(),
      take: async (account, waitMs) => {
        const done = await watched.take(account, waitMs)
        most = Math.max(most, ++running)
        return () => {
          running--
          done()
        }
      },
    }
    const t = await projectsApp({ turnWaitMs: 5_000, slotWaitMs: 5_000 })
    const projects = [ME, OTHER].flatMap((user) => [0, 1, 2].map((n) => ({ user, p: savedProject({ ...ENVELOPE, projectJson: { name: `P${n}` } }, {}, user) })))
    for (const { user, p } of projects) versionOf(p, 1, { ...ENVELOPE, projectJson: { name: "v1" } })
    const results = await Promise.all(projects.flatMap(({ user, p }) => [get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`, { userId: user }), get(t, `/v1/editor-agent/internal/projects/${p.id}?version=1&withFile=true`, { userId: user })]))
    expect(results.map((r) => r.statusCode).filter((code) => code !== 200 && code !== 429)).toEqual([])
    expect(results.some((r) => r.statusCode === 200)).toBe(true)
    expect(most).toBe(1)
  })

  it("a read waits a moment for its account's turn rather than being refused at once", async () => {
    const t = await projectsApp({ turnWaitMs: 2_000 })
    const p = savedProject(ENVELOPE)
    const release = gates.heavyTurn(ME)
    setTimeout(release, 100)
    expect((await get(t, `/v1/editor-agent/internal/projects/${p.id}`)).statusCode).toBe(200)
  })
})

describe("who may read", () => {
  it("an API key's connection is refused, anything but the MCP hop of an OAuth app finds no route, and editor:read is needed", async () => {
    const t = await projectsApp()
    const p = savedProject(ENVELOPE)
    for (const url of ["/v1/editor-agent/internal/projects", `/v1/editor-agent/internal/projects/${p.id}`]) {
      const key = await get(t, url, { credential: "api_token" })
      expect([key.statusCode, key.json().error.code], url).toEqual([403, "personal_key_refused"])
      expect((await get(t, url, { credential: null })).statusCode, url).toBe(404)
      expect((await get(t, url, { app: null })).statusCode, url).toBe(404)
      const person = await t.app.inject({ method: "GET", url, headers: { "x-test-user": ME, "x-test-kind": "jwt" } })
      expect(person.statusCode, url).toBe(404)
      const noEditor = await get(t, url, { scopes: ["workflows:read", "assets:read"] })
      expect([noEditor.statusCode, noEditor.json().error.code], url).toEqual([403, "editor_not_granted"])
      // editor:read alone reads.
      expect((await get(t, url, { scopes: ["editor:read"] })).statusCode, url).toBe(200)
    }
  })
})

describe("what one account may read", () => {
  it(`lists and reads ${PROJECT_READS_PER_MINUTE} a minute together, then projects_rate_limited with when to ask again`, async () => {
    const t = await projectsApp()
    for (let n = 0; n < PROJECT_READS_PER_MINUTE; n++) expect((await get(t, "/v1/editor-agent/internal/projects")).statusCode).toBe(200)
    const res = await get(t, "/v1/editor-agent/internal/projects")
    expect([res.statusCode, res.json().error.code]).toEqual([429, "projects_rate_limited"])
    expect(res.json().error.details).toEqual({ retryAfterSeconds: expect.any(Number), scope: "reads" })
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0)
    // Another account's allowance is its own.
    expect((await get(t, "/v1/editor-agent/internal/projects", { userId: OTHER })).statusCode).toBe(200)
  })

  it(`reads a file or an earlier version ${PROJECT_FILE_READS_PER_MINUTE} a minute`, async () => {
    const t = await projectsApp()
    const p = savedProject(ENVELOPE)
    for (let n = 0; n < PROJECT_FILE_READS_PER_MINUTE; n++) expect((await get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`)).statusCode).toBe(200)
    const res = await get(t, `/v1/editor-agent/internal/projects/${p.id}?version=1`)
    expect([res.statusCode, res.json().error.code, res.json().error.details.scope]).toEqual([429, "projects_rate_limited", "file"])
    // A read without the file is not one of them.
    expect((await get(t, `/v1/editor-agent/internal/projects/${p.id}`)).statusCode).toBe(200)
  })

  it("a malformed project id is refused as one that does not exist, before it is counted: it costs nothing", async () => {
    const t = await projectsApp()
    const p = savedProject(ENVELOPE)
    for (let n = 0; n < PROJECT_READS_PER_MINUTE + 5; n++) {
      const res = await get(t, `/v1/editor-agent/internal/projects/not-a-uuid?withFile=true`)
      expect([res.statusCode, res.json().error.code], `${n}`).toEqual([404, "project_not_found"])
    }
    // Every read and every file read of the minute is still there.
    for (let n = 0; n < PROJECT_FILE_READS_PER_MINUTE; n++) expect((await get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`)).statusCode, `${n}`).toBe(200)
  })
})

describe("logs", () => {
  it("no request writes a project's name, the name filter, or the file's content to a log", async () => {
    const lines: string[] = []
    const logStream = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk))
        done()
      },
    })
    // Requests are logged with the app's own serializer (editor-agent-test-app.ts, as app.ts sets it).
    const t = await projectsApp({ logStream })
    const p = savedProject({ ...ENVELOPE, projectJson: { ...ENVELOPE.projectJson, items: [{ id: "i1", text: "Secret caption words" }] } }, { name: "Private wedding" })
    await get(t, "/v1/editor-agent/internal/projects?nameContains=Private%20wedding")
    await get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`)
    storage.objects.delete(p.blob_key!)
    await get(t, `/v1/editor-agent/internal/projects/${p.id}?withFile=true`)
    const logged = lines.join("\n")
    expect(logged.length).toBeGreaterThan(0)
    expect(logged).not.toMatch(/Private|wedding|Secret caption|intro\.mov|asset-1/i)
    expect(requestLogSerializer({ method: "GET", url: "/v1/editor-agent/internal/projects?nameContains=Private%20wedding" }).url).not.toMatch(/Private/)
  })
})
