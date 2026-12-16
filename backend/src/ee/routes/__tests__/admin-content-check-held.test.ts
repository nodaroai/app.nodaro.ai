/**
 * Admin → Content Check's held files (decided 2026-12-09): a blocked check's
 * files kept for review, listed and served to admins alone.
 *
 * What must hold:
 *  - any admin may read them (the page's other reads' gate); anyone else is
 *    refused before anything is read;
 *  - the manifest names counts, kinds, sizes, the state and the expiry: never
 *    a key, a source key or an address;
 *  - a file is served only while its record holds it, at a key in the shape
 *    the hold writes for that record's job, and only after its admin_actions
 *    row is written; an audit row that cannot be written serves nothing (503);
 *    every request that streams is recorded, a ranged one too;
 *  - it is served private, never cached, nosniff, sandboxed, inline only as a
 *    media type a browser does not run, else as a download.
 */
import Fastify, { type FastifyInstance } from "fastify"
import { Readable } from "node:stream"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const JOB = "11111111-2222-4333-8444-555555555555"
const CHECK = "00000000-0000-4000-8000-0000000000c1"
const ADMIN = "00000000-0000-4000-8000-0000000000ad"
const KEY_0 = `held/content-check/${JOB}/${"a".repeat(32)}/${JOB}.mp4`
const KEY_1 = `held/content-check/${JOB}/${"b".repeat(32)}/${JOB}.png`

const h = vi.hoisted(() => ({
  admin: true,
  order: [] as string[],
  auditFails: false,
  audits: [] as Array<Record<string, unknown>>,
  record: null as unknown,
  stored: { contentType: "video/mp4" as string | null, contentRange: null as string | null },
  list: { total: 0, rows: [] } as { total: number; rows: unknown[] },
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn((table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        h.order.push(`audit:${table}`)
        h.audits.push(row)
        return { error: h.auditFails ? { message: "down" } : null }
      },
    })),
    rpc: vi.fn(async () => ({ data: h.list, error: null })),
  },
}))
vi.mock("@/lib/runtime-env.js", () => ({ getRuntimeEnv: () => "env-a" }))
vi.mock("@/lib/app-settings.js", () => ({ invalidateSettingsCache: () => {} }))
vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (_req: unknown, reply: { status: (code: number) => { send: (body: unknown) => unknown } }) => {
    if (!h.admin) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))
const hold = vi.hoisted(() => ({
  readHold: vi.fn(async (_id: string) => h.record),
  readHoldStates: vi.fn(async (_ids: readonly string[]) => new Map<string, { state: string; heldCount: number }>()),
}))
vi.mock("@/lib/content-check-hold.js", () => hold)
const storage = vi.hoisted(() => ({
  streamHeldR2Object: vi.fn(async (_key: string, opts: { range?: string } = {}) => {
    h.order.push("stream")
    return {
      body: Readable.from([Buffer.from("bytes")]),
      contentType: h.stored.contentType,
      contentLength: 5,
      contentRange: opts.range ? (h.stored.contentRange ?? "bytes 0-4/5") : null,
    }
  }),
}))
vi.mock("@/lib/storage.js", () => storage)

import { adminContentCheckRoutes } from "../admin-content-check.js"

const future = () => new Date(Date.now() + 86_400_000).toISOString()
function heldRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    checkId: CHECK,
    jobId: JOB,
    state: "held",
    keys: [KEY_0, KEY_1],
    sources: [
      { source: `videos/${JOB}.mp4`, from: "output", held: true, bytes: 1234, contentType: "video/mp4" },
      { source: `images/${JOB}-master.png`, from: "stored", held: false },
    ],
    heldUntil: future(),
    purgedAt: null,
    createdAt: null,
    ...overrides,
  }
}

let app: FastifyInstance

