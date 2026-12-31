/**
 * The saved edits of a split (routes/layer-edits.ts over lib/layer-edits.ts,
 * decided 2026-12-30): list, keep, change and delete, for the split's owner
 * only. End to end over an in-memory `jobs` and `layer_edits` that apply the
 * filters a query asks for, so a read that forgets the owner, the job type or
 * the status answers the wrong row here as it would in production.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  jobs: [] as Array<Record<string, unknown>>,
  layer_edits: [] as Array<Record<string, unknown>>,
  /** The error every `layer_edits` query answers with (a database that does not have the table yet). */
  editsError: null as { code: string } | null,
  /** The error the next `layer_edits` insert answers with (the database's own refusal). */
  insertError: null as { code: string; message: string } | null,
  /** Runs once, just before the next `layer_edits` update is applied: a change that lands in between. */
  beforeUpdate: null as (() => void) | null,
  nextId: 1,
  clock: 0,
}))

vi.mock("@/lib/supabase.js", () => {
  const field = (row: Record<string, unknown>, col: string): unknown => {
    if (col === "input_data->>type") return (row.input_data as Record<string, unknown> | undefined)?.type
    return row[col]
  }
  const from = (table: "jobs" | "layer_edits") => {
    const tests: Array<(r: Record<string, unknown>) => boolean> = []
    let op: "select" | "insert" | "update" | "delete" = "select"
    let payload: Record<string, unknown> = {}
    let head = false
    let cap = Infinity
    const sorts: Array<[string, boolean]> = []
    const run = () => {
      if (table === "layer_edits" && db.editsError) return { data: null, error: db.editsError, count: null }
      const rows = db[table]
      if (op === "insert" && table === "layer_edits" && db.insertError) return { data: null, error: db.insertError, count: null }
      if (op === "update" && table === "layer_edits" && db.beforeUpdate) {
        const land = db.beforeUpdate
        db.beforeUpdate = null
        land()
      }
      if (op === "insert") {
        const now = new Date(Date.UTC(2026, 11, 30, 10, 0, db.clock++)).toISOString()
        const row = { id: `00000000-0000-4000-8000-${String(db.nextId++).padStart(12, "0")}`, created_at: now, updated_at: now, ...payload }
        rows.push(row)
        return { data: [row], error: null, count: 1 }
      }
      const hit = rows.filter((r) => tests.every((t) => t(r)))
      if (op === "update") {
        const now = new Date(Date.UTC(2026, 11, 30, 11, 0, db.clock++)).toISOString()
        for (const r of hit) Object.assign(r, payload, { updated_at: now })
      }
      if (op === "delete") for (const r of hit) rows.splice(rows.indexOf(r), 1)
      for (const [col, asc] of [...sorts].reverse()) hit.sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (asc ? 1 : -1))
      const shaped = hit.slice(0, cap).map((r) => (table === "jobs" ? { id: r.id, layerData: (r.output_data as Record<string, unknown> | null)?.layerData } : { ...r }))
      return { data: head ? null : shaped, error: null, count: hit.length }
    }
    const q = {
      select: (_cols?: string, opts?: { head?: boolean }) => ((head = opts?.head === true), q),
      insert: (v: Record<string, unknown>) => ((op = "insert"), (payload = v), q),
      update: (v: Record<string, unknown>) => ((op = "update"), (payload = v), q),
      delete: () => ((op = "delete"), q),
      eq: (col: string, v: unknown) => (tests.push((r) => field(r, col) === v), q),
      in: (col: string, vs: unknown[]) => (tests.push((r) => vs.includes(field(r, col))), q),
      is: (col: string, v: unknown) => (tests.push((r) => (field(r, col) ?? null) === v), q),
      order: (col: string, o?: { ascending?: boolean }) => (sorts.push([col, o?.ascending !== false]), q),
      limit: (n: number) => ((cap = n), q),
      maybeSingle: async () => {
        const out = run()
        return { data: out.data?.[0] ?? null, error: out.error }
      },
      single: async () => {
        const out = run()
        return { data: out.data?.[0] ?? null, error: out.error }
      },
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
    }
    return q
  }
  return { supabase: { from } }
})

import { registerLayerEditRoutes } from "../layer-edits.js"
import { LAYER_EDITS_PER_SPLIT, LAYER_EDIT_NAME_MAX_CHARS } from "../../lib/layer-edits.js"

const OWNER = "00000000-0000-4000-8000-0000000000a1"
const OTHER = "00000000-0000-4000-8000-0000000000b2"
const TYPE = "a-layer-split"
const SPLIT = "00000000-0000-4000-8000-0000000000c1"
const SECOND = "00000000-0000-4000-8000-0000000000c2"
const THEIRS = "00000000-0000-4000-8000-0000000000c3"
const RUNNING = "00000000-0000-4000-8000-0000000000c4"
const PICTURE = "00000000-0000-4000-8000-0000000000c5"
const CHILD = "00000000-0000-4000-8000-0000000000c6"
const NOWHERE = "00000000-0000-4000-8000-0000000000c9"
const TRASHED_AT = "2026-12-30T09:00:00.000Z"
/** Ten more splits of the owner's, one layer each. */
const MORE = Array.from({ length: 10 }, (_, i) => `00000000-0000-4000-8000-0000000000d${i}`)
const trash = (id: string, at: string | null = TRASHED_AT): void => {
  db.jobs.find((j) => j.id === id)!.deleted_at = at
}

