import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify from "fastify"
import { randomBytes, randomUUID } from "node:crypto"

vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./editor-projects-fakes.js")).fakeSupabase }))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))

import { db, seedProject, storage, type ProjectRow, type VersionRow } from "./editor-projects-fakes.js"
import { editorProjectRoutes } from "../editor-projects.js"
import { versionIsCurrent } from "../../lib/editor-projects/rows.js"
import { __heavyJobsStartedForTests } from "../../lib/editor-projects/heavy.js"
import {
  ME, OTHER, TAB, asCaller, envelope, heldProject, json, putFile, saveWhole, startApp, stopApp, type Caller,
} from "./editor-projects-harness.js"

/**
 * `GET /v1/editor-projects/:id/versions/:n/current`: whether version n is the
 * project's current content (`{ current, revision }`), without any hash
 * leaving the server. Row reads only; the project's hash and revision from one
 * read of its row; refused and not found exactly as the version read
 * (`GET /:id/file?version=n`) is.
 */

beforeEach(startApp)
afterEach(stopApp)

const currentOf = (p: ProjectRow | string, n: number | string, user = ME) =>
  json("GET", `/v1/editor-projects/${typeof p === "string" ? p : p.id}/versions/${n}/current`, undefined, user)
/** The sibling read: version n's file. */
const versionRead = (p: ProjectRow | string, n: number | string, user = ME) =>
  json("GET", `/v1/editor-projects/${typeof p === "string" ? p : p.id}/file?version=${n}`, undefined, user)
const restore = (p: ProjectRow, n: number) => json("POST", `/v1/editor-projects/${p.id}/versions/${n}/restore`, { holder: TAB })

async function cut(p: ProjectRow, label = "Edit"): Promise<number> {
  const res = await json("POST", `/v1/editor-projects/${p.id}/versions`, { label, author: "you", holder: TAB })
  expect(res.statusCode, res.body).toBe(200)
  return res.json().number
}

/** The answer, checked to be exactly the two fields. */
async function answer(p: ProjectRow, n: number): Promise<{ current: boolean; revision: number }> {
  const res = await currentOf(p, n)
  expect(res.statusCode, res.body).toBe(200)
  const body = res.json()
  expect(Object.keys(body).sort()).toEqual(["current", "revision"])
  expect(typeof body.current).toBe("boolean")
  expect(typeof body.revision).toBe("number")
  return body
}

const versionOf = (p: ProjectRow, n: number) => db.versions.find((v) => v.project_id === p.id && v.number === n)

/** A project big and varied enough that a small change is stored as a patch version. */
function bigProject(title = "Cut") {
  return { title, clips: Array.from({ length: 120 }, (_, i) => ({ id: `clip-${i}`, start: i * 2, note: randomBytes(12).toString("hex") })) }
}

/** Everything a request could change: rows, database calls, stored files. */
const stateOf = () =>
  JSON.stringify({
    projects: db.projects,
    versions: db.versions,
    rpcCalls: db.rpcCalls.length,
    versionWrites: db.versionWrites,
    puts: storage.puts.length,
    deleted: storage.deleted.length,
    objects: [...storage.objects.keys()].sort(),
  })

const HEAVY_KINDS = ["content", "patch", "verify", "diff", "version", "names", "agentRead"] as const
const heavyJobs = () => HEAVY_KINDS.reduce((n, kind) => n + __heavyJobsStartedForTests(kind), 0)