beforeEach(async () => {
  h.admin = true
  h.order = []
  h.auditFails = false
  h.audits = []
  h.record = heldRecord()
  h.stored = { contentType: "video/mp4", contentRange: null }
  vi.clearAllMocks()
  app = Fastify()
  app.decorateRequest("userId", null as unknown as string)
  app.addHook("onRequest", async (req) => {
    req.userId = ADMIN
  })
  await app.register(adminContentCheckRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const manifest = (id = CHECK) => app.inject({ method: "GET", url: `/v1/admin/content-check/checks/${id}/held` })
const file = (index: number | string, headers: Record<string, string> = {}, id = CHECK) =>
  app.inject({ method: "GET", url: `/v1/admin/content-check/checks/${id}/held/${index}`, headers })

describe("POST /v1/admin/content-check/checks/:id/release", () => {
  const release = (payload = {}) => app.inject({ method: "POST", url: `/v1/admin/content-check/checks/${CHECK}/release`, payload })
  it("refuses a non-admin before reading the record", async () => {
    h.admin = false
    expect((await release()).statusCode).toBe(403)
    expect(hold.readHold).not.toHaveBeenCalled()
  })
  it("never accepts a destination or releases a partially held result", async () => {
    expect((await release({ url: "https://example.test" })).statusCode).toBe(400)
    expect((await release()).statusCode).toBe(409)
    expect(h.order).toEqual([])
  })
})

describe("GET /v1/admin/content-check/checks/:id/held", () => {
  it("lists counts, kinds, sizes, the state and the expiry, and never a key, a source or an address", async () => {
    const res = await manifest()
    expect(res.statusCode).toBe(200)
    const record = h.record as { heldUntil: string }
    expect(res.json()).toEqual({
      data: {
        state: "held",
        heldUntil: record.heldUntil,
        purgedAt: null,
        count: 2,
        heldCount: 1,
        files: [
          { index: 0, kind: "video", sizeBytes: 1234, held: true, from: "output" },
          { index: 1, kind: "image", sizeBytes: null, held: false, from: "stored" },
        ],
      },
    })
    expect(res.body).not.toMatch(/held\/|videos\/|images\/|https?:/)
    expect(hold.readHold).toHaveBeenCalledWith(CHECK)
  })

  it("a check holding nothing says so; one with no record here is 404", async () => {
    h.record = heldRecord({ state: "none", keys: [], sources: [], heldUntil: null })
    expect((await manifest()).json()).toEqual({ data: { state: "none", heldUntil: null, purgedAt: null, count: 0, heldCount: 0, files: [] } })
    h.record = null
    expect((await manifest()).statusCode).toBe(404)
  })

  it("refuses anyone who is not an admin before anything is read, and a malformed id", async () => {
    h.admin = false
    expect((await manifest()).statusCode).toBe(403)
    expect(hold.readHold).not.toHaveBeenCalled()
    h.admin = true
    expect((await manifest("not-a-uuid")).statusCode).toBe(400)
  })
})

describe("GET /v1/admin/content-check/checks/:id/held/:index", () => {
  it("writes the view's audit row first, then streams the file private, never cached, nosniff and sandboxed", async () => {
    const res = await file(0)
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe("bytes")
    expect(h.order).toEqual(["audit:admin_actions", "stream"])
    expect(h.audits).toEqual([{ admin_user_id: ADMIN, action: "content_check_held_view", target_type: "content_check", target_id: CHECK, payload: { jobId: JOB, index: 0, range: null, env: "env-a" } }])
    expect(storage.streamHeldR2Object).toHaveBeenCalledWith(KEY_0, {})
    expect(res.headers).toMatchObject({
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-type": "video/mp4",
      "content-disposition": "inline",
      "accept-ranges": "bytes",
    })
    expect(JSON.stringify(res.headers)).not.toContain("held/")
  })

  it("serves a byte range (206), and records every ranged request too", async () => {
    const first = await file(0, { range: "bytes=0-" })
    expect(first.statusCode).toBe(206)
    expect(first.headers["content-range"]).toBe("bytes 0-4/5")
    expect(storage.streamHeldR2Object).toHaveBeenCalledWith(KEY_0, { range: "bytes=0-" })
    await file(0, { range: "bytes=100-200" })
    expect(h.audits.map((a) => (a.payload as { range: unknown }).range)).toEqual(["bytes=0-", "bytes=100-200"])
    // A range that is not a single plain one is not passed on.
    await file(0, { range: "bytes=0-1,5-9" })
    expect(storage.streamHeldR2Object).toHaveBeenLastCalledWith(KEY_0, {})
  })

  it("serves nothing when its audit row cannot be written (503)", async () => {
    h.auditFails = true
    const res = await file(0)
    expect(res.statusCode).toBe(503)
    expect(res.json()).toEqual({ error: { code: "audit_unavailable", message: expect.any(String) } })
    expect(storage.streamHeldR2Object).not.toHaveBeenCalled()
  })

  const notViewable: ReadonlyArray<readonly [string, () => Record<string, unknown> | null, number]> = [
    ["a file whose copy does not exist", () => heldRecord(), 1],
    ["an index past the record's files", () => heldRecord(), 2],
    ["a hold past its expiry", () => heldRecord({ heldUntil: new Date(Date.now() - 1).toISOString() }), 0],
    ["a hold not finished yet", () => heldRecord({ state: "pending" }), 0],
    ["a purged hold", () => heldRecord({ state: "purged" }), 0],
    ["a key of another job's shape", () => heldRecord({ keys: [`held/content-check/22222222-3333-4444-8555-666666666666/${"a".repeat(32)}/x.mp4`, KEY_1] }), 0],
    ["a key outside the held prefix", () => heldRecord({ keys: [`videos/${JOB}.mp4`, KEY_1] }), 0],
    ["no record here", () => null, 0],
  ]
  it.each(notViewable)("%s: 404, nothing recorded and nothing read", async (_name, record, index) => {
    h.record = record()
    const res = await file(index)
    expect(res.statusCode).toBe(404)
    expect(h.audits).toEqual([])
    expect(storage.streamHeldR2Object).not.toHaveBeenCalled()
  })

  it("a record whose job was deleted since serves a key of the hold's shape", async () => {
    h.record = heldRecord({ jobId: null })
    expect((await file(0)).statusCode).toBe(200)
  })

  it.each([["image/svg+xml"], ["text/html"], ["application/javascript"], [null]] as const)("a stored type a browser could run (%s) goes out as a download of unknown type", async (type) => {
    h.stored.contentType = type
    const res = await file(0)
    expect(res.statusCode).toBe(200)
    expect(res.headers["content-type"]).toBe("application/octet-stream")
    expect(res.headers["content-disposition"]).toBe("attachment")
  })

  it("refuses anyone who is not an admin before anything is read or recorded, and malformed params", async () => {
    h.admin = false
    expect((await file(0)).statusCode).toBe(403)
    expect(hold.readHold).not.toHaveBeenCalled()
    expect(h.audits).toEqual([])
    h.admin = true
    expect((await file(-1)).statusCode).toBe(400)
    expect((await file("x")).statusCode).toBe(400)
    expect((await file(0, {}, "nope")).statusCode).toBe(400)
  })
})

describe("GET /v1/admin/content-check/checks: each blocked result's hold state", () => {
  const raw = (id: string, hook: string, decision: string) => ({ id, created_at: "2026-12-10T10:00:00Z", hook, supplier: "fal", decision, mode: "enforce" })
  const B1 = "00000000-0000-4000-8000-0000000000b1"
  const B2 = "00000000-0000-4000-8000-0000000000b2"
  const R1 = "00000000-0000-4000-8000-0000000000b3"
  const list = () => app.inject({ method: "GET", url: "/v1/admin/content-check/checks?from=2026-12-10T00:00:00Z&to=2026-12-11T00:00:00Z" })

  beforeEach(() => {
    h.list = { total: 3, rows: [raw(B1, "result", "blocked"), raw(B2, "result", "blocked"), raw(R1, "request", "blocked")] }
  })

  it("reads the states and held counts of the page's blocked results in one read, and adds them (never a key)", async () => {
    hold.readHoldStates.mockResolvedValueOnce(new Map([[B1, { state: "held", heldCount: 2 }], [B2, { state: "held", heldCount: 0 }]]))
    const res = await list()
    expect(res.statusCode).toBe(200)
    expect(hold.readHoldStates).toHaveBeenCalledWith([B1, B2])
    const rows = res.json().data.rows as Array<{ id: string; heldState?: string; heldCount?: number }>
    expect(rows.map((r) => [r.id, r.heldState, r.heldCount])).toEqual([[B1, "held", 2], [B2, "held", 0], [R1, undefined, undefined]])
    expect(res.body).not.toMatch(/held\//)
  })

  it("a read of the states that fails leaves the list as it is (no state, no control)", async () => {
    hold.readHoldStates.mockRejectedValueOnce(new Error("down"))
    const res = await list()
    expect(res.statusCode).toBe(200)
    expect((res.json().data.rows as Array<{ heldState?: string }>).every((r) => r.heldState === undefined)).toBe(true)
  })

  it("a page with no blocked result reads no state", async () => {
    h.list = { total: 1, rows: [raw(R1, "request", "pass")] }
    expect((await list()).statusCode).toBe(200)
    expect(hold.readHoldStates).not.toHaveBeenCalled()
  })
})