const layersOf = (n: number, folder: string): Row[] => Array.from({ length: n }, (_, i) => ({ url: `https://media.test/${folder}/${i + 1}.png`, zIndex: i + 1 }))
const job = (id: string, over: Row = {}): Row => ({
  id,
  user_id: OWNER,
  status: "completed",
  parent_job_id: null,
  input_data: { type: TYPE },
  output_data: { imageUrl: `https://media.test/${id}/base.png`, layerData: layersOf(3, id) },
  ...over,
})

let app: FastifyInstance

beforeEach(async () => {
  db.jobs = [
    job(SPLIT),
    job(SECOND, { output_data: { layerData: layersOf(2, "second") } }),
    job(THEIRS, { user_id: OTHER }),
    job(RUNNING, { status: "processing", output_data: null }),
    job(PICTURE, { input_data: { type: "some-other-job" } }),
    job(CHILD, { parent_job_id: SPLIT }),
    ...MORE.map((id) => job(id, { output_data: { layerData: layersOf(1, id) } })),
  ]
  db.layer_edits = []
  db.editsError = null
  db.insertError = null
  db.beforeUpdate = null
  db.nextId = 1
  db.clock = 0
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => {
    const q = req.query as Record<string, string | undefined>
    if (q.__userId) req.userId = q.__userId
    if (q.__admin) req.userRole = "admin"
    if (q.__scopes !== undefined) {
      ;(req as { appAuthorization?: unknown }).appAuthorization = { appId: "app1", authorizationId: "auth1", scopes: q.__scopes ? q.__scopes.split(",") : [] }
    }
  })
  await app.register(async (instance) => {
    registerLayerEditRoutes(instance, { jobType: TYPE })
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const call = (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, payload?: object, query = `__userId=${OWNER}`) =>
  app.inject({ method, url: `/v1/jobs/${path}?${query}`, ...(payload !== undefined ? { payload } : {}) })

const EDIT = { name: "  No sky  ", layers: [{ split: SPLIT, key: 2, box: { x1: -100, y1: 0, x2: 400, y2: 500 }, rotation: 30 }, { split: SPLIT, key: 1, visible: false }] }

async function keep(body: object = EDIT, split = SPLIT): Promise<Record<string, unknown>> {
  const res = await call("POST", `${split}/layer-edits`, body)
  expect(res.statusCode, res.body).toBe(201)
  return res.json().data as Record<string, unknown>
}

describe("POST /v1/jobs/:id/layer-edits", () => {
  it("keeps the edit under the split: the name trimmed, the split's own background, the layers in the order sent", async () => {
    const edit = await keep()
    expect(edit).toEqual({
      id: expect.any(String),
      jobId: SPLIT,
      name: "No sky",
      background: { split: SPLIT },
      backgroundHidden: false,
      layers: [
        { split: SPLIT, key: 2, visible: true, box: { x1: -100, y1: 0, x2: 400, y2: 500 }, rotation: 30 },
        { split: SPLIT, key: 1, visible: false },
      ],
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    })
    expect(db.layer_edits[0]).toMatchObject({ user_id: OWNER, job_id: SPLIT, name: "No sky" })
  })

  it("an edit may mix the layers of several of the owner's splits, on another split's background, hidden or not", async () => {
    const edit = await keep({ name: "Mixed", background: { split: SECOND }, backgroundHidden: true, layers: [{ split: SECOND, key: 2 }, { split: SPLIT, key: 3 }, { split: SECOND, key: 1, rotation: 0 }] })
    expect(edit.background).toEqual({ split: SECOND })
    expect(edit.backgroundHidden).toBe(true)
    // A turn of 0 is no turn.
    expect(edit.layers).toEqual([{ split: SECOND, key: 2, visible: true }, { split: SPLIT, key: 3, visible: true }, { split: SECOND, key: 1, visible: true }])
  })

  it("stores only what an edit is made of: anything else a caller sends (a file address included) is never written", async () => {
    const address = "https://media.test/elsewhere/file.png"
    await keep({
      name: "Plain",
      url: address,
      background: { split: SECOND, url: address, imageUrl: address },
      backgroundHidden: true,
      layers: [{ split: SPLIT, key: 1, url: address, box: { x1: 0, y1: 0, x2: 500, y2: 500, url: address }, rotation: 20, note: address }],
    })
    expect(db.layer_edits).toHaveLength(1)
    const row = db.layer_edits[0]!
    expect(Object.keys(row).sort()).toEqual(["created_at", "edit", "id", "job_id", "name", "updated_at", "user_id"])
    expect(row.edit).toEqual({
      background: { split: SECOND },
      backgroundHidden: true,
      layers: [{ split: SPLIT, key: 1, visible: true, box: { x1: 0, y1: 0, x2: 500, y2: 500 }, rotation: 20 }],
    })
    // And a change is stored the same way.
    await call("PATCH", `${SPLIT}/layer-edits/${row.id}`, { background: { split: SPLIT, url: address }, layers: [{ split: SECOND, key: 2, src: address }], extra: address })
    expect(row.edit).toEqual({ background: { split: SPLIT }, backgroundHidden: true, layers: [{ split: SECOND, key: 2, visible: true }] })
    expect(JSON.stringify(db.layer_edits)).not.toContain("https://")
  })

  it("a layer's part (the part of its own file its box holds) is stored and answered as sent; a layer without one is unchanged", async () => {
    const box = { x1: 310, y1: 420.5, x2: 455, y2: 600 }
    const part = { x1: 612.25, y1: 40, x2: 910, y2: 333.5 }
    const kept = await keep({ name: "Cup", layers: [{ split: SPLIT, key: 2, box, part, rotation: 30 }, { split: SPLIT, key: 1, box }] })
    expect(kept.layers).toEqual([{ split: SPLIT, key: 2, visible: true, box, part, rotation: 30 }, { split: SPLIT, key: 1, visible: true, box }])
    expect((db.layer_edits[0]!.edit as { layers: unknown[] }).layers).toEqual(kept.layers)
    // Read again, and after a change of something else, it is still there.
    const listed = await call("GET", `${SPLIT}/layer-edits`)
    expect(listed.json().data[0].layers).toEqual(kept.layers)
    const renamed = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "Mug" })
    expect(renamed.json().data.layers).toEqual(kept.layers)
    // A change of the layers replaces the list: the part goes with the layer that carried it.
    const moved = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { layers: [{ split: SPLIT, key: 2, box }] })
    expect(moved.json().data.layers).toEqual([{ split: SPLIT, key: 2, visible: true, box }])
  })

  it("refuses a part that is not a rectangle inside the layer's file, one under the least size, and one with no box", async () => {
    const box = { x1: 0, y1: 0, x2: 500, y2: 500 }
    for (const [layer, path] of [
      [{ box, part: { x1: 500, y1: 0, x2: 400, y2: 100 } }, "layers.0.part"],
      [{ box, part: { x1: 0, y1: 0, x2: 0.5, y2: 100 } }, "layers.0.part"],
      [{ box, part: { x1: -1, y1: 0, x2: 100, y2: 100 } }, "layers.0.part.x1"],
      [{ box, part: { x1: 0, y1: 0, x2: 100, y2: 1000.1 } }, "layers.0.part.y2"],
      [{ box, part: { x1: 0, y1: 0, x2: 100 } }, "layers.0.part.y2"],
      [{ part: { x1: 0, y1: 0, x2: 100, y2: 100 } }, "layers.0.part"],
    ] as const) {
      const res = await call("POST", `${SPLIT}/layer-edits`, { name: "x", layers: [{ split: SPLIT, key: 1, ...layer }] })
      expect(res.statusCode, JSON.stringify(layer)).toBe(400)
      expect(res.json().error.issues.map((i: { path: string }) => i.path), JSON.stringify(layer)).toContain(path)
    }
    expect(db.layer_edits).toHaveLength(0)
    // The whole file, and the least size, are taken.
    await keep({ name: "whole", layers: [{ split: SPLIT, key: 1, box, part: { x1: 0, y1: 0, x2: 1000, y2: 1000 } }, { split: SPLIT, key: 2, box, part: { x1: 999, y1: 999, x2: 1000, y2: 1000 } }] })
  })

  it("an edit with no layers is the background alone", async () => {
    expect((await keep({ name: "Background", layers: [] })).layers).toEqual([])
  })

  it.each([
    ["someone else's split", THEIRS],
    ["a split that has not completed", RUNNING],
    ["a job of another type", PICTURE],
    ["a step of another job", CHILD],
    ["no job at all", NOWHERE],
    ["an id that is no job id", "not-a-job"],
  ])("%s is not found, and nothing is kept", async (_name, id) => {
    const res = await call("POST", `${id}/layer-edits`, { ...EDIT, layers: [] })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe("not_found")
    expect(db.layer_edits).toEqual([])
  })

  it("an admin has no edits on someone else's split either", async () => {
    const res = await call("POST", `${SPLIT}/layer-edits`, EDIT, `__userId=${OTHER}&__admin=1`)
    expect(res.statusCode).toBe(404)
  })

  it.each([
    ["a key the split does not have", { layers: [{ split: SPLIT, key: 4 }] }, "layers.0.key"],
    ["a key of 0", { layers: [{ split: SPLIT, key: 0 }] }, "layers.0.key"],
    ["a layer of someone else's split", { layers: [{ split: SPLIT, key: 1 }, { split: THEIRS, key: 1 }] }, "layers.1.split"],
    ["a layer of a job of another type", { layers: [{ split: PICTURE, key: 1 }] }, "layers.0.split"],
    ["a layer of a split that is not there", { layers: [{ split: NOWHERE, key: 1 }] }, "layers.0.split"],
    ["a background that is not a split of theirs", { background: { split: THEIRS }, layers: [] }, "background.split"],
    ["a layer listed twice", { layers: [{ split: SPLIT, key: 1 }, { split: SPLIT, key: 1, visible: false }] }, "layers.1"],
    ["a box that is no rectangle", { layers: [{ split: SPLIT, key: 1, box: { x1: 500, y1: 0, x2: 500, y2: 10 } }] }, "layers.0.box"],
    ["a box far outside the picture", { layers: [{ split: SPLIT, key: 1, box: { x1: -1001, y1: 0, x2: 500, y2: 10 } }] }, "layers.0.box.x1"],
    ["a turn past half a circle", { layers: [{ split: SPLIT, key: 1, rotation: 180.5 }] }, "layers.0.rotation"],
    ["a name that is blank", { name: "   ", layers: [] }, "name"],
    ["a name that is too long", { name: "x".repeat(LAYER_EDIT_NAME_MAX_CHARS + 1), layers: [] }, "name"],
    ["a name of two lines", { name: "one\ntwo", layers: [] }, "name"],
    ["a name with a line separator", { name: "one\u2028two", layers: [] }, "name"],
    ["a name with a paragraph separator", { name: "one\u2029two", layers: [] }, "name"],
    ["a name that turns its own text around", { name: "abc\u202Egnp.exe", layers: [] }, "name"],
    ["a name with a direction isolate", { name: "abc\u2067def\u2069", layers: [] }, "name"],
    ["a name with half of a surrogate pair", { name: "abc\uD83D", layers: [] }, "name"],
    ["a name of zero-width characters only", { name: "\u200B\u200D\uFEFF", layers: [] }, "name"],
    ["a name of invisible characters and spaces only", { name: "\u200E \u2060\u00A0\u3164", layers: [] }, "name"],
    ["a name over the limit in characters, each two UTF-16 units", { name: "\u{1F600}".repeat(LAYER_EDIT_NAME_MAX_CHARS + 1), layers: [] }, "name"],
    ["a layer of a split in the Trash", { layers: [{ split: MORE[9], key: 1 }] }, "layers.0.split"],
    ["a background of a split in the Trash", { background: { split: MORE[9] }, layers: [] }, "background.split"],
    ["layers of more splits than an edit draws from", { layers: MORE.slice(0, 9).map((split) => ({ split, key: 1 })).concat([{ split: SECOND, key: 1 }]) }, "layers"],
    ["no name", { name: undefined, layers: [] }, "name"],
    ["no layers", { layers: undefined }, "layers"],
    ["more layers than an edit lists", { layers: Array.from({ length: 101 }, () => ({ split: SPLIT, key: 1 })) }, "layers"],
  ])("refuses %s", async (_name, over, path) => {
    trash(MORE[9]!)
    const res = await call("POST", `${SPLIT}/layer-edits`, { name: "Edit", ...over })
    expect(res.statusCode, res.body).toBe(400)
    const error = res.json().error as { code: string; issues: Array<{ path: string }> }
    expect(error.code).toBe("validation_error")
    expect(error.issues.map((i) => i.path)).toContain(path)
    expect(db.layer_edits).toEqual([])
  })

  it(`a name of exactly ${LAYER_EDIT_NAME_MAX_CHARS} characters is kept`, async () => {
    expect((await keep({ name: "x".repeat(LAYER_EDIT_NAME_MAX_CHARS), layers: [] })).name).toHaveLength(LAYER_EDIT_NAME_MAX_CHARS)
  })

  it("a name is counted in characters, as the table counts it: 80 of two UTF-16 units each are kept, and a right-to-left name keeps its direction marks", async () => {
    const faces = "\u{1F600}".repeat(LAYER_EDIT_NAME_MAX_CHARS)
    expect((await keep({ name: faces, layers: [] })).name).toBe(faces)
    expect((await keep({ name: "\u05DC\u05DC\u05D0 \u05E9\u05DE\u05D9\u05D9\u05DD\u200F 2", layers: [] })).name).toBe("\u05DC\u05DC\u05D0 \u05E9\u05DE\u05D9\u05D9\u05DD\u200F 2")
  })

  it("an edit draws from ten splits, its background's included", async () => {
    const edit = await keep({ name: "Ten", layers: MORE.slice(0, 9).map((split) => ({ split, key: 1 })) })
    expect((edit.layers as unknown[]).length).toBe(9)
  })

  it("a split in the Trash keeps no new edit; restored, it does", async () => {
    trash(SPLIT)
    expect((await call("POST", `${SPLIT}/layer-edits`, EDIT)).statusCode).toBe(404)
    expect(db.layer_edits).toEqual([])
    trash(SPLIT, null)
    await keep()
  })

  it("the database's own refusal of one edit too many (two saves at once) is the same answer", async () => {
    db.insertError = { code: "23514", message: "layer_edits_per_split_cap" }
    const res = await call("POST", `${SPLIT}/layer-edits`, EDIT)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("limit_reached")
  })

  it(`a split keeps at most ${LAYER_EDITS_PER_SPLIT} edits; another split of theirs still takes one`, async () => {
    for (let i = 0; i < LAYER_EDITS_PER_SPLIT; i++) await keep({ name: `Edit ${i + 1}`, layers: [] })
    const res = await call("POST", `${SPLIT}/layer-edits`, { name: "One more", layers: [] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("limit_reached")
    expect(db.layer_edits).toHaveLength(LAYER_EDITS_PER_SPLIT)
    await keep({ name: "Elsewhere", layers: [] }, SECOND)
  })

  it("needs a caller, and assets:write from a connected app", async () => {
    expect((await call("POST", `${SPLIT}/layer-edits`, EDIT, "")).statusCode).toBe(401)
    expect((await call("POST", `${SPLIT}/layer-edits`, EDIT, `__userId=${OWNER}&__scopes=jobs:read`)).statusCode).toBe(403)
    expect((await call("POST", `${SPLIT}/layer-edits`, EDIT, `__userId=${OWNER}&__scopes=assets:write`)).statusCode).toBe(201)
  })

  it("a database that does not have the table yet answers 503, not a server error", async () => {
    db.editsError = { code: "PGRST205" }
    const res = await call("POST", `${SPLIT}/layer-edits`, EDIT)
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe("not_available")
  })
})

describe("GET /v1/jobs/:id/layer-edits", () => {
  it("lists the split's own edits, oldest first, and no other split's", async () => {
    await keep({ name: "First", layers: [] })
    await keep({ name: "Second", layers: [{ split: SPLIT, key: 1 }] })
    await keep({ name: "Elsewhere", layers: [] }, SECOND)
    const res = await call("GET", `${SPLIT}/layer-edits`)
    expect(res.statusCode).toBe(200)
    expect((res.json().data as Array<{ name: string }>).map((e) => e.name)).toEqual(["First", "Second"])
  })

  it("a split with no edits answers an empty list; a job that is no split of theirs is not found", async () => {
    expect((await call("GET", `${SPLIT}/layer-edits`)).json()).toEqual({ data: [] })
    for (const id of [THEIRS, RUNNING, PICTURE, CHILD, NOWHERE, "nope"]) expect((await call("GET", `${id}/layer-edits`)).statusCode, id).toBe(404)
  })

  it("someone else never reads them", async () => {
    await keep()
    expect((await call("GET", `${SPLIT}/layer-edits`, undefined, `__userId=${OTHER}`)).statusCode).toBe(404)
  })

  it("a split the edit names that was deleted for good leaves the edit readable: its layers, and its background, read back as missing", async () => {
    const kept = await keep({ name: "Mixed", background: { split: SECOND }, layers: [{ split: SPLIT, key: 1 }, { split: SECOND, key: 2, rotation: 10 }] })
    db.jobs = db.jobs.filter((j) => j.id !== SECOND)
    const res = await call("GET", `${SPLIT}/layer-edits`)
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toEqual([{
      ...kept,
      background: { split: SECOND, missing: true },
      layers: [{ split: SPLIT, key: 1, visible: true }, { split: SECOND, key: 2, visible: true, rotation: 10, missing: true }],
    }])
  })

  it("a split the edit names that is in the Trash reads back as missing, and is back when it is restored", async () => {
    const kept = await keep({ name: "Mixed", background: { split: SECOND }, layers: [{ split: SPLIT, key: 1 }, { split: SECOND, key: 2 }] })
    trash(SECOND)
    expect((await call("GET", `${SPLIT}/layer-edits`)).json().data).toEqual([{
      ...kept,
      background: { split: SECOND, missing: true },
      layers: [{ split: SPLIT, key: 1, visible: true }, { split: SECOND, key: 2, visible: true, missing: true }],
    }])
    trash(SECOND, null)
    expect((await call("GET", `${SPLIT}/layer-edits`)).json().data).toEqual([kept])
  })

  it("a split in the Trash has no edits to read, change or delete; restored, they are all there", async () => {
    const kept = await keep()
    trash(SPLIT)
    expect((await call("GET", `${SPLIT}/layer-edits`)).statusCode).toBe(404)
    expect((await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "x" })).statusCode).toBe(404)
    expect((await call("DELETE", `${SPLIT}/layer-edits/${kept.id}`)).statusCode).toBe(404)
    trash(SPLIT, null)
    expect((await call("GET", `${SPLIT}/layer-edits`)).json().data).toEqual([kept])
  })

  it("lists every edit a full split keeps", async () => {
    for (let i = 0; i < LAYER_EDITS_PER_SPLIT; i++) await keep({ name: `Edit ${i + 1}`, layers: [] })
    expect(((await call("GET", `${SPLIT}/layer-edits`)).json().data as unknown[]).length).toBe(LAYER_EDITS_PER_SPLIT)
  })

  it("needs a caller, and jobs:read from a connected app", async () => {
    expect((await call("GET", `${SPLIT}/layer-edits`, undefined, "")).statusCode).toBe(401)
    expect((await call("GET", `${SPLIT}/layer-edits`, undefined, `__userId=${OWNER}&__scopes=assets:write`)).statusCode).toBe(403)
    expect((await call("GET", `${SPLIT}/layer-edits`, undefined, `__userId=${OWNER}&__scopes=jobs:read`)).statusCode).toBe(200)
  })

  it("a database that does not have the table yet answers 503", async () => {
    db.editsError = { code: "42P01" }
    expect((await call("GET", `${SPLIT}/layer-edits`)).statusCode).toBe(503)
  })
})