describe("whether a version is the project's current content", () => {
  it("true when version n holds the saved content, false once the saved content differs; never a hash or a key in the answer", async () => {
    const p = heldProject()
    const a = await saveWhole(p, { a: 1 })
    expect(await cut(p)).toBe(1)
    expect(await answer(p, 1)).toEqual({ current: true, revision: 1 })
    const b = await saveWhole(p, { a: 2 })
    expect(await answer(p, 1)).toEqual({ current: false, revision: 2 })
    expect(await cut(p)).toBe(2)
    expect(await answer(p, 2)).toEqual({ current: true, revision: 2 })
    const raw = (await currentOf(p, 1)).body
    for (const secret of [a.hash, b.hash, p.blob_key!, ...db.versions.map((v) => v.blob_key)]) expect(raw).not.toContain(secret)
  })

  it("false, then true, around a restore: version n is current at the restore's revision, the kept state is not", async () => {
    const p = heldProject()
    await saveWhole(p, { a: 1 })
    await cut(p)
    await saveWhole(p, { a: 2 })
    expect(await answer(p, 1)).toEqual({ current: false, revision: 2 })
    const restored = await restore(p, 1)
    expect(restored.json()).toEqual({ revision: 3 })
    expect(versionOf(p, 2)!.label).toBe("Before restore")
    expect(await answer(p, 1)).toEqual({ current: true, revision: 3 })
    expect(await answer(p, 2)).toEqual({ current: false, revision: 3 })
    // A second restore of the same version changes nothing, and neither does the answer.
    expect((await restore(p, 1)).json()).toEqual({ revision: 3, unchanged: true })
    expect(await answer(p, 1)).toEqual({ current: true, revision: 3 })
  })

  it("a save that changes nothing leaves the answer as it was; one that changes the content makes it false at the new revision", async () => {
    const p = heldProject()
    await saveWhole(p, { a: 1 })
    await cut(p)
    await saveWhole(p, { a: 1 })
    expect(p.revision).toBe(1)
    expect(await answer(p, 1)).toEqual({ current: true, revision: 1 })
    await saveWhole(p, { a: 2 })
    expect(await answer(p, 1)).toEqual({ current: false, revision: 2 })
    // The content again, at a later revision: it is the content that is compared, not the revision.
    await saveWhole(p, { a: 1 })
    expect(await answer(p, 1)).toEqual({ current: true, revision: 3 })
  })

  it("a version stored as a patch, a \"Before restore\" version and a repairing restore compare by the whole content", async () => {
    const p = heldProject()
    const first = bigProject()
    await saveWhole(p, first)
    await cut(p)
    await saveWhole(p, { ...first, title: "Cut 2" })
    await cut(p)
    expect(versionOf(p, 2)).toMatchObject({ kind: "patch", base_number: 1 })
    expect(await answer(p, 2)).toEqual({ current: true, revision: 2 })
    await saveWhole(p, { ...first, title: "Cut 3" })
    expect(await answer(p, 2)).toEqual({ current: false, revision: 3 })
    // Restoring the patch version: the content it rebuilds to is current, the kept state (version 3) is not.
    expect((await restore(p, 2)).json()).toEqual({ revision: 4 })
    expect(versionOf(p, 3)!.label).toBe("Before restore")
    expect(await answer(p, 2)).toEqual({ current: true, revision: 4 })
    expect(await answer(p, 3)).toEqual({ current: false, revision: 4 })
    // A repair: the saved file is gone, so restoring version 3 keeps no state and saves version 3 over it.
    storage.objects.delete(p.blob_key!)
    expect((await restore(p, 3)).json()).toEqual({ revision: 5, repaired: true })
    expect(await answer(p, 3)).toEqual({ current: true, revision: 5 })
    expect(await answer(p, 2)).toEqual({ current: false, revision: 5 })
  })

  it("one consistent answer: a save landing between the project's read and the version's changes neither half of it", async () => {
    const p = heldProject()
    const a = await saveWhole(p, { a: 1 })
    await cut(p)
    await saveWhole(p, { a: 2 })
    // The save of version 1's content lands just as the version row is read (as editor_project_save writes it: both columns at once).
    const landAt = (hash: string) => {
      let landed = false
      db.onVersionRead = (columns) => {
        if (!landed && columns === "content_hash") {
          landed = true
          Object.assign(db.projects.find((row) => row.id === p.id)!, { content_hash: hash, revision: p.revision + 1 })
        }
        return null
      }
    }
    landAt(a.hash)
    // Either moment, whole: never the old revision with the new content's answer, nor the new revision with the old one's.
    const during = await answer(p, 1)
    expect([{ current: false, revision: 2 }, { current: true, revision: 3 }]).toContainEqual(during)
    db.onVersionRead = null
    expect(await answer(p, 1)).toEqual({ current: true, revision: 3 })
    // And the other way: the saved content moves away from version 1 meanwhile.
    landAt("f".repeat(64))
    expect([{ current: true, revision: 3 }, { current: false, revision: 4 }]).toContainEqual(await answer(p, 1))
    db.onVersionRead = null
    expect(await answer(p, 1)).toEqual({ current: false, revision: 4 })
  })

  it("asked while a restore is saving, it is answered at once (never busy) from one moment: before the restore lands", async () => {
    const p = heldProject()
    await saveWhole(p, { a: 1 })
    await cut(p)
    await saveWhole(p, { a: 2 })
    const seen: Array<{ status: number; body: unknown }> = []
    // The restore holds the user's heavy turn on this instance while its save is in the database.
    db.beforeSave = async () => {
      for (const n of [1, 2]) {
        const res = await currentOf(p, n)
        seen.push({ status: res.statusCode, body: res.json() })
      }
    }
    expect((await restore(p, 1)).json()).toEqual({ revision: 3 })
    expect(seen).toEqual([
      { status: 200, body: { current: false, revision: 2 } },
      // The "Before restore" version, already cut: the content saved now.
      { status: 200, body: { current: true, revision: 2 } },
    ])
    expect(await answer(p, 1)).toEqual({ current: true, revision: 3 })
  })

  it("row reads only: no stored file is read, no heavy work runs, and nothing is written", async () => {
    const p = heldProject()
    await saveWhole(p, bigProject())
    await cut(p)
    const before = stateOf()
    const jobs = heavyJobs()
    const touched: string[] = []
    storage.beforeRead = () => void touched.push("read")
    storage.beforeStream = () => void touched.push("stream")
    for (const n of [1, 2, 1]) await currentOf(p, n)
    await json("HEAD", `/v1/editor-projects/${p.id}/versions/1/current`)
    expect(touched).toEqual([])
    expect(heavyJobs()).toBe(jobs)
    expect(stateOf()).toBe(before)
  })
})

describe("refused and not found exactly as the version read is", () => {
  /** Both reads of version n, as the same caller: status and body (the version read's 200 is the file's gzip: no body here). */
  async function both(p: ProjectRow | string, n: number | string, user = ME) {
    const [mine, sibling] = [await currentOf(p, n, user), await versionRead(p, n, user)]
    const bodyOf = (res: typeof mine) => (String(res.headers["content-type"] ?? "").startsWith("application/json") ? res.json() : null)
    return { mine: { status: mine.statusCode, body: bodyOf(mine) }, sibling: { status: sibling.statusCode, body: bodyOf(sibling) } }
  }

  it("another person's project, a deleted one, a missing one, one never saved, a missing version and a malformed id: 404 not_found, and no version row read", async () => {
    const theirs = seedProject({ user_id: OTHER, holder_id: TAB, holder_seen_at: new Date().toISOString() })
    const deleted = heldProject()
    const unsaved = heldProject()
    const mine = heldProject()
    for (const p of [theirs, deleted, mine]) {
      // Saved and versioned, each by its own owner.
      const e = envelope({ a: p.id })
      const saved = await putFile(p.id, e.gz, e.hash, {}, p.user_id)
      expect(saved.statusCode, saved.body).toBe(200)
      const cutRes = await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "Edit", author: "you", holder: TAB }, p.user_id)
      expect(cutRes.json()).toEqual({ number: 1 })
    }
    deleted.deleted_at = new Date().toISOString()
    const before = stateOf()
    let versionReads = 0
    db.onVersionRead = () => {
      versionReads++
      return null
    }
    const notFound = { status: 404, body: { error: "not_found" } }
    for (const [label, p, n] of [
      ["another person's", theirs, 1],
      ["deleted", deleted, 1],
      ["missing", randomUUID(), 1],
      ["never saved", unsaved, 1],
      ["malformed id", "not-a-uuid", 1],
      ["malformed id, malformed version", "not-a-uuid", "abc"],
    ] as const) {
      const r = await both(p, n)
      expect(r.mine, label).toEqual(notFound)
      expect(r.sibling, label).toEqual(notFound)
    }
    expect(versionReads).toBe(0)
    // A version the project does not have (the largest number there can be included).
    for (const n of [2, 2_147_483_647]) {
      const r = await both(mine, n)
      expect(r.mine, String(n)).toEqual(notFound)
      expect(r.sibling, String(n)).toEqual(notFound)
    }
    db.onVersionRead = null
    expect(stateOf()).toBe(before)
    // The owner is answered.
    expect((await currentOf(theirs, 1, OTHER)).json()).toEqual({ current: true, revision: 1 })
  })

  it("a version that is not a whole number from 1 to 2147483647 is 400, with the version read's own answer", async () => {
    const p = heldProject()
    await saveWhole(p, { a: 1 })
    await cut(p)
    for (const n of ["0", "-1", "1.5", "abc", "1e3", "0x10", "01", " 1", "2147483648", "99999999999"]) {
      const r = await both(p, encodeURIComponent(n))
      expect(r.mine.status, n).toBe(400)
      expect(r.mine.body, n).toEqual(r.sibling.body)
      expect(r.mine.body.error, n).toBe("validation_error")
    }
  })

  it("who may ask: as on the version read — a session and a personal API key are answered, an app needs editor:read", async () => {
    const p = heldProject()
    await saveWhole(p, { a: 1 })
    await cut(p)
    const callers: Array<[string, Caller, number]> = [
      ["session", { kind: "session" }, 200],
      ["personal API key", { kind: "api_token" }, 200],
      ["app without editor:read", { kind: "app", scopes: ["assets:read", "assets:write", "editor:write"] }, 403],
      ["app with editor:read", { kind: "app", scopes: ["editor:read"] }, 200],
    ]
    for (const [label, caller, status] of callers) {
      const before = stateOf()
      const r = await asCaller(caller, () => both(p, 1))
      expect(r.mine.status, label).toBe(status)
      expect(r.sibling.status, label).toBe(status)
      if (status === 200) expect(r.mine.body, label).toEqual({ current: true, revision: 1 })
      else expect(r.mine.body, label).toEqual(r.sibling.body)
      expect(stateOf(), label).toBe(before)
    }
  })

  it("asks only the project named: another of the caller's projects with that version number and the same content answers nothing for it", async () => {
    // A: versions 1 and 2, version 2 holding content H, then moved on. B: H saved now, and only a version 1.
    const a = heldProject()
    const b = heldProject()
    await saveWhole(a, { x: 1 })
    expect(await cut(a)).toBe(1)
    const h = await saveWhole(a, { shared: true })
    expect(await cut(a)).toBe(2)
    await saveWhole(a, { x: 3 })
    await saveWhole(b, { shared: true })
    expect(await cut(b)).toBe(1)
    expect(versionOf(a, 2)!.content_hash).toBe(h.hash)
    expect(b.content_hash).toBe(h.hash)
    // B has no version 2: not found, exactly as B's version read answers it, though A's version 2 is B's content.
    const r = await both(b, 2)
    expect(r.mine).toEqual({ status: 404, body: { error: "not_found" } })
    expect(r.mine).toEqual(r.sibling)
    // A's version 2 is answered from A alone: A's content moved on.
    expect(await answer(a, 2)).toEqual({ current: false, revision: 3 })
    expect(await answer(b, 1)).toEqual({ current: true, revision: 1 })
  })

  it("a deployment without the private bucket answers 503 not_available, as the version read does", async () => {
    const p = heldProject()
    await saveWhole(p, { a: 1 })
    await cut(p)
    storage.configured = false
    const r = await both(p, 1)
    expect(r.mine).toEqual({ status: 503, body: { error: "not_available" } })
    expect(r.mine).toEqual(r.sibling)
  })

  it("carries the light reads' rate limits (none of its own), unlike the version read", async () => {
    const configs: Record<string, unknown> = {}
    const probe = Fastify({ logger: false })
    probe.addHook("onRoute", (opts) => {
      if (opts.method === "GET") configs[opts.url] = (opts.config as { rateLimit?: unknown } | undefined)?.rateLimit
    })
    await probe.register(editorProjectRoutes)
    await probe.ready()
    await probe.close()
    expect("/v1/editor-projects/:id/versions/:n/current" in configs).toBe(true)
    expect(configs["/v1/editor-projects/:id/versions/:n/current"]).toBeUndefined()
    expect(configs["/v1/editor-projects/:id"]).toBeUndefined()
    expect(configs["/v1/editor-projects/:id/file"]).toBeDefined()
  })
})