describe("PATCH /v1/jobs/:id/layer-edits/:editId", () => {
  it("changes only the fields sent", async () => {
    const kept = await keep()
    const renamed = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: " Night " })
    expect(renamed.statusCode).toBe(200)
    expect(renamed.json().data).toMatchObject({ id: kept.id, name: "Night", layers: kept.layers, backgroundHidden: false })

    const hidden = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { backgroundHidden: true })
    expect(hidden.json().data).toMatchObject({ name: "Night", backgroundHidden: true, layers: kept.layers })

    const relaid = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { background: { split: SECOND }, layers: [{ split: SECOND, key: 1 }] })
    expect(relaid.json().data).toMatchObject({ name: "Night", backgroundHidden: true, background: { split: SECOND }, layers: [{ split: SECOND, key: 1, visible: true }] })
    expect(db.layer_edits).toHaveLength(1)
  })

  it("refuses what a new edit would be refused for, and an empty change", async () => {
    const kept = await keep()
    for (const [body, path] of [
      [{}, "(root)"],
      [{ layers: [{ split: SPLIT, key: 9 }] }, "layers.0.key"],
      [{ layers: [{ split: THEIRS, key: 1 }] }, "layers.0.split"],
      [{ background: { split: PICTURE } }, "background.split"],
      [{ name: "" }, "name"],
    ] as const) {
      const res = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, body)
      expect(res.statusCode, JSON.stringify(body)).toBe(400)
      expect((res.json().error.issues as Array<{ path: string }>).map((i) => i.path)).toContain(path)
    }
    expect((await call("GET", `${SPLIT}/layer-edits`)).json().data).toEqual([kept])
  })

  it("an edit that names a split since deleted can still be renamed", async () => {
    const kept = await keep({ name: "Mixed", layers: [{ split: SECOND, key: 1 }] })
    db.jobs = db.jobs.filter((j) => j.id !== SECOND)
    const res = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "Still here" })
    expect(res.statusCode).toBe(200)
    expect(res.json().data).toMatchObject({ name: "Still here", layers: [{ split: SECOND, key: 1, visible: true, missing: true }] })
  })

  it("judges the edit as it will be stored: a new background that makes an eleventh split is refused, with the layers left as they were", async () => {
    const kept = await keep({ name: "Ten", layers: [{ split: SPLIT, key: 1 }, ...MORE.slice(0, 9).map((split) => ({ split, key: 1 }))] })
    const res = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { background: { split: SECOND } })
    expect(res.statusCode, res.body).toBe(400)
    expect((res.json().error.issues as Array<{ path: string }>).map((i) => i.path)).toContain("background.split")
    // One of the edit's own splits as its background stays at ten.
    expect((await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { background: { split: MORE[0] } })).statusCode).toBe(200)
    // New layers are counted with the stored background: ten splits in all.
    const relaid = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { layers: MORE.map((split) => ({ split, key: 1 })) })
    expect(relaid.statusCode, relaid.body).toBe(200)
    // And new layers that make an eleventh with the stored background are refused.
    const over = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { layers: MORE.slice(1).map((split) => ({ split, key: 1 })).concat([{ split: SPLIT, key: 1 }, { split: SECOND, key: 1 }]) })
    expect(over.statusCode).toBe(400)
    expect((over.json().error.issues as Array<{ path: string }>).map((i) => i.path)).toContain("layers")
  })

  it.each([
    ["in the Trash", () => trash(SECOND)],
    ["deleted for good", () => void (db.jobs = db.jobs.filter((j) => j.id !== SECOND))],
  ])("an edit that holds a layer of a split %s can have its other layers moved, keeping that one; a new layer of that split is refused", async (_name, lose) => {
    const kept = await keep({ name: "Mixed", background: { split: SECOND }, layers: [{ split: SPLIT, key: 1 }, { split: SECOND, key: 1 }] })
    lose()
    const moved = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, {
      background: { split: SECOND },
      layers: [{ split: SECOND, key: 1, rotation: 5 }, { split: SPLIT, key: 1, box: { x1: 100, y1: 100, x2: 600, y2: 600 } }, { split: SPLIT, key: 2 }],
    })
    expect(moved.statusCode, moved.body).toBe(200)
    expect(moved.json().data).toMatchObject({
      background: { split: SECOND, missing: true },
      layers: [
        { split: SECOND, key: 1, visible: true, rotation: 5, missing: true },
        { split: SPLIT, key: 1, visible: true, box: { x1: 100, y1: 100, x2: 600, y2: 600 } },
        { split: SPLIT, key: 2, visible: true },
      ],
    })
    expect((db.layer_edits[0]!.edit as { layers: unknown[] }).layers).toHaveLength(3)
    // Another layer of that split is one the change adds: its split must be there.
    const added = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { layers: [{ split: SECOND, key: 1 }, { split: SECOND, key: 2 }] })
    expect(added.statusCode).toBe(400)
    expect((added.json().error.issues as Array<{ path: string }>).map((i) => i.path)).toEqual(["layers.1.split"])
    // A layer the edit dropped is new again when it comes back.
    expect((await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { layers: [{ split: SPLIT, key: 1 }] })).statusCode).toBe(200)
    const back = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { layers: [{ split: SECOND, key: 1 }] })
    expect(back.statusCode).toBe(400)
    // And so is a background named anew.
    expect((await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { background: { split: SPLIT } })).statusCode).toBe(200)
    expect((await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { background: { split: SECOND } })).statusCode).toBe(400)
  })

  it("a layer the edit already holds is still held to the edit's own limits: listed once", async () => {
    const kept = await keep({ name: "Mixed", layers: [{ split: SECOND, key: 1 }] })
    trash(SECOND)
    const twice = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { layers: [{ split: SECOND, key: 1 }, { split: SECOND, key: 1 }] })
    expect(twice.statusCode).toBe(400)
    expect((twice.json().error.issues as Array<{ path: string }>).map((i) => i.path)).toContain("layers.1")
  })

  it("a change of something else leaves a stored layer of a split in the Trash alone", async () => {
    const kept = await keep({ name: "Mixed", layers: [{ split: SECOND, key: 1 }] })
    trash(SECOND)
    const hidden = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { backgroundHidden: true })
    expect(hidden.statusCode).toBe(200)
    expect(hidden.json().data).toMatchObject({ backgroundHidden: true, layers: [{ split: SECOND, key: 1, visible: true, missing: true }] })
  })

  it("of two changes at once one lands and the other is told so (409 conflict), and nothing of it is written", async () => {
    const kept = await keep()
    db.beforeUpdate = () => {
      Object.assign(db.layer_edits[0]!, { name: "Theirs", updated_at: "2026-12-30T12:00:00.000Z" })
    }
    const res = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { backgroundHidden: true })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("conflict")
    expect(db.layer_edits[0]).toMatchObject({ name: "Theirs", edit: { backgroundHidden: false } })
    // The answer carries the edit as it is now.
    expect(res.json().error.current).toMatchObject({ id: kept.id, name: "Theirs", backgroundHidden: false, updatedAt: "2026-12-30T12:00:00.000Z" })
    // Sent again, on the edit as it now is, it lands, and the other change is kept.
    const again = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { backgroundHidden: true })
    expect(again.statusCode).toBe(200)
    expect(again.json().data).toMatchObject({ name: "Theirs", backgroundHidden: true })
  })

  it("a change that names the edit it was made from (ifUpdatedAt) lands while the edit is still that one", async () => {
    const kept = await keep()
    const res = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "Night", ifUpdatedAt: kept.updatedAt })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.name).toBe("Night")
    // Only the edit's own columns are written: the precondition is never stored.
    expect(Object.keys(db.layer_edits[0]!).sort()).toEqual(["created_at", "edit", "id", "job_id", "name", "updated_at", "user_id"])
    expect(JSON.stringify(db.layer_edits[0])).not.toContain("ifUpdatedAt")
    // The next change is made from the edit as that answer gave it.
    const next = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { backgroundHidden: true, ifUpdatedAt: res.json().data.updatedAt })
    expect(next.statusCode).toBe(200)
  })

  it("a change made from an edit that has changed since (an old tab, another device) is 409 conflict, writes nothing and answers the edit as it is now", async () => {
    const kept = await keep()
    const theirs = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "Theirs" })
    expect(theirs.statusCode).toBe(200)
    const before = structuredClone(db.layer_edits[0])

    const stale = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { backgroundHidden: true, layers: [], ifUpdatedAt: kept.updatedAt })
    expect(stale.statusCode).toBe(409)
    expect(stale.json().error.code).toBe("conflict")
    expect(stale.json().error.current).toEqual(theirs.json().data)
    expect(db.layer_edits[0]).toEqual(before)

    // The same change with no precondition lands, as it always did.
    const blind = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { backgroundHidden: true })
    expect(blind.statusCode).toBe(200)
    expect(blind.json().data).toMatchObject({ name: "Theirs", backgroundHidden: true })
  })

  it("ifUpdatedAt is compared as a time, not as text: the same instant spelled another way matches, a microsecond apart does not", async () => {
    const kept = await keep()
    // As the database spells it: microseconds and an offset.
    db.layer_edits[0]!.updated_at = "2026-12-30T10:00:00.123456+00:00"
    for (const same of ["2026-12-30T10:00:00.123456Z", "2026-12-30T12:00:00.123456+02:00", "2026-12-30 10:00:00.123456+00", "2026-12-30T10:00:00.123456+0000"]) {
      const res = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "Same", ifUpdatedAt: same })
      expect(res.statusCode, same).toBe(200)
      db.layer_edits[0]!.updated_at = "2026-12-30T10:00:00.123456+00:00"
    }
    // What a millisecond clock makes of that time is another instant.
    for (const other of ["2026-12-30T10:00:00.123Z", "2026-12-30T10:00:00.123457+00:00", "2026-12-30T10:00:00.123456+01:00"]) {
      const res = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "Other", ifUpdatedAt: other })
      expect(res.statusCode, other).toBe(409)
    }
    expect(db.layer_edits[0]!.name).toBe("Same")
  })

  it("an ifUpdatedAt that is not a time is refused, and is not a change by itself", async () => {
    const kept = await keep()
    for (const bad of [
      "yesterday", "", "2026-12-30", "2026-12-30T10:00:00", 5,
      // A day, an hour or an offset that does not exist, and more fraction digits than the database keeps.
      "2026-02-30T10:00:00Z", "2026-12-30T24:00:00Z", "2026-13-01T10:00:00Z", "2026-12-30T10:00:00+24:00", "2026-12-30T10:00:00.1234567Z",
    ]) {
      const res = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "x", ifUpdatedAt: bad })
      expect(res.statusCode, String(bad)).toBe(400)
      expect(res.json().error.issues[0].path).toBe("ifUpdatedAt")
    }
    const alone = await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { ifUpdatedAt: kept.updatedAt })
    expect(alone.statusCode).toBe(400)
    expect(db.layer_edits[0]!.name).toBe(kept.name)
  })

  it("an edit deleted while it is being changed is not found", async () => {
    const kept = await keep()
    db.beforeUpdate = () => {
      db.layer_edits.length = 0
    }
    expect((await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "x" })).statusCode).toBe(404)
  })

  it("is not found under another split, for someone else, or for an edit that is not there", async () => {
    const kept = await keep()
    expect((await call("PATCH", `${SECOND}/layer-edits/${kept.id}`, { name: "x" })).statusCode).toBe(404)
    expect((await call("PATCH", `${SPLIT}/layer-edits/${kept.id}`, { name: "x" }, `__userId=${OTHER}`)).statusCode).toBe(404)
    expect((await call("PATCH", `${SPLIT}/layer-edits/${NOWHERE}`, { name: "x" })).statusCode).toBe(404)
    expect((await call("PATCH", `${SPLIT}/layer-edits/not-an-id`, { name: "x" })).statusCode).toBe(404)
    expect(db.layer_edits[0]!.name).toBe("No sky")
  })
})