describe("versionIsCurrent (the store)", () => {
  const HASH_A = "a".repeat(64)
  const HASH_B = "b".repeat(64)

  function seedVersion(p: ProjectRow, number: number, contentHash: string, kind: "full" | "patch" = "full"): VersionRow {
    const row: VersionRow = {
      id: randomUUID(),
      project_id: p.id,
      number,
      label: "Edit",
      author: "you",
      kind,
      base_number: kind === "patch" ? 1 : null,
      content_hash: contentHash,
      size_bytes: 10,
      blob_key: `editor-projects/${p.user_id}/${p.id}/v-${randomUUID()}.json.gz`,
      created_at: new Date().toISOString(),
    }
    db.versions.push(row)
    return row
  }

  it("compares the version's hash with the project's, and answers the project's revision as a number", async () => {
    // A revision as the database client may hand a BIGINT back: a string.
    const p = seedProject({ user_id: ME, content_hash: HASH_A, revision: "7" as unknown as number })
    seedVersion(p, 1, HASH_A)
    seedVersion(p, 2, HASH_B, "patch")
    expect(await versionIsCurrent(ME, p.id, 1)).toEqual({ current: true, revision: 7 })
    expect(await versionIsCurrent(ME, p.id, 2)).toEqual({ current: false, revision: 7 })
  })

  it("null for another person's project, a deleted one, a missing one, one never saved, and a version it does not have", async () => {
    const theirs = seedProject({ user_id: OTHER, content_hash: HASH_A, revision: 1 })
    const deleted = seedProject({ user_id: ME, content_hash: HASH_A, revision: 1, deleted_at: new Date().toISOString() })
    const unsaved = seedProject({ user_id: ME })
    const mine = seedProject({ user_id: ME, content_hash: HASH_A, revision: 1 })
    for (const p of [theirs, deleted, unsaved, mine]) seedVersion(p, 1, HASH_A)
    expect(await versionIsCurrent(ME, theirs.id, 1)).toBeNull()
    expect(await versionIsCurrent(ME, deleted.id, 1)).toBeNull()
    expect(await versionIsCurrent(ME, randomUUID(), 1)).toBeNull()
    expect(await versionIsCurrent(ME, unsaved.id, 1)).toBeNull()
    expect(await versionIsCurrent(ME, mine.id, 2)).toBeNull()
    expect(await versionIsCurrent(OTHER, theirs.id, 1)).toEqual({ current: true, revision: 1 })
  })

  it("a hash not in the stored form never compares as current, even when it names the same content", async () => {
    const p = seedProject({ user_id: ME, content_hash: HASH_A, revision: 1 })
    seedVersion(p, 1, HASH_A.toUpperCase())
    seedVersion(p, 2, `${HASH_A} `)
    expect(await versionIsCurrent(ME, p.id, 1)).toEqual({ current: false, revision: 1 })
    expect(await versionIsCurrent(ME, p.id, 2)).toEqual({ current: false, revision: 1 })
  })

  it("the same value on both sides that is not in the stored form is not current: never a guess", async () => {
    // Values neither column's check would take: equal to each other, so only the form decides.
    for (const value of [HASH_A.toUpperCase(), "a".repeat(63), `${HASH_A} `, "not-a-hash"]) {
      db.reset()
      const p = seedProject({ user_id: ME, content_hash: value, revision: 2 })
      seedVersion(p, 1, value)
      expect(await versionIsCurrent(ME, p.id, 1), value).toEqual({ current: false, revision: 2 })
    }
  })

  it("reads the version from the project named only: another of the caller's projects never answers for it", async () => {
    // A has version 2 with hash H; B's saved content is H and B has no version 2.
    const a = seedProject({ user_id: ME, content_hash: HASH_B, revision: 6 })
    const b = seedProject({ user_id: ME, content_hash: HASH_A, revision: 2 })
    seedVersion(a, 1, HASH_B)
    seedVersion(a, 2, HASH_A, "patch")
    seedVersion(b, 1, HASH_A)
    expect(await versionIsCurrent(ME, b.id, 2)).toBeNull()
    expect(await versionIsCurrent(ME, a.id, 2)).toEqual({ current: false, revision: 6 })
    expect(await versionIsCurrent(ME, b.id, 1)).toEqual({ current: true, revision: 2 })
  })

  it("reads the project's row once, then the version's hash alone: a save between them changes neither half", async () => {
    const p = seedProject({ user_id: ME, content_hash: HASH_B, revision: 4 })
    seedVersion(p, 1, HASH_A)
    const columns: Array<string | null> = []
    db.onVersionRead = (selected) => {
      columns.push(selected)
      if (columns.length === 1) Object.assign(p, { content_hash: HASH_A, revision: 5 })
      return null
    }
    expect([{ current: false, revision: 4 }, { current: true, revision: 5 }]).toContainEqual(await versionIsCurrent(ME, p.id, 1))
    // Only the hash is read from the version row (never its key).
    expect(columns).toEqual(["content_hash"])
    expect(await versionIsCurrent(ME, p.id, 1)).toEqual({ current: true, revision: 5 })
  })

  it("throws the database's error as it came (the route maps it)", async () => {
    const p = seedProject({ user_id: ME, content_hash: HASH_A, revision: 1 })
    seedVersion(p, 1, HASH_A)
    db.onVersionRead = () => ({ code: "08006", message: "connection lost" })
    await expect(versionIsCurrent(ME, p.id, 1)).rejects.toMatchObject({ code: "08006" })
    db.onVersionRead = null
    db.missing = { code: "42P01", message: 'relation "editor_projects" does not exist' }
    await expect(versionIsCurrent(ME, p.id, 1)).rejects.toMatchObject({ code: "42P01" })
  })
})