describe("DELETE /v1/jobs/:id/layer-edits/:editId", () => {
  it("deletes the one edit, and the split keeps its others", async () => {
    const first = await keep({ name: "First", layers: [] })
    const second = await keep({ name: "Second", layers: [] })
    const res = await call("DELETE", `${SPLIT}/layer-edits/${first.id}`)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: { id: first.id, deleted: true } })
    expect(db.layer_edits.map((r) => r.id)).toEqual([second.id])
    expect(db.jobs.some((j) => j.id === SPLIT)).toBe(true)
  })

  it("is not found under another split, for someone else, or twice", async () => {
    const kept = await keep()
    expect((await call("DELETE", `${SECOND}/layer-edits/${kept.id}`)).statusCode).toBe(404)
    expect((await call("DELETE", `${SPLIT}/layer-edits/${kept.id}`, undefined, `__userId=${OTHER}`)).statusCode).toBe(404)
    expect(db.layer_edits).toHaveLength(1)
    expect((await call("DELETE", `${SPLIT}/layer-edits/${kept.id}`)).statusCode).toBe(200)
    expect((await call("DELETE", `${SPLIT}/layer-edits/${kept.id}`)).statusCode).toBe(404)
  })

  it("needs assets:write from a connected app", async () => {
    const kept = await keep()
    expect((await call("DELETE", `${SPLIT}/layer-edits/${kept.id}`, undefined, `__userId=${OWNER}&__scopes=jobs:read`)).statusCode).toBe(403)
    expect(db.layer_edits).toHaveLength(1)
  })
})
